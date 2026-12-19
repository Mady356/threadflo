/** Markdown report for a competitor study: facts, then hypotheses, then what is still unmeasured. */
import { COMPARISON_THEMES } from "./contracts";
import type { ListingDiff } from "./diff";
import type { StudyListing, StudyResult } from "./study";

const cell = (s: string) => s.replace(/\|/g, "/").replace(/\n/g, " ");
const ANSWER: Record<string, string> = { answered: "✅", partial: "◐", not_stated: "✗", unknown: "?" };
const name = (l: StudyListing) => l.candidate.label ?? l.observation?.brand ?? l.candidate.listing_id.split("/")[0];

export function studyReport(r: StudyResult, diffs: ListingDiff[] = []): string {
  const { spec, anchor } = r;
  const cols = [anchor, ...r.competitors];
  const out: string[] = [];
  out.push(`# ${spec.category} study: ${spec.merchant.label}`, "");
  out.push(`**Decision:** ${spec.decision}`, "");
  out.push(`Anchor: [${anchor.observation?.title ?? anchor.candidate.listing_id}](${anchor.observation?.url ?? ""}) · captured ${anchor.observation?.captured_at ?? "—"}${spec.reference_pin ? ` · reference PIN ${spec.reference_pin}` : ""}`, "");

  out.push("## Competitor set", "");
  out.push("| Listing | Role | Similarity | Why it qualifies | Watch out |", "|---|---|---|---|---|");
  for (const l of [...r.competitors, ...r.rejected]) {
    const d = l.discovery!;
    out.push(`| ${cell(name(l))} | ${d.qualifies ? d.role.replace(/_/g, " ") : `**rejected** (${d.role.replace(/_/g, " ")})`} | ${d.score} | ${cell(d.reasons.join(" "))} | ${cell(d.misleading.join(" ") || "—")} |`);
  }
  for (const m of spec.rejected_matches) out.push(`| ${cell(m.label)} | **rejected at search** | — | — | ${cell(m.reason)} |`);
  out.push("");

  out.push("## Observed side by side", "", "✅ answered on the page · ◐ partly · ✗ not stated · ? not captured", "");
  out.push(`| Theme | ${cols.map((c, i) => `${i === 0 ? "**Anchor** " : ""}${cell(name(c))}`).join(" | ")} |`, `|---|${cols.map(() => "---").join("|")}|`);
  for (const t of COMPARISON_THEMES) out.push(`| ${t} | ${cols.map((c) => `${ANSWER[c.answers[t].answer]} ${cell(c.answers[t].summary)}${c.answers[t].overridden_by ? " *(analyst)*" : ""}`).join(" | ")} |`);
  out.push("");

  const flags = cols.flatMap((c) => (c.observation?.flags ?? []).map((f) => `- **${cell(name(c))}** · ${f.code.replace(/_/g, " ")}: ${f.detail}`));
  if (flags.length) out.push("## Data-quality flags", "", ...flags, "");

  out.push("## Where the anchor stands", "");
  out.push(`Price: ₹${r.price.anchor ?? "?"} vs competitor median ₹${r.price.median ?? "?"} (${r.price.anchor_vs_median ? `${Math.round(r.price.anchor_vs_median * 100)}%` : "?"}).`, "");
  for (const t of r.themes) out.push(`- ${t.theme}: ${t.position.replace(/_/g, " ")} (anchor ${t.anchor}; ${t.peers_answering}/${t.peers_known} peers answer it)`);
  out.push("");

  out.push("## Opportunities (rule-derived hypotheses, unmeasured)", "");
  for (const o of r.opportunities) out.push(`- **${o.theme} · ${o.kind.replace(/_/g, " ")}**: ${o.statement}`);
  if (!r.opportunities.length) out.push("- None: the anchor is at parity or ahead on every observed theme.");
  out.push("");

  if (spec.hypothesis) {
    const h = spec.hypothesis;
    out.push("## Commercial hypothesis for review", "", `**${h.statement}**`, "", "Rests on:", ...h.basis.map((b) => `- ${b}`), "", "Against it:", ...h.counter_evidence.map((b) => `- ${b}`), "", `Test: ${h.test}`, "", `Measure: ${h.measure}. Compare: ${h.comparison}.`, "", "Business outcome: **unmeasured** until the merchant runs the test.", "");
  }

  if (spec.analyst_checks.length) {
    out.push("## Analyst checks (interactive or judgement)", "");
    for (const c of spec.analyst_checks) out.push(`- ${c.checked_at} · ${c.kind.replace(/_/g, " ")} · ${c.listing_id}: ${c.observed}${c.interpretation ? ` *Interpretation:* ${c.interpretation}` : ""}`);
    out.push("");
  }

  if (diffs.length) {
    out.push("## Changes between collection dates", "");
    for (const d of diffs) {
      out.push(`- **${d.listing_id}** (${d.before_at} → ${d.after_at}, ${d.hours_apart} h): ${d.changes.length ? d.changes.map((c) => c.summary).join(" ") : "no change in observed fields."}`);
    }
    out.push("");
  }

  const c = r.coverage;
  out.push("## Coverage", "");
  out.push(`${c.listings_captured} of ${c.listings_attempted} listings captured. ${c.fields} fields: ${Object.entries(c.by_status).filter(([, n]) => n).map(([s, n]) => `${n} ${s.replace(/_/g, " ")}`).join(", ")}. ${Math.round(c.automatic_rate * 100)}% settled without a person.`, "");
  if (c.needs_person.length) out.push("Needs a person:", ...c.needs_person.map((n) => `- ${n.listing_id} · ${n.field} (${n.status.replace(/_/g, " ")})${n.note ? `: ${n.note}` : ""}`), "");
  const failed = spec.collection_log.filter((l) => l.status !== "ok");
  if (failed.length) out.push("Collection problems:", ...failed.map((l) => `- ${l.listing_id}: ${l.status}${l.note ? `. ${l.note}` : ""}`), "");
  return out.join("\n");
}
