import { app, BrowserWindow, clipboard, Tray, Menu, ipcMain, globalShortcut, dialog, shell, screen, safeStorage } from 'electron';
import { isMainDocument, loadPairing, openSecretStorage, readLyricsImport, restrictWindow } from './desktop-security.js';
import { readFile } from 'node:fs/promises';
import { loadProfile, saveProfile, queueProfileSave } from './core/state-store.js';
import path from 'node:path';
import { appearance, appearanceDefaults, fitStage, isLyricFont } from './core/appearance.js';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startBridge } from './bridge.js';
import { cacheKey, parseImportedLyrics } from './core/lyrics.js';
import { LookupCoordinator } from './core/lookup.js';
import { hasUsableLyricText } from './core/lrclib-match.js';
import { lookupKugou } from './core/kugou.js';
import { lookupLrclib } from './core/catalog-search.js';
import { resolveVideoSong } from './core/song-chapters.js';
import { projectPosition } from './core/clock.js';
import { matchingCaptionLine, alignCaptionLyrics, canPreviewEdit, cueCorrection } from './core/align-captions.js';
import { findLocalLyrics, clearLocalLibraryCache } from './core/local-library.js';
import { mergePronunciations } from './core/pronunciation.js';
import { addMandarinPinyin } from './core/pinyin.js';
import { isLive, canUseLiveCaptionFallback, shouldRequestLiveCaptions } from './core/caption-fallback.js';
import { LiveCaptionSession, captionSnapshot } from './core/live-caption-session.js';
import { refineYoutubeCaptionCue } from './core/refine-youtube-caption.js';
import { scaleBoundsFromCenter } from './core/geometry.js';
import { createLrcShareProvider } from './core/lrcshare.js';
import { addRomanization, addRomanizationAsync } from './core/romanization.js';
import { createKaraokeMugenProvider } from './core/karaoke-mugen.js';
import { createLrcRedProvider } from './core/lrc-red.js';
import { selectBestTimedLyrics } from './core/lyrics-quality.js';
import { normalizeYouTubeTrackIdentity } from './core/youtube-track-identity.js';
import { inferLyricsLanguage, acceptsCaption, scriptHint, matchesOriginalScript } from './core/caption-language.js';
import { artistKey, lookupSinger } from './core/singer-color.js';
import { WindowsMediaMonitor } from './core/windows-media.js';
import { playbackAction } from './core/playback-filter.js';
import { AudioSync, audioTiming, modelRoot, python } from './core/audio-sync.js';
import { existsSync } from 'node:fs';

app.disableHardwareAcceleration();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dragShortcut = process.platform === 'darwin' ? '⌘⇧K' : 'Ctrl+Shift+K';
const icon = path.join(__dirname, process.platform === 'darwin' ? 'ktv.png' : 'ktv.ico');
const extensionPath = path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'extension');
const STORE = path.join(app.getPath('userData'), 'ktv-state.json');
const CATALOG_TIMEOUT_MS = 8_000;
const LOOKUP_RESOLVER_VERSION = 12;
const defaults = { ...appearanceDefaults, artistColors: {}, preferences: {}, libraryFolder: '', singer: 'auto', scale: 1, font: 'Segoe UI', offsetX: 0, offsetY: 0, lyricOffset: 0, clickThrough: true, bridgePort: 51234, lyrics: null, cache: {}, lastSource: null, hasLaunched: false, lrcRedContactEmail: '' };
let state = defaults;
let overlay;
let settingsWindow;
let pairingToken;
let secretStorage;
let keyRevision = 0;
const overlayURL = pathToFileURL(path.join(__dirname, 'renderer', 'overlay.html')).href;
let settingsURL;
let tray;
let bridge;
let currentPlayback = null;
let chapterSheets = {};
let alternate = null;
const writeProfile = queueProfileSave(() => saveProfile(STORE, { ...state, lyrics: null, clickThrough: true }));
function reportSaveError(error) { console.error('KTV settings save failed', error.code || error.name); }
function trackPrefs() { return state.preferences[state.lastSource] || {}; }
let lookupGeneration = 0;
let lookup;
let lrcShareProvider;
let lrcShareProviderCipher = '';
let karaokeMugenProvider;
let lrcRedProvider;
let lrcRedContactEmail = '';
let persistBoundsTimer;
let playbackTimeout;
let interactionTimeout;
function resetInteractionTimeout() {
  clearTimeout(interactionTimeout);
  if (!state.clickThrough) interactionTimeout = setTimeout(() => toggleClickThrough().catch(reportSaveError), 30000);
}
let bridgeError = '';
let connection = 'waiting';
function onBridgeStatus(status) {
  if (!status.connection || status.connection === connection) return;
  connection = status.connection;
  console.info('Browser bridge', connection);
  if (settingsWindow && !settingsWindow.isDestroyed()) sendSettings('settings-state', publicState());
}
let lookupStatus = { state: 'idle', message: 'Waiting for playback.', httpStatus: null, updatedAt: Date.now() };
const liveCaptionSession = new LiveCaptionSession();
let liveCaptionSignature = '';
let captionGeneration = 0;
let resolveOverlayReady;
const overlayReady = new Promise(resolve => { resolveOverlayReady = resolve; });
const smokeMode = process.argv.includes('--smoke');
const installed = file => existsSync(path.join(modelRoot, file));
const syncAvailable = process.platform === 'win32' && existsSync(python) &&
  (installed('sync-small/model.bin') || installed('sync-model/model.bin'));
const audioSync = new AudioSync({
  onStatus: message => sendSettings('audio-status', message),
  onMatch(key, lyrics, timing) {
    if (state.lastSource !== key || !state.audioSync || !currentPlayback?.playing ||
        Number.isFinite(trackPrefs().lyricOffset) || lyrics !== audioCandidate()) return;
    (state.preferences[key] ||= {}).audioTiming = timing;
    if (state.lyrics?.previewEdit) {
      state.lyrics = { ...lyrics, previewEdit: false, audioEdit: true, timingProvenance: 'LRCLIB · synchronized to Chrome audio' };
      lookupStatus = { state: 'found', message: state.lyrics.timingProvenance, updatedAt: Date.now() };
    } else if (!state.lyrics) promoteAlternate();
    broadcastConfig();
    persist().catch(reportSaveError);
  }
});

