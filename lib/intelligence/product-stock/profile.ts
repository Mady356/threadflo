import { evaluateDemandMethods } from "./methods";
import { overdueOutboundQuantity, overdueOutboundReason, projectAvailability, type Arrival, type Commitment } from "./projection";
import { demandForecast, type Day } from "./forecast";

export const PROFILE_VERSION = "product-stock-v1";
export type Ref = { system: "threadflo" | "shopify" | "reviewed"; kind: string; id: string; at?: string; href?: string };
export type Product = { id: string; title: string; category?: string | null; designId?: string | null; supplierId?: string | null; article?: string | null; href?: string };
export type Stock = { id: string; unit: string | null; sku?: string | null; status: string; quantity: number; reserved?: boolean; held?: boolean; receivedAt?: string; costMinor?: number | null };
export type Sale = { id: string; unit: string | null; quantity: number; returned: number | null; revenueMinor: number | null; currency: string | null; discountMinor?: number | null; returnedMinor?: number | null; at?: string; href?: string };
export type Supply = Arrival & { unit: string; href?: string };
export type Policy = { horizon: number; minSlowAge: number; maxSlowSold: number; minSlowAvailable: number; returnReviewRate?: number;
  leadDays?: number[]; safetyStock?: number; minimum?: number; multiple?: number; unitCostMinor?: number; currency?: string; maxSpendMinor?: number };
export const REVIEW_POLICY: Policy = { horizon: 14, minSlowAge: 45, maxSlowSold: 2, minSlowAvailable: 3 };
export type Input = {
  product: Product; location: string; subject?: string; variant: string | null; sku?: string | null; unit: string;
  from: string; to: string; asOf: string; stock: Stock[]; sales: Sale[];
  stockKnown: boolean; salesCoverage: "complete_recorded_window" | "partial" | "missing";
  incoming: Supply[] | null; history: Day[]; refs: Ref[];
  authority: { stock: "threadflo" | "shopify"; sales: "threadflo" | "shopify"; selection: string };
  forecastCoverage?: boolean;
  commitments?: { entries: Commitment[]; complete: boolean; unallocated: number };
  returnEvidence?: { id: string; return_id: string; quantity: number; at: string; reason: string | null; condition: string | null }[];
  variantPeers?: string[];
  historyVersions?: Day[];
  v2?: boolean;
  policySources?: Record<string, { id: string; revision: number; audience: string; effectiveAt: string }>;
  stockCurrency?: string;
  supplier?: { samples: number; medianDays: number | null; longestDays: number | null; observedLate: number; basis: string };
  physicalReceipts?: { id: string; purchase: string; at: string }[];
  outcomeHorizon?: number;
  storefront?: number | null; connectedConsent?: string | null;
  channelScope?: { account: string; variant: string; location: string; accountSales: boolean }; conflicts: string[]; gaps: string[];
  productEvidence?: unknown; demandEvidence?: Ref[]; supplierEvidence?: Ref[];
  /** Aged inventory evidence is aggregated only over units still available in this scope. */
  policy: Policy;
};
export type Metric = { value: number | null; unit: string; formula: string; source: string; period: { from: string; to: string }; limitation: string; kind: "observed" | "derived" | "estimate" };
const unique = <T extends { id: string }>(rows: T[]) => {
  const ids = new Map<string, T>();
  for (const row of rows) {
    const prior = ids.get(row.id);
    if (prior && JSON.stringify(prior) !== JSON.stringify(row)) throw new Error("Conflicting versions of the same source record");
    ids.set(row.id, row);
  }
  return [...ids.values()];
};
export const isAvailable = (row: { status: string; quantity: number; reserved?: boolean; held?: boolean }) =>
  row.status === "in_stock" && row.quantity > 0 && !row.reserved && !row.held;
const sum = <T>(rows: T[], get: (row: T) => number) => rows.reduce((total, row) => total + get(row), 0);
const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;
const physicalStatus = new Set(["in_stock", "reserved", "damaged"]);
const finite = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n);

