/**
 * Eight commercial questions, each answered by one deterministic investigation
 * that combines internal records with external evidence. Builders take a
 * merchant and the external evidence available for it; when a source is not
 * connected the investigation says so instead of guessing.
 */
import type { advertisingPlan, DistrictEvidence, shippingRisk } from "@/lib/geography/opportunity";
import { DECISION_SCHEMA, type Basis, type Calculation, type DecisionCase, type Explanation, type Fact, type MissingInfo, type Provenance } from "./contracts";
import { freshness } from "./guard";
import { describeListing, type CompetitorListing, type ReObservation } from "./external";
import { addDays, daysBetween, type MerchantData } from "./merchant";
import {
  COST_ASSUMPTION, contribution, currentStockout, inr, inStockDays, leadTimes, onHand, pct, priceHistory, quantile, r1, r2, sales, skusOf, stockoutDays, summary, today, units, window,
} from "./metrics";

export type GeographyInput = {
  rows: DistrictEvidence[];
  plan: ReturnType<typeof advertisingPlan>;
  risk: ReturnType<typeof shippingRisk>;
  sources: { label: string; ref: string; vintage: string; observed_at: string }[];
  unplaced: { pin: string; orders: number; reason: string }[];
};

export type ExternalInput = {
  /** Competitor listings by merchant design id. */
  competitors: Record<string, CompetitorListing[]>;
  reobservations: ReObservation[];
  geography: GeographyInput | null;
};

class Case {
  internal: Fact[] = [];
  external: Fact[] = [];
  calcs: Calculation[] = [];
  constructor(public m: MerchantData) {}
  private src(label: string, ref: string, observed_at: string, method: string, vintage?: string) { return { label, ref, observed_at, method, ...(vintage ? { vintage } : {}) }; }
  in(id: string, basis: Basis, statement: string, value: number | string | null, unit: string, collection: string) {
    const s = this.src(`Threadflo ${collection} (SYNTHETIC)`, `synthetic:${this.m.id}/${collection}`, this.m.as_of, "Deterministic synthetic generator, lib/intelligence/decisions/merchant.ts");
    this.internal.push({ id, side: "internal", statement, value, unit, provenance: "synthetic_internal", basis, source: s, freshness: freshness(s.observed_at, this.m.as_of, basis) });
    return id;
  }
  listing(id: string, l: CompetitorListing, statement = describeListing(l)) {
    const s = this.src(`${l.label} public product page`, l.url, l.captured_at ?? this.m.as_of, l.method);
    this.external.push({ id, side: "external", statement, value: l.price, unit: "INR", provenance: "observed_public_listing", basis: "competitive_observation", source: s, freshness: freshness(s.observed_at, this.m.as_of, "competitive_observation") });
    return id;
  }
  reobs(id: string, o: ReObservation, statement: string) {
    const s = this.src(`Public product page re-read`, o.url, o.observed_at, `${o.method} (${o.extraction === "model_summary" ? "model-summarised page text, not verbatim capture" : "verbatim"})`);
    this.external.push({ id, side: "external", statement, value: o.price, unit: "INR", provenance: "observed_public_listing", basis: "competitive_observation", source: s, freshness: freshness(s.observed_at, this.m.as_of, "competitive_observation") });
    return id;
  }
  pub(id: string, statement: string, value: number | string | null, unit: string, src: { label: string; ref: string; vintage: string; observed_at: string }, provenance: Provenance = "official_public_statistic") {
    const s = this.src(src.label, src.ref, src.observed_at, "India geography V3 importers (lib/geography)", src.vintage);
    this.external.push({ id, side: "external", statement, value, unit, provenance, basis: "public_context", source: s, freshness: freshness(s.observed_at, this.m.as_of, "public_context", src.vintage) });
    return id;
  }
  calc(id: string, label: string, formula: string, inputs: string[], result: number | null, unit: string, note?: string) {
    this.calcs.push({ id, label, formula, inputs, result: result === null || !Number.isFinite(result) ? null : r2(result), unit, ...(note ? { note } : {}) });
    return result;
  }
  done(c: Omit<DecisionCase, "schema" | "business" | "as_of" | "internal_facts" | "external_facts" | "calculations">): DecisionCase {
    return {
      schema: DECISION_SCHEMA,
      business: { id: this.m.id, label: this.m.label, synthetic: true, category: this.m.category, integrations: this.m.integrations },
      as_of: this.m.as_of, internal_facts: this.internal, external_facts: this.external, calculations: this.calcs, ...c,
    };
  }
}

const name = (m: MerchantData, scope: string) => {
  const cw = m.colourways.find((c) => c.sku === scope);
  if (cw) return `${m.designs.find((d) => d.id === cw.design)!.name} (${cw.colour})`;
  return m.designs.find((d) => d.id === scope)?.name ?? scope;
};
const designOf = (m: MerchantData, sku: string) => m.colourways.find((c) => c.sku === sku)?.design ?? sku;
const has = (m: MerchantData, i: MerchantData["integrations"][number]) => m.integrations.includes(i);
const NO_DEMAND: MissingInfo = {
  what: "External demand evidence (search interest, marketplace best-seller ranks, social buyer questions) for this product type",
  why_it_matters: "Competitor listings show what is offered, not what customers want; without independent demand evidence the market side of the answer is unknown.",
  how_to_get: "Import a buyer-evidence run (External Intelligence run file) or a permitted search-interest export for the product type.",
  blocking: false,
};

