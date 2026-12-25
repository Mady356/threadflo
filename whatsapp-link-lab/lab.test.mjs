// Made-up numbers and messages. No network, no WhatsApp, no Keychain. The real Baileys library supplies the login format,
// the message unwrapping and the socket options.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { authState, Vault } from '../hq-whatsapp-mac/vault.mjs';
import { chooser } from './choose.mjs';
import { check, lab, report } from './lab.mjs';
import { authParts, connect, normalize, options } from './whatsapp.mjs';

const ME = '919800000000', KIRAN = '919800000001', MUM = '919800000002', GROUP = '120363000000000001@g.us';
const jid = n => (n.includes('@') ? n : `${n}@s.whatsapp.net`);
const base = (chat, id, at, fromMe) => ({ key: { remoteJid: jid(chat), id, fromMe, ...(chat.endsWith('@g.us') && !fromMe ? { participant: jid(KIRAN) } : {}) }, messageTimestamp: at, pushName: fromMe ? undefined : 'Someone' });
const text = (chat, id, words, { at = 1_700_000_000, fromMe = false } = {}) => ({ ...base(chat, id, at, fromMe), message: { conversation: words } });
const photo = (chat, id, caption, o = {}) => ({ ...base(chat, id, o.at ?? 1_700_000_100, false), message: { imageMessage: { caption, url: 'https://files.example/p', mediaKey: Buffer.alloc(32) } } });
const voice = (chat, id, o = {}) => ({ ...base(chat, id, o.at ?? 1_700_000_200, false), message: { audioMessage: { ptt: true, url: 'https://files.example/v', mediaKey: Buffer.alloc(32) } } });
const folder = t => { const d = mkdtempSync(join(tmpdir(), 'lab-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const files = d => readdirSync(d, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => readFileSync(join(f.parentPath, f.name)).toString('latin1'));

function rig(t, { me = ME, code = true, fetch = async () => Buffer.from('file-bytes'), dir = folder(t) } = {}) {
  const secret = Buffer.alloc(32, 7), vault = new Vault(join(dir, 'kept'), secret), login = new Vault(join(dir, 'login'), secret), auth = authState(login, authParts);
  const r = { dir, vault, login, sockets: [], stops: [], codes: [], asked: [], fetched: [], waits: [], lines: [], unlinked: 0, now: 1_700_000_500_000 };
  r.c = lab({ vault, login, auth, normalize, phone: ME, log: l => r.lines.push(l), clock: () => r.now, memory: () => 50 * 1_048_576,
    onCode: code ? c => r.codes.push(c) : null, onStop: x => r.stops.push(x),
    download: async m => { r.fetched.push(m.key.id); return fetch(m); },
    timer: (fn, ms) => { const x = { fn, ms }; r.waits.push(x); return x; }, clear: x => { r.waits = r.waits.filter(w => w !== x); },
    connect: ({ on }) => { const s = { on, closed: false, self: () => me, lookup: async () => null, code: async p => { r.asked.push(p); return 'ABCD2345'; }, close: () => { s.closed = true; }, unlink: async () => { r.unlinked++; } }; r.sockets.push(s); return s; } });
  r.emit = async (name, value) => { r.sockets.at(-1).on(name, value); await r.c.idle(); await r.c.idle(); };
  r.link = async () => { r.c.start(); await r.emit('connection', { qr: 'x' }); r.now += 40_000; await r.emit('connection', { connection: 'open' }); };
  r.close = code => r.emit('connection', { connection: 'close', lastDisconnect: { error: { output: { statusCode: code } } } });
  r.chats = () => r.emit('history', { contacts: [], chats: [{ id: jid(KIRAN), name: 'Kiran Fabrics', conversationTimestamp: 1_700_000_000 }, { id: jid(MUM), name: 'Mum', conversationTimestamp: 1_700_000_000 }, { id: GROUP, name: 'Buyers', conversationTimestamp: 1_700_000_000 }], messages: [] });
  return r;
}

test('links by a code asked once for the typed number, and times it', async t => {
  const r = rig(t);
  r.c.start();
  await r.emit('connection', { qr: 'one' }); await r.emit('connection', { qr: 'two' });
  assert.deepEqual(r.asked, [ME]); assert.deepEqual(r.codes, ['ABCD2345']);
  r.now += 40_000; await r.emit('connection', { connection: 'open' });
  assert.match(report(r.vault), /Linked by code: 1 time\(s\), in 40 seconds/);
  assert.equal(r.login.read('linked'), '1');
});

test('with nobody there to type a code, a lost link stops instead of asking', async t => {
  const r = rig(t, { code: false });
  r.c.start(); await r.emit('connection', { qr: 'one' });
  assert.deepEqual(r.asked, []); assert.deepEqual(r.stops, ['logged_out']);
});

test('before choosing nothing is written; after it only chosen chats are, with their photos and voice notes', async t => {
  const r = rig(t);
  await r.link(); await r.chats();
  await r.emit('messages', { type: 'notify', messages: [text(KIRAN, 'a1', '60 m cambric at 300'), photo(KIRAN, 'a2', 'the bill'), voice(KIRAN, 'a3'), text(MUM, 'b1', 'zebracrossing dinner'), photo(MUM, 'b2', 'zebracrossing photo'), text(GROUP, 'g1', 'maroon lehenga price?')] });
  assert.deepEqual(r.fetched, []); assert.equal(r.c.status().choosing, true);
  assert.equal(readdirSync(join(r.dir, 'kept', 'outbox')).length, 0);
  assert.deepEqual(check(r.vault, 'cambric'), { messages: false, list: false, counts: false, log: false });

  // An id that is not on the list is ignored.
  assert.deepEqual(await r.c.choose([KIRAN, GROUP, '15550001111']), { added: 2, chosen: 2 });
  await r.c.idle();
  assert.deepEqual(r.fetched, ['a2', 'a3']);
  assert.equal(check(r.vault, 'cambric').messages, true); assert.equal(check(r.vault, 'lehenga').messages, true);
  assert.deepEqual(check(r.vault, 'zebracrossing', r.lines.join('\n')), { messages: false, list: false, counts: false, log: false });

  // Later, an unchosen chat is dropped before anything is fetched or written.
  await r.emit('messages', { type: 'notify', messages: [photo(MUM, 'b3', 'zebracrossing again'), voice(MUM, 'b4'), photo(KIRAN, 'a4', 'second bill')] });
  assert.deepEqual(r.fetched, ['a2', 'a3', 'a4']);
  assert.equal(check(r.vault, 'zebracrossing', r.lines.join('\n')).messages, false);
  // Nothing on disk is readable without the key.
  for (const data of files(r.dir)) for (const word of ['cambric', 'lehenga', 'Kiran', KIRAN, 'file-bytes']) assert.ok(!data.includes(word));
});

test('the report is counts only', async t => {
  let n = 0;
  const r = rig(t, { fetch: async () => { n++; if (n === 2) throw Object.assign(Error('gone'), { output: { statusCode: 410 } }); if (n === 3) throw Error('network'); return Buffer.from('x'); } });
  await r.link(); await r.chats(); await r.c.choose([KIRAN, GROUP]);
  await r.emit('history', { contacts: [], chats: [], messages: [text(KIRAN, 'h1', 'old order', { at: 1_700_000_500 - 20 * 86_400 }), photo(KIRAN, 'p1', 'one'), photo(KIRAN, 'p2', 'two'), photo(KIRAN, 'p3', 'three'), voice(KIRAN, 'v1')] });
  await r.close(408); r.c.stop(); await r.c.idle();
  const out = report(r.vault, { now: r.now + 2 * 86_400_000 });
  assert.match(out, /Photos: 3 seen, 1 saved, 1 no longer on WhatsApp's servers, 1 failed/);
  assert.match(out, /Voice notes: 1 seen, 1 saved/);
  assert.match(out, /Chat 1: 5 messages, oldest 20 days before linking/);
  assert.match(out, /Chosen chats with no messages yet: 1/);
  assert.match(out, /Linked for: 2 days\. Connections made: 1\. Drops: 1 \(codes: 408\)/);
  assert.match(out, /Most memory used: 50 MB/);
  for (const word of [KIRAN, ME, 'Kiran', 'Buyers', 'order', GROUP]) assert.ok(!out.includes(word));
});

test('a drop reconnects; a refusal stops for good; being unlinked keeps what was read', async t => {
  const r = rig(t);
  await r.link(); await r.chats(); await r.c.choose([KIRAN]);
  await r.emit('messages', { type: 'notify', messages: [text(KIRAN, 'a1', 'cambric')] });
  await r.close(515); assert.equal(r.waits.at(-1).ms, 0);
  r.waits.at(-1).fn(); await r.emit('connection', { connection: 'open' });
  await r.close(408); assert.equal(r.waits.at(-1).ms, 2_000);
  r.waits.at(-1).fn(); await r.emit('connection', { connection: 'open' });
  await r.close(401);
  assert.deepEqual(r.stops, ['logged_out']);
  assert.equal(readdirSync(join(r.dir, 'login')).length, 0);
  assert.equal(check(r.vault, 'cambric').messages, true);
  assert.match(report(r.vault), /Connections made: 3\. Drops: 2 \(codes: 408, 401\)/);

  const again = rig(t); await again.link(); await again.close(403);
  assert.deepEqual(again.stops, ['restricted']); assert.equal(again.waits.filter(w => w.ms !== 60_000).length, 0);
});

test('a different phone is unlinked and nothing is kept', async t => {
  const r = rig(t, { me: MUM });
  await r.link();
  assert.equal(r.unlinked, 1); assert.deepEqual(r.stops, ['wrong_number']);
  assert.deepEqual(files(r.dir), []);
});

test('the socket handed out can read and link, and cannot send', () => {
  const seen = {}, sock = { ev: { on: (name, fn) => { seen[name] = fn; } }, user: { id: `${ME}:3@s.whatsapp.net` }, requestPairingCode: async p => `code-for-${p}`, sendMessage: () => { throw Error('never'); }, end() {}, logout: async () => {} };
  const s = connect({ auth: { creds: {} }, on: () => {}, make: o => { assert.equal(o.markOnlineOnConnect, false); return sock; } });
  assert.deepEqual(Object.keys(s).sort(), ['close', 'code', 'lookup', 'self', 'selfLid', 'unlink']);
  assert.equal(s.self(), ME);
  assert.equal(options({}).browser[0], 'Threadflo test');
});

test('the choosing page answers only to its own link, host and origin', async t => {
  const chosen = [], page = await chooser({ at: 0, people: () => ({ people: [{ id: KIRAN, name: 'Kiran Fabrics' }], groups: [] }), choose: async ids => { chosen.push(...ids); return { added: ids.length, chosen: ids.length }; } });
  t.after(() => page.close());
  const origin = `http://127.0.0.1:${page.port}`, token = page.link().split('#')[1];
  const post = (path, body, headers = {}) => fetch(origin + path, { method: 'POST', headers: { 'content-type': 'application/json', origin, 'x-link': token, ...headers }, body: JSON.stringify(body) });
  const html = await fetch(origin + '/'); assert.equal(html.status, 200); assert.match(html.headers.get('content-security-policy'), /default-src 'none'/);
  assert.ok(!(await html.text()).includes('Kiran'));
  assert.equal((await post('/people', {}, { 'x-link': 'wrong' })).status, 401);
  assert.equal((await post('/people', {}, { origin: 'http://evil.example' })).status, 403);
  assert.equal((await (await post('/people', {})).json()).people[0].name, 'Kiran Fabrics');
  assert.equal((await post('/choose', { ids: 'x' })).status, 400);
  assert.deepEqual(await (await post('/choose', { ids: [KIRAN] })).json(), { added: 1, chosen: 1 });
  assert.deepEqual(chosen, [KIRAN]);
});

test('a Mac keeps keys in the Keychain and Windows in a file only that user can unlock; neither puts a key in a command', async () => {
  const { platform } = await import('./platform.mjs');
  for (const os of ['darwin', 'win32']) {
    const calls = [], p = platform(os, async (file, args, o = {}) => { calls.push({ file, args, ...o }); return { ok: true, out: '' }; });
    await assert.rejects(p.key.set('bad key!'), /does not look like a key/);
    await p.key.set('abcDEF123_secret', 'ai-key').catch(() => {}); // the stand-in never reads it back
    await p.browse('http://127.0.0.1:47831/#token');
    assert.ok(calls.length >= 2);
    for (const c of calls) assert.ok(!c.args.join(' ').includes('abcDEF123_secret'));
    assert.ok(calls.some(c => c.input?.includes('abcDEF123_secret')));
    assert.match(calls.at(-1).file, os === 'darwin' ? /open$/ : /rundll32/);
  }
  assert.equal(platform('linux'), null);
});
