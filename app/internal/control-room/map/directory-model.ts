import type { Component } from "@/lib/living-map/component-workspace";

export const directories = {
  products: { name: "Product areas", plural: "areas", eyebrow: "Product areas", description: "Explore Threadflo’s workflows and their goals." },
  agents: { name: "Agents", plural: "agents", eyebrow: "Agent directory", description: "Explore the agents being built for Threadflo." },
  models: { name: "Models", plural: "models", eyebrow: "Model directory", description: "Explore the models behind Threadflo’s vision and intelligence." },
} as const;
export type Directory = keyof typeof directories;

const cards = {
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

export const directoryOf = (id: string): Directory => id.startsWith("agent:") ? "agents" : id.startsWith("model:") ? "models" : "products";
export const directoryItems = (directory: Directory, nodes: Component[]) =>
  Object.keys(cards).filter(id => directoryOf(id) === directory).flatMap(id => nodes.find(node => node.id === id) ?? []);
export const cardDescription = (item: Component) => cards[item.id as keyof typeof cards] ?? [item.summary, item.summary];
export const itemType = (item: Component) => ({ module: "Product area", agent: "Agent", model: "Model" })[
  item.kind as "module" | "agent" | "model"] ?? "Component";

type Brief = {
  goal?: string;
  evidenceTitle: string;
  rows: [string, string][];
  fixtureRows?: [string, string][];
  reference: { title: string; url: string };
  relation: { title: string; name: string; detail: string; id?: string };
  milestoneTitle: string;
  milestone: string;
  fixtureScore?: 2 | 3;
};
const figma = (node: string) => "https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W?node-id=" + node;
const briefs: Record<string, Brief> = {
  "module:production": {
    goal: "Track every piece from issue to receipt and reconcile its movement.",
    evidenceTitle: "Current focus",
    rows: [["Workflow", "Job work"], ["Interaction", "Scan a piece label"], ["Expected result", "Open matching product"]],
    reference: { title: "Approved design", url: figma("58-102") },
    relation: { title: "Related work", name: "Barcode scan navigation", detail: "A scan should take staff directly to the matching product." },
    milestoneTitle: "Next milestone",
    milestone: "Follow one piece through issue, receipt and a correction, then reconcile the quantities.",
    fixtureScore: 3,
  },
  "agent:order-operations": {
    evidenceTitle: "Evidence",
    rows: [["Code", "Separate draft"], ["Core workflow", "Local fixture reported"], ["Hosted run", "Unverified"]],
    fixtureRows: [["Code", "Draft PR #90"], ["Core workflow", "Local fixture passed"], ["Hosted run", "Unverified"]],
    reference: { title: "Run evidence", url: "https://github.com/Mady356/threadflo/blob/6103193ba7e35913391d010037cad0acdfc1f053/docs/intelligence/order-operations-v1.md#evidence-and-authority" },
    relation: { title: "Depends on", name: "Stock reservations", detail: "Held quantities come from scoped sales records.", id: "capability:stock-reservations" },
    milestoneTitle: "Next milestone", milestone: "Verify a hosted order exception. Carrier and payment examples still use fixtures.",
    fixtureScore: 3,
  },
  "model:visual-matching": {
    evidenceTitle: "Evidence",
    rows: [["Candidate", "Jev 1.14.0"], ["Exploratory checks", "3 photo pairs"], ["27-pair benchmark", "Unverified"]],
    reference: { title: "Vision architecture", url: figma("15-102") },
    relation: { title: "Proposed use", name: "Internal intelligence", detail: "A confirmed match could link photos to a product profile.", id: "model:internal-intelligence" },
    milestoneTitle: "Next milestone", milestone: "Have a reviewer label the 27 pairs, then compare the model’s decisions with those labels.",
    fixtureScore: 2,
  },
  "model:internal-intelligence": {
    evidenceTitle: "Assessment",
    rows: [["Review status", "Awaiting assessment"], ["First profile", "Product or variant"], ["Proof needed", "End-to-end trace"]],
    reference: { title: "Intelligence architecture", url: figma("10-217") },
    relation: { title: "Candidate input", name: "Visual matching", detail: "A reviewed design match could connect a photo to the right product.", id: "model:visual-matching" },
    milestoneTitle: "First review", milestone: "Trace one product profile to its sources. Check that missing inputs stay unknown.",
  },
};
export const itemBrief = (id: string): Brief | undefined => briefs[id];
export function itemAssessment(id: string, fixture?: boolean) {
  const score = fixture ? itemBrief(id)?.fixtureScore : undefined;
  return score ? { label: score + " / 5", status: "Provisional" } : { label: "Not rated", status: null };
}
