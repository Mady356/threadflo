/**
 * Database store for competitor intelligence: the store registry, dated
 * snapshots, evaluation runs and evaluator labels (migration 20261218090000).
 *
 * Server only. Every row describes a public competitor storefront or an
 * evaluation of the pipeline; no merchant records are stored here. Writes are
 * replay-safe: saving the same snapshot, run or label twice is a no-op, and
 * reusing a key for different content is refused.
 */
import { createHash } from "node:crypto";
import { canonicalJSON } from "@/lib/intelligence/external-research/import";
import { agreement, blindSheet, EVAL_SCHEMA, scoreRun, type EvalRun, type Label } from "@/lib/intelligence/competitor/evaluate";
import type { StoreEntry, StoreRegistry } from "@/lib/intelligence/competitor/pipeline";
import { compareSnapshots, SNAPSHOT_SCHEMA, type ChangeReport, type StoreSnapshot } from "@/lib/intelligence/competitor/watch";
import { intelligenceDB, intelligenceLocalDB } from "@/lib/server/intelligence-database";

export class CompetitorStoreError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export const EVIDENCE_CLASSES = ["observed", "synthetic_demo"] as const;
export type EvidenceClass = (typeof EVIDENCE_CLASSES)[number];
export type EvaluatorKind = "human" | "ai";
export type RobotsCheck = { status: "rules" | "none" | "unreadable"; group: string | null; crawl_delay_s: number | null; rules: number; checked_at: string };

const HOST = /^[a-z0-9.-]{3,253}$/;
const KEY = /^[A-Za-z0-9._:-]{1,120}$/;
const EVALUATOR = /^[A-Za-z0-9._ -]{1,80}$/;
const LABELS = ["yes", "borderline", "no"];

const db = () => intelligenceDB() as any;
/** node-pg sends JS arrays as Postgres arrays; jsonb array columns need JSON text locally. */
const jsonb = (v: unknown) => (intelligenceLocalDB() && Array.isArray(v) ? JSON.stringify(v) : v);
/** Local node-pg returns Date objects for timestamptz; Supabase returns ISO text. Match Supabase. */
function plain(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}
const duplicate = (r: { error: unknown }) => (r.error as { code?: string } | null)?.code === "23505";
function checked<T = any>(r: { data: unknown; error: unknown }): T {
  if (r.error) throw new CompetitorStoreError("Competitor intelligence storage is unavailable. Apply migration 20261218090000 and retry.", 503);
  return plain(r.data) as T;
}
const host = (v: unknown) => {
  const h = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (!HOST.test(h)) throw new CompetitorStoreError("Invalid store host");
  return h;
};
const evidence = (v: unknown): EvidenceClass => {
  if (!EVIDENCE_CLASSES.includes(v as EvidenceClass)) throw new CompetitorStoreError("Choose observed or synthetic demo evidence");
  return v as EvidenceClass;
};
const sameInstant = (a: string, b: string) => new Date(a).getTime() === new Date(b).getTime();

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

export type StoredStore = StoreEntry & { robots: RobotsCheck | null; status: "active" | "excluded"; status_reason: string | null; updated_at: string };

function toStore(row: Record<string, any>): StoredStore {
  return {
    host: row.host,
    label: row.label,
    categories: row.categories ?? [],
    ...(row.audience ? { audience: row.audience } : {}),
    ...(row.tiers && Object.keys(row.tiers).length ? { tiers: row.tiers } : {}),
    ...(row.found_via ? { found_via: row.found_via } : {}),
    ...(row.verified ? { verified: row.verified } : {}),
    robots: row.robots ?? null,
    status: row.status,
    status_reason: row.status_reason ?? null,
    updated_at: row.updated_at,
  };
}

