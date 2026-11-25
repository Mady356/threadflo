import type { Bootstrap } from "@/lib/workspace-bootstrap";
import type { SalesVisit, VisitRecord } from "./sales-visit";
import { newSaleDocument } from "./sales-new-document";
import { selectedReturnValue } from "./sales-return-value";

export type ExchangeReturnLine = NonNullable<
  SalesVisit["exchange"]
>["lines"][number];
export const exchangeVariant = (line: Record<string, unknown>) =>
  [line.pieceColour, line.pieceSize].filter(Boolean).join(" / ") ||
  String(line.variant || "");

export function newExchangeVisit(
  workspace: Bootstrap,
  userId: string,
  id: string,
  source: VisitRecord,
): SalesVisit {
  const document = newSaleDocument(workspace, userId),
    h = source.document.document.h;
  if (
    h.company_entity_id !== workspace.activeEntityId ||
    source.status !== "confirmed"
  )
    throw Error(
      "The original invoice is not available in this selling branch.",
    );
  document.id = id;
  Object.assign(document.h, {
    company_entity_id: h.company_entity_id,
    godown: h.godown,
    from: h.godown,
    party: source.customer_id || h.party || "",
    customer_name: h.customer_name || "",
    mobile: h.mobile || "",
    sale_type: h.sale_type || "Retail",
    tax_inclusive: true,
    draft_state: "parked",
  });
  const now = new Date().toISOString();
  return {
    id,
    revision: 0,
    status: "active",
    createdAt: now,
    updatedAt: now,
    operator: userId,
    document,
    context: { buyingFor: "", age: "", occasion: "", budget: "" },
    reactions: {},
    requests: [],
    filters: {
      query: "",
      category: "",
      occasion: "",
      liked: false,
      maxPrice: "",
    },
    view: "items",
    scroll: 0,
    payments: [],
    noPurchaseReason: "",
    exchange: {
      sourceId: source.id,
      sourceRevision: source.revision,
      location: String(h.godown || ""),
      value: 0,
      lines: [],
    },
  };
}

/** A draft condition controls the original return only; it never makes the
 * customer-owned/held replacement stock eligible or creates a credit early. */
export function exchangeSelectionValue(
  source: VisitRecord,
  selected: ExchangeReturnLine[],
) {
  if (new Set(selected.map((line) => line.id)).size !== selected.length)
    return { amount: 0, issue: "An original invoice line was selected twice." };
  if (selected.some((line) => !Number.isInteger(line.quantity)))
    return { amount: 0, issue: "Use whole returned pieces." };
  return selectedReturnValue(
    source,
    selected.map((line) => [line.id, line]),
  );
}

export function exchangeFormNode(
  selected: ExchangeReturnLine[],
  hasReplacement: boolean,
  difference: number,
  method: string,
) {
  const held = selected.some((line) => line.disposition !== "Back to sale");
  if (!selected.length) return "2523:11413";
  if (selected.some((line) => !line.condition)) return "2523:11424";
  if (!hasReplacement) return held ? "2523:11685" : "2523:11441";
  if (difference <= 0) return held ? "2523:11711" : "2523:11478";
  return method === "Cash"
    ? "2523:11796"
    : method === "UPI"
      ? "2523:11556"
      : method === "Bank transfer"
        ? "2523:11825"
        : "2523:11504";
}
