import { createHash } from "node:crypto";
import { withActor, type Db, type Tx } from "./db";
import { AccessDenied } from "./contract";
import { canonicalJson, isPlainObject, RawNumber } from "./json";
import { isSensitiveValue, pathIsSensitive, type IdentifierSemantics } from "./sensitive";
import { audit } from "./audit";
import { getAdapter } from "./registry";

const BATCH = 1000;
const EXACT_DISTINCT_LIMIT = 50_000;
const KMV_K = 1024;
const VALUE_COUNT_LIMIT = 2000;
const ID_SAMPLE = 2000;

export interface PathProfile {
  path: string;
  inArray: boolean;
  /** Denominator for record-level stats is total records; for in-array fields it is the occurrences of the enclosing array element. */
  denominator: { kind: "records" | "array_elements"; parent?: string; value: number };
  recordsPresent: number;
  occurrences: number;
  nullCount: number;
  emptyCount: number;
  missingCount: number;
  types: Record<string, number>;
  distinct: { value: number; exact: boolean };
  uniqueness: number | null;
  topValues: Array<{ value: string; count: number }> | null;
  topValuesNote?: string;
  min?: string; max?: string;
  formats: Record<string, number>;
  arrayLength?: { min: number; max: number; total: number };
  sensitive: boolean;
  sensitiveReason?: "name" | "values";
  identifierCandidate?: string;
}

function kindOf(v: unknown) {
  if (v === null) return "null";
  if (v instanceof RawNumber) return "number";
  if (Array.isArray(v)) return "array";
  if (typeof v === "object") return "object";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
}

