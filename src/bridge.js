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
  if (typeof actual !== 'string' || actual.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

export async function startBridge({ getToken, getNeedsCaptions = () => false, onPlayback, onStatus, port = 0 }) {
  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    const validOrigin = typeof origin === 'string' && /^chrome-extension:\/\/[a-p]{32}$/.test(origin);
    req.setTimeout(3000, () => req.destroy());
    if (validOrigin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-KTV-Token');
    if (req.method === 'OPTIONS') { res.writeHead(validOrigin ? 204 : 403).end(); return; }
    if (req.method !== 'POST' || !['/playback', '/pairing-check'].includes(req.url)) { res.writeHead(404).end(); return; }
    if (!validOrigin) { res.writeHead(403).end('Rejected'); return; }
    if (req.url === '/pairing-check') {
      req.resume();
      const token = getToken();
      const paired = typeof token === 'string' && token.length === 64 && constantTimeEqual(token, req.headers['x-ktv-token']);
      onStatus?.({ connection: paired ? 'paired' : 'mismatch' });
      res.writeHead(paired ? 204 : 403, { 'Cache-Control': 'no-store' }).end();
      return;
    }
    let body = '';
    try {
      for await (const chunk of req) {
        body += chunk;
        if (Buffer.byteLength(body) > 8192) throw new TypeError('body size is invalid');
      }
      const playback = validateBridgeRequest({ origin: req.headers.origin, expectedToken: getToken(), presentedToken: req.headers['x-ktv-token'], body });
      onStatus?.({ connection: 'paired' });
      const needsCaptions = Boolean(getNeedsCaptions(playback));
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ needsCaptions }));
      Promise.resolve(onPlayback(playback)).catch(() => {});
    } catch (error) {
      if (error.message === 'pairing token is invalid') {
        const key = req.headers['x-ktv-token'];
        onStatus?.({ connection: !key ? 'missing' : /^[a-f0-9]{64}$/.test(key) ? 'mismatch' : 'malformed' });
      }
      else if (error instanceof TypeError) onStatus?.({ connection: 'invalid' });
      if (res.headersSent) return;
      res.writeHead(error.message.includes('size') ? 413 : 403, { 'Content-Type': 'text/plain' }).end('Rejected');
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const address = server.address();
  onStatus?.({ port: address.port, host: '127.0.0.1' });
  return { port: address.port, close: () => new Promise(resolve => server.close(resolve)) };
}
