import { Pool } from "pg";
import { AuthError } from "./auth";
import { adminRole, UUID } from "./sales-workspace";
import { db, checked, scope, uuid } from "./intelligence-workspace";
import { readProductEvidence, assertProductContext } from "./intelligence-product";
import { hashPayload, type OperationalActor } from "./operational/authz";
import { readRelationalState } from "@/lib/provider-normalizers/postgres-destination";
import { connectedProduct, type Mapping } from "@/lib/intelligence/product-stock/connected";
import { productStockProfile, isAvailable, REVIEW_POLICY, type Policy, type Profile, type Ref } from "@/lib/intelligence/product-stock/profile";
import { assessProduct, comparableVariant, compareOutcome, reviewedPlan, type Decision } from "@/lib/intelligence/product-stock/cases";
import { reviewedInputs } from "@/lib/intelligence/product-stock/reviewed-inputs";
import { effectiveReviews } from "./product-stock-context";
import { summarizeCommittedPoints, type DayEvidence, type RecordedDay, type StockSample } from "@/lib/intelligence/product-stock/history";
import { investigateCommercial } from "@/lib/intelligence/product-stock/investigation";
import type { Day } from "@/lib/intelligence/product-stock/forecast";
import { dateAdd } from "@/lib/intelligence/reports";

export type Selection = { entity: string; location: string; subject: string; unit: string };
type Authority = { stock: "threadflo" | "shopify"; sales: "threadflo" | "shopify"; onlineSalesScope?: "account" };
type PolicyRecord = { id: string; subject: string; product_id: string | null; provider_account: string | null; provider_variant: string | null;
  provider_location: string | null; authority: Authority; policy: Partial<Policy>; reviewed_inputs: unknown; reviewed_at: string; revoked_at: string | null };
type Case = { condition_state: "present" | "clear" | "unavailable"; id: string; subject: string; unit: string; kind: Decision["kind"]; status: string; revision: number;
  fingerprint: string; recommendation: Decision; evidence: Profile; owner_id: string; last_observed_at: string; snoozed_until: string | null };
type Snapshot = { product: null | { id: string; title: string; category: string | null; design_id: string | null; supplier_id: string | null; internal_code: string | null; created_at: string };
  stock: { id: string; sku: string | null; status: string; unit: string | null; quantity: number; reserved: boolean; held: boolean; received_date: string | null; cost_price: number | null; updated_at: string }[];
  lines: { id: string; visit_id: string; sku: string | null; sale_date: string; unit: string | null; quantity: number; returned: number; total: number | null; product_id: string | null }[];
  receipts: { id: string; invoice_date: string | null; supplier_id: string | null }[];
  movements: { id: string; movement_type: string; created_at: string }[];
  billCount: number; incomplete: boolean; truncated: boolean };
let canonicalPool: Pool | undefined;

export async function closeProductStockCanonicalDB() {
  const pool = canonicalPool;
  canonicalPool = undefined;
  await pool?.end();
}

const stockLimit = 12;
const exact = /^(?:[a-f0-9-]{36}|online:[a-zA-Z0-9_-]{1,100})(?:\|[a-zA-Z0-9_. -]{1,100})?$/;
const unitPattern = /^[\p{L}\p{N} ._/-]{1,40}$/u;

export function stockSelection(value: { entity?: unknown; location?: unknown; subject?: unknown; unit?: unknown }): Selection {
  if (typeof value.subject !== "string" || !exact.test(value.subject) || typeof value.unit !== "string" || !unitPattern.test(value.unit))
    throw new AuthError("Choose an exact product and recorded unit.", 400);
  return { entity: uuid(value.entity), location: uuid(value.location), subject: value.subject, unit: value.unit };
}

export async function assertLocation(actor: OperationalActor, entity: string, location: string) {
  await Promise.all([scope(actor, entity, "inventory"), scope(actor, entity, "sales")]);
  const locationRow = checked(await db().from("inventory_locations").select("id,name")
    .eq("id", uuid(location)).eq("company_entity_id", entity).eq("business_group_id", actor.businessGroupId).maybeSingle());
  if (!locationRow) throw new AuthError("This inventory location is not available.", 403);
  return locationRow as { id: string; name: string };
}

async function policyFor(actor: OperationalActor, entity: string, location: string, subject: string) {
  return checked(await db().from("product_stock_policies").select("*").eq("business_id", actor.businessId)
    .eq("entity_id", entity).eq("location_id", location).eq("subject", subject).is("revoked_at", null).maybeSingle()) as PolicyRecord | null;
}

type Choice = { subject: string; title: string; unit: string };
export async function stockCatalogue(actor: OperationalActor, entity: string, location: string, after: [string, string], limit: number, leaf = false, dirty?: { after: string; through: string }) {
  await assertLocation(actor, entity, location);
  return checked(await db().rpc("product_stock_catalogue", {
    p_business: actor.businessId, p_group: actor.businessGroupId, p_entity: entity, p_location: location,
    p_after_subject: after[0], p_after_unit: after[1], p_limit: limit, p_leaf: leaf, p_dirty_after: dirty?.after ?? null, p_dirty_through: dirty?.through ?? null,
  })) as unknown as Choice[];
}

export async function stockChoices(actor: OperationalActor, entity: string, location?: string, after: [string, string] = ["", ""]) {
  await Promise.all([scope(actor, entity, "inventory"), scope(actor, entity, "sales")]);
  const locations = [];
  for (let offset = 0; ; offset += 100) {
    const part = checked(await db().from("inventory_locations").select("id,name").eq("company_entity_id", entity)
      .eq("business_group_id", actor.businessGroupId).order("name").order("id").range(offset, offset + 99)) as { id: string; name: string }[];
    locations.push(...part);
    if (part.length < 100) break;
  }
  if (!location) return { locations, products: [], next: null };
  const rows = await stockCatalogue(actor, entity, location, after, 51);
  const products = rows.slice(0, 50);
  const last = products.at(-1);
  return { locations, products, next: rows.length > 50 && last ? [last.subject, last.unit] : null };
}

