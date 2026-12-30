const bridge = document.querySelector('#bridge');
const token = document.querySelector('#token');
const status = document.querySelector('#status');
const captionFallback = document.querySelector('#caption-fallback');
let pairedAddress;
chrome.storage.local.get({ bridge: '', captionFallback: true }, value => {
  bridge.value = pairedAddress = value.bridge;
  captionFallback.checked = value.captionFallback;
  if (pairedAddress) token.placeholder = 'Leave blank to keep current pairing';
});
const save = document.querySelector('#save');
save.addEventListener('click', async () => {
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}\/?$/.test(bridge.value.trim())) { status.textContent = 'Use http://127.0.0.1:PORT'; return; }
  let url;
  try { url = new URL(bridge.value); } catch { status.textContent = 'Enter a valid loopback address.'; return; }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || Number(url.port) < 1024 || url.pathname !== '/') { status.textContent = 'Use http://127.0.0.1:PORT'; return; }
  let key = token.value.trim();
  if (!key && url.origin === pairedAddress) {
    const previous = await chrome.storage.local.get(['bridge', 'token']);
    if (previous.bridge === url.origin) key = previous.token;
  }
  if (!/^[a-f0-9]{64}$/.test(key)) { status.textContent = 'Replace the entire token with the 64 characters from KTV Settings.'; return; }
  save.disabled = true;
  try {
    status.textContent = 'Checking the desktop connection…';
    const result = await fetch(url.origin + '/pairing-check', {
      method: 'POST', headers: { 'X-KTV-Token': key }, signal: AbortSignal.timeout(3500),
      redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer'
    });
    if (result.status === 403) {
      status.textContent = 'Token mismatch. Copy the token from KTV Settings and replace the entire field.';
      return;
    }
    if (result.status !== 204) throw new Error();
    await chrome.storage.local.set({ bridge: url.origin, token: key, captionFallback: captionFallback.checked });
    pairedAddress = url.origin;
    token.value = '';
    token.placeholder = 'Leave blank to keep current pairing';
    status.textContent = 'Paired with KTV. Refresh your music tab and play a song.';
  } catch {
    status.textContent = 'Could not verify pairing. Check that KTV is running and the bridge address matches.';
  } finally {
    save.disabled = false;
  }
});


