import { randomBytes } from 'node:crypto';
import { open } from 'node:fs/promises';
import { basename } from 'node:path';
import { parseLyricsFile } from './core/import-formats.js';

// A locked keychain can leave a request pending until someone unlocks it.
// Bound each operation and never fall back to a second backend on failure.
export async function openSecretStorage(storage, { smokeMode = false, timeoutMs = 5000 } = {}) {
  if (smokeMode) return null;
  async function bounded(operation) {
    let timer;
    try {
      return await Promise.race([
        operation(),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Secure storage timed out.')), timeoutMs); })
      ]);
    } finally { clearTimeout(timer); }
  }

  try {
    const modern = typeof storage.isAsyncEncryptionAvailable === 'function';
    const available = await bounded(() => modern ? storage.isAsyncEncryptionAvailable() : storage.isEncryptionAvailable());
    if (!available || (process.platform === 'linux' && storage.getSelectedStorageBackend() === 'basic_text')) return null;

    async function encrypt(value) {
      const bytes = await bounded(() => modern ? storage.encryptStringAsync(value) : storage.encryptString(value));
      return bytes.toString('base64');
    }
    async function decrypt(ciphertext) {
      const bytes = Buffer.from(ciphertext, 'base64');
      const { result, shouldReEncrypt } = await bounded(() => modern
        ? storage.decryptStringAsync(bytes)
        : { result: storage.decryptString(bytes) });
      // A failed key rotation must not discard a valid saved credential.
      if (shouldReEncrypt) ciphertext = await encrypt(result).catch(() => ciphertext);
      return { value: result, ciphertext };
    }
    return { encrypt, decrypt };
  } catch { return null; }
}

// Only the encrypted value belongs in the persisted profile. Keep an existing
// ciphertext intact if the OS key store is temporarily unavailable.
export async function loadPairing(profile, storage) {
  const encrypted = profile.pairingTokenEncrypted;
  const legacy = profile.pairingToken;
  delete profile.pairingToken;
  const freshToken = () => randomBytes(32).toString('hex');
  const validToken = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  if (!storage) return freshToken();
  try {
    if (encrypted) {
      const { value, ciphertext } = await storage.decrypt(encrypted);
      if (!validToken(value)) return freshToken();
      profile.pairingTokenEncrypted = ciphertext;
      return value;
    }
    const token = validToken(legacy) ? legacy : freshToken();
    profile.pairingTokenEncrypted = await storage.encrypt(token);
    return token;
  } catch { return freshToken(); }
}

export function isMainDocument(event, window, expectedURL) {
  if (!window || window.isDestroyed() || event.sender !== window.webContents) return false;
  const frame = event.senderFrame;
  return Boolean(frame && frame === event.sender.mainFrame && frame.url === expectedURL);
}

export function restrictWindow(window) {
  const contents = window.webContents;
  contents.session.setPermissionCheckHandler(() => false);
  contents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  for (const event of ['will-navigate', 'will-frame-navigate', 'will-redirect', 'will-attach-webview']) {
    contents.on(event, e => e.preventDefault());
  }
}

export async function readLyricsImport(file) {
  const handle = await open(file, 'r');
  try {
    const info = await handle.stat();
    // One million UTF-16 code units can occupy three million UTF-8 bytes.
    const size = info.size;
    if (!info.isFile() || size > 3_000_000) throw new TypeError('Lyrics file is invalid or too large.');
    const buffer = Buffer.alloc(size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== size) throw new TypeError('Lyrics file changed during import.');
    return parseLyricsFile(basename(file), buffer.toString('utf8', 0, size));
  } finally { await handle.close(); }
}
