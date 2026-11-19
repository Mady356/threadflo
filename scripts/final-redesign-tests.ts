import assert from "node:assert/strict";
import { savedPurchases } from "../lib/threadflo/purchase-drafts";
const draftKey = "threadflo:draft:v1:fixture:user:entity:pe";
const draftRows = ["draft", "received", "posted"].map((stage, i) => [
  `${draftKey}:75000000-0000-4000-8000-00000000000${i}`,
  JSON.stringify({
    savedAt: i + 1,
    doc: {
      id: String(i),
      form: "pe",
      h: { purchase_stage: stage },
      lines: [],
      history: [],
      conf: {},
    },
  }),
]);
const deviceStorage = {
  length: draftRows.length,
  key: (i: number) => draftRows[i][0],
  getItem: (key: string) => draftRows.find(([k]) => k === key)?.[1] || null,
} as Storage;
assert.equal(
  savedPurchases(deviceStorage, draftKey).length,
  1,
  "A completed local receipt must not reappear among unfinished purchases when offline",
);
import {
  receiveEligible,
  receiptBalanceSummary,
} from "../lib/production/receive-selection";
import { blankJob } from "../lib/production/workspace";
import {
  actualVariantFacts,
  matchesVariant,
  filterCatalogueCandidates,
  clearCatalogueFacets,
  variantOptions,
} from "../lib/threadflo/catalogue-filters";
const navy = {
    category: "Kurta",
    colour: "Navy",
    size: "M",
    fabric: "Cotton",
    price: 1050,
    stock: { main: 2, retail: 1 },
  },
  rust = {
    ...navy,
    colour: "Rust",
    size: "L",
    price: 1500,
    stock: { main: 1, retail: 0 },
  };