function audioCandidate() {
  if (lookupStatus.state === 'loading') return null;
  return state.lyrics || alternate;
}
function promoteAlternate() {
  if (!alternate || state.lyrics || !automaticTiming(alternate)) return;
  state.lyrics = addRomanization(prepareLyrics({ ...alternate, audioEdit: true,
    timingProvenance: 'LRCLIB · synchronized to Chrome audio' }, currentPlayback));
  lookupStatus = { state: 'found', message: state.lyrics.timingProvenance, updatedAt: Date.now() };
  const initial = state.lyrics;
  addRomanizationAsync(initial).then(result => {
    if (state.lyrics === initial && result !== initial) { state.lyrics = result; broadcastConfig(); }
  }).catch(() => {});
}
function updateAudioSync() {
  audioSync.update({ enabled: !smokeMode && syncAvailable && state.audioSync === true && currentPlayback?.chromeAudio !== false,
    key: state.lastSource, playback: currentPlayback, lyrics: audioCandidate(), prefs: trackPrefs() });
}
function automaticTiming(lyrics = state.lyrics) {
  return state.audioSync === true ? audioTiming(lyrics, trackPrefs(), currentPlayback) : null;
}
function currentOffset() {
  return trackPrefs().lyricOffset ?? automaticTiming()?.offset ?? currentPlayback?.chapterOffset ?? state.lyricOffset;
}
const smokeErrors = [];
const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) app.quit();
else app.on('second-instance', () => { overlay?.showInactive(); createSettings(); });

