import { withActor, type Db, type Tx } from "./db";
import { AccessDenied, ResearchError } from "./contract";
import { canonicalJson, getPath, RawNumber } from "./json";
import { isSensitiveValue, isMaskedValue, pathIsSensitive, redactValue, type IdentifierSemantics } from "./sensitive";
export { pathIsSensitive };
import { getAdapter } from "./registry";
import { audit } from "./audit";

/**
 * Read-only cross-dataset comparison. Writes only to comparisons/comparison_results.
 * Never edits source payloads, never creates canonical entities, never picks a source of truth.
 * Matches are candidates for research review, not merge decisions.
 *
 * Reproducibility: both sides are read in one REPEATABLE READ snapshot, every result row keeps the exact
 * version ids compared, and basis "last_complete_run" compares the evidence set of each dataset's last
 * complete scan instead of the moving current state.
 */
export const NORMALIZERS = ["trim", "lowercase", "collapse_whitespace", "strip_hash_prefix", "digits_only", "strip_leading_zeros", "decimal_2"] as const;
export type Normalizer = (typeof NORMALIZERS)[number];

export interface CompareSide { datasetId: string; keyPath: string; filter?: { path: string; equals: string } }
export interface CompareConfig {
  left: CompareSide;
  right: CompareSide;
  normalize: Normalizer[];
  fields?: Array<{ left: string; right: string; normalize?: Normalizer[] }>;
  basis?: "current" | "last_complete_run";
}

const MAX_SIDE = 250_000;
const MAX_RESULT_ROWS = 20_000;
const PATH = /^[A-Za-z0-9_$\-]+(\[\]|\[[A-Za-z0-9_]+=[^\].]{1,80}\])?(\.[A-Za-z0-9_$\-]+(\[\]|\[[A-Za-z0-9_]+=[^\].]{1,80}\])?)*$/;

function scalarText(v: unknown): string | null {
  if (isMaskedValue(v)) return null;
  if (v === null || v === undefined) return null;
  if (v instanceof RawNumber) return v.source;
  if (typeof v === "object") return canonicalJson(v);
  return String(v);
}

