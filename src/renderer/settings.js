import { appearanceDefaults, lyricFont, lyricFonts, styleColors } from '../core/appearance.js';

const get = id => document.getElementById(id);
const mac = window.ktv.isMac;
if (mac) {
  get('windows-tools').hidden = true;
  get('clickthrough').setAttribute('aria-keyshortcuts', 'Meta+Shift+K');
  get('setup-banner').querySelector('strong').textContent = 'Connect your browser';
  get('setup-banner').querySelector('p').textContent = 'Pair Chrome or Edge for YouTube and Spotify Web on Mac.';
  get('setup-open').textContent = 'Pair browser';
  get('pair-details').querySelector('summary').textContent = 'Connect YouTube and Spotify Web';
}
let recording;
let state;
for (const name of Object.keys(lyricFonts)) get('font').add(new Option(name, name));
const choices = document.querySelectorAll('[data-style]');
for (const button of choices) {
  const ktvStyle = button.dataset.style;
  const palette = styleColors[ktvStyle];
  button.style.setProperty('--male', palette.blueColor);
  button.style.setProperty('--female', palette.redColor);
  button.addEventListener('click', () => saveAppearance({ ktvStyle, ...palette }));
}
async function saveAppearance(patch) {
  get('save-status').textContent = '';
  try { fill(state = await window.ktv.updateSettings(patch)); }
  catch (error) {
    if (state) fill(state);
    get('save-status').textContent = error.message;
  }
}
function fill(value) {
  choices.forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.style === (value.ktvStyle || 'classic')));
  });
  const song = value.source;
  for (const id of ['lineCount', 'rowGap', 'blueColor', 'redColor', 'baseColor', 'showReadings']) {
    const fallback = appearanceDefaults[id];
    const el = get(id);
    if (el.type === 'checkbox') el.checked = value[id] ?? fallback;
    else el.value = value[id] ?? fallback;
  }
  get('rowGap-out').value = get('rowGap').value + ' px';
  const native = value.transport === 'windows-media';
  const available = value.windowsStatus === 'ready';
  get('plain-browser').checked = value.plainBrowser;
  get('setup-banner').hidden = available || value.connection === 'paired';
  get('connection-pill').textContent = native ? 'Windows media' : value.connection === 'paired' ? 'Browser connected' : available ? 'Ready for music' : 'Offline';
  get('connection-pill').dataset.connected = String(available || value.connection === 'paired');
  get('audio-sync').checked = value.audioSync && value.syncAvailable;
  get('audio-sync').disabled = !value.syncAvailable;
  get('audio-status').textContent = value.syncAvailable ? value.audioStatus : 'Local audio model unavailable. Reinstall the full Windows package to restore it.';
  get('reset-timing').hidden = !song;
  const sync = get('sync-line');
  get('sync-panel').hidden = !song || !value.syncLines?.length;
  if (recording !== song?.key || sync.options.length !== value.syncLines.length || sync.options[0]?.dataset.text !== value.syncLines[0]?.[1]) {
    sync.replaceChildren(...value.syncLines.map(([start, text], index) => {
      const option = new Option(Math.floor(start/60) + ':' + String(Math.floor(start%60)).padStart(2,'0') + '   ' + text, String(index));
      option.dataset.text = text;
      return option;
    }));
    get('sync-status').textContent = '';
  }
  get('correct-track').hidden = !song;
  if (recording !== song?.key || !get('correct-track').open) {
    recording = song?.key;
    get('track-title').value = song?.lookupTitle || '';
    get('track-artist').value = song?.lookupArtist || '';
    get('correction-status').textContent = '';
  }
  get('library-path').textContent = value.libraryFolder || 'No folder selected';
  get('forget-library').hidden = !value.libraryFolder;
  get('language').value = value.language || '';
  get('language').disabled = !value.source;
  get('move-hint').hidden = value.clickThrough;
  get('clickthrough').textContent = (value.clickThrough ? 'Move lyrics · ' : 'Finish moving · ') + (mac ? '⌘⇧K' : 'Ctrl+Shift+K');
  get('automatic-color').textContent = value.autoColor ? 'Automatic · ' + (value.autoColor === 'female' ? 'female' : 'male') : 'Automatic';
  get('singer').value = value.singer || 'auto';
  get('scale').value = value.scale || 1; get('scale-out').value = `${Math.round((value.scale || 1) * 100)}%`;
  get('font').value = value.font || 'Segoe UI'; get('offsetX').value = value.offsetX || 0; get('offsetY').value = value.offsetY || 0;
  get('lyricOffset').value = value.lyricOffset || 0;
  renderPreview();
  get('copy').disabled = get('copy-address').disabled = !value.bridgeAddress;
  get('lrcshare-status').textContent = !value.lrcShareStorageAvailable
    ? 'System secure storage is unavailable. The key cannot be saved safely.'
    : value.lrcShareKeyConfigured ? 'LrcShare is enabled alongside the other timed catalogs.' : 'LrcShare is optional. Spotify and YouTube can use other lyric catalogs without a key.';
  if (document.activeElement !== get('lrc-red-contact')) get('lrc-red-contact').value = value.lrcRedContactEmail || '';
  get('lrc-red-status').textContent = value.lrcRedContactEmail
    ? 'lrc.red is enabled. The saved email is sent in its API User-Agent.'
    : 'lrc.red is disabled until a contact email is saved.';
  const connection = { paired: 'Browser paired', mismatch: 'Token mismatch. The browser and desktop have different pairing tokens.',
    missing: 'The extension sent no token. Open Pair your browser extension below.',
    malformed: 'The saved token is incomplete. Replace the whole field in extension options.',
    invalid: 'Invalid playback message. Refresh the music tab.', waiting: mac ? 'Waiting for the browser bridge' : 'Windows media detection · optional browser bridge offline' };
  get('bridge').textContent = value.bridgePort ? `${connection[value.connection]} · ${value.bridgeAddress}` : value.bridgeStatus || 'Bridge unavailable';
  get('bridge-address').textContent = value.bridgeAddress || 'Bridge unavailable';
  get('source').textContent = value.source ? `${value.source.source.toUpperCase()} · ${value.source.title} — ${value.source.artist} · ${value.source.progressQuality}` : 'Waiting for YouTube or Spotify';
  const lookup = value.lookupStatus || { state: 'idle', message: 'Waiting for playback.' };
  get('lyrics-status').textContent = value.lyrics
    ? `${value.lyrics.title || 'Imported lyrics'} · ${value.lyrics.source}${value.lyrics.language ? ` · ${value.lyrics.language}` : ''} · ${value.lyrics.timingGranularity}-timed${value.lyrics.timingProvenance ? ` · ${value.lyrics.timingProvenance}` : ''}`
    : lookup.state === 'loading'
      ? 'Searching timed-lyrics catalogs…'
      : lookup.state === 'no-match'
        ? native ? 'No timed match. Check song details or use the optional browser bridge for captions.' : value.source?.source === 'youtube' ? 'No timed catalog match · waiting for live YouTube captions' : 'No timed catalog match · open Spotify’s Lyrics view for live lines'
        : lookup.state === 'error'
          ? `Timed-lyrics search failed · ${lookup.message}`
          : 'No timed lyrics loaded for current track';
  get('lyrics-credit').hidden = value.lyrics?.source !== 'lrc-red';
  get('lookup-status').textContent = lookup.httpStatus ? `${lookup.message} (HTTP ${lookup.httpStatus})` : lookup.message;
  get('lookup-status').dataset.state = lookup.state;
  if (value.lyrics?.source.startsWith('live-')) {
    get('lookup-status').textContent = 'Following live cues. Word progress is estimated when word timestamps are missing.';
    get('lookup-status').dataset.state = 'found';
  }
  get('retry-lyrics').disabled = lookup.state === 'loading' || !value.source;
}
window.ktv.on('audio-status', message => { get('audio-status').textContent = message; });
get('plain-browser').addEventListener('change', async event => {
  try { fill(state = await window.ktv.updateSettings({ plainBrowser: event.target.checked })); }
  catch (error) { fill(state); get('save-status').textContent = error.message; }
});
get('audio-sync').addEventListener('change', async event => {
  try { fill(state = await window.ktv.updateSettings({ audioSync: event.target.checked })); }
  catch (error) { fill(state); get('audio-status').textContent = error.message; }
});
get('reset-timing').addEventListener('click', async () => {
  try {
    fill(state = await window.ktv.updateSettings({ recording, resetTiming: true }));
    get('sync-status').textContent = '';
  } catch (error) { get('audio-status').textContent = error.message; }
});
get('sync-now').addEventListener('click', async () => {
  try {
    const selected = get('sync-line').selectedOptions[0];
    state = await window.ktv.updateSettings({ recording, syncLine: Number(selected.value), expectedText: selected.dataset.text });
    fill(state);
    get('sync-status').textContent = 'Saved offset of ' + state.lyricOffset + ' seconds.';
  } catch (error) { get('sync-status').textContent = error.message; }
});
for (const id of ['search-track', 'reset-track']) get(id).addEventListener('click', async () => {
  const title = get('track-title').value.trim();
  const artist = get('track-artist').value.trim();
  try {
    const correction = id === 'reset-track' ? null : { title, artist };
    state = await window.ktv.updateSettings({ recording, correction });
    recording = null;
    fill(state);
    get('correction-status').textContent = correction ? 'Saved for this recording.' : 'Using the detected song details.';
  } catch (error) { get('correction-status').textContent = error.message; }
});
for (const id of ['lineCount','rowGap','blueColor','redColor','baseColor','showReadings']) {
  get(id).addEventListener('input', renderPreview);
  get(id).addEventListener('change', async () => {
    const el = get(id);
    const value = el.type === 'checkbox' ? el.checked : ['lineCount','rowGap'].includes(id) ? Number(el.value) : el.value;
    await saveAppearance({ [id]: value });
  });
}
function renderPreview(event) {
  get('rowGap-out').value = get('rowGap').value + ' px';
  const stage = get('preview-stage');
  stage.dataset.ktvStyle = state?.ktvStyle || 'classic';
  stage.style.setProperty('--sample-blue', get('blueColor').value);
  stage.style.setProperty('--sample-red', get('redColor').value);
  stage.style.setProperty('--sample-base', get('baseColor').value);
  stage.style.setProperty('--sample-gap', Math.round(Number(get('rowGap').value) / 2) + 'px');
  stage.style.setProperty('--sample-size', Math.round(27 * Number(get('scale').value)) + 'px');
  stage.style.setProperty('--sample-font', lyricFont(get('font').value));
  stage.classList.toggle('no-readings', !get('showReadings').checked);
  const editing = event?.target?.id || document.activeElement.id;
  const singer = get('singer').value === 'auto' ? state?.autoColor : get('singer').value;
  stage.classList.toggle('female', editing === 'redColor' || (editing !== 'blueColor' && singer === 'female'));
  const count = Number(get('lineCount').value);
  stage.querySelectorAll('.sample-row').forEach((row, index) => { row.hidden = index >= count; });
}
for (const id of ['blueColor', 'redColor']) {
  get(id).addEventListener('focus', renderPreview);
  get(id).addEventListener('blur', () => renderPreview());
}
get('setup-open').addEventListener('click', () => {
  get('advanced-panel').open = true;
  get('pair-details').open = true;
  get('pair-section').scrollIntoView({ block: 'start', behavior: 'smooth' });
});
for (const id of ['singer','language','scale','font','offsetX','offsetY','lyricOffset']) {
  get(id).addEventListener('change', async () => {
    const value = get(id).value;
    await saveAppearance({ [id]: ['singer','language','font'].includes(id) ? value : Number(value) });
  });
  if (['scale','font','singer'].includes(id)) get(id).addEventListener('input', renderPreview);
}
get('scale').addEventListener('input', () => { get('scale-out').value = Math.round(Number(get('scale').value) * 100) + '%'; });
for (const id of ['library','forget-library']) get(id).addEventListener('click', async () => {
  try { state = await window.ktv.libraryFolder(id === 'forget-library'); fill(state); }
  catch (error) { get('library-path').textContent = error.message; }
});
get('clickthrough').addEventListener('click', () => window.ktv.toggleClickThrough());
get('demo').addEventListener('click', () => window.ktv.toggleDemo());
for (const [id, field] of [['copy', 'token'], ['copy-address', 'address']]) {
  const button = get(id);
  button.addEventListener('click', async () => {
    try {
      await window.ktv.copyPairing(field);
      button.textContent = 'Copied';
    } catch { button.textContent = 'Copy failed'; }
    setTimeout(() => button.textContent = 'Copy ' + field, 1800);
  });
}
get('folder').addEventListener('click', () => window.ktv.openExtensionFolder());
get('save-lrcshare-key').addEventListener('click', async () => {
  const button = get('save-lrcshare-key');
  button.disabled = true;
  try {
    state = await window.ktv.setLrcShareKey(get('lrcshare-key').value);
    get('lrcshare-key').value = '';
    fill(state);
    get('lrcshare-status').textContent = 'API key saved encrypted. The current track lookup was retried.';
  } catch (error) { get('lrcshare-status').textContent = error.message; }
  finally { button.disabled = false; }
});
get('remove-lrcshare-key').addEventListener('click', async () => {
  try {
    state = await window.ktv.setLrcShareKey('');
    get('lrcshare-key').value = '';
    fill(state);
    get('lrcshare-status').textContent = 'API key removed. LRCLIB and YouTube captions remain available.';
  } catch (error) { get('lrcshare-status').textContent = error.message; }
});
get('lrcshare-help').addEventListener('click', () => window.ktv.openLrcShareDocs());
get('save-lrc-red-contact').addEventListener('click', async () => {
  const button = get('save-lrc-red-contact');
  button.disabled = true;
  try {
    state = await window.ktv.setLrcRedContactEmail(get('lrc-red-contact').value);
    fill(state);
    get('lrc-red-status').textContent = state.lrcRedContactEmail
      ? 'lrc.red enabled and current track lookup retried.'
      : 'lrc.red disabled.';
  } catch (error) { get('lrc-red-status').textContent = error.message; }
  finally { button.disabled = false; }
});
get('remove-lrc-red-contact').addEventListener('click', async () => {
  try {
    state = await window.ktv.setLrcRedContactEmail('');
    fill(state);
    get('lrc-red-status').textContent = 'lrc.red disabled. LRCLIB and YouTube caption fallback remain available.';
  } catch (error) { get('lrc-red-status').textContent = error.message; }
});
get('lrc-red-help').addEventListener('click', () => window.ktv.openLrcRedDocs());
get('lyrics-credit').addEventListener('click', () => window.ktv.openLrcRedSite());
get('retry-lyrics').addEventListener('click', async () => { get('retry-lyrics').disabled = true; try { await window.ktv.retryLyrics(); } catch (error) { get('lookup-status').textContent = error.message; } });
get('import').addEventListener('click', async () => { try { const result = await window.ktv.pickLyrics(); const format = ({ 'ultrastar-import': 'UltraStar', 'ass-import': 'ASS karaoke', 'lrc-import': 'LRC', 'user-import': 'JSON' })[result.format]; get('import-status').textContent = result.canceled ? '' : `Imported ${result.lines} lines${format ? ` · ${format}` : ''}`; } catch (error) { get('import-status').textContent = error.message; } });
get('preview-readings').addEventListener('click', async () => {
  try {
    const result = await window.ktv.previewReadings(get('reading-pairs').value);
    get('reading-status').textContent = `Preview: ${result.matchedLines} timed lines matched · ${result.unmatchedPairs} pronunciation pairs unmatched · ${result.unmatchedLyrics} lyric lines unmatched.`;
  } catch (error) { get('reading-status').textContent = error.message; }
});
get('apply-readings').addEventListener('click', async () => {
  try {
    const result = await window.ktv.applyReadings(get('reading-pairs').value);
    get('reading-status').textContent = `Applied to ${result.matchedLines} timed lines · ${result.unmatchedPairs} pronunciation pairs unmatched · ${result.unmatchedLyrics} lyric lines unmatched.`;
  } catch (error) { get('reading-status').textContent = error.message; }
});
window.ktv.on('settings-init', value => { state = value; fill(value); }); window.ktv.on('settings-state', value => { state = value; fill(value); }); window.ktv.on('source-status', value => { get('source').textContent = value ? `${value.source.toUpperCase()} · ${value.title} — ${value.artist} · ${value.progressQuality}` : 'Waiting for YouTube or Spotify'; });
window.ktv.getState().then(value => { state = value.publicState; fill(state); });

