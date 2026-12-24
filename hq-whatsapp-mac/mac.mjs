// macOS: secrets in the Keychain, one copy running at a time, and starting at login.
import { execFile, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const label = 'in.threadflo.hq.whatsapp';
export const home = join(homedir(), 'Library', 'Application Support', 'Threadflo HQ WhatsApp');
export const paths = { app: join(home, 'app'), data: join(home, 'data'), log: join(home, 'connector.log'), socket: join(home, 'run.sock'), agent: join(homedir(), 'Library', 'LaunchAgents', `${label}.plist`) };

const run = (file, args) => new Promise(resolve => execFile(file, args, (error, stdout) => resolve({ ok: !error, out: String(stdout) })));

export const keychain = {
  async get(name) { const r = await run('/usr/bin/security', ['find-generic-password', '-s', label, '-a', name, '-w']); return r.ok ? r.out.trim() : null; },
  // Through standard input: a command's arguments are visible to other programs on the Mac.
  set(name, value) {
    if (!/^[A-Za-z0-9_-]+$/.test(value) || !/^[a-z-]+$/.test(name)) return Promise.reject(Error('Unexpected characters'));
    return new Promise((resolve, reject) => {
      const p = spawn('/usr/bin/security', ['-i'], { stdio: ['pipe', 'ignore', 'ignore'] });
      p.on('error', reject);
      p.on('close', async () => (await keychain.get(name)) === value ? resolve() : reject(Error('The Keychain did not save it. Unlock your login keychain and try again.')));
      p.stdin.end(`add-generic-password -U -s ${label} -a ${name} -w ${value}\n`);
    });
  },
  remove: name => run('/usr/bin/security', ['delete-generic-password', '-s', label, '-a', name]),
};

/** Two copies on one login would corrupt its keys. Held by a socket, so a crash releases it. */
export async function onlyCopy(path) {
  const listen = () => new Promise((resolve, reject) => { const s = createServer(c => c.end()); s.once('error', reject); s.listen(path, () => { s.unref(); resolve(s); }); });
  try { return await listen(); } catch (e) { if (e.code !== 'EADDRINUSE') throw e; }
  const alive = await new Promise(resolve => { const c = createConnection(path); c.once('connect', () => { c.destroy(); resolve(true); }); c.once('error', () => resolve(false)); });
  if (alive) return null;
  rmSync(path, { force: true });
  return listen();
}

const xml = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
// Restarted if it crashes, not when it stops on purpose (exit 0): a refusal from WhatsApp is never retried.
export const plist = (node, cli, log) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(cli)}</string><string>run</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict></plist>
`;

const domain = () => `gui/${process.getuid()}`;
export const agent = {
  async start(source) {
    // Its own copy, so changing branches in the repository never changes what is running.
    if (source !== paths.app) {
      rmSync(paths.app, { recursive: true, force: true });
      cpSync(source, paths.app, { recursive: true });
      const font = join(source, '..', 'public', 'fonts', 'threadflo', 'Manrope-VariableFont.ttf'); // the page still works without it
      if (existsSync(font)) cpSync(font, join(paths.app, 'font.ttf'));
    }
    mkdirSync(join(homedir(), 'Library', 'LaunchAgents'), { recursive: true });
    writeFileSync(paths.agent, plist(process.execPath, join(paths.app, 'cli.mjs'), paths.log));
    await run('/bin/launchctl', ['bootout', `${domain()}/${label}`]);
    return (await run('/bin/launchctl', ['bootstrap', domain(), paths.agent])).ok;
  },
  async stop() { await run('/bin/launchctl', ['bootout', `${domain()}/${label}`]); rmSync(paths.agent, { force: true }); },
};

export const browse = url => run('/usr/bin/open', [url]);
export const notify = message => run('/usr/bin/osascript', ['-e', 'on run a', '-e', 'display notification (item 1 of a) with title "Threadflo HQ WhatsApp"', '-e', 'end run', message]);
