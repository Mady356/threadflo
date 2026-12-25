// What differs between a Mac and a Windows computer: where files live, where the keys are kept, how a page is opened
// and how a second copy is noticed. Keys are handed over through standard input or the environment, never as command
// arguments, which other programs on the computer can see.
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const service = 'in.threadflo.whatsapp-link-lab', name = 'Threadflo WhatsApp link test';
const exec = (file, args, { input = null, env = {} } = {}) => new Promise(resolve => {
  const p = input === null ? execFile(file, args, { env: { ...process.env, ...env } }, (error, stdout) => resolve({ ok: !error, out: String(stdout) }))
    : spawn(file, args, { stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, ...env } });
  if (input !== null) { p.on('error', () => resolve({ ok: false, out: '' })); p.on('close', code => resolve({ ok: code === 0, out: '' })); p.stdin.end(input); }
});
const valid = value => /^[A-Za-z0-9_.-]{8,300}$/.test(value);

function mac(run) {
  const home = join(homedir(), 'Library', 'Application Support', name);
  const key = {
    async get(n = 'vault-key') { const r = await run('/usr/bin/security', ['find-generic-password', '-s', service, '-a', n, '-w']); return r.ok ? r.out.trim() : null; },
    async set(value, n = 'vault-key') {
      if (!valid(value)) throw Error('That does not look like a key.');
      await run('/usr/bin/security', ['-i'], { input: `add-generic-password -U -s ${service} -a ${n} -w ${value}\n` });
      if (await key.get(n) !== value) throw Error('The Keychain did not save it. Unlock your login keychain and try again.');
    },
    remove: (n = 'vault-key') => run('/usr/bin/security', ['delete-generic-password', '-s', service, '-a', n]),
  };
  return { home, lock: join(home, 'run.sock'), key, browse: url => run('/usr/bin/open', [url]), keys: 'the macOS Keychain' };
}

// Windows keeps each key in a small file that only this Windows user can unlock (DPAPI, the same protection browsers use).
function windows(run) {
  const home = join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), name), dir = join(home, 'keys');
  const ps = (script, o) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `Add-Type -AssemblyName System.Security; ${script}`], o);
  const file = n => join(dir, `${n}.bin`);
  const key = {
    async get(n = 'vault-key') {
      if (!existsSync(file(n))) return null;
      const r = await ps("[Console]::Out.Write([Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($env:TF_KEY_FILE),$null,'CurrentUser')))", { env: { TF_KEY_FILE: file(n) } });
      return r.ok && r.out.trim() ? r.out.trim() : null;
    },
    async set(value, n = 'vault-key') {
      if (!valid(value)) throw Error('That does not look like a key.');
      mkdirSync(dir, { recursive: true });
      await ps("$v=[Console]::In.ReadLine(); [IO.File]::WriteAllBytes($env:TF_KEY_FILE,[Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($v),$null,'CurrentUser'))", { input: `${value}\n`, env: { TF_KEY_FILE: file(n) } });
      if (await key.get(n) !== value) throw Error('Windows did not save it. Try again from a normal (not administrator) window.');
    },
    remove: async (n = 'vault-key') => { rmSync(file(n), { force: true }); },
  };
  return { home, lock: '\\\\.\\pipe\\threadflo-whatsapp-link-test', key, browse: url => run('rundll32.exe', ['url.dll,FileProtocolHandler', url]), keys: 'a file only your Windows account can unlock' };
}

export function platform(os = process.platform, run = exec) {
  if (os === 'darwin') return mac(run);
  if (os === 'win32') return windows(run);
  return null;
}
export const desktop = () => { const d = join(homedir(), 'Desktop'); return existsSync(d) ? d : homedir(); };