function approvedPolicy(config?: PolicyRecord): Policy {
  const values = config?.policy ?? {};
  const number = (key: keyof Policy, min: number, max: number) => {
    const value = values[key];
    return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : undefined;
  };
  const currency = typeof values.currency === "string" && /^[A-Z]{3}$/.test(values.currency) ? values.currency : undefined;
  return {
    horizon: Math.floor(number("horizon", 1, 30) ?? REVIEW_POLICY.horizon),
    minSlowAge: number("minSlowAge", 1, 3650) ?? REVIEW_POLICY.minSlowAge,
    minSlowAvailable: number("minSlowAvailable", 1, 1000000) ?? REVIEW_POLICY.minSlowAvailable,
    maxSlowSold: number("maxSlowSold", 0, 10000) ?? REVIEW_POLICY.maxSlowSold,
    returnReviewRate: number("returnReviewRate", 0.01, 1),
    leadDays: Array.isArray(values.leadDays) ? values.leadDays.slice(0, 100).filter(n => Number.isInteger(n) && n > 0 && n <= 365) : undefined,
    safetyStock: number("safetyStock", 0, 1000000), minimum: number("minimum", 0, 1000000), multiple: number("multiple", 1, 1000000),
    unitCostMinor: number("unitCostMinor", 1, 1000000000), maxSpendMinor: number("maxSpendMinor", 1, 100000000000), currency,
  };
}

async function mayReadPurchase(actor: OperationalActor, entity: string) {
  try { await scope(actor, entity, "purchase"); return true; } catch (error) { if (!(error instanceof AuthError) || error.status !== 403) throw error; return false; }
}

async function readConnected(actor: OperationalActor, config: PolicyRecord, from: string, to: string, asOf: string) {
  const url = process.env.PRODUCT_STOCK_CANONICAL_DATABASE_URL;
  if (!url || !config.provider_account || !config.provider_variant || !config.provider_location) return null;
  const mapping: Mapping = { account: config.provider_account, variant: config.provider_variant,
    location: config.provider_location, accountSales: config.authority.onlineSalesScope === "account" };
  try {
    if (!canonicalPool) {
      canonicalPool = new Pool({ connectionString: url, max: 3, connectionTimeoutMillis: 4000, statement_timeout: 10000 });
      // An idle disconnected client is discarded by pg. The next scoped read rechecks authority.
      canonicalPool.on("error", () => undefined);
    }
    const state = await readRelationalState(canonicalPool, actor.businessId, "merchant");
    return connectedProduct(state, mapping, from, to, asOf);
  } catch {
    // A revoked reader or unavailable projection never falls back to remembered channel evidence.
    return null;
  }
}

type EvidenceWrite = { authority: string; sample: { available: number | null; coverage: StockSample["coverage"]; source_ids: string[];
  observed_at: string; snapshot: string | null }; days: DayEvidence[] };
type NativeRead = { observed_at: string; snapshot: string; operational: Snapshot; audit: SalesAudit;
  commitments: NonNullable<Parameters<typeof productStockProfile>[0]["commitments"]>;
  returns: NonNullable<Parameters<typeof productStockProfile>[0]["returnEvidence"]>;
  receipts: { receipts: { id: string; purchase: string; at: string }[]; cost_ids: string[] } | null; stock_purchase_ids: string[] };
