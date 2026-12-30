// Only the service worker and extension pages need access to pairing secrets.
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
const sources = new Map([
  ['https://www.youtube.com', 'youtube'], ['https://youtube.com', 'youtube'],
  ['https://music.youtube.com', 'youtube'], ['https://open.spotify.com', 'spotify']
]);

function validConnection(bridge, token) {
  if (typeof bridge !== 'string' || !/^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}$/.test(bridge)) return false;
  const port = Number(bridge.split(':').at(-1));
  return port >= 1024 && port <= 65535 && typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);
}

let failures = 0;
let retryAt = 0;
let inFlight = 0;
function backoff() {
  failures = Math.min(failures + 1, 5);
  retryAt = Date.now() + Math.min(15000, 1000 * 2 ** (failures - 1));
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const source = sources.get(sender.origin);
  if (!source || sender.id !== chrome.runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id)) return false;
  if (message?.type === 'caption-preference') {
    chrome.storage.local.get({ captionFallback: true }, value => sendResponse({ captionFallback: value?.captionFallback === true }));
    return true;
  }
  if (message?.type !== 'ktv-playback' || message.playback?.source !== source) return false;
  if (Date.now() < retryAt || inFlight >= 4) {
    sendResponse({ ok: false, error: 'Desktop bridge temporarily unavailable.' });
    return false;
  }
  chrome.storage.local.get(['bridge', 'token'], async ({ bridge, token }) => {
    if (!validConnection(bridge, token)) { sendResponse({ ok: false, error: 'Pair this extension in its options.' }); return; }
    if (Date.now() < retryAt || inFlight >= 4) { sendResponse({ ok: false }); return; }
    inFlight++;
    try {
      const response = await fetch(`${bridge}/playback`, {
        signal: AbortSignal.timeout(3500), redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-KTV-Token': token },
        body: JSON.stringify({ ...message.playback, tabId: String(sender.tab.id) })
      });
      if (!response.ok) backoff();
      else { failures = 0; retryAt = 0; }
      const result = response.ok ? await response.json().catch(() => ({})) : {};
      sendResponse({ ok: response.ok, status: response.status, needsCaptions: result.needsCaptions === true });
    } catch {
      backoff();
      sendResponse({ ok: false, error: 'Desktop bridge unavailable.' });
    } finally { inFlight--; }
  });
  return true;
});

