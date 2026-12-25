// The private page that shows what the reader made of the chosen chats: the types of message, the records it would
// draft, and the messages behind each one. Served to this computer only, and it answers only to the link printed in
// the terminal. On the number owner's Mac it also takes "right" and "wrong". From a file, it only shows.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

export const port = 47832;
const same = (a, b) => { const x = Buffer.from(String(a ?? '')), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

const page = nonce => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>What the test read</title>
<style nonce="${nonce}">
body{font:15px/1.5 system-ui,sans-serif;color:#1a1a2e;background:#f6f4f2;margin:0}main{max-width:860px;margin:0 auto;padding:32px 20px 80px}
h1{font-size:28px;margin:0 0 4px;letter-spacing:-.02em}h2{font-size:20px;margin:44px 0 4px}h3{font-size:13px;margin:26px 0 8px;color:#685f6d;font-weight:600}
p{margin:0 0 12px}.muted{color:#685f6d}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px;margin:12px 0}
.stat{background:#fff;border:1px solid #e5dee7;border-radius:12px;padding:10px 14px}.stat b{font-size:22px;display:block}
.card{background:#fff;border:1px solid #e5dee7;border-radius:16px;padding:18px 20px;margin:0 0 14px}.card h4{font-size:18px;margin:2px 0 10px}
.tag{font-size:12px;color:#685f6d}.tag.type{background:#e2e7ef;color:#1a1a2e;border-radius:999px;padding:1px 8px;margin-left:6px;white-space:nowrap}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px 18px;margin:10px 0;border-top:1px solid #e5dee7;padding-top:10px}dt{color:#685f6d}dd{margin:0;font-weight:600;text-align:right}
.missing{background:#fff1dc;color:#80500f;border-radius:10px;padding:6px 12px;margin:8px 0;font-size:14px}.reply{border-left:3px solid #8b9ec4;padding:2px 12px;margin:10px 0}
.chat{display:flex;flex-direction:column;gap:6px;margin:8px 0}.msg{max-width:78%;background:#f6f4f2;border-radius:14px;padding:7px 12px;align-self:flex-start;overflow-wrap:anywhere}
.msg.me{background:#e2e7ef;align-self:flex-end}.msg small{display:block;color:#685f6d;font-size:11px}.msg img{display:block;max-width:260px;max-height:320px;border-radius:10px;margin:4px 0}
.msg select{display:block;margin-top:6px;padding:4px 8px;font-size:13px}.msg audio{display:block;margin:4px 0;max-width:260px}.msg em{display:block;color:#685f6d;font-style:normal;font-size:14px}
.marks{display:flex;gap:8px;align-items:center;margin-top:12px;flex-wrap:wrap}button{font:inherit;font-weight:600;border:1px solid #e5dee7;background:#fff;color:#1a1a2e;border-radius:10px;padding:8px 16px;min-height:40px}
button[aria-pressed=true]{background:#8b9ec4;border-color:#8b9ec4}button.no[aria-pressed=true]{background:#fff1dc;border-color:#80500f;color:#80500f}
input,select{font:inherit;padding:8px 12px;border:1px solid #e5dee7;border-radius:10px;background:#fff}input.note{flex:1;min-width:180px}
details{background:#fff;border:1px solid #e5dee7;border-radius:14px;padding:10px 16px;margin:0 0 8px}summary{font-weight:600;cursor:pointer}
</style></head><body><main>
<h1>What the test read</h1><p class="muted" id="about"></p><div class="grid" id="stats"></div>
<h2>Types of message</h2><p class="muted">Every message that was read, sorted into one type. Pick a type below to see examples.</p><div class="grid" id="types"></div>
<h2>What Threadflo would make</h2><p class="muted" id="how"></p><div id="items"></div>
<h2>Messages</h2><p><select id="filter" aria-label="Show messages of one type"></select></p><div id="chats"></div>
</main><script nonce="${nonce}">
const link = location.hash.slice(1), $ = id => document.getElementById(id);
const post = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-link': link }, body: JSON.stringify(body ?? {}) }).then(r => r.ok ? r.json() : Promise.reject(r.status));
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const nice = s => String(s).replaceAll('_', ' '), time = at => new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
let data, canMark = false;
function bubble(chat, m, showType) {
  const b = el('div', 'msg' + (m.me ? ' me' : '')), top = el('small', '', (m.who || (m.me ? 'You' : chat.name)) + ' · ' + time(m.at));
  if (showType && m.type) top.append(el('span', 'tag type', nice(m.type)));
  b.append(top);
  if (m.media === 'image' || m.media === 'voice_note') {
    if (m.file) { const holder = el('span'); b.append(holder); const show = el('button', '', m.media === 'image' ? 'Show photo' : 'Load voice note');
      show.onclick = async () => { show.disabled = true; try { const f = await post('/file', { chat: chat.ref, id: m.id }); const media = document.createElement(m.media === 'image' ? 'img' : 'audio');
        media.src = 'data:' + (m.media === 'image' ? 'image/jpeg' : 'audio/ogg') + ';base64,' + f.data; if (m.media !== 'image') media.controls = true; else media.alt = 'Photo from the chat'; holder.replaceChildren(media); } catch { show.textContent = 'Could not load'; } };
      holder.append(show); }
    else b.append(el('em', '', m.media === 'image' ? 'Photo, not fetched' : 'Voice note, not fetched'));
    if (m.media === 'voice_note') {
      const names = { sarvam: 'Sarvam', openai: 'OpenAI' };
      if (!m.by.length) b.append(el('em', '', 'Not transcribed yet'));
      for (const h of m.by) b.append(el('em', '', names[h.service] + ' heard: ' + (h.text || 'nothing (' + (h.skip || 'empty') + ')')));
      if (m.by.length > 1) { const pick = el('select'); pick.setAttribute('aria-label', 'Which service heard it right');
        pick.append(new Option('Which heard it right?', ''), new Option('Sarvam', 'sarvam'), new Option('OpenAI', 'openai'), new Option('Both', 'both'), new Option('Neither', 'neither'));
        pick.value = m.best || ''; pick.disabled = !canMark;
        pick.onchange = async () => { try { await post('/prefer', { key: m.vkey, best: pick.value || null }); m.best = pick.value || null; } catch { pick.value = m.best || ''; } };
        b.append(pick); }
    }
  } else if (m.media) b.append(el('em', '', nice(m.media)));
  if (m.text) b.append(el('span', '', m.text));
  return b;
}
function card(chat, it) {
  const c = el('div', 'card'), byId = new Map(chat.messages.map(m => [m.id, m]));
  c.append(el('span', 'tag', nice(it.kind) + ' · ' + chat.name), el('h4', '', it.title));
  const box = el('div', 'chat'); for (const id of it.from) if (byId.has(id)) box.append(bubble(chat, byId.get(id), true)); c.append(box);
  if (it.fields.length) { const dl = el('dl'); for (const f of it.fields) dl.append(el('dt', '', f.label), el('dd', '', f.value)); c.append(dl); }
  if (it.missing.length) c.append(el('div', 'missing', 'Not said: ' + it.missing.join(', ')));
  if (it.reply) { const r = el('div', 'reply'); r.append(el('small', 'muted', 'Draft reply'), el('div', '', it.reply)); c.append(r); }
  const row = el('div', 'marks'), yes = el('button', '', 'Right'), no = el('button', 'no', 'Wrong'), note = el('input', 'note');
  note.placeholder = 'What was wrong? (optional)'; note.value = it.mark?.note || ''; note.setAttribute('aria-label', 'What was wrong');
  const paint = () => { yes.setAttribute('aria-pressed', String(it.mark?.ok === true)); no.setAttribute('aria-pressed', String(it.mark?.ok === false)); };
  const save = async ok => { try { await post('/mark', { key: it.key, ok, note: note.value }); it.mark = { ok, note: note.value }; paint(); stats(); } catch { note.value = 'Could not save'; } };
  yes.onclick = () => save(true); no.onclick = () => save(false); note.onchange = () => { if (it.mark) save(it.mark.ok); };
  if (!canMark) { yes.disabled = no.disabled = note.disabled = true; if (!it.mark) row.append(el('span', 'muted', 'Not marked yet')); }
  paint(); row.append(yes, no, note); c.append(row);
  return c;
}
function chats() {
  const type = $('filter').value, out = [];
  for (const chat of data.chats) {
    const list = chat.messages.filter(m => !type || m.type === type); if (!list.length) continue;
    const d = el('details'); d.append(el('summary', '', chat.name + (chat.group ? ' (group)' : '') + ' · ' + list.length));
    d.ontoggle = () => { if (d.open && d.children.length === 1) { const box = el('div', 'chat'); for (const m of list.slice(-300)) box.append(bubble(chat, m, true)); d.append(box); } };
    out.push(d);
  }
  $('chats').replaceChildren(...(out.length ? out : [el('p', 'muted', 'Nothing of this type.')]));
}
const stat = (n, label) => { const s = el('div', 'stat'); s.append(el('b', '', String(n)), el('span', 'muted', label)); return s; };
function stats() {
  const c = data.counts, all = data.chats.flatMap(chat => chat.items), right = all.filter(i => i.mark?.ok === true).length, wrong = all.filter(i => i.mark?.ok === false).length;
  $('stats').replaceChildren(stat(data.chats.length, 'chats'), stat(c.messages, 'messages kept'), stat(c.read, 'read so far'), stat(c.photos, 'photos'), stat(c.heard + ' of ' + c.voice, 'voice notes transcribed'), stat(right + ' right, ' + wrong + ' wrong', (all.length - right - wrong) + ' not marked'));
}
async function load() {
  try { const r = await post('/data'); data = r.data; canMark = r.canMark; } catch { $('about').textContent = 'This link has stopped working. Start it again from the terminal.'; return; }
  const c = data.counts;
  $('about').textContent = (canMark ? 'From this Mac. ' : 'From a file made ' + new Date(data.made).toLocaleString() + '. ') + 'Real messages from the chosen chats: keep this window to yourself.';
  stats();
  const types = Object.entries(c.types).sort((a, b) => b[1] - a[1]);
  $('types').replaceChildren(...(types.length ? types.map(([t, n]) => stat(n, nice(t))) : [el('p', 'muted', 'Nothing has been read yet. Run "npm run read".')]));
  $('filter').replaceChildren(new Option('All messages', ''), ...types.map(([t, n]) => new Option(nice(t) + ' (' + n + ')', t)));
  $('how').textContent = canMark ? 'Each record with the messages it came from. Mark each one right or wrong: that is the score.' : 'Each record with the messages it came from, and how it was marked.';
  const items = [];
  for (const section of ['Ready to approve', 'To answer', 'Promised', 'Demand']) {
    const cards = data.chats.flatMap(chat => chat.items.filter(i => i.section === section).map(i => card(chat, i)));
    if (cards.length) items.push(el('h3', '', section + ' · ' + cards.length), ...cards);
  }
  $('items').replaceChildren(...(items.length ? items : [el('p', 'muted', 'No records yet.')]));
  chats();
}
$('filter').onchange = chats; load();
</script></body></html>`;

/** `source` gives the data, one file at a time, and takes marks unless it is read-only. */
export function viewer({ source, at = port, token = randomBytes(24).toString('base64url') }) {
  const server = createServer(async (req, res) => {
    const nonce = randomBytes(16).toString('base64');
    const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin',
      'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src data:; media-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` };
    const send = (status, body, type = 'application/json') => { res.writeHead(status, { ...headers, 'content-type': type }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
    const host = `127.0.0.1:${server.address()?.port}`;
    if (req.headers.host !== host) return send(404, { error: 'not_found' });
    if (req.method === 'GET' && req.url === '/') return send(200, page(nonce), 'text/html; charset=utf-8');
    if (req.method !== 'POST' || !['/data', '/file', '/mark', '/prefer'].includes(req.url)) return send(404, { error: 'not_found' });
    if (req.headers.origin !== `http://${host}` || req.headers['content-type'] !== 'application/json') return send(403, { error: 'refused' });
    if (!same(req.headers['x-link'], token)) return send(401, { error: 'expired' });
    let text = '';
    try { for await (const part of req) { text += part; if (text.length > 10_000) { send(413, { error: 'too_large' }); return req.destroy(); } } } catch { return; }
    try {
      const body = JSON.parse(text || '{}');
      if (req.url === '/data') return send(200, { data: source.data(), canMark: Boolean(source.mark) });
      if (req.url === '/file') { const data = typeof body.chat === 'string' && typeof body.id === 'string' ? source.file(body.chat, body.id) : null; return data ? send(200, { data }) : send(404, { error: 'not_found' }); }
      if (!source.mark) return send(403, { error: 'read_only' });
      if (req.url === '/prefer') return typeof body.key === 'string' && (body.best === null || typeof body.best === 'string') && source.prefer(body.key, body.best) ? send(200, { ok: true }) : send(400, { error: 'invalid' });
      if (typeof body.key !== 'string' || typeof body.ok !== 'boolean') return send(400, { error: 'invalid' });
      return source.mark(body.key, body.ok, body.note) ? send(200, { ok: true }) : send(404, { error: 'not_found' });
    } catch { return send(500, { error: 'failed' }); }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(at, '127.0.0.1', () => resolve({ link: () => `http://127.0.0.1:${server.address().port}/#${token}`, port: server.address().port, close: () => server.close() }));
  });
}