function persist() {
  if (smokeMode) return Promise.resolve();
  return writeProfile();
}
async function loadState() {
  secretStorage = await openSecretStorage(safeStorage, { smokeMode });
  if (smokeMode) {
    state = { ...defaults };
    pairingToken = await loadPairing(state, secretStorage);
    lookup = new LookupCoordinator({ store: state.cache });
    return;
  }
  const saved = await loadProfile(STORE);
  state = { ...defaults, ...saved, ...appearance(saved) };
  if (!state.cache || typeof state.cache !== 'object' || Array.isArray(state.cache)) state.cache = {};
  if (!state.preferences || typeof state.preferences !== 'object') state.preferences = {};
  state.lyrics = null;
  for (const [key, entry] of Object.entries(state.cache)) {
    if (saved.animeCatalogVersion !== 1 && !entry?.value && !entry?.alternate && !entry?.manual && /(?:opening|ending|op|ed)\s*\d*\s*full\b/i.test(key)) delete state.cache[key];
  }
  state.animeCatalogVersion = 1;
  if (saved.lookupResolverVersion !== LOOKUP_RESOLVER_VERSION) {
    for (const [key, entry] of Object.entries(state.cache)) {
      const lines = entry?.value?.lines;
      const staleSweep = entry?.value?.source === 'lrclib' && Array.isArray(lines) && lines.some(line =>
        line?.end - line?.start > 9 && Array.isArray(line.tokens) && line.tokens.every(token => !Number.isFinite(token?.start)));
      if (!entry?.manual && (entry?.value?.source === 'kugou' || staleSweep)) {
        delete state.cache[key];
        continue;
      }
      if (entry?.alternate && !entry.alternate.catalogDuration && !entry.value) { delete state.cache[key]; continue; }
      if (!Array.isArray(lines) || !lines.some(line => hasUsableLyricText(line?.text || line?.tokens?.map(token => token?.text || '').join(' ')))) delete state.cache[key];
    }
    state.lookupResolverVersion = LOOKUP_RESOLVER_VERSION;
  }
  pairingToken = await loadPairing(state, secretStorage);
  if (!Number.isInteger(state.bridgePort) || state.bridgePort < 1024 || state.bridgePort > 65535) state.bridgePort = defaults.bridgePort;
  if (!state.cache || typeof state.cache !== 'object' || Array.isArray(state.cache)) state.cache = {};
  if ((!saved.artistColors && state.singer === 'male') || !['auto', 'male', 'female'].includes(state.singer)) state.singer = 'auto';
  if (!state.artistColors || typeof state.artistColors !== 'object') state.artistColors = {};
  if (!Number.isFinite(state.scale)) state.scale = 1;
  state.scale = Math.max(.7, Math.min(2, state.scale));
  if (!isLyricFont(state.font)) state.font = 'Segoe UI';
  if (!Number.isFinite(state.offsetX)) state.offsetX = 0;
  if (!Number.isFinite(state.offsetY)) state.offsetY = 0;
  if (!Number.isFinite(state.lyricOffset)) state.lyricOffset = 0;
  for (const [key, entry] of Object.entries(state.cache)) {
    if (entry?.manual || /-import$/.test(entry?.value?.source)) entry.expiresAt = Number.MAX_SAFE_INTEGER;
    else if (!entry || entry.expiresAt < Date.now()) delete state.cache[key];
  }
  // Always start in pass-through mode, even when an older saved state left edit mode enabled.
  state.clickThrough = true;
  state.lastSource = null;
  lookup = new LookupCoordinator({ store: state.cache });
}
function sendOverlay(channel, payload) { if (overlay && !overlay.isDestroyed()) overlay.webContents.send(channel, payload); }
function sendSettings(channel, payload) { if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.webContents.send(channel, payload); }
function createOverlay() {
  const display = screen.getPrimaryDisplay();
  const bounds = state.bounds || { x: display.workArea.x + Math.round((display.workArea.width - 760) / 2), y: display.workArea.y + Math.max(24, display.workArea.height - 330), width: 760, height: 268 };
  overlay = new BrowserWindow({
    ...fitStage(bounds, state, screen.getDisplayMatching(bounds).workArea), skipTaskbar: true, icon, minWidth: 440, minHeight: 190, transparent: true, frame: false,
    resizable: true, alwaysOnTop: true, show: !smokeMode, hasShadow: false, backgroundColor: '#00000000',
    webPreferences: { backgroundThrottling: !smokeMode, preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  restrictWindow(overlay);
  overlay.setAlwaysOnTop(true, 'screen-saver');
  if (process.platform === 'darwin') overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlay.setIgnoreMouseEvents(state.clickThrough);
  observeWindowErrors(overlay, 'overlay');
  overlay.loadFile(path.join(__dirname, 'renderer', 'overlay.html'));
  overlay.webContents.on('context-menu', event => event.preventDefault());
  overlay.on('closed', () => { overlay = null; });
  const saveBounds = () => {
    clearTimeout(persistBoundsTimer);
    persistBoundsTimer = setTimeout(() => { if (overlay && !overlay.isDestroyed()) { state.bounds = overlay.getBounds(); persist().catch(() => {}); } }, 350);
  };
  overlay.on('moved', saveBounds);
  overlay.on('resized', saveBounds);
  overlay.once('ready-to-show', () => { sendOverlay('state', { state: overlayState(), playback: currentPlayback, lookupStatus }); resolveOverlayReady(); });
}
function showOverlayContextMenu() {
  if (state.clickThrough || !overlay || overlay.isDestroyed()) return false;
  resetInteractionTimeout();
  Menu.buildFromTemplate([
    { label: 'Show / hide lyrics', click: () => overlay?.isVisible() ? overlay.hide() : overlay?.show() },
    { label: 'Show / hide settings', click: () => settingsWindow?.isVisible() ? settingsWindow.hide() : createSettings() },
    { type: 'separator' },
    { label: 'Return to click-through', click: () => { if (!state.clickThrough) toggleClickThrough(); } }
  ]).popup({ window: overlay });
  return true;
}
function createSettings(welcome = false) {
  if (settingsWindow && !settingsWindow.isDestroyed()) { if (settingsWindow.isMinimized()) settingsWindow.restore(); settingsWindow.show(); settingsWindow.focus(); return; }
  settingsWindow = new BrowserWindow({ skipTaskbar: true, icon, autoHideMenuBar: true, show: false, width: 560, height: 760, minWidth: 500, minHeight: 620, title: 'KTV Overlay Settings', backgroundColor: '#c4d4e5', webPreferences: { backgroundThrottling: !smokeMode, preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  restrictWindow(settingsWindow);
  settingsURL = pathToFileURL(path.join(__dirname, 'renderer', 'settings.html')).href + (welcome === true ? '?welcome=1' : '');
  settingsWindow.on('minimize', () => settingsWindow?.hide());
  observeWindowErrors(settingsWindow, 'settings');
  settingsWindow.once('ready-to-show', () => {
    if (!smokeMode && settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.show();
  });
  settingsWindow.loadFile(path.join(__dirname, 'renderer', 'settings.html'), welcome === true ? {query:{welcome:'1'}} : {});
  settingsWindow.on('closed', () => { settingsWindow = null; });
  settingsWindow.webContents.once('did-finish-load', () => settingsWindow.webContents.send('settings-init', publicState()));
}
function publicState() {
  return { ...appearance(state), plainBrowser:state.plainBrowser === true, windowsStatus, transport:currentPlayback?.transport, connection, autoColor: state.artistColors['artist:' + artistName()]?.color, libraryFolder: state.libraryFolder, language: trackPrefs().language || '', singer: trackPrefs().singer || state.singer, scale: state.scale, font: state.font, offsetX: state.offsetX, offsetY: state.offsetY, lyricOffset: currentOffset(),
    audioSync: state.audioSync === true, syncAvailable, audioStatus: audioSync.status,
    clickThrough: state.clickThrough, lrcShareKeyConfigured: Boolean(state.lrcShareApiKeyEncrypted), lrcShareStorageAvailable: Boolean(secretStorage), lrcRedContactEmail: state.lrcRedContactEmail || '', bridgePort: bridge?.port ?? null, bridgeAddress: bridge ? `http://127.0.0.1:${bridge.port}` : '', bridgeStatus: bridgeError || (bridge ? 'connected' : 'unavailable'),
    lookupStatus,
    syncLines: state.lyrics && !isLive(state.lyrics) ? state.lyrics.lines.map(line => [line.start, line.text.slice(0,100)]) : [],
    source: currentPlayback ? { key: state.lastSource, lookupTitle: currentPlayback.lookupTitle || currentPlayback.title, lookupArtist: currentPlayback.lookupArtist || currentPlayback.artist, title: currentPlayback.title, artist: currentPlayback.artist, source: currentPlayback.transport === 'windows-media' && currentPlayback.source === 'youtube' ? 'browser' : currentPlayback.source, playing: currentPlayback.playing, progressQuality: currentPlayback.progressQuality } : null,
    lyrics: state.lyrics ? { title: state.lyrics.title, artist: state.lyrics.artist, source: state.lyrics.libraryFormat || state.lyrics.source, language: state.lyrics.language, timingGranularity: state.lyrics.timingGranularity, timingProvenance: state.lyrics.timingProvenance || '' } : null };
}
function artistName() {
  return artistKey(currentPlayback?.lookupArtist || currentPlayback?.artist);
}
function resolvedSinger() {
  const preference = trackPrefs().singer || state.singer;
  if (preference !== 'auto') return preference;
  return state.artistColors['artist:' + artistName()]?.color || 'male';
}
const pendingArtists = new Set();
async function resolveSingerColor() {
  const artist = artistName();
  if (!artist || (trackPrefs().singer || state.singer) !== 'auto') return;
  const key = 'artist:' + artist;
  if (pendingArtists.has(key) || state.artistColors[key]?.expiresAt > Date.now()) return;
  pendingArtists.add(key);
  try {
    const color = await lookupSinger(artist).catch(() => '');
    state.artistColors[key] = { color, expiresAt: Date.now() + (color ? 30 * 86400000 : 3600000) };
    if (artist === artistName() && color) broadcastConfig();
    await persist();
  } finally { pendingArtists.delete(key); }
}
function overlayState() {
  return { ...appearance(state), singer: resolvedSinger(), scale: state.scale, font: state.font,
    lyricOffset: currentOffset(), clickThrough: state.clickThrough, lyrics: state.lyrics };
}
function broadcastConfig() {
  updateAudioSync();
  sendOverlay('state', { state: overlayState(), playback: currentPlayback, lookupStatus });
  if (settingsWindow && !settingsWindow.isDestroyed()) sendSettings('settings-state', publicState());
}
function needsLiveCaptions(playback) {
  playback = resolveVideoSong(playback, chapterSheets);
  if (!playback.playing || playbackAction(currentPlayback, playback) !== 'accept') return false;
  const key = cacheKey(playback, state);
  if (state.lastSource !== key || lookupStatus.state === 'loading') return false;
  if (state.lyrics?.audioEdit || automaticTiming()) return false;
  if (state.lyrics?.previewEdit) return !trackPrefs().synced;
  return shouldRequestLiveCaptions(playback, { sameSource: state.lastSource === key, cached: state.cache[key], currentLyrics: state.lyrics });
}
function prepareLyrics(lyrics, playback = {}) {
  if (!lyrics) return null;
  const language = inferLyricsLanguage(lyrics, playback);
  return addMandarinPinyin(language ? { ...lyrics, language } : lyrics);
}
function clearCaptions() {
  liveCaptionSession.clear();
  liveCaptionSignature = '';
  captionGeneration++;
  if (isLive(state.lyrics)) state.lyrics = null;
}
function endPlayback() {
  clearTimeout(playbackTimeout);
  lookup.cancel();
  lookupGeneration++;
  clearCaptions();
  currentPlayback = null;
  state.lastSource = null;
  state.lyrics = null;
  if (!state.clickThrough) toggleClickThrough().catch(reportSaveError);
  alternate = null;
  lookupStatus = { state: 'idle', message: 'Waiting for music.', updatedAt: Date.now() };
  broadcastConfig();
}
let browserActiveAt = 0;
let windowsStatus = process.platform === 'win32' ? 'ready' : 'unavailable';
const media = new WindowsMediaMonitor({
  allowPlain: () => state.plainBrowser === true,
  script: app.isPackaged ? path.join(process.resourcesPath,'scripts','Read-WindowsMedia.ps1') : undefined,
  onPlayback(playback) {
    windowsStatus = 'ready';
    if (Date.now() - browserActiveAt < 5000) return;
    if (currentPlayback && currentPlayback.transport !== 'windows-media' && !currentPlayback.playing &&
        currentPlayback.title === playback.title && Date.now() - currentPlayback.receivedAt < 5000) return;
    onPlayback(playback);
  },
  onIdle() { if (currentPlayback?.transport === 'windows-media') endPlayback(); },
  onError() { windowsStatus = 'unavailable'; sendSettings('settings-state', publicState()); }
});
function onPlayback(playback) {
  if (smokeMode) return;
  playback = resolveVideoSong(playback, chapterSheets);
  const browserTakeover = currentPlayback?.transport === 'windows-media' && !playback.transport && playback.playing;
  const action = playbackAction(browserTakeover ? null : currentPlayback, playback);
  if (action === 'ignore') return;
  if (action === 'clear') return endPlayback();
  if (!playback.transport && playback.playing) browserActiveAt = Date.now();
  const key = cacheKey(playback, state);
  if (playback.plain) playback.detected = { lookupTitle: playback.title, lookupArtist: playback.artist };
  if (Number.isFinite(playback.chapterStart)) playback.detected ??= { lookupTitle:playback.title, lookupArtist:playback.artist };
  playback.detected ??= playback.source === 'youtube' ? normalizeYouTubeTrackIdentity(playback)
    : { lookupTitle: playback.lookupTitle || playback.title, lookupArtist: playback.lookupArtist || playback.artist };
  const correction = state.preferences[key]?.correction;
  Object.assign(playback, correction ? { lookupTitle: correction.title, lookupArtist: correction.artist } : playback.detected);
  const changed = state.lastSource !== key;
  const seek = currentPlayback && Math.abs(playback.position - projectPosition(currentPlayback, playback.receivedAt)) > 1.5;
  if (changed || seek) { clearCaptions(); audioSync.reset(); }
  playback.progressQuality = playback.transport === 'windows-media' ? 'Windows media clock' : Number.isFinite(playback.chapterStart) ? 'song chapter · video clock' : playback.source === 'youtube' ? 'video clock' : 'observed estimate';
  playback.originalLanguage ??= playback.language;
  playback.language = state.preferences[key]?.language || scriptHint({ ...playback, language: playback.originalLanguage });
  currentPlayback = playback;
  clearTimeout(playbackTimeout);
  playbackTimeout = setTimeout(endPlayback, 5500);
  if (changed) {
    const entry = state.cache[key];
    if (entry?.value && !entry.manual && !/-import$/.test(entry.value.source) &&
        !matchesOriginalScript(entry.value.lines.map(line => line.text).join(' '), playback.language)) delete state.cache[key];
    lookup.cancel();
    const generation = ++lookupGeneration;
    state.lastSource = key;
    state.lyrics = null;
    resolveSingerColor().catch(reportSaveError);
    alternate = state.cache[key]?.alternate || null;
    lookupStatus = { state: 'loading', message: 'Looking up timed lyrics…', updatedAt: Date.now() };
    broadcastConfig();
    if (playback.duration >= 1 && playback.duration <= 3600) {
      fetchLyrics(playback, key, generation);
    } else {
      lookupStatus = { state: 'no-match', message: 'Waiting for live lyrics for this recording.', updatedAt: Date.now() };
      broadcastConfig();
    }
  } else if (seek) broadcastConfig();
  else { updateAudioSync(); sendOverlay('playback', playback); }
  if (alternate && !playback.language) playback.language = inferLyricsLanguage(alternate);
  if (alternate && !state.lyrics && playback.language && liveCaptionSession.lines.length && !acceptsCaption(playback) && playback.caption) clearCaptions();
  if (!acceptsCaption(playback)) {
    if (playback.nextCaption) showLiveLyrics();
    return;
  }
  const cached = state.cache[key]?.value;
  if (cached?.source === 'youtube-captions') {
    const refined = refineYoutubeCaptionCue(cached, playback.caption);
    if (refined !== cached) {
      state.cache[key].value = refined;
      if (state.lyrics?.source === 'youtube-captions') state.lyrics = refined;
      persist().catch(reportSaveError);
      broadcastConfig();
    }
  }
  if (state.lyrics && !isLive(state.lyrics) && (!state.lyrics.previewEdit || automaticTiming())) return;
  liveCaptionSession.update(playback);
  if (state.lyrics?.previewEdit && !trackPrefs().synced && liveCaptionSession.lines.length) state.lyrics = null;
  showLiveLyrics();
}

function showLiveLyrics() {
  const playback = currentPlayback;
  if (!playback || !canUseLiveCaptionFallback(state.lyrics, lookupStatus)) return;
  const upcoming = playback.nextCaption && acceptsCaption({ ...playback, caption: playback.nextCaption }) ? playback.nextCaption : null;
  const { lines, signature } = captionSnapshot(liveCaptionSession.lines, upcoming);
  if (!lines.length || signature === liveCaptionSignature) return;
  liveCaptionSignature = signature;
  const generation = ++captionGeneration;
  const spotify = playback.source === 'spotify';
  const preview = lines.at(-1).preview ? lines.pop() : null;
  const latest = lines.at(-1) || preview;
  const aligned = alternate && alignCaptionLyrics(alternate, liveCaptionSession.lines.slice(-32), playback.duration);
  // Only replace the active cue when the catalog and the observed words agree.
  const alignedLine = lines.length && !playback.caption?.words && matchingCaptionLine(aligned, latest);
  const visibleLines = alignedLine ? [...lines.slice(0, -1), {
    ...alignedLine, start: latest.start, end: latest.end,
    tokens: alignedLine.tokens.map(token => {
      const result = { ...token };
      for (const field of ['start','end','estimatedStart','estimatedEnd']) {
        if (Number.isFinite(result[field])) result[field] = Math.max(latest.start, Math.min(latest.end, result[field]));
      }
      return result;
    })
  }] : lines;
  if (preview) visibleLines.push(preview);
  const lyrics = { title: playback.lookupTitle || playback.title, artist: playback.lookupArtist || playback.artist,
    source: spotify ? 'live-spotify-lyrics' : 'live-youtube-captions',
    timingGranularity: latest.tokens[0]?.timingSource === 'caption-word' ? 'token' : 'caption-cue',
    timingProvenance: latest.tokens[0]?.timingSource === 'caption-word' ? 'YouTube word offsets' : alignedLine ? aligned.timingProvenance :
      spotify ? 'visible Spotify lyric observation' : (playback.caption?.method === 'text-track' || preview) ? 'YouTube cue times' : 'visible YouTube caption observation',
    lines: visibleLines };
  const prepared = prepareLyrics(lyrics, playback);
  state.lyrics = addRomanization(prepared);
  broadcastConfig();
  const immediate = state.lyrics;
  addRomanizationAsync(immediate).then(result => {
    if (generation !== captionGeneration || !isLive(state.lyrics) || result === immediate) return;
    state.lyrics = result;
    broadcastConfig();
  }).catch(() => {});
}
async function toggleClickThrough() {
  state.clickThrough = !state.clickThrough;
  resetInteractionTimeout();
  overlay?.setIgnoreMouseEvents(state.clickThrough);
  await persist(); broadcastConfig(); updateTrayMenu(); return state.clickThrough;
}
function updateTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show / hide overlay', click: () => overlay?.isVisible() ? overlay.hide() : overlay?.show() },
    { label: 'Settings', click: createSettings },
    { label: `${state.clickThrough ? 'Move lyrics' : 'Return to click-through'} (${dragShortcut})`, click: toggleClickThrough },
    { type: 'separator' }, { label: 'Quit', click: () => app.quit() }
  ]));
}
async function fetchLyrics(playback, key, generation) {
  const cached = state.cache[key];
  const manual = cached?.manual || ['ass-import', 'user-import', 'ultrastar-import', 'lrc-import'].includes(cached?.value?.source);
  try {
    let value = null;
    if (!manual && state.libraryFolder) {
      value = await findLocalLyrics(state.libraryFolder, playback, { signal: AbortSignal.timeout(3000) }).catch(() => null);
      if (generation !== lookupGeneration) return;
    }
    const fromCache = !value && cached?.expiresAt > Date.now();
    if (!value) value = await lookup.getOrFetch(key, async signal => {
      let providerFailure = null;
      const providerTasks = [];
      if (state.lrcShareApiKeyEncrypted && secretStorage) {
        providerTasks.push(async () => {
          if (!lrcShareProvider || lrcShareProviderCipher !== state.lrcShareApiKeyEncrypted) {
            const saved = state.lrcShareApiKeyEncrypted;
            const { value: apiKey, ciphertext } = await secretStorage.decrypt(saved);
            signal.throwIfAborted();
            if (saved !== state.lrcShareApiKeyEncrypted) return null;
            if (saved !== ciphertext) {
              state.lrcShareApiKeyEncrypted = ciphertext;
              persist().catch(reportSaveError);
            }
            lrcShareProvider = createLrcShareProvider({ apiKey });
            lrcShareProviderCipher = state.lrcShareApiKeyEncrypted;
          }
          const providerSignal = AbortSignal.any([signal, AbortSignal.timeout(CATALOG_TIMEOUT_MS)]);
          return lrcShareProvider.lookup({ title: playback.lookupTitle || playback.title, artist: playback.lookupArtist || playback.artist }, { signal: providerSignal });
        });
      }
      providerTasks.push(async () => {
        karaokeMugenProvider ||= createKaraokeMugenProvider();
        const providerSignal = AbortSignal.any([signal, AbortSignal.timeout(CATALOG_TIMEOUT_MS)]);
        return karaokeMugenProvider.lookup({
          title: playback.lookupTitle || playback.title,
          artist: playback.lookupArtist || playback.artist,
          duration: playback.duration
        }, { signal: providerSignal });
      });
      if (state.lrcRedContactEmail) {
        providerTasks.push(async () => {
          if (!lrcRedProvider || lrcRedContactEmail !== state.lrcRedContactEmail) {
            lrcRedProvider = createLrcRedProvider({ contactEmail: state.lrcRedContactEmail });
            lrcRedContactEmail = state.lrcRedContactEmail;
          }
          const providerSignal = AbortSignal.any([signal, AbortSignal.timeout(CATALOG_TIMEOUT_MS)]);
          return lrcRedProvider.lookup({
            title: playback.lookupTitle || playback.title,
            artist: playback.lookupArtist || playback.artist,
            album: playback.album,
            duration: playback.duration,
            isrc: playback.isrc
          }, { signal: providerSignal });
        });
      }
      providerTasks.push(() => lookupLrclib(playback, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(CATALOG_TIMEOUT_MS)]),
        onAlternate: lyrics => { if (generation === lookupGeneration) alternate = lyrics; }
      }));
      const providerResults = await Promise.allSettled(providerTasks.map(task => task()));
      signal.throwIfAborted();
      const candidates = providerResults.flatMap(result => {
        if (result.status === 'fulfilled') return result.value?.lines?.length ? [result.value] : [];
        providerFailure ||= result.reason;
        return [];
      });
      const originals = candidates.filter(item => !item.romanizedOnly &&
        matchesOriginalScript(item.lines.map(line => line.text).join(' '), playback.language));
      const best = selectBestTimedLyrics(originals.length || playback.language ? originals : candidates.filter(item => item.romanizedOnly));
      if (!best) {
        const fallback = await lookupKugou(playback, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(4500)])
        }).catch(error => { providerFailure ||= error; return null; });
        if (fallback) return fallback;
      }
      if (!best && providerFailure && !alternate) throw providerFailure;
      return best;
    });
    if (generation !== lookupGeneration || value === undefined) return;
    if (!value && alternate) {
      if (state.cache[key]) state.cache[key].alternate = alternate;
      if (!currentPlayback.language) currentPlayback.language = inferLyricsLanguage(alternate);
      if (!playback.language) playback.language = currentPlayback.language;
      if (currentPlayback.caption && !acceptsCaption(currentPlayback)) clearCaptions();
    }
    if (!value && alternate && automaticTiming(alternate)) {
      value = { ...alternate, audioEdit: true, timingProvenance: 'LRCLIB · synchronized to Chrome audio' };
    } else if (!value && alternate && (trackPrefs().synced || (!liveCaptionSession.lines.length && canPreviewEdit(alternate, playback)))) {
      value = { ...alternate, previewEdit: true, timingProvenance: trackPrefs().synced ?
        'LRCLIB · manually synchronized edit' : 'LRCLIB · different video length, timing approximate. Use Sync a line to adjust.' };
    }
    if (value) {
      value = await addRomanizationAsync(prepareLyrics(value, playback));
      if (generation !== lookupGeneration) return;
      if (value.previewEdit && !trackPrefs().synced && liveCaptionSession.lines.length) value = null;
      if (value && !value.previewEdit && !value.audioEdit && value.source !== 'local-library' && state.cache[key]) state.cache[key].value = value;
      if (value) clearCaptions();
    }
    state.lyrics = value;
    lookupStatus = value
      ? { state: 'found', message: (fromCache ? 'Cached · ' : '') + (value.timingProvenance || 'Timed lyrics loaded.') + (value.romanizedOnly ? ' Only romanized text was available.' : ''), updatedAt: Date.now() }
      : { state: 'no-match', message: alternate ? 'A different edit was found. Waiting for matching original captions.' : 'No timed match. Waiting for original captions or an import.', updatedAt: Date.now() };
    broadcastConfig();
    if (!value) showLiveLyrics();
    persist().catch(reportSaveError);
  } catch (error) {
    if (generation !== lookupGeneration) return;
    lookupStatus = { state: 'error', message: error.name === 'TimeoutError' ? 'A catalog timed out. Live lyrics are still available.' :
      'Catalog unavailable. Live lyrics are still available.', httpStatus: error.status, updatedAt: Date.now() };
    broadcastConfig();
    showLiveLyrics();
  }
}

