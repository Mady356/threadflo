#!/usr/bin/env node
// Runs until it is stopped. Everyone stays linked when it stops, and it carries on from there.
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { onlyCopy } from '../hq-whatsapp-mac/mac.mjs';
import { asker, service } from './service.mjs';
import * as whatsapp from './whatsapp.mjs';

const { THREADFLO_URL: url, THREADFLO_WHATSAPP_LINK_SECRET: secret = '', THREADFLO_LINK_KEY: text = '', THREADFLO_LINK_HOME: folder = '' } = process.env, key = Buffer.from(text, 'base64url');
const local = url && ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
const wrong = !url || (!url.startsWith('https://') && !local) ? 'THREADFLO_URL must be the app, starting with https://' : secret.length < 32 ? 'THREADFLO_WHATSAPP_LINK_SECRET must be at least 32 characters' : key.length !== 32 ? 'THREADFLO_LINK_KEY must be 32 bytes in base64url' : !folder ? 'THREADFLO_LINK_HOME must be a private folder' : null;
if (wrong) { console.error(wrong); process.exit(1); }

const home = resolve(folder); mkdirSync(home, { recursive: true, mode: 0o700 });
const lock = await onlyCopy(process.platform === 'win32' ? '\\\\.\\pipe\\threadflo-whatsapp-link' : join(home, 'run.sock'));
if (!lock) { console.error('Another copy is already running with this folder.'); process.exit(1); }
// States and counts only: never a name, a number or a word of a message.
const log = line => console.log(`${new Date().toISOString()} ${line}`);
const s = service({ home, key, ask: asker({ url, secret }), whatsapp, log });
let on = true, wake = () => {}; for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { on = false; wake(); });
log('started');
while (on) {
  let wait = 30_000; try { wait = await s.round(); } catch (e) { log(`the app did not answer: ${e?.code ?? e?.name}`); }
  if (on) await new Promise(r => { wake = r; setTimeout(r, wait); });
}
s.stop(); lock.close(); process.exit(0);
