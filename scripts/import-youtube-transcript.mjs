#!/usr/bin/env node
import { copyFile, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseLrc } from '../src/core/lyrics.js';

const DAY = 24 * 60 * 60 * 1000;

export function parseTranscript(text, duration) {
  if (typeof text !== 'string' || text.length > 1_000_000) throw new TypeError('Transcript text is invalid or too large.');
  if (!Number.isFinite(duration) || duration <= 0 || duration > 36000) throw new TypeError('Track duration is invalid.');

  const entries = [];
  const timestamp = /^\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.+?)\s*$/;
  for (const line of text.split(/\r?\n/)) {
    const match = line.trim().match(timestamp);
    if (!match) continue; // Export headers are not lyric cues.
    const start = Number(match[1]) * 60 + Number(match[2]) + Number(`0.${match[3] || '0'}`);
    const lyric = match[4].trim();
    if (!lyric) continue;
    if (start >= duration || start > 36000) throw new TypeError('Transcript cue is outside the matched track duration.');
    entries.push({ start, lyric });
  }
  if (!entries.length) throw new TypeError('No timestamped transcript lines were found.');
  entries.sort((a, b) => a.start - b.start);

  const lrc = entries.map(({ start, lyric }) => {
    const minutes = Math.floor(start / 60);
    const seconds = start - minutes * 60;
    return `[${String(minutes).padStart(2, '0')}:${seconds.toFixed(2).padStart(5, '0')}]${lyric}`;
  }).join('\n');
  const parsed = parseLrc(lrc);
  for (let i = 0; i < parsed.lines.length - 1; i++) {
    if (parsed.lines[i + 1].start > parsed.lines[i].start) parsed.lines[i].end = parsed.lines[i + 1].start;
  }
  const last = parsed.lines.at(-1);
  if (duration <= last.start) throw new TypeError('Track duration must be after the final transcript cue.');
  last.end = duration;
  for (const token of last.tokens) {
    const span = last.end - last.start;
    const index = last.tokens.indexOf(token);
    token.estimatedStart = last.start + span * index / last.tokens.length;
    token.estimatedEnd = last.start + span * (index + 1) / last.tokens.length;
  }
  parsed.source = 'youtube-captions';
  return parsed;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--prepare' || argv[i] === '--apply') {
      if (args.mode) throw new Error('Choose exactly one of --prepare or --apply.');
      args.mode = argv[i].slice(2);
    } else if (['--file', '--video-id', '--state-file', '--output'].includes(argv[i])) {
      const key = argv[i].slice(2);
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for --${key}.`);
      args[key] = value;
    } else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!args.mode || !args.file || !args['video-id'] || !args['state-file'] || !args.output) {
    throw new Error('Usage: node scripts/import-youtube-transcript.mjs (--prepare|--apply) --file TRANSCRIPT --video-id ID --state-file STATE.json --output PATCH.json');
  }
  if (!/^[A-Za-z0-9_-]{11}$/.test(args['video-id'])) throw new Error('Invalid YouTube video ID.');
  return args;
}

export function makePatch(state, videoId, transcript) {
  if (!state || typeof state !== 'object' || !state.cache || typeof state.cache !== 'object' || Array.isArray(state.cache)) {
    throw new TypeError('State file does not contain a cache object.');
  }
  const prefix = `youtube|${videoId}|`;
  const matchingKeys = Object.keys(state.cache).filter(key => key.startsWith(prefix));
  // lastSource records the live app identity even when a provider error/no-match
  // has not created a cache entry for that track yet.
  const lastSource = typeof state.lastSource === 'string' && state.lastSource.startsWith(prefix) ? state.lastSource : null;
  const keys = lastSource ? [lastSource] : matchingKeys;
  if (keys.length !== 1) throw new Error(`Expected one persisted YouTube cache identity for ${videoId}; found ${keys.length}. No state was changed.`);
  const key = keys[0];
  const parts = key.slice(prefix.length).split('|');
  if (parts.length < 3) throw new Error('Matched cache key is malformed.');
  const durationText = parts.at(-1);
  const duration = Number(durationText);
  if (!Number.isInteger(duration) || duration <= 0) throw new Error('Matched cache key has no valid duration.');
  const entry = state.cache[key];
  const title = String(entry?.value?.title || parts[0] || '').trim();
  const artist = String(entry?.value?.artist || parts.slice(1, -1).join('|') || '').trim();
  if (!title || !artist) throw new Error('Matched cache identity lacks title or artist.');

  const value = parseTranscript(transcript, duration);
  value.title = title;
  value.artist = artist;
  return { version: 1, videoId, cacheKey: key, cacheEntry: { value, expiresAt: Date.now() + 365 * DAY } };
}

export async function createUniqueBackup(statePath, { now = Date.now(), pid = process.pid } = {}) {
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
  for (let suffix = 0; ; suffix++) {
    const backupPath = `${statePath}.${stamp}-${pid}${suffix ? `-${suffix}` : ''}.bak`;
    try {
      await copyFile(statePath, backupPath, 1); // COPYFILE_EXCL preserves every existing backup.
      return backupPath;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

async function run(argv) {
  const args = parseArgs(argv);
  const [transcript, stateText] = await Promise.all([
    readFile(path.resolve(args.file), 'utf8'),
    readFile(path.resolve(args['state-file']), 'utf8')
  ]);
  const patch = makePatch(JSON.parse(stateText), args['video-id'], transcript);
  const output = path.resolve(args.output);
  await writeFile(output, `${JSON.stringify(patch, null, 2)}\n`, { flag: 'wx' });

  if (args.mode === 'prepare') {
    process.stdout.write(`Prepared ${patch.cacheEntry.value.lines.length} timed lines for cache key ${patch.cacheKey}.\n`);
    return;
  }

  const statePath = path.resolve(args['state-file']);
  const backupPath = await createUniqueBackup(statePath);
  const state = JSON.parse(stateText);
  state.cache[patch.cacheKey] = patch.cacheEntry;
  const tempPath = `${statePath}.${process.pid}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(state, null, 2)}\n`, { flag: 'wx' });
  try { await rename(tempPath, statePath); }
  catch (error) { throw new Error(`Could not replace state file; original backup is at ${backupPath}: ${error.message}`); }
  process.stdout.write(`Imported ${patch.cacheEntry.value.lines.length} timed lines. Backup: ${backupPath}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