export function normalizeValue(v: string, ops: Normalizer[]): string {
  let s = v;
  for (const op of ops) {
    if (op === "trim") s = s.trim();
    else if (op === "lowercase") s = s.toLowerCase();
    else if (op === "collapse_whitespace") s = s.replace(/\s+/g, " ");
    else if (op === "strip_hash_prefix") s = s.replace(/^\s*#/, "");
    else if (op === "digits_only") s = s.replace(/\D/g, "");
    else if (op === "strip_leading_zeros") s = s.replace(/^0+(?=\d)/, "");
    else if (op === "decimal_2") { if (/^-?\d+(\.\d+)?$/.test(s)) { const [i, f = ""] = s.split("."); s = `${i}.${(f + "00").slice(0, 2)}${/[1-9]/.test(f.slice(2)) ? `~${f.slice(2)}` : ""}`; } }
  }
  return s;
}

function validate(c: CompareConfig) {
  for (const n of [...c.normalize, ...(c.fields ?? []).flatMap((f) => f.normalize ?? [])]) if (!NORMALIZERS.includes(n)) throw new ResearchError(`unknown normalizer ${n}`, "invalid", 422);
  for (const p of [c.left.keyPath, c.right.keyPath, ...(c.fields ?? []).flatMap((f) => [f.left, f.right]), c.left.filter?.path, c.right.filter?.path].filter((x) => x !== undefined) as string[])
    if (typeof p !== "string" || p.length >= 200 || !PATH.test(p)) throw new ResearchError(`invalid field path ${String(p).slice(0, 60)}`, "invalid", 422);
  if ((c.fields?.length ?? 0) > 20) throw new ResearchError("at most 20 compared fields", "invalid", 422);
  if (c.basis && !["current", "last_complete_run"].includes(c.basis)) throw new ResearchError("basis must be current or last_complete_run", "invalid", 422);
}

const declaredFor = (provider: string) => { try { return getAdapter(provider).manifest.sensitivePaths; } catch { return []; } };
const identifiersFor = (provider: string): IdentifierSemantics => { try { return getAdapter(provider).manifest.identifierSemantics ?? []; } catch { return []; } };

export async function runComparison(db: Db, actor: string, config: CompareConfig) {
  validate(config);
  const basis = config.basis ?? "current";
  const started = Date.now();
  const snapshot = await withActor(db, actor, async (tx) => {
    const sides = (await tx.query(
      `select d.id, d.tenant_id, d.dataset_key, d.last_complete_run_id, c.provider, c.external_account_id,
              (select count(*) from research.source_records r where r.dataset_id = d.id) as total,
              (select max(v.first_observed_at) from research.record_versions v join research.source_records r on r.id = v.record_id where r.dataset_id = d.id) as last_version_at,
              (select coalesce(array_agg(x.id), '{}') from research.import_runs x where x.dataset_id = d.id and x.status in ('queued','running')) as live_runs
         from research.datasets d join research.connections c on c.id = d.connection_id where d.id = any($1::uuid[])`,
      [[config.left.datasetId, config.right.datasetId]])).rows;
    const L = sides.find((s) => s.id === config.left.datasetId), R = sides.find((s) => s.id === config.right.datasetId);
    if (!L || !R) throw new AccessDenied();
    if (L.tenant_id !== R.tenant_id) throw new AccessDenied("comparisons are limited to one research tenant");
    for (const s of [L, R]) if (Number(s.total) > MAX_SIDE) throw new ResearchError(`dataset ${s.dataset_key} exceeds the ${MAX_SIDE} record comparison bound`, "too_large", 413);
    if (basis === "last_complete_run") for (const s of [L, R]) if (!s.last_complete_run_id) throw new ResearchError(`${s.dataset_key} has no complete scan to compare`, "no_complete_scan", 409);
    const canSensitive = (await tx.query("select research.can($1, 'sensitive') as ok", [L.tenant_id])).rows[0].ok as boolean;
    const dl = declaredFor(L.provider), dr = declaredFor(R.provider);
    const sensitivity = {
      leftKey: pathIsSensitive(config.left.keyPath, dl),
      rightKey: pathIsSensitive(config.right.keyPath, dr),
      fields: (config.fields ?? []).map((f) => pathIsSensitive(f.left, dl) || pathIsSensitive(f.right, dr)),
    };
    // Filtering by a sensitive value is a lookup oracle; it needs the sensitive scope.
    for (const [side, declared, provider] of [[config.left, dl, L.provider], [config.right, dr, R.provider]] as const)
      if (side.filter && !canSensitive && (pathIsSensitive(side.filter.path, declared) || isSensitiveValue(side.filter.equals, side.filter.path, identifiersFor(provider))))
        throw new AccessDenied("Filtering on sensitive fields or values needs the sensitive scope");

    const load = async (side: CompareSide, ds: any) => {
      const index = new Map<string, string[]>();
      const versionOf = new Map<string, string>();
      const observationOf = new Map<string, string | null>();
      const missing: string[] = [];
      const hidden = new Map<string, string>();
      const payloads = new Map<string, unknown>();
      let sensitiveKeys = false;
      let after = "00000000-0000-0000-0000-000000000000";
      for (;;) {
        const rows = (await tx.query(basis === "current"
          ? `select r.id, v.id as vid,
               (select o.id::text from research.record_observations o where o.record_id=r.id and o.version_id=v.id order by o.observed_at desc,o.id desc limit 1) as oid,
               research.version_data(v.id,'payload',$3) as payload from research.source_records r join research.record_versions v on v.id = r.current_version_id
              where r.dataset_id = $1 and r.id > $2 and r.source_state = 'present' order by r.id limit 2000`
          : `select distinct on (r.id) r.id, v.id as vid, o.id::text as oid, research.version_data(v.id,'payload',$4) as payload, v.source_state from research.record_observations o
               join research.source_records r on r.id = o.record_id join research.record_versions v on v.id = o.version_id
              where o.run_id = $3 and r.dataset_id = $1 and r.id > $2 order by r.id, v.version_no desc,o.observed_at desc,o.id desc limit 2000`,
          basis === "current" ? [side.datasetId, after, canSensitive] : [side.datasetId, after, ds.last_complete_run_id, canSensitive])).rows;
        if (!rows.length) break;
        for (const row of rows) {
          after = row.id;
          if (row.source_state && row.source_state !== "present") continue;
          if (side.filter && !getPath(row.payload, side.filter.path).map(scalarText).includes(side.filter.equals)) continue;
          const candidates = getPath(row.payload, side.keyPath);
          const rawKeys = candidates.map(scalarText).filter((k): k is string => k !== null);
          const keys = [...new Set(rawKeys.map((k) => normalizeValue(k, config.normalize)).filter((k) => k !== ""))];
          if (!keys.length) {
            missing.push(row.id);
            const withheld = candidates.find(isMaskedValue);
            if (typeof withheld === "string") hidden.set(row.id, withheld);
          }
          if (rawKeys.some((key) => isSensitiveValue(key, side.keyPath, identifiersFor(ds.provider)))) sensitiveKeys = true;
          for (const k of keys) (index.get(k) ?? index.set(k, []).get(k)!).push(row.id);
          versionOf.set(row.id, row.vid);
          observationOf.set(row.id, row.oid);
          if (config.fields?.length) payloads.set(row.id, row.payload);
        }
      }
      return { index, missing, hidden, payloads, versionOf, observationOf, sensitiveKeys };
    };
    return { L, R, sensitivity, canSensitive, left: await load(config.left, L), right: await load(config.right, R), snapshotAt: new Date().toISOString() };
  }, "research_app", "repeatable read");

  const { L, R, left, right, sensitivity } = snapshot;
  const rows: Array<{ category: string; key: string | null; l: string[]; r: string[]; disc: unknown }> = [];
  const counts: Record<string, number> = { one_to_one: 0, one_to_many: 0, many_to_one: 0, many_to_many: 0, left_only: 0, right_only: 0, left_missing_key: left.missing.length, right_missing_key: right.missing.length };
  const fieldStats = (config.fields ?? []).map((f) => ({ ...f, compared: 0, equal: 0, different: 0, leftMissing: 0, rightMissing: 0 }));
  const duplicates = { left: 0, right: 0 };
  for (const ids of left.index.values()) if (ids.length > 1) duplicates.left++;
  for (const ids of right.index.values()) if (ids.length > 1) duplicates.right++;

  for (const [key, lids] of left.index) {
    const rids = right.index.get(key);
    if (!rids) { counts.left_only++; rows.push({ category: "left_only", key, l: lids, r: [], disc: null }); continue; }
    const category = lids.length === 1 ? (rids.length === 1 ? "one_to_one" : "one_to_many") : rids.length === 1 ? "many_to_one" : "many_to_many";
    counts[category]++;
    let disc: unknown = null;
    if (category === "one_to_one" && fieldStats.length) {
      const lp = left.payloads.get(lids[0]), rp = right.payloads.get(rids[0]);
      const diffs: Array<{ left: string; right: string; leftValue: string | null; rightValue: string | null }> = [];
      for (const f of fieldStats) {
        const ops = f.normalize ?? [];
        const lv = getPath(lp, f.left).map(scalarText).filter((x) => x !== null).map((x) => normalizeValue(x!, ops)).sort().join(" | ") || null;
        const rv = getPath(rp, f.right).map(scalarText).filter((x) => x !== null).map((x) => normalizeValue(x!, ops)).sort().join(" | ") || null;
        f.compared++;
        if (lv === null) f.leftMissing++;
        if (rv === null) f.rightMissing++;
        if (lv === rv) f.equal++;
        else { f.different++; diffs.push({ left: f.left, right: f.right, leftValue: lv, rightValue: rv }); }
      }
      disc = diffs.length ? diffs : null;
    }
    rows.push({ category, key, l: lids, r: rids, disc });
  }
  for (const [key, rids] of right.index) if (!left.index.has(key)) { counts.right_only++; rows.push({ category: "right_only", key, l: [], r: rids, disc: null }); }
  for (const id of left.missing) rows.push({ category: "left_missing_key", key: left.hidden.get(id) ?? null, l: [id], r: [], disc: null });
  for (const id of right.missing) rows.push({ category: "right_missing_key", key: right.hidden.get(id) ?? null, l: [], r: [id], disc: null });

  const leftRecords = left.versionOf.size, rightRecords = right.versionOf.size;
  const summary = {
    counts, duplicates, basis,
    coverage: { leftRecords, rightRecords, leftWithKey: leftRecords - left.missing.length, rightWithKey: rightRecords - right.missing.length },
    fields: fieldStats.map(({ left, right, compared, equal, different, leftMissing, rightMissing }) => ({ left, right, compared, equal, different, leftMissing, rightMissing })),
    sensitivity: { ...sensitivity, keyValuesLookPersonal: left.sensitiveKeys || right.sensitiveKeys },
    snapshot: { at: snapshot.snapshotAt, isolation: "repeatable read", concurrentRuns: [...L.live_runs, ...R.live_runs] },
    truncated: rows.length > MAX_RESULT_ROWS,
    note: "Candidate matches for research only. No record was merged, linked or modified. Each row keeps the exact versions compared.",
  };
  const marker = (s: any) => ({ dataset_key: s.dataset_key, provider: s.provider, account: s.external_account_id, total: Number(s.total), last_complete_run_id: s.last_complete_run_id, last_version_at: s.last_version_at, basis });
  return withActor(db, actor, async (tx) => {
    const cmp = (await tx.query(
      `insert into research.comparisons(tenant_id, left_dataset_id, right_dataset_id, config, left_marker, right_marker, summary, duration_ms, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id, created_at`,
      [L.tenant_id, L.id, R.id, JSON.stringify({ ...config, basis }), JSON.stringify(marker(L)), JSON.stringify(marker(R)), JSON.stringify(summary), Date.now() - started, actor])).rows[0];
    const kept = rows.slice(0, MAX_RESULT_ROWS);
    for (let i = 0; i < kept.length; i += 2000) {
      const chunk = kept.slice(i, i + 2000).map((r, j) => ({ seq: i + j + 1, category: r.category, match_key: r.key, l: r.l, r: r.r, lv: r.l.map((id) => left.versionOf.get(id)), rv: r.r.map((id) => right.versionOf.get(id)), lo: r.l.map((id) => left.observationOf.get(id) ?? null), ro: r.r.map((id) => right.observationOf.get(id) ?? null), d: r.disc }));
      await tx.query(
        `insert into research.comparison_results(comparison_id, tenant_id, seq, category, match_key, left_record_ids, right_record_ids, left_version_ids, right_version_ids, left_observation_ids, right_observation_ids, discrepancies)
         select $1, $2, x.seq, x.category, x.match_key, x.l, x.r, x.lv, x.rv, x.lo, x.ro, x.d from jsonb_to_recordset($3::jsonb) as x(seq int, category text, match_key text, l uuid[], r uuid[], lv uuid[], rv uuid[], lo bigint[], ro bigint[], d jsonb)`,
        [cmp.id, L.tenant_id, JSON.stringify(chunk)]);
    }
    await audit(tx, actor, L.tenant_id, "comparison_run", cmp.id, { left: L.dataset_key, right: R.dataset_key, basis });
    return { id: cmp.id, summary, durationMs: Date.now() - started };
  });
}

/** Read-time redaction for researchers without the sensitive scope: keys, discrepancy values and filter values. */
export function redactComparison(cmp: any, rows: any[], canSensitive: boolean) {
  if (canSensitive) return { comparison: cmp, rows };
  const sens = cmp.summary?.sensitivity ?? { leftKey: true, rightKey: true, fields: [] };
  const keySensitive = !!(sens.leftKey || sens.rightKey || sens.keyValuesLookPersonal);
  const leftIds = identifiersFor(cmp.left_marker?.provider), rightIds = identifiersFor(cmp.right_marker?.provider);
  const fieldSens = (d: any) => {
    const i = (cmp.config.fields ?? []).findIndex((f: any) => f.left === d.left && f.right === d.right);
    return i < 0 ? true : !!sens.fields?.[i];
  };
  const maskFilter = (side: any) => side?.filter ? { ...side, filter: { ...side.filter, equals: redactValue(side.filter.equals, true) } } : side;
  return {
    comparison: { ...cmp, config: { ...cmp.config, left: maskFilter(cmp.config.left), right: maskFilter(cmp.config.right) } },
    rows: rows.map((r) => ({
      ...r,
      match_key: redactValue(r.match_key, keySensitive, cmp.config.left.keyPath, leftIds),
      discrepancies: Array.isArray(r.discrepancies) ? r.discrepancies.map((d: any) => ({ ...d, leftValue: redactValue(d.leftValue, fieldSens(d), d.left, leftIds), rightValue: redactValue(d.rightValue, fieldSens(d), d.right, rightIds) })) : r.discrepancies,
    })),
  };
}

export async function canSeeSensitive(tx: Tx, tenantId: string) {
  return (await tx.query("select research.can($1, 'sensitive') as ok", [tenantId])).rows[0].ok as boolean;
}
