import { AuthError } from "./auth";
import type { OperationalActor } from "./operational/authz";
import { checked, db, scope, uuid } from "./intelligence-workspace";
import { calculateReport } from "./intelligence-reports";
import {
  INSIGHT_RULES,
  SEVERITY_ORDER,
  insightsFromReport,
  type InsightRule,
} from "@/lib/intelligence/insights";
import { noteEngagement } from "@/lib/observability/hooks";
import { buildDecisionEvent, buildEngagementEvent, type EngagementKind, type EngagementSurface } from "@/lib/living-map/measurement";

/**
 * Deterministic insight service. Evaluation reuses the shared report
 * calculation, runs only when a rule's result is older than its TTL, and never
 * calls a model. Resolved conditions retire; coverage failures leave the last
 * known state untouched rather than pretending a problem disappeared.
 */
const ttlSeconds = () =>
  Math.min(86400, Math.max(60, Number(process.env.INTELLIGENCE_INSIGHT_TTL_SECONDS) || 900));

async function allowed(actor: OperationalActor, entity: string, rule: InsightRule) {
  try {
    for (const domain of rule.domains) await scope(actor, entity, domain);
    return true;
  } catch (e) {
    if (e instanceof AuthError && e.status === 403) return false;
    throw e;
  }
}
async function claim(actor: OperationalActor, entity: string, rule: InsightRule, force: boolean) {
  const key = { business_id: actor.businessId, entity_id: entity, rule: rule.id };
  const now = new Date();
  const existing = (checked as (r: unknown) => any)(
    await db().from("intelligence_insight_evaluations").select("*").eq("business_id", key.business_id).eq("entity_id", entity).eq("rule", rule.id).maybeSingle(),
  );
  if (
    !force &&
    existing?.evaluated_at &&
    existing.rule_version === rule.version &&
    Date.parse(existing.evaluated_at) > now.getTime() - ttlSeconds() * 1000
  )
    return false;
  if (!existing) {
    const inserted = await db().from("intelligence_insight_evaluations").insert({ ...key, rule_version: rule.version, outcome: "pending" });
    if (inserted.error && inserted.error.code !== "23505") checked(inserted);
  }
  const until = new Date(now.getTime() + 60000).toISOString();
  // Two attempts emulate "claimed_until is null or expired" without a broader query surface.
  for (const free of [null, now.toISOString()]) {
    let q = db().from("intelligence_insight_evaluations").update({ claimed_until: until }).eq("business_id", key.business_id).eq("entity_id", entity).eq("rule", rule.id);
    q = free === null ? q.is("claimed_until", null) : q.lt("claimed_until", free);
    const won = (checked as (r: unknown) => any[])(await q.select("rule"));
    if (won.length) return true;
  }
  return false;
}
async function reconcile(actor: OperationalActor, entity: string, rule: InsightRule, candidates: ReturnType<typeof insightsFromReport>) {
  const existing = (checked as (r: unknown) => any[])(
    await db().from("intelligence_insights").select("*").eq("business_id", actor.businessId).eq("entity_id", entity).eq("rule", rule.id),
  );
  const now = new Date().toISOString();
  for (const c of candidates) {
    const prior = existing.find((e) => e.fingerprint === c.fingerprint);
    const fields = {
      rule_version: rule.version,
      subject_kind: c.subjectKind,
      subject_id: c.subjectId,
      domains: rule.domains,
      severity: c.severity,
      title: c.title,
      summary: c.summary,
      next_step: c.nextStep,
      evidence: c.evidence,
      coverage: { warnings: c.coverage },
      last_detected_at: now,
    };
    if (prior)
      checked(
        await db()
          .from("intelligence_insights")
          .update(
            prior.status === "resolved"
              ? { ...fields, status: "open", resolved_at: null, first_detected_at: now, occurrence: prior.occurrence + 1 }
              : fields,
          )
          .eq("id", prior.id),
      );
    else {
      const inserted = await db().from("intelligence_insights").insert({ business_id: actor.businessId, entity_id: entity, rule: rule.id, fingerprint: c.fingerprint, ...fields });
      if (inserted.error && inserted.error.code !== "23505") checked(inserted);
    }
  }
  for (const e of existing)
    if (e.status === "open" && !candidates.some((c) => c.fingerprint === e.fingerprint))
      checked(await db().from("intelligence_insights").update({ status: "resolved", resolved_at: now }).eq("id", e.id).eq("status", "open"));
}
export async function evaluateInsights(actor: OperationalActor, entity: string, force = false) {
  const outcomes: { rule: string; outcome: string; detail?: string; durationMs: number }[] = [];
  for (const rule of INSIGHT_RULES.filter((r) => r.enabled)) {
    if (!(await allowed(actor, entity, rule))) continue;
    if (!(await claim(actor, entity, rule, force))) continue;
    const started = Date.now();
    let outcome = "ok",
      detail: string | null = null;
    try {
      const report = await calculateReport(actor, entity, rule.definition);
      await reconcile(actor, entity, rule, insightsFromReport(rule, report));
    } catch (e) {
      // Missing coverage is not "no problem": keep previous insights, record why.
      outcome = e instanceof AuthError && e.status === 422 ? "coverage_failed" : "error";
      detail = outcome === "coverage_failed" ? (e as Error).message.slice(0, 300) : "Evaluation failed; previous results kept.";
      if (outcome === "error") console.error("[intelligence] insight evaluation failed", { rule: rule.id, error: e instanceof Error ? e.name : "unknown" });
    }
    checked(
      await db()
        .from("intelligence_insight_evaluations")
        .update({ evaluated_at: new Date().toISOString(), outcome, detail, claimed_until: null, rule_version: rule.version })
        .eq("business_id", actor.businessId)
        .eq("entity_id", entity)
        .eq("rule", rule.id),
    );
    outcomes.push({ rule: rule.id, outcome, ...(detail ? { detail } : {}), durationMs: Date.now() - started });
  }
  return outcomes;
}
export type InsightView = {
  id: string;
  rule: string;
  ruleVersion: string;
  severity: "info" | "review" | "attention";
  title: string;
  summary: string;
  nextStep: string;
  evidence: any;
  coverage: string[];
  firstDetectedAt: string;
  lastDetectedAt: string;
  condition: string;
};
/** Open insights this user may see. Every rule domain is re-authorised; no counts leak for hidden rules. */
export async function listInsights(actor: OperationalActor, entity: string, options: { evaluate?: boolean; force?: boolean } = {}) {
  await scope(actor, entity, "business");
  const evaluation = options.evaluate === false ? [] : await evaluateInsights(actor, entity, options.force);
  const visibleRules: InsightRule[] = [];
  for (const rule of INSIGHT_RULES.filter((r) => r.enabled)) if (await allowed(actor, entity, rule)) visibleRules.push(rule);
  if (!visibleRules.length) return { insights: [] as InsightView[], coverage: [], disabled: INSIGHT_RULES.filter((r) => !r.enabled).map((r) => ({ title: r.title, blocker: r.blocker })), evaluation };
  const [rows, states, evaluations] = await Promise.all([
    db().from("intelligence_insights").select("*").eq("business_id", actor.businessId).eq("entity_id", entity).eq("status", "open").in("rule", visibleRules.map((r) => r.id)).limit(200),
    db().from("intelligence_insight_states").select("*").eq("user_id", actor.userId).limit(1000),
    db().from("intelligence_insight_evaluations").select("rule,outcome,detail,evaluated_at").eq("business_id", actor.businessId).eq("entity_id", entity).in("rule", visibleRules.map((r) => r.id)),
  ]);
  const now = Date.now();
  const hidden = new Set(
    (checked as (r: unknown) => any[])(states)
      .filter((s) => s.state === "dismissed" || (s.state === "snoozed" && s.until && Date.parse(s.until) > now))
      .map((s) => `${s.insight_id}:${s.occurrence}`),
  );
  const insights = (checked as (r: unknown) => any[])(rows)
    .filter((r) => !hidden.has(`${r.id}:${r.occurrence}`))
    .map(
      (r): InsightView => ({
        id: r.id,
        rule: r.rule,
        ruleVersion: r.rule_version,
        severity: r.severity,
        title: r.title,
        summary: r.summary,
        nextStep: r.next_step,
        evidence: r.evidence,
        coverage: r.coverage?.warnings || [],
        firstDetectedAt: new Date(r.first_detected_at).toISOString(),
        lastDetectedAt: new Date(r.last_detected_at).toISOString(),
        condition: visibleRules.find((v) => v.id === r.rule)?.condition || "",
      }),
    )
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.lastDetectedAt.localeCompare(a.lastDetectedAt));
  const coverage = (checked as (r: unknown) => any[])(evaluations)
    .filter((e) => e.outcome === "coverage_failed" || e.outcome === "error")
    .map((e) => ({ title: visibleRules.find((r) => r.id === e.rule)?.title || e.rule, detail: e.detail || "Not evaluated", evaluatedAt: e.evaluated_at ? new Date(e.evaluated_at).toISOString() : null }));
  return {
    insights,
    coverage,
    disabled: INSIGHT_RULES.filter((r) => !r.enabled).map((r) => ({ title: r.title, blocker: r.blocker })),
    evaluation,
  };
}
/** The insight row, only when this user may see its rule in this branch. */
async function visibleInsight(actor: OperationalActor, entity: string, id: string) {
  const row = (checked as (r: unknown) => any)(
    await db().from("intelligence_insights").select("*").eq("id", uuid(id)).eq("business_id", actor.businessId).eq("entity_id", entity).maybeSingle(),
  );
  if (!row) throw new AuthError("Insight not found", 404);
  const rule = INSIGHT_RULES.find((r) => r.id === row.rule);
  if (!rule || !(await allowed(actor, entity, rule))) throw new AuthError("Insight not found", 404);
  return row;
}
const insightRef = (row: any) => ({ id: row.id, businessId: row.business_id, occurrence: row.occurrence, rule: row.rule, ruleVersion: row.rule_version });
/** Display or open reported by the client, after the same visibility check as a dismiss. */
export async function noteInsightEngagement(actor: OperationalActor, entity: string, id: string, kind: EngagementKind, surface: EngagementSurface) {
  const row = await visibleInsight(actor, entity, id);
  await noteEngagement(buildEngagementEvent(actor, insightRef(row), kind, surface));
  return { accepted: true };
}
export async function setInsightState(actor: OperationalActor, entity: string, id: string, state: "dismissed" | "snoozed" | "clear", days = 7) {
  const row = await visibleInsight(actor, entity, id);
  checked(await db().from("intelligence_insight_states").delete().eq("insight_id", row.id).eq("user_id", actor.userId));
  if (state === "clear") return { cleared: true };
  if (state === "snoozed" && (!Number.isInteger(days) || days < 1 || days > 90)) throw new AuthError("Snooze for 1–90 days", 400);
  checked(
    await db().from("intelligence_insight_states").insert({
      insight_id: row.id,
      user_id: actor.userId,
      occurrence: row.occurrence,
      state,
      until: state === "snoozed" ? new Date(Date.now() + days * 86400000).toISOString() : null,
      updated_at: new Date().toISOString(),
    }),
  );
  await noteEngagement(buildDecisionEvent(actor, insightRef(row), state));
  return { state };
}