function retryCurrent() {
  if (!currentPlayback) return;
  const key = cacheKey(currentPlayback, state);
  const entry = state.cache[key];
  if (!entry?.manual && !['ass-import','user-import','ultrastar-import','lrc-import'].includes(entry?.value?.source)) delete state.cache[key];
  clearLocalLibraryCache();
  state.lastSource = null;
  onPlayback({ ...currentPlayback, position: projectPosition(currentPlayback), receivedAt: Date.now() });
}

function handle(channel, allow, callback) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!allow(event)) throw new Error('Unauthorized window.');
    return callback(event, ...args);
  });
}
const fromOverlay = event => isMainDocument(event, overlay, overlayURL);
const fromSettings = event => isMainDocument(event, settingsWindow, settingsURL);
const fromEither = event => fromOverlay(event) || fromSettings(event);
const handleSettings = (channel, callback) => handle(channel, fromSettings, callback);

handleSettings('copy-pairing', (_event, field) => {
  if (!bridge || !['address', 'token'].includes(field)) throw new Error('Bridge unavailable.');
  clipboard.writeText(field === 'token' ? pairingToken : 'http://127.0.0.1:' + bridge.port);
});
handle('get-state', fromEither, event => event.sender === overlay?.webContents
  ? { state: overlayState(), playback: currentPlayback, lookupStatus }
  : { publicState: publicState() });