const item = (
  id: string,
  variants: any[],
  wholesaleRate: number | null = null,
) => ({
  product: { id, title: id },
  line: { rate: 1050, retailRate: 1050, wholesaleRate, variant: "" },
  variants,
});
const filteredStock = filterCatalogueCandidates(
  [
    {
      ...item("different stock", [
        { ...navy, stock: { retail: 2 } },
        { ...rust, stock: { main: 9 } },
      ]),
      stock: { here: 9, elsewhere: 2, reserved: 0, label: "9 available here" },
    },
  ],
  { colours: ["Navy"] },
  "main",
  "Retail",
)[0];
assert.equal(
  filteredStock.stock.here,
  0,
  "Unmatched sibling stock must not enable Add at the invoice source",
);
assert.equal(filteredStock.stock.elsewhere, 2);
assert.equal(filteredStock.line.variant, "Navy · M");
assert(!matchesVariant({ colours: ["Navy"], sizes: ["L"] }, navy, "main"));
assert.equal(
  filterCatalogueCandidates(
    [item("kurta", [navy, rust])],
    { colours: ["Navy"], sizes: ["L"] },
    "main",
    "Retail",
  ).length,
  0,
  "Never create Navy/L by combining siblings",
);
assert.equal(
  filterCatalogueCandidates(
    [item("kurta", [navy, rust])],
    { colours: ["Navy", "Rust"], sizes: ["L"] },
    "main",
    "Retail",
  ).length,
  1,
  "OR within facet, AND across facets",
);
assert.equal(
  filterCatalogueCandidates(
    [item("kurta", [navy], 700)],
    { maxPrice: 800 },
    "main",
    "Wholesale",
  )[0].line.rate,
  700,
  "Filter actual wholesale price first",
);
assert.equal(
  filterCatalogueCandidates(
    [item("kurta", [navy], 1700)],
    { maxPrice: 1200 },
    "main",
    "Wholesale",
  ).length,
  0,
);
assert.equal(
  filterCatalogueCandidates(
    [item("kurta", [navy])],
    { locations: ["retail"], availability: ["here"] },
    "main",
    "Retail",
  ).length,
  1,
);
assert.equal(
  filterCatalogueCandidates(
    [item("kurta", [rust])],
    { locations: ["retail"], availability: ["here"] },
    "main",
    "Retail",
  ).length,
  0,
);
assert.equal(
  filterCatalogueCandidates(
    [item("kurta", [rust])],
    { locations: ["retail"], availability: ["elsewhere"] },
    "main",
    "Retail",
  ).length,
  1,
);
assert(
  !matchesVariant({ availability: ["here"] }, { ...navy, stock: {} }, "main"),
  "Held/WIP/custody stock contributes no eligibility",
);
assert(
  matchesVariant(
    { availability: ["unavailable"] },
    { ...navy, stock: {} },
    "main",
  ),
);
const sorted = filterCatalogueCandidates(
  [
    item("missing", [{ ...navy, price: null }]),
    item("expensive", [rust]),
    item("cheap", [navy]),
  ],
  { sort: "price-asc" },
  "main",
  "Retail",
);
assert.deepEqual(
  sorted.map((i) => i.product.id),
  ["cheap", "expensive", "missing"],
);
assert.equal(
  filterCatalogueCandidates(
    [item("missing", [{ ...navy, price: null }])],
    { maxPrice: 2000 },
    "main",
    "Retail",
  ).length,
  0,
  "Missing prices are not zero",
);
assert.deepEqual(
  actualVariantFacts(
    {
      metadata: { colour: "Navy", size: "M", fabric: "Cotton" },
      category: "Kurta",
    },
    { colour: "Rust", size: "L" },
  ),
  { category: "Kurta", colour: "Navy", size: "M", fabric: "Cotton" },
);
assert.deepEqual(variantOptions([navy, rust]).sizes, ["L", "M"]);
const visit = {
  filters: {
    query: "kurta",
    category: "Kurta",
    occasion: "Wedding",
    liked: true,
    maxPrice: "1000",
    colours: ["Navy"],
    sort: "price-desc" as const,
  },
  cart: ["same-stock"],
  source: "main",
  customer: "kept",
};
const cleared = { ...visit, filters: clearCatalogueFacets(visit.filters) };
assert.equal(cleared.filters.query, "kurta");
assert.deepEqual(cleared.cart, visit.cart);
assert.equal(cleared.source, "main");
assert.equal(cleared.customer, "kept");
assert.equal(cleared.filters.sort, "price-desc");
console.log(
  "PASS final redesign catalogue: same-variant facets, OR/AND, channel pricing before filtering, browsing/source isolation, missing prices, stable sort, clear-only-filters.",
);
const job = blankJob("fixture", "entity", "2026-11-18T00:00:00Z");
job.status = "active";
job.receiptMode = "grouped";
job.inputs = [
  {
    id: "a",
    name: "Blue",
    quantity: 6,
    unit: "pcs",
    used: 0,
    unused: 0,
    scrap: 0,
    loss: 0,
  },
  {
    id: "b",
    name: "Red",
    quantity: 4,
    unit: "pcs",
    used: 0,
    unused: 0,
    scrap: 0,
    loss: 0,
  },
] as any;
assert(receiveEligible(job));
assert(!receiveEligible({ ...job, status: "completed" }));
assert(!receiveEligible({ ...job, status: "draft" }));
assert.equal(
  receiptBalanceSummary(job, [
    { inputId: "a", unused: 0, used: 6 },
    { inputId: "b", unused: 0, used: 4 },
  ]),
  "Came back 0 · Consumed 6 / 4 pcs",
);
job.inputs[1].unit = "m";
assert.equal(
  receiptBalanceSummary(job, [
    { inputId: "a", unused: 1, used: 5 },
    { inputId: "b", unused: 2, used: 2 },
  ]),
  "Blue: Came back 1 pcs · Consumed 5 pcs / Red: Came back 2 m · Consumed 2 m",
);
console.log(
  "PASS receipt eligibility and separate original-unit summaries without incompatible totals.",
);