type SalesAudit = { bills: number; truncated: boolean; problems: { id: string; day: string; reason: string }[] };
export async function readStockProfile(actor: OperationalActor, selection: Selection, now = new Date(), outcomeStart?: string,
  options?: { outcomeHorizon?: number; capture?: (evidence: EvidenceWrite) => void }): Promise<Profile> {
  const { entity, location, subject, unit } = selection;
  await assertLocation(actor, entity, location);
  let config = await policyFor(actor, entity, location, subject);
  const prefix = subject.split("|")[0];
  const productId = config?.product_id ?? (prefix.startsWith("online:") ? null : uuid(prefix));
  const sku = subject.includes("|") ? subject.slice(subject.indexOf("|") + 1) : null;
  const asOf = now.toISOString();
  const currentDay = asOf.slice(0, 10);
  const to = outcomeStart && options?.outcomeHorizon ? dateAdd(outcomeStart, options.outcomeHorizon) : currentDay;
  const from = outcomeStart ?? dateAdd(to, -56);
  if (from >= to || to > currentDay) throw new AuthError("The outcome window has not started.", 422);
  const readPurchase = await mayReadPurchase(actor, entity);
  const [native, customer] = await Promise.all([
    productId ? db().rpc("product_stock_native_read", {
      p_business: actor.businessId, p_group: actor.businessGroupId, p_entity: entity, p_location: location,
      p_product: productId, p_sku: sku, p_unit: unit, p_from: from, p_to: to, p_purchase: readPurchase,
    }).then(result => checked(result) as unknown as NativeRead) : null,
    db().from("product_customer_observations").select("id,kind,observed_at").eq("business_id", actor.businessId)
      .eq("entity_id", entity).eq("location_id", location).eq("subject", subject).eq("unit", unit)
      .gte("observed_at", from).lt("observed_at", to).order("observed_at", { ascending: false }).limit(30),
  ]);
  const operational = native?.operational;
  const audit = native?.audit;
  const effective = await effectiveReviews(actor, entity, { subject, unit, category: operational?.product?.category, supplier: operational?.product?.supplier_id }, readPurchase);
  if (config && effective.settings.authority) config = { ...config, authority: effective.settings.authority };
  const policy = approvedPolicy(config ?? undefined);
  const physicalReceipts = native?.receipts?.receipts ?? [];
  const verifiedCost = new Set(native?.receipts?.cost_ids ?? []);
  const { authority: _chosen, monitoring: _monitoring, unit: _unit, commitments, ...reviewedTerms } = effective.settings;
  Object.assign(policy, reviewedTerms);
  if (!readPurchase) {
    delete policy.unitCostMinor; delete policy.maxSpendMinor; delete policy.currency;
    delete policy.leadDays; delete policy.safetyStock; delete policy.minimum; delete policy.multiple;
  }
  const connected = config ? await readConnected(actor, config, from, to, asOf) : null;
  const truncated = Boolean(operational?.truncated || audit?.truncated);
  if (productId && !operational?.product) throw new AuthError("This product is outside the selected branch.", 403);
  if (!productId && !config) throw new AuthError("This external product is outside the selected scope.", 403);
  const gaps: string[] = [];
  if (truncated) gaps.push("The native source window exceeded its bound. Stock coverage and any incomplete commercial totals require a narrower verified query.");
  const refs: Ref[] = [];
  const conflicts: string[] = [];
  if (config?.provider_account && connected === null) gaps.push("The reviewed connected source is unavailable. No historical channel data was reused.");
  if (connected) { refs.push(...connected.refs); gaps.push(...connected.gaps); }
  const usesChannel = config?.authority.sales === "shopify" || config?.authority.stock === "shopify";
  const reviewed = config && (!usesChannel || connected)
    ? reviewedInputs(config.reviewed_inputs, unit, asOf, readPurchase) : reviewedInputs(null, unit, asOf, false);
  if (commitments) {
    const supply = reviewedInputs({ unit, incomingComplete: true, incoming: commitments }, unit, asOf, readPurchase);
    reviewed.incoming = supply.incoming;
    reviewed.supplierEvidence.push(...supply.supplierEvidence);
    reviewed.refs.push(...supply.refs);
  }
  const nativePurchases = (reviewed.incoming ?? []).map(lot => lot.id).filter(id => UUID.test(id));
  if (nativePurchases.length && readPurchase) {
    const states = checked(await db().from("purchase_entries").select("id,status")
      .eq("business_group_id", actor.businessGroupId).eq("company_entity_id", entity).in("id", nativePurchases)) as { id: string; status: string }[];
    const closed = new Set(states.filter(purchase => ["cancelled", "canceled", "voided", "rejected"].includes(purchase.status)).map(purchase => purchase.id));
    if (closed.size) reviewed.incoming = reviewed.incoming?.map(lot => closed.has(lot.id) ? { ...lot, certainty: "cancelled" } : lot) ?? null;
  }
  const matchedArrivals = reviewed.incoming?.flatMap(lot => {
    const receipt = physicalReceipts.find(row => row.purchase === lot.id);
    return lot.committedOn && receipt ? [{ days: (Date.parse(receipt.at.slice(0, 10)) - Date.parse(lot.committedOn)) / 86400000,
      late: !!lot.originalPromiseOn && receipt.at.slice(0, 10) > lot.originalPromiseOn }] : [];
  }).filter(row => row.days >= 0 && row.days <= 365) ?? [];
  const leadTimes = matchedArrivals.map(row => row.days).sort((a, b) => a - b);
  if (leadTimes.length >= 3) policy.leadDays = leadTimes;
  const supplier = readPurchase && (physicalReceipts.length || leadTimes.length) ? {
    samples: leadTimes.length,
    medianDays: leadTimes[Math.ceil(leadTimes.length / 2) - 1] ?? null,
    longestDays: leadTimes.at(-1) ?? null,
    observedLate: matchedArrivals.filter(row => row.late).length,
    basis: "Exact product and location, reviewed commitment dates matched to physical receipt records. Unmatched deliveries remain unknown.",
  } : undefined;
  refs.push(...reviewed.refs);
  const authority = { stock: config?.authority.stock === "shopify" ? "shopify" as const : "threadflo" as const,
    sales: config?.authority.sales === "shopify" ? "shopify" as const : "threadflo" as const,
    selection: config ? `Approved source policy ${config.id}, reviewed ${config.reviewed_at}` : "Threadflo operations for this exact location" };
  const physicalStock = (operational?.stock ?? []).filter(row => !sku || row.sku === sku);
  const salesLines = (operational?.lines ?? []).filter(row => row.product_id && (!sku || row.sku === sku));
  for (const row of physicalStock) refs.push({ system: "threadflo", kind: "inventory_unit", id: row.id, at: row.updated_at });
  for (const row of salesLines.filter(line => line.unit === unit)) refs.push({ system: "threadflo", kind: "sale_line", id: row.id, at: row.sale_date, href: `/sales/record-sale?visit=${row.visit_id}` });
  for (const row of operational?.movements ?? []) refs.push({ system: "threadflo", kind: row.movement_type, id: row.id, at: row.created_at });
  const supplierEvidence: Ref[] = (operational?.receipts ?? []).map(row =>
    ({ system: "threadflo", kind: "purchase_entry", id: row.id, at: row.invoice_date ?? undefined, href: `/r/${row.id}` }));
  refs.push(...supplierEvidence);
  supplierEvidence.push(...reviewed.supplierEvidence, ...physicalReceipts.map(receipt => ({
    system: "threadflo" as const, kind: "physical_receipt", id: receipt.id, at: receipt.at, href: `/r/${receipt.purchase}`,
  })));
  // Any known physical receipt against a reviewed commitment needs a reconciled remaining quantity.
  const receivedPurchases = new Set([...(native?.stock_purchase_ids ?? []), ...physicalReceipts.map(receipt => receipt.purchase)]);
  if (reviewed.incoming?.some(lot => (receivedPurchases.has(lot.id) || receivedPurchases.size > 2000) &&
    lot.certainty !== "planned" && lot.certainty !== "cancelled")) {
    reviewed.incoming = null;
    gaps.push("A reviewed commitment has a physical receipt. Confirm its remaining quantity before counting future arrivals.");
  }
  if (connected?.conflict) conflicts.push("The connected inventory records disagree for the reviewed variant and channel location.");
  if (config && connected && authority.stock === "threadflo" && !sku)
    gaps.push("Channel availability and physical stock describe different measures. Review the exact item allocation before comparing them.");
  const scopedSkuMissing = !!(sku && operational?.lines.some(row => row.product_id && !row.sku));
  const complete = !truncated && operational && operational.billCount > 0 && !operational.incomplete && audit && !audit.truncated &&
    !audit.problems.length && !salesLines.some(row => !row.unit) && !scopedSkuMissing;
  for (const problem of audit?.problems.slice(0, 12) ?? []) {
    refs.push({ system: "threadflo", kind: problem.reason, id: problem.id, at: problem.day, href: `/r/${problem.id}` });
    gaps.push(`Issued sales coverage: ${problem.reason.replaceAll("_", " ")}.`);
  }
  if (!complete && authority.sales === "threadflo") gaps.push("Confirmed source bills or exact sale-line allocation are incomplete.");
  let productEvidence: unknown;
  if (productId) {
    try { productEvidence = (await readProductEvidence(actor, entity, productId)).bundle; }
    catch (error) { if (!(error instanceof AuthError) || ![403, 404, 503].includes(error.status)) throw error; }
  }
  const localAvailable = physicalStock.filter(row => row.unit === unit && isAvailable({ ...row, quantity: Number(row.quantity) }))
    .reduce((total, row) => total + Number(row.quantity), 0);
  const stockUnallocated = operational?.stock.some(row => !row.unit || (sku && row.unit === unit && !row.sku));
  if (stockUnallocated) gaps.push("Some native stock rows have no exact unit or variant assignment.");
  const stockKnown = !truncated && !stockUnallocated && !!operational && (physicalStock.some(row => row.unit === unit) ||
    (salesLines.some(row => row.unit === unit) && physicalStock.every(row => row.unit)));

  const binding = { stock: authority.stock, sales: authority.sales, consent: connected?.consent ?? null,
    external: config?.provider_account ?? null, variant: config?.provider_variant ?? null, location: config?.provider_location ?? null,
    onlineSalesScope: config?.authority.onlineSalesScope ?? null };
  const historyKey = `${authority.stock}:${hashPayload(binding)}`;
  const historySource = usesChannel && !connected ? null : checked(await db().rpc("product_stock_history_source", {
    p_business: actor.businessId, p_entity: entity, p_location: location, p_subject: subject, p_unit: unit, p_authority: historyKey, p_as_of: asOf,
  })) as unknown as { samples: StockSample[]; days: RecordedDay[] };
  const sample = { available: authority.stock === "shopify" ? connected?.available ?? null : stockKnown ? localAvailable : null,
    coverage: "unknown" as StockSample["coverage"],
    observed_at: authority.stock === "threadflo" && native ? native.observed_at :
      refs.filter(ref => ref.kind === "inventory_snapshot").map(ref => ref.at ?? "").sort().at(-1) || asOf,
    snapshot: authority.stock === "threadflo" ? native?.snapshot ?? null : null,
    source_ids: refs.filter(ref => ref.kind === (authority.stock === "shopify" ? "inventory_snapshot" : "inventory_unit")).slice(0, 30).map(ref => ref.id) };
  if (sample.available !== null) sample.coverage = "point";
  const daySales = new Map<string, { sold: number; ids: string[] }>();
  for (const line of salesLines.filter(row => row.unit === unit)) {
    const existing = daySales.get(line.sale_date) ?? { sold: 0, ids: [] };
    existing.sold += Number(line.quantity); existing.ids.push(line.id); daySales.set(line.sale_date, existing);
  }
  const missingSaleDays = new Set((audit?.problems ?? []).map(problem => problem.day));
  if (authority.sales !== "threadflo" || truncated || operational?.incomplete || scopedSkuMissing || !audit)
    for (let date = from; date < to; date = dateAdd(date, 1)) missingSaleDays.add(date);
  const derive = historySource && options?.capture ? summarizeCommittedPoints({ from, to, sales: daySales, missingSaleDays, samples: historySource.samples }) : [];
  if (options?.capture) options.capture({ authority: historyKey, sample, days: derive });
  const reviewedDates = new Set(reviewed.history.map(day => day.date));
  const vettedDays = (historySource?.days ?? []).filter(row => row.evidence.version === "stock-observation-v3");
  if (historySource?.days.some(row => row.evidence.version === "stock-observation-v2"))
    gaps.push("Older native write-time availability is unverified for continuity. It is excluded from current forecasting.");
  const versions: Day[] = [...reviewed.history, ...vettedDays.filter(row => !reviewedDates.has(row.day))
    .map(row => ({ ...row.evidence, knownAt: row.known_at }))];
  const latest = [...versions].sort((a, b) => Date.parse(a.knownAt) - Date.parse(b.knownAt));
  const exactHistory = [...new Map(latest.map(row => [row.date, row])).values()];
  for (const event of vettedDays.slice(0, 60))
    refs.push({ system: authority.stock, id: event.id, kind: "stock_observation", at: event.day });
  const demandEvidence = (checked(customer) as { id: string; kind: string; observed_at: string }[]).map(row =>
    ({ system: "threadflo" as const, id: row.id, kind: row.kind, at: row.observed_at }));
  const reviewRefs = Object.values(effective.sources);
  for (const revision of new Map(reviewRefs.map(row => [row.id, row])).values())
    refs.push({ system: "reviewed", id: revision.id, kind: "policy_revision", at: revision.effectiveAt });
  const returnEvidence = authority.sales === "threadflo" ? (native?.returns ?? []).slice(0, 30) : [];
  if (native && native.returns.length > 30) gaps.push("Return-reason evidence was limited to the latest 30 exact records.");
  const outbound = authority.stock === "threadflo" && !truncated ? native?.commitments : undefined;
  if (outbound?.unallocated) gaps.push("Open native sales orders include demand without a verified sellable scope or due date.");
  const p = operational?.product;
  const amount = (value: number | null) => value !== null && Number.isFinite(Number(value)) ? Math.round(Number(value) * 100) : null;
  return productStockProfile({
    product: { id: p?.id ?? connected?.productRef ?? subject, title: p?.title ?? connected?.title ?? "Reviewed channel product",
      designId: p?.design_id, category: p?.category, supplierId: readPurchase ? p?.supplier_id : null, article: p?.internal_code,
      href: p ? `/more/products/${p.id}` : undefined },
    location, subject, variant: sku || (connected ? config?.provider_variant : null) || null, sku: sku || connected?.sku, unit, from, to, asOf, authority, policy,
    stockKnown,
    stock: physicalStock.map(row => ({ id: row.id, unit: row.unit, sku: row.sku, status: row.status, quantity: Number(row.quantity),
      held: row.held, reserved: row.reserved, receivedAt: row.received_date ?? undefined, costMinor: readPurchase && verifiedCost.has(row.id) ? amount(row.cost_price) : null })),
    sales: authority.sales === "shopify" ? connected?.sales ?? [] : salesLines.map(row => ({
      id: row.id, unit: row.unit, quantity: Number(row.quantity), returned: Number(row.returned), revenueMinor: amount(row.total),
      returnedMinor: Number(row.returned) === 0 ? 0 : null, currency: row.total !== null ? "INR" : null, at: row.sale_date, href: `/sales/record-sale?visit=${row.visit_id}`,
    })),
    salesCoverage: authority.sales === "shopify" ? connected?.coverage ?? "missing" : complete ? "complete_recorded_window" :
      salesLines.length ? "partial" : "missing",
    forecastCoverage: authority.sales === "shopify" ? !!connected && reviewed.salesComplete && config?.authority.onlineSalesScope === "account" : undefined,
    incoming: reviewed.incoming, history: exactHistory, historyVersions: versions, refs: refs.slice(0, 500), gaps, conflicts, productEvidence, supplierEvidence,
    demandEvidence, physicalReceipts, supplier, stockCurrency: verifiedCost.size ? "INR" : undefined, policySources: effective.sources, v2: Boolean(options?.capture || historySource?.samples.length || reviewRefs.length),
    commitments: outbound ?? { entries: [], complete: false, unallocated: 0 },
    returnEvidence, variantPeers: connected?.siblingVariants,
    outcomeHorizon: options?.outcomeHorizon,
    storefront: connected?.available, connectedConsent: connected?.consent,
    channelScope: connected && config?.provider_account && config.provider_variant && config.provider_location ? {
      account: config.provider_account, variant: config.provider_variant, location: config.provider_location,
      accountSales: config.authority.onlineSalesScope === "account",
    } : undefined,
  });
}