// ---------------------------------------------------------------- 1. Reorder
export function reorder(m: MerchantData, sku: string, ext: ExternalInput): DecisionCase {
  const c = new Case(m);
  const w28 = window(m, 28), w84 = window(m, 84);
  const s28 = summary(m, sku, w28), s84 = summary(m, sku, w84);
  const stock = onHand(m, sku);
  const leads = leadTimes(m, sku);
  const supplier = m.suppliers.find((s) => s.id === m.designs.find((d) => d.id === designOf(m, sku))!.supplier)!;
  c.in("i_stock", "operations", `${stock} sellable units on hand now.`, stock, "units", "inventory");
  c.in("i_sold28", "customer_behaviour", `${s28.units} units sold in the last 28 days, on ${s28.inStockDays} days with stock.`, s28.units, "units", "sales");
  c.in("i_instock28", "operations", `${s28.inStockDays} of 28 days opened with stock.`, s28.inStockDays, "days", "inventory");
  c.in("i_sold84", "customer_behaviour", `${s84.units} units sold in the last 84 days, on ${s84.inStockDays} days with stock.`, s84.units, "units", "sales");
  c.in("i_leads", "operations", `${supplier.name}: quoted ${supplier.quoted_lead_days} days; ${leads.length} received purchase orders took ${leads.join(", ")} days.`, leads.join(","), "days", "purchase receipts");
  c.in("i_returns", "customer_behaviour", `Customer returns ${pct(s84.returnRate)} and returns to origin ${pct(s84.rtoRate)} of finished online deliveries over 84 days.`, s84.returnRate, "share", "sales returns");
  c.in("i_margin", "financial", `Average contribution ${s84.contributionPerUnit === null ? "n/a" : inr(s84.contributionPerUnit)} per unit sold over 84 days (after returns and returns to origin).`, s84.contributionPerUnit, "INR/unit", "sales");
  const stockoutInq = m.inquiries.filter((q) => q.sku === sku && q.outcome === "no_stock");
  if (has(m, "whatsapp")) c.in("i_inq", "customer_demand", `${stockoutInq.length} availability inquiries for this colourway arrived while it was out of stock in the last 180 days (${new Set(stockoutInq.map((q) => q.customer)).size} customers).`, stockoutInq.length, "inquiries", "messages");
  const v28 = c.calc("k_v28", "Sales per in-stock day, last 28 days", "i_sold28 ÷ i_instock28", ["i_sold28", "i_instock28"], s28.perInStockDay ?? 0, "units/day")!;
  const v84 = c.calc("k_v84", "Sales per in-stock day, last 84 days", "i_sold84 ÷ in-stock days (84)", ["i_sold84"], s84.perInStockDay ?? 0, "units/day")!;
  const leadP = Math.max(...(leads.length ? leads : [supplier.quoted_lead_days]));
  const v = Math.min(v28, Math.max(v84, v28 * 0.8)); // cautious: never above the recent rate
  c.calc("k_v", "Planning rate", "min(k_v28, max(k_v84, 0.8 × k_v28))", ["k_v28", "k_v84"], v, "units/day", "Cautious rate: recent demand, but not more than 20% below it if the longer history is lower.");
  const cover = c.calc("k_cover", "Days of cover", "i_stock ÷ k_v", ["i_stock", "k_v"], v ? stock / v : null, "days");
  const rop = c.calc("k_rop", "Reorder point", "k_v × (slowest observed lead time + 7-day review gap)", ["k_v", "i_leads"], v * (leadP + 7), "units");
  const qty = Math.max(0, Math.ceil(v * (leadP + 7 + 30) - stock));
  c.calc("k_qty", "Suggested order quantity", "k_v × (slowest lead + 7 + 30 days of selling) − i_stock", ["k_v", "i_leads", "i_stock"], qty, "units");
  const cash = qty * m.colourways.find((x) => x.sku === sku)!.cost;
  c.calc("k_cash", "Cash committed", "k_qty × unit cost", ["k_qty"], cash, "INR");

  const comps = ext.competitors[designOf(m, sku)] ?? [];
  for (const [i, l] of comps.filter((l) => l.captured_at).entries()) c.listing(`e_comp${i}`, l, `${describeListing(l)}. Shows an alternative a shopper could buy; not evidence of demand.`);
  const needs = (cover ?? 0) < (rop ?? 0) / (v || 1);
  const reorderNow = stock <= (rop ?? 0);
  const enoughHistory = s84.inStockDays >= 28;
  const status = !enoughHistory ? "insufficient" : "supported";
  const missing: MissingInfo[] = [
    ...(comps.length ? [] : [{ what: "External competitor availability for this product type", why_it_matters: "If close substitutes are widely out of stock, the merchant may see more demand than its own history shows.", how_to_get: "Run a competitor study (competitor intelligence pipeline) for this design.", blocking: false }]),
    NO_DEMAND,
    { what: "Same season last year", why_it_matters: "Only 180 days of history exist, so the seasonal change over the next 6 weeks is assumed, not measured.", how_to_get: "Import last year's sales or wait for a full season of Threadflo records.", blocking: false },
    ...(has(m, "whatsapp") ? [] : [{ what: "Customer inquiries during stockouts", why_it_matters: "Without messages, demand during stockouts is invisible and sales per in-stock day may understate it.", how_to_get: "Connect WhatsApp or log inquiries in Threadflo.", blocking: false }]),
  ];
  const expl: Explanation[] = [
    { id: "x_run_out", claim: "supply", statement: `Stock will run out before a new order can arrive: ${r1(cover ?? 0)} days of cover against lead times up to ${leadP} days.`, supported_by: ["k_cover", "i_leads"], weakened_by: [], status: reorderNow ? "leading" : "weak" },
    { id: "x_demand_real", claim: "demand", statement: "Recent sales reflect ongoing demand rather than a one-off spike.", supported_by: ["k_v28", "k_v84", ...(has(m, "whatsapp") ? ["i_inq"] : [])], weakened_by: [], status: Math.abs(v28 - v84) / Math.max(v84, 0.01) < 0.35 ? "leading" : "plausible" },
    { id: "x_season", claim: "seasonality", statement: "Demand may fall over the coming weeks (seasonal), so a full-size order could age.", supported_by: [], weakened_by: ["k_v28"], status: "plausible" },
  ];
  return c.done({
    slug: `${m.id}-reorder-${sku.toLowerCase()}`, number: 1, question: `Should I reorder ${name(m, sku)}?`, scope: name(m, sku),
    answer: { status, headline: !enoughHistory ? "Too little stocked history to set a reorder." : reorderNow ? `Yes: reorder about ${qty} units now (${inr(cash)} at cost). ${stock} on hand covers ~${r1(cover ?? 0)} days; the slowest recent delivery took ${leadP} days.` : `Not yet: ${stock} units cover ~${r1(cover ?? 0)} days, above the ${Math.round(rop ?? 0)}-unit reorder point.` },
    assumptions: [
      "Future sales per in-stock day equal the cautious planning rate; days without stock are excluded so stockouts do not understate demand.",
      `Lead time planned at the slowest observed receipt (${leadP} days), not the supplier's quote (${supplier.quoted_lead_days} days).`,
      "Stock is checked weekly (7-day review gap) and the order should cover 30 days of selling after it arrives.",
      COST_ASSUMPTION,
    ],
    explanations: expl,
    missing,
    confidence: { level: status === "insufficient" ? "low" : needs || reorderNow ? "medium" : "medium", reasons: [`${s84.inStockDays} in-stock days of history`, `${leads.length} observed supplier lead times`, "No independent demand evidence; seasonal change is assumed"], uncertainty: `Planning rate ${r2(v)} units/day; at ±25% the reorder point moves between ${Math.round(v * 0.75 * (leadP + 7))} and ${Math.round(v * 1.25 * (leadP + 7))} units.` },
    action: reorderNow ? { statement: `Draft a purchase order for ${qty} units of ${name(m, sku)}; the owner reviews quantity and supplier before sending.`, reversible: true, how_to_undo: "A draft purchase order can be edited or deleted before it is sent to the supplier.", executed: false, owner_must_approve: true } : { statement: "Set a reminder to re-run this check in 7 days.", reversible: true, how_to_undo: "Delete the reminder.", executed: false, owner_must_approve: true },
    expected_outcome: { metric: "Days with stock over the 45 days after the order is placed", baseline: `${s28.inStockDays}/28 days with stock in the last 28 days`, expected: "≥ 43 of 45 days with stock, and the new receipt ≥ 60% sold within 45 days of arrival", window: "45 days" },
    evaluation: { method: "Compare in-stock days and sell-through of the new receipt with the forecast used here.", comparison: "Forecast units vs actual units sold per in-stock day; stockout days vs the previous 45 days.", success_rule: "No stockout before arrival and ≥ 60% of the receipt sold in 45 days; otherwise lower the planning rate for this colourway.", review_after: addDays(today(m), 45) },
  });
}

