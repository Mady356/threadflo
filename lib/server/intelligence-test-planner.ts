import type { IntelligencePlan } from "./vision-provider";
import { intelligenceLocalDB } from "./intelligence-database";
/**
 * Explicit, isolated fixture provider. Never a fallback for production/model errors.
 * Keyword rules exist so system tests are repeatable; they say nothing about live-model quality.
 */
export function fixturePlan(question: string): IntelligencePlan {
  const q = question.toLowerCase(),
    fixed = q.match(/(\d{4}-\d{2}-\d{2})\s+to\s+(\d{4}-\d{2}-\d{2})/),
    amount = q.match(/delivery(?: charge)?(?: to| of)?\s*(\d+(?:\.\d{1,2})?)/),
    date = q.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  const category =
    q.match(/\b(sarees?|kurtas?|lehengas?|dupattas?|suit(?:e)?s?)\b/)?.[1] || "";
  const blank: IntelligencePlan = {
    intent: "unsupported", amount: null, kind: null, period: null, from: null, to: null, group: null,
    category: null, recordSearch: "", side: null, overdue: null, dueDate: null, documentQuestion: null,
  };
  if (/\b(prepare|create|make|start)\b.*\b(production )?job\b/.test(q) && !/due date/.test(q)) return blank;
  if (/\b(discount|order more|place an order|adjust stock|write off|send (a )?message|whatsapp|collect payment|profit|margin|forecast|predict)\b/.test(q))
    return blank;
  if (/behind (this|that) number|show me the (bills|records)|which bills/.test(q)) return { ...blank, intent: "report_sources" };
  if (/(this|the|attached) (invoice|document|file|bill)\b|could not be read|unreadable|match the (recorded )?purchase/.test(q))
    return {
      ...blank,
      intent: "document",
      documentQuestion: /match|compare/.test(q) ? "compare" : /unreadable|could not be read|reliably/.test(q) ? "unreadable" : /delivery|freight/.test(q) ? "delivery" : /total/.test(q) ? "total" : "summary",
    };
  if (/due date|completion date/.test(q) && /(change|move|set|update|extend)/.test(q))
    return { ...blank, intent: "job_due_date", dueDate: date?.[1] || null };
  if (q.includes("delivery")) return { ...blank, intent: "delivery_proposal", amount: amount ? Number(amount[1]) : null };
  if (/attention|focus on|look at today|problems/.test(q)) return { ...blank, intent: "attention" };
  if (/save (this|it)|save as (a )?report/.test(q)) return { ...blank, intent: "save_report" };
  if (/behind (this|that) number|show me the (bills|records)|which bills/.test(q)) return { ...blank, intent: "report_sources" };
  if (/^(explain|how was this counted)/.test(q)) return { ...blank, intent: "report_explain" };
  if (q.includes("purchase") && !q.includes("register")) return { ...blank, intent: "purchase_read" };
  const refinement = /^(only|just|what about|and |now )/.test(q);
  const kind: IntelligencePlan["kind"] = /unsold|haven't sold|have not sold|not sold/.test(q)
    ? "unsold"
    : /(lot of|high|plenty of) (available )?stock.*(few|low|very few) sales|slow[- ]moving/.test(q)
      ? "slow"
      : q.includes("stock")
        ? "stock"
        : /\bjobs?\b|karigar/.test(q)
          ? "jobs"
          : /payment|balance|owe/.test(q)
            ? "payments"
            : q.includes("supplier performance")
              ? "suppliers"
              : q.includes("purchase register")
                ? "purchases"
                : /sales|sold|report/.test(q)
                  ? "sales"
                  : null;
  if (!kind && !refinement) return blank;
  const period: IntelligencePlan["period"] = fixed ? "fixed" : q.includes("last month") ? "lastMonth" : q.includes("this month") ? "month" : q.includes("60 days") ? "last60" : q.includes("7 days") ? "last7" : null;
  return {
    ...blank,
    intent: "report",
    kind: refinement ? null : kind,
    period: period ?? (refinement ? null : kind === "unsold" || kind === "slow" ? "last60" : kind && ["stock", "jobs", "payments"].includes(kind) ? null : "last30"),
    from: fixed?.[1] || null,
    to: fixed?.[2] || null,
    side: kind === "payments" ? (q.includes("supplier") ? "suppliers" : q.includes("customer") || q.includes("overdue") ? "customers" : null) : null,
    overdue: q.includes("overdue") ? true : null,
    group: kind === "stock" ? "location" : kind === "suppliers" ? "supplier" : kind === "jobs" && q.includes("karigar") ? "karigar" : q.includes("by type") ? "type" : q.includes("by category") ? "category" : null,
    category: category ? category : refinement ? null : null,
    // A compared-with-last-month question is a this-month comparison.
    ...(q.includes("compared with last month") || q.includes("compared to last month") ? { period: "month" as const } : {}),
  };
}
/** Guarded entry used by the API when the isolated fixture planner is explicitly selected. */
export function localPlan(question: string): IntelligencePlan {
  if (
    !intelligenceLocalDB() ||
    process.env.INTELLIGENCE_TEST_PROVIDER !== "deterministic"
  )
    throw Error("Local test planner is disabled");
  return fixturePlan(question);
}
