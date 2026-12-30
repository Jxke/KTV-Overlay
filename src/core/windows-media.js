import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { normalizeYouTubeTrackIdentity } from './youtube-track-identity.js';

const defaultScript = fileURLToPath(new URL('../../scripts/Read-WindowsMedia.ps1', import.meta.url));
const musicHint = /\b(?:music|song|audio|lyrics?|karaoke|opening|ending|ost|cover|mv|topic|anime)\b|(?:歌|曲|歌词|歌詞|音楽|뮤직|가사)/iu;
const nonMusicHint = /\b(?:podcast|interview|reaction|review|news|tutorial|vlog|livestream|trailer)\b/iu;

// SMTC exposes a media session without a browser URL or video category.
// Require evidence of music for browser sessions before accepting them.
export function windowsMediaPlayback(item, now = Date.now(), allowPlain = false) {
  if (!item || typeof item.id !== 'string' || typeof item.title !== 'string') return null;
  const nativeSpotify = /spotify/i.test(item.id);
  const browser = /chrome|msedge|edge/i.test(item.id);
  if (!nativeSpotify && !browser) return null;
  const title = item.title.trim().slice(0, 240);
  const artist = typeof item.artist === 'string' ? item.artist.trim().slice(0, 240) : '';
  const duration = Number(item.end);
  if (!title || !artist || !Number.isFinite(duration) || duration < 30 || duration > 1200) return null;
  const hinted = musicHint.test(title) || /(?: - Topic|VEVO|唱片|音乐|音樂)$/iu.test(artist) || /\s[–—-]\s/.test(title) && /(?:official|music)$/iu.test(artist);
  const album = String(item.album || '').trim().slice(0, 240);
  const plain = browser && !hinted;
  if (browser && (nonMusicHint.test(title) || (plain &&
      (!(allowPlain || album) || duration < 60 || duration > 600 || title.length > 100 || artist.length > 90)))) return null;
  if (!['Playing', 'Paused'].includes(item.status)) return null;
  const playing = item.status === 'Playing';
  const rate = Number(item.rate) > 0 && Number(item.rate) <= 4 ? Number(item.rate) : 1;
  let position = Number(item.position);
  if (!Number.isFinite(position) || position < 0) return null;
  const updated = Date.parse(item.updated);
  if (playing && Number.isFinite(updated) && updated <= now) position += (now - updated) / 1000 * rate;
  position = Math.max(0, Math.min(duration, position));
  const identity = browser && !plain ? normalizeYouTubeTrackIdentity({ title, artist })
    : { lookupTitle: title, lookupArtist: artist };
  if (playing && position >= duration) return null;
  const source = nativeSpotify ? 'spotify' : 'youtube';
  const id = createHash('sha256').update([item.id, title, artist, duration].join('|')).digest('hex').slice(0, 24);
  return { title, artist, ...identity, album, plain, chromeAudio: /chrome/i.test(item.id), duration, position, playing, rate,
    source, sourceId: 'windows-' + id, tabId: 'windows-' + item.id.slice(0, 24),
    category: '', musicHint: browser, caption: null, receivedAt: now, transport: 'windows-media' };
}

export class WindowsMediaMonitor {
  constructor({ onPlayback, onIdle = () => {}, onError = () => {}, script = defaultScript,
    platform = process.platform, spawnProcess = spawn, allowPlain = () => false } = {}) {
    Object.assign(this, { onPlayback, onIdle, onError, script, platform, spawnProcess, allowPlain });
    this.child = null;
    this.stopped = true;
    this.lastId = null;
  }
  start() {
    if (this.platform !== 'win32' || !this.stopped) return;
    this.stopped = false;
    this.launch();
  }
  launch() {
    if (this.stopped) return;
    const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const child = this.spawnProcess(executable, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.script, '-ParentProcessId', String(process.pid)],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    this.child = child;
    const reader = createInterface({ input: child.stdout });
    reader.on('line', line => {
      if (this.stopped || this.child !== child || line.length > 100000) return;
      try {
        const list = JSON.parse(line);
        const candidates = (Array.isArray(list) ? list : [list]).map(item => windowsMediaPlayback(item, Date.now(), this.allowPlain())).filter(Boolean);
        const next = candidates.find(item => item.playing && item.sourceId === this.lastId) || candidates.find(item => item.playing);
        if (next) { this.lastId = next.sourceId; this.onPlayback?.(next); }
        else if (this.lastId) { this.lastId = null; this.onIdle(); }
      } catch { /* Ignore malformed process output. */ }
    });
    const restart = () => {
      if (this.child !== child) return;
      this.child = null;
      reader.close();
      if (this.lastId) { this.lastId = null; this.onIdle(); }
      if (!this.stopped) {
        this.onError();
        this.timer = setTimeout(() => this.launch(), 15000);
        this.timer.unref?.();
      }
    };
    child.on('error', restart);
    child.on('close', restart);
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    const child = this.child;
    this.child = null;
    child?.kill();
    this.lastId = null;
  }
}
