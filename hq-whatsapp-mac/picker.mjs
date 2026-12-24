// The private page for choosing who HQ reads. It is served by this program, to this Mac only, and answers only to a link
// made from the connection key: HQ's button and `npm run pick` can make one, for about two hours.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

export const port = 47821;
const HOUR = 3_600_000;
// HQ keeps only this hash of the key, so both sides can make the same link. See pickerToken in HQ's connector.ts.
const hashed = key => createHash('sha256').update(`connector:${key}`).digest('hex');
export const token = (key, now = Date.now()) => createHmac('sha256', hashed(key)).update(`pick:${Math.floor(now / HOUR)}`).digest('base64url');
export const link = (key, at = port) => `http://127.0.0.1:${at}/#${token(key)}`;
const same = (a, b) => { const x = Buffer.from(String(a ?? '')), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

const here = import.meta.dirname;
const page = () => readFileSync(join(here, 'picker.html'));
const font = () => [join(here, 'font.ttf'), join(here, '..', 'public', 'fonts', 'threadflo', 'Manrope-VariableFont.ttf')].find(existsSync);

export function picker({ key, people, track, clock = Date.now, at = port }) {
  const html = page().toString('utf8'), inline = tag => createHash('sha256').update(html.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))[1]).digest('base64');
  const headers = {
    'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin', 'cross-origin-opener-policy': 'same-origin',
    'content-security-policy': `default-src 'none'; script-src 'sha256-${inline('script')}'; style-src 'sha256-${inline('style')}'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  };
  const server = createServer(async (req, res) => {
    const send = (status, body, type = 'application/json') => { res.writeHead(status, { ...headers, 'content-type': type }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
    const host = `127.0.0.1:${server.address()?.port}`;
    // Another website can point a name at this Mac, or post here blindly. Neither carries this host, origin and link.
    if (req.headers.host !== host) return send(404, { error: 'not_found' });
    if (req.method === 'GET' && req.url === '/') return send(200, html, 'text/html; charset=utf-8');
    if (req.method === 'GET' && req.url === '/font.ttf' && font()) return send(200, readFileSync(font()), 'font/ttf');
    if (req.method !== 'POST' || !['/people', '/track'].includes(req.url)) return send(404, { error: 'not_found' });
    const now = clock(), given = req.headers['x-threadflo-link'];
    if (req.headers.origin !== `http://${host}` || req.headers['content-type'] !== 'application/json') return send(403, { error: 'refused' });
    if (!same(given, token(key, now)) && !same(given, token(key, now - HOUR))) return send(401, { error: 'expired' });
    let text = '';
    try { for await (const part of req) { text += part; if (text.length > 100_000) { send(413, { error: 'too_large' }); return req.destroy(); } } } catch { return; }
    try {
      if (req.url === '/people') return send(200, people());
      const ids = JSON.parse(text)?.ids;
      if (!Array.isArray(ids) || ids.length > 500 || !ids.every(i => typeof i === 'string')) return send(400, { error: 'invalid' });
      return send(200, await track(ids));
    } catch (e) { return send(502, { error: e?.status === 401 || e?.status === 410 ? 'key' : e?.status === 400 ? 'limit' : 'offline' }); }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(at, '127.0.0.1', () => { server.unref(); resolve({ link: () => link(key, server.address().port), port: server.address().port, close: () => server.close() }); });
  });
}
