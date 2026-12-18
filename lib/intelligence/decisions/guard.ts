/**
 * Structural rules every decision investigation must pass before it is shown.
 * They encode the evidence boundaries, not the business answer:
 *
 * - every one of the twelve sections is present;
 * - internal and external facts stay on their own sides with honest labels;
 * - a competitor observation is never customer demand, and a demand claim
 *   cannot rest on competitor or area evidence;
 * - calculations only cite facts or earlier calculations that exist;
 * - confidence cannot be high while blocking information is missing or an
 *   input is stale;
 * - actions are reversible, unexecuted and need the owner.
 */
import type { Basis, DecisionCase, Fact, Freshness, Provenance } from "./contracts";

const EXTERNAL_PROVENANCE: Provenance[] = ["observed_public_listing", "official_public_statistic", "synthetic_external"];
const PROVENANCE_BASIS: Record<Provenance, Basis[]> = {
  synthetic_internal: ["customer_demand", "customer_behaviour", "operations", "financial", "presentation"],
  observed_public_listing: ["competitive_observation"],
  official_public_statistic: ["public_context"],
  synthetic_external: ["competitive_observation", "public_context"],
};
const DEMAND_BASES: Basis[] = ["customer_demand", "customer_behaviour"];

export function checkCase(c: DecisionCase): string[] {
  const p: string[] = [];
  const facts = [...c.internal_facts, ...c.external_facts];
  const ids = new Map<string, Fact>();
  for (const f of facts) {
    if (ids.has(f.id)) p.push(`duplicate fact id ${f.id}`);
    ids.set(f.id, f);
  }
  // 1. Sections
  if (!c.question.trim()) p.push("missing commercial question");
  if (!c.internal_facts.length) p.push("no internal facts");
  if (!c.external_facts.length && !c.missing.some((m) => /external|competitor|public|market/i.test(m.what)))
    p.push("no external facts and no missing-information entry explaining why");
  if (!c.calculations.length) p.push("no calculations");
  if (!c.assumptions.length) p.push("no assumptions");
  if (c.explanations.length < 2) p.push("fewer than two competing explanations");
  if (!c.missing.length) p.push("no missing information listed");
  if (!c.confidence.reasons.length || !c.confidence.uncertainty.trim()) p.push("confidence without reasons or uncertainty");
  if (!c.evaluation.method || !c.evaluation.success_rule) p.push("no outcome evaluation");
  if (c.answer.status !== "insufficient" && (!c.action || !c.expected_outcome)) p.push("an answer without a suggested action and expected outcome");
  // 2. Sides and labels
  for (const f of c.internal_facts) {
    if (f.side !== "internal") p.push(`${f.id}: listed as internal but side=${f.side}`);
    if (EXTERNAL_PROVENANCE.includes(f.provenance)) p.push(`${f.id}: external provenance in internal facts`);
  }
  for (const f of c.external_facts) {
    if (f.side !== "external") p.push(`${f.id}: listed as external but side=${f.side}`);
    if (!EXTERNAL_PROVENANCE.includes(f.provenance)) p.push(`${f.id}: internal provenance in external facts`);
  }
  for (const f of facts) {
    if (!PROVENANCE_BASIS[f.provenance].includes(f.basis)) p.push(`${f.id}: ${f.provenance} cannot be ${f.basis} evidence`);
    if (!f.source.ref || !f.source.observed_at) p.push(`${f.id}: source without reference or time`);
  }
  // 3. Demand claims
  for (const e of c.explanations) {
    for (const r of [...e.supported_by, ...e.weakened_by]) if (!ids.has(r) && !c.calculations.some((k) => k.id === r)) p.push(`${e.id}: cites unknown ${r}`);
    if (e.claim === "demand" && e.status !== "ruled_out") {
      const support = e.supported_by.map((r) => ids.get(r)).filter(Boolean) as Fact[];
      const calcSupport = e.supported_by.filter((r) => c.calculations.some((k) => k.id === r));
      if (!support.some((f) => DEMAND_BASES.includes(f.basis)) && !calcSupport.length) p.push(`${e.id}: demand claim without customer evidence`);
      for (const f of support) if (!DEMAND_BASES.includes(f.basis) && f.basis !== "operations" && f.basis !== "financial")
        p.push(`${e.id}: demand claim supported by ${f.basis} evidence (${f.id})`);
    }
  }
  // 4. Calculations
  const known = new Set(ids.keys());
  for (const k of c.calculations) {
    for (const i of k.inputs) if (!known.has(i)) p.push(`${k.id}: unknown input ${i}`);
    known.add(k.id);
  }
  // 5. Confidence
  if (c.confidence.level === "high") {
    if (c.missing.some((m) => m.blocking)) p.push("high confidence with blocking information missing");
    if (facts.some((f) => f.freshness.status === "stale")) p.push("high confidence with stale evidence");
  }
  if (c.answer.status === "insufficient" && (c.confidence.level === "high" || c.confidence.level === "medium")) p.push("insufficient answer with medium or high confidence");
  // 6. Actions
  if (c.action && (c.action.executed !== false || c.action.reversible !== true || c.action.owner_must_approve !== true || !c.action.how_to_undo)) p.push("action must be reversible, unexecuted and owner-approved");
  return p;
}

/** How old evidence is at the investigation's as-of time, by the kind of evidence. */
export function freshness(observedAt: string, asOf: string, basis: Basis, vintage?: string): Freshness {
  const age = Math.max(0, Math.round(((Date.parse(asOf) - Date.parse(observedAt)) / 86_400_000) * 10) / 10);
  if (basis === "public_context") {
    // Area statistics change slowly; judge by data vintage, not by download date.
    const year = Number((vintage ?? observedAt).match(/(20\d\d)(?!.*20\d\d)/)?.[1] ?? 0);
    const years = year ? new Date(asOf).getUTCFullYear() - year : 99;
    return { age_days: age, status: years <= 3 ? "fresh" : years <= 7 ? "aging" : "stale", rule: `Area statistics: fresh ≤3 years after vintage, stale after 7 (vintage ${vintage ?? "unknown"}).` };
  }
  if (basis === "competitive_observation")
    return { age_days: age, status: age <= 3 ? "fresh" : age <= 14 ? "aging" : "stale", rule: "Competitor listings: prices and promotions move daily; fresh ≤3 days, stale after 14." };
  return { age_days: age, status: age <= 1 ? "fresh" : age <= 7 ? "aging" : "stale", rule: "Merchant records: fresh when synced within a day, stale after a week." };
}
