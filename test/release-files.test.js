import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkReleaseFiles, releaseFiles } from '../scripts/check-release-files.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'ktv-release-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function add(name) {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, 'fixture-contents-must-stay-private');
    return path;
  }
  releaseFiles.forEach(add);
  const runtimeDirectory = '.local/portable-audio-lean';
  const runtime = name => add(runtimeDirectory + '/' + name);
  for (const file of [
    'python.exe', 'python311._pth', 'Lib/token.py', 'Lib/secrets.py', 'Lib/http/cookies.py',
    'Lib/site-packages/example.dist-info/METADATA', 'sync-small/config.json',
    'sync-small/model.bin', 'sync-small/tokenizer.json'
  ]) runtime(file);
  return { root, add, runtime, check: () => checkReleaseFiles({ root, runtimeDirectory }) };
}

test('checks a source archive without Git and allows standard Python runtime files', t => {
  const { root, check, add } = fixture(t);
  add('.local/unpackaged/notes.txt');
  add('test/unpackaged.js');
  assert.doesNotThrow(() => checkReleaseFiles({ root }));
  assert.doesNotThrow(check);
});

test('rejects extra source, installer and extension files even with otherwise valid extensions', t => {
  const { add, check } = fixture(t);
  for (const name of [
    'src/.env', 'src/core/debug.js', 'src/renderer/notes.txt', 'src/ktv-state.json',
    'extension/unlisted.js', 'extension/options.html.bak', 'build/local.nsh'
  ]) {
    const path = add(name);
    assert.throws(check, /Unexpected release entry/, name);
    unlinkSync(path);
  }
});

test('requires every packaged file to be present and regular', t => {
  const { root, check } = fixture(t);
  const file = join(root, 'scripts/Read-WindowsMedia.ps1');
  unlinkSync(file);
  assert.throws(check, /Missing or linked release file/);
  mkdirSync(file);
  assert.throws(check, /Missing or linked release file/);
});

test('rejects private files throughout the audio runtime without printing their contents', t => {
  const { runtime, check } = fixture(t);
  for (const name of [
    '.env.local', 'Lib/.npmrc', 'Lib/secret.PEM', 'Lib/account.PFX', 'Lib/test.key',
    'Lib/site-packages/app.dist-info/direct_url.json', 'Lib/ktv-state.json.damaged-1',
    'Lib/song-chapters.json.bak', 'sync-small/credentials.json', 'Lib/access_token.txt',
    'Lib/id_ed25519', 'Cookies', 'User Data', 'private.sqlite-wal', 'take.wav',
    'Lib/client_secret_example.json', 'Lib/key.env', 'Lib/refreshToken.json'
  ]) {
    const path = runtime(name);
    assert.throws(check, error => {
      assert.match(error.message, /Unexpected or private runtime entry/);
      assert.doesNotMatch(error.message, /fixture-contents-must-stay-private/);
      return true;
    }, name);
    unlinkSync(path);
  }
});

test('does not follow linked input directories, including Windows junctions', t => {
  const { root, check } = fixture(t);
  const link = join(root, '.local/portable-audio-lean/Lib/linked');
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  symlinkSync(join(root, 'src'), link, type);
  assert.throws(check, /Unexpected or private runtime entry/);
  unlinkSync(link);
  const extension = join(root, 'extension');
  rmSync(extension, { recursive: true });
  symlinkSync(join(root, 'src'), extension, type);
  assert.throws(check, /Missing or linked release directory/);
});

test('CLI checks the optional runtime only when requested and exits nonzero on failure', t => {
  const { root, runtime } = fixture(t);
  runtime('Lib/private.key');
  const script = fileURLToPath(new URL('../scripts/check-release-files.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' });
  assert.equal(run().status, 0);
  const result = run('.local/portable-audio-lean');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unexpected or private runtime entry/);
  assert.doesNotMatch(result.stderr, /fixture-contents-must-stay-private/);
  assert.equal(run('.local/missing').status, 1);
});