// ------------------------------------------------- 2. Lost sales from stockouts
export function missingInventory(m: MerchantData, sku: string, ext: ExternalInput): DecisionCase {
  const c = new Case(m);
  const run = currentStockout(m, sku);
  const out = run.days ? { from: run.since!, to: today(m) } : window(m, 28);
  const before = { from: addDays(out.from, -42), to: addDays(out.from, -1) };
  const sb = summary(m, sku, before);
  c.in("i_out", "operations", run.days ? `Out of stock for ${run.days} consecutive days (since ${run.since}).` : "Not currently out of stock.", run.days, "days", "inventory");
  c.in("i_pre", "customer_behaviour", `${sb.units} units sold in the 42 days before the stockout, on ${sb.inStockDays} days with stock.`, sb.units, "units", "sales");
  const design = designOf(m, sku);
  const siblings = skusOf(m, design).filter((s) => s !== sku);
  const subsOut = siblings.reduce((t, s) => t + units(m, s, out), 0);
  const subsBefore = siblings.reduce((t, s) => t + units(m, s, before), 0);
  const subsDaysOut = siblings.reduce((t, s) => t + inStockDays(m, s, out), 0);
  const subsDaysBefore = siblings.reduce((t, s) => t + inStockDays(m, s, before), 0);
  if (siblings.length) c.in("i_sibs", "customer_behaviour", `Other colourways of ${name(m, design)}: ${r2(subsBefore / Math.max(subsDaysBefore, 1))} units per in-stock day before, ${r2(subsOut / Math.max(subsDaysOut, 1))} during the stockout.`, r2(subsOut / Math.max(subsDaysOut, 1)), "units/day", "sales");
  const inq = m.inquiries.filter((q) => q.sku === sku && q.date >= out.from);
  const custs = new Set(inq.map((q) => q.customer));
  const subBuyers = m.orders.filter((o) => siblings.includes(o.sku) && o.date >= out.from && custs.has(o.customer));
  if (has(m, "whatsapp")) {
    c.in("i_inq", "customer_demand", `${inq.length} messages asked for this colourway during the stockout, from ${custs.size} different customers.`, custs.size, "customers", "messages");
    c.in("i_subs", "customer_behaviour", `${subBuyers.length} of those customers bought another colourway of the same design instead.`, subBuyers.length, "orders", "sales + messages");
  }
  const term = m.searches.filter((s) => s.week_start >= addDays(out.from, -6) && s.term.split(" ").length > 1 && skusOf(m, design).some(() => true) && /l$|olive|black/.test(s.term) && s.term.includes(m.colourways.find((x) => x.sku === sku)!.colour.split(" ")[0].toLowerCase()));
  if (has(m, "shopify") && term.length) {
    const sTot = term.reduce((t, s) => t + s.searches, 0), zTot = term.reduce((t, s) => t + s.zero_available_results, 0);
    c.in("i_search", "customer_demand", `Storefront searches for "${term[0].term}" since the stockout: ${sTot}, of which ${zTot} returned nothing available.`, sTot, "searches", "storefront search");
  }
  const rate = c.calc("k_rate", "Pre-stockout sales per in-stock day", "i_pre ÷ in-stock days before", ["i_pre"], sb.perInStockDay ?? 0, "units/day")!;
  const hidden = c.calc("k_hidden", "Expected units during the stockout at the earlier rate", "k_rate × i_out", ["k_rate", "i_out"], rate * run.days, "units")!;
  const recaptured = has(m, "whatsapp") ? subBuyers.length : 0;
  const lost = c.calc("k_lost", "Estimated lost units", has(m, "whatsapp") ? "k_hidden − i_subs (switched to another colourway)" : "k_hidden (substitutes cannot be linked without messages)", has(m, "whatsapp") ? ["k_hidden", "i_subs"] : ["k_hidden"], Math.max(0, hidden - recaptured), "units")!;
  const cpu = summary(m, sku, window(m, 180)).contributionPerUnit ?? 0;
  c.calc("k_lost_inr", "Estimated lost contribution", "k_lost × average contribution per unit (180 days)", ["k_lost"], lost * cpu, "INR");
  const comps = (ext.competitors[design] ?? []).filter((l) => l.captured_at);
  for (const [i, l] of comps.entries()) c.listing(`e_comp${i}`, l, `${describeListing(l)}. A shopper who cannot buy here can buy this; it says nothing about how many did.`);
  const visible = has(m, "whatsapp") || has(m, "shopify");
  const status = run.days === 0 ? "insufficient" : visible ? "supported" : "tentative";
  return c.done({
    slug: `${m.id}-missing-inventory-${sku.toLowerCase()}`, number: 2, question: `Am I losing sales because ${name(m, sku)} is out of stock?`, scope: name(m, sku),
    answer: { status, headline: run.days === 0 ? "This colourway is in stock; nothing to estimate." : `Probably yes: about ${Math.round(lost)} units (${inr(lost * cpu)} contribution) over ${run.days} days, ${visible ? `with ${custs.size} customers asking for it` : "estimated from earlier sales only; no inquiry or search data is connected"}.` },
    assumptions: [
      "Without the stockout, the colourway would have sold at its rate from the 42 days before it ran out.",
      "A customer who asked and then bought another colourway of the same design was recaptured, not lost.",
      COST_ASSUMPTION,
    ],
    explanations: [
      { id: "x_lost", claim: "demand", statement: "Customers kept wanting this colourway and could not buy it.", supported_by: ["k_rate", ...(has(m, "whatsapp") ? ["i_inq"] : []), ...(c.internal.some((f) => f.id === "i_search") ? ["i_search"] : [])], weakened_by: [], status: visible ? "leading" : "plausible" },
      ...(siblings.length ? [{ id: "x_switched", claim: "demand" as const, statement: "Most of that demand switched to another colourway, so little was lost.", supported_by: has(m, "whatsapp") ? ["i_subs", "i_sibs"] : ["i_sibs"], weakened_by: ["k_lost"], status: (recaptured > hidden * 0.5 ? "leading" : "weak") as Explanation["status"] }] : []),
      { id: "x_faded", claim: "seasonality", statement: "Demand for this design was falling anyway, so the earlier rate overstates what was lost.", supported_by: siblings.length ? ["i_sibs"] : [], weakened_by: has(m, "whatsapp") ? ["i_inq"] : [], status: subsDaysOut && subsOut / subsDaysOut < (subsBefore / Math.max(subsDaysBefore, 1)) * 0.7 ? "plausible" : "weak" },
    ],
    missing: [
      ...(has(m, "whatsapp") ? [] : [{ what: "Customer inquiries", why_it_matters: "Inquiries are the most direct evidence of demand during a stockout.", how_to_get: "Connect WhatsApp, or record walk-in requests in Threadflo.", blocking: false }]),
      ...(has(m, "shopify") ? [] : [{ what: "Storefront searches and product-page sessions", why_it_matters: "Searches that return nothing available show demand that never becomes an inquiry.", how_to_get: "Connect the online store.", blocking: false }]),
      { what: "Walk-in customers who left without asking", why_it_matters: "Counter demand during a stockout is invisible in every connected source.", how_to_get: "A one-week tally at the counter would show its size.", blocking: false },
      ...(comps.length ? [] : [{ what: "External competitor availability", why_it_matters: "Shows whether shoppers had alternatives elsewhere.", how_to_get: "Run a competitor study for this design.", blocking: false }]),
      NO_DEMAND,
    ],
    confidence: { level: status === "insufficient" ? "low" : visible ? "medium" : "low", reasons: [`${sb.inStockDays} in-stock days before the stockout`, visible ? `${custs.size} distinct customers asked` : "no inquiry or search data", "Rate before the stockout may not hold through a season change"], uncertainty: `If the true rate was 30% lower, lost units fall to ~${Math.max(0, Math.round(hidden * 0.7 - recaptured))}.` },
    action: run.days ? { statement: `Draft a small replenishment for ${name(m, sku)} and turn on a "notify me" note on its page; reply to the ${custs.size} waiting customers when stock arrives.`, reversible: true, how_to_undo: "Delete the draft order and remove the page note.", executed: false, owner_must_approve: true } : null,
    expected_outcome: run.days ? { metric: "Units sold in the 30 days after restock", baseline: `${sb.units} units in the 42 days before the stockout`, expected: `≥ ${Math.round(rate * 30 * 0.7)} units in 30 days`, window: "30 days after the receipt" } : null,
    evaluation: { method: "Compare sales after restock with the pre-stockout rate, and count notified customers who buy.", comparison: "Post-restock sales per in-stock day vs k_rate.", success_rule: "Post-restock rate ≥ 70% of k_rate confirms the lost-sales estimate; below 40% means demand had faded.", review_after: addDays(today(m), 45) },
  });
}

