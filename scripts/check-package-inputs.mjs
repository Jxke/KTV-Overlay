import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { checkReleaseFiles } from './check-release-files.mjs';

// electron-builder uses this same name in extraResources. Never let an
// arbitrary path select another part of the checkout or a user's profile.
const runtime = process.env.KTV_AUDIO_RUNTIME ??= 'portable-audio-lean';
if (!['portable-audio', 'portable-audio-lean'].includes(runtime)) {
  console.error('Set KTV_AUDIO_RUNTIME to portable-audio-lean or portable-audio.');
  process.exit(1);
}
const directory = `.local/${runtime}`;
checkReleaseFiles({root:process.cwd(), runtimeDirectory:directory});
const required = [
  'src/ktv.ico', 'src/audio_worker.py', 'scripts/Read-WindowsMedia.ps1',
  'build/installer.nsh', 'build/installer-sidebar.bmp', 'extension/manifest.json',
  'node_modules/electron/dist/electron.exe', 'INSTALL.md',
  ...['python.exe', 'python311.dll', 'python311._pth', 'LICENSE.txt',
    'sync-small/model.bin', 'sync-small/config.json', 'sync-small/tokenizer.json',
    'sync-small/vocabulary.txt'].map(file => `${directory}/${file}`)
];
const missing = required.filter(path => !statSync(path, { throwIfNoEntry: false })?.size);
if (missing.length) {
  console.error('Missing build inputs: ' + missing.join(', '));
  console.error('See INSTALL.md for portable audio build prerequisites.');
  process.exit(1);
}
const check = spawnSync('powershell.exe', [
  '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
  '-File', 'scripts/Build-PortableAudio.ps1', '-OutputDirectory', directory, '-VerifyOnly'
], { stdio: 'inherit' });
if (check.error) throw check.error;
if (check.status !== 0) process.exit(1);

if (process.argv.includes('--pack')) {
  const { default: builder } = await import('electron-builder');
  await builder.build({
    targets: builder.Platform.WINDOWS.createTarget('nsis', builder.Arch.x64),
    publish: 'never'
  });
}