/** Add a store or update its registry entry. `verified`, `robots` and status keep their stored value when left out. */
export async function upsertStore(entry: StoreEntry, extra: { robots?: RobotsCheck; status?: "active" | "excluded"; status_reason?: string } = {}): Promise<StoredStore> {
  const h = host(entry.host);
  const label = (entry.label ?? "").trim();
  if (!label || label.length > 200) throw new CompetitorStoreError("Store label is required (200 characters or fewer)");
  if (!Array.isArray(entry.categories) || entry.categories.some((c) => typeof c !== "string")) throw new CompetitorStoreError("Store categories must be a list of names");
  if (extra.status === "excluded" && !extra.status_reason) throw new CompetitorStoreError("An excluded store needs a reason");
  const fields: Record<string, unknown> = {
    label,
    categories: jsonb(entry.categories),
    audience: entry.audience ?? null,
    tiers: entry.tiers ?? {},
    found_via: entry.found_via ?? null,
    ...(entry.verified ? { verified: entry.verified } : {}),
    ...(extra.robots ? { robots: extra.robots } : {}),
    ...(extra.status ? { status: extra.status, status_reason: extra.status === "excluded" ? extra.status_reason : null } : {}),
  };
  const inserted = await db().from("competitor_stores").insert({ host: h, ...fields }).select("*").maybeSingle();
  if (!inserted.error) return toStore(checked(inserted));
  if (!duplicate(inserted)) checked(inserted);
  return toStore(checked(await db().from("competitor_stores").update({ ...fields, updated_at: new Date().toISOString() }).eq("host", h).select("*").maybeSingle()));
}

export async function listStores(opts: { includeExcluded?: boolean } = {}): Promise<StoredStore[]> {
  let q = db().from("competitor_stores").select("*");
  if (!opts.includeExcluded) q = q.eq("status", "active");
  return (checked<Record<string, any>[]>(await q.order("host").limit(1000))).map(toStore);
}

/** The registry in the shape `runPipeline` takes. Excluded stores are never returned. */
export async function registry(): Promise<StoreRegistry> {
  const stores = await listStores();
  return {
    schema: "threadflo.competitor-registry/v1",
    updated_at: stores.reduce((m, s) => (s.updated_at > m ? s.updated_at : m), ""),
    stores: stores.map(({ robots: _r, status: _s, status_reason: _sr, updated_at: _u, ...entry }) => entry),
  };
}

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------

/**
 * Store one observation of a store. The store must already be in the
 * registry. Saving the same snapshot again is a no-op; the same store and
 * time with different content is refused.
 */
export async function saveSnapshot(snap: StoreSnapshot, evidence_class: EvidenceClass): Promise<{ status: "stored" | "already_stored"; id: string }> {
  if (snap?.schema !== SNAPSHOT_SCHEMA) throw new CompetitorStoreError(`Not a store snapshot (${String(snap?.schema)})`);
  const h = host(snap.host);
  evidence(evidence_class);
  if (Number.isNaN(new Date(snap.observed_at).getTime())) throw new CompetitorStoreError("Snapshot has no valid observation time");
  const known = checked(await db().from("competitor_stores").select("host,status").eq("host", h).maybeSingle());
  if (!known) throw new CompetitorStoreError(`Store ${h} is not in the registry`, 404);
  const r = await db()
    .from("competitor_snapshots")
    .insert({
      host: h,
      observed_at: snap.observed_at,
      content_sha: snap.content_sha,
      catalogue_complete: snap.catalogue_complete,
      product_count: snap.products.length,
      failure_count: snap.failures.length,
      evidence_class,
      document: snap,
    })
    .select("id")
    .maybeSingle();
  if (!r.error) return { status: "stored", id: checked(r).id };
  if (!duplicate(r)) checked(r);
  const rows = checked<Record<string, any>[]>(await db().from("competitor_snapshots").select("id,observed_at,content_sha,evidence_class").eq("host", h).order("observed_at"));
  const existing = rows.find((x) => sameInstant(x.observed_at, snap.observed_at));
  if (!existing) throw new CompetitorStoreError("Snapshot could not be stored", 503);
  if (existing.content_sha !== snap.content_sha || existing.evidence_class !== evidence_class) throw new CompetitorStoreError(`A snapshot of ${h} at ${snap.observed_at} is already stored with different content`, 409);
  return { status: "already_stored", id: existing.id };
}

