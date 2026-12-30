let failures = 0;
let retryAt = 0;
let inFlight = 0;
function backoff() {
  failures = Math.min(failures + 1, 5);
  retryAt = Date.now() + Math.min(15000, 1000 * 2 ** (failures - 1));
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'ktv-playback') return false;
  if (Date.now() < retryAt || inFlight >= 4) {
    sendResponse({ ok: false, error: 'Desktop bridge temporarily unavailable.' });
    return false;
  }
  chrome.storage.local.get(['bridge', 'token'], async ({ bridge, token }) => {
    if (!bridge || !token) { sendResponse({ ok: false, error: 'Pair this extension in its options.' }); return; }
    if (Date.now() < retryAt || inFlight >= 4) { sendResponse({ ok: false }); return; }
    inFlight++;
    try {
      const response = await fetch(`${bridge}/playback`, {
        signal: AbortSignal.timeout(3500),
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-KTV-Token': token },
        body: JSON.stringify({ ...message.playback, ...(sender.tab?.id != null ? { tabId: String(sender.tab.id) } : {}) })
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

