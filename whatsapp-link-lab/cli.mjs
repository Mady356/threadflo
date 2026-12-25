#!/usr/bin/env node
// link: link a phone by code and choose chats, then keep reading. run: keep reading later. report: counts for the project.
// check: look for a marker that should not be there. unlink: remove the link and everything kept.
import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { onlyCopy } from '../hq-whatsapp-mac/mac.mjs';
import { authState, Vault } from '../hq-whatsapp-mac/vault.mjs';
import { chooser } from './choose.mjs';
import { check, lab, report } from './lab.mjs';
import { desktop, platform } from './platform.mjs';

const os = platform();
if (!os) { console.log('This test runs on a Mac or a Windows computer.'); process.exit(1); }
const { home, key } = os;
const paths = { data: join(home, 'kept'), login: join(home, 'login'), log: join(home, 'test.log'), socket: os.lock };
const command = process.argv[2];
const say = text => console.log(text);
// Counts and states only: never a name, a number or a word of a message.
const log = text => { const line = `${new Date().toISOString()} ${text}`; console.log(line); try { appendFileSync(paths.log, `${line}\n`, { mode: 0o600 }); } catch { /* the report still works */ } };

async function ask(question, { hidden = false } = {}) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) rl._writeToOutput = text => { if (text.includes(question)) process.stdout.write(question); };
  try { return (await rl.question(question)).trim(); } finally { rl.close(); if (hidden) process.stdout.write('\n'); }
}

/** Shows a private page until Ctrl-C. */
async function show(source, at) {
  const { viewer } = await import('./view.mjs');
  const page = await viewer({ source, at });
  await os.browse(page.link());
  say('Opened in your browser. It shows real messages: keep it to yourself. Press Ctrl-C here when you are done.');
  await new Promise(resolve => { for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, resolve); });
  page.close();
}

async function parts({ create = false } = {}) {
  let k = await key.get();
  if (!k && create) { k = randomBytes(32).toString('base64url'); await key.set(k); }
  if (!k) return null;
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const secret = Buffer.from(k, 'base64url'), vault = new Vault(paths.data, secret), login = new Vault(paths.login, secret);
  const { authParts, connect, download, normalize } = await import('./whatsapp.mjs');
  return { vault, login, auth: authState(login, authParts), connect, download, normalize };
}

/** Runs until it is stopped, by Ctrl-C or by WhatsApp. */
function read(p, phone, { first }) {
  return new Promise((resolve, reject) => {
    let page = null;
    const c = lab({ ...p, phone, log,
      onCode: first ? code => {
        say('\nOn the phone: WhatsApp > Settings > Linked devices > Link a device > Link with phone number instead.');
        say(`Type this code there:\n\n    ${code.slice(0, 4)}-${code.slice(4)}\n`);
      } : null,
      onOpen: async () => {
        if (page) return; // WhatsApp reconnects once, right after linking
        page = { close() {} };
        try { page = await chooser({ people: c.people, choose: c.choose }); } catch { say('The page for choosing could not open. Is another copy running?'); return; }
        await os.browse(page.link());
        say(first ? '\nLinked. Choose the chats to test on the page that just opened. Keep WhatsApp open on the phone.' : '\nStill linked. The page that just opened lets you add chats.');
        if (first) say('WhatsApp sends past messages only now. They wait in memory until you choose, for up to 30 minutes.');
        say('Leave this window open: the test reads for as long as it runs. Press Ctrl-C to stop. It stays linked.');
        if (first) { const started = Date.now(), watch = setInterval(() => { if (!c.settled() && Date.now() - started < 1_800_000) return; clearInterval(watch); c.release(); }, 2_000); watch.unref(); }
      },
      onStop: (reason, text) => { page?.close(); if (reason === 'closed') resolve(); else reject(Error(text)); } });
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void c.stop());
    c.start();
  });
}

