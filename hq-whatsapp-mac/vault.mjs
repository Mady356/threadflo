// Everything the connector keeps on disk, encrypted with a key held in the macOS Keychain: WhatsApp's login keys, the
// events waiting to reach HQ, and the last list of tracked numbers. File names are hashed, because WhatsApp's own
// record names contain phone numbers.
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, openSync, fsyncSync, closeSync } from 'node:fs';
import { join } from 'node:path';

export class Vault {
  constructor(dir, key) {
    if (!Buffer.isBuffer(key) || key.length !== 32) throw Error('The vault key must be 32 bytes');
    this.dir = dir; this.key = key;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  path(name) { return join(this.dir, createHmac('sha256', this.key).update(`name:${name}`).digest('hex').slice(0, 40)); }

  seal(name, text) {
    const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', this.key, iv);
    c.setAAD(Buffer.from(name)); // a file copied over another one is refused
    const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]);
  }
  open(name, data) {
    const d = createDecipheriv('aes-256-gcm', this.key, data.subarray(0, 12));
    d.setAAD(Buffer.from(name)); d.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([d.update(data.subarray(28)), d.final()]).toString('utf8');
  }

  // Written beside the old file and swapped in, so a crash or a full disk never leaves half a login key.
  writeFile(path, data) {
    if (this.closed) return; // a late save must not bring back a login that was just removed
    const next = `${path}.${randomBytes(4).toString('hex')}.tmp`, fd = openSync(next, 'wx', 0o600);
    try { writeFileSync(fd, data); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(next, path);
  }
  write(name, text) { this.writeFile(this.path(name), this.seal(name, text)); }
  // Missing is null. Damaged or tampered throws: starting afresh silently would unlink the phone.
  read(name) {
    let data;
    try { data = readFileSync(this.path(name)); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    try { return this.open(name, data); } catch { throw Error('A stored file is damaged or was changed'); }
  }
  remove(name) { rmSync(this.path(name), { force: true }); }
  // Forget the WhatsApp login. Events already waiting for HQ stay unless everything goes.
  wipe({ outbox = true } = {}) {
    this.closed = true;
    for (const f of readdirSync(this.dir)) if (outbox || f !== 'outbox') rmSync(join(this.dir, f), { recursive: true, force: true });
  }
}

/** Baileys' login state on the vault. `lib` is the parts of Baileys it needs. */
export function authState(vault, { initAuthCreds, BufferJSON, proto }) {
  const get = name => { const raw = vault.read(name); return raw === null ? null : JSON.parse(raw, BufferJSON.reviver); };
  const put = (name, value) => vault.write(name, JSON.stringify(value, BufferJSON.replacer));
  const creds = get('creds') ?? initAuthCreds();
  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const out = {};
          for (const id of ids) {
            const value = get(`${type}:${id}`);
            if (value !== null) out[id] = type === 'app-state-sync-key' ? proto.Message.AppStateSyncKeyData.fromObject(value) : value;
          }
          return out;
        },
        set: async data => {
          for (const [type, rows] of Object.entries(data)) for (const [id, value] of Object.entries(rows ?? {})) {
            if (value === null || value === undefined) vault.remove(`${type}:${id}`); else put(`${type}:${id}`, value);
          }
        },
      },
    },
    save: () => put('creds', creds),
  };
}

/** Events for HQ, oldest first, kept until HQ has them. */
export class Outbox {
  constructor(vault) {
    this.vault = vault; this.dir = join(vault.dir, 'outbox');
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    this.next = this.files().reduce((n, f) => Math.max(n, Number(f)), 0) + 1;
  }
  files() { return !existsSync(this.dir) ? [] : readdirSync(this.dir).filter(f => /^\d{12}$/.test(f)).sort(); }
  get size() { return this.files().length; }
  // One file is one delivery to HQ: one kind (history or live), 100 events or 300 KB at most. HQ accepts 200 and 512 KB.
  add(events, history) {
    let batch = [], bytes = 0;
    const save = () => {
      if (!batch.length) return;
      const file = String(this.next++).padStart(12, '0');
      this.vault.writeFile(join(this.dir, file), this.vault.seal(`outbox:${file}`, JSON.stringify({ history, events: batch })));
      batch = []; bytes = 0;
    };
    for (const event of events) {
      const size = Buffer.byteLength(JSON.stringify(event));
      if (batch.length === 100 || bytes + size > 300_000) save();
      batch.push(event); bytes += size;
    }
    save();
  }
  first() {
    const [file] = this.files();
    return file ? { file, ...JSON.parse(this.vault.open(`outbox:${file}`, readFileSync(join(this.dir, file)))) } : null;
  }
  done(file) { rmSync(join(this.dir, file), { force: true }); }
}
