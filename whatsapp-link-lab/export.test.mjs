// Made-up chats only.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { Outbox, Vault } from '../hq-whatsapp-mac/vault.mjs';
import { keepExport, openExport, parse, senders, unzip } from './export.mjs';
import { gather, read } from './read.mjs';

const folder = t => { const d = mkdtempSync(join(tmpdir(), 'exp-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
function zip(files) {
  const parts = [], dir = []; let at = 0;
  for (const [name, data, plain] of files) {
    const n = Buffer.from(name), body = plain ? data : deflateRawSync(data), h = Buffer.alloc(30), c = Buffer.alloc(46), method = plain ? 0 : 8;
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(method, 8); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(method, 10); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, body); dir.push(c, n); at += 30 + n.length + body.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, e]);
}
const ANDROID = `24/12/26, 9:05 am - Messages and calls are end-to-end encrypted. Tap to learn more.
24/12/26, 9:06 am - Advik: 60 m cambric bhej do
300 ka rate
24/12/26, 9:07 am - Kiran Fabrics: Ok ji, kal dispatch: pakka
24/12/26, 9:10 am - Kiran Fabrics: \u200eIMG-20261224-WA0001.jpg (file attached)
the bill
24/12/26, 9:11 pm - Kiran Fabrics: \u200ePTT-20261224-WA0002.opus (file attached)
24/12/26, 9:12 pm - Kiran Fabrics: <Media omitted>
24/12/26, 9:13 pm - Advik: This message was deleted
`;

test('an Android export: who, when, several lines, files, and WhatsApp\'s own notices left out', () => {
  const m = parse(ANDROID);
  assert.deepEqual(m.map(x => [x.sender, x.text, x.media, x.file]), [['Advik', '60 m cambric bhej do\n300 ka rate', null, null], ['Kiran Fabrics', 'Ok ji, kal dispatch: pakka', null, null], ['Kiran Fabrics', 'the bill', 'image', 'IMG-20261224-WA0001.jpg'], ['Kiran Fabrics', null, 'voice_note', 'PTT-20261224-WA0002.opus'], ['Kiran Fabrics', null, 'other', null]]);
  assert.equal(new Date(m[0].at).toISOString(), '2026-12-24T09:06:00.000Z'); assert.equal(new Date(m[3].at).toISOString(), '2026-12-24T21:11:00.000Z');
  assert.deepEqual(senders(m), [{ name: 'Kiran Fabrics', count: 4 }, { name: 'Advik', count: 1 }]);
});

test('an iPhone export, month first only when the file proves it, and files that are not chats are refused', () => {
  const m = parse('[24/12/26, 9:05:01 PM] Buyers: \u200eMessages and calls are end-to-end encrypted.\r\n[24/12/26, 9:06:02 PM] ~ Meera: Maroon lehenga?\r\n\u200e[24/12/26, 9:07:00 PM] Advik: \u200e<attached: 00000012-PHOTO-2026-12-24-21-07-00.jpg>');
  assert.deepEqual(m.map(x => [x.sender, x.text, x.media]), [['Meera', 'Maroon lehenga?', null], ['Advik', null, 'image']]);
  assert.equal(new Date(parse('3/4/26, 09:00 - A: hi')[0].at).toISOString().slice(0, 10), '2026-04-03');
  assert.equal(new Date(parse('3/4/26, 09:00 - A: hi\n3/14/26, 09:00 - A: hi')[0].at).toISOString().slice(0, 10), '2026-03-04');
  assert.throws(() => parse('hello there'), /not a WhatsApp export/); assert.throws(() => unzip(Buffer.from('nope')), /could not be opened/);
});

test('from the zip to records, with the photo and voice note, and only the newest messages', async t => {
  const dir = folder(t), path = join(dir, 'WhatsApp Chat with Kiran Fabrics.zip');
  writeFileSync(path, zip([['WhatsApp Chat with Kiran Fabrics.txt', Buffer.from(ANDROID)], ['../../IMG-20261224-WA0001.jpg', Buffer.from('iVBOR-not-really'), true], ['PTT-20261224-WA0002.opus', Buffer.from('ogg-bytes')]]));
  const chat = openExport(path), messages = parse(chat.text), vault = new Vault(join(dir, 'v'), Buffer.alloc(32, 5));
  assert.equal(chat.title, 'Kiran Fabrics');
  assert.deepEqual(keepExport({ vault, archive: new Outbox(vault), chat, messages, me: 'Advik', limit: 4 }), { messages: 4, photos: 1, voice: 1, missing: 0, group: false, left: 1 });
  const heard = [], asked = [];
  const done = await read({ vault, hear: { sarvam: async b => { heard.push(b.toString()); return { text: 'bees piece' }; } }, ask: async q => { asked.push(q.content); return { answer: { messages: [{ id: 'e1', type: 'promise' }], items: [{ kind: 'promise_to_us', title: 'Dispatch tomorrow', from: ['e1'] }] }, tokens: { in: 1, out: 1 } }; } });
  assert.equal(done.items, 1); assert.deepEqual(heard, ['ogg-bytes']); assert.match(asked[0][0].text, /THEM: Ok ji/); assert.ok(asked[0].some(c => c.type === 'image'));
  const g = gather(vault); assert.equal(g.chats[0].name, 'Kiran Fabrics'); assert.deepEqual([g.counts.photos, g.counts.heard, g.chats[0].items[0].section], [1, 1, 'Promised']);
});