handleSettings('retry-lyrics', () => { retryCurrent(); return lookupStatus; });
ipcMain.on('move-overlay', (event, dx, dy) => {
  if (!fromOverlay(event) || state.clickThrough || ![dx,dy].every(Number.isFinite)) return;
  resetInteractionTimeout();
  const [x,y] = overlay.getPosition();
  overlay.setPosition(Math.round(x + dx), Math.round(y + dy));
});
handleSettings('library-folder', async (_event, remove) => {
  if (remove) state.libraryFolder = '';
  else {
    const result = await dialog.showOpenDialog(settingsWindow, { title: 'Choose karaoke library', properties: ['openDirectory'] });
    if (result.canceled) return publicState();
    state.libraryFolder = result.filePaths[0];
  }
  retryCurrent();
  await persist();
  broadcastConfig();
  return publicState();
});
handleSettings('settings-update', async (_event, patch) => {
  const previousOffsetX = state.offsetX, previousOffsetY = state.offsetY;
  const previousScale = state.scale;
  const style = appearance(patch, state);
  const layoutChanged = style.lineCount !== state.lineCount || style.rowGap !== state.rowGap;
  Object.assign(state, style);
  const preferences = state.lastSource ? (state.preferences[state.lastSource] ||= {}) : state;
  if (typeof patch.plainBrowser === 'boolean') state.plainBrowser = patch.plainBrowser;
  if (typeof patch.audioSync === 'boolean') {
    state.audioSync = syncAvailable && patch.audioSync;
    if (!state.audioSync) audioSync.reset();
    if (state.lyrics?.audioEdit && !state.audioSync && !Number.isFinite(preferences.lyricOffset)) retryCurrent();
    if (state.audioSync && lookupStatus.state !== 'loading') promoteAlternate();
  }
  if (patch.resetTiming) {
    if (!state.lastSource || patch.recording !== state.lastSource) throw new Error('Song changed. Try again.');
    delete preferences.lyricOffset;
    delete preferences.synced;
    delete preferences.audioTiming;
    audioSync.reset();
    if (state.lyrics?.audioEdit || state.lyrics?.previewEdit) retryCurrent();
  }
  if ('syncLine' in patch) {
    if (!currentPlayback || state.lastSource !== patch.recording || !state.lyrics || isLive(state.lyrics) ||
        state.lyrics.lines[patch.syncLine]?.text.slice(0,100) !== patch.expectedText) throw new Error('Song changed. Select the current line again.');
    preferences.lyricOffset = cueCorrection(state.lyrics.lines, patch.syncLine, projectPosition(currentPlayback));
    if (state.lyrics.previewEdit || state.lyrics.audioEdit) {
      preferences.synced = true;
      state.lyrics.timingProvenance = 'LRCLIB · manually synchronized edit';
    }
    lookupStatus = { state:'found', message:'Timing saved for this recording.', updatedAt:Date.now() };
  }
  if ('correction' in patch) {
    if (!currentPlayback || !state.lastSource || patch.recording !== state.lastSource) throw new Error('Song changed. Check the current song details.');
    const entry = state.cache[state.lastSource];
    if (entry?.manual || /-import$/.test(entry?.value?.source)) throw new Error('An imported song is pinned to this recording.');
    delete preferences.synced;
    if (patch.correction === null) delete preferences.correction;
    else {
      const { title, artist } = patch.correction;
      if (![title, artist].every(v => typeof v === 'string' && v.trim() && v.length <= 240)) throw new Error('Enter both a song title and artist.');
      preferences.correction = { title: title.trim(), artist: artist.trim() };
    }
    retryCurrent();
  }
  if ('singer' in patch && ['auto', 'male', 'female'].includes(patch.singer)) {
    preferences.singer = patch.singer;
    resolveSingerColor().catch(reportSaveError);
  }
  if (state.lastSource && ['','ja','zh','ko','th','en'].includes(patch.language)) {
    preferences.language = patch.language;
    currentPlayback.language = patch.language || currentPlayback.originalLanguage || '';
    retryCurrent();
  }
  if ('scale' in patch && Number.isFinite(patch.scale)) state.scale = Math.max(.7, Math.min(2, patch.scale));
  if ('font' in patch && isLyricFont(patch.font)) state.font = patch.font;
  if ('offsetX' in patch && Number.isFinite(patch.offsetX)) state.offsetX = Math.max(-500, Math.min(500, patch.offsetX));
  if ('offsetY' in patch && Number.isFinite(patch.offsetY)) state.offsetY = Math.max(-500, Math.min(500, patch.offsetY));
  if ('lyricOffset' in patch && Number.isFinite(patch.lyricOffset)) {
    preferences.lyricOffset = Math.max(-90, Math.min(90, patch.lyricOffset));
    if (state.lyrics?.previewEdit || state.lyrics?.audioEdit) preferences.synced = true;
  }
  if ((state.scale !== previousScale || layoutChanged) && overlay) {
    const bounds = overlay.getBounds();
    const ratio = state.scale / previousScale;
    const scaled = scaleBoundsFromCenter(bounds, ratio, state.offsetX - previousOffsetX, state.offsetY - previousOffsetY);
    const nextBounds = fitStage(scaled, state, screen.getDisplayMatching(bounds).workArea);
    overlay.setBounds(nextBounds);
    state.bounds = nextBounds;
  } else if ('offsetX' in patch || 'offsetY' in patch) {
    const bounds = overlay?.getBounds();
    if (bounds) {
      const x = bounds.x + (state.offsetX - previousOffsetX), y = bounds.y + (state.offsetY - previousOffsetY);
      overlay.setPosition(x, y);
      state.bounds = { ...bounds, x, y };
    }
  }
  overlay?.setIgnoreMouseEvents(Boolean(state.clickThrough));
  await persist(); broadcastConfig(); return publicState();
});
handleSettings('set-lrcshare-key', async (_event, value) => {
  const revision = ++keyRevision;
  const apiKey = String(value || '').trim();
  if (!apiKey) {
    delete state.lrcShareApiKeyEncrypted;
  } else {
    if (!/^ls_[A-Za-z0-9]{32}$/.test(apiKey)) throw new TypeError('LrcShare API keys use the ls_ prefix followed by 32 letters or digits.');
    const encrypted = await secretStorage?.encrypt(apiKey).catch(() => null);
    if (!encrypted) throw new Error('System secure storage is unavailable, so the API key was not saved.');
    if (revision !== keyRevision) throw new Error('A newer key change superseded this one.');
    state.lrcShareApiKeyEncrypted = encrypted;
  }
  lrcShareProvider = null;
  lrcShareProviderCipher = '';
  retryCurrent();
  await persist();
  broadcastConfig();
  return publicState();
});
handleSettings('set-lrc-red-contact', async (_event, value) => {
  const contactEmail = String(value || '').trim();
  if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(contactEmail)) throw new TypeError('Enter a valid public contact email, or leave the field blank to disable lrc.red.');
  state.lrcRedContactEmail = contactEmail;
  lrcRedProvider = null;
  lrcRedContactEmail = '';
  retryCurrent();
  await persist();
  broadcastConfig();
  return publicState();
});
handle('show-overlay-context-menu', fromOverlay, () => showOverlayContextMenu());
handleSettings('open-lrcshare-docs', () => shell.openExternal('https://api.lrcshare.com/docs/guide/requirements.html'));
handleSettings('open-lrc-red-docs', () => shell.openExternal('https://lrc.red/api'));
handleSettings('open-lrc-red-site', () => shell.openExternal('https://lrc.red'));
async function attachImported(parsed, key) {
  if (key !== state.lastSource) throw new Error('Playback changed during import. Select the intended song and try again.');
  const lyrics = await addRomanizationAsync(prepareLyrics(parsed, currentPlayback || {}));
  if (key !== state.lastSource) throw new Error('Playback changed during import. Select the intended song and try again.');
  lookup.cancel();
  lookupGeneration++;
  clearCaptions();
  state.lyrics = lyrics;
  lookupStatus = { state: 'found', message: 'Using imported lyrics.', updatedAt: Date.now() };
  if (key) state.cache[key] = { manual: true, value: lyrics, expiresAt: Number.MAX_SAFE_INTEGER };
  await persist();
  broadcastConfig();
  return { title: lyrics.title, lines: lyrics.lines.length, format: lyrics.source };
}
handleSettings('import-lyrics', (_event, value) => attachImported(parseImportedLyrics(value), state.lastSource));
handleSettings('preview-readings', (_event, text) => {
  if (!state.lyrics) throw new TypeError('Load timed lyrics before matching pronunciations.');
  const result = mergePronunciations(state.lyrics, text);
  return { matchedLines: result.matchedLines, unmatchedPairs: result.unmatchedPairs, unmatchedLyrics: result.unmatchedLyrics };
});
handleSettings('apply-readings', async (_event, text) => {
  if (!state.lyrics) throw new TypeError('Load timed lyrics before matching pronunciations.');
  const result = mergePronunciations(state.lyrics, text);
  state.lyrics = result.lyrics;
  if (currentPlayback) state.cache[cacheKey(currentPlayback)] = { manual: true, value: state.lyrics, expiresAt: Date.now() + 365 * 86400000 };
  await persist(); broadcastConfig();
  return { matchedLines: result.matchedLines, unmatchedPairs: result.unmatchedPairs, unmatchedLyrics: result.unmatchedLyrics };
});
handleSettings('pick-lyrics', async () => {
  const key = state.lastSource;
  const result = await dialog.showOpenDialog(settingsWindow, { title: 'Import timed lyrics', properties: ['openFile'], filters: [{ name: 'Timed lyrics', extensions: ['txt', 'ass', 'ssa', 'lrc', 'json'] }] });
  if (result.canceled || !result.filePaths[0]) return { canceled: true };
  return attachImported(await readLyricsImport(result.filePaths[0]), key);
});
handle('toggle-click-through', fromEither, toggleClickThrough);
handleSettings('toggle-demo', () => {
  sendOverlay('demo', { enabled: true });
  return true;
});
handleSettings('open-settings', () => createSettings());
handleSettings('open-extension-folder', () => shell.openPath(extensionPath));