function format(v: unknown): string {
  if (v instanceof RawNumber) return /^-?\d+$/.test(v.source) ? "integer(exact,>2^53)" : /^-?\d+\.\d+$/.test(v.source) ? `decimal(${v.source.split(".")[1].length})` : "number(exponent)";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "decimal";
  if (typeof v !== "string") return kindOf(v);
  if (v === "") return "empty";
  if (v !== v.trim()) return "whitespace_padded";
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return "iso_datetime";
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return "iso_date";
  if (/^\d{2}[/-]\d{2}[/-]\d{4}$/.test(v)) return "date_dmy_or_mdy";
  if (/^0\d+$/.test(v)) return "digits_leading_zero";
  if (/^-?\d+$/.test(v)) return "digits";
  if (/^-?\d+\.\d+$/.test(v)) return `decimal_text(${v.split(".")[1].length})`;
  if (/^[^\s@]+@[^\s@]+$/.test(v)) return "email";
  if (/^\+?[\d\s-]{10,16}$/.test(v)) return "phone";
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(v)) return "uuid";
  if (/^[A-Z0-9#][A-Z0-9_\-/#.]*$/i.test(v) && v.length <= 40) return "code";
  return "text";
}

const isEmpty = (v: unknown) => v === "" || (Array.isArray(v) && v.length === 0) || (isPlainObject(v) && Object.keys(v).length === 0);
const hash64 = (s: string) => createHash("sha256").update(s).digest().readBigUInt64BE(0);

class Acc {
  recordsPresent = 0; occurrences = 0; nullCount = 0; emptyCount = 0;
  types: Record<string, number> = {}; formats: Record<string, number> = {};
  exact: Set<string> | null = new Set(); kmv: bigint[] = []; nonNull = 0;
  counts: Map<string, number> | null = new Map();
  min?: string; max?: string; minText?: string; maxText?: string;
  arr?: { min: number; max: number; total: number };
  idHashes = new Set<string>();
  sensitiveValues = 0;
  lastRecord = -1;
  constructor(public sensitive: boolean, private path: string, private identifiers: IdentifierSemantics) {}

  add(v: unknown, record: number) {
    this.occurrences++;
    if (record !== this.lastRecord) { this.recordsPresent++; this.lastRecord = record; }
    const k = kindOf(v);
    this.types[k] = (this.types[k] ?? 0) + 1;
    if (v === null) { this.nullCount++; return; }
    if (isEmpty(v)) this.emptyCount++;
    if (Array.isArray(v)) {
      this.arr = this.arr ? { min: Math.min(this.arr.min, v.length), max: Math.max(this.arr.max, v.length), total: this.arr.total + v.length } : { min: v.length, max: v.length, total: v.length };
      return;
    }
    if (k === "object") return;
    this.nonNull++;
    if (isSensitiveValue(v, this.path, this.identifiers)) this.sensitiveValues++;
    const f = format(v);
    this.formats[f] = (this.formats[f] ?? 0) + 1;
    const key = v instanceof RawNumber ? v.source : typeof v === "string" ? v : canonicalJson(v);
    if (this.exact) {
      this.exact.add(key);
      if (this.exact.size > EXACT_DISTINCT_LIMIT) { for (const x of this.exact) this.kmvAdd(x); this.exact = null; }
    } else this.kmvAdd(key);
    if (this.counts) {
      this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
      if (this.counts.size > VALUE_COUNT_LIMIT) this.counts = null;
    }
    if (this.idHashes.size < ID_SAMPLE) this.idHashes.add(createHash("sha256").update(key).digest("hex").slice(0, 16));
    const num = typeof v === "number" ? v : v instanceof RawNumber ? Number(v.source) : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) && !/^0\d/.test(v) ? Number(v) : undefined;
    if (num !== undefined) {
      // Keep the exact source text of the extremes; integers beyond 2^53 compare as BigInt.
      const text = v instanceof RawNumber ? v.source : String(v);
      const big = /^-?\d+$/.test(text) && !Number.isSafeInteger(num);
      const lt = (a: string, b: string) => (big && /^-?\d+$/.test(b) ? BigInt(a) < BigInt(b) : Number(a) < Number(b));
      if (this.minText === undefined || lt(text, this.minText)) this.minText = text;
      if (this.maxText === undefined || lt(this.maxText, text)) this.maxText = text;
    }
    else if (typeof v === "string") { if (this.min === undefined || v < this.min) this.min = v; if (this.max === undefined || v > this.max) this.max = v; }
  }
  // K-minimum-values sketch: estimate distinct count once exact tracking would exceed its memory bound.
  kmvAdd(x: string) {
    const h = hash64(x);
    if (this.kmv.length < KMV_K) { if (!this.kmv.includes(h)) { this.kmv.push(h); this.kmv.sort((a, b) => (a < b ? -1 : 1)); } return; }
    if (h >= this.kmv[KMV_K - 1] || this.kmv.includes(h)) return;
    this.kmv[KMV_K - 1] = h;
    this.kmv.sort((a, b) => (a < b ? -1 : 1));
  }
  distinct() {
    if (this.exact) return { value: this.exact.size, exact: true };
    if (this.kmv.length < KMV_K) return { value: this.kmv.length, exact: true };
    return { value: Math.round(((KMV_K - 1) * 2 ** 64) / Number(this.kmv[KMV_K - 1])), exact: false };
  }
}

/** Walk one payload, recording every path occurrence. Array elements use the "[]" path segment. */
function walk(v: unknown, path: string, record: number, accs: Map<string, Acc>, declared: string[], identifiers: IdentifierSemantics) {
  if (path) {
    let a = accs.get(path);
    if (!a) accs.set(path, (a = new Acc(pathIsSensitive(path, declared), path, identifiers)));
    a.add(v, record);
  }
  // Tabular cells are profiled per column: cells[header=SKU].raw rather than one mixed cells[].raw.
  if (Array.isArray(v)) for (const el of v) walk(el, isPlainObject(el) && typeof el.header === "string" && "raw" in el && /^[^\].]{1,80}$/.test(el.header) ? `${path}[header=${el.header}]` : `${path}[]`, record, accs, declared, identifiers);
  else if (isPlainObject(v)) for (const [k, child] of Object.entries(v)) walk(child, path ? `${path}.${k}` : k, record, accs, declared, identifiers);
}