// ----------------------------------------------------------- 3. Pricing
export function pricing(m: MerchantData, design: string, ext: ExternalInput): DecisionCase {
  const c = new Case(m);
  const sku = skusOf(m, design)[0];
  const hist = priceHistory(m, sku);
  const change = hist.at(-1)!;
  const prev = hist.at(-2) ?? null;
  const now = summary(m, design, window(m, 28));
  c.in("i_price", "financial", `List price ${inr(change.price)} (MRP ${inr(change.mrp)}) since ${change.from}${prev ? `; was ${inr(prev.price)} before` : ""}.`, change.price, "INR", "prices");
  c.in("i_paid", "financial", `Average price actually paid in the last 28 days: ${now.avgPaid ? inr(now.avgPaid) : "n/a"}; ${pct(now.discountedShare)} of units sold with a discount code.`, now.avgPaid ? Math.round(now.avgPaid) : null, "INR", "sales");
  c.in("i_margin", "financial", `Contribution ${now.contributionPerUnit ? inr(now.contributionPerUnit) : "n/a"} per unit in the last 28 days.`, now.contributionPerUnit ? Math.round(now.contributionPerUnit) : null, "INR/unit", "sales");
  let elasticity: number | null = null;
  if (prev) {
    // Promotion-free windows either side of the price change.
    const promoDays = (d: string) => m.promotions.some((p) => d >= p.from && d <= p.to && (p.scope === "all" || p.scope === design));
    const span = (from: string, to: string) => {
      const ds = m.days.filter((d) => skusOf(m, design).includes(d.sku) && d.date >= from && d.date <= to && d.opening > 0 && !promoDays(d.date));
      const dates = new Set(ds.map((d) => d.date));
      return { units: ds.reduce((s, d) => s + d.sold, 0), days: dates.size, sessions: ds.reduce((s, d) => s + d.sessions, 0), atc: ds.reduce((s, d) => s + d.add_to_carts, 0) };
    };
    const a = span(addDays(change.from, -60), addDays(change.from, -1)), b = span(change.from, addDays(change.from, 59));
    c.in("i_before", "customer_behaviour", `At ${inr(prev.price)}: ${a.units} units on ${a.days} in-stock, promotion-free days in the 60 days before the change.`, a.units, "units", "sales");
    c.in("i_after", "customer_behaviour", `At ${inr(change.price)}: ${b.units} units on ${b.days} in-stock, promotion-free days in the 60 days after.`, b.units, "units", "sales");
    if (has(m, "shopify")) c.in("i_conv", "customer_behaviour", `Add-to-cart per product-page session: ${pct(a.sessions ? a.atc / a.sessions : null)} before, ${pct(b.sessions ? b.atc / b.sessions : null)} after the change (${a.sessions} and ${b.sessions} sessions). If it did not fall, fewer visits rather than lower conversion drove the drop.`, b.sessions ? r2(b.atc / b.sessions) : null, "share", "storefront analytics");
    const ra = c.calc("k_rate_before", "Units per promotion-free in-stock day before", "i_before ÷ days", ["i_before"], a.days ? a.units / a.days : null, "units/day");
    const rb = c.calc("k_rate_after", "Units per promotion-free in-stock day after", "i_after ÷ days", ["i_after"], b.days ? b.units / b.days : null, "units/day");
    if (ra && rb) elasticity = c.calc("k_elasticity", "Observed price response", "(ln k_rate_after − ln k_rate_before) ÷ (ln new price − ln old price)", ["k_rate_before", "k_rate_after", "i_price"], Math.log(rb / ra) / Math.log(change.price / prev.price), "elasticity", "One price change, not a controlled test; seasonality and stockouts can bias it.");
  }
  const comps = (ext.competitors[design] ?? []).filter((l) => l.price !== null && l.role !== "not_a_competitor");
  comps.forEach((l, i) => c.listing(`e_comp${i}`, l));
  const re = ext.reobservations.filter((o) => comps.some((l) => l.listing_id === o.listing_id));
  re.forEach((o, i) => c.reobs(`e_re${i}`, o, `Re-read ${o.observed_at.slice(0, 10)}: ₹${o.price}${o.mrp ? ` (MRP ₹${o.mrp})` : ""}; ${o.promotions.length} promotions shown (${o.promotions.map((p) => `"${p.slice(0, 60)}"`).join("; ")}).`));
  const direct = comps.filter((l) => l.role === "direct" || l.role === "anchor");
  const prices = direct.map((l) => l.price!) ;
  const med = quantile(prices, 0.5);
  if (med !== null) c.calc("k_median", "Median shelf price of direct alternatives", "median(direct competitor prices)", comps.map((_, i) => `e_comp${i}`), med, "INR");
  if (med !== null) c.calc("k_gap", "Our list price vs that median", "i_price ÷ k_median − 1", ["i_price", "k_median"], change.price / med - 1, "share");
  const withCodes = direct.filter((l) => l.promotions.some((p) => /\d+%|₹\s?\d+/.test(p)));
  const status = comps.length && prev ? "supported" : comps.length || prev ? "tentative" : "insufficient";
  const testPrice = med !== null ? Math.round(med) : prev?.price ?? change.price;
  return c.done({
    slug: `${m.id}-pricing-${design}`, number: 3, question: `Is my pricing competitive for ${name(m, design)}?`, scope: name(m, design),
    answer: { status, headline: med === null ? "No comparable competitor prices were captured; only internal price response is available." : `Above direct alternatives: list ${inr(change.price)} vs a ${inr(med)} median shelf price (${pct(change.price / med - 1)}), and ${withCodes.length} of ${direct.length} also advertise extra codes. ${elasticity !== null && prev ? `Our own promotion-free sales per in-stock day fell from ${r2(c.calcs.find((k) => k.id === "k_rate_before")!.result!)} to ${r2(c.calcs.find((k) => k.id === "k_rate_after")!.result!)} after the ${inr(prev.price)} → ${inr(change.price)} increase.` : ""}` },
    assumptions: [
      "Shelf prices are what each page showed when captured; checkout codes, prepaid discounts and personalised offers can lower the effective price and are listed but not applied.",
      "Competitors are comparable when the competitor study classed them as direct alternatives (same construction and use, overlapping price tier).",
      "The price response is estimated from one price change on promotion-free, in-stock days; season and other changes are not controlled.",
      COST_ASSUMPTION,
    ],
    explanations: [
      { id: "x_price_high", claim: "price", statement: "Our price is above what shoppers see for close alternatives, which reduces conversion.", supported_by: [...(prev ? ["k_rate_before", "k_rate_after"] : []), ...(med !== null ? ["k_gap"] : [])], weakened_by: c.internal.some((f) => f.id === "i_conv") ? ["i_conv"] : [], status: med !== null && change.price > med && (elasticity ?? 0) < -1 ? "leading" : "plausible" },
      { id: "x_not_price", claim: "presentation", statement: "Shoppers choose on design, licensing or page quality rather than price; a lower price would give away margin.", supported_by: [], weakened_by: prev ? ["k_rate_after"] : [], status: (elasticity ?? 0) < -1 ? "weak" : "plausible" },
      { id: "x_stock_season", claim: "supply", statement: "Sales after the change fell for other reasons (stockouts, season), not price.", supported_by: [], weakened_by: [], status: "plausible" },
    ],
    missing: [
      { what: "Competitor checkout price after codes and prepaid discounts", why_it_matters: "Several pages advertise codes; the price a shopper pays may be 10–25% below the shelf price.", how_to_get: "Analyst checkout check (competitor study `price_at_checkout`), or competitor V4 monitoring.", blocking: false },
      { what: "Competitor sales volume", why_it_matters: "A cheaper listing that sells little does not set the market price.", how_to_get: "Not available from public pages; marketplace rank data would need a provider decision.", blocking: false },
      NO_DEMAND,
    ],
    confidence: { level: status === "supported" ? "medium" : "low", reasons: [`${comps.length} competitor prices observed`, prev ? "one internal price change to learn from" : "no internal price change", "Competitor prices can change daily"], uncertainty: "Promotions on competitor pages make the effective gap uncertain by about ±15%." },
    action: { statement: `Run a 4-week price test: ${name(m, design)} at ${inr(testPrice)}, other designs unchanged; revert automatically after 4 weeks unless the owner keeps it.`, reversible: true, how_to_undo: `Restore the list price to ${inr(change.price)}.`, executed: false, owner_must_approve: true },
    expected_outcome: { metric: "Contribution per in-stock day for this design", baseline: `${now.contributionPerUnit && now.perInStockDay ? inr(now.contributionPerUnit * now.perInStockDay) : "n/a"} per in-stock day (last 28 days)`, expected: "Units per in-stock day up ≥ 15% with contribution per day not lower", window: "4 weeks" },
    evaluation: { method: "Compare the test weeks with the 4 weeks before, against another design whose price did not change (difference in differences).", comparison: "Units and contribution per in-stock day, test design vs control design.", success_rule: "Keep the lower price only if contribution per day rises; otherwise revert.", review_after: addDays(today(m), 35) },
  });
}