const compareFingerprint = (profile: Profile, decision: Decision) =>
  hashPayload({ decision, evaluation: profile.evaluation?.expected ?? null, projection: profile.projection ? { timing: profile.projection.timing, expected: profile.projection.expected?.shortageOn,
      adverse: profile.projection.conservative?.shortageOn, obligations: profile.projection.expected?.days.map(day => [day.date, day.commitments]),
      nextArrival: profile.projection.nextArrival } : null,
    product: profile.product.id, unit: profile.unit, location: profile.location, variant: profile.variant,
    authority: profile.authority, consent: profile.connectedConsent, channelScope: profile.channelScope, conflicts: profile.conflicts, gaps: profile.gaps,
    metrics: Object.fromEntries(Object.entries(profile.metrics).filter(([key]) => key !== "oldestAvailable").map(([key, metric]) => [key, metric.value])),
    policy: profile.policy, incoming: profile.incoming, sourceRecords: profile.sourceRecords.filter(record => !["stock_observation", "inventory_unit", "policy_revision"].includes(record.kind))
      .map(({ id, kind, system }) => [system, kind, id]), forecast: {
      expected: profile.forecast.expected, interval: profile.forecast.interval, method: profile.forecast.method, horizon: profile.forecast.horizon,
    },
    productEvidence: (profile.productEvidence as { profile?: unknown } | undefined)?.profile ?? null });

