// The test itself: WhatsApp in, an encrypted folder on this computer out. Reads only, and sends nothing anywhere.
// Until the owner chooses chats, everything waits in memory. After that only chosen chats are kept: their messages,
// photos and voice notes. Everything else ends in wire.mjs and is never written or logged.
// Two encrypted folders: `login` holds WhatsApp's keys and is emptied when the link ends; `vault` holds what was kept.
// What it measures is counts and times, for the report. Everything it needs is passed in, so it is tested without WhatsApp.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Directory } from '../hq-whatsapp-mac/directory.mjs';
import { Outbox } from '../hq-whatsapp-mac/vault.mjs';
import { translator } from '../hq-whatsapp-mac/wire.mjs';

// WhatsApp's answers that must not be retried. Trying again after a refusal only makes things worse for the number.
const STOP = { 401: 'logged_out', 402: 'restricted', 403: 'restricted', 405: 'outdated', 406: 'logged_out', 409: 'outdated', 411: 'logged_out', 419: 'logged_out', 440: 'replaced' };
export const explain = {
  logged_out: 'This computer was unlinked from WhatsApp. What was read so far is kept: run "npm run report".',
  restricted: 'WhatsApp refused the connection. STOP THE TEST. Check the phone for a warning and tell the founders.',
  outdated: 'WhatsApp no longer accepts this version. The test program needs an update.',
  replaced: 'Another copy took over this link. Close it, then start again.',
  wrong_number: 'A different phone was linked. It has been unlinked and nothing was kept. Link the number you typed.',
  code_refused: 'WhatsApp would not give a linking code. Wait an hour before trying again: asking repeatedly looks suspicious.',
  storage: 'This computer could not save the test\'s files. Free some disk space, then start again.',
};

const KINDS = { image: 'photos', voice_note: 'voice' };
const LARGEST = 20_000_000; // bytes, for one photo or voice note
const HELD = 300_000;       // messages waiting in memory for the owner's choice
const tally = () => ({ seen: 0, saved: 0, gone: 0, failed: 0 });
const fresh = () => ({ linked: null, linkTimes: [], links: 0, drops: [], history: 0, photos: tally(), voice: tally(), chats: {}, memory: 0 });

