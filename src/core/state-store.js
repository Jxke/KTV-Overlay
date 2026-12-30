import { readFile, rename, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

// Each file is flushed and atomically replaced independently. A power loss
// during a save leaves the other copy available at the next launch.
export async function saveProfile(file, profile) {
  const json = JSON.stringify(profile);
  await mkdir(dirname(file), { recursive: true });
  for (const name of [file, file + '.bak']) {
    await writeFile(name + '.tmp', json, { flush: true, mode: 0o600 });
    await rename(name + '.tmp', name);
  }
}

export async function loadProfile(file) {
  for (const name of [file, file + '.bak', file + '.tmp']) {
    try {
      const value = JSON.parse(await readFile(name, 'utf8'));
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SyntaxError();
      return value;
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      if (!(error instanceof SyntaxError)) throw error;
      await rename(name, name + '.damaged-' + Date.now());
    }
  }
  return {};
}

// Take the snapshot at the head of the queue. Requests made during an active
// write share one subsequent save, including its success or failure.
export function queueProfileSave(save) {
  let queued, tail = Promise.resolve();
  return () => {
    if (!queued) {
      queued = tail.then(() => {
        queued = null;
        return save();
      });
      tail = queued.catch(() => {});
    }
    return queued;
  };
}
