import { lyricFont } from '../core/appearance.js';
let rows = [...document.querySelectorAll('.lyric-row')];
const demoTag = document.querySelector('#demo-tag');
const lyricStage = document.querySelector('.lyric-stage');
const introCard = document.querySelector('#intro-card');
const introTitle = document.querySelector('#intro-title');
const introArtist = document.querySelector('#intro-artist');
const introSource = document.querySelector('#intro-source');
const sourceCredit = document.querySelector('#source-credit');
import { projectLyricsPosition } from '../core/clock.js';
import { selectLyricRows } from '../core/row-layout.js';
let snapshot;
let demo = false;
let demoStartedAt = 0;
let demoPosition = 0;
let demoPlaying = true;
let frame;
let renderedLines = rows.map(() => null);
let renderedTrackKey = '';
let lastPaint = -Infinity;
const rowParts = new WeakMap();
const colors = { male: 'var(--blue-color)', female: 'var(--red-color)' };

function applyAppearance(state) {
  const count = Number.isInteger(state.lineCount) ? Math.max(1, Math.min(4, state.lineCount)) : 2;
  const gap = Number.isFinite(state.rowGap) ? Math.max(0, Math.min(40, state.rowGap)) : 8;
  const root = document.documentElement;
  root.dataset.ktvStyle = ['classic', 'gold', 'neon'].includes(state.ktvStyle) ? state.ktvStyle : 'classic';
  const validColor = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value || '') ? value : fallback;
  root.style.setProperty('--row-count', String(count));
  root.style.setProperty('--row-gap', `${gap / 16}rem`);
  root.style.setProperty('--blue-color', validColor(state.blueColor, '#3530b7'));
  root.style.setProperty('--red-color', validColor(state.redColor, '#c6283c'));
  root.style.setProperty('--base-color', validColor(state.baseColor, '#ffffff'));
  root.classList.toggle('hide-readings', state.showReadings === false);
  if (rows.length === count) return;
  lyricStage.replaceChildren();
  rows = Array.from({ length: count }, (_, index) => {
    const row = document.createElement('div');
    row.id = `row-${index}`;
    row.className = `lyric-row row-${index % 2 ? 'right' : 'left'}`;
    lyricStage.append(row);
    return row;
  });
  renderedLines = rows.map(() => null);
  renderedTrackKey = '';
}

