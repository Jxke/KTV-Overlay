import { createHash } from 'node:crypto';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { estimateAudioOffset } from './audio-match.js';
import { isLive } from './caption-fallback.js';

const bundled = import.meta.url.includes('/app.asar/') && !!process.resourcesPath;
export const modelRoot = bundled
  ? path.join(process.resourcesPath, 'portable-audio')
  : fileURLToPath(new URL('../../.local/', import.meta.url));
export const python = bundled ? path.join(modelRoot, 'python.exe') : path.join(modelRoot, 'sync-env', 'Scripts', 'python.exe');
const worker = bundled ? path.join(process.resourcesPath, 'audio_worker.py')
  : fileURLToPath(new URL('../audio_worker.py', import.meta.url));
const versions = new WeakMap();

function version(lyrics) {
  if (!versions.has(lyrics)) {
    const values = lyrics.lines.map(line => [line.start, line.text]);
    versions.set(lyrics, createHash('sha256').update(JSON.stringify([lyrics.source, values])).digest('hex'));
  }
  return versions.get(lyrics);
}

// Spotify Web reports whole seconds. Avoid shifting an entire recording for
// an apparent difference within one tick of its clock, including saved matches.
function applyClockPrecision(timing, playback) {
  if (playback?.source === 'spotify' && Math.abs(timing.offset) < 1) return { ...timing, offset: 0 };
  return timing;
}

export function audioTiming(lyrics, prefs, playback) {
  const saved = prefs.audioTiming;
  if (!lyrics || isLive(lyrics) || Number.isFinite(prefs.lyricOffset) ||
      !Number.isFinite(saved?.offset) || Math.abs(saved.offset) > 65 || !(saved.matches >= 3)) return null;
  return saved.version === version(lyrics) ? applyClockPrecision(saved, playback) : null;
}

function startWorker(language, receive, failed) {
  const child = spawn(python, ['-I', '-B', worker, language, modelRoot], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']
  });
  child.on('error', failed);
  child.on('close', failed);
  child.stdin.on('error', failed);
  const reader = createInterface({ input: child.stdout });
  reader.on('line', line => {
    let event;
    try { event = JSON.parse(line); } catch { return failed(); }
    receive(event);
  });
  return {
    sample: () => child.stdin.write('sample\n'),
    stop: () => { reader.close(); child.kill(); }
  };
}

// Use a median of player clock readings to anchor the capture, never the time
// inference finished. Discard a sample if the player stalled or jumped.
export function sampleWords(event, clocks) {
  if (!Number.isFinite(event.start) || !Array.isArray(event.words) || event.words.length > 256) return null;
  const readings = clocks.filter(c => c.receivedAt >= event.start - 2000 && c.receivedAt <= event.start + 19000);
  if (readings.length < 4 || readings[0].receivedAt > event.start + 3000 ||
      readings.at(-1).receivedAt < event.start + 15000) return null;
  const rate = readings[0].rate;
  const positions = readings.map(c => c.position + rate * (event.start - c.receivedAt) / 1000).sort((a,b) => a-b);
  if (positions.at(-1) - positions[0] > 1.25 || readings.some(c => !c.playing || c.rate !== rate)) return null;
  const base = positions[Math.floor(positions.length / 2)];
  return event.words.map(w => ({ ...w, start: base + w.start * rate, end: base + w.end * rate }));
}

export class AudioSync {
  constructor({ onMatch, onStatus, launch = startWorker }) {
    this.onMatch = onMatch;
    this.onStatus = onStatus;
    this.launch = launch;
    this.status = 'Off';
  }

  report(status) {
    if (this.status === status) return;
    this.status = status;
    this.onStatus(status);
  }

  stop() {
    const job = this.job;
    this.job = null;
    clearTimeout(this.watchdog);
    job?.worker?.stop();
  }

  reset() {
    this.stop();
    this.finished = null;
  }