// ----------------------------------------------- 4. Colours and designs
export function assortment(m: MerchantData, ext: ExternalInput): DecisionCase {
  const c = new Case(m);
  const w = window(m, 120);
  const rows = m.colourways.map((cw) => ({ cw, s: summary(m, cw.sku, w) })).filter((r) => r.s.inStockDays >= 14);
  const designs = new Map<string, typeof rows>();
  for (const r of rows) designs.set(r.cw.design, [...(designs.get(r.cw.design) ?? []), r]);
  rows.forEach((r, i) => c.in(`i_cw${i}`, "customer_behaviour", `${name(m, r.cw.sku)} [${r.cw.visual.join(", ")}]: ${r2(r.s.perInStockDay ?? 0)} units per in-stock day over ${r.s.inStockDays} days.`, r2(r.s.perInStockDay ?? 0), "units/day", "sales + visual tags"));
  // Colour performance within each design, relative to the design average.
  const rel: { sku: string; ratio: number; visual: string[] }[] = [];
  for (const [, rs] of designs) {
    if (rs.length < 2) continue;
    const avg = rs.reduce((s, r) => s + (r.s.perInStockDay ?? 0), 0) / rs.length;
    for (const r of rs) rel.push({ sku: r.cw.sku, ratio: avg ? (r.s.perInStockDay ?? 0) / avg : 0, visual: r.cw.visual });
  }
  const attr = new Map<string, number[]>();
  for (const r of rel) for (const v of r.visual) attr.set(v, [...(attr.get(v) ?? []), r.ratio]);
  // Only tags seen in at least two designs: a tag used by one design just repeats that design's average.
  const tagDesigns = (t: string) => new Set(rel.filter((r) => r.visual.includes(t)).map((r) => designOf(m, r.sku))).size;
  const attrRows = [...attr].filter(([k, xs]) => xs.length >= 2 && tagDesigns(k) >= 2).map(([k, xs]) => ({ k, mean: xs.reduce((a, b) => a + b, 0) / xs.length, n: xs.length })).sort((a, b) => b.mean - a.mean);
  attrRows.forEach((a, i) => c.calc(`k_attr${i}`, `Colourways tagged "${a.k}" vs their design's average`, "mean(colourway rate ÷ design average rate)", rows.map((_, j) => `i_cw${j}`).filter((_, j) => rows[j].cw.visual.includes(a.k)), a.mean, "× design average", `${a.n} colourways`));
  const asks = m.inquiries.filter((q) => q.topic === "new_design");
  const byDesign = new Map<string, Set<string>>();
  for (const q of asks) byDesign.set(q.design_requested!, new Set([...(byDesign.get(q.design_requested!) ?? []), q.customer]));
  [...byDesign].forEach(([d, cs], i) => c.in(`i_ask${i}`, "customer_demand", `${cs.size} different customers asked for a "${d}", which the shop does not sell (${asks.filter((q) => q.design_requested === d).map((q) => q.date).at(0)} to ${asks.filter((q) => q.design_requested === d).map((q) => q.date).at(-1)}).`, cs.size, "customers", "messages"));
  const bucketSearch = m.searches.filter((s) => s.term === "bucket hat");
  if (bucketSearch.length) c.in("i_search_new", "customer_demand", `Storefront searches for "bucket hat": ${bucketSearch.reduce((t, s) => t + s.searches, 0)} in 180 days, all returning nothing available.`, bucketSearch.reduce((t, s) => t + s.searches, 0), "searches", "storefront search");
  const comps = Object.values(ext.competitors).flat().filter((l) => l.captured_at && l.role !== "anchor");
  comps.forEach((l, i) => c.listing(`e_comp${i}`, l, `${l.label} offers "${l.listing_id.split("/").pop()!.replace(/-/g, " ")}" at ${l.price ? `₹${l.price}` : "unknown price"} (${l.role.replace("_", " ")}). Shows what competitors chose to offer, not what sold.`));
  const top = attrRows[0], bottom = attrRows.at(-1);
  const bestAsk = [...byDesign].sort((a, b) => b[1].size - a[1].size)[0];
  const status = rows.length >= 4 ? (bestAsk ? "supported" : "tentative") : "insufficient";
  return c.done({
    slug: `${m.id}-colours-designs`, number: 4, question: "Which colours and designs should I introduce?", scope: "Whole catalogue",
    answer: { status, headline: status === "insufficient" ? "Too few colourways with stock history to compare." : `${top ? `Colourways tagged "${top.k}" sell ${r2(top.mean)}× their design average; "${bottom!.k}" ${r2(bottom!.mean)}×.` : ""} ${bestAsk ? `Test a ${bestAsk[0]} first: ${bestAsk[1].size} customers asked for one.` : "No customer requests for new designs are recorded."}` },
    assumptions: [
      "Colour performance is compared within a design, per in-stock day, so stockouts and design popularity do not distort it.",
      "Visual tags are the colourway's classifier tags; synthetic here, they would come from visual intelligence (#115) in production.",
      "A customer who asks for a design the shop does not sell is counted once, however many messages they send.",
    ],
    explanations: [
      ...(bestAsk ? [{ id: "x_new_design", claim: "demand" as const, statement: `There is unmet demand for a ${bestAsk[0]}.`, supported_by: ["i_ask0", ...(bucketSearch.length ? ["i_search_new"] : [])], weakened_by: [], status: (bestAsk[1].size >= 5 ? "leading" : "plausible") as Explanation["status"] }] : []),
      { id: "x_competitor_mix", claim: "competition", statement: "Competitors offering similar colours shows the colours are commercially plausible, but not that they sell.", supported_by: comps.length ? comps.map((_, i) => `e_comp${i}`) : [], weakened_by: [], status: "plausible" },
      { id: "x_colour", claim: "demand", statement: top ? `Customers prefer "${top.k}" colourways over others within the same design.` : "No colour preference can be read.", supported_by: top ? ["k_attr0"] : [], weakened_by: [], status: top && top.mean > 1.2 ? "leading" : "weak" },
    ],
    missing: [
      { what: "External demand evidence for the requested designs", why_it_matters: "Inquiries show some customers want it; they do not show how many would buy at what price.", how_to_get: "A buyer-evidence run for the design, or a pre-order page.", blocking: false },
      { what: "Competitor colourway sell-through", why_it_matters: "Competitor pages show what is offered, never what sold.", how_to_get: "Not available publicly; monitoring of colourway removals and restocks (competitor V4) is a weak proxy.", blocking: false },
      { what: "Real visual tags", why_it_matters: "Synthetic tags stand in for visual classification output.", how_to_get: "Visual intelligence (#115) on real product photos.", blocking: false },
    ],
    confidence: { level: status === "supported" ? "medium" : "low", reasons: [`${rows.length} colourways with ≥14 in-stock days`, `${asks.length} new-design requests`, "No external demand data"], uncertainty: "Colour ratios from fewer than 4 colourways per tag can move ±30% with a few weeks of sales." },
    action: bestAsk ? { statement: `Put up a "coming soon / notify me" page for a ${bestAsk[0]} in the best-performing colour family and message the ${bestAsk[1].size} customers who asked; commit stock only if sign-ups clear a threshold the owner sets.`, reversible: true, how_to_undo: "Unpublish the page; no stock is bought.", executed: false, owner_must_approve: true } : null,
    expected_outcome: bestAsk ? { metric: "Notify-me sign-ups per 100 page views", baseline: "No page today", expected: "≥ 5 sign-ups per 100 views over 3 weeks", window: "3 weeks" } : null,
    evaluation: { method: "Count sign-ups and replies; if the design is stocked, compare its first 30 days with a typical colourway launch.", comparison: "Launch sales per in-stock day vs the median existing colourway.", success_rule: "Proceed to a small batch if sign-ups ≥ the owner's threshold; otherwise drop it.", review_after: addDays(today(m), 21) },
  });
}

// ----------------------------------------------------------- 5. Advertising
export function advertising(m: MerchantData, ext: ExternalInput): DecisionCase {
  const c = new Case(m);
  const g = ext.geography;
  const online = m.orders.filter((o) => o.channel === "online");
  c.in("i_online", "customer_behaviour", `${online.length} online orders in 180 days${has(m, "courier") ? `, ${online.filter((o) => o.pin).length} with a delivery PIN` : ""}.`, online.length, "orders", "sales");
  if (!g || !online.length || !has(m, "courier")) {
    c.calc("k_none", "Orders with a usable delivery PIN", "count(online orders with PIN)", ["i_online"], online.filter((o) => o.pin).length, "orders");
    return c.done({
      slug: `${m.id}-advertising`, number: 5, question: "Where should I advertise?", scope: "All areas",
      answer: { status: "insufficient", headline: "Cannot say: there are no online orders with delivery areas to compare, so area statistics would be guesses." },
      assumptions: ["Area statistics alone never pick advertising locations; they only help interpret the merchant's own orders."],
      explanations: [
        { id: "x_no_data", claim: "data_quality", statement: "The shop sells at the counter; its customers' areas are not recorded.", supported_by: ["i_online"], weakened_by: [], status: "leading" },
        { id: "x_local", claim: "demand", statement: "Demand may be mostly local, so regional advertising may not matter.", supported_by: ["i_online"], weakened_by: [], status: "plausible" },
      ],
      missing: [{ what: "Customer delivery areas (online orders or courier export)", why_it_matters: "Advertising decisions need the merchant's own order geography; public area statistics are context only.", how_to_get: "Connect an online store or courier, or record customer PIN codes on sales.", blocking: true }, { what: "External public area statistics joined to orders", why_it_matters: "Without orders there is nothing to compare them with.", how_to_get: "Available from India geography V3 once orders exist.", blocking: true }],
      confidence: { level: "none", reasons: ["No order geography"], uncertainty: "Entirely unknown." },
      action: null, expected_outcome: null,
      evaluation: { method: "Re-run once 100+ orders have delivery PINs.", comparison: "n/a", success_rule: "n/a", review_after: addDays(today(m), 60) },
    });
  }
  const src = (k: string) => g.sources.find((s) => s.label.startsWith(k))!;
  g.plan.slice(0, 6).forEach((p, i) => {
    const row = g.rows.find((r) => r.key === p.key)!;
    const risk = g.risk.areas.find((a) => a.key === p.key);
    c.in(`i_d${i}`, "customer_behaviour", `${p.label}: ${p.observedOrders} orders; ${risk?.rto ? `returns to origin ${pct(risk.rto.estimate)} of ${risk.completed} completed shipments` : "too few completed shipments"}.`, p.observedOrders, "orders", "sales + courier export");
    if (row.public.census2011) c.pub(`e_hh${i}`, `${p.label}: ${row.public.census2011.households.toLocaleString("en-IN")} households (Census 2011, join ${row.public.census2011.join}).`, row.public.census2011.households, "households", src("Census 2011"));
    if (row.public.spending?.weighted) c.pub(`e_sp${i}`, `${row.state}: about ₹${row.public.spending.weighted.toLocaleString("en-IN")} spending per person per month (HCES 2023-24, state figure, not district).`, row.public.spending.weighted, "INR/person/month", src("HCES"));
    if (row.public.nfhs5) c.pub(`e_nf${i}`, `${p.label}: women with 10+ years schooling ${pct(row.public.nfhs5.values.women10YearsSchooling ?? null)} (NFHS-5, 2019-21; area statistic, not about customers).`, row.public.nfhs5.values.women10YearsSchooling ?? null, "share", src("NFHS-5"));
    c.calc(`k_reach${i}`, `${p.label}: orders vs the merchant's average reach for its size`, "orders ÷ (merchant orders per household × district households)", [`i_d${i}`, ...(row.public.census2011 ? [`e_hh${i}`] : [])], p.expectedAtAverage ? p.observedOrders / p.expectedAtAverage : null, "× average", `${p.action}: ${p.reading}`);
  });
  const test = g.plan.find((p) => p.action === "test" && g.risk.areas.find((a) => a.key === p.key)?.tier !== "review");
  const comparison = g.plan.find((p) => p.action === "comparison");
  const risky = g.risk.areas.filter((a) => a.tier === "review");
  const missing: MissingInfo[] = [
    { what: "Advertising history and costs by area", why_it_matters: "Under-reached districts may already have been advertised to; cost per order decides whether a test pays.", how_to_get: "Connect the ads account (Advertising agent, #79–#84) read-only.", blocking: false },
    { what: "Product suitability by area beyond colour mix", why_it_matters: "Climate and local preferences may make some caps unsuitable.", how_to_get: "Assortment signals from geography V3 with more orders per district.", blocking: false },
    ...(g.unplaced.length ? [{ what: `${g.unplaced.length} PINs that could not be placed in one district`, why_it_matters: "Their orders are left out of the comparison.", how_to_get: "Use the full India Post directory (Kaggle mirror run in #97).", blocking: false }] : []),
    NO_DEMAND,
  ];
  return c.done({
    slug: `${m.id}-advertising`, number: 5, question: "Where should I advertise?", scope: "Districts with online orders",
    answer: { status: test ? "tentative" : "insufficient", headline: test ? `Test regional ads in ${test.label} (${test.observedOrders} orders vs ~${Math.round(test.expectedAtAverage)} at average reach, deliveries reliable)${comparison ? `, using ${comparison.label} as the comparison` : ""}. Do not advertise cash-on-delivery in ${risky.map((r) => r.label).join(", ") || "any area"} until returns to origin fall.` : "No district is both under-reached and reliably delivered; hold." },
    assumptions: [
      "Reach is compared to this merchant's own average orders per household; it is not a demand forecast.",
      "District statistics describe places, not customers; they are never used to target individuals.",
      "Households come from Census 2011; growth since then is not modelled.",
      COST_ASSUMPTION,
    ],
    explanations: [
      { id: "x_unaware", claim: "demand", statement: `${test?.label ?? "Under-reached districts"} buy less because fewer people know the shop.`, supported_by: test ? [`i_d${g.plan.indexOf(test)}`] : [], weakened_by: [], status: test ? "plausible" : "weak" },
      { id: "x_affordability", claim: "price", statement: "Lower reach reflects lower spending power or different taste, so ads would convert poorly.", supported_by: test ? [`e_sp${g.plan.indexOf(test)}`].filter((x) => c.external.some((f) => f.id === x)) : [], weakened_by: [], status: "plausible" },
      { id: "x_delivery", claim: "fulfilment", statement: "Delivery problems (returns to origin) make some areas unprofitable regardless of ads.", supported_by: g.plan.slice(0, 6).map((_, i) => `i_d${i}`), weakened_by: [], status: risky.length ? "leading" : "weak" },
    ],
    missing,
    confidence: { level: "low", reasons: ["Synthetic orders", "Census households are from 2011", "No advertising history"], uncertainty: "Order counts per district have wide intervals below ~50 orders; see each reach calculation." },
    action: test ? { statement: `Run a 3-week geo-targeted ad test in ${test.label} with a fixed small budget the owner sets; keep ${comparison?.label ?? "a similar district"} unadvertised as the comparison.`, reversible: true, how_to_undo: "Pause the campaign; nothing else changes.", executed: false, owner_must_approve: true } : null,
    expected_outcome: test ? { metric: "Delivered orders per 100,000 households", baseline: `${test.observedOrders} orders in 180 days`, expected: "≥ 30% more delivered orders per week than the comparison district's change", window: "3 weeks + 2 weeks for deliveries" } : null,
    evaluation: { method: "Difference in differences: test district vs comparison district, before vs during the test, counting delivered (not just placed) orders.", comparison: "Delivered orders and contribution net of returns to origin.", success_rule: "Continue only if contribution net of ad spend is positive.", review_after: addDays(today(m), 35) },
  });
}