async function authorizeCase(actor: OperationalActor, entity: string, row: Case, config?: PolicyRecord) {
  const profile = row.evidence;
  if (profile.physicalReceipts?.length || profile.policy.currency || profile.policy.unitCostMinor !== undefined || profile.policy.leadDays?.length || profile.incoming !== null || profile.supplierEvidence.length || profile.metrics.stockInvestment.value !== null || row.recommendation.expenditureMinor !== undefined)
    await scope(actor, entity, "purchase");
  const passport = profile.productEvidence as { profile?: { id: string } | null } | null;
  if (passport) await assertProductContext(actor, entity, profile.product.id, passport.profile?.id).catch(error => {
    if (error instanceof AuthError && error.status === 404) throw new AuthError("The saved product evidence is unavailable.", 403);
    throw error;
  });
  if (profile.connectedConsent) {
    const mapping = profile.channelScope;
    if (!config || !mapping || config.provider_account !== mapping.account || config.provider_variant !== mapping.variant ||
        config.provider_location !== mapping.location || (mapping.accountSales && config.authority.onlineSalesScope !== "account"))
      throw new AuthError("The connected evidence mapping is unavailable.", 403);
    const current = await readConnected(actor, config, profile.from, profile.to, new Date().toISOString());
    if (!current || current.consent !== profile.connectedConsent) throw new AuthError("Connected evidence access was withdrawn or is unavailable.", 403);
    if (row.recommendation.peer) {
      const peerMap = await policyFor(actor, entity, profile.location, row.recommendation.peer.subject);
      const peer = peerMap && peerMap.provider_account === mapping.account && peerMap.provider_location === mapping.location &&
        await readConnected(actor, peerMap, profile.from, profile.to, new Date().toISOString());
      if (!peer || peer.consent !== current.consent || !current.productRef || peer.productRef !== current.productRef)
        throw new AuthError("Connected comparison evidence access was withdrawn or is unavailable.", 403);
    }
  }
}

async function readCase(actor: OperationalActor, entity: string, location: string, id: string) {
  await assertLocation(actor, entity, location);
  const row = checked(await db().from("product_stock_cases").select("*").eq("business_id", actor.businessId)
    .eq("entity_id", entity).eq("location_id", location).eq("id", uuid(id)).maybeSingle()) as Case | null;
  if (!row) throw new AuthError("Case is outside this scope.", 404);
  await authorizeCase(actor, entity, row, (await policyFor(actor, entity, location, row.subject)) ?? undefined);
  return row;
}

export async function stockCases(actor: OperationalActor, entity: string, location: string) {
  await assertLocation(actor, entity, location);
  const result = await db().from("product_stock_cases").select("*").eq("business_id", actor.businessId).eq("entity_id", entity).eq("location_id", location)
    .order("created_at", { ascending: false }).limit(75);
  const own = checked(result) as Case[];
  const permitted: Case[] = [];
  for (const row of own) {
    try { await authorizeCase(actor, entity, row, (await policyFor(actor, entity, location, row.subject)) ?? undefined); permitted.push(row); }
    catch (error) { if (!(error instanceof AuthError) || error.status !== 403) throw error; }
  }
  return permitted;
}

export async function stockCaseHistory(actor: OperationalActor, entity: string, location: string, id: string) {
  const row = await readCase(actor, entity, location, id);
  const events = checked(await db().from("product_stock_case_events").select("*").eq("case_id", row.id).order("revision", { ascending: false }).limit(100));
  const config = (await policyFor(actor, entity, location, row.subject)) ?? undefined;
  // A later recommendation may have switched to local evidence. Check the provenance of each historical event independently.
  const visible = [];
  for (const event of [...events].reverse() as { id: string; kind: string; payload: { evidence?: Profile; recommendation?: Decision; sourceProfile?: Profile } }[]) {
    const evidence = event.payload.sourceProfile ?? (["detected", "refreshed"].includes(event.kind) ? event.payload.evidence : undefined);
    if (evidence) {
      try { await authorizeCase(actor, entity, { ...row, evidence, recommendation: event.payload.recommendation ?? row.recommendation }, config); }
      catch (error) { if (error instanceof AuthError && error.status === 403) continue; throw error; }
    }
    const { sourceProfile: _privateProfile, ...payload } = event.payload;
    visible.push({ ...event, payload });
  }
  return visible;
}

export async function monitorProductStock(actor: OperationalActor, selections: Selection[], now = new Date()) {
  if (!adminRole(actor.role)) throw new AuthError("Monitoring requires a branch manager.", 403);
  if (!selections.length || selections.length > stockLimit) throw new AuthError("Choose between 1 and 12 exact product scopes.", 400);
  const { entity, location } = selections[0];
  if (selections.some(row => row.entity !== entity || row.location !== location)) throw new AuthError("Run one location at a time.", 400);
  await assertLocation(actor, entity, location);
  const unique = [...new Map(selections.map(row => [JSON.stringify([row.subject, row.unit]), row])).values()];
  const profiles: Profile[] = [];
  for (const selection of unique) profiles.push(await readStockProfile(actor, selection, now));
  const ids: string[] = [];
  for (const [index, profile] of profiles.entries()) {
    if (!profile.variant && profiles.some(peer => peer.product.id === profile.product.id && peer.variant && peer.unit === profile.unit)) continue;
    const rules = assessProduct(profile, profiles.filter(peer => peer.connectedConsent === profile.connectedConsent));
    ids.push(...await persistStockObservation(actor, unique[index], profile, rules, now));
  }
  return { checked: profiles.length, cases: ids };
}

