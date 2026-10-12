import type { Finding, ReportResult } from "./reports";

/**
 * Deterministic report interpretation. Every number comes from the snapshot
 * itself; wording states arithmetic, never a cause. Model text is not used.
 */
export const FINDINGS_RULES = "findings-v1";
const inr = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);
const round = (n: number) => Math.round(n * 100) / 100;

export function reportFindings(r: Omit<ReportResult, "findings">): Finding[] {
  const out: Finding[] = [];
  const kind = r.definition.kind;
  const groupName = r.definition.group;
  const comparableGroups =
    ["category", "type", "customer", "product", "supplier"].includes(groupName) && r.groups.length > 1;
  if ((kind === "sales" || kind === "purchases" || kind === "suppliers") && r.total !== null) {
    const noun = kind === "sales" ? "recorded sales" : "recorded purchases";
    if (r.previous !== null) {
      const delta = round(r.total - r.previous);
      if (r.previous === 0)
        out.push({
          kind: "limitation",
          text: `No ${noun} were recorded in the comparison period (${r.previousFrom} – ${r.previousTo}), so no percentage change is calculated.`,
          values: { current: r.total, previous: 0 },
        });
      else
        out.push({
          kind: "fact",
          text: `${noun[0].toUpperCase() + noun.slice(1)} ${delta >= 0 ? "rose" : "fell"} by ${inr(Math.abs(delta))} (${r.change! > 0 ? "+" : ""}${r.change}%) against ${r.previousFrom} – ${r.previousTo}.`,
          values: { current: r.total, previous: r.previous, delta, percent: r.change },
        });
      if (comparableGroups && r.previous !== 0 && delta !== 0) {
        const moves = r.groups
          .filter((g) => g.previous !== null)
          .map((g) => ({ label: g.label, delta: round(g.total - (g.previous || 0)) }))
          .filter((g) => Math.sign(g.delta) === Math.sign(delta))
          .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
        const top = moves[0];
        if (top)
          out.push({
            kind: "fact",
            text: `${top.label} accounts for ${inr(Math.abs(top.delta))} of the ${delta > 0 ? "increase" : "decrease"} (${Math.round((Math.abs(top.delta) / Math.abs(delta)) * 100)}% of the net change). This is arithmetic contribution, not a cause.`,
            values: { group: top.label, delta: top.delta, netChange: delta },
          });
        const vanished = r.groups.filter((g) => (g.previous || 0) > 0 && g.total === 0);
        if (vanished.length)
          out.push({
            kind: "review",
            text: `${vanished.length === 1 ? vanished[0].label + " had" : vanished.length + " groups had"} recorded value in the comparison period and none in this period.`,
            values: { groups: vanished.map((g) => g.label).join(", ") },
          });
      }
    }
    if (comparableGroups && r.total > 0) {
      const top = r.groups.slice().sort((a, b) => b.total - a.total)[0];
      out.push({
        kind: "fact",
        text: `${top.label} is the largest group: ${inr(top.total)}, ${Math.round((top.total / r.total) * 100)}% of the period total.`,
        values: { group: top.label, total: top.total, share: Math.round((top.total / r.total) * 100) },
      });
    }
    if (kind === "sales" && r.count > 0)
      out.push({
        kind: "fact",
        text: `${r.count} bills with an average recorded bill value of ${inr(round(r.total / r.count))} (gross, including tax).`,
        values: { bills: r.count, average: round(r.total / r.count) },
      });
  }
  if (kind === "unsold") {
    const products = new Set(r.sources.map((s) => s.id)).size;
    const whole = new Set(r.sources.filter((s) => s.ageing === "whole_period").map((s) => s.id)).size;
    const newer = new Set(r.sources.filter((s) => s.ageing === "arrived_during_period").map((s) => s.id)).size;
    out.push({
      kind: "fact",
      text: `${products} products have available stock and no recorded sales between ${r.from} and ${r.to}.`,
      values: { products },
    });
    if (whole || newer)
      out.push({
        kind: "review",
        text: `${whole} ${whole === 1 ? "was" : "were"} in stock for the whole period; ${newer} arrived during it, so ${newer === 1 ? "it has" : "they have"} had less time to sell.`,
        values: { wholePeriod: whole, arrivedDuringPeriod: newer },
      });
  }
  if (kind === "slow") {
    out.push({
      kind: "fact",
      text: `${new Set(r.sources.map((s) => s.id)).size} products have at least ${r.definition.minStock} available in one unit and at most ${r.definition.maxSold} recorded as sold between ${r.from} and ${r.to}.`,
      values: { products: new Set(r.sources.map((s) => s.id)).size, minStock: r.definition.minStock ?? null, maxSold: r.definition.maxSold ?? null },
    });
  }
  if (kind === "jobs") {
    const overdue = r.sources.filter((s) => s.overdue).length;
    const undated = r.sources.filter((s) => s.group !== "Draft · not sent" && !s.due).length;
    if (overdue)
      out.push({
        kind: "review",
        text: `${overdue} sent job${overdue === 1 ? " is" : "s are"} past the recorded due date with work still to come back.`,
        values: { overdue },
      });
    if (undated)
      out.push({
        kind: "limitation",
        text: `${undated} open job${undated === 1 ? " has" : "s have"} no recorded due date and cannot be classified as overdue.`,
        values: { undated },
      });
  }
  if (kind === "payments" && r.total !== null && r.sources.length) {
    const largest = r.sources.slice().sort((a, b) => (b.amount || 0) - (a.amount || 0))[0];
    out.push({
      kind: "fact",
      text: `${r.count} sale${r.count === 1 ? "" : "s"} with a recorded balance of ${inr(r.total)}. The largest is ${inr(largest.amount || 0)} (${largest.label}).`,
      values: { count: r.count, total: r.total, largest: largest.amount ?? null },
    });
    out.push({
      kind: "limitation",
      text: "No due dates or payment terms are recorded on sales, so these balances are outstanding, not overdue.",
    });
  }
  for (const w of r.warnings.slice(0, 3)) out.push({ kind: "limitation", text: w });
  return out;
}
