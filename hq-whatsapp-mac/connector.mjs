// The running connector: WhatsApp in, HQ out. Reads only. Everything it needs is passed in, so it is tested without either.
import { Outbox } from './vault.mjs';
import { translator } from './wire.mjs';

// WhatsApp's answers that must not be retried. Trying again after a refusal only makes things worse for the number.
const STOP = { 401: 'logged_out', 402: 'restricted', 403: 'restricted', 405: 'outdated', 406: 'logged_out', 409: 'outdated', 411: 'logged_out', 419: 'logged_out', 440: 'replaced' };
export const explain = {
  logged_out: 'This Mac was unlinked from WhatsApp. Run setup again to link it.',
  restricted: 'WhatsApp refused the connection. Check your phone for a warning before trying again.',
  outdated: 'WhatsApp no longer accepts this version. The connector needs an update.',
  replaced: 'Another copy of the connector took over. Close it, then start this one again.',
  wrong_number: 'A different phone was linked. It has been unlinked. Link the number shown in HQ.',
  storage: 'This Mac could not save the connector\'s files. Free some disk space, then run setup again.',
  key: 'HQ no longer accepts this connection key. Create a new one in HQ and run setup again.',
  revoked: 'This account was revoked in HQ. Run "npm run unlink" to remove it from this Mac.',
};

export function connector({ vault, auth, hq, connect, normalize, log = () => {}, onQr = null, onOpen = () => {}, onStop = () => {},
  every = 60_000, timer = setTimeout, clear = clearTimeout, clock = Date.now }) {
  const outbox = new Outbox(vault);
  let policy = JSON.parse(vault.read('policy') ?? 'null');
  let tracked = new Set(policy?.tracked ?? []);
  let socket = null, generation = 0, state = 'connecting', stopped = null, failures = 0, hqFailures = 0;
  let work = Promise.resolve(), flushing = null, reconnect = null, tick = null;

  const wire = translator({ tracked: () => tracked, self: () => policy?.phone ?? null, lookup: jid => socket?.lookup(jid) ?? null, normalize, clock });

  async function stop(reason, { tell = true } = {}) {
    if (stopped) return;
    stopped = reason; generation++;
    clear(reconnect); clear(tick);
    if (tell) { state = reason; await hq.sync(reason).catch(() => {}); }
    try { socket?.close(); } catch { /* already closed */ }
    if (reason === 'logged_out') vault.wipe({ outbox: false }); // the old login can never work again
    log(`stopped: ${reason}`);
    onStop(reason, explain[reason] ?? reason);
  }

  // HQ's own refusals. 0, 429 and 5xx mean "later".
  async function refused(e) {
    if (e?.status === 401) { await stop('key', { tell: false }); return true; }
    if (e?.status === 410) { await stop('revoked', { tell: false }); return true; }
    return false;
  }

  async function sync() {
    try {
      const next = await hq.sync(state);
      policy = next; tracked = new Set(next.tracked);
      vault.write('policy', JSON.stringify(next));
      return true;
    } catch (e) { if (!await refused(e)) log(`HQ: ${e.status || 'offline'}`); return false; }
  }

  // One delivery at a time. Cleared with finally() on the outside: inside, an empty outbox would finish first and leave it stuck.
  const flush = () => (flushing ??= deliver().finally(() => { flushing = null; }));
  async function deliver() {
    for (let batch; !stopped && (batch = outbox.first());) {
      // A contact untracked while this waited is dropped here. HQ checks again.
      const events = batch.events.filter(e => tracked.has(e.chat));
      if (events.length) {
        try { await hq.send({ events, history: batch.history }); hqFailures = 0; }
        catch (e) {
          if (await refused(e)) return;
          if (e?.status !== 400) { hqFailures++; return; } // kept, and tried again on the next tick
          log(`HQ refused ${events.length} event(s)`); // would never be accepted
        }
      }
      outbox.done(batch.file);
    }
  }

  async function handle(name, value) {
    // Nothing is read until the linked phone is known to be this account's.
    if (socket?.self() !== policy?.phone) return;
    const history = name === 'history' || (name === 'messages' && value.type === 'append');
    const events = name === 'updates' ? await wire.updates(value) : name === 'reactions' ? await wire.reactions(value) : await wire.messages(value.messages);
    if (events.length) { outbox.add(events, history); log(`${events.length} event(s) from tracked chats`); void flush(); }
  }

  async function connection(u) {
    if (u.qr) {
      if (!onQr) return stop('logged_out'); // running in the background: the link is gone and nobody is there to scan
      onQr(u.qr);
    }
    if (u.connection === 'open') {
      if (socket.self() !== policy.phone) {
        // Not the number this account is for: undo the link rather than read someone else's chats.
        await socket.unlink().catch(() => {});
        vault.wipe();
        return stop('wrong_number');
      }
      failures = 0; state = 'connected'; log('connected');
      await sync(); onOpen(); void flush();
    }
    if (u.connection === 'close') {
      const code = u.lastDisconnect?.error?.output?.statusCode;
      log(`disconnected: ${code ?? 'unknown'}`);
      if (STOP[code]) return stop(STOP[code]);
      state = 'connecting';
      // 515 is WhatsApp's normal "reconnect now" after linking. Anything else backs off, up to five minutes.
      const wait = code === 515 ? 0 : Math.min(300_000, 2_000 * 2 ** failures++);
      reconnect = timer(open, wait);
    }
  }

  function open() {
    if (stopped) return;
    const mine = ++generation;
    socket = connect({ auth: auth.state, on: (name, value) => {
      // Always saved, even while closing: losing one login update can break the link.
      if (name === 'creds') { Object.assign(auth.state.creds, value); auth.save(); return; }
      if (mine !== generation) return; // a late event from a closed connection
      // One at a time and in order: an edit is never handled before its message.
      work = work.then(() => (mine !== generation ? undefined : name === 'connection' ? connection(value) : handle(name, value)))
        .catch(async e => { log(`error: ${e?.code ?? e?.name ?? 'unknown'}`); if (e?.code === 'ENOSPC' || e?.code === 'EACCES') await stop('storage', { tell: false }); });
    } });
  }

  async function beat() {
    if (stopped) return;
    await sync(); await flush();
    if (!stopped) tick = timer(beat, Math.min(every * 2 ** Math.min(hqFailures, 4), 900_000));
  }

  return {
    async start() {
      // First use needs HQ's list of tracked numbers. After that the last one is kept, so HQ being down loses nothing.
      if (!await sync() && !policy) throw Error(stopped ? explain[stopped] : 'HQ could not be reached. Check the Mac is online and try again.');
      if (stopped) throw Error(explain[stopped]);
      tick = timer(beat, every);
      open();
    },
    stop: () => stop('closed', { tell: false }),
    idle: async () => { await work; await flushing; },
    policy: () => policy,
    status: () => ({ state, stopped, waiting: outbox.size }),
  };
}