async function locked(fn) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const lock = await onlyCopy(paths.socket);
  if (!lock) return say('The test is already running in another window. Close it first.');
  try { return await fn(); } finally { await new Promise(done => lock.close(done)); }
}

const commands = {
  link: () => locked(async () => {
    say('\nThreadflo WhatsApp link test. It reads the chats you choose, with their photos and voice notes. It never sends anything.\n');
    say('Before you link your number:');
    say('  - WhatsApp does not allow unofficial apps. It can restrict or ban your number, even for reading.');
    say('  - WhatsApp will share all your chats with this computer. Messages from chats you do not choose are dropped here, never saved.');
    say('  - The names and numbers of your chats are kept on this computer, encrypted, so you can choose from a list.');
    say('  - Messages, photos and voice notes from the chats you choose are kept on this computer, encrypted, until the test ends.');
    say('  - If WhatsApp shows any warning on your phone, stop and tell the founders.\n');
    if ((await ask('Type yes to accept this and continue: ')).toLowerCase() !== 'yes') return say('Nothing was changed.');
    const p = await parts({ create: true });
    let phone = p.vault.read('phone');
    if (p.login.read('linked') && phone) { say('This computer is already linked. Starting to read.'); return read(p, phone, { first: false }); }
    phone = (await ask('Your WhatsApp number with country code, digits only (for example 919800000001): ')).replace(/\D/g, '');
    if (!/^[1-9]\d{6,14}$/.test(phone)) return say('That is not a full number with its country code.');
    p.vault.write('phone', phone);
    return read(p, phone, { first: true });
  }),
  run: () => locked(async () => {
    const p = await parts(), phone = p?.vault.read('phone');
    if (!phone || !p.login.read('linked')) return say('Not linked. Run "npm run link".');
    return read(p, phone, { first: false });
  }),
  async report() { const p = await parts(); say(p ? report(p.vault) : 'Nothing to report: not linked yet.'); },
  async check() {
    const marker = process.argv[3], p = await parts();
    if (!marker || marker.length < 6) return say('Use: npm run check -- <a made-up word of 6 letters or more that you sent in a chat you did NOT choose>');
    if (!p) return say('Not linked yet.');
    let logText = ''; try { logText = readFileSync(paths.log, 'utf8'); } catch { /* no log yet */ }
    const found = check(p.vault, marker, logText), any = Object.values(found).some(Boolean);
    say(`In kept messages: ${found.messages ? 'YES' : 'no'}\nIn the list of chats: ${found.list ? 'YES' : 'no'}\nIn counts: ${found.counts ? 'YES' : 'no'}\nIn the log: ${found.log ? 'YES' : 'no'}`);
    say(any ? '\nFOUND. That is a failure of the test: tell the founders.' : '\nNot found anywhere. Photos and voice notes are kept only for chosen chats and hold no text.');
  },
  async keys() {
    say('These keys let the test read what it kept. They are stored in ' + os.keys + ' and typed hidden.');
    say('Messages and photos from the chats you chose go to the AI service. Voice notes go to each voice service you give a key for.\n');
    const ai = await ask('AI key (from console.anthropic.com), or Enter to keep the one saved: ', { hidden: true });
    if (ai) await key.set(ai, 'ai-key');
    const voice = await ask('Voice key (from dashboard.sarvam.ai), or Enter to skip voice notes: ', { hidden: true });
    if (voice) await key.set(voice, 'voice-key');
    const second = await ask('Second voice key, to compare (from platform.openai.com), or Enter to skip: ', { hidden: true });
    if (second) await key.set(second, 'voice2-key');
    const have = async n => (await key.get(n) ? 'saved' : 'not set');
    say(`AI key: ${await have('ai-key')}. Voice key: ${await have('voice-key')}. Second voice key: ${await have('voice2-key')}.`);
  },
  async read() {
    const p = await parts(), ai = await key.get('ai-key'), voice = await key.get('voice-key'), voice2 = await key.get('voice2-key');
    if (!p) return say('Not linked yet. Run "npm run link".');
    if (!ai) return say('No AI key yet. Run "npm run keys".');
    const { claude, openai, sarvam } = await import('./ai.mjs'), { read, summary } = await import('./read.mjs');
    const limit = Number(process.argv[3]) > 0 ? Number(process.argv[3]) : 400;
    say(`Reading up to ${limit} messages that have not been read yet. This sends them to the AI service.\n`);
    const done = await read({ vault: p.vault, ask: claude({ key: ai }), hear: { sarvam: voice ? sarvam({ key: voice }) : null, openai: voice2 ? openai({ key: voice2 }) : null }, limit, log });
    say(`\nRead ${done.messages} message(s) and drafted ${done.items} record(s). Voice notes transcribed: ${done.voice}, not possible: ${done.voiceFailed}.`);
    if (done.left) say(`${done.left} more are waiting. Run "npm run read" again to carry on.`);
    say(`\n${summary(p.vault)}\n\nRun "npm run view" to look at them and mark each record right or wrong.`);
  },
  async view() {
    const p = await parts();
    if (!p) return say('Not linked yet. Run "npm run link".');
    const { chatOf, gather, mark, photoOf, prefer } = await import('./read.mjs');
    await show({ data: () => gather(p.vault), file: (ref, id) => { const chat = chatOf(p.vault, ref); return chat ? photoOf(p.vault, chat, id) : null; }, mark: (k, ok, note) => mark(p.vault, k, ok, note), prefer: (k, best) => prefer(p.vault, k, best) });
  },
  async summary() { const p = await parts(); if (!p) return say('Not linked yet.'); const { summary } = await import('./read.mjs'); say(summary(p.vault)); },
  async try() {
    const path = process.argv[3];
    if (!path) return say('Use: npm run try -- "/path/to/WhatsApp Chat with Kiran Fabrics.zip"\nOn the phone: open the chat > More > Export chat > Include media.');
    const { keepExport, openExport, parse, senders } = await import('./export.mjs'), { Outbox } = await import('../hq-whatsapp-mac/vault.mjs');
    const chat = openExport(path), messages = parse(chat.text), who = senders(messages);
    say(`\n${chat.title}: ${messages.length} messages from ${who.length} people. No WhatsApp number is linked for this.\n`);
    who.slice(0, 12).forEach((s, i) => say(`  ${i + 1}. ${s.name} (${s.count})`));
    const me = who[Number(await ask('\nWhich number is you? ')) - 1]?.name;
    if (!me) return say('That is not one of the numbers above.');
    let ai = await key.get('ai-key');
    if (!ai) { ai = await ask('AI key (from console.anthropic.com). It is saved on this computer: ', { hidden: true }); await key.set(ai, 'ai-key'); }
    const voice = await key.get('voice-key'), voice2 = await key.get('voice2-key');
    say(`\nUp to 500 of the newest messages, with their photos, go to the AI service to be read.${voice || voice2 ? ' Voice notes go to the voice services you gave a key for.' : ' Voice notes are skipped: run "npm run keys" to add a voice key.'}`);
    say('The other people in this chat have not been asked. Use a work chat only.');
    if ((await ask('Type yes to read it: ')).toLowerCase() !== 'yes') return say('Nothing was sent.');
    // Its own folder and a key that is never stored: closing this window makes whatever is left unreadable.
    const dir = join(home, `try-${randomBytes(4).toString('hex')}`);
    mkdirSync(home, { recursive: true, mode: 0o700 });
    const vault = new Vault(dir, randomBytes(32));
    try {
      const kept = keepExport({ vault, archive: new Outbox(vault), chat, messages, me });
      if (kept.missing) say(`${kept.missing} photo(s) or voice note(s) are not in the export. Export again with "Include media" to read them.`);
      const { claude, openai, sarvam } = await import('./ai.mjs'), { chatOf, gather, mark, photoOf, prefer, read, summary } = await import('./read.mjs');
      const done = await read({ vault, ask: claude({ key: ai }), hear: { sarvam: voice ? sarvam({ key: voice }) : null, openai: voice2 ? openai({ key: voice2 }) : null }, limit: 500, log: say });
      say(`\nRead ${done.messages} message(s) and drafted ${done.items} record(s).\n`);
      await show({ data: () => gather(vault), file: (ref, id) => { const c = chatOf(vault, ref); return c ? photoOf(vault, c, id) : null; }, mark: (k, ok, note) => mark(vault, k, ok, note), prefer: (k, best) => prefer(vault, k, best) }, 47834);
      say(`\n${summary(vault)}`);
    } finally { vault.wipe(); rmSync(dir, { recursive: true, force: true }); say('\nEverything read from this export has been deleted here. The export file itself is still where you saved it.'); }
  },
  async export() {
    const p = await parts();
    if (!p) return say('Not linked yet. Run "npm run link".');
    const { gather } = await import('./read.mjs'), { passphrase, seal } = await import('./pack.mjs');
    say('This makes one encrypted file with the chats you chose, their photos and voice notes, and what the reader made of them.');
    say('Phone numbers are left out. Names and messages are in it, so send it only to the other founder.\n');
    if ((await ask('Type yes to make the file: ')).toLowerCase() !== 'yes') return say('Nothing was made.');
    const files = {}, data = gather(p.vault, { files }), pass = passphrase();
    const path = join(desktop(), `Threadflo link test ${new Date().toISOString().slice(0, 10)}.tflab`);
    writeFileSync(path, seal({ v: 1, data, files }, pass), { mode: 0o600 });
    say(`\nMade: ${path}`);
    say(`Passphrase: ${pass}\n`);
    say('Send the file one way (AirDrop, Drive) and tell the passphrase another way (a call). Never both in one message.');
    say('Delete the file from the Desktop once it has been received.');
  },
  async open() {
    const path = process.argv[3];
    if (!path) return say('Use: npm run open -- "/path/to/Threadflo link test 2026-12-26.tflab"');
    const { open } = await import('./pack.mjs');
    const pack = open(readFileSync(path), await ask('Passphrase (it stays hidden): ', { hidden: true }));
    say('Opened in memory only: nothing from the file is written to this computer.');
    await show({ data: () => pack.data, file: (ref, id) => pack.files[`${ref}:${id}`] ?? null, mark: null }, 47833);
  },
  unlink: () => locked(async () => {
    const p = await parts();
    if (!p) return say('Nothing to remove.');
    if ((await ask('This removes the link and everything the test kept. Run "npm run report" first if you have not. Type yes to continue: ')).toLowerCase() !== 'yes') return say('Nothing was changed.');
    let unlinked = false;
    if (p.login.read('linked')) unlinked = await new Promise(resolve => {
      const socket = p.connect({ auth: p.auth.state, on: (name, u) => {
        if (name !== 'connection') return;
        if (u.connection === 'open') socket.unlink().then(() => resolve(true), () => resolve(false));
        if (u.connection === 'close') resolve(u.lastDisconnect?.error?.output?.statusCode === 401);
      } });
      setTimeout(() => resolve(false), 30_000);
    });
    p.login.wipe(); p.vault.wipe(); await key.remove(); await key.remove('ai-key'); await key.remove('voice-key'); await key.remove('voice2-key');
    say(unlinked ? 'Unlinked from WhatsApp, and removed from this computer.' : 'Removed from this computer. Check the phone too: WhatsApp > Settings > Linked devices > Threadflo test > Log out.');
  }),
};

if (!commands[command]) { say('Use: npm run link, start, report, check, keys, read, view, summary, export, open, try or unlink'); process.exit(1); }
commands[command]().then(() => process.exit(0), error => { say(`\n${error.message}`); process.exit(1); });
