// Made-up numbers and messages. No network: the AI and the voice service are stand-ins.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Outbox, Vault } from '../hq-whatsapp-mac/vault.mjs';
import { claude, openai, sarvam } from './ai.mjs';
import { open, passphrase, seal } from './pack.mjs';
import { chatOf, gather, mark, prefer, read, summary } from './read.mjs';
import { viewer } from './view.mjs';

const KIRAN = '919800000001', GROUP = '120363000000000001@g.us';
function kept(t, events) {
  const dir = mkdtempSync(join(tmpdir(), 'read-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const vault = new Vault(dir, Buffer.alloc(32, 9));
  new Outbox(vault).add(events, false);
  vault.write('directory', JSON.stringify([[KIRAN, { saved: 'Kiran Fabrics', at: 1 }], [GROUP, { saved: 'Buyers', at: 1 }]]));
  return vault;
}
const m = (chat, id, at, text, extra = {}) => ({ t: 'message', chat, id, me: false, at: 1_700_000_000_000 + at * 60_000, text, media: null, reply: null, name: 'Someone', ...extra });
const story = () => [m(KIRAN, 'k1', 1, '60 m cambric bhej do, 300 ka rate', { me: true }), m(KIRAN, 'k2', 2, 'Ok ji, kal dispatch kar dunga'), m(KIRAN, 'k3', 3, null, { media: 'image' }), m(KIRAN, 'k4', 4, null, { media: 'voice_note' }),
  m(GROUP, 'g1', 5, 'maroon lehenga price?', { from: 'abcd1234abcd1234abcd' }), m(KIRAN, 'k2', 2, 'Ok ji, kal dispatch kar dunga')];
const answer = { messages: [{ id: 'k1', type: 'order' }, { id: 'k2', type: 'promise' }, { id: 'k3', type: 'bill' }, { id: 'nope', type: 'bill' }, { id: 'k4', type: 'made_up' }],
  items: [{ kind: 'purchase', title: 'Purchase from the supplier, ₹18,000', from: ['k1', 'k2', 'ghost'], fields: [{ label: 'Rate', value: '₹300 a metre' }, { label: '', value: 'x' }], missing: ['total'], reply: 'not for a purchase' },
    { kind: 'robbery', title: 'x', from: ['k1'] }, { kind: 'order', title: 'Rests on nothing here', from: ['ghost'] }] };

test('reads each message once, in batches by chat, with photos and transcripts, and keeps only what is supported', async t => {
  const vault = kept(t, story()), asked = [], heard = [];
  vault.write(`media:${KIRAN}:k3`, Buffer.from('jpeg').toString('base64')); vault.write(`media:${KIRAN}:k4`, Buffer.from('ogg').toString('base64'));
  const ask = async q => { asked.push(q); return { answer: asked.length === 1 ? answer : { messages: [{ id: 'g1', type: 'asked_about_product' }], items: [{ kind: 'answer', title: 'A buyer asked the price', from: ['g1'], reply: 'Let me check.' }] }, tokens: { in: 100, out: 20 } }; };
  const done = await read({ vault, ask, hear: { sarvam: async () => { throw Object.assign(Error('long'), { status: 400 }); }, openai: async audio => { heard.push(audio.toString()); return { text: 'bees piece ready hai', lang: null }; } } });
  assert.deepEqual(done, { voice: 1, voiceFailed: 1, messages: 5, items: 2, left: 0 });
  assert.deepEqual(heard, ['ogg']); assert.equal(asked.length, 2);
  const first = asked[0].content[0].text;
  assert.match(first, /\[k1\] .* ME: 60 m cambric/); assert.match(first, /\[k3\] .* THEM: \[photo, shown below as photo 1\]/); assert.match(first, /\[voice note\] bees piece ready hai/);
  assert.ok(!first.includes(KIRAN) && !first.includes('Kiran')); // the AI is not given numbers or saved names
  assert.equal(asked[0].content[2].source.data, Buffer.from('jpeg').toString('base64'));
  assert.match(asked[1].content[0].text, /A group chat\.[\s\S]*member abcd \(Someone\): maroon lehenga/);

  const g = gather(vault), kiran = g.chats[0];
  assert.deepEqual(kiran.messages.map(x => x.type), ['order', 'promise', 'bill', 'other']);
  assert.deepEqual(kiran.items.map(i => [i.kind, i.section, i.from, i.fields, i.missing, i.reply]), [['purchase', 'Ready to approve', ['k1', 'k2'], [{ label: 'Rate', value: '₹300 a metre' }], ['total'], undefined]]);
  assert.equal(g.chats[1].items[0].reply, 'Let me check.'); assert.equal(kiran.name, 'Kiran Fabrics'); assert.equal(kiran.ref, 'chat-1');
  assert.ok(!JSON.stringify(g).includes(KIRAN));
  assert.deepEqual(g.usage, { requests: 2, in: 200, out: 40, voice: 1 });
  const note = kiran.messages[3];
  assert.deepEqual(note.by, [{ service: 'sarvam', text: null, skip: 'too long or unreadable' }, { service: 'openai', text: 'bees piece ready hai', skip: null }]);
  assert.equal(prefer(vault, note.vkey, 'openai'), true); assert.equal(prefer(vault, note.vkey, 'google'), false); assert.equal(prefer(vault, 'vnope', 'both'), false);
  assert.match(summary(vault), /heard by two services: 1\. Marked as heard right: sarvam 0, openai 1, both 0, neither 0/);

  // Nothing is read, heard or paid for twice.
  assert.deepEqual(await read({ vault, ask, hear: { sarvam: async () => { throw Error('again'); }, openai: async () => { throw Error('again'); } } }), { voice: 0, voiceFailed: 0, messages: 0, items: 0, left: 0 });
  assert.equal(asked.length, 2);
});

test('a run stops at its limit and says what is left; a refused key stops everything', async t => {
  const vault = kept(t, Array.from({ length: 70 }, (_, i) => m(KIRAN, `x${i}`, i, `message ${i}`)));
  let calls = 0;
  const ask = async q => { calls++; return { answer: { messages: [], items: [] }, tokens: { in: 1, out: 1 } }; };
  assert.deepEqual(await read({ vault, ask, limit: 30 }), { voice: 0, voiceFailed: 0, messages: 30, items: 0, left: 40 });
  assert.equal(calls, 1);
  const next = []; await read({ vault, ask: async q => { next.push(q.content[0].text); return ask(q); } });
  assert.match(next[0], /EARLIER[\s\S]*\[x29\][\s\S]*NEW:\n\[x30\]/); assert.equal(calls, 3);
  const v2 = kept(t, [m(KIRAN, 'v1', 1, null, { media: 'voice_note' })]); v2.write(`media:${KIRAN}:v1`, 'b2dn');
  await assert.rejects(read({ vault: v2, ask, hear: { sarvam: async () => { throw Object.assign(Error('no'), { status: 401 }); } } }));
});

test('marks, the counts summary and the file for the other founder', async t => {
  const vault = kept(t, story());
  vault.write(`media:${KIRAN}:k3`, Buffer.from('jpeg').toString('base64'));
  await read({ vault, ask: async () => ({ answer, tokens: { in: 5, out: 5 } }) });
  const key = gather(vault).chats[0].items[0].key;
  assert.equal(mark(vault, 'unknown', true), false); assert.equal(mark(vault, key, false, 'rate is 310'), true);
  const out = summary(vault);
  assert.match(out, /Marked right: 0\. Marked wrong: 1\./); assert.match(out, /purchase: 1/);
  for (const word of ['cambric', 'Kiran', KIRAN, '310']) assert.ok(!out.includes(word));
  assert.equal(chatOf(vault, 'chat-1'), KIRAN); assert.equal(chatOf(vault, 'chat-9'), null);

  const files = {}, data = gather(vault, { files }), pass = passphrase(), sealed = seal({ v: 1, data, files }, pass);
  assert.match(pass, /^([A-Z2-9]{4}-){4}[A-Z2-9]{4}$/); assert.deepEqual(Object.keys(files), ['chat-1:k3']);
  for (const word of ['cambric', 'Kiran', KIRAN]) assert.ok(!sealed.toString('latin1').includes(word));
  const back = open(sealed, pass.toLowerCase().replaceAll('-', ' '));
  assert.equal(back.data.chats[0].items[0].mark.note, 'rate is 310'); assert.ok(!JSON.stringify(back).includes(KIRAN));
  assert.throws(() => open(sealed, passphrase()), /does not open/); assert.throws(() => open(Buffer.from('hello'), pass), /not a link test file/);
});

test('the page answers only to its link, and a file can only be looked at', async t => {
  const prefs = [], marks = [], source = { prefer: (k, best) => { prefs.push([k, best]); return k === 'v1'; }, data: () => ({ chats: [] }), file: (ref, id) => (ref === 'chat-1' && id === 'k3' ? 'anBlZw==' : null), mark: (k, ok, note) => { marks.push([k, ok, note]); return k === 'good'; } };
  const mine = await viewer({ source, at: 0 }), theirs = await viewer({ source: { ...source, mark: null }, at: 0 });
  t.after(() => { mine.close(); theirs.close(); });
  const call = (page, path, body, headers = {}) => { const origin = `http://127.0.0.1:${page.port}`; return fetch(origin + path, { method: 'POST', headers: { 'content-type': 'application/json', origin, 'x-link': page.link().split('#')[1], ...headers }, body: JSON.stringify(body) }); };
  const html = await fetch(`http://127.0.0.1:${mine.port}/`); assert.match(html.headers.get('content-security-policy'), /default-src 'none'.*img-src data:/);
  assert.equal((await call(mine, '/data', {}, { 'x-link': 'wrong' })).status, 401); assert.equal((await call(mine, '/data', {}, { origin: 'http://evil.example' })).status, 403);
  assert.deepEqual(await (await call(mine, '/data', {})).json(), { data: { chats: [] }, canMark: true });
  assert.deepEqual(await (await call(mine, '/file', { chat: 'chat-1', id: 'k3' })).json(), { data: 'anBlZw==' }); assert.equal((await call(mine, '/file', { chat: 'chat-2', id: 'k3' })).status, 404);
  assert.equal((await call(mine, '/mark', { key: 'good', ok: true, note: 'n' })).status, 200); assert.equal((await call(mine, '/mark', { key: 'bad', ok: true })).status, 404); assert.equal((await call(mine, '/mark', { key: 'good', ok: 'yes' })).status, 400);
  assert.equal((await (await call(theirs, '/data', {})).json()).canMark, false); assert.equal((await call(theirs, '/mark', { key: 'good', ok: true })).status, 403);
  assert.equal(marks.length, 2);
  assert.equal((await call(mine, '/prefer', { key: 'v1', best: 'both' })).status, 200); assert.equal((await call(mine, '/prefer', { key: 'v2', best: 'both' })).status, 400); assert.equal((await call(theirs, '/prefer', { key: 'v1', best: 'both' })).status, 403);
  assert.deepEqual(prefs, [['v1', 'both'], ['v2', 'both']]);
});

test('the two services get the key in a header, the content in the body, and errors say nothing', async () => {
  const sent = [];
  const ai = claude({ key: 'k-ai', model: 'm', fetch: async (url, o) => { sent.push([url, o]); return { ok: true, json: async () => ({ content: [{ type: 'tool_use', input: { messages: [], items: [] } }], usage: { input_tokens: 7, output_tokens: 3 } }) }; } });
  assert.deepEqual(await ai({ system: 's', content: [{ type: 'text', text: 'hello' }], tool: { name: 'record_reading' } }), { answer: { messages: [], items: [] }, tokens: { in: 7, out: 3 } });
  assert.equal(sent[0][0], 'https://api.anthropic.com/v1/messages'); assert.equal(sent[0][1].headers['x-api-key'], 'k-ai');
  const body = JSON.parse(sent[0][1].body); assert.deepEqual(body.tool_choice, { type: 'tool', name: 'record_reading' }); assert.equal(body.model, 'm');
  await assert.rejects(claude({ key: 'k', fetch: async () => ({ ok: false, status: 429, json: async () => ({ error: 'secret words' }) }) })({ tool: {} }), e => e.status === 429 && !e.message.includes('secret'));
  const voice = sarvam({ key: 'k-v', fetch: async (url, o) => { sent.push([url, o]); return { ok: true, json: async () => ({ transcript: 'bees piece', language_code: 'hi-IN' }) }; } });
  assert.deepEqual(await voice(Buffer.from('ogg')), { text: 'bees piece', lang: 'hi-IN' });
  const second = openai({ key: 'k-o', model: 'vm', fetch: async (url, o) => { sent.push([url, o]); return { ok: true, json: async () => ({ text: 'bees piece' }) }; } });
  assert.deepEqual(await second(Buffer.from('ogg')), { text: 'bees piece', lang: null });
  assert.equal(sent[2][0], 'https://api.openai.com/v1/audio/transcriptions'); assert.equal(sent[2][1].headers.authorization, 'Bearer k-o'); assert.equal(sent[2][1].body.get('model'), 'vm');
  assert.equal(sent[1][0], 'https://api.sarvam.ai/speech-to-text'); assert.equal(sent[1][1].headers['api-subscription-key'], 'k-v'); assert.equal(sent[1][1].body.get('mode'), 'codemix');
});
