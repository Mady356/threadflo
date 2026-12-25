// Reads a chat that a person exported from WhatsApp themselves: the .zip or .txt from "Export chat". Nothing is linked,
// so the number carries no risk. It becomes the same messages the link test keeps, for the same reader and page.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';

const MAX_FILE = 25_000_000, MAX_ENTRIES = 5_000, MAX_TOTAL = 800_000_000;

/** File names and their contents in a zip, one opened at a time. Only plain and deflated entries, which is all WhatsApp writes. */
export function unzip(zip) {
  let end = zip.length - 22;
  while (end >= 0 && end > zip.length - 65_600 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0 || zip.readUInt32LE(end) !== 0x06054b50) throw Error('That zip file could not be opened. Export the chat again.');
  const count = zip.readUInt16LE(end + 10), out = new Map();
  let at = zip.readUInt32LE(end + 16);
  if (count > MAX_ENTRIES) throw Error('That export holds too many files. Export it without media.');
  for (let i = 0; i < count; i++) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== 0x02014b50) throw Error('That zip file is damaged. Export the chat again.');
    const method = zip.readUInt16LE(at + 10), packed = zip.readUInt32LE(at + 20), size = zip.readUInt32LE(at + 24), n = zip.readUInt16LE(at + 28), x = zip.readUInt16LE(at + 30), c = zip.readUInt16LE(at + 32), local = zip.readUInt32LE(at + 42);
    const name = basename(zip.toString('utf8', at + 46, at + 46 + n)); // the name only: a path in a zip is never followed
    if (name && size && (method === 0 || method === 8)) out.set(name, { size, bytes: () => {
      if (size > MAX_FILE) return null;
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28), data = zip.subarray(start, start + packed);
      try { return method === 0 ? Buffer.from(data) : inflateRawSync(data, { maxOutputLength: MAX_FILE }); } catch { return null; }
    } });
    at += 46 + n + x + c;
  }
  return out;
}

/** The export as text plus a way to get each attached file: a .zip, a .txt with its files beside it, or an unzipped folder. */
export function openExport(path) {
  const info = statSync(path), folder = info.isDirectory() ? path : null;
  if (info.size > MAX_TOTAL) throw Error('That export is over 800 MB. Export it without media.');
  if (!folder && extname(path).toLowerCase() === '.zip') {
    const files = unzip(readFileSync(path)), txt = [...files.keys()].filter(n => n.toLowerCase().endsWith('.txt')).sort((a, b) => files.get(b).size - files.get(a).size)[0];
    if (!txt) throw Error('There is no chat in that zip file.');
    return { title: titleOf(path, txt), text: files.get(txt).bytes()?.toString('utf8') ?? '', file: name => files.get(name)?.bytes() ?? null };
  }
  const dir = folder ?? join(path, '..'), txt = folder ? readdirSync(folder).find(n => n.toLowerCase().endsWith('.txt')) : basename(path);
  if (!txt || !txt.toLowerCase().endsWith('.txt')) throw Error('Choose the .zip or .txt file that WhatsApp made with "Export chat".');
  return { title: titleOf(path, txt), text: readFileSync(join(dir, txt), 'utf8'), file: name => { try { const p = join(dir, basename(name)); return statSync(p).size > MAX_FILE ? null : readFileSync(p); } catch { return null; } } };
}
const titleOf = (...names) => { for (const n of names) { const m = /WhatsApp Chat (?:with|-) (.+?)(?:\.(?:zip|txt))?$/i.exec(basename(n)); if (m) return m[1].trim(); } return 'Exported chat'; };

const DATE = String.raw`(\d{1,4})[/.\-](\d{1,2})[/.\-](\d{2,4})`, TIME = String.raw`(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?(?:\s*([AaPp])\.?\s?[Mm]\.?)?`;
const ANDROID = new RegExp(`^${DATE},?\\s+${TIME}\\s+-\\s+(.*)$`, 's'), IPHONE = new RegExp(`^\\[${DATE},?\\s+${TIME}\\]\\s+(.*)$`, 's');
const MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const FILE = /^(?:<attached: ([^>]+)>|(.{1,160}\.[A-Za-z0-9]{2,5}) \(file attached\))/;
const LEFT_OUT = /^(?:<media omitted>|<मीडिया के बिना>|(image|video|audio|sticker|gif|document|contact card|photo|voice message) omitted)$/i;
const GONE = /^(?:this message was deleted|you deleted this message|यह संदेश हटा दिया गया|आपने यह संदेश हटा दिया)\.?$/i;
const NOTICE = /end-to-end encrypted|created (?:this )?group|changed (?:the|this) group|security code|disappearing messages|joined using|संदेश और कॉल/i;
const kindOf = name => { const e = extname(name).toLowerCase(); return /^STK-|STICKER/i.test(name) ? 'other' : ['.jpg', '.jpeg', '.png', '.webp'].includes(e) ? 'image' : ['.opus', '.ogg', '.m4a', '.mp3', '.aac', '.amr'].includes(e) ? 'voice_note' : ['.mp4', '.mov', '.3gp'].includes(e) ? 'video' : 'document'; };