/** Snapshots of one store, oldest first. Synthetic and observed evidence are never mixed. */
export async function snapshotHistory(h: string, evidence_class: EvidenceClass = "observed"): Promise<StoreSnapshot[]> {
  const rows = checked<Record<string, any>[]>(await db().from("competitor_snapshots").select("document").eq("host", host(h)).eq("evidence_class", evidence(evidence_class)).order("observed_at").limit(1000));
  return rows.map((r) => r.document as StoreSnapshot);
}

/** Every consecutive comparison for a store, each confirmed against the one before. */
export async function changeHistory(h: string, evidence_class: EvidenceClass = "observed"): Promise<ChangeReport[]> {
  const snaps = await snapshotHistory(h, evidence_class);
  const out: ChangeReport[] = [];
  for (let i = 1; i < snaps.length; i++) out.push(compareSnapshots(snaps[i - 1], snaps[i], out[out.length - 1]));
  return out;
}

// ---------------------------------------------------------------------------
// Evaluation runs and labels
// ---------------------------------------------------------------------------

export const evalRunSha = (run: EvalRun) => createHash("sha256").update(canonicalJSON(run)).digest("hex");

type RunRow = { id: string; run_key: string; split: string; pipeline_version: string; started_at: string; content_sha: string; anchor_count: number; evidence_class: EvidenceClass; document: EvalRun };

async function runRow(run_key: string): Promise<RunRow> {
  if (!KEY.test(run_key)) throw new CompetitorStoreError("Invalid run key");
  const row = checked<RunRow | null>(await db().from("competitor_eval_runs").select("*").eq("run_key", run_key).maybeSingle());
  if (!row) throw new CompetitorStoreError(`Evaluation run ${run_key} not found`, 404);
  return row;
}

/** Store an evaluation run under a key. Replaying it is a no-op; the same key with different content is refused. */
export async function importEvalRun(run_key: string, run: EvalRun, evidence_class: EvidenceClass): Promise<{ status: "imported" | "already_imported"; id: string }> {
  if (!KEY.test(run_key)) throw new CompetitorStoreError("Invalid run key");
  if (run?.schema !== EVAL_SCHEMA || !Array.isArray(run.records)) throw new CompetitorStoreError(`Not an evaluation run (${String(run?.schema)})`);
  if (!["calibration", "evaluation"].includes(run.split)) throw new CompetitorStoreError("Run split must be calibration or evaluation");
  evidence(evidence_class);
  const content_sha = evalRunSha(run);
  const r = await db()
    .from("competitor_eval_runs")
    .insert({ run_key, split: run.split, pipeline_version: run.pipeline_version, started_at: run.started_at, content_sha, anchor_count: run.records.length, evidence_class, document: run })
    .select("id")
    .maybeSingle();
  if (!r.error) return { status: "imported", id: checked(r).id };
  if (!duplicate(r)) checked(r);
  const existing = await runRow(run_key);
  if (existing.content_sha !== content_sha || existing.evidence_class !== evidence_class) throw new CompetitorStoreError(`Run ${run_key} is already stored with different content`, 409);
  return { status: "already_imported", id: existing.id };
}

export async function evalRun(run_key: string): Promise<{ run: EvalRun; evidence_class: EvidenceClass; content_sha: string }> {
  const row = await runRow(run_key);
  return { run: row.document, evidence_class: row.evidence_class, content_sha: row.content_sha };
}

/** The sheet an evaluator labels from: no pipeline verdicts, candidates shuffled. */
export async function evalSheet(run_key: string) {
  return blindSheet((await runRow(run_key)).document);
}

/**
 * Record one evaluator's labels for a run. Every label must name an item the
 * run contains. A repeated identical label is a no-op; changing a stored
 * label is refused, so the first recorded judgement stays the record.
 */