export function productStockProfile(input: Input) {
  const stock = unique(input.stock).filter(row => row.unit === input.unit && finite(row.quantity) && row.quantity > 0);
  const sales = unique(input.sales).filter(row => row.unit === input.unit && finite(row.quantity) && row.quantity >= 0);
  const gaps = [...input.gaps];
  if (input.stock.some(row => row.unit !== input.unit) || input.sales.some(row => row.unit !== input.unit)) gaps.push("Other or missing units were excluded.");
  const stockLimitation = "Current snapshot for this location and unit. Production custody and incoming commitments are separate.";
  const salesLimitation = input.salesCoverage === "complete_recorded_window"
    ? "Recorded transactions in the chosen authority. Offline or unmet demand may be absent."
    : "Incomplete source coverage. Counts describe matched records only when present.";
  const metric = (value: number | null, unit: string, formula: string, source: string, limitation: string, kind: Metric["kind"], snapshot = false): Metric =>
    ({ value, unit, formula, source, limitation, kind, period: snapshot ? { from: input.asOf, to: input.asOf } : { from: input.from, to: input.to } });
  const availableRows = stock.filter(isAvailable);
  const available = input.authority.stock === "shopify" ? input.storefront ?? null : input.stockKnown ? sum(availableRows, row => row.quantity) : null;
  const physical = input.authority.stock === "threadflo" && input.stockKnown ? sum(stock.filter(row => physicalStatus.has(row.status)), row => row.quantity) : null;
  const gross = sales.length || input.salesCoverage === "complete_recorded_window" ? sum(sales, row => row.quantity) : null;
  const returned = gross !== null && sales.every(row => finite(row.returned) && row.returned >= 0 && row.returned <= row.quantity)
    ? sum(sales, row => row.returned!) : null;
  const ageDates = availableRows.map(row => row.receivedAt).filter((at): at is string => !!at && Number.isFinite(Date.parse(at)) && at <= input.asOf).sort();
  const age = ageDates.length ? Math.max(0, Math.floor(daysBetween(ageDates[0], input.asOf))) : null;
  const stockOwned = input.authority.stock === "threadflo" && input.stockKnown;
  const periodDays = daysBetween(input.from, input.to);
  const currencies = new Set(sales.map(row => row.currency));
  const currency = currencies.size === 1 ? [...currencies][0] : null;
  const money = (field: "revenueMinor" | "discountMinor" | "returnedMinor") => currency && sales.every(row => finite(row[field])) ? sum(sales, row => row[field]!) : null;
  const revenue = money("revenueMinor"), refunded = money("returnedMinor");
  const netRevenue = revenue !== null && refunded !== null ? revenue - refunded : null;
  const valuationCurrency = input.stockCurrency ?? input.policy.currency;
  const stockInvestment = stockOwned && physical !== null && valuationCurrency && /^[A-Z]{3}$/.test(valuationCurrency) &&
    stock.filter(row => physicalStatus.has(row.status)).every(row => finite(row.costMinor))
    ? sum(stock.filter(row => physicalStatus.has(row.status)), row => row.quantity * row.costMinor!) : null;
  if (!currency && sales.length) gaps.push("Mixed or missing currencies prevented monetary totals.");
  if (input.incoming === null) gaps.push("Complete outstanding purchases and promised arrivals have not been verified.");
  if (!input.policy.leadDays?.length) gaps.push("Supplier lead times, reliability and delivery promises are unverified.");
  if (!input.history.length) gaps.push("Historical availability is unavailable. Current stock was not carried backwards.");
  if (returned === null) gaps.push("Matched returns are unavailable or incomplete.");
  const velocity = gross !== null && periodDays > 0 && input.salesCoverage === "complete_recorded_window" ? gross / periodDays : null;
  const forecast = demandForecast(input.conflicts.length || !(input.forecastCoverage ?? input.salesCoverage === "complete_recorded_window") ? [] : input.history, input.asOf,
    input.policy.horizon, available ?? undefined);
  const evaluation = input.v2 && !input.conflicts.length && (input.forecastCoverage ?? input.salesCoverage === "complete_recorded_window")
    ? evaluateDemandMethods(input.historyVersions ?? input.history, input.asOf, input.policy.horizon) : null;
  const origin = input.asOf.slice(0, 10);
  const projection = input.v2 ? projectAvailability({ origin, opening: available, horizon: input.policy.horizon,
    demand: evaluation?.expected ?? forecast.expected, range: evaluation ? evaluation.interval : forecast.interval,
    incoming: input.incoming?.filter(lot => lot.unit === input.unit) ?? null,
    commitments: input.commitments?.entries, commitmentsComplete: input.commitments?.complete, deliveryDays: input.policy.leadDays }) : null;
  const overdueUnreserved = projection?.overdueUnreserved ?? overdueOutboundQuantity({ origin, commitments: input.commitments?.entries });
  if (!projection && overdueUnreserved > 0) gaps.push(overdueOutboundReason);
  const metrics = {
    physical: metric(physical, input.unit, "Sum in_stock, reserved, damaged", "threadflo.inventory_units", stockLimitation, "observed", true),
    available: metric(available, input.unit, "Positive in_stock excluding allocations and condition holds, or selected channel available quantity",
      input.authority.stock === "threadflo" ? "threadflo.inventory_units" : "shopify.inventory_health", stockLimitation, "observed", true),
    storefront: metric(input.storefront ?? null, input.unit, "Selected channel availability observation", "shopify.inventory_health", "Channel availability only.", "observed", true),
    reserved: metric(stockOwned ? sum(stock.filter(row => row.status === "reserved" || (row.status === "in_stock" && row.reserved)), row => row.quantity) : null,
      input.unit, "Reserved rows and in-stock allocations", "threadflo.inventory_units", stockLimitation, "observed", true),
    held: metric(stockOwned ? sum(stock.filter(row => row.status === "damaged" || (row.status === "in_stock" && row.held)), row => row.quantity) : null,
      input.unit, "Damaged and condition-held rows", "threadflo.inventory_units", "May overlap reservations when a row has both flags.", "observed", true),
    production: metric(stockOwned ? sum(stock.filter(row => row.status === "in_production"), row => row.quantity) : null,
      input.unit, "Rows in production custody", "threadflo.inventory_units", "Only custody explicitly assigned to this scope.", "observed", true),
    oldestAvailable: metric(age, "days", "Days since earliest receipt of an available row", "threadflo.inventory_units", "A receipt date alone does not prove uninterrupted availability.", "derived", true),
    gross: metric(gross, input.unit, "Sum distinct exact sale line quantities", input.authority.sales, salesLimitation, "observed"),
    returned: metric(returned, input.unit, "Sum matched returned quantities for this sales cohort", input.authority.sales, salesLimitation, "observed"),
    net: metric(gross !== null && returned !== null ? gross - returned : null, input.unit, "Gross units minus matched returned units", input.authority.sales, salesLimitation, "derived"),
    revenue: metric(revenue, currency ? `${currency} minor` : "currency unavailable", "Sum source line amounts before refund adjustments", input.authority.sales, `Source lines differ in tax/discount basis across systems. ${salesLimitation}`, "observed"),
    netRevenue: metric(netRevenue, currency ? `${currency} minor` : "currency unavailable", "Source revenue minus verified returned amounts", input.authority.sales, "Refund coverage and currency must match.", "derived"),
    discount: metric(money("discountMinor"), currency ? `${currency} minor` : "currency unavailable", "Sum explicit recorded line discounts", input.authority.sales, "Requires consistent explicit line amounts.", "observed"),
    stockInvestment: metric(stockInvestment, valuationCurrency ? `${valuationCurrency} minor` : "currency unavailable", "On-hand quantity multiplied by each row's verified receipt cost", "threadflo.inventory_units", "Requires a reviewed valuation currency and cost coverage.", "derived", true),
    margin: metric(null, "currency unavailable", "Net line revenue minus matched cost of units sold", "verified matched cost ledger", "Per-sale reconciled cost coverage is unavailable.", "derived"),
    velocity: metric(velocity, `${input.unit}/day`, "Gross recorded units divided by observed window days", input.authority.sales, salesLimitation, "derived"),
    sellThrough: metric(null, "%", "Net units sold divided by beginning stock plus receipts", "inventory history", "Opening stock and receipts lack verified continuous coverage.", "derived"),
    turnover: metric(null, "turns", "Cost of goods sold divided by average stock investment", "inventory and cost history", "Average stock and reconciled costs unavailable.", "derived"),
    coverageDays: metric(forecast.daysOfAvailableStock, "days", "Available units divided by availability-adjusted daily forecast rate", forecast.method, "Assumes the current available balance and forecast rate.", "estimate", true),
  };
  const observedWindow = input.history.filter(day => day.date >= input.from && day.date < input.to &&
    Date.parse(day.knownAt) <= Date.parse(input.asOf));
  const observationCounts = new Map<string, number>();
  for (const day of observedWindow) observationCounts.set(day.date, (observationCounts.get(day.date) ?? 0) + 1);
  const exactWindow = observedWindow.filter(day => observationCounts.get(day.date) === 1 && day.availability !== "unknown");
  const outcomeHorizon = input.outcomeHorizon ?? input.policy.horizon;
  const horizonEnd = new Date(Date.parse(input.from) + outcomeHorizon * 86_400_000).toISOString().slice(0, 10);
  const horizonDays = exactWindow.filter(day => day.date < horizonEnd);
  return { version: PROFILE_VERSION, product: input.product, location: input.location, variant: input.variant, sku: input.sku ?? null,
    unit: input.unit, subject: input.subject ?? input.product.id, asOf: input.asOf, from: input.from, to: input.to, metrics, authority: input.authority, salesCoverage: input.salesCoverage,
    sourceRecords: input.refs, connectedConsent: input.connectedConsent ?? null, channelScope: input.channelScope ?? null, forecast, forecastOrigin: origin, evaluation, projection, policySources: input.policySources ?? {},
    commitmentCoverage: input.commitments ? { complete: input.commitments.complete, unallocated: input.commitments.unallocated, overdueUnreserved } : null,
    returnEvidence: input.returnEvidence ?? [], variantPeers: input.variantPeers ?? [],
    physicalReceipts: input.physicalReceipts ?? [], supplier: input.supplier ?? null, conflicts: input.conflicts,
    gaps: [...new Set([...gaps, ...forecast.missing, ...(projection?.missing ?? [])])], incoming: input.incoming, policy: input.policy,
    productEvidence: input.productEvidence ?? null, demandEvidence: input.demandEvidence ?? [],
    supplierEvidence: input.supplierEvidence ?? [], age,
    stockoutDays: exactWindow.filter(day => day.availability === "unavailable").length,
    horizonObservation: {
      stockout: horizonDays.some(day => day.availability === "unavailable") ? true : horizonDays.length === outcomeHorizon && horizonDays.every(day => day.availability === "available") ? false : null,
      demand: horizonDays.length === outcomeHorizon && horizonDays.every(day => day.availability === "available" && finite(day.sold))
        ? sum(horizonDays, day => day.sold!) : null,
    } };
}
export type Profile = ReturnType<typeof productStockProfile>;