async function loadStockPeers(actor: OperationalActor, selection: Selection, profile: Profile, now: Date) {
  if (!profile.variant || profile.salesCoverage !== "complete_recorded_window") return { profiles: [], complete: false };
  let subjects: string[];
  const channel = profile.channelScope;
  if (channel) {
    if (!profile.variantPeers?.length) return { profiles: [], complete: false };
    const records = checked(await db().from("product_stock_policies").select("subject,provider_variant")
      .eq("business_id", actor.businessId).eq("entity_id", selection.entity).eq("location_id", selection.location)
      .eq("provider_account", channel.account).eq("provider_location", channel.location)
      .in("provider_variant", profile.variantPeers).is("revoked_at", null).order("subject").limit(5)) as { subject: string; provider_variant: string }[];
    subjects = records.filter(record => record.subject !== selection.subject).map(record => record.subject);
    if (subjects.length !== profile.variantPeers.length) return { profiles: await supportedPeerReads(actor, selection, subjects.slice(0, 4), now), complete: false };
  } else {
    const skus = checked(await db().rpc("product_stock_peer_scopes", {
      p_group: actor.businessGroupId, p_entity: selection.entity, p_location: selection.location,
      p_product: uuid(profile.product.id), p_unit: selection.unit, p_sku: profile.variant,
    })) as unknown as string[];
    subjects = skus.map(sku => `${profile.product.id}|${sku}`);
  }
  const peers = await supportedPeerReads(actor, selection, subjects.slice(0, 4), now);
  return { profiles: peers, complete: subjects.length <= 4 && peers.length === subjects.length && peers.every(peer => comparableVariant(profile, peer)) };
}

async function supportedPeerReads(actor: OperationalActor, selection: Selection, subjects: string[], now: Date) {
  const results = await Promise.all(subjects.map(async subject => {
    try { return await readStockProfile(actor, stockSelection({ ...selection, subject }), now); }
    catch (error) { if (error instanceof AuthError && [400, 403, 404, 422].includes(error.status)) return null; throw error; }
  }));
  return results.filter((peer): peer is Profile => peer !== null);
}

export async function observeStockScope(actor: OperationalActor, selection: Selection, now: Date, lease?: { run: string; lease: string }) {
  if (!adminRole(actor.role)) throw new AuthError("Monitoring requires a branch manager.", 403);
  let write: EvidenceWrite | null = null;
  let profile: Profile;
  try { profile = await readStockProfile(actor, selection, now, undefined, { capture: value => { write = value; } }); }
  catch (error) {
    if (!lease || !(error instanceof AuthError) || error.status !== 403 || !/outside the selected/.test(error.message)) throw error;
    // Discovery can include a retained case whose product or reviewed mapping has since been withdrawn.
    await assertLocation(actor, selection.entity, selection.location);
    return checked(await db().rpc("product_stock_observe", { p_business: actor.businessId, p_entity: selection.entity,
      p_location: selection.location, p_subject: selection.subject, p_unit: selection.unit, p_actor: actor.userId,
      p_at: now.toISOString(), p_authority: "unavailable", p_sample: null, p_days: [], p_profile: {}, p_findings: [], p_evaluable: [],
      p_run: lease.run, p_lease: lease.lease }));
  }
  const evidence = write as EvidenceWrite | null;
  if (!evidence) throw new AuthError("Observation unavailable.", 503);
  const peers = await loadStockPeers(actor, selection, profile, now);
  const rules = assessProduct(profile, peers.profiles).filter(decision =>
    decision.kind !== "insufficient_evidence" && (!["slow_moving", "excess_stock"].includes(decision.kind) ||
      !!profile.policySources.minSlowAge && !!profile.policySources.minSlowAvailable && !!profile.policySources.maxSlowSold));
  return persistStockObservation(actor, selection, profile, rules, now, {
    evidence, lease, comparablePeers: peers.complete && peers.profiles.some(peer => comparableVariant(profile, peer)),
  });
}

async function persistStockObservation(actor: OperationalActor, selection: Selection, profile: Profile, rules: Decision[], now: Date,
  options?: { evidence?: EvidenceWrite; lease?: { run: string; lease: string }; comparablePeers?: boolean }) {
  const evaluable = [];
  const current = profile.metrics.available.value !== null && profile.conflicts.length === 0;
  const hasSales = profile.salesCoverage === "complete_recorded_window";
  if (current) evaluable.push("stock_conflict");
  if (current && hasSales && profile.projection?.timing === "covered") evaluable.push("replenishment_risk");
  const slowKnown = current && hasSales && !!profile.policySources.minSlowAge && !!profile.policySources.minSlowAvailable &&
    !!profile.policySources.maxSlowSold && profile.metrics.oldestAvailable.value !== null;
  if (current && profile.metrics.available.value === 0) evaluable.push("slow_moving", "excess_stock");
  if (slowKnown) evaluable.push("slow_moving");
  if (slowKnown && (profile.evaluation?.interval ?? (!profile.evaluation ? profile.forecast.interval : null)) &&
      profile.forecast.daysAvailable >= 21) evaluable.push("excess_stock");
  if (options?.comparablePeers) evaluable.push("variant_imbalance");
  if (hasSales && profile.metrics.returned.value !== null && profile.policy.returnReviewRate !== undefined) evaluable.push("high_returns");
  if (profile.incoming !== null && current && profile.incoming.every(lot => ["planned", "cancelled"].includes(lot.certainty ?? "") || lot.arrivesOn))
    evaluable.push("supplier_risk");
  if (current && hasSales && profile.forecast.expected !== null) evaluable.push("insufficient_evidence");
  const result = await db().rpc("product_stock_observe", { p_business: actor.businessId, p_entity: selection.entity,
    p_location: selection.location, p_subject: selection.subject, p_unit: selection.unit, p_actor: actor.userId,
    p_at: now.toISOString(), p_authority: options?.evidence?.authority ?? profile.authority.stock,
    p_sample: options?.evidence?.sample ?? null, p_days: options?.evidence?.days ?? [],
    p_profile: profile, p_findings: rules.map(decision => ({ kind: decision.kind, decision, fingerprint: compareFingerprint(profile, decision) })),
    p_evaluable: evaluable, p_run: options?.lease?.run ?? null, p_lease: options?.lease?.lease ?? null });
  if (result.error?.message?.includes("product_stock_permission_revoked")) throw new AuthError("Monitoring permission was withdrawn.", 403);
  return checked(result) as string[];
}

