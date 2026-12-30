export function validateBridgeRequest({ origin, expectedToken, presentedToken, body }) {
  if (typeof origin !== 'string' || !/^chrome-extension:\/\/[a-p]{32}$/.test(origin)) throw new TypeError('origin is not an extension origin');
  if (typeof expectedToken !== 'string' || expectedToken.length !== 64 || !constantTimeEqual(expectedToken, presentedToken)) throw new TypeError('pairing token is invalid');
  if (typeof body !== 'string' || Buffer.byteLength(body, 'utf8') > 8192) throw new TypeError('body size is invalid');
  let value;
  try { value = JSON.parse(body); } catch { throw new TypeError('body must be JSON'); }
  return validatePlayback(value);
}

import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { validatePlayback } from './core/clock.js';

function constantTimeEqual(expected, actual) {
  if (typeof actual !== 'string' || !/^[a-f0-9]{64}$/.test(actual) || !/^[a-f0-9]{64}$/.test(expected)) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

export async function startBridge({ getToken, getNeedsCaptions = () => false, onPlayback, onStatus, port = 0 }) {
  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    const validOrigin = typeof origin === 'string' && /^chrome-extension:\/\/[a-p]{32}$/.test(origin);
    req.setTimeout(3000, () => req.destroy());
    res.setHeader('Cache-Control', 'no-store');
    if (req.headers.host !== '127.0.0.1:' + req.socket.localPort || !validOrigin) {
      res.writeHead(403).end('Rejected');
      return;
    }
    if (!['/playback', '/pairing-check'].includes(req.url)) { res.writeHead(404).end(); return; }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-KTV-Token');
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    if (req.method !== 'POST') { res.writeHead(404).end(); return; }
    const key = req.headers['x-ktv-token'];
    const token = getToken();
    if (typeof token !== 'string' || !constantTimeEqual(token, key)) {
      onStatus?.({ connection: !key ? 'missing' : /^[a-f0-9]{64}$/.test(key) ? 'mismatch' : 'malformed' });
      res.writeHead(403, { Connection: 'close' }).end('Rejected');
      return;
    }
    if (req.url === '/pairing-check') {
      if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] || 0) !== 0) {
        res.writeHead(413, { Connection: 'close' }).end();
        return;
      }
      onStatus?.({ connection: 'paired' });
      res.writeHead(204).end();
      return;
    }
    try {
      if (Number(req.headers['content-length']) > 8192) throw new TypeError('body size is invalid');
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 8192) throw new TypeError('body size is invalid');
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks).toString('utf8');
      const playback = validateBridgeRequest({ origin, expectedToken: token, presentedToken: key, body });
      onStatus?.({ connection: 'paired' });
      const needsCaptions = Boolean(getNeedsCaptions(playback));
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ needsCaptions }));
      Promise.resolve(onPlayback(playback)).catch(() => {});
    } catch (error) {
      if (error instanceof TypeError) onStatus?.({ connection: 'invalid' });
      if (res.headersSent) return;
      res.writeHead(error.message.includes('size') ? 413 : 403, { 'Content-Type': 'text/plain' }).end('Rejected');
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const address = server.address();
  onStatus?.({ port: address.port, host: '127.0.0.1' });
  return { port: address.port, close: () => new Promise(resolve => server.close(resolve)) };
}