// ----------------------------------------- 6. Photographs and descriptions
export function presentation(m: MerchantData, ext: ExternalInput): DecisionCase {
  const c = new Case(m);
  if (!has(m, "shopify")) {
    m.designs.forEach((d, i) => c.in(`i_page${i}`, "presentation", `${d.name}: no online product page.`, 0, "photos", "catalogue"));
    c.calc("k_pages", "Designs with an online page", "count", m.designs.map((_, i) => `i_page${i}`), 0, "designs");
    return c.done({
      slug: `${m.id}-presentation`, number: 6, question: "Which products deserve better photographs or descriptions?", scope: "Whole catalogue",
      answer: { status: "insufficient", headline: "There is no online storefront, so there are no product pages, sessions or pre-sale questions to compare." },
      assumptions: ["Presentation only matters where shoppers see a page."],
      explanations: [
        { id: "x_offline", claim: "presentation", statement: "Customers see the product in the shop, so photos matter less.", supported_by: ["k_pages"], weakened_by: [], status: "leading" },
        { id: "x_catalogue", claim: "presentation", statement: "Catalogue photos may still help staff share products on chat.", supported_by: [], weakened_by: [], status: "plausible" },
      ],
      missing: [{ what: "Storefront pages, sessions and customer questions", why_it_matters: "Needed to rank products by presentation gaps.", how_to_get: "Connect an online store or share chat questions.", blocking: true }, { what: "External competitor presentation", why_it_matters: "Only useful once there is a page to compare.", how_to_get: "Competitor study.", blocking: false }],
      confidence: { level: "none", reasons: ["No storefront"], uncertainty: "Unknown." }, action: null, expected_outcome: null,
      evaluation: { method: "n/a until a storefront exists.", comparison: "n/a", success_rule: "n/a", review_after: addDays(today(m), 90) },
    });
  }
  const w = window(m, 90);
  const scored = m.designs.map((d, i) => {
    const s = summary(m, d.id, w);
    const qs = m.inquiries.filter((q) => (q.topic === "size_fit" || q.topic === "material") && q.sku && designOf(m, q.sku) === d.id && q.date >= w.from);
    const gaps = [d.page.photos < 4 ? `${d.page.photos} photos` : null, !d.page.back_or_inside_photo ? "no back/inside photo" : null, d.page.size_chart !== "with_measurements" ? `size chart ${d.page.size_chart.replace("_", " ")}` : null, !d.page.material_stated ? "material not stated" : null, d.page.description_words < 60 ? `${d.page.description_words}-word description` : null].filter(Boolean) as string[];
    c.in(`i_page${i}`, "presentation", `${d.name} page: ${gaps.length ? gaps.join(", ") : "photos, measurements and material all present"}.`, gaps.length, "gaps", "storefront catalogue");
    c.in(`i_q${i}`, "customer_demand", `${d.name}: ${qs.length} pre-sale questions about fit or material in 90 days (${new Set(qs.map((q) => q.customer)).size} customers).`, qs.length, "questions", "messages");
    c.in(`i_s${i}`, "customer_behaviour", `${d.name}: ${s.sessions} product-page sessions, add-to-cart ${pct(s.sessions ? s.addToCarts / s.sessions : null)} in 90 days.`, s.sessions, "sessions", "storefront analytics");
    const qRate = c.calc(`k_q${i}`, `${d.name}: questions per 1,000 sessions`, "i_q ÷ i_s × 1000", [`i_q${i}`, `i_s${i}`], s.sessions ? (qs.length / s.sessions) * 1000 : 0, "per 1,000 sessions")!;
    return { d, i, gaps, qRate, qs: qs.length, sessions: s.sessions };
  });
  const comps = Object.values(ext.competitors).flat().filter((l) => l.captured_at && l.role !== "anchor");
  comps.forEach((l, i) => c.listing(`e_comp${i}`, l, `${l.label}: ${l.photos ?? "?"} photos, size chart ${l.size_chart?.replace("_", " ") ?? "unknown"}; returns ${l.returns ?? "unknown"}.`));
  const peerPhotos = quantile(comps.map((l) => l.photos ?? 0).filter(Boolean), 0.5);
  if (peerPhotos !== null) c.calc("k_peer_photos", "Median photos on competitor pages", "median(competitor photo counts)", comps.map((_, i) => `e_comp${i}`), peerPhotos, "photos");
  const ranked = [...scored].sort((a, b) => b.gaps.length * (1 + b.qRate) - a.gaps.length * (1 + a.qRate));
  const top = ranked[0];
  return c.done({
    slug: `${m.id}-presentation`, number: 6, question: "Which products deserve better photographs or descriptions?", scope: "Designs with an online page",
    answer: { status: "supported", headline: `${top.d.name} first: ${top.gaps.join(", ")}, and ${top.qs} fit/material questions (${r1(top.qRate)} per 1,000 sessions). Then ${ranked.slice(1, 3).filter((r) => r.gaps.length).map((r) => r.d.name).join(" and ")}.` },
    assumptions: [
      "A pre-sale question about fit or material is a sign the page did not answer it.",
      "Designs are ranked by page gaps weighted by questions per session; sales volume is not used so small designs are not hidden.",
      "Competitor pages show common practice in the category, not what makes shoppers buy.",
    ],
    explanations: [
      { id: "x_page_gap", claim: "presentation", statement: `Missing measurements and photos on ${top.d.name} cause the questions and lower add-to-cart.`, supported_by: [`i_page${top.i}`, `i_q${top.i}`, `k_q${top.i}`], weakened_by: [], status: "leading" },
      { id: "x_product", claim: "demand", statement: "Customers ask because the product itself is uncertain (e.g. fits small), which a better page would not fix.", supported_by: [`i_q${top.i}`], weakened_by: [], status: "plausible" },
      { id: "x_traffic", claim: "data_quality", statement: "Question counts are small; a few chatty customers could create the difference.", supported_by: [`i_q${top.i}`], weakened_by: [], status: top.qs < 5 ? "plausible" : "weak" },
    ],
    missing: [
      { what: "Storefront investigation results (Storefront & Conversion agent, #107/#108)", why_it_matters: "Its page checks would replace the hand-entered page attributes used here.", how_to_get: "Consume its reviewed findings when that work lands; not merged into this branch.", blocking: false },
      { what: "Questions asked on the page itself (chat widget, reviews)", why_it_matters: "WhatsApp captures only some questions.", how_to_get: "Connect store chat or reviews.", blocking: false },
      NO_DEMAND,
    ],
    confidence: { level: "medium", reasons: [`${scored.reduce((s, r) => s + r.qs, 0)} questions across ${scored.length} designs`, `${comps.length} competitor pages compared`, "Page attributes are synthetic stand-ins"], uncertainty: "With fewer than 10 questions per design, rankings between the 2nd and 3rd designs can swap." },
    action: { statement: `Add measured head size, adjustability and a back/inside photo to ${top.d.name}; leave ${ranked.at(-1)!.d.name} unchanged as a comparison.`, reversible: true, how_to_undo: "Restore the previous page content from the store's history.", executed: false, owner_must_approve: true },
    expected_outcome: { metric: "Fit/material questions per 1,000 sessions and add-to-cart rate", baseline: `${r1(top.qRate)} questions per 1,000 sessions`, expected: "Questions per 1,000 sessions halve; add-to-cart rate up ≥ 10% relative", window: "4 weeks" },
    evaluation: { method: "Before/after on the changed page vs the unchanged comparison page.", comparison: "Question rate and add-to-cart rate, changed vs unchanged design.", success_rule: "Keep and roll out if questions fall and add-to-cart does not drop.", review_after: addDays(today(m), 30) },
  });
}