export function lab({ vault, login, auth, connect, normalize, download, phone, log = () => {}, onCode = null, onOpen = () => {}, onStop = () => {},
  every = 60_000, timer = setTimeout, clear = clearTimeout, clock = Date.now, memory = () => process.memoryUsage().rss }) {
  const archive = new Outbox(vault);
  const stats = { ...fresh(), ...JSON.parse(vault.read('stats') ?? '{}') };
  let chosen = new Set(JSON.parse(vault.read('chosen') ?? '[]'));
  let socket = null, generation = 0, state = 'connecting', stopped = null, failures = 0, asked = false, codeAt = null;
  let work = Promise.resolve(), fetching = Promise.resolve(), reconnect = null, tick = null;
  let held = chosen.size ? null : [], heldCount = 0, lastHistory = null, picked = null;
  const everyone = { has: () => true };

  const lookup = async jid => (await socket?.lookup(jid)) ?? null;
  const people = new Directory(vault, { lookup });
  const wire = translator({ tracked: () => (held ? everyone : chosen), self: () => phone, selfLid: () => socket?.selfLid?.() ?? null, account: () => 'link-lab',
    nameOf: jid => people.name(jid), lookup, normalize, clock });
  const save = () => { try { stats.memory = Math.max(stats.memory, memory()); vault.write('stats', JSON.stringify(stats)); people.save(); } catch { /* the vault may be full or gone */ } };

  async function stop(reason) {
    if (stopped) return;
    stopped = reason; state = reason; generation++;
    clear(reconnect); clear(tick);
    try { socket?.close(); } catch { /* already closed */ }
    held = null;
    save();
    if (reason === 'logged_out') login.wipe(); // the old login can never work again; what was read stays for the report
    log(`stopped: ${reason}`);
    onStop(reason, explain[reason] ?? reason);
  }

  /** One photo or voice note from a chosen chat. Old ones are often gone from WhatsApp's servers: counted, not retried. */
  async function fetch(event, message) {
    const count = stats[KINDS[event.media]];
    count.seen++;
    try {
      const data = await download(message);
      if (!Buffer.isBuffer(data) || !data.length || data.length > LARGEST) throw Error('size');
      vault.write(`media:${event.chat}:${event.id}`, data.toString('base64'));
      count.saved++;
    } catch (e) {
      const status = e?.output?.statusCode ?? e?.status;
      if (e?.code === 'ENOSPC' || e?.code === 'EACCES') throw e;
      if (status === 404 || status === 410) count.gone++; else count.failed++;
    }
  }

  function keep({ events, message }) {
    archive.add(events, false);
    for (const e of events) {
      if (e.t !== 'message') continue;
      const c = stats.chats[e.chat] ??= { n: 0, first: e.at, last: e.at };
      c.n++; c.first = Math.min(c.first, e.at); c.last = Math.max(c.last, e.at);
      // Fetched one after another, apart from reading, so a hundred old photos never hold up a new message.
      if (KINDS[e.media] && message) fetching = fetching.then(() => (stopped ? undefined : fetch(e, message))).catch(() => { void stop('storage'); });
    }
  }

  async function handle(name, value) {
    // Nothing is read until the linked phone is known to be the one that was typed.
    if (socket?.self() !== phone) return;
    if (name === 'chats' || name === 'contacts' || name === 'groups') { await people[name](value); return; }
    if (name === 'history') { lastHistory = clock(); stats.history++; await people.contacts(value.contacts); await people.chats(value.chats); }
    if (value.messages) await people.messages(value.messages);
    const items = [];
    if (name === 'updates') { const events = await wire.updates(value); if (events.length) items.push({ events }); }
    else if (name === 'reactions') { const events = await wire.reactions(value); if (events.length) items.push({ events }); }
    else for (const message of value.messages ?? []) {
      const events = await wire.messages([message]);
      // The whole message is carried only when it holds a photo or voice note, which needs its key to be fetched.
      if (events.length) items.push({ events, message: events.some(e => KINDS[e.media]) ? message : null });
    }
    if (held) { for (const item of items) if (heldCount < HELD) { held.push(item); heldCount++; } return; }
    for (const item of items) keep(item);
    if (items.length) log(`${items.reduce((n, i) => n + i.events.length, 0)} event(s) from chosen chats`);
  }

  async function connection(u) {
    if (u.qr && !asked) {
      if (!onCode) return stop('logged_out'); // running later, by itself: the link is gone and nobody is there to type a code
      asked = true;
      let code;
      try { code = await socket.code(phone); } catch { return stop('code_refused'); }
      codeAt = clock();
      onCode(code);
    }
    if (u.connection === 'open') {
      if (socket.self() !== phone) {
        // Not the number that was typed: undo the link rather than read someone else's chats.
        await socket.unlink().catch(() => {});
        login.wipe(); vault.wipe();
        return stop('wrong_number');
      }
      failures = 0; state = 'connected'; stats.linked ??= clock(); stats.links++;
      if (codeAt !== null) { stats.linkTimes.push(Math.round((clock() - codeAt) / 1000)); codeAt = null; }
      login.write('linked', '1');
      log('connected'); save(); onOpen();
    }
    if (u.connection === 'close') {
      const code = u.lastDisconnect?.error?.output?.statusCode;
      log(`disconnected: ${code ?? 'unknown'}`);
      // 515 is WhatsApp's normal "reconnect now" after linking, not a drop.
      if (code !== 515 && stats.drops.length < 500) stats.drops.push({ at: clock(), code: code ?? null });
      if (STOP[code]) return stop(STOP[code]);
      state = 'connecting';
      reconnect = timer(open, code === 515 ? 0 : Math.min(300_000, 2_000 * 2 ** failures++));
    }
  }

  function open() {
    if (stopped) return;
    const mine = ++generation;
    asked = false;
    socket = connect({ auth: auth.state, on: (name, value) => {
      // Always saved, even while closing: losing one login update can break the link.
      if (name === 'creds') { Object.assign(auth.state.creds, value); auth.save(); return; }
      if (mine !== generation) return; // a late event from a closed connection
      // One at a time and in order: an edit is never handled before its message.
      work = work.then(() => (mine !== generation ? undefined : name === 'connection' ? connection(value) : handle(name, value)))
        .catch(async e => { log(`error: ${e?.code ?? e?.name ?? 'unknown'}`); if (e?.code === 'ENOSPC' || e?.code === 'EACCES') await stop('storage'); });
    } });
  }

  /** Keep what was held for the chats now chosen, and forget the rest. */
  function release() {
    const waiting = held ?? []; held = null; heldCount = 0;
    for (const item of waiting) { const events = item.events.filter(e => chosen.has(e.chat)); if (events.length) keep({ events, message: item.message }); }
    save();
  }

  function beat() { if (stopped) return; save(); tick = timer(beat, every); }

  return {
    start() { tick = timer(beat, every); open(); },
    stop: () => stop('closed'),
    idle: async () => { await work; await fetching; },
    /** The owner's own list, for the page on this computer. */
    people: () => { const all = people.list(phone), mark = r => ({ ...r, tracked: chosen.has(r.id) });
      return { people: all.people.map(mark), groups: all.groups.map(mark), choosing: Boolean(held), receiving: Boolean(held) && (lastHistory === null || clock() - lastHistory < 20_000) }; },
    /** Only people and groups from that list can be added. */
    async choose(ids) {
      const all = people.list(phone), want = new Set(ids), known = [...all.people, ...all.groups].filter(r => want.has(r.id) && !chosen.has(r.id)).map(r => r.id);
      chosen = new Set([...chosen, ...known]);
      vault.write('chosen', JSON.stringify([...chosen]));
      await work.catch(() => {});
      if (held) release();
      picked = clock();
      return { added: known.length, chosen: chosen.size };
    },
    release: () => { if (held) release(); },
    /** Chosen, and WhatsApp has sent nothing more of the past for a while. */
    settled: () => picked !== null && clock() - Math.max(picked, lastHistory ?? 0) > 90_000,
    status: () => ({ state, stopped, choosing: Boolean(held), chosen: chosen.size }),
  };
}