document.querySelector('#overlay').addEventListener('contextmenu', event => {
  if (!event.target.closest('.lyric-row, #intro-card')) return;
  event.preventDefault();
  window.ktv.showOverlayContextMenu();
});
let drag = null;
const overlay = document.querySelector('#overlay');
overlay.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.target.closest('.lyric-row, #intro-card')) return;
  drag = { id: event.pointerId, x: event.screenX, y: event.screenY };
  event.target.closest('.lyric-row, #intro-card').setPointerCapture(event.pointerId);
});
overlay.addEventListener('pointermove', event => {
  if (!drag || event.pointerId !== drag.id) return;
  const dx = event.screenX - drag.x;
  const dy = event.screenY - drag.y;
  drag.x = event.screenX;
  drag.y = event.screenY;
  if (dx || dy) window.ktv.moveOverlay?.(dx, dy);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  overlay.addEventListener(type, event => { if (drag?.id === event.pointerId) drag = null; });
}
overlay.addEventListener('dblclick', event => {
  if (event.target.closest('.lyric-row, #intro-card')) window.ktv.toggleClickThrough();
});

window.ktv.on('state', value => { snapshot = value; renderedTrackKey = ''; render(); });
window.ktv.on('playback', playback => {
  if (!snapshot) return;
  const previous = snapshot.playback;
  // contextBridge can freeze the object delivered from the preload.
  snapshot = { ...snapshot, playback };
  if (demo) return;
  // Running frames read the latest player clock. Do not rebuild the DOM or
  // rescan the lyric list every time the player sends a heartbeat.
  if (frame != null && playback?.playing && previous?.sourceId === playback.sourceId &&
      performance.now() - lastPaint < 100 && Math.abs(projectLyricsPosition(previous) - playback.position) < .25) return;
  if (playback && !playback.playing && previous?.playing === false && previous.position === playback.position) return;
  render();
});
window.ktv.on('demo', value => {
  if (demo && !demoPlaying) demoPosition = demoPosition % 12;
  else if (demo) demoPosition = ((performance.now() - demoStartedAt) / 1000 + demoPosition) % 12;
  else demoPosition = 0;
  demo = value?.enabled !== false;
  demoPlaying = value?.playing !== false;
  demoStartedAt = performance.now();
  render();
});
window.ktv.getState().then(value => { snapshot = value; render(); });
function fitStageToWindow() {
  const state = snapshot?.state;
  if (!state) return;
  const count = state.lineCount || 2;
  const nominal = 82 * count + (state.rowGap ?? 8) * (count - 1);
  const scale = Math.min(state.scale || 1, Math.max(.25, (innerHeight - 34) / nominal));
  document.documentElement.style.fontSize = `${16 * scale}px`;
}
window.addEventListener('resize', fitStageToWindow);
function render() {
  if (!snapshot) return;
  if (frame != null) cancelAnimationFrame(frame);
  frame = null;
  const { state } = snapshot;
  fitStageToWindow();
  applyAppearance(state);
  document.documentElement.style.setProperty('--font', lyricFont(state.font));
  const playback = demo ? { duration: 12, position: 0, playing: true, rate: 1, receivedAt: Date.now() } : snapshot.playback;
  const lyrics = demo ? demoLyrics() : state.lyrics;
  demoTag.hidden = !demo;
  sourceCredit.hidden = demo || lyrics?.source !== 'lrc-red';
  const initialPosition = demo || !playback ? 0 : Math.min(playback.duration, projectLyricsPosition(playback, state.lyricOffset));
  updateIntroCard(lyrics, playback, initialPosition);
  if (!lyrics || !playback || !playback.duration || (!demo && !lyrics.lines?.length)) {
    clearRows();
    return;
  }
  if (!demo && (!lyrics.lines?.length || !lyrics.lines.some(line => Number.isFinite(line.start)))) {
    clearRows(); return;
  }
  const lastEnd = Math.max(...lyrics.lines.map(line => Number.isFinite(line.end) ? line.end : 0));
  const live = ['live-youtube-captions', 'live-spotify-lyrics'].includes(lyrics.source);
  const trackKey = demo ? 'demo' : `${lyrics.source}:${lyrics.title}:${playback.sourceId}`;
  const tick = (now = performance.now(), immediate = false) => {
    frame = null;
    const clock = demo ? playback : snapshot.playback;
    if (!clock) return;
    if (!immediate && now - lastPaint < 33) {
      frame = requestAnimationFrame(tick);
      return;
    }
    lastPaint = now;
    const pos = demo ? demoPosition + (demoPlaying ? (performance.now() - demoStartedAt) / 1000 : 0) : Math.min(clock.duration, projectLyricsPosition(clock, state.lyricOffset));
    if (demo && pos >= 12) {
      demo = false;
      render();
      return;
    }
    if (pos <= 10 || !introCard.hidden) updateIntroCard(lyrics, clock, pos);
    if ((!demo && pos >= lastEnd) || (!demo && pos >= clock.duration)) {
      if (renderedLines.some(Boolean)) clearRows();
      return;
    }
    if (trackKey !== renderedTrackKey) {
      clearRows();
      renderedTrackKey = trackKey;
    }
    const selected = selectLyricRows(lyrics.lines, pos, rows.length);
    for (let slot = 0; slot < rows.length; slot++) {
      // Restore the final pair deterministically even after seeking over a verse.
      let item = selected[slot];
      if (!item && !live && slot < lyrics.lines.length) {
        const index = slot + Math.floor((lyrics.lines.length - 1 - slot) / rows.length) * rows.length;
        item = { index, line: lyrics.lines[index] };
      }
      const line = item?.line || null;
      const nextStart = lyrics.lines[item?.index + 1]?.start;
      const longBreak = line && pos >= line.end && nextStart - line.end > 3;
      if (longBreak || (live && (!line || pos >= line.end))) {
        if (renderedLines[slot]) {
          rows[slot].replaceChildren();
          delete rows[slot].dataset.lineIndex;
          renderedLines[slot] = null;
        }
        continue;
      }
      // If this track has no later lyric for a slot, retain the last sung line.
      if (!line) continue;
      const key = line ? `${trackKey}:${item.index}:${line.text}` : '';
      if (key !== renderedLines[slot]?.key) {
        drawLine(rows[slot], line, state.singer, item.index);
        renderedLines[slot] = { line, key };
      }
      // Preview rows stay at zero. Finished rows stay filled until replaced.
      const progress = pos <= line.start ? 0 : pos >= line.end ? 1 : null;
      if (progress === null || renderedLines[slot].progress !== progress) {
        updateSweep(rows[slot], line, pos);
        renderedLines[slot].progress = progress;
      }
    }
    if (demo ? demoPlaying : clock.playing) frame = requestAnimationFrame(tick);
  };
  // Seek and pause must repaint synchronously even if the compositor
  // suspends animation frames while the overlay is obscured.
  tick(performance.now(), true);
}
function updateIntroCard(lyrics, playback, position) {
  const firstStart = lyrics?.lines?.find(line => Number.isFinite(line?.start))?.start;
  const cardEnd = Number.isFinite(firstStart) ? Math.max(0, Math.min(firstStart, 10)) : 5;
  const show = !demo && !!playback && (!playback.plain || !!lyrics) && position < cardEnd;
  if (introCard.hidden === !show && !show) return;
  lyricStage.classList.toggle('intro-active', show);
  introCard.hidden = !show;
  if (!show) return;
  const title = demo ? 'Original KTV Demo' : playback.lookupTitle || playback.title;
  const artist = demo ? 'An original phrase' : playback.lookupArtist || playback.artist;
  const format = lyrics?.libraryFormat || lyrics?.source;
  const label = { 'kugou': 'KuGou', 'karaoke-mugen': 'Karaoke Mugen', 'youtube-captions': 'YouTube CC', 'live-youtube-captions': 'YouTube CC', 'live-spotify-lyrics': 'Spotify Lyrics', 'ultrastar-import': 'UltraStar', 'ass-import': 'ASS', 'lrc-import': 'LRC', 'user-import': 'JSON', 'lrclib': 'LRCLIB' }[format];
  const provider = demo ? 'Original demo' : label || format || (snapshot.lookupStatus?.state === 'loading' ? 'Finding timed lyrics' : 'Timed lyrics unavailable');
  const source = demo ? '' : playback.transport === 'windows-media' ? 'Windows' : playback.source;
  setText(introTitle, title || lyrics?.title || 'Untitled');
  setText(introArtist, artist || lyrics?.artist || '');
  setText(introSource, [source, provider].filter(Boolean).map(label => String(label).replace(/[-_]/g, ' ')).join(' · '));
}
function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}
function clearRows() { rows.forEach(row => { row.replaceChildren(); delete row.dataset.lineIndex; }); renderedLines = rows.map(() => null); renderedTrackKey = ''; }
function drawLine(row, line, defaultSinger, index) {
  row.replaceChildren();
  row.dataset.lineIndex = String(index);
  if (line.reading) {
    const phraseReading = document.createElement('span'); phraseReading.className = 'line-reading'; phraseReading.textContent = line.reading; phraseReading.dataset.text = line.reading;
    row.append(phraseReading);
  }
  const run = document.createElement('div'); run.className = 'token-run'; row.append(run);
  if (line.textJoin === 'source' || (!/\s/u.test(line.text) && line.tokens?.length > 1)) run.classList.add('source-spacing');
  if ((line.tokens || []).some(token => token.readingSource === 'generated-pinyin-pro')) run.classList.add('character-readings');
  for (const token of line.tokens || []) {
    const item = document.createElement('span'); item.className = 'token';
    const reading = document.createElement('span'); reading.className = 'reading'; reading.textContent = line.reading ? '' : token.reading || ''; reading.dataset.text = reading.textContent;
    const word = document.createElement('span'); word.className = 'word'; word.textContent = token.text; word.dataset.text = token.text;
    item.append(reading, word); run.append(item);
  }
  row.style.setProperty('--singer-color', colors[line.singer || defaultSinger] || colors.male);
  rowParts.set(row, {
    words: [...run.querySelectorAll('.word')],
    readings: [...run.querySelectorAll('.reading')],
    phraseReading: row.querySelector('.line-reading'),
    progress: []
  });
  fitRow(row);
}
function fitRow(row) {
  const run = row.querySelector('.token-run');
  if (!run) return;
  const { words, readings } = rowParts.get(row);
  const widths = readings.map((reading, i) => reading.textContent
    ? Math.min(1, words[i].offsetWidth / Math.max(1, reading.scrollWidth)) : null);
  const style = getComputedStyle(row);
  const available = Math.max(1, row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
  const fit = Math.min(1, available / Math.max(1, run.scrollWidth), row.clientHeight / Math.max(1, run.scrollHeight));
  // Complete layout reads for the whole line before changing token styles.
  widths.forEach((width, i) => {
    if (width !== null) readings[i].style.setProperty('--token-read-fit', String(width));
  });
  run.style.setProperty('--fit', String(fit));
  const phrase = row.querySelector('.line-reading');
  if (phrase) {
    const width = run.scrollWidth * fit;
    const center = row.classList.contains('row-right')
      ? row.clientWidth - parseFloat(style.paddingRight) - width / 2
      : parseFloat(style.paddingLeft) + width / 2;
    phrase.style.left = `${center}px`;
    phrase.style.setProperty('--read-fit', String(Math.min(1, width / Math.max(1, phrase.scrollWidth))));
  }
}
window.addEventListener('resize', () => rows.forEach(fitRow));
function updateSweep(row, line, position) {
  const parts = rowParts.get(row);
  if (!parts) return;
  const { words, readings, phraseReading, progress: previous } = parts;
  if (phraseReading) {
    const start = Number.isFinite(line.start) ? line.start : 0;
    const end = Number.isFinite(line.end) ? line.end : start;
    const progress = end <= start || position <= start ? 0 : position >= end ? 100 : Math.round((position - start) / (end - start) * 100);
    if (previous.phrase !== progress) {
      phraseReading.style.setProperty('--progress', `${progress}%`);
      previous.phrase = progress;
    }
  }
  (line.tokens || []).forEach((token, index) => {
    // Character readings may share a supplied word span. Sweep the estimated
    // character subdivisions inside that span without changing source timing.
    const subdivided = (token.timingSource === 'shared-token' || token.originalTimingSource === 'shared-token') && Number.isFinite(token.estimatedStart) && Number.isFinite(token.estimatedEnd);
    const start = subdivided ? token.estimatedStart : Number.isFinite(token.start) ? token.start : token.estimatedStart;
    const end = subdivided ? token.estimatedEnd : Number.isFinite(token.end) ? token.end : token.estimatedEnd;
    const progress = !Number.isFinite(start) || !Number.isFinite(end) ? 0 : position <= start ? 0 : position >= end ? 100 : Math.round((position - start) / (end - start) * 100);
    const word = words[index];
    const reading = readings[index];
    if (previous[index] === progress) return;
    previous[index] = progress;
    if (word) {
      word.style.setProperty('--progress', `${progress}%`);
    }
    if (reading) {
      reading.style.setProperty('--progress', `${progress}%`);
    }
  });
}
function demoLyrics() {
  return { timingGranularity: 'token', source: 'original-demo', lines: [
    { start: 0, end: 4, singer: 'male', text: '星光轻轻落在静静的河面上',
      tokens: [...'星光轻轻落在静静的河面上'].map((text, i) => ({
        text, reading: 'xīng guāng qīng qīng luò zài jìng jìng de hé miàn shàng'.split(' ')[i],
        start: i / 3, end: (i + 1) / 3
      })) },
    { start: 4, end: 8, singer: 'female', text: '星を編んで夜を渡る', tokens: [
      { text: '星を', reading: 'hoshi o', start: 4, end: 4.7 }, { text: '編んで', reading: 'ande', start: 4.7, end: 5.4 },
      { text: '夜を', reading: 'yoru o', start: 5.4, end: 6.1 }, { text: '渡る', reading: 'wataru', start: 6.1, end: 8 }
    ] },
    { start: 8, end: 12, singer: 'male', text: '새벽에 별빛을 엮어', tokens: [
      { text: '새벽에', reading: 'saebyeoge', start: 8, end: 9.3 }, { text: '별빛을', reading: 'byeolbicheul', start: 9.3, end: 10.6 },
      { text: '엮어', reading: 'yeokkeo', start: 10.6, end: 12 }
    ] }
  ] };
}