  update({ enabled, key, playback, lyrics, prefs, seek }) {
    const idle = message => {
      this.stop();
      this.report(message);
    };
    if (!enabled || !key || !playback || seek) this.reset();
    if (!enabled) return idle('Off');
    if (!playback || !key) return idle('Waiting for a song.');
    if (Number.isFinite(prefs.lyricOffset)) return idle('Using your saved manual timing.');
    if (isLive(lyrics) || lyrics?.source === 'youtube-captions') return idle('Following the player’s caption clock.');
    if (!lyrics?.lines?.length || lyrics.lines.length < 3) return idle('Waiting for timed lyrics.');
    const saved = audioTiming(lyrics, prefs, playback);
    if (saved) return idle('Matched ' + saved.matches + ' lines · saved offset ' + saved.offset.toFixed(2) + ' s.');
    const id = JSON.stringify([key, version(lyrics), playback.tabId, playback.rate]);
    if (this.job?.id !== id) this.stop();
    else this.job.lyrics = lyrics;
    if (this.finished?.id !== id) this.finished = null;
    if (!playback.playing) return idle('Paused.');
    if (this.finished) return idle(this.finished.message);
    if (playback.duration - playback.position < 19 * playback.rate && !this.job) return idle('Waiting for a longer section.');
    if (!this.job && playback.position < Math.min(15, lyrics.lines[0].start - 13)) return idle('Waiting for the vocals.');
    if (this.job) {
      const clocks = this.job.clocks;
      if (clocks.at(-1).receivedAt !== playback.receivedAt) {
        clocks.push(playback);
        if (clocks.length > 500) clocks.shift();
      }
      return;
    }
    const job = this.job = { id, lyrics, clocks: [playback], words: [], attempts: 0 };
    const finish = message => {
      if (job !== this.job) return;
      this.finished = { id, message };
      idle(message);
    };
    const failed = () => finish('Chrome audio unavailable. Keeping player timing.');
    const request = () => {
      clearTimeout(this.watchdog);
      this.watchdog = setTimeout(failed, 45000);
      job.attempts++;
      job.worker.sample();
    };
    const receive = event => {
      if (job !== this.job) return;
      if (!event || event.error) return failed();
      if (typeof event.listening === 'boolean') {
        return this.report(event.listening ? 'Listening to Chrome · sample ' + job.attempts + ' of 4…' : 'Matching words locally…');
      }
      const words = sampleWords(event, job.clocks);
      if (words) job.words.push(...words);
      else { job.words = []; job.provisional = null; }
      const expectedOffset = Number.isFinite(playback.chapterStart) && !lyrics.previewEdit && !lyrics.catalogDuration
        ? playback.chapterOffset ?? 0 : undefined;
      const result = estimateAudioOffset(lyrics.lines, job.words, { expectedOffset });
      const baseline = playback.chapterOffset ?? 0;
      const smallChange = result && Math.abs(result.offset - baseline) < 0.35;
      // For a three-line estimate, require another section to independently
      // corroborate the shift or increase the number of distinct anchors.
      const verification = job.provisional && estimateAudioOffset(lyrics.lines, words || [], { expectedOffset });
      const corroborated = verification && Math.abs(verification.offset - job.provisional.offset) < 0.35;
      if (result && (smallChange || result.matches >= 4 || corroborated)) {
        this.stop();
        // A small apparent difference is often just word boundary uncertainty.
        if (smallChange) result.offset = baseline;
        this.onMatch(key, job.lyrics, { ...applyClockPrecision(result, playback), version: version(lyrics) });
        return;
      }
      if (result) job.provisional = result;
      const last = job.clocks.at(-1);
      if (job.attempts >= 4 || last.duration - last.position < 19 * last.rate) {
        return finish('No reliable vocal match. Keeping player timing.');
      }
      request();
    };
    this.report('Starting local audio sync…');
    try {
      job.worker = this.launch(String(lyrics.language || '').toLowerCase().split(/[-_]/)[0], receive, failed);
      request();
    } catch { failed(); }
  }
}
