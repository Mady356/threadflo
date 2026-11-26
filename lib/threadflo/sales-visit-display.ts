import type { SalesVisit, VisitRecord } from "./sales-visit";
/** Older issued sources may omit browsing-only fields. Supply transient UI
 * defaults, never prices, money, quantities, tax, customer or issued history.
 * The original VisitRecord/document remains untouched for legal rendering. */
export function salesVisitForDisplay(record: VisitRecord): SalesVisit {
  const original = record.document;
  if (
    !original ||
    (original.id && original.id !== record.id) ||
    !original.document?.h ||
    !Array.isArray(original.document.lines)
  )
    throw Error(
      "The original invoice could not be read. Its saved source has not been changed.",
    );
  const context: Partial<SalesVisit["context"]> = original.context || {},
    filters: Partial<SalesVisit["filters"]> = original.filters || {};
  return {
    ...original,
    id: record.id,
    revision: record.revision,
    status: record.status,
    createdAt: original.createdAt || record.created_at || "",
    updatedAt: original.updatedAt || record.updated_at || "",
    operator: original.operator || "",
    context: { buyingFor: "", age: "", occasion: "", budget: "", ...context },
    filters: {
      query: "",
      category: "",
      occasion: "",
      liked: false,
      maxPrice: "",
      ...filters,
    },
    reactions: original.reactions || {},
    requests: original.requests || [],
    payments: original.payments || [],
    view: original.view || "items",
    scroll: original.scroll || 0,
    noPurchaseReason: original.noPurchaseReason || "",
  };
}