export async function recordCustomerObservation(actor: OperationalActor, selection: Selection, kind: unknown, request: unknown) {
  if (!["unavailable_request", "preference", "product_question", "declined", "alternative", "feedback"].includes(String(kind)))
    throw new AuthError("Select an observed customer situation.", 400);
  await scope(actor, selection.entity, "sales");
  const profile = await readStockProfile(actor, selection);
  const exactScope = selection.subject.startsWith("online:") ? Boolean(profile.connectedConsent) :
    (profile.metrics.available.value !== null || profile.sourceRecords.some(ref => ref.kind === "sale_line"));
  if (!exactScope) throw new AuthError("Choose an exact currently accessible product and recorded unit.", 422);
  const result = await db().from("product_customer_observations").insert({
    business_id: actor.businessId, entity_id: selection.entity, location_id: selection.location, subject: selection.subject,
    unit: selection.unit, actor_id: actor.userId, kind: String(kind), request_id: uuid(request),
  });
  if (result.error && (result.error.code === "23505" || result.error.message.includes("duplicate key"))) return { recorded: true };
  checked(result);
  return { recorded: true };
}

const commands = new Set(["approve","reject","dismiss","snooze","resolve","reopen","handoff","outcome"]);
const verifiedProjection = (profile: Profile) =>
  !profile.conflicts.length && profile.projection?.complete ? profile.projection.expected : null;

export async function reviewStockCase(actor: OperationalActor, input: { entity: string; location: string; id: string; revision: number; command: string; reason?: string }, now = new Date()) {
  if (!adminRole(actor.role)) throw new AuthError("Review requires a branch manager.", 403);
  if (!commands.has(input.command) || !Number.isSafeInteger(input.revision)) throw new AuthError("Invalid case review.", 400);
  const row = await readCase(actor, input.entity, input.location, input.id);
  if (row.revision !== input.revision) throw new AuthError("This case has changed. Reload and review the current recommendation.", 409);
  const selection = { entity: input.entity, location: input.location, subject: row.subject, unit: row.unit };
  let fingerprint: string | null = null;
  let payload: unknown = { reason: input.reason?.trim().slice(0, 600) ?? null };
  if (input.command === "approve" || input.command === "handoff") {
    if (row.condition_state !== "present") throw new AuthError("Refresh the condition before approving.", 409);
    // Re-read the same window on the review day. Cross-variant cases use a fresh observation of the same reviewed scope
    // and keep the recorded peer comparison tied to its current case revision.
    const profile = await readStockProfile(actor, selection, now);
    const peer = row.recommendation.peer;
    const peerProfile = peer ? await readStockProfile(actor, { ...selection, subject: peer.subject }, now) : null;
    const current = assessProduct(profile, peerProfile && peerProfile.connectedConsent === profile.connectedConsent ? [peerProfile] : []).find(decision => decision.kind === row.kind);
    if (!current || now.getTime() - Date.parse(row.last_observed_at) > 24 * 3_600_000)
      throw new AuthError("The condition needs a fresh investigation before review.", 409);
    fingerprint = compareFingerprint(profile, current);
    if (row.recommendation.action === "review_purchase") await scope(actor, input.entity, "purchase");
    if (input.command === "handoff") payload = {
      product: { id: profile.product.id, title: profile.product.title }, variant: profile.variant,
      location: profile.location, available: profile.metrics.available.value, unit: profile.unit, checkedAt: profile.asOf,
      stockoutRisk: verifiedProjection(profile) ? profile.forecast.risk : "unknown", caseId: row.id, investigation: row.kind === "replenishment_risk"
        ? "Review planned exposure against the available balance and the replenishment risk."
        : "Review exposure and placement for this scoped product.", sourceProfile: profile,
    };
  }
  if (input.command === "outcome") {
    const history = await stockCaseHistory(actor, input.entity, input.location, row.id);
    const decisionIndex = history.findLastIndex(event => ["approve", "reject", "resolve"].includes(event.kind));
    const reviewed = decisionIndex < 0 ? undefined : history.slice(0, decisionIndex).findLast(event =>
      ["detected", "refreshed"].includes(event.kind) && event.payload.evidence);
    const originProfile = reviewed?.payload.evidence ?? row.evidence;
    const after = await readStockProfile(actor, selection, now, originProfile.forecastOrigin ?? originProfile.asOf.slice(0, 10),
      { outcomeHorizon: originProfile.forecast.horizon });
    const outcome = compareOutcome(originProfile, after);
    if (!outcome) throw new AuthError("A subsequent comparable observation is required.", 422);
    const handoff = history.slice(Math.max(0, decisionIndex + 1)).find(event => event.kind === "handoff");
    const received = after.physicalReceipts.find(receipt => receipt.at.slice(0, 10) >= outcome.from && receipt.at.slice(0, 10) < outcome.to &&
      originProfile.incoming?.some(lot => lot.id === receipt.purchase));
    payload = { ...outcome, basis: reviewed?.id ?? null, ...(handoff && { verifiedAction: { kind: "advertising_review_requested", event: handoff.id } }),
      ...(received && { verifiedAction: { kind: "physical_receipt", event: received.id, purchase: received.purchase }, receiptAt: received.at }),
      sourceProfile: after };
  }
  const result = await db().rpc("product_stock_case_command", {
    p_business: actor.businessId, p_entity: input.entity, p_location: input.location, p_id: row.id, p_actor: actor.userId,
    p_revision: input.revision, p_command: input.command, p_payload: payload, p_fresh_fingerprint: fingerprint,
  });
  if (result.error?.message?.includes("product_stock_stale")) throw new AuthError("Evidence or the case changed. Check this item again before approving.", 409);
  if (result.error?.message?.includes("product_stock_state_invalid") || result.error?.message?.includes("product_stock_reason_required"))
    throw new AuthError("This decision is unavailable in the current state or needs a reason.", 422);
  return { id: checked(result) };
}