export async function computeProfile(db: Db, actor: string, datasetId: string, opts: { sampleLimit?: number } = {}) {
  const started = Date.now();
  return withActor(db, actor, async (tx) => {
    const ds = (await tx.query(
      `select d.*, c.provider, (select count(*) from research.source_records r where r.dataset_id = d.id) as total,
              (select max(v.first_observed_at) from research.record_versions v join research.source_records r on r.id = v.record_id where r.dataset_id = d.id) as last_version_at
         from research.datasets d join research.connections c on c.id = d.connection_id where d.id = $1`, [datasetId])).rows[0];
    if (!ds) throw new AccessDenied();
    let declared: string[] = [];
    let identifiers: IdentifierSemantics = [];
    try { const manifest = getAdapter(ds.provider).manifest; declared = manifest.sensitivePaths; identifiers = manifest.identifierSemantics ?? []; } catch { /* adapter not registered in this process */ }
    const accs = new Map<string, Acc>();
    let after = "00000000-0000-0000-0000-000000000000";
    let n = 0;
    const limit = opts.sampleLimit ?? Infinity;
    const canReadSensitive = (await tx.query("select research.can($1,'sensitive') as ok", [ds.tenant_id])).rows[0].ok as boolean;
    const states: Record<string, number> = {};
    const evidence: Array<{ record_id: string; version_id: string; observation_id: string | null }> = [];
    // Keyset batches keep memory bounded to one batch of payloads plus per-path accumulators.
    for (;;) {
      const take = Math.min(BATCH, limit - n);
      if (take <= 0) break;
      const rows = (await tx.query(
        `select r.id, r.source_state, v.id as version_id,
          (select o.id::text from research.record_observations o where o.record_id=r.id and o.version_id=v.id order by o.observed_at desc,o.id desc limit 1) as observation_id,
          research.version_data(v.id,'payload',$4) as payload from research.source_records r join research.record_versions v on v.id = r.current_version_id
          where r.dataset_id = $1 and r.id > $2 order by r.id limit $3`, [datasetId, after, take, canReadSensitive])).rows;
      if (!rows.length) break;
      for (const row of rows) {
        walk(row.payload, "", n++, accs, declared, identifiers);
        states[row.source_state] = (states[row.source_state] ?? 0) + 1;
        evidence.push({ record_id: row.id, version_id: row.version_id, observation_id: row.observation_id });
      }
      after = rows.at(-1).id;
    }
    const total = Number(ds.total);
    const paths: PathProfile[] = [...accs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, a]) => {
      // Personal-looking values make the whole path sensitive, whatever it is called.
      if (a.sensitiveValues > 0 || accs.get(path.replace(/\.[^.]+$/, ""))?.sensitiveValues) a.sensitive = true;
      const inArray = path.includes("[]");
      const parent = inArray ? path.slice(0, path.lastIndexOf("[]") + 2) : undefined;
      const parentElements = parent ? (path === parent ? accs.get(path.slice(0, -2))?.arr?.total ?? 0 : accs.get(parent)?.types.object ?? 0) : n;
      const denom = inArray ? parentElements : n;
      const presence = inArray ? a.occurrences : a.recordsPresent;
      const distinct = a.distinct();
      const p: PathProfile = {
        path, inArray,
        denominator: { kind: inArray ? "array_elements" : "records", parent, value: denom },
        recordsPresent: a.recordsPresent, occurrences: a.occurrences, nullCount: a.nullCount, emptyCount: a.emptyCount,
        missingCount: Math.max(0, denom - presence),
        types: a.types, distinct,
        uniqueness: a.nonNull ? distinct.value / a.nonNull : null,
        topValues: null, formats: a.formats, sensitive: a.sensitive, ...(a.sensitive ? { sensitiveReason: a.sensitiveValues > 0 ? "values" as const : "name" as const } : {}),
        ...(a.arr ? { arrayLength: a.arr } : {}),
      };
      if (a.sensitive) p.topValuesNote = "masked: sensitive field";
      else if (!a.counts) p.topValuesNote = `not shown: more than ${VALUE_COUNT_LIMIT} distinct values`;
      else p.topValues = [...a.counts.entries()].sort((x, y) => y[1] - x[1]).slice(0, 10).map(([value, count]) => ({ value: value.length > 80 ? `${value.slice(0, 80)}…` : value, count }));
      if (!a.sensitive) {
        if (a.minText !== undefined) { p.min = a.minText; p.max = a.maxText; }
        else if (a.min !== undefined) { p.min = a.min.slice(0, 60); p.max = a.max!.slice(0, 60); }
      }
      const scalar = a.nonNull > 0 && Object.keys(a.types).every((t) => ["string", "integer", "number", "null"].includes(t));
      const populated = denom ? a.nonNull / denom : 0;
      if (scalar && populated >= 0.95 && (p.uniqueness ?? 0) >= 0.99 && distinct.value > 1)
        p.identifierCandidate = inArray ? "unique across array elements" : "unique per record";
      else if (scalar && /(^|[._])(id|sku|guid|code|number|no|ref|reference|barcode|alias|name)$/i.test(path.replace(/\[\]/g, "")) && (p.uniqueness ?? 0) >= 0.5)
        p.identifierCandidate = `identifier-like name; ${Math.round(populated * 100)}% populated, uniqueness ${(p.uniqueness ?? 0).toFixed(2)}`;
      return p;
    });
    // Hashed value samples of identifier-like paths, for cross-dataset relationship hints. No raw values stored.
    const idSamples = Object.fromEntries(paths.filter((p) => p.identifierCandidate && !p.sensitive).map((p) => [p.path, [...accs.get(p.path)!.idHashes]]));
    const previous = (await tx.query("select paths from research.field_profiles where dataset_id = $1 order by created_at desc limit 1", [datasetId])).rows[0];
    const schemaDiff = previous ? diffSchemas(previous.paths.fields ?? previous.paths, paths) : null;
    const relationships = await relationshipHints(tx, ds.tenant_id, datasetId, idSamples);
    const coverage = n < total ? "sample" : "full";
    const marker = { total_records: total, last_complete_run_id: ds.last_complete_run_id, last_version_at: ds.last_version_at, states };
    const row = (await tx.query(
      `insert into research.field_profiles(tenant_id, dataset_id, coverage, records_scanned, total_records, dataset_marker, paths, schema_diff, duration_ms, created_by, supporting_observations)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id, created_at`,
      [ds.tenant_id, datasetId, coverage, n, total, JSON.stringify(marker), JSON.stringify({ fields: paths, idSamples, relationships }), schemaDiff && JSON.stringify(schemaDiff), Date.now() - started, actor, JSON.stringify(evidence)],
    )).rows[0];
    await audit(tx, actor, ds.tenant_id, "profile_computed", datasetId, { coverage, records: n });
    return { id: row.id, createdAt: row.created_at, coverage, recordsScanned: n, totalRecords: total, fields: paths, relationships, schemaDiff, durationMs: Date.now() - started };
  }, "research_app", "repeatable read"); // one snapshot: counts and payloads agree even while an import commits pages
}

