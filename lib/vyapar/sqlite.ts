import { BackupError } from "./backup";
/**
 * Reads tables out of a SQLite file, following https://www.sqlite.org/fileformat2.html. Read-only and complete enough
 * for a backup: ordinary tables, long rows, any page size and text encoding. It exists so a shop's whole backup never
 * has to be uploaded, and so no database engine has to be downloaded to a phone. Tested against SQLite itself.
 */
export type Cell = string | number | Uint8Array | null;
export type Table = { name: string; columns: string[]; rows: () => Generator<Record<string, Cell>> };
type Column = { name: string; /** An alias for the row's number, stored as NULL. */ rowid: boolean; /** Rows written before the column existed. */ missing: Cell };

const damaged = () => new BackupError("This backup is damaged or did not finish downloading. Make a new one in Vyapar and try again.");

class Bytes {
  at = 0; readonly v: DataView;
  constructor(readonly b: Uint8Array) { this.v = new DataView(b.buffer, b.byteOffset, b.byteLength); }
  varint(): number {
    let n = 0;
    for (let i = 0; i < 8; i++) { const x = this.b[this.at++]; if (x === undefined) throw damaged(); n = n * 128 + (x & 127); if (x < 128) return n; }
    // Nine bytes hold a full 64-bit number, which can be negative.
    let big = BigInt(0); for (let i = this.at - 8; i < this.at; i++) big = (big << BigInt(7)) | BigInt(this.b[i] & 127);
    return Number(BigInt.asIntN(64, (big << BigInt(8)) | BigInt(this.b[this.at++] ?? 0)));
  }
}

export function readSqlite(file: Uint8Array): Table[] {
  const f = new Bytes(file); if (file.length < 512) throw damaged();
  const stated = f.v.getUint16(16), pageSize = stated === 1 ? 65536 : stated, usable = pageSize - file[20];
  if (pageSize < 512 || (pageSize & (pageSize - 1)) !== 0 || usable < 480) throw damaged();
  const text = new TextDecoder(["utf-8", "utf-8", "utf-16le", "utf-16be"][f.v.getUint32(56)] ?? "utf-8");
  const page = (n: number) => { if (n < 1 || n * pageSize > file.length) throw damaged(); return (n - 1) * pageSize; };
  const slice = (from: number, size: number) => { if (from + size > file.length) throw damaged(); return file.subarray(from, from + size); };

  /** One row's bytes. A long row carries on in a chain of extra pages. */
  function payload(from: number, size: number): Uint8Array {
    const most = usable - 35; if (size <= most) return slice(from, size);
    const least = Math.floor(((usable - 12) * 32) / 255) - 23, spill = least + ((size - least) % (usable - 4)), here = spill <= most ? spill : least;
    if (size > file.length) throw damaged();
    const out = new Uint8Array(size); out.set(slice(from, here)); let next = f.v.getUint32(from + here);
    for (let done = here; done < size; ) { const p = page(next), n = Math.min(usable - 4, size - done); out.set(slice(p + 4, n), done); done += n; next = f.v.getUint32(p); }
    return out;
  }
  function* walk(root: number, seen: Set<number>): Generator<{ rowid: number; body: Uint8Array }> {
    if (seen.has(root)) throw damaged(); seen.add(root);
    const p = page(root), head = p + (root === 1 ? 100 : 0), kind = file[head], cells = f.v.getUint16(head + 3), first = head + (kind === 5 ? 12 : 8);
    if ((kind !== 5 && kind !== 13) || first + cells * 2 > p + pageSize) throw damaged();
    for (let i = 0; i < cells; i++) {
      const at = p + f.v.getUint16(first + i * 2);
      if (kind === 5) { yield* walk(f.v.getUint32(at), seen); continue; }
      f.at = at; const size = f.varint(), rowid = f.varint(); yield { rowid, body: payload(f.at, size) };
    }
    if (kind === 5) yield* walk(f.v.getUint32(head + 8), seen);
  }
  function cells(body: Uint8Array): Cell[] {
    const r = new Bytes(body), v = r.v, end = r.varint(), types: number[] = [], out: Cell[] = []; while (r.at < end) types.push(r.varint());
    let p = end;
    for (const t of types) {
      const size = t >= 12 ? (t - 12 - (t % 2)) / 2 : [0, 1, 2, 3, 4, 6, 8, 8, 0, 0, 0, 0][t]; if (p + size > body.length) throw damaged();
      out.push(t === 0 ? null : t === 1 ? v.getInt8(p) : t === 2 ? v.getInt16(p) : t === 3 ? v.getInt8(p) * 65536 + v.getUint16(p + 1) : t === 4 ? v.getInt32(p) : t === 5 ? v.getInt16(p) * 4294967296 + v.getUint32(p + 2)
        : t === 6 ? Number(v.getBigInt64(p)) : t === 7 ? v.getFloat64(p) : t === 8 ? 0 : t === 9 ? 1 : t % 2 ? text.decode(body.subarray(p, p + size)) : body.slice(p, p + size));
      p += size;
    }
    return out;
  }
  const tables: Table[] = [];
  for (const { body } of walk(1, new Set())) {
    const [type, name, , root, sql] = cells(body); if (type !== "table" || typeof name !== "string" || typeof sql !== "string" || !Number(root) || name.startsWith("sqlite_")) continue;
    const columns = columnsOf(sql); if (!columns) continue;
    tables.push({ name, columns: columns.map((c) => c.name), *rows() { for (const row of walk(Number(root), new Set())) { const got = cells(row.body); yield Object.fromEntries(columns.map((c, i) => [c.name, c.rowid && (got[i] ?? null) === null ? row.rowid : i < got.length ? got[i] : c.missing])); } } });
  }
  return tables;
}