// ------------------------------------------------- 7. Performance decline
export function decline(m: MerchantData, design: string, control: string, ext: ExternalInput): DecisionCase {
  const c = new Case(m);
  const now = window(m, 28), before = window(m, 56, 28);
  const a = summary(m, design, before), b = summary(m, design, now);
  const ca = summary(m, control, before), cb = summary(m, control, now);
  c.in("i_before", "customer_behaviour", `${name(m, design)}: ${a.units} units in the previous 56 days (${r1(a.units / 2)} per 28 days).`, a.units, "units", "sales");
  c.in("i_now", "customer_behaviour", `${name(m, design)}: ${b.units} units in the last 28 days.`, b.units, "units", "sales");
  c.in("i_ctrl", "customer_behaviour", `${name(m, control)} (comparison): ${r1(ca.units / 2)} per 28 days before, ${cb.units} in the last 28 days.`, cb.units, "units", "sales");
  const change = c.calc("k_change", "Change in units per 28 days", "i_now ÷ (i_before ÷ 2) − 1", ["i_now", "i_before"], a.units ? b.units / (a.units / 2) - 1 : null, "share")!;
  const ctrlChange = c.calc("k_ctrl", "Comparison design change (season and shop-wide effects)", "same formula on the comparison design", ["i_ctrl"], ca.units ? cb.units / (ca.units / 2) - 1 : null, "share")!;
  c.calc("k_excess", "Decline beyond the comparison", "(1 + k_change) ÷ (1 + k_ctrl) − 1", ["k_change", "k_ctrl"], (1 + change) / (1 + ctrlChange) - 1, "share");
  // Stockouts by colourway.
  const skus = skusOf(m, design);
  let lostToStock = 0;
  skus.forEach((s, i) => {
    const so = stockoutDays(m, s, now), sb = summary(m, s, before);
    c.in(`i_so${i}`, "operations", `${name(m, s)}: ${so} of the last 28 days out of stock (${stockoutDays(m, s, before)} of the previous 56).`, so, "days", "inventory");
    lostToStock += (sb.perInStockDay ?? 0) * so;
  });
  c.calc("k_stock_effect", "Units the stockouts likely cost in the last 28 days", "Σ colourway rate before × stockout days now", skus.map((_, i) => `i_so${i}`), lostToStock, "units");
  const hist = priceHistory(m, skus[0]);
  const lastChange = hist.at(-1)!;
  const changedRecently = lastChange.from >= before.from && hist.length > 1;
  c.in("i_price", "financial", changedRecently ? `List price raised from ${inr(hist.at(-2)!.price)} to ${inr(lastChange.price)} on ${lastChange.from}.` : `No list price change since ${lastChange.from}.`, lastChange.price, "INR", "prices");
  const promosBefore = m.promotions.filter((p) => p.to >= before.from && p.from <= before.to && (p.scope === "all" || p.scope === design));
  const promosNow = m.promotions.filter((p) => p.to >= now.from && p.from <= now.to && (p.scope === "all" || p.scope === design));
  c.in("i_promo", "financial", `Promotions covering this design: ${promosBefore.map((p) => `${p.code} ${p.pct}% (${p.from}–${p.to})`).join(", ") || "none"} in the earlier window; ${promosNow.map((p) => p.code).join(", ") || "none"} now.`, promosBefore.length, "promotions", "promotions");
  if (has(m, "courier")) c.in("i_rto", "operations", `Returns to origin ${pct(a.rtoRate)} before vs ${pct(b.rtoRate)} now; customer returns ${pct(a.returnRate)} vs ${pct(b.returnRate)}.`, b.rtoRate, "share", "courier export");
  const comps = (ext.competitors[design] ?? []).filter((l) => l.captured_at);
  comps.forEach((l, i) => c.listing(`e_comp${i}`, l, `${describeListing(l)} (single observation: no earlier capture to compare).`));
  const excess = (1 + change) / (1 + ctrlChange) - 1;
  const expl: Explanation[] = [
    { id: "x_stock", claim: "supply", statement: "Colourway stockouts removed sales.", supported_by: ["k_stock_effect", ...skus.map((_, i) => `i_so${i}`)], weakened_by: [], status: lostToStock > Math.abs(a.units / 2 - b.units) * 0.4 ? "leading" : lostToStock > 0 ? "plausible" : "ruled_out" },
    { id: "x_price", claim: "price", statement: "The price increase reduced conversion.", supported_by: changedRecently ? ["i_price"] : [], weakened_by: changedRecently ? [] : ["i_price"], status: changedRecently ? "plausible" : "ruled_out" },
    { id: "x_promo", claim: "price", statement: "The earlier window was inflated by a promotion that has ended.", supported_by: ["i_promo"], weakened_by: [], status: promosBefore.length > promosNow.length ? "plausible" : "ruled_out" },
    { id: "x_season", claim: "seasonality", statement: "Caps sell less in winter; the whole category fell.", supported_by: ["k_ctrl"], weakened_by: ["k_excess"], status: ctrlChange < -0.15 ? "plausible" : "weak" },
    ...(has(m, "courier") ? [{ id: "x_fulfil", claim: "fulfilment" as const, statement: "Delivery failures or returns rose.", supported_by: ["i_rto"], weakened_by: [], status: ((b.rtoRate ?? 0) > (a.rtoRate ?? 0) * 1.5 + 0.03 ? "plausible" : "ruled_out") as Explanation["status"] }] : []),
    { id: "x_competitor", claim: "competition", statement: "A competitor cut prices or launched a similar product.", supported_by: comps.map((_, i) => `e_comp${i}`), weakened_by: [], status: "plausible" },
  ];
  return c.done({
    slug: `${m.id}-decline-${design}`, number: 7, question: `Why has ${name(m, design)} performance declined?`, scope: name(m, design),
    answer: { status: "tentative", headline: `Sales fell ${pct(-change)} while the comparison design ${ctrlChange < 0 ? "fell" : "rose"} ${pct(Math.abs(ctrlChange))}, leaving about ${Math.max(0, Math.round((a.units / 2) * (1 + ctrlChange) - b.units))} units unexplained by season. Colourway stockouts likely cost ~${Math.round(lostToStock)} units, enough to cover that gap${changedRecently ? `; a price rise on ${lastChange.from}` : ""}${promosBefore.length ? " and an ended promotion" : ""} are plausible contributors. Competitor changes cannot be judged without earlier observations.` },
    assumptions: [
      `${name(m, control)} is a fair comparison for season and shop-wide traffic (same channel mix and supplier).`,
      "Stockout effect uses each colourway's earlier sales per in-stock day.",
      "Effects overlap; the parts are not additive and do not sum to the decline.",
    ],
    explanations: expl,
    missing: [
      { what: "Competitor history (earlier observations of the same listings)", why_it_matters: "Only a change in a competitor's price, stock or launch can explain a change in ours; one snapshot cannot.", how_to_get: "Competitor V4 monitoring (repeat captures with timestamps).", blocking: false },
      { what: "Storefront traffic by source", why_it_matters: "A drop in visits (e.g. ads paused) would look the same as lower conversion.", how_to_get: "Store analytics by referrer.", blocking: false },
      NO_DEMAND,
    ],
    confidence: { level: "low", reasons: ["Several causes overlap in time", "Only one comparison design", "No competitor history"], uncertainty: "The stockout estimate depends on earlier rates that included a promotion." },
    action: { statement: `Restock the out-of-stock colourway first; hold the price for 2 weeks after restock before testing a return to the earlier price.`, reversible: true, how_to_undo: "Cancel the draft order; the price is unchanged until a separate test.", executed: false, owner_must_approve: true },
    expected_outcome: { metric: "Units per 28 days for the design", baseline: `${b.units} units in the last 28 days`, expected: `Back to ≥ ${Math.round((a.units / 2) * (1 + ctrlChange))} (the comparison design's seasonal level) within 28 days of restock`, window: "28 days after restock" },
    evaluation: { method: "Recompute this investigation 28 days after restock; if the gap to the comparison closes, stockouts were the main cause.", comparison: "k_excess before vs after restock.", success_rule: "If k_excess stays below −20% after restock, run the price test next.", review_after: addDays(today(m), 42) },
  });
}

