// One person's link: WhatsApp in, the chats they chose out. It reads and never sends. Until they choose, recent messages
// wait in memory, for half an hour at most. After that a message from any other chat ends here and is never written down.
// `login` holds WhatsApp's keys. `vault` holds names, numbers, and messages on their way to the app. Both are encrypted.
// Everything it needs is passed in, so it is tested without WhatsApp.
import { Directory } from '../hq-whatsapp-mac/directory.mjs';
import { Outbox } from '../hq-whatsapp-mac/vault.mjs';
import { groupId, translator } from '../hq-whatsapp-mac/wire.mjs';

// WhatsApp's answers that must not be retried. Trying again after a refusal only makes things worse for the number.
const STOP = { 401: 'logged_out', 402: 'restricted', 403: 'restricted', 405: 'outdated', 406: 'logged_out', 409: 'outdated', 411: 'logged_out', 419: 'logged_out', 440: 'replaced' };
const KIND = { image: 'photo', voice_note: 'voice', audio: 'voice', video: 'file', document: 'file', other: 'other' };
export const WEEK = 7 * 86_400_000, HOLD = 30 * 60_000, CODE = 3 * 60_000, LARGEST = 3_000_000;
const HELD = 20_000; // messages waiting in memory for the choice

export function person({ phone, first, vault, login, auth, connect, normalize, download, report, log = () => {}, timer = setTimeout, clear = clearTimeout, clock = Date.now }) {
  const outbox = new Outbox(vault);
  let chosen = new Set(), chose = false, held = [], until = clock() + HOLD, socket = null, generation = 0, open = false, ended = null, failures = 0, asked = false, leaving = null;
  let work = Promise.resolve(), again = null, expiry = null, sent = '';
  const everyone = { has: () => true }, holding = () => !chose && held !== null && clock() < until;

  const lookup = async jid => (await socket?.lookup(jid)) ?? null;
  const people = new Directory(vault, { lookup });
  // `account` only makes the codes wire.mjs gives to members of a group, which are not used here.
  const wire = translator({ tracked: () => (holding() ? everyone : chosen), self: () => phone, selfLid: () => socket?.selfLid?.() ?? null, account: () => 'link', nameOf: jid => people.name(jid), lookup, normalize, clock });

  function shut() { generation++; open = false; clear(again); clear(expiry); try { socket?.close(); } catch { /* already closed */ } held = null; }
  /** The link is over. `failed` before it ever worked, `dropped` after. */
  async function end(trouble) {
    if (ended) return;
    if (leaving) return leaving(false);
    ended = trouble; shut();
    if (trouble === 'logged_out' || trouble === 'wrong_number' || first) login.wipe(); // this login can never work again
    log(`ended: ${trouble}`);
    await report({ state: first ? 'failed' : 'dropped', trouble });
  }

  async function tidy(e, raw) {
    if (e.t === 'delete') return { chat: e.chat, id: e.id, gone: true };
    if (e.t === 'edit') return { chat: e.chat, id: e.id, edit: true, body: e.text };
    if (e.t !== 'message' || e.at < clock() - WEEK) return null;
    const group = groupId(e.chat), kind = e.media ? KIND[e.media] ?? 'other' : 'text', out = { chat: e.chat, id: e.id, me: e.me, kind, body: e.text, at: new Date(e.at).toISOString(), reply_to: e.reply?.id ?? null };
    if (group && !e.me) { out.who = e.name; out.who_phone = await people.phone(raw.key.participant ?? raw.participant, raw.key.participantAlt); }
    // The same photo posted in several groups is one design: WhatsApp's own fingerprint of the file says so.
    const sum = group && e.me && kind === 'photo' ? normalize(raw.message)?.imageMessage?.fileSha256 : null;
    if (sum?.length === 32) out.file = Buffer.from(sum).toString('hex');
    return out;
  }
  async function keep(item) {
    if (!chosen.has(item.out.chat)) return;
    outbox.add([item.out], false);
    if (!item.out.file) return;
    // The message goes first, so the app knows the design when its photo arrives. One that cannot be fetched is left out.
    const data = await download(item.raw).catch(() => null);
    if (Buffer.isBuffer(data) && data.length <= LARGEST && data[0] === 0xff && data[1] === 0xd8) outbox.add([{ photo: true, file: item.out.file, data: data.toString('base64') }], false);
  }

  async function handle(name, value) {
    if (socket?.self() !== phone) return; // nothing is read until the linked phone is known to be the one that was typed
    if (name === 'chats' || name === 'contacts' || name === 'groups') { await people[name](value); return; }
    if (name === 'history') { await people.contacts(value.contacts); await people.chats(value.chats); }
    if (value.messages) await people.messages(value.messages);
    if (!chose && !holding()) { held = null; return; }
    const rows = name === 'updates' ? value : value.messages ?? [];
    for (const raw of rows) for (const e of await (name === 'updates' ? wire.updates([raw]) : wire.messages([raw]))) {
      const out = await tidy(e, raw); if (!out) continue;
      // The whole message is carried only for a photo the shop posted, which needs its key to be fetched.
      const item = { out, raw: out.file ? raw : null };
      if (chose) await keep(item); else if (held && held.length < HELD) held.push(item);
    }
  }

  async function connection(u) {
    if (u.qr && !asked) {
      if (!first) return end('logged_out'); // the link is gone, and nobody is there to type a code
      asked = true;
      let code; try { code = await socket.code(phone); } catch { return end('code_refused'); }
      expiry = timer(() => { if (!open) void end('code_expired'); }, CODE);
      await report({ state: 'code', code });
    }
    if (u.connection === 'open') {
      clear(expiry);
      if (leaving) return leaving(true);
      if (socket.self() !== phone) { await socket.unlink().catch(() => {}); return end('wrong_number'); }
      failures = 0; open = true;
      login.write('linked', '1'); first = false; log('connected');
      await report({ state: 'linked' });
    }
    if (u.connection === 'close') {
      open = false;
      const code = u.lastDisconnect?.error?.output?.statusCode;
      log(`disconnected: ${code ?? 'unknown'}`);
      if (STOP[code]) return end(STOP[code]);
      if (first && asked && code !== 515 && !auth.state.creds.registered) return end('code_expired');
      // 515 is WhatsApp's normal "reconnect now" after linking, not a drop.
      again = timer(start, code === 515 ? 0 : Math.min(300_000, 2_000 * 2 ** failures++));
    }
  }

  function start() {
    if (ended) return;
    const mine = ++generation;
    socket = connect({ auth: auth.state, on: (name, value) => {
      // Always saved, even while closing: losing one login update can break the link.
      if (name === 'creds') { Object.assign(auth.state.creds, value); auth.save(); return; }
      if (mine !== generation) return; // a late event from a closed connection
      // One at a time and in order: an edit is never handled before its message.
      work = work.then(() => (mine !== generation ? undefined : name === 'connection' ? connection(value) : handle(name, value))).catch(e => log(`error: ${e?.code ?? e?.name ?? 'unknown'}`));
    } });
  }

  return {
    start,
    get ended() { return ended; },
    idle: async () => { let w; do { w = work; await w; } while (w !== work); },
    /** The chats chosen in the app, asked for again and again. What waited for the first choice is kept or forgotten now. */
    choose(keys) {
      chosen = new Set(keys);
      if (chose || !chosen.size) { if (!chose && held && clock() >= until) held = null; return; }
      chose = true; const waiting = held ?? []; held = null;
      work = work.then(async () => { for (const item of waiting) await keep(item); }).catch(e => log(`error: ${e?.code ?? e?.name ?? 'unknown'}`));
    },
    /** Hands the app the list of chats, when it changed, and what is waiting. True when messages were taken. */
    async deliver(post) {
      if (first) return false;
      await work;
      const all = people.list(phone), list = [...all.groups.map(g => ({ key: g.id, name: g.name, people: g.size })), ...all.people.map(p => ({ key: p.id, name: p.name, people: null }))].slice(0, 2000), now = JSON.stringify(list);
      if (list.length && now !== sent) { const r = await post({ do: 'take', chats: list, messages: [] }); if (!r.working) return false; sent = now; people.save(); }
      let any = false;
      for (let box; (box = outbox.first());) {
        const messages = box.events.filter(e => !e.photo);
        if (messages.length) { const r = await post({ do: 'take', chats: [], messages }); if (!r.working) return any; any ||= r.kept > 0; }
        for (const p of box.events) if (p.photo) await post({ do: 'photo', file: p.file, data: p.data });
        outbox.done(box.file);
      }
      return any;
    },
    /** Closed, and still linked. */
    pause() { shut(); },
    /** Its owner stopped: off the phone's Linked devices, and everything here goes. */
    leave: () => new Promise(resolve => {
      const over = () => { if (ended === 'left') return; ended = 'left'; shut(); login.wipe(); vault.wipe(); log('unlinked'); resolve(); };
      leaving = async linked => { if (linked) await socket.unlink().catch(() => {}); over(); };
      held = null; chosen = new Set(); chose = true;
      if (open) void leaving(true); else if (!login.read('linked')) over(); else { if (!socket) start(); timer(over, 60_000); }
    }),
  };
}
