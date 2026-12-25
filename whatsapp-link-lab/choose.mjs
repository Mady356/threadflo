// The private page for choosing which chats the test keeps. Served by this program, to this computer only, and it
// answers only to the link printed in the terminal.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

export const port = 47831;
const same = (a, b) => { const x = Buffer.from(String(a ?? '')), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

const page = nonce => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Choose chats</title>
<style nonce="${nonce}">body{font:16px/1.5 system-ui,sans-serif;color:#1a1a2e;background:#f6f4f2;margin:0}main{max-width:560px;margin:0 auto;padding:32px 20px 120px}h1{font-size:26px;margin:0 0 8px}p{color:#685f6d;margin:0 0 16px}
h2{font-size:14px;margin:28px 0 4px}input[type=search]{width:100%;box-sizing:border-box;font:inherit;padding:12px 14px;border:1px solid #e5dee7;border-radius:10px;background:#fff}
label{display:flex;gap:12px;align-items:center;padding:12px 0;border-bottom:1px solid #e5dee7}label input{width:20px;height:20px}small{color:#685f6d;margin-left:auto}
footer{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid #e5dee7;padding:14px 20px;text-align:center}button{font:inherit;font-weight:600;background:#8b9ec4;color:#1a1a2e;border:0;border-radius:12px;padding:14px 28px;min-width:240px}button:disabled{opacity:.5}</style></head>
<body><main><h1>Choose the chats to test</h1><p>This list stays on this computer. Only the chats you tick are kept. Everything else is dropped and never saved.</p>
<p id="note" role="status"></p><input type="search" id="find" placeholder="Search" aria-label="Search chats"><h2>Groups</h2><div id="groups"></div><h2>People</h2><div id="people"></div></main>
<footer><button id="go" disabled>Keep these chats</button></footer>
<script nonce="${nonce}">
const link = location.hash.slice(1), $ = id => document.getElementById(id), picked = new Set();
const post = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-link': link }, body: JSON.stringify(body ?? {}) }).then(r => r.ok ? r.json() : Promise.reject(r.status));
function row(r, kind) {
  const l = document.createElement('label'), c = document.createElement('input'), n = document.createElement('span'), s = document.createElement('small');
  c.type = 'checkbox'; c.checked = r.tracked || picked.has(r.id); c.disabled = r.tracked;
  c.onchange = () => { c.checked ? picked.add(r.id) : picked.delete(r.id); $('go').disabled = !picked.size; };
  n.textContent = r.name || 'No name'; s.textContent = r.tracked ? 'Already kept' : kind === 'groups' ? (r.size ? r.size + ' people' : '') : 'ends ' + r.id.slice(-4);
  l.dataset.name = (r.name || '').toLowerCase(); l.append(c, n, s); return l;
}
async function load() {
  try { const d = await post('/people'); for (const k of ['groups', 'people']) $(k).replaceChildren(...d[k].map(r => row(r, k)));
    if (d.receiving) $('note').textContent = 'WhatsApp is still sending your list. It fills in over a minute or two.'; else if ($('note').textContent.startsWith('WhatsApp')) $('note').textContent = '';
    filter(); if (d.receiving) setTimeout(load, 4000);
  } catch { $('note').textContent = 'This link has stopped working. Start the test program again.'; }
}
function filter() { const q = $('find').value.toLowerCase(); for (const l of document.querySelectorAll('label')) l.hidden = Boolean(q) && !l.dataset.name.includes(q); }
$('find').oninput = filter;
$('go').onclick = async () => { $('go').disabled = true;
  try { const r = await post('/choose', { ids: [...picked] }); picked.clear(); await load(); $('note').textContent = 'Saved. ' + r.chosen + ' chats are kept. Everything else was dropped. You can close this page.'; scrollTo(0, 0); }
  catch { $('note').textContent = 'That could not be saved. Try again.'; $('go').disabled = false; } };
load();
</script></body></html>`;

export function chooser({ people, choose, at = port, token = randomBytes(24).toString('base64url') }) {
  const server = createServer(async (req, res) => {
    const nonce = randomBytes(16).toString('base64');
    const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin',
      'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` };
    const send = (status, body, type = 'application/json') => { res.writeHead(status, { ...headers, 'content-type': type }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
    const host = `127.0.0.1:${server.address()?.port}`;
    // Another website can point a name at this computer, or post here blindly. Neither carries this host, origin and link.
    if (req.headers.host !== host) return send(404, { error: 'not_found' });
    if (req.method === 'GET' && req.url === '/') return send(200, page(nonce), 'text/html; charset=utf-8');
    if (req.method !== 'POST' || !['/people', '/choose'].includes(req.url)) return send(404, { error: 'not_found' });
    if (req.headers.origin !== `http://${host}` || req.headers['content-type'] !== 'application/json') return send(403, { error: 'refused' });
    if (!same(req.headers['x-link'], token)) return send(401, { error: 'expired' });
    let text = '';
    try { for await (const part of req) { text += part; if (text.length > 100_000) { send(413, { error: 'too_large' }); return req.destroy(); } } } catch { return; }
    try {
      if (req.url === '/people') return send(200, people());
      const ids = JSON.parse(text)?.ids;
      if (!Array.isArray(ids) || ids.length > 500 || !ids.every(i => typeof i === 'string')) return send(400, { error: 'invalid' });
      return send(200, await choose(ids));
    } catch { return send(500, { error: 'failed' }); }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(at, '127.0.0.1', () => { server.unref(); resolve({ link: () => `http://127.0.0.1:${server.address().port}/#${token}`, port: server.address().port, close: () => server.close() }); });
  });
}