const stored = vault => { const a = new Outbox(vault); return a.files().flatMap(f => JSON.parse(vault.open(`outbox:${f}`, readFileSync(join(a.dir, f)))).events); };

/** Counts and times only: no names, numbers or words. Safe to paste into the project. */
export function report(vault, { now = Date.now() } = {}) {
  const s = { ...fresh(), ...JSON.parse(vault.read('stats') ?? '{}') }, chosen = JSON.parse(vault.read('chosen') ?? '[]');
  const days = ms => Math.round(ms / 8_640_000) / 10, line = (label, c) => `${label}: ${c.seen} seen, ${c.saved} saved, ${c.gone} no longer on WhatsApp's servers, ${c.failed} failed`;
  const out = ['WhatsApp link test: counts only', ''];
  out.push(s.linkTimes.length ? `Linked by code: ${s.linkTimes.length} time(s), in ${s.linkTimes.join(', ')} seconds from showing the code` : 'Linked by code: not yet');
  if (s.linked) out.push(`Linked for: ${days(now - s.linked)} days. Connections made: ${s.links}. Drops: ${s.drops.length}${s.drops.length ? ` (codes: ${[...new Set(s.drops.map(d => d.code ?? 'unknown'))].join(', ')})` : ''}`);
  out.push(`Chats chosen: ${chosen.length}`, `Batches of past messages from WhatsApp: ${s.history}`, line('Photos', s.photos), line('Voice notes', s.voice));
  const chats = chosen.map(id => s.chats[id]).filter(Boolean).sort((a, b) => b.n - a.n);
  chats.forEach((c, i) => out.push(`Chat ${i + 1}: ${c.n} messages, oldest ${days((s.linked ?? now) - c.first)} days before linking`));
  if (chosen.length > chats.length) out.push(`Chosen chats with no messages yet: ${chosen.length - chats.length}`);
  out.push(`Most memory used: ${Math.round(s.memory / 1_048_576)} MB`);
  return out.join('\n');
}

/** Is this marker anywhere in what the test kept? Send it in a chat that was NOT chosen, then run this: every answer should be "no". */
export function check(vault, marker, logText = '') {
  const has = text => String(text ?? '').toLowerCase().includes(marker.toLowerCase());
  return { messages: stored(vault).some(e => has(e.text) || has(e.name)), list: has(vault.read('directory')), counts: has(vault.read('stats')) || has(vault.read('chosen')), log: has(logText) };
}
