// Made-up numbers and messages. No network, no WhatsApp, no Keychain. The real Baileys library supplies the login format,
// the message unwrapping and the socket options.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { connector } from './connector.mjs';
import { hq, HqError } from './hq.mjs';
import { onlyCopy, plist } from './mac.mjs';
import { authState, Outbox, Vault } from './vault.mjs';
import { authParts, connect, normalize, options } from './whatsapp.mjs';
import { ignored, translator } from './wire.mjs';

const ME = '19095550100', ANITA = '919800000001', MUM = '919800000002', SG = '6581234567';
const jid = n => `${n}@s.whatsapp.net`;
const key = (chat, id, fromMe = false, extra = {}) => ({ remoteJid: chat.includes('@') ? chat : jid(chat), id, fromMe, ...extra });
const msg = (chat, id, text, { fromMe = false, at = 1_700_000_000, ...rest } = {}) => ({ key: key(chat, id, fromMe), messageTimestamp: at, message: { conversation: text }, ...rest });
const folder = t => { const d = mkdtempSync(join(tmpdir(), 'wa-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const contents = d => readdirSync(d, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => ({ name: f.name, data: readFileSync(join(f.parentPath, f.name)).toString('latin1') }));
const wire = (numbers = [ANITA], lookup) => translator({ tracked: () => new Set(numbers), self: () => ME, lookup, normalize, clock: () => 5 });

// A whole connector on a fake phone and a fake HQ.
function rig(t, { tracked = [ANITA], me = ME, dir = folder(t), vaultKey = Buffer.alloc(32, 7), ...rest } = {}) {
  const vault = new Vault(dir, vaultKey), auth = authState(vault, authParts), r = { vault, auth, dir, sent: [], states: [], sockets: [], stops: [], waits: [], lines: [], fail: null, tracked, unlinked: 0 };
  r.c = connector({ vault, auth, normalize, log: l => r.lines.push(l), onStop: x => r.stops.push(x),
    timer: (fn, ms) => { const x = { fn, ms }; r.waits.push(x); return x; }, clear: x => { r.waits = r.waits.filter(w => w !== x); },
    hq: { sync: async s => { if (r.fail) throw r.fail; r.states.push(s); return { label: 'Test', phone: ME, tracked: r.tracked }; }, send: async b => { if (r.fail) throw r.fail; r.sent.push(b); } },
    connect: ({ on }) => { const s = { on, closed: false, self: () => me, lookup: async () => null, close: () => { s.closed = true; }, unlink: async () => { r.unlinked++; } }; r.sockets.push(s); return s; }, ...rest });
  r.emit = async (name, value) => { r.sockets.at(-1).on(name, value); await r.c.idle(); await r.c.idle(); };
  r.open = async () => { await r.c.start(); await r.emit('connection', { connection: 'open' }); };
  r.close = code => r.emit('connection', { connection: 'close', lastDisconnect: { error: { output: { statusCode: code } } } });
  r.texts = () => r.sent.flatMap(b => b.events.map(e => e.text));
  return r;
}

test('only tracked 1:1 chats leave the Mac: no groups, status posts, channels, notes to self or unknown people', async () => {
  const rows = [msg(ANITA, 'A1', 'Hi'), msg(MUM, 'M1', 'Dinner?'), msg('123-456@g.us', 'G1', 'group'), msg('status@broadcast', 'S1', 'status'), msg('1@newsletter', 'N1', 'news'), msg(ME, 'X1', 'note to self', { fromMe: true }), msg('555@lid', 'L1', 'unknown')];
  const out = await wire().messages(rows);
  assert.deepEqual(out.map(e => [e.chat, e.id, e.me, e.text]), [[ANITA, 'A1', false, 'Hi']]);
  for (const j of ['1@g.us', 'status@broadcast', '1@newsletter']) assert.equal(ignored(j), true);
  assert.equal(ignored(jid(ANITA)), false);
});

test('an anonymous chat id counts only once its number is known', async () => {
  const m = msg('777@lid', 'L1', 'Hi');
  assert.equal((await wire().messages([{ ...m, key: { ...m.key, remoteJidAlt: jid(ANITA) } }]))[0].chat, ANITA);
  assert.equal((await wire([ANITA], async j => (j === '777@lid' ? `${ANITA}:3@s.whatsapp.net` : null)).messages([m]))[0].chat, ANITA);
  assert.deepEqual(await wire([ANITA], async () => jid(MUM)).messages([m]), []);
});

test('text, captions, voice notes, replies, disappearing messages, edits, deletions, receipts and reactions', async () => {
  const w = wire(), one = async message => (await w.messages([{ ...msg(ANITA, 'A1', ''), message }]))[0];
  assert.equal((await one({ ephemeralMessage: { message: { extendedTextMessage: { text: 'Hello' } } } })).text, 'Hello');
  const image = await one({ imageMessage: { caption: 'Rate list', url: 'https://secret' } });
  assert.deepEqual([image.media, image.text], ['image', 'Rate list']);
  assert.ok(!JSON.stringify(image).includes('secret'));
  assert.equal((await one({ audioMessage: { ptt: true } })).media, 'voice_note');
  assert.deepEqual((await one({ extendedTextMessage: { text: 'Yes', contextInfo: { stanzaId: 'Q1', participant: jid(ME) } } })).reply, { id: 'Q1', me: true });
  assert.equal(await one({ reactionMessage: { text: '👍' } }), undefined);
  assert.equal(await one({ protocolMessage: { type: 0 } }), undefined);
  assert.deepEqual(await w.updates([{ key: key(ANITA, 'A1'), update: { message: { editedMessage: { message: { conversation: 'Fixed' } } }, messageTimestamp: 9 } }]), [{ t: 'edit', chat: ANITA, id: 'A1', me: false, at: 9000, text: 'Fixed' }]);
  assert.deepEqual(await w.updates([{ key: key(ANITA, 'A1'), update: { message: null } }]), [{ t: 'delete', chat: ANITA, id: 'A1', me: false, at: 5 }]);
  assert.equal((await w.updates([{ key: key(ANITA, 'B1', true), update: { status: 4 } }]))[0].status, 'read');
  assert.deepEqual(await w.updates([{ key: key(ANITA, 'A1'), update: { status: 4 } }, { key: key(MUM, 'M1'), update: { message: null } }]), []);
  assert.deepEqual((await w.reactions([{ key: key(ANITA, 'B1', true), reaction: { key: key(ANITA, 'R1'), text: '👍', senderTimestampMs: 8 } }]))[0].target, { id: 'B1', me: true });
});

test('on disk everything is encrypted, names included, and private to the user; damage and swapped files are refused', async t => {
  const dir = folder(t), k = randomBytes(32), v = new Vault(dir, k), a = authState(v, authParts);
  a.state.creds.me = { id: `${ME}:2@s.whatsapp.net` }; a.save();
  await a.state.keys.set({ session: { [`${MUM}.0`]: Buffer.from('session-secret') }, 'pre-key': { 1: { public: Buffer.from('p'), private: Buffer.from('q') } } });
  new Outbox(v).add([{ t: 'message', chat: ANITA, text: 'Private words' }], false);
  for (const f of contents(dir)) for (const secret of [ME, MUM, ANITA, 'session-secret', 'Private words', 'noiseKey']) assert.ok(!f.data.includes(secret) && !f.name.includes(secret), secret);
  for (const f of readdirSync(dir)) assert.equal(statSync(join(dir, f)).mode & 0o077, 0);
  const again = authState(new Vault(dir, k), authParts);
  assert.equal(again.state.creds.me.id, `${ME}:2@s.whatsapp.net`);
  assert.deepEqual(again.state.creds.noiseKey, a.state.creds.noiseKey);
  assert.equal(Buffer.from((await again.state.keys.get('session', [`${MUM}.0`]))[`${MUM}.0`]).toString(), 'session-secret');
  await again.state.keys.set({ session: { [`${MUM}.0`]: null } });
  assert.deepEqual(await again.state.keys.get('session', [`${MUM}.0`]), {});
  writeFileSync(v.path('pre-key:1'), readFileSync(v.path('creds')));
  assert.throws(() => v.read('pre-key:1'), /damaged/);
  assert.throws(() => authState(new Vault(dir, randomBytes(32)), authParts).state.creds.me.id);
});

test('live and past messages reach HQ; the log holds no names, numbers or words', async t => {
  const r = rig(t); await r.open();
  await r.emit('history', { messages: [msg(ANITA, 'H1', 'Old one'), msg(MUM, 'H2', 'Family')] });
  await r.emit('messages', { type: 'notify', messages: [msg(ANITA, 'A1', 'New one'), msg(MUM, 'M1', 'Family')] });
  assert.deepEqual(r.sent.map(b => [b.history, b.events.length]), [[true, 1], [false, 1]]);
  assert.deepEqual(r.texts(), ['Old one', 'New one']);
  assert.equal(r.c.status().state, 'connected');
  for (const secret of [ANITA, MUM, ME, 'Old one', 'New one', 'Family']) assert.ok(!r.lines.join().includes(secret));
});

test('HQ down: events wait on disk, survive a restart, go once and in order', async t => {
  const r = rig(t); await r.open();
  r.fail = new HqError(503, 'unavailable');
  await r.emit('messages', { type: 'notify', messages: [msg(ANITA, 'A1', 'one')] });
  await r.emit('messages', { type: 'notify', messages: [msg(ANITA, 'A2', 'two')] });
  assert.equal(r.c.status().waiting, 2);
  await r.c.stop();
  const s = rig(t, { dir: r.dir }); await s.open();
  assert.deepEqual(s.texts(), ['one', 'two']);
  assert.equal(s.c.status().waiting, 0);
});

test('HQ down at start: the last list of contacts is used; with none, it does not connect at all', async t => {
  const r = rig(t); await r.open(); await r.c.stop();
  const s = rig(t, { dir: r.dir }); s.fail = new HqError(0, 'offline');
  await s.c.start(); assert.equal(s.sockets.length, 1);
  const fresh = rig(t); fresh.fail = new HqError(0, 'offline');
  await assert.rejects(fresh.c.start(), /could not be reached/); assert.equal(fresh.sockets.length, 0);
});

test('a contact untracked while events wait is dropped; one newly tracked is read from then on', async t => {
  const r = rig(t); await r.open();
  r.fail = new HqError(503, 'x'); await r.emit('messages', { type: 'notify', messages: [msg(ANITA, 'A1', 'waiting')] });
  r.fail = null; r.tracked = [SG]; await r.waits.find(w => w.ms === 60_000).fn();
  assert.deepEqual([r.sent.length, r.c.status().waiting], [0, 0]);
  await r.emit('messages', { type: 'notify', messages: [msg(SG, 'S1', 'hello'), msg(ANITA, 'A2', 'no')] });
  assert.deepEqual(r.texts(), ['hello']);
});

test('one batch HQ will never accept does not block the next', async t => {
  const r = rig(t); await r.open();
  r.fail = new HqError(400, 'invalid_command'); await r.emit('messages', { type: 'notify', messages: [msg(ANITA, 'A1', 'bad')] });
  r.fail = null; await r.emit('messages', { type: 'notify', messages: [msg(ANITA, 'A2', 'good')] });
  assert.deepEqual(r.texts(), ['good']);
});

test('the wrong phone is unlinked, its login erased and nothing of it read', async t => {
  const r = rig(t, { me: MUM }); await r.c.start();
  r.auth.state.creds.me = { id: jid(MUM) }; r.auth.save();
  await r.emit('history', { messages: [msg(ANITA, 'A1', 'not yours')] });
  await r.emit('connection', { connection: 'open' });
  assert.deepEqual([r.unlinked, r.sent.length, r.stops, r.states.at(-1)], [1, 0, ['wrong_number'], 'wrong_number']);
  r.auth.save(); assert.equal(contents(r.dir).length, 0, 'a late save does not bring the login back');
});

test('WhatsApp refusals stop it for good and tell HQ; dropped connections come back, more slowly each time', async t => {
  for (const [code, state] of [[401, 'logged_out'], [403, 'restricted'], [402, 'restricted'], [440, 'replaced'], [405, 'outdated']]) {
    const r = rig(t); await r.open(); await r.close(code);
    assert.deepEqual([r.stops, r.states.at(-1), r.waits.length], [[state], state, 0], String(code));
  }
  const r = rig(t); await r.open(); const waits = [];
  for (let i = 0; i < 9; i++) { await r.close(408); const w = r.waits.at(-1); waits.push(w.ms); w.fn(); }
  assert.deepEqual([waits[0], waits[1], waits.at(-1)], [2000, 4000, 300_000]);
  await r.close(515); assert.equal(r.waits.at(-1).ms, 0);
  const n = r.sent.length; r.sockets[0].on('messages', { type: 'notify', messages: [msg(ANITA, 'Z', 'late')] }); await r.c.idle();
  assert.equal(r.sent.length, n, 'a closed connection is not listened to');
});

test('unlinked from the phone: the dead login goes, unsent events stay; in the background a QR request means the same', async t => {
  const r = rig(t); await r.open(); r.auth.save();
  r.fail = new HqError(503, 'x'); await r.emit('messages', { type: 'notify', messages: [msg(ANITA, 'A1', 'keep me')] });
  await r.close(401);
  const s = rig(t, { dir: r.dir }); assert.equal(s.auth.state.creds.me, undefined);
  await s.open(); assert.deepEqual(s.texts(), ['keep me']);
  const q = rig(t); await q.c.start(); await q.emit('connection', { qr: 'x' }); assert.deepEqual(q.stops, ['logged_out']);
  const seen = [], i = rig(t, { onQr: c => seen.push(c) }); await i.c.start(); await i.emit('connection', { qr: 'x' }); assert.deepEqual([seen, i.stops], [['x'], []]);
});

test('a replaced key or a revoked account stops it', async t => {
  for (const [status, reason] of [[401, 'key'], [410, 'revoked']]) {
    const r = rig(t); await r.open(); r.fail = new HqError(status, 'x');
    await r.emit('messages', { type: 'notify', messages: [msg(ANITA, 'A1', 'x')] });
    assert.deepEqual([r.stops, r.sockets[0].closed], [[reason], true]);
  }
});

test('large Hindi batches are split to fit HQ, and nothing is lost', t => {
  const o = new Outbox(new Vault(folder(t), Buffer.alloc(32, 1)));
  o.add(Array.from({ length: 250 }, (_, i) => ({ i, text: 'न'.repeat(4096) })), true);
  const ids = []; for (let b; (b = o.first()); o.done(b.file)) { assert.ok(Buffer.byteLength(JSON.stringify(b)) < 400_000 && b.events.length <= 100); ids.push(...b.events.map(e => e.i)); }
  assert.deepEqual(ids, Array.from({ length: 250 }, (_, i) => i));
});

test('HQ is called over HTTPS with the key in a header, follows no redirect, and odd answers are refused', async () => {
  const calls = [], client = answer => hq({ key: 'k', request: async (url, o) => { calls.push([url, o]); return answer; } });
  assert.deepEqual(await client(Response.json({ label: 'A', phone: ME, tracked: [ANITA, 'junk'] })).sync('connected'), { label: 'A', phone: ME, tracked: [ANITA] });
  assert.equal(calls[0][0], 'https://hq.threadflo.in/api/internal/hq-whatsapp/connector');
  assert.deepEqual([calls[0][1].headers.authorization, calls[0][1].redirect], ['Bearer k', 'error']);
  await assert.rejects(client(Response.json({ error: 'unauthorized' }, { status: 401 })).sync('connected'), { status: 401 });
  await assert.rejects(client(new Response('<html>')).sync('connected'));
  await assert.rejects(client(Response.json({ tracked: 'all' })).sync('connected'));
});

test('read-only: the rest of the program cannot reach anything that sends, and is never shown as online', () => {
  const calls = [], sock = new Proxy({ ev: { on() {} }, user: { id: `${ME}:1@s.whatsapp.net` }, end: () => calls.push('end'), logout: async () => calls.push('logout') }, { get: (o, k) => o[k] ?? (() => calls.push(String(k))) });
  const s = connect({ auth: { creds: {}, keys: {} }, on() {}, make: () => sock });
  assert.deepEqual(Object.keys(s).sort(), ['close', 'lookup', 'self', 'unlink']);
  assert.equal(s.self(), ME); assert.ok(Object.isFrozen(s)); assert.deepEqual(calls, []);
  const o = options({});
  assert.deepEqual([o.markOnlineOnConnect, o.shouldIgnoreJid('1@g.us'), o.logger.level, o.browser[0]], [false, true, 'silent', 'Threadflo HQ']);
  for (const f of readdirSync(import.meta.dirname).filter(f => f.endsWith('.mjs') && !f.endsWith('.test.mjs'))) {
    const source = readFileSync(join(import.meta.dirname, f), 'utf8');
    assert.doesNotMatch(source, /sendMessage|relayMessage|readMessages|sendPresence|sendReceipt|chatModify|sendNode|updateProfile|requestPairingCode/, f);
    if (f !== 'whatsapp.mjs') assert.doesNotMatch(source, /from 'baileys'|import\('baileys'\)/, f);
  }
});

test('the library is one exact version from npm, with a checksum for every package', () => {
  const p = JSON.parse(readFileSync(join(import.meta.dirname, 'package.json'))), lock = JSON.parse(readFileSync(join(import.meta.dirname, 'package-lock.json')));
  for (const v of Object.values(p.dependencies)) assert.match(v, /^\d+\.\d+\.\d+$/);
  for (const [name, v] of Object.entries(lock.packages)) if (name) assert.ok(v.integrity?.startsWith('sha512-') && v.resolved.startsWith('https://registry.npmjs.org/'), name);
});

test('one copy at a time, and a crash does not lock it out; it restarts after a crash but not after a stop', async t => {
  const path = join(folder(t), 'run.sock'), first = await onlyCopy(path);
  assert.ok(first); assert.equal(await onlyCopy(path), null);
  await new Promise(done => first.close(done));
  writeFileSync(path, ''); const second = await onlyCopy(path); assert.ok(second); second.close();
  const x = plist('/a&b/node', '/x y/cli.mjs', '/log');
  assert.match(x, /\/a&amp;b\/node/); assert.match(x, /<key>SuccessfulExit<\/key><false\/>/);
});
