/**
 * Opens a Vyapar backup (.vyb) on the merchant's own device. A backup is a ZIP holding one SQLite file; a bare SQLite
 * file (.vyp) opens too. Nothing here sends anything: only the lists the merchant chooses later leave the device.
 */
export class BackupError extends Error {}
/** Said when the file opens but its tables are not the ones we know. `outline` has table and column names, no data. */
export class UnknownBackup extends BackupError { constructor(readonly outline: string) { super("This backup is laid out differently from the ones Threadflo knows. Nothing was read from it."); } }

const LIMIT = 400 * 1024 * 1024, damaged = () => new BackupError("This backup is damaged or did not finish downloading. Make a new one in Vyapar and try again.");
const tooBig = () => new BackupError("This backup is too large for a phone or browser to open. Contact Threadflo and we will bring it in with you.");
const view = async (file: Blob, from: number, to: number) => new DataView(await file.slice(from, to).arrayBuffer());
const isSqlite = (b: Uint8Array) => b.length >= 100 && new TextDecoder().decode(b.subarray(0, 15)) === "SQLite format 3";

export async function openBackup(file: Blob): Promise<Uint8Array> {
  const start = new Uint8Array(await file.slice(0, 100).arrayBuffer());
  if (isSqlite(start)) { if (file.size > LIMIT) throw tooBig(); return new Uint8Array(await file.arrayBuffer()); }
  if (start[0] !== 0x50 || start[1] !== 0x4b) throw new BackupError("This is not a Vyapar backup. Choose the file whose name ends in .vyb.");
  // A ZIP lists its files at the end.
  const tail = await view(file, Math.max(0, file.size - 65_557), file.size); let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw damaged();
  const count = tail.getUint16(end + 10, true), size = tail.getUint32(end + 12, true), at = tail.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw tooBig();
  const list = await view(file, at, at + size), found: { name: string; method: number; packed: number; full: number; local: number; locked: boolean }[] = [];
  for (let i = 0, p = 0; i < count; i++) {
    if (p + 46 > list.byteLength || list.getUint32(p, true) !== 0x02014b50) throw damaged();
    const length = list.getUint16(p + 28, true);
    found.push({ name: new TextDecoder().decode(new Uint8Array(list.buffer, p + 46, Math.min(length, list.byteLength - p - 46))), locked: (list.getUint16(p + 8, true) & 1) === 1, method: list.getUint16(p + 10, true), packed: list.getUint32(p + 20, true), full: list.getUint32(p + 24, true), local: list.getUint32(p + 42, true) });
    p += 46 + length + list.getUint16(p + 30, true) + list.getUint16(p + 32, true);
  }
  // The shop's data first, by name and then by size: photos and settings can sit beside it.
  const files = found.filter((f) => f.full >= 100).sort((a, b) => Number(/\.(vyp|db|sqlite)$/i.test(b.name)) - Number(/\.(vyp|db|sqlite)$/i.test(a.name)) || b.full - a.full);
  for (const f of files.slice(0, 5)) {
    if (f.locked) throw new BackupError("This backup is locked with a password. Make one without a password in Vyapar.");
    const bytes = await unpack(file, f); if (isSqlite(bytes)) return bytes;
  }
  // The shop is there, but not as a plain file: a newer Vyapar may lock it.
  if (files.some((f) => /\.vyp$/i.test(f.name))) throw new BackupError("Threadflo cannot open this version of Vyapar’s backup yet. Contact Threadflo and we will bring your lists in with you.");
  throw new BackupError("There is no Vyapar shop in this file. Choose the file whose name ends in .vyb.");
}

async function unpack(file: Blob, f: { method: number; packed: number; full: number; local: number }): Promise<Uint8Array> {
  if (f.full > LIMIT) throw tooBig();
  const local = await view(file, f.local, f.local + 30); if (local.byteLength < 30 || local.getUint32(0, true) !== 0x04034b50) throw damaged();
  const from = f.local + 30 + local.getUint16(26, true) + local.getUint16(28, true), packed = file.slice(from, from + f.packed);
  if (f.method === 0) return new Uint8Array(await packed.arrayBuffer());
  if (f.method !== 8) throw damaged();
  if (typeof DecompressionStream === "undefined") throw new BackupError("This browser is too old to open a backup. Update it, or use Chrome on a computer.");
  // The size the ZIP declares is a promise, not a fact: never write past it.
  const out = new Uint8Array(f.full), reader = packed.stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(); let done = 0;
  try { for (let part = await reader.read(); !part.done; part = await reader.read()) { if (done + part.value.length > out.length) throw damaged(); out.set(part.value, done); done += part.value.length; } }
  catch (e) { void reader.cancel().catch(() => {}); throw e instanceof BackupError ? e : damaged(); }
  if (done !== out.length) throw damaged();
  return out;
}
