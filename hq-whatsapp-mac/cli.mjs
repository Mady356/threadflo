#!/usr/bin/env node
// setup: connect this Mac to HQ, link the phone and choose who HQ reads. pick: choose more. run: what starts at login.
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { connector } from './connector.mjs';
import { hq } from './hq.mjs';
import { agent, browse, home, keychain, notify, onlyCopy, paths } from './mac.mjs';
import { link, picker } from './picker.mjs';
import { authState, Vault } from './vault.mjs';

const command = process.argv[2];
const log = text => console.log(`${new Date().toISOString()} ${text}`);
const say = text => console.log(text);

async function ask(question, { hidden = false } = {}) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) rl._writeToOutput = text => { if (text.includes(question)) process.stdout.write(question); };
  try { return (await rl.question(question)).trim(); } finally { rl.close(); if (hidden) process.stdout.write('\n'); }
}

async function parts() {
  const [key, vaultKey] = [await keychain.get('connection-key'), await keychain.get('vault-key')];
  if (!key || !vaultKey) return null;
  const vault = new Vault(paths.data, Buffer.from(vaultKey, 'base64url'));
  const { authParts, connect, normalize } = await import('./whatsapp.mjs');
  return { key, vault, auth: authState(vault, authParts), hq: hq({ key }), connect, normalize };
}

async function setup() {
  say('\nThreadflo HQ WhatsApp: reads the people and groups you choose. It never sends anything.\n');
  say('Before you link your number:');
  say('  - WhatsApp does not allow unofficial apps. It can restrict or ban your number, even for reading.');
  say('  - WhatsApp will share all your chats with this Mac. Messages from chats you do not choose are dropped here, never saved or sent.');
  say('  - The names and numbers of your chats are kept on this Mac, encrypted, so you can choose from a list.');
  say('  - If you choose a group, HQ stores what everyone in it writes. Choose work groups only, and tell the group.');
  say('  - Anyone who can use your Mac account could use this link to read and send as you.\n');
  if ((await ask('Type yes to accept this and continue: ')).toLowerCase() !== 'yes') return say('Nothing was changed.');

  await agent.stop();
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const lock = await onlyCopy(paths.socket);
  if (!lock) return say('The connector is already running in another window. Close it and run setup again.');

  let key = await keychain.get('connection-key');
  if (!key || (await ask('Keep the connection key already on this Mac? (yes/no): ')).toLowerCase() !== 'yes') {
    key = await ask('Paste the connection key from HQ (it stays hidden): ', { hidden: true });
    if (!/^tfwa_[A-Za-z0-9_-]{43}$/.test(key)) return say('That is not a connection key. Create one at https://hq.threadflo.in/internal/communication-pilot');
  }
  const account = await hq({ key }).sync('connecting');
  await keychain.set('connection-key', key);
  if (!await keychain.get('vault-key')) await keychain.set('vault-key', randomBytes(32).toString('base64url'));

  say(`\nAccount: ${account.label}. Number ending ${account.phone.slice(-4)}. Already tracked: ${account.tracked.length + account.groups.length}.`);
  const p = await parts(), linked = Boolean(p.auth.state.creds.me);
  const qr = (await import('qrcode-terminal')).default;
  await new Promise((resolve, reject) => {
    let page = null;
    const finish = async () => { page?.close(); await c.idle(); await c.stop(); resolve(); };
    const c = connector({ ...p, log: () => {}, hold: !linked,
      onQr: code => { console.clear(); say('On your phone: WhatsApp > Settings > Linked devices > Link a device. Then scan this:\n'); qr.generate(code, { small: true }); },
      onOpen: async () => {
        if (page) return; // WhatsApp reconnects once, right after linking
        if (linked) { page = { close() {} }; say('\nStill linked. To choose more people or groups, run "npm run pick".'); setTimeout(finish, 5_000); return; }
        page = { close() {} };
        try { page = await picker({ key: p.key, people: c.people, track: c.track }); }
        catch { say('\nThe page for choosing could not open. HQ gets the people it already tracks.'); c.release(); setTimeout(finish, 120_000); return; }
        await browse(page.link());
        say('\nLinked. Choose who HQ reads on the page that just opened. Keep WhatsApp open on your phone.');
        say('WhatsApp sends past messages only now. They wait in memory until you choose, for up to 30 minutes.');
        const started = Date.now(), watch = setInterval(() => {
          if (!c.settled() && Date.now() - started < 1_800_000) return;
          clearInterval(watch); c.release(); void finish();
        }, 2_000);
      },
      onStop: (reason, text) => { page?.close(); if (reason !== 'closed') reject(Error(text)); } });
    c.start().catch(reject);
  });
  await new Promise(done => lock.close(done));
  say(await agent.start(dirname(fileURLToPath(import.meta.url)))
    ? '\nDone. The connector now runs in the background and starts when you log in. HQ shows whether it is connected.'
    : '\nLinked, but macOS did not start the background program. Run "npm run setup" again.');
}

async function run() {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const lock = await onlyCopy(paths.socket);
  if (!lock) { log('already running'); return; }
  const p = await parts();
  if (!p) { log('not set up'); return; }
  await new Promise((resolve, reject) => {
    let page = null;
    const c = connector({ ...p, log,
      onStop: async (reason, text) => { page?.close(); if (reason !== 'closed') await notify(text); resolve(); } });
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void c.stop());
    c.start().catch(reject);
    picker({ key: p.key, people: c.people, track: c.track }).then(x => { page = x; }, e => log(`no page for choosing: ${e?.code ?? 'error'}`));
  });
}

async function pick() {
  const key = await keychain.get('connection-key'), lock = await onlyCopy(paths.socket).catch(() => undefined);
  if (!key || lock !== null) return say('The connector is not running. Run "npm run setup" first.');
  await browse(link(key));
  say('Opened in your browser.');
}

async function unlink() {
  await agent.stop();
  const lock = await onlyCopy(paths.socket);
  if (!lock) return say('The connector is still running in another window. Close it first.');
  const p = await parts().catch(() => null);
  let unlinked = false;
  if (p?.auth.state.creds.me) unlinked = await new Promise(resolve => {
    const socket = p.connect({ auth: p.auth.state, on: (name, u) => {
      if (name !== 'connection') return;
      if (u.connection === 'open') socket.unlink().then(() => resolve(true), () => resolve(false));
      if (u.connection === 'close') resolve(u.lastDisconnect?.error?.output?.statusCode === 401);
    } });
    setTimeout(() => resolve(false), 30_000);
  });
  p?.vault.wipe();
  await keychain.remove('connection-key'); await keychain.remove('vault-key');
  say(unlinked ? 'Unlinked from WhatsApp, and removed from this Mac.'
    : 'Removed from this Mac. Check your phone too: WhatsApp > Settings > Linked devices > Threadflo HQ > Log out.');
}

async function status() {
  const lock = await onlyCopy(paths.socket).catch(() => undefined);
  say(lock === null ? `Running. Log: ${paths.log}` : 'Not running. HQ shows why, or run "npm run setup".');
}

const commands = { setup, pick, run, unlink, status, stop: async () => { await agent.stop(); say('Stopped. It stays linked: run "npm run setup" to start it again.'); } };
if (!commands[command]) { say('Use: npm run setup, pick, status, stop or unlink'); process.exit(1); }
if (process.platform !== 'darwin') { say('This connector runs on a Mac.'); process.exit(1); }
commands[command]().then(() => process.exit(0), error => {
  if (command === 'run') log(`failed: ${error?.code ?? error?.name}: ${error?.status !== undefined ? error.message : ''}`); else say(`\n${error.message}`);
  process.exit(1);
});
