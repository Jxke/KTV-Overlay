import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isMainDocument, loadPairing, openSecretStorage, readLyricsImport, restrictWindow } from '../src/desktop-security.js';

test('legacy pairing migrates to secure storage without changing the browser pairing', async () => {
  const token = 'e'.repeat(64);
  const profile = { pairingToken: token };
  const storage = await openSecretStorage({
    isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'test',
    encryptString(value) { assert.equal(value, token); return Buffer.from('protected'); },
    decryptString(value) { assert.equal(value.toString(), 'protected'); return token; }
  });
  assert.equal(await loadPairing(profile, storage), token);
  assert.deepEqual(profile, { pairingTokenEncrypted: Buffer.from('protected').toString('base64') });
  assert.equal(await loadPairing(profile, storage), token);
  const temporary = await loadPairing(profile, null);
  assert.equal(temporary.length, 64);
  assert.equal(await loadPairing(profile, storage), token);
});

test('async storage reads previously encrypted data and updates rotated keys', async () => {
  const token = 'd'.repeat(64);
  const previous = Buffer.from('old').toString('base64');
  const current = Buffer.from('new').toString('base64');
  const calls = [];
  const storage = await openSecretStorage({
    isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'test',
    async decryptStringAsync(buffer) {
      calls.push(buffer.toString());
      return { result: token, shouldReEncrypt: buffer.toString() === 'old' };
    },
    async encryptStringAsync(value) {
      assert.equal(value, token);
      calls.push('encrypt');
      return Buffer.from('new');
    }
  });
  const profile = { pairingTokenEncrypted: previous };
  assert.equal(await loadPairing(profile, storage), token);
  assert.deepEqual(profile, { pairingTokenEncrypted: current });
  assert.equal(await loadPairing(profile, storage), token);
  assert.deepEqual(calls, ['old', 'encrypt', 'new']);
});

test('locked, rejected or unavailable modern storage never retries via the sync backend', async () => {
  let fallbackCalls = 0;
  const backend = {
    isEncryptionAvailable() { fallbackCalls++; return true; },
    getSelectedStorageBackend: () => 'test',
    decryptStringAsync: async () => { throw new Error('locked'); }
  };
  for (const check of [async () => false, async () => { throw new Error('locked'); }, () => new Promise(() => {})]) {
    assert.equal(await openSecretStorage({ ...backend, isAsyncEncryptionAvailable: check }, { timeoutMs: 10 }), null);
  }
  const storage = await openSecretStorage({ ...backend, isAsyncEncryptionAvailable: async () => true });
  const profile = { pairingTokenEncrypted: 'YQ==' };
  const temporary = await loadPairing(profile, storage);
  assert.equal(temporary.length, 64);
  assert.deepEqual(profile, { pairingTokenEncrypted: 'YQ==' });
  assert.equal(fallbackCalls, 0);
});

test('smoke mode skips every keychain access, including availability checks', async () => {
  let accessed = false;
  const backend = new Proxy({}, { get() { accessed = true; throw new Error(); } });
  const storage = await openSecretStorage(backend, { smokeMode: true });
  assert.equal(storage, null);
  const profile = {};
  assert.equal((await loadPairing(profile, storage)).length, 64);
  assert.deepEqual(profile, {});
  assert.equal(accessed, false);
});

test('a failed re-encryption leaves the saved API key usable', async () => {
  const storage = await openSecretStorage({
    isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'test',
    decryptStringAsync: async () => ({ result: 'mock', shouldReEncrypt: true }),
    encryptStringAsync: async () => { throw new Error('locked'); }
  });
  assert.deepEqual(await storage.decrypt('YQ=='), { value: 'mock', ciphertext: 'YQ==' });
});

test('window capabilities require the expected main frame, window, and document', () => {
  const url = 'file:///app/renderer/settings.html';
  const sender = { mainFrame: { url } };
  const window = { webContents: sender, isDestroyed: () => false };
  const event = { sender, senderFrame: sender.mainFrame };
  assert.equal(isMainDocument(event, window, url), true);
  assert.equal(isMainDocument({ ...event, senderFrame: { url } }, window, url), false);
  assert.equal(isMainDocument({ ...event, sender: {} }, window, url), false);
  assert.equal(isMainDocument(event, window, 'file:///app/renderer/overlay.html'), false);
  assert.equal(isMainDocument(event, null, url), false);
});

test('renderer windows deny navigation, new windows, embeds and permission requests', () => {
  const handlers = {};
  restrictWindow({ webContents: {
    on: (name, callback) => { handlers[name] = callback; },
    setWindowOpenHandler: callback => { handlers.open = callback; },
    session: {
      setPermissionCheckHandler: callback => { handlers.check = callback; },
      setPermissionRequestHandler: callback => { handlers.request = callback; }
    }
  } });
  assert.equal(handlers.check(), false);
  handlers.request({}, 'media', allowed => assert.equal(allowed, false));
  assert.equal(handlers.open().action, 'deny');
  for (const event of ['will-navigate','will-frame-navigate','will-redirect','will-attach-webview']) {
    let prevented = false;
    handlers[event]({ preventDefault: () => { prevented = true; } });
    assert.ok(prevented);
  }
});

test('selected imports are bounded before parsing and retain UTF-8 text', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'ktv-import-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, 'song.lrc');
  await writeFile(file, '[00:00.00]\u6b4c\u8a5e\n[00:01.00]Song');
  assert.equal((await readLyricsImport(file)).lines[0].text, '\u6b4c\u8a5e');
  await writeFile(file, Buffer.alloc(3_000_001));
  await assert.rejects(readLyricsImport(file), /too large/);
});
