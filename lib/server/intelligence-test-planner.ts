import type { intelligencePlan } from "./vision-provider";
import { intelligenceLocalDB } from "./intelligence-database";
/** Explicit, isolated fixture provider. Never a fallback for production/model errors. */
export function localPlan(
  question: string,
): Awaited<ReturnType<typeof intelligencePlan>> {
  if (
    !intelligenceLocalDB() ||
    process.env.INTELLIGENCE_TEST_PROVIDER !== "deterministic"
  )
    throw Error("Local test planner is disabled");
  const q = question.toLowerCase(),
    fixed=q.match(/(\d{4}-\d{2}-\d{2})\s+to\s+(\d{4}-\d{2}-\d{2})/),
    amount = q.match(/delivery(?: charge)?(?: to| of)?\s*(\d+(?:\.\d{1,2})?)/);
  const kind = /unsold|haven't sold/.test(q) ? "unsold" : q.includes("stock")
    ? "stock"
    : q.includes("job")
      ? "jobs"
      : q.includes("payment")
        ? "payments"
        : q.includes("supplier performance")
          ? "suppliers"
          : q.includes("purchase register")
            ? "purchases"
            : "sales";
  return {
    from: fixed?.[1]||null,
    to: fixed?.[2]||null,
    side: null,
    overdue: q.includes("overdue"),
    intent: q.includes("delivery")
      ? "delivery_proposal"
      : q.includes("purchase") && !q.includes("register")
        ? "purchase_read"
        : /sales|report|stock|jobs|payments|unsold|haven't sold/.test(q)
          ? "report"
          : "unsupported",
    amount: amount ? Number(amount[1]) : null,
    kind,
    period: fixed?'fixed':q.includes("last month")
      ? "lastMonth"
      : q.includes("this month")
        ? "month"
        : q.includes("60 days") ? "last60" : "last30",
    group:
      kind === "stock"
        ? "location"
        : kind === "suppliers"
          ? "supplier"
          : ["payments", "jobs", "unsold"].includes(kind)
            ? "none"
            : q.includes("type")
              ? "type"
              : "day",
    category: q.includes("saree") ? "Sarees" : "",
    recordSearch: "",
  };
}
