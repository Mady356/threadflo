import type { Component } from "./component-workspace";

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
  "model:visual-matching": ["Recognize the same design across product photos", "Design recognition"],
  "model:internal-intelligence": ["Connect business records into traceable profiles", "Evidence-backed business profiles"],
} as const;

export const cardDescription = (item: Component) => cards[item.id as keyof typeof cards] ?? [item.summary, item.summary];

export function itemGoal(item: Component) {
  if (!Object.hasOwn(cards, item.id)) return null;
  if (item.id === "module:production") return "Track every piece from issue to receipt and reconcile its movement.";
  return item.kind === "module" ? cardDescription(item)[0] + "." : item.summary;
}