/** The columns a CREATE TABLE statement stores, in order. Null for a table kept in another layout (WITHOUT ROWID). */
export function columnsOf(sql: string): Column[] | null {
  const parts: string[] = []; let depth = 0, part = "", after = "";
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i], quote = c === "[" ? "]" : "'\"`".includes(c) ? c : "";
    if (quote) { let j = i + 1; while (j < sql.length && (sql[j] !== quote || (quote !== "]" && sql[j + 1] === quote && j++))) j++; if (depth) part += sql.slice(i, j + 1); i = j; continue; }
    if (c === "-" && sql[i + 1] === "-") { while (i < sql.length && sql[i] !== "\n") i++; part += " "; continue; }
    if (c === "/" && sql[i + 1] === "*") { i = sql.indexOf("*/", i + 2); if (i < 0) break; i++; part += " "; continue; }
    if (c === "(" && !depth++) { part = ""; continue; }
    if (c === ")" && !--depth) { parts.push(part); after = sql.slice(i + 1); break; }
    if (c === "," && depth === 1) { parts.push(part); part = ""; continue; }
    part += c;
  }
  if (/without\s+rowid/i.test(after)) return null;
  const columns: Column[] = [], types: string[] = []; let key = "";
  for (const raw of parts) {
    const p = raw.trim(), m = /^(?:"((?:[^"]|"")*)"|`((?:[^`]|``)*)`|\[([^\]]*)\]|'((?:[^']|'')*)'|([^\s"'`[(]+))/.exec(p); if (!m) continue;
    const rest = p.slice(m[0].length);
    if (m[5] && /^(constraint|primary|unique|check|foreign)$/i.test(m[5])) { const only = /primary\s+key\s*\(\s*["'`[]?([^"'`\],()]+?)["'`\]]?\s*(?:asc\s*|desc\s*)?(?:autoincrement\s*)?\)/i.exec(p); if (only) key = only[1].trim().toLowerCase(); continue; }
    // A computed column that is not stored takes no place in the row.
    if (/\bas\s*\(/i.test(rest) && !/\bstored\b/i.test(rest)) continue;
    const name = m[1]?.replaceAll('""', '"') ?? m[2]?.replaceAll("``", "`") ?? m[3] ?? m[4]?.replaceAll("''", "'") ?? m[5], fallback = /\bdefault\s+(?:'((?:[^']|'')*)'|([-+]?\d+(?:\.\d+)?)(?![\w.]))/i.exec(rest);
    types.push(/^\s*integer\b(?!\s*\()/i.test(rest) ? "integer" : "");
    columns.push({ name, rowid: /^\s*integer\b(?!\s*\()/i.test(rest) && /\bprimary\s+key\b(?!\s+desc)/i.test(rest), missing: fallback ? (fallback[1] !== undefined ? fallback[1].replaceAll("''", "'") : Number(fallback[2])) : null });
  }
  if (key) columns.forEach((c, i) => { if (c.name.toLowerCase() === key && types[i] === "integer") c.rowid = true; });
  return columns;
}