export async function readStockHandoff(actor: OperationalActor, entity: string, location: string, id: string) {
  if (!adminRole(actor.role)) throw new AuthError("Advertising review requires manager access.", 403);
  const row = await readCase(actor, entity, location, id);
  if (row.status !== "approved" || row.condition_state !== "present" || !row.recommendation.handoff)
    throw new AuthError("This handoff needs current approval.", 409);
  const profile = await readStockProfile(actor, { entity, location, subject: row.subject, unit: row.unit });
  const current = assessProduct(profile).find(decision => decision.kind === row.kind);
  if (!current || compareFingerprint(profile, current) !== row.fingerprint || profile.metrics.available.value === null)
    throw new AuthError("The original handoff requires refreshed evidence.", 409);
  const history = await stockCaseHistory(actor, entity, location, id);
  const request = [...history].reverse().find(event => event.kind === "handoff") as (typeof history[number] & { revision: number }) | undefined;
  const latestReview = [...history].reverse().find(event => ["refreshed", "condition", "approve"].includes(event.kind)) as (typeof history[number] & { revision: number }) | undefined;
  if (!request || (latestReview?.revision ?? 0) > request.revision) throw new AuthError("Send a new review request for this decision.", 409);
  const projection = verifiedProjection(profile);
  return { contract: "product-stock-advertising-v2", request: request.id, caseId: id, revision: row.revision, recipient: "advertising",
    scope: { entity, location, subject: row.subject, unit: row.unit }, product: { id: profile.product.id, title: profile.product.title, variant: profile.variant },
    available: profile.metrics.available.value, shortageOn: projection?.shortageOn ?? null,
    projectionCoverage: projection ? "verified" : "incomplete", overdueUnreserved: profile.commitmentCoverage?.overdueUnreserved ?? null,
    review: row.kind === "replenishment_risk" ? "hold_exposure_for_stock_review" : "review_exposure", authorizedActions: [] as string[] };
}

export async function respondToStockHandoff(actor: OperationalActor, entity: string, location: string, id: string, input: { request?: unknown; state?: unknown; revision?: unknown }) {
  if (!["acknowledged", "rejected", "reviewed"].includes(String(input.state)) || !Number.isSafeInteger(input.revision))
    throw new AuthError("Choose a valid handoff response.", 400);
  const request = await readStockHandoff(actor, entity, location, id);
  if (request.request !== uuid(input.request)) throw new AuthError("This handoff has changed.", 409);
  const result = await db().rpc("product_stock_handoff_response", { p_business: actor.businessId, p_entity: entity, p_location: location,
    p_case: id, p_request: request.request, p_actor: actor.userId, p_revision: input.revision, p_state: input.state });
  if (result.error?.message?.includes("product_stock_handoff_stale")) throw new AuthError("This handoff has changed.", 409);
  return { id: checked(result), authorizedActions: [] };
}

export async function readStockAvailability(actor: OperationalActor, selection: Selection) {
  const profile = await readStockProfile(actor, selection);
  return { product: { id: profile.product.id, title: profile.product.title, variant: profile.variant },
    available: profile.conflicts.length ? null : profile.metrics.available.value, unit: profile.unit, asOf: profile.asOf,
    reviewedProductEvidence: profile.productEvidence };
}

type NativeAllocation = {
  id: string; order_id: string; line_id: string; stock_id: string; held: number;
  lot_quantity: number | null; stock_state: string | null; condition_hold: boolean;
  quantity_mismatch: boolean | null; observed_at: string;
};

/** Shared Order Operations input. The sellable balance and exact allocation checks have separate coverage. */
export async function readStockOrderReview(actor: OperationalActor, selection: Selection) {
  const profile = await readStockProfile(actor, selection);
  const projection = verifiedProjection(profile);
  const prefix = selection.subject.split("|")[0];
  const rows = !prefix.startsWith("online:") ? checked(await db().rpc("product_stock_order_allocations", {
    p_business: actor.businessId, p_entity: selection.entity, p_location: selection.location, p_product: uuid(prefix),
    p_sku: selection.subject.includes("|") ? selection.subject.slice(selection.subject.indexOf("|") + 1) : null, p_unit: selection.unit,
  })) as unknown as NativeAllocation[] : [];
  const allocations = rows.slice(0, 25).map(row => {
    const reasons = [];
    if (row.quantity_mismatch === true) reasons.push("quantity_mismatch");
    if (row.condition_hold) reasons.push("condition_hold");
    if (row.stock_state && !["in_stock", "reserved"].includes(row.stock_state)) reasons.push("stock_state");
    const lotQuantity = Number.isFinite(row.lot_quantity) ? row.lot_quantity : null;
    const checked = lotQuantity !== null && typeof row.quantity_mismatch === "boolean" && Boolean(row.stock_state) &&
      Number.isFinite(row.held) && Number.isFinite(Date.parse(row.observed_at));
    return { checked, evidence: { orderId: row.order_id, orderLineId: row.line_id, stockId: row.stock_id, reservationId: row.id,
      held: row.held, lotQuantity, stockState: row.stock_state, observedAt: row.observed_at, reasons } };
  });
  const coverage = prefix.startsWith("online:") ? "unavailable" :
    rows.length > 25 || allocations.some(row => !row.checked) ? "partial" : "exact_native_reservations";
  return {
    contract: "product-stock-order-review-v2", scope: selection, asOf: profile.asOf, available: profile.conflicts.length ? null : profile.metrics.available.value,
    projectedShortageOn: projection?.shortageOn ?? null, nextArrival: projection ? profile.projection?.nextArrival ?? null : null,
    projectionCoverage: projection ? "verified" : "incomplete", overdueUnreserved: profile.commitmentCoverage?.overdueUnreserved ?? null,
    verifiedAllocationConflicts: allocations.filter(row => row.evidence.reasons.length).map(row => row.evidence),
    verifiedAllocationChecks: coverage === "exact_native_reservations" ? allocations.map(row => row.evidence) : [],
    coverage,
    authorizedActions: [] as string[],
  };
}

export async function planStockInvestigation(actor: OperationalActor, selection: Selection) {
  const profile = await readStockProfile(actor, selection);
  const options = assessProduct(profile);
  const references = profile.sourceRecords.slice(0, 40);
  const keys = references.map((_, i) => `E${i + 1}`);
  let recommendation = null;
  if (process.env.INTELLIGENCE_PRODUCT_STOCK_MODEL_ENABLED === "1" && adminRole(actor.role) && options.length && keys.length) {
    try {
      const { productStockInvestigationPlan } = await import("./vision-provider");
      recommendation = reviewedPlan(await productStockInvestigationPlan(options.map(option => option.kind),
        references.map((ref, i) => ({ id: keys[i], kind: ref.kind, system: ref.system, date: ref.at?.slice(0, 10) }))), options, keys);
    } catch { /* The deterministic options remain available when the provider cannot return valid output. */ }
  }
  return { profile, options, investigation: investigateCommercial(profile), model: recommendation, evidence: Object.fromEntries(keys.map((key, i) => [key, references[i]])) };
}