function diffSchemas(before: PathProfile[], after: PathProfile[]) {
  const b = new Map(before.map((p) => [p.path, p])), a = new Map(after.map((p) => [p.path, p]));
  const typeKeys = (p: PathProfile) => Object.keys(p.types).filter((t) => t !== "null").sort().join("|");
  return {
    added: [...a.keys()].filter((k) => !b.has(k)),
    removed: [...b.keys()].filter((k) => !a.has(k)),
    typeChanged: [...a.keys()].filter((k) => b.has(k) && typeKeys(a.get(k)!) !== typeKeys(b.get(k)!)).map((k) => ({ path: k, before: b.get(k)!.types, after: a.get(k)!.types })),
  };
}

async function relationshipHints(tx: Tx, tenantId: string, datasetId: string, mine: Record<string, string[]>) {
  const others = (await tx.query(
    `select distinct on (p.dataset_id) p.dataset_id, d.dataset_key, p.paths->'idSamples' as samples from research.field_profiles p join research.datasets d on d.id = p.dataset_id
      where p.tenant_id = $1 and p.dataset_id <> $2 order by p.dataset_id, p.created_at desc`, [tenantId, datasetId])).rows;
  const hints: Array<{ path: string; otherDataset: string; otherDatasetId: string; otherPath: string; overlap: number; basis: string }> = [];
  for (const [path, hashes] of Object.entries(mine)) {
    const set = new Set(hashes);
    for (const o of others) for (const [op, oh] of Object.entries((o.samples ?? {}) as Record<string, string[]>)) {
      const overlap = oh.filter((h) => set.has(h)).length;
      if (overlap >= 3) hints.push({ path, otherDataset: o.dataset_key, otherDatasetId: o.dataset_id, otherPath: op, overlap, basis: `sample overlap of up to ${ID_SAMPLE} exact hashed values per side` });
    }
  }
  return hints.sort((x, y) => y.overlap - x.overlap).slice(0, 50);
}
