import { lstatSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Keep this list independent of Git so that source ZIPs get the same checks.
// The installer copies whole trees, including files ignored by version control.
const packagedTrees = {
  build: ['installer-sidebar.bmp', 'installer.nsh', 'mac-icon.png'],
  extension: [
    'manifest.json', 'options.css', 'options.html', 'options.js', 'service-worker.js',
    'spotify.js', 'web-playback.js', 'youtube-category.js', 'youtube-player-main.js', 'youtube.js'
  ],
  src: [
    'audio_worker.py', 'bridge.js', 'desktop-security.js', 'ktv.ico', 'ktv.png', 'ktv@2x.png',
    'main.js', 'preload.cjs', 'smoke.js'
  ],
  'src/core': [
    'align-captions', 'appearance', 'audio-match', 'audio-sync', 'caption-fallback',
    'caption-language', 'catalog-response', 'catalog-search', 'clock', 'geometry', 'import-formats',
    'karaoke-mugen', 'kugou', 'live-caption-session', 'local-library', 'lookup', 'lrc-red',
    'lrclib-match', 'lrclib-record', 'lrcshare', 'lyrics-quality', 'lyrics', 'lyricsfile', 'pinyin',
    'playback-filter', 'pronunciation', 'refine-youtube-caption', 'romanization', 'row-layout',
    'singer-color', 'song-chapters', 'state-store', 'windows-media', 'youtube-track-identity'
  ].map(name => name + '.js'),
  'src/renderer': [
    'airwaves.svg', 'harbour.svg', 'notes.svg', 'overlay.css', 'overlay.html', 'overlay.js',
    'settings.css', 'settings.html', 'settings.js', 'welcome.css', 'welcome.js'
  ]
};

export const releaseFiles = Object.freeze([
  'INSTALL.md', 'package.json', 'scripts/Read-WindowsMedia.ps1',
  ...Object.entries(packagedTrees).flatMap(([dir, names]) => names.map(name => dir + '/' + name))
]);

function requireDirectory(path, label) {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('Missing or linked release directory: ' + label);
  }
}

// Check names, never read or print suspected credentials. Allow standard modules
// such as secrets.py and token.py, and the model's config.json and tokenizer.json.
function privateRuntimeName(name) {
  const dataFile = /\.(?:json|txt|env|ini|ya?ml|toml|xml|csv|dat|bin|plist)\b/i.test(name);
  return name.startsWith('.') ||
    /^(?:ktv-state|song-chapters|direct_url\.json|id_(?:rsa|dsa|ecdsa|ed25519))(?:$|[.-])/i.test(name) ||
    /^(?:user[ _-]?data|profiles?|login data|local state|history|web data|stored_tokens|__pycache__)$/i.test(name) ||
    ((dataFile || !name.includes('.')) &&
      /(?:secrets?|credentials?|passwords?|tokens?|api[_-]?keys?|private[_-]?keys?|service[_-]?accounts?|cookies?|auth|state|settings|profiles?)(?:$|[._ -])/i.test(name)) ||
    /(?:~$|\.(?:env|pem|pfx|p12|key|ppk|kdbx|db|sqlite3?|bak|log|dmp|pyc|whl)(?:$|[.-]))/i.test(name) ||
    /\.(?:wav|mp3|flac|m4a|ogg|webm|mp4|srt|vtt|lrc)(?:$|[.-])/i.test(name);
}

function checkRuntime(directory, label = 'portable-audio') {
  requireDirectory(directory, label);
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = label + '/' + entry.name;
    if (privateRuntimeName(entry.name) || !(entry.isFile() || entry.isDirectory())) {
      throw new Error('Unexpected or private runtime entry: ' + JSON.stringify(path));
    }
    if (entry.isDirectory()) checkRuntime(join(directory, entry.name), path);
  }
}

export function checkReleaseFiles({ root = process.cwd(), runtimeDirectory } = {}) {
  requireDirectory(join(root, 'scripts'), 'scripts');
  for (const [dir, names] of Object.entries(packagedTrees)) {
    requireDirectory(join(root, dir), dir);
    for (const name of readdirSync(join(root, dir))) {
      const path = dir + '/' + name;
      if (!names.includes(name) && !Object.hasOwn(packagedTrees, path)) {
        throw new Error('Unexpected release entry: ' + JSON.stringify(path));
      }
    }
  }
  for (const name of releaseFiles) {
    if (!lstatSync(join(root, name), { throwIfNoEntry: false })?.isFile()) {
      throw new Error('Missing or linked release file: ' + name);
    }
  }
  if (runtimeDirectory !== undefined) {
    if (!runtimeDirectory) throw new Error('Expected a portable audio runtime directory.');
    const runtime = resolve(root, runtimeDirectory);
    if (dirname(runtime) === resolve(root, '.local')) requireDirectory(dirname(runtime), '.local');
    checkRuntime(runtime);
  }
}

if (import.meta.main ?? (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  if (process.argv.length > 3) throw new Error('Usage: node scripts/check-release-files.mjs [runtime-directory]');
  checkReleaseFiles({ runtimeDirectory: process.argv[2] });
  console.log('Release file checks passed.');
}
