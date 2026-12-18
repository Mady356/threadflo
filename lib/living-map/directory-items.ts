import type { Component } from "./component-workspace";
import { atlas } from "./atlas";

export const cards = {
  "module:purchase": ["Record supplier purchases and returns", "Purchases and returns"],
  "module:inventory": ["Track pieces, quantities and availability", "Stock availability"],
  "module:production": ["Track job work from issue through receipt", "Job work and piece movement"],
  "module:sales": ["Record sales, returns and exchanges", "Sales and returns"],
  "module:masters": ["Maintain the product and party records", "Product and party records"],
  "module:vision": ["Capture visual evidence for a design", "Product photography"],
  "module:intelligence": ["Explore what the business data can explain", "Business insights"],
  "module:bridge": ["Connect incoming and outgoing records", "Connected systems"],
  "module:accounting": ["Review accounting records and exports", "Financial records"],
  "module:observability": ["Review errors, signals and support issues", "Diagnostics and support"],
  "agent:order-operations": ["Order exceptions and staff follow-up", "Orders and fulfilment"],
  "agent:product-stock": ["Stock availability and purchase recommendations", "Stock availability"],
  "agent:advertising": ["Creative review and campaign preparation", "Creative review"],
  "agent:customer-assistance": ["Staff answers grounded in product evidence", "Staff-assisted answers"],
  "agent:cash-reconciliation": ["Explain payments and settlement differences", "Payments and settlements"],
  "agent:storefront-conversion": ["Investigate where shoppers get stuck", "Storefront improvements"],
  "model:visual-matching": ["Recognize the same design across product photos", "Design recognition"],
  "model:internal-intelligence": ["Connect business records into traceable profiles", "Evidence-backed business profiles"],
  "model:invoice-extraction": ["Read supplier invoices for staff review", "Invoice recognition"],
  "model:garment-attributes": ["Identify visible garment details in photos", "Garment recognition"],
} as const;

export const cardDescription = (item: Component) => cards[item.id as keyof typeof cards] ?? [item.summary, item.summary];

export function itemGoal(item: Pick<Component, "id" | "kind" | "status" | "summary">) {
  const entry = atlas[item.id];
  // Proposed outcomes are readable in the map but cannot be rated as registered goals.
  if (!entry || entry.proposed || item.status === "proposed") return null;
  // Preserve the registry as the authority for the original agent and model goals.
  // A new registry summary must invalidate an assessment against an older goal.
  if (item.kind === "agent" || item.id === "model:visual-matching" || item.id === "model:internal-intelligence") {
    return item.summary;
  }
  return entry.goal;
}
