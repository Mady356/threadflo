import { inflateRawSync } from "node:zlib";
import { ResearchError } from "../contract";

/**
 * Minimal, bounded ZIP reader for XLSX. Reads the central directory, rejects encryption,
 * ZIP64, unsupported methods, excessive entries and decompression bombs. Never executes content.
 */
export interface ZipLimits { maxEntries: number; maxEntryBytes: number; maxTotalBytes: number; maxRatio: number }
export const DEFAULT_ZIP_LIMITS: ZipLimits = { maxEntries: 2000, maxEntryBytes: 64 * 1024 * 1024, maxTotalBytes: 256 * 1024 * 1024, maxRatio: 200 };

const bad = (m: string) => new ResearchError(`unsafe or malformed archive: ${m}`, "unsafe_file", 422);

export function readZip(buf: Buffer, limits = DEFAULT_ZIP_LIMITS) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw bad("no end of central directory");
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw bad("ZIP64 is not supported");
  if (count > limits.maxEntries) throw bad(`${count} entries`);
  const entries = new Map<string, { method: number; compressed: number; size: number; local: number }>();
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw bad("central directory");
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
    const compressed = buf.readUInt32LE(p + 20), size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), comment = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    if (flags & 1) throw bad("encrypted entry");
    if (name.includes("..") || name.startsWith("/")) throw bad("path traversal entry name");
    if (size > limits.maxEntryBytes) throw bad(`${name} expands to ${size} bytes`);
    if (compressed > 0 && size / compressed > limits.maxRatio) throw bad(`${name} compression ratio`);
    entries.set(name, { method, compressed, size, local });
    p += 46 + nameLen + extra + comment;
  }
  let total = 0;
  return {
    names: [...entries.keys()],
    has: (n: string) => entries.has(n),
    read(name: string): Buffer | null {
      const e = entries.get(name);
      if (!e) return null;
      if (buf.readUInt32LE(e.local) !== 0x04034b50) throw bad("local header");
      const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
      const data = buf.subarray(start, start + e.compressed);
      // Declared sizes can lie: cap the actual inflated output too.
      const out = e.method === 0 ? Buffer.from(data) : e.method === 8 ? inflateRawSync(data, { maxOutputLength: limits.maxEntryBytes }) : (() => { throw bad(`compression method ${e.method}`); })();
      total += out.length;
      if (total > limits.maxTotalBytes) throw bad("total expanded size");
      return out;
    },
  };
}