app.whenReady().then(async () => {
  if (!singleInstanceLock) return;
  if (process.platform === 'darwin') app.dock?.hide();
  await loadState();
  if (!smokeMode) {
    const sheetFile = path.join(app.getPath('userData'), 'song-chapters.json');
    try { chapterSheets = JSON.parse(await readFile(sheetFile, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') console.warn('Could not load song chapters.'); }
  }
  try {
    bridge = await startBridge({ getToken: () => pairingToken, getNeedsCaptions: needsLiveCaptions, onPlayback, onStatus: onBridgeStatus, port: smokeMode ? 0 : state.bridgePort });
  } catch (firstError) {
    try {
      bridge = await startBridge({ getToken: () => pairingToken, getNeedsCaptions: needsLiveCaptions, onPlayback, onStatus: onBridgeStatus, port: 0 });

    } catch (error) { bridgeError = `Could not start loopback bridge: ${error.message || firstError.message}`; }
  }
  if (bridge && !smokeMode) state.bridgePort = bridge.port;
  createOverlay();
  if (!smokeMode) media.start();
  const firstRun = !state.hasLaunched;
  state.hasLaunched = true;
  if (!smokeMode && (firstRun || process.argv.includes('--settings'))) createSettings(firstRun);
  await persist();
  tray = new Tray(icon);
  tray.setToolTip('KTV Overlay');
  updateTrayMenu();
  tray.on('click', createSettings);
  if (!smokeMode) {
    globalShortcut.register('CommandOrControl+Shift+K', toggleClickThrough);
    globalShortcut.register('CommandOrControl+Shift+O', () => overlay?.isVisible() ? overlay.hide() : overlay?.show());
  }
  if (smokeMode) {
    createSettings(true);
    const context = { tray, overlay, settingsWindow, getSettings: () => settingsWindow,
      smokeErrors, syncAvailable, overlayReady, overlayState, sendOverlay, extensionPath };
    import('./smoke.js').then(({ runSmokeCapture }) => runSmokeCapture(context))
      .catch(error => { console.error(error); app.exit(1); });
  }
});
app.on('will-quit', () => { media.stop(); audioSync.reset(); globalShortcut.unregisterAll(); bridge?.close(); });
app.on('window-all-closed', event => event.preventDefault());
function observeWindowErrors(window, name) {
  if (!smokeMode) return;
  window.webContents.on('preload-error', (_event, file, error) => smokeErrors.push(`${name} preload ${file}: ${error.message}`));
  window.webContents.on('render-process-gone', (_event, details) => smokeErrors.push(`${name} renderer gone: ${details.reason}`));
  window.webContents.on('console-message', event => { if (event.level === 'error' || event.level === 3) smokeErrors.push(`${name} console: ${event.message}`); });
  window.webContents.on('did-fail-load', (_event, code, description) => smokeErrors.push(`${name} load failed (${code}): ${description}`));
}