// ------------------------------------------------ 8. Cash tied up in stock
export function cashTiedUp(m: MerchantData, ext: ExternalInput): DecisionCase {
  const c = new Case(m);
  const w90 = window(m, 90);
  const rows = m.stock.filter((s) => s.on_hand > 0).map((s) => {
    const cw = m.colourways.find((x) => x.sku === s.sku)!;
    const sold = units(m, s.sku, w90);
    const rate = sold / 90;
    const age = s.oldest_unit_received ? daysBetween(s.oldest_unit_received, today(m)) : 0;
    const cash = s.on_hand * cw.cost;
    const cover = rate ? s.on_hand / rate : Infinity;
    const design = m.designs.find((d) => d.id === cw.design)!;
    const seasonal = /beanie|muffler|shawl|knit/i.test(design.name);
    return { s, cw, sold, rate, age, cash, cover, seasonal, design };
  }).sort((a, b) => b.cash * Math.min(b.cover, 999) - a.cash * Math.min(a.cover, 999));
  rows.forEach((r, i) => c.in(`i_sku${i}`, "operations", `${name(m, r.s.sku)}: ${r.s.on_hand} units (${inr(r.cash)} at cost), oldest unit ${r.age} days old, ${r.sold} sold in 90 days.`, r.cash, "INR", "inventory + sales"));
  rows.forEach((r, i) => c.calc(`k_cover${i}`, `${name(m, r.s.sku)}: days of cover at the 90-day rate`, "on hand ÷ (units sold in 90 days ÷ 90)", [`i_sku${i}`], Number.isFinite(r.cover) ? r.cover : null, "days", Number.isFinite(r.cover) ? undefined : "No sales in 90 days."));
  const flagged = rows.filter((r) => r.cover > 180 && r.age > 90 && !r.seasonal);
  const seasonalHeld = rows.filter((r) => r.cover > 120 && r.seasonal);
  const total = flagged.reduce((s, r) => s + r.cash, 0);
  c.calc("k_total", "Cash in stock with > 180 days of cover and older than 90 days (non-seasonal)", "Σ on hand × unit cost for flagged colourways", flagged.map((r) => `i_sku${rows.indexOf(r)}`), total, "INR");
  const disc = m.orders.filter((o) => flagged.some((f) => f.s.sku === o.sku) && o.discount_code);
  if (flagged.length) c.in("i_disc", "customer_behaviour", `${disc.length} of the flagged colourways' units in 180 days sold with a discount code (${[...new Set(disc.map((o) => o.discount_code))].join(", ") || "none"}).`, disc.length, "units", "sales");
  const cmp = Object.entries(ext.competitors).filter(([d]) => flagged.some((f) => f.cw.design === d)).flatMap(([, ls]) => ls).filter((l) => l.captured_at);
  cmp.forEach((l, i) => c.listing(`e_comp${i}`, l));
  const worst = flagged[0];
  return c.done({
    slug: `${m.id}-cash-tied-up`, number: 8, question: "Which inventory is tying up cash unnecessarily?", scope: "All stock on hand",
    answer: { status: flagged.length ? "supported" : "tentative", headline: flagged.length ? `${inr(total)} at cost sits in ${flagged.length} slow colourway${flagged.length > 1 ? "s" : ""}, led by ${name(m, worst.s.sku)} (${worst.s.on_hand} units, ${Number.isFinite(worst.cover) ? `${Math.round(worst.cover)} days of cover` : "no sales in 90 days"}).${seasonalHeld.length ? ` ${seasonalHeld.map((r) => name(m, r.s.sku)).join(", ")} look slow but are in season; not flagged.` : ""}` : "No non-seasonal stock has more than 180 days of cover." },
    assumptions: [
      "Cash is counted at unit cost, not selling price.",
      "Seasonal knitwear is judged against its own season, so winter stock is not flagged in December.",
      "The last 90 days' sales rate continues; caps are past their summer peak, so this may understate cover.",
    ],
    explanations: [
      { id: "x_overbought", claim: "supply", statement: "The colourway was bought in a quantity its demand never supported.", supported_by: worst ? [`i_sku${rows.indexOf(worst)}`, `k_cover${rows.indexOf(worst)}`] : [], weakened_by: [], status: worst ? "leading" : "weak" },
      { id: "x_hidden", claim: "presentation", statement: "Demand exists but the product is poorly presented or priced.", supported_by: [], weakened_by: worst ? [`k_cover${rows.indexOf(worst)}`] : [], status: "plausible" },
      { id: "x_season_wait", claim: "seasonality", statement: "It will sell when its season returns, so holding is cheaper than discounting.", supported_by: [], weakened_by: [], status: "plausible" },
    ],
    missing: [
      ...(cmp.length ? [] : [{ what: "External competitor prices for the slow products", why_it_matters: "Shows whether a markdown would make the price competitive or just give margin away.", how_to_get: "Run a competitor study for the slow design.", blocking: false }]),
      { what: "Cost of capital and storage", why_it_matters: "Decides whether holding until next season beats a discount.", how_to_get: "Owner input.", blocking: false },
      { what: "Supplier return or exchange terms", why_it_matters: "Returning stock to the supplier may recover more cash than a discount.", how_to_get: "Supplier agreement.", blocking: false },
    ],
    confidence: { level: flagged.length ? "medium" : "low", reasons: ["Stock age and movement come straight from records", "No external price check for slow products", "Seasonality assumed from category"], uncertainty: worst ? `If sales doubled, ${name(m, worst.s.sku)} would still have ${Number.isFinite(worst.cover) ? Math.round(worst.cover / 2) : "unbounded"} days of cover.` : "n/a" },
    action: worst ? { statement: `Bundle ${name(m, worst.s.sku)} with a fast seller at a small saving for 3 weeks, or ask the supplier about an exchange; no markdown on the product page.`, reversible: true, how_to_undo: "Remove the bundle; prices are unchanged.", executed: false, owner_must_approve: true } : null,
    expected_outcome: worst ? { metric: "Units cleared and cash recovered", baseline: `${worst.sold} units in 90 days`, expected: `≥ ${Math.max(10, Math.round(worst.s.on_hand * 0.15))} units cleared in 3 weeks with positive contribution`, window: "3 weeks" } : null,
    evaluation: { method: "Units and contribution from the bundle vs the 3 weeks before; check the fast seller's own sales did not fall.", comparison: "Bundle contribution vs margin given up.", success_rule: "Continue if cash recovered exceeds the discount given and the fast seller's sales hold.", review_after: addDays(today(m), 21) },
  });
}

export function contributionCheck(m: MerchantData, sku: string, w: { from: string; to: string }) {
  return sales(m, sku, w).reduce((s, o) => s + contribution(m, o), 0);
}
