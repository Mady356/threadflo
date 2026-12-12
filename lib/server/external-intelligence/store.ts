import { intelligenceDB, intelligenceLocalDB } from "@/lib/server/intelligence-database";
import {
  EVIDENCE_CLASSES,
  VERDICTS,
  type EvidenceClass,
  type Investigation,
  type ProductScope,
  type Review,
  type ReviewedFinding,
  type StoredRun,
  type Verdict,
} from "@/lib/intelligence/external-research/contracts";
import { contentSha, parseRunFile } from "@/lib/intelligence/external-research/import";
import { analyse, compareSources, type Analysis, type SourceRow } from "@/lib/intelligence/external-research/rules";
import type { Operator } from "./access";

export class ExternalIntelligenceError extends Error {
  constructor(message: string, public status = 400, public details?: string[]) {
    super(message);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function id(value: unknown, what = "record"): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new ExternalIntelligenceError(`Invalid ${what} identifier`, 400);
  return value.toLowerCase();
}
function checked<T = any>(r: { data: unknown; error: unknown }): T {
  if (r.error) {
    const code = (r.error as { code?: string }).code;
    throw new ExternalIntelligenceError(code === "23505" ? "Duplicate" : "External Intelligence storage is unavailable. Apply migration 20261211080000 and retry.", code === "23505" ? 409 : 503);
  }
  return plain(r.data) as T;
}
/** Local node-pg returns Date objects for timestamptz; Supabase returns ISO text. Match Supabase. */
function plain(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}
const db = () => intelligenceDB() as any;
/** node-pg sends JS arrays as Postgres arrays; jsonb array columns need JSON text locally. */
const jsonb = (v: unknown) => (intelligenceLocalDB() && Array.isArray(v) ? JSON.stringify(v) : v);
const text = (v: unknown, max: number, what: string, required = true) => {
  const t = typeof v === "string" ? v.trim() : "";
  if (!t && required) throw new ExternalIntelligenceError(`${what} is required`);
  if (t.length > max) throw new ExternalIntelligenceError(`${what} must be ${max} characters or fewer`);
  return t || null;
};

export async function listMerchants(): Promise<{ id: string; name: string }[]> {
  return checked(await db().from("businesses").select("id,name").order("name").limit(200));
}

function scopeList(raw: unknown): ProductScope[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 20) throw new ExternalIntelligenceError("Product scope must be a list of up to 20 products");
  return raw.map((p, i) => {
    if (typeof p === "string") return { label: text(p, 200, `Product ${i + 1}`)! };
    if (typeof p !== "object" || !p) throw new ExternalIntelligenceError(`Product ${i + 1} is invalid`);
    const o = p as Record<string, unknown>;
    const url = text(o.url, 2000, `Product ${i + 1} link`, false);
    if (url && !/^https?:\/\//.test(url)) throw new ExternalIntelligenceError(`Product ${i + 1} link must be http(s)`);
    return { label: text(o.label, 200, `Product ${i + 1} name`)!, ...(url ? { url } : {}), ...(o.sku ? { sku: text(o.sku, 80, `Product ${i + 1} SKU`)! } : {}) };
  });
}

export async function createInvestigation(op: Operator, input: Record<string, unknown>): Promise<Investigation> {
  const business_id = id(input.business_id, "merchant");
  const merchant = checked(await db().from("businesses").select("id,name").eq("id", business_id).maybeSingle());
  if (!merchant) throw new ExternalIntelligenceError("Merchant not found", 404);
  const evidence_class = input.evidence_class as EvidenceClass;
  if (!EVIDENCE_CLASSES.includes(evidence_class)) throw new ExternalIntelligenceError("Choose observed or synthetic demo evidence");
  return checked(
    await db()
      .from("external_intelligence_investigations")
      .insert({
        business_id,
        merchant_label: text(input.merchant_label, 200, "Merchant label", false) || merchant.name || "Merchant",
        decision: text(input.decision, 500, "Decision question")!,
        product_scope: jsonb(scopeList(input.product_scope)),
        evidence_class,
        created_by: op.userId,
      })
      .select("*")
      .single(),
  );
}

export async function listInvestigations(businessId?: string): Promise<Investigation[]> {
  let q = db().from("external_intelligence_investigations").select("*");
  if (businessId) q = q.eq("business_id", id(businessId, "merchant"));
  return checked(await q.order("created_at", { ascending: false }).limit(100));
}

async function investigation(investigationId: string): Promise<Investigation> {
  const row = checked(await db().from("external_intelligence_investigations").select("*").eq("id", id(investigationId, "investigation")).maybeSingle());
  if (!row) throw new ExternalIntelligenceError("Investigation not found", 404);
  return row;
}

async function runs(inv: Investigation): Promise<StoredRun[]> {
  const rows: { run_key: string; content_sha: string; document: StoredRun; imported_at: string }[] = checked(
    await db().from("external_intelligence_runs").select("run_key,content_sha,document,imported_at").eq("investigation_id", inv.id).eq("business_id", inv.business_id).order("imported_at"),
  );
  return rows.map((r) => ({ ...r.document, run_key: r.run_key, content_sha: r.content_sha, imported_at: r.imported_at }));
}

async function reviews(inv: Investigation): Promise<Review[]> {
  return checked(await db().from("external_intelligence_reviews").select("*").eq("investigation_id", inv.id).eq("business_id", inv.business_id).order("created_at", { ascending: false }).limit(200));
}

export type ImportResult = { status: "imported" | "already_imported"; run_key: string; evidence: number };

/**
 * Import a researcher's structured run file. Replaying the same run is a no-op;
 * reusing a run id for different content is refused, so counts never inflate.
 */
export async function importRun(op: Operator, investigationId: string, file: unknown): Promise<ImportResult> {
  const inv = await investigation(investigationId);
  let parsed;
  try {
    parsed = parseRunFile(file);
  } catch (e) {
    const problems = (e as { problems?: string[] }).problems;
    throw new ExternalIntelligenceError(e instanceof Error ? e.message : "Run file rejected", 422, problems);
  }
  if (parsed.evidence_class !== inv.evidence_class)
    throw new ExternalIntelligenceError(
      parsed.evidence_class === "synthetic_demo" ? "This file holds synthetic demo evidence. Import it into a synthetic demo investigation." : "This file holds observed evidence. It cannot be mixed into a synthetic demo investigation.",
      409,
    );
  const sha = contentSha(parsed);
  const existing = async () => checked(await db().from("external_intelligence_runs").select("content_sha").eq("investigation_id", inv.id).eq("run_key", parsed.run.id).maybeSingle());
  const same = (row: { content_sha: string } | null): ImportResult | null => {
    if (!row) return null;
    if (row.content_sha !== sha) throw new ExternalIntelligenceError(`Run "${parsed.run.id}" was already imported with different content. Give the new run its own id.`, 409);
    return { status: "already_imported", run_key: parsed.run.id, evidence: parsed.evidence.length };
  };
  const prior = same(await existing());
  if (prior) return prior;
  try {
    checked(await db().from("external_intelligence_runs").insert({ investigation_id: inv.id, business_id: inv.business_id, run_key: parsed.run.id, content_sha: sha, document: parsed, imported_by: op.userId }).select("id").single());
  } catch (e) {
    // A concurrent replay won the unique key: resolve as a replay, not a second run.
    if (e instanceof ExternalIntelligenceError && e.status === 409) {
      const raced = same(await existing());
      if (raced) return raced;
    }
    throw e;
  }
  return { status: "imported", run_key: parsed.run.id, evidence: parsed.evidence.length };
}

export type InvestigationView = {
  investigation: Investigation;
  runs: { run_key: string; collected_at: string; method: string; researcher: string | null; imported_at: string; evidence: number }[];
  analysis: Analysis;
  sources: SourceRow[];
  reviews: Review[];
  current: Review[];
};

function currentReviews(all: Review[]) {
  const seen = new Set<string>();
  return all.filter((r) => {
    const k = r.theme ?? "";
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export async function investigationView(investigationId: string): Promise<InvestigationView> {
  const inv = await investigation(investigationId);
  const [rs, rv] = await Promise.all([runs(inv), reviews(inv)]);
  return {
    investigation: inv,
    runs: rs.map((r) => ({ run_key: r.run_key, collected_at: r.run.collected_at, method: r.run.method, researcher: r.run.researcher, imported_at: r.imported_at, evidence: r.evidence.length })),
    analysis: analyse(inv.evidence_class, rs),
    sources: compareSources(rs),
    reviews: rv,
    current: currentReviews(rv),
  };
}

export async function recordReview(op: Operator, investigationId: string, input: Record<string, unknown>): Promise<Review> {
  const inv = await investigation(investigationId);
  const verdict = input.verdict as Verdict;
  if (!VERDICTS.includes(verdict)) throw new ExternalIntelligenceError("Choose investigate, propose a test, or dismiss");
  const reason = text(input.reason, 2000, "Reason")!;
  if (reason.length < 3) throw new ExternalIntelligenceError("Give a reason");
  const rs = await runs(inv);
  const analysis = analyse(inv.evidence_class, rs);
  const theme = input.theme === null || input.theme === undefined || input.theme === "" ? null : String(input.theme);
  const themed = theme ? analysis.themes.find((t) => t.theme === theme) : null;
  if (theme && !themed) throw new ExternalIntelligenceError("That theme is not part of this investigation", 404);
  const proposed_measure = text(input.proposed_measure, 500, "Outcome measure", verdict === "propose_test");
  const comparison = text(input.comparison, 500, "Comparison", false);
  if (verdict === "propose_test" && !themed) throw new ExternalIntelligenceError("Choose the theme the test is for");
  return checked(
    await db()
      .from("external_intelligence_reviews")
      .insert({
        investigation_id: inv.id,
        business_id: inv.business_id,
        theme,
        verdict,
        reason,
        proposed_measure: verdict === "propose_test" ? proposed_measure : null,
        comparison: verdict === "propose_test" ? comparison : null,
        analysis_outcome: themed ? themed.outcome : analysis.overall.outcome,
        reviewer: op.userId,
      })
      .select("*")
      .single(),
  );
}

/**
 * Read interface for other Threadflo agents: the founder-reviewed findings for
 * one merchant. Unreviewed analysis is never exposed here. It carries evidence
 * references and limitations, never listing copy: Storefront & Conversion owns
 * any listing-change preview.
 */
export async function reviewedFindings(businessId: string): Promise<ReviewedFinding[]> {
  const merchant = id(businessId, "merchant");
  const out: ReviewedFinding[] = [];
  for (const inv of await listInvestigations(merchant)) {
    if (inv.business_id !== merchant) continue;
    const view = await investigationView(inv.id);
    for (const r of view.current) {
      const t = r.theme ? view.analysis.themes.find((x) => x.theme === r.theme) : null;
      const refs = t ? [...[...t.buyerVoices, ...t.contraryVoices].flatMap((v) => v.clusters.map((c) => c.representative)), ...t.competitorGap.items] : [];
      out.push({
        merchant: { business_id: inv.business_id, label: inv.merchant_label },
        investigation_id: inv.id,
        decision: inv.decision,
        evidence_class: inv.evidence_class,
        finding: { theme: r.theme, verdict: r.verdict, reason: r.reason, rule_outcome: r.analysis_outcome, basis: t?.basis ?? "none", reviewed_at: r.created_at },
        evidence: refs.map((x) => ({ run: x.run, item: x.item.id, url: x.item.url, source: x.item.source, evidence_type: x.item.evidence_type, collected_at: x.item.collected_at, published_at: x.item.published_at })),
        limitations: [...(t ? t.reasons : []), ...view.analysis.limitations],
        proposed_measure: r.proposed_measure ? { measure: r.proposed_measure, comparison: r.comparison } : null,
        commercial_impact: "unmeasured",
      });
    }
  }
  return out;
}