/** Messages in order: { at, sender, text, media, file }. Dates are day first, as in India, unless the file itself says otherwise. */
export function parse(text) {
  const lines = String(text).replace(/^\uFEFF/, '').replace(/[\u00a0\u202f\u2007]/g, ' ').split(/\r?\n/), bare = l => l.replace(/^[\u200e\u200f]+/, '');
  const pattern = lines.some(l => IPHONE.test(bare(l))) ? IPHONE : ANDROID, raw = [];
  for (const line of lines) { const m = pattern.exec(bare(line)); if (m) raw.push({ m, body: [m[8]] }); else if (raw.length) raw.at(-1).body.push(line); }
  if (!raw.length) throw Error('That file is not a WhatsApp export. In WhatsApp, open the chat, then Export chat.');
  const monthFirst = raw.every(({ m }) => m[1].length < 4 && Number(m[1]) <= 12) && raw.some(({ m }) => Number(m[2]) > 12), out = [];
  for (const { m, body } of raw) {
    const n = m.slice(1, 4).map(Number), [year, month, day] = m[1].length === 4 ? n : monthFirst ? [n[2], n[0], n[1]] : [n[2], n[1], n[0]];
    const hour = m[7] ? (Number(m[4]) % 12) + (m[7].toLowerCase() === 'p' ? 12 : 0) : Number(m[4]);
    const at = Date.UTC(year < 100 ? year + 2000 : year, month - 1, day, hour, Number(m[5]), Number(m[6] ?? 0)), colon = body[0].indexOf(': ');
    if (!Number.isFinite(at) || month > 12 || day > 31 || colon < 1) continue; // a notice from WhatsApp, not a person
    const sender = body[0].slice(0, colon).replace(MARKS, '').replace(/^~\s*/, '').trim().slice(0, 80);
    let words = [body[0].slice(colon + 2), ...body.slice(1)].join('\n').replace(MARKS, '').replace(/\s*<this message was edited>$/i, '').trim();
    if (!sender || GONE.test(words) || NOTICE.test(words) && words.length < 200) continue;
    const attached = FILE.exec(words), missing = LEFT_OUT.exec(words);
    const file = attached ? basename(attached[1] ?? attached[2]).trim() : null;
    if (attached) words = words.slice(attached[0].length).trim();
    if (missing) words = '';
    const media = file ? kindOf(file) : missing ? ({ image: 'image', photo: 'image', audio: 'voice_note', 'voice message': 'voice_note' })[missing[1]?.toLowerCase()] ?? 'other' : null;
    if (words || media) out.push({ at, sender, text: words || null, media, file });
  }
  if (!out.length) throw Error('There are no messages in that export.');
  return out;
}

export const senders = messages => { const n = new Map(); for (const m of messages) n.set(m.sender, (n.get(m.sender) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })); };

/** Puts the newest messages into the encrypted folder, in the shape the reader expects. */
export function keepExport({ vault, archive, chat, messages, me, limit = 500 }) {
  const group = senders(messages).length > 2, code = v => createHash('sha256').update(v).digest('hex').slice(0, 20), id = `export-${code(chat.title)}${group ? '@g.us' : ''}`;
  const kept = messages.slice(-limit), counts = { messages: kept.length, photos: 0, voice: 0, missing: 0 };
  const events = kept.map((m, i) => {
    const mid = `e${i + 1}`;
    if (m.media === 'image' || m.media === 'voice_note') {
      const bytes = m.file ? chat.file(m.file) : null;
      if (bytes?.length) { vault.write(`media:${id}:${mid}`, bytes.toString('base64')); counts[m.media === 'image' ? 'photos' : 'voice']++; } else counts.missing++;
    }
    const mine = m.sender === me;
    return { t: 'message', chat: id, id: mid, me: mine, at: m.at, text: m.text?.slice(0, 4096) ?? null, media: m.media, reply: null, name: mine ? null : m.sender, ...(group && !mine ? { from: code(m.sender) } : {}) };
  });
  archive.add(events, false);
  vault.write('directory', JSON.stringify([[id, { saved: chat.title, at: kept.at(-1).at }]]));
  return { ...counts, group, left: messages.length - kept.length };
}
