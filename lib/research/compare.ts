import { withActor, type Db } from "./db";
import { AccessDenied, ResearchError } from "./contract";
import { canonicalJson, getPath, RawNumber } from "./json";
import { audit } from "./audit";

/**
 * Read-only cross-dataset comparison. Writes only to comparisons/comparison_results.
 * Never edits source payloads, never creates canonical entities, never picks a source of truth.
 * Matches are candidates for research review, not merge decisions.
 */
export const NORMALIZERS = ["trim", "lowercase", "collapse_whitespace", "strip_hash_prefix", "digits_only", "strip_leading_zeros", "decimal_2"] as const;
export type Normalizer = (typeof NORMALIZERS)[number];

export interface CompareSide { datasetId: string; keyPath: string; filter?: { path: string; equals: string } }
export interface CompareConfig {
  left: CompareSide;
  right: CompareSide;
  normalize: Normalizer[];
  fields?: Array<{ left: string; right: string; normalize?: Normalizer[] }>;
}

const MAX_SIDE = 250_000;
const MAX_RESULT_ROWS = 20_000;

function scalarText(v: unknown): string | null {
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
  const ok = (p: string) => typeof p === "string" && /^[A-Za-z0-9_$\-]+(\[\])?(\.[A-Za-z0-9_$\-]+(\[\])?)*$/.test(p) && p.length < 200;
  for (const p of [c.left.keyPath, c.right.keyPath, ...(c.fields ?? []).flatMap((f) => [f.left, f.right]), c.left.filter?.path, c.right.filter?.path].filter(Boolean) as string[])
    if (!ok(p)) throw new ResearchError(`invalid field path ${p}`, "invalid", 422);
  if ((c.fields?.length ?? 0) > 20) throw new ResearchError("at most 20 compared fields", "invalid", 422);
}

export async function runComparison(db: Db, actor: string, config: CompareConfig) {
  validate(config);
  const started = Date.now();
  return withActor(db, actor, async (tx) => {
    const sides = (await tx.query(
      `select d.id, d.tenant_id, d.dataset_key, d.last_complete_run_id, c.provider, c.external_account_id,
              (select count(*) from research.source_records r where r.dataset_id = d.id) as total,
              (select max(v.first_observed_at) from research.record_versions v join research.source_records r on r.id = v.record_id where r.dataset_id = d.id) as last_version_at
         from research.datasets d join research.connections c on c.id = d.connection_id where d.id = any($1::uuid[])`,
      [[config.left.datasetId, config.right.datasetId]])).rows;
    const L = sides.find((s) => s.id === config.left.datasetId), R = sides.find((s) => s.id === config.right.datasetId);
    if (!L || !R) throw new AccessDenied();
    // Both sides must belong to the same authorized business.
    if (L.tenant_id !== R.tenant_id) throw new AccessDenied("comparisons are limited to one research tenant");
    for (const s of [L, R]) if (Number(s.total) > MAX_SIDE) throw new ResearchError(`dataset ${s.dataset_key} exceeds the ${MAX_SIDE} record comparison bound`, "too_large", 413);

    const load = async (side: CompareSide) => {
      const index = new Map<string, string[]>();
      const missing: string[] = [];
      const payloads = new Map<string, unknown>();
      let after = "00000000-0000-0000-0000-000000000000";
      for (;;) {
        const rows = (await tx.query(
          `select r.id, v.payload from research.source_records r join research.record_versions v on v.id = r.current_version_id
            where r.dataset_id = $1 and r.id > $2 and r.source_state = 'present' order by r.id limit 2000`, [side.datasetId, after])).rows;
        if (!rows.length) break;
        for (const row of rows) {
          if (side.filter && !getPath(row.payload, side.filter.path).map(scalarText).includes(side.filter.equals)) continue;
          const keys = [...new Set(getPath(row.payload, side.keyPath).map(scalarText).filter((k): k is string => k !== null).map((k) => normalizeValue(k, config.normalize)).filter((k) => k !== ""))];
          if (!keys.length) missing.push(row.id);
          for (const k of keys) (index.get(k) ?? index.set(k, []).get(k)!).push(row.id);
          if (config.fields?.length) payloads.set(row.id, row.payload);
        }
        after = rows.at(-1).id;
      }
      return { index, missing, payloads };
    };
    const left = await load(config.left), right = await load(config.right);

    const rows: Array<{ category: string; key: string | null; l: string[]; r: string[]; disc: unknown }> = [];
    const counts: Record<string, number> = { one_to_one: 0, one_to_many: 0, many_to_one: 0, many_to_many: 0, left_only: 0, right_only: 0, left_missing_key: left.missing.length, right_missing_key: right.missing.length };
    const fieldStats = (config.fields ?? []).map((f) => ({ ...f, compared: 0, equal: 0, different: 0, leftMissing: 0, rightMissing: 0 }));
    const duplicates = { left: 0, right: 0 };
    for (const [k, ids] of left.index) if (ids.length > 1) duplicates.left++;
    for (const [k, ids] of right.index) if (ids.length > 1) duplicates.right++;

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
    for (const id of left.missing) rows.push({ category: "left_missing_key", key: null, l: [id], r: [], disc: null });
    for (const id of right.missing) rows.push({ category: "right_missing_key", key: null, l: [], r: [id], disc: null });

    const leftRecords = new Set([...left.index.values()].flat()).size + left.missing.length;
    const rightRecords = new Set([...right.index.values()].flat()).size + right.missing.length;
    const summary = {
      counts, duplicates,
      coverage: { leftRecords, rightRecords, leftWithKey: leftRecords - left.missing.length, rightWithKey: rightRecords - right.missing.length },
      fields: fieldStats.map(({ left, right, compared, equal, different, leftMissing, rightMissing }) => ({ left, right, compared, equal, different, leftMissing, rightMissing })),
      truncated: rows.length > MAX_RESULT_ROWS,
      note: "Candidate matches for research only. No record was merged, linked or modified.",
    };
    const marker = (s: any) => ({ dataset_key: s.dataset_key, provider: s.provider, account: s.external_account_id, total: Number(s.total), last_complete_run_id: s.last_complete_run_id, last_version_at: s.last_version_at });
    const cmp = (await tx.query(
      `insert into research.comparisons(tenant_id, left_dataset_id, right_dataset_id, config, left_marker, right_marker, summary, duration_ms, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id, created_at`,
      [L.tenant_id, L.id, R.id, JSON.stringify(config), JSON.stringify(marker(L)), JSON.stringify(marker(R)), JSON.stringify(summary), Date.now() - started, actor])).rows[0];
    const kept = rows.slice(0, MAX_RESULT_ROWS);
    for (let i = 0; i < kept.length; i += 2000) {
      const chunk = kept.slice(i, i + 2000).map((r, j) => ({ seq: i + j + 1, category: r.category, match_key: r.key, l: r.l, r: r.r, d: r.disc }));
      await tx.query(
        `insert into research.comparison_results(comparison_id, tenant_id, seq, category, match_key, left_record_ids, right_record_ids, discrepancies)
         select $1, $2, x.seq, x.category, x.match_key, x.l, x.r, x.d from jsonb_to_recordset($3::jsonb) as x(seq int, category text, match_key text, l uuid[], r uuid[], d jsonb)`,
        [cmp.id, L.tenant_id, JSON.stringify(chunk)]);
    }
    await audit(tx, actor, L.tenant_id, "comparison_run", cmp.id, { left: L.dataset_key, right: R.dataset_key });
    return { id: cmp.id, summary, durationMs: Date.now() - started };
  });
}