export async function recordLabels(run_key: string, who: { evaluator: string; kind: EvaluatorKind }, labels: Label[]): Promise<{ added: number; unchanged: number }> {
  const row = await runRow(run_key);
  if (!EVALUATOR.test(who.evaluator ?? "")) throw new CompetitorStoreError("Invalid evaluator name");
  if (who.kind !== "human" && who.kind !== "ai") throw new CompetitorStoreError("Evaluator kind must be human or ai");
  if (!Array.isArray(labels) || !labels.length) throw new CompetitorStoreError("No labels given");
  const items = new Set(row.document.records.flatMap((r) => r.items.map((i) => `${r.anchor.id}|${i.id}`)));
  const seen = new Set<string>();
  for (const l of labels) {
    const k = `${l.anchor}|${l.id}`;
    if (!items.has(k)) throw new CompetitorStoreError(`Label names an item the run does not contain: ${k}`);
    if (!LABELS.includes(l.label)) throw new CompetitorStoreError(`Label for ${k} must be yes, borderline or no`);
    if (seen.has(k)) throw new CompetitorStoreError(`Two labels given for ${k}`);
    seen.add(k);
  }
  const stored = checked<Record<string, any>[]>(await db().from("competitor_eval_labels").select("evaluator_kind,anchor,item_id,label").eq("run_id", row.id).eq("evaluator", who.evaluator).limit(100000));
  if (stored.some((s) => s.evaluator_kind !== who.kind)) throw new CompetitorStoreError(`Evaluator ${who.evaluator} is already recorded as ${stored[0].evaluator_kind}`, 409);
  const have = new Map(stored.map((s) => [`${s.anchor}|${s.item_id}`, s.label as string]));
  const changed = labels.find((l) => have.has(`${l.anchor}|${l.id}`) && have.get(`${l.anchor}|${l.id}`) !== l.label);
  if (changed) throw new CompetitorStoreError(`${who.evaluator} already labelled ${changed.anchor}|${changed.id} differently; stored labels are not rewritten`, 409);
  let added = 0;
  let unchanged = 0;
  for (const l of labels) {
    if (have.has(`${l.anchor}|${l.id}`)) {
      unchanged++;
      continue;
    }
    const r = await db()
      .from("competitor_eval_labels")
      .insert({ run_id: row.id, evaluator: who.evaluator, evaluator_kind: who.kind, anchor: l.anchor, item_id: l.id, label: l.label, reason: l.reason?.slice(0, 1000) ?? null })
      .select("id")
      .maybeSingle();
    if (r.error && !duplicate(r)) checked(r);
    if (r.error) unchanged++;
    else added++;
  }
  return { added, unchanged };
}

/**
 * Scores for a run from the labels stored so far: one entry per evaluator,
 * and agreement for every pair. `human_ground_truth` is false until a human
 * has labelled; AI labels are reported, never presented as ground truth.
 */
export async function evalScores(run_key: string) {
  const row = await runRow(run_key);
  const rows = checked<Record<string, any>[]>(await db().from("competitor_eval_labels").select("evaluator,evaluator_kind,anchor,item_id,label,reason").eq("run_id", row.id).order("evaluator").limit(100000));
  const by = new Map<string, { kind: EvaluatorKind; labels: Label[] }>();
  for (const r of rows) {
    const e = by.get(r.evaluator) ?? { kind: r.evaluator_kind as EvaluatorKind, labels: [] };
    e.labels.push({ anchor: r.anchor, id: r.item_id, label: r.label, ...(r.reason ? { reason: r.reason } : {}) });
    by.set(r.evaluator, e);
  }
  const names = [...by.keys()];
  const total = row.document.records.filter((r) => !r.error).reduce((n, r) => n + r.items.length, 0);
  return {
    run_key,
    split: row.split,
    pipeline_version: row.pipeline_version,
    evidence_class: row.evidence_class,
    items: total,
    human_ground_truth: names.some((n) => by.get(n)!.kind === "human"),
    evaluators: names.map((n) => ({ evaluator: n, kind: by.get(n)!.kind, labelled: by.get(n)!.labels.length, ...scoreRun(row.document, by.get(n)!.labels) })),
    agreement: names.flatMap((a, i) => names.slice(i + 1).map((b) => ({ a, b, ...agreement(by.get(a)!.labels, by.get(b)!.labels) }))),
  };
}
