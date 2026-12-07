import { Pool } from "pg";
import { AuthError } from "./auth";
import { adminRole } from "./sales-workspace";
import { db, checked, scope, uuid } from "./intelligence-workspace";
import { readProductEvidence, assertProductContext } from "./intelligence-product";
import { hashPayload, type OperationalActor } from "./operational/authz";
import { readRelationalState } from "@/lib/provider-normalizers/postgres-destination";
import { connectedProduct, type Mapping } from "@/lib/intelligence/product-stock/connected";
import { productStockProfile, REVIEW_POLICY, type Policy, type Profile, type Ref } from "@/lib/intelligence/product-stock/profile";
import { assessProduct, compareOutcome, reviewedPlan, type Decision } from "@/lib/intelligence/product-stock/cases";
import { reviewedInputs } from "@/lib/intelligence/product-stock/reviewed-inputs";
import { dateAdd } from "@/lib/intelligence/reports";

type Selection = { entity: string; location: string; subject: string; unit: string };
type Authority = { stock: "threadflo" | "shopify"; sales: "threadflo" | "shopify"; onlineSalesScope?: "account" };
type PolicyRecord = { id: string; subject: string; product_id: string | null; provider_account: string | null; provider_variant: string | null;
  provider_location: string | null; authority: Authority; policy: Partial<Policy>; reviewed_inputs: unknown; reviewed_at: string; revoked_at: string | null };
type Case = { id: string; subject: string; unit: string; kind: Decision["kind"]; status: string; revision: number;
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

async function assertLocation(actor: OperationalActor, entity: string, location: string) {
  await Promise.all([scope(actor, entity, "inventory"), scope(actor, entity, "sales")]);
  const locationRow = checked(await db().from("inventory_locations").select("id,name")
    .eq("id", uuid(location)).eq("company_entity_id", entity).eq("business_group_id", actor.businessGroupId).maybeSingle());
  if (!locationRow) throw new AuthError("This inventory location is not available.", 403);
  return locationRow as { id: string; name: string };
}

async function policies(actor: OperationalActor, entity: string, location: string): Promise<PolicyRecord[]> {
  return checked(await db().from("product_stock_policies").select("*").eq("business_id", actor.businessId)
    .eq("entity_id", entity).eq("location_id", location).is("revoked_at", null).order("id").limit(50)) as PolicyRecord[];
}

export async function stockChoices(actor: OperationalActor, entity: string, location?: string) {
  await Promise.all([scope(actor, entity, "inventory"), scope(actor, entity, "sales")]);
  const locations = checked(await db().from("inventory_locations").select("id,name").eq("company_entity_id", entity)
    .eq("business_group_id", actor.businessGroupId).order("name").limit(100)) as { id: string; name: string }[];
  if (!location) return { locations, products: [] };
  await assertLocation(actor, entity, location);
  const [productsResult, unitsResult, mappings] = await Promise.all([
    db().from("products").select("id,title").eq("business_group_id", actor.businessGroupId).eq("current_entity_id", entity).order("title").limit(50),
    db().from("inventory_units").select("id,product_id,sku,metadata").eq("company_entity_id", entity).eq("location_id", location).order("id").limit(1000),
    policies(actor, entity, location),
  ]);
  const units = checked(unitsResult) as { product_id: string; sku: string | null; metadata: { unit?: string } }[];
  const products = (checked(productsResult) as { id: string; title: string }[]).flatMap(product => {
    const rows = units.filter(row => row.product_id === product.id && row.metadata.unit && unitPattern.test(row.metadata.unit));
    const options = new Map<string, { subject: string; title: string; unit: string }>();
    for (const row of rows) {
      const unit = row.metadata.unit!;
      options.set(`${product.id}|${unit}`, { subject: product.id, title: product.title, unit });
      if (row.sku && exact.test(`${product.id}|${row.sku}`))
        options.set(`${product.id}|${row.sku}|${unit}`, { subject: `${product.id}|${row.sku}`, title: `${product.title} · ${row.sku}`, unit });
    }
    return [...options.values()];
  });
  for (const config of mappings.filter(row => row.provider_account && exact.test(row.subject))) {
    products.push({ subject: config.subject, title: `Reviewed channel item · ${config.subject.replace(/^online:/, "")}`, unit: "unit" });
  }
  return { locations, products: products.slice(0, 100) };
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

export async function readStockProfile(actor: OperationalActor, selection: Selection, now = new Date(), outcomeStart?: string, lookup?: PolicyRecord[]): Promise<Profile> {
  const { entity, location, subject, unit } = selection;
  await assertLocation(actor, entity, location);
  const config = (lookup ?? await policies(actor, entity, location)).find(row => row.subject === subject);
  const policy = approvedPolicy(config);
  const prefix = subject.split("|")[0];
  const productId = config?.product_id ?? (prefix.startsWith("online:") ? null : uuid(prefix));
  const sku = subject.includes("|") ? subject.slice(subject.indexOf("|") + 1) : null;
  const asOf = now.toISOString();
  const to = asOf.slice(0, 10);
  const from = outcomeStart ?? dateAdd(to, -56);
  if (from >= to) throw new AuthError("The outcome window has not started.", 422);
  const readPurchase = await mayReadPurchase(actor, entity);
  if (!readPurchase) {
    delete policy.unitCostMinor; delete policy.maxSpendMinor; delete policy.currency;
    delete policy.leadDays; delete policy.safetyStock; delete policy.minimum; delete policy.multiple;
  }
  const readOperational = productId ? db().rpc("product_stock_operational", {
    p_business: actor.businessId, p_group: actor.businessGroupId, p_entity: entity, p_location: location,
    p_product: productId, p_from: from, p_to: to, p_purchase: readPurchase,
  }).then(result => checked(result) as unknown as Snapshot) : Promise.resolve(null);
  const [operational, connected] = await Promise.all([readOperational, config ? readConnected(actor, config, from, to, asOf) : null]);
  if (operational?.truncated) throw new AuthError("Product evidence exceeded the source limit. Narrow the scope.", 422);
  if (productId && !operational?.product) throw new AuthError("This product is outside the selected branch.", 403);
  if (!productId && !config) throw new AuthError("This external product is outside the selected scope.", 403);
  const gaps: string[] = [];
  const refs: Ref[] = [];
  const conflicts: string[] = [];
  if (config?.provider_account && connected === null) gaps.push("The reviewed connected source is unavailable. No historical channel data was reused.");
  if (connected) { refs.push(...connected.refs); gaps.push(...connected.gaps); }
  const usesChannel = config?.authority.sales === "shopify" || config?.authority.stock === "shopify";
  const reviewed = config && (!usesChannel || connected)
    ? reviewedInputs(config.reviewed_inputs, unit, asOf, readPurchase) : reviewedInputs(null, unit, asOf, false);
  refs.push(...reviewed.refs);
  const authority = { stock: config?.authority.stock === "shopify" ? "shopify" as const : "threadflo" as const,
    sales: config?.authority.sales === "shopify" ? "shopify" as const : "threadflo" as const,
    selection: config ? `Approved source policy ${config.id}, reviewed ${config.reviewed_at}` : "Threadflo operations for this exact location" };
  const physicalStock = (operational?.stock ?? []).filter(row => !sku || row.sku === sku);
  const salesLines = (operational?.lines ?? []).filter(row => row.product_id && (!sku || row.sku === sku));
  for (const row of physicalStock) refs.push({ system: "threadflo", kind: "inventory_unit", id: row.id, at: row.updated_at });
  for (const row of salesLines) refs.push({ system: "threadflo", kind: "sale_line", id: row.id, at: row.sale_date, href: `/sales/record-sale?visit=${row.visit_id}` });
  for (const row of operational?.movements ?? []) refs.push({ system: "threadflo", kind: row.movement_type, id: row.id, at: row.created_at });
  const supplierEvidence: Ref[] = (operational?.receipts ?? []).map(row =>
    ({ system: "threadflo", kind: "purchase_entry", id: row.id, at: row.invoice_date ?? undefined, href: `/r/${row.id}` }));
  refs.push(...supplierEvidence);
  supplierEvidence.push(...reviewed.supplierEvidence);
  if (connected?.conflict) conflicts.push("The connected inventory records disagree for the reviewed variant and channel location.");
  if (config && connected && authority.stock === "threadflo" && !sku)
    gaps.push("Channel availability and physical stock describe different measures. Review the exact item allocation before comparing them.");
  const complete = operational && operational.billCount > 0 && !operational.incomplete &&
    !salesLines.some(row => !row.unit) && !(sku && operational.lines.some(row => row.product_id && !row.sku));
  if (!complete && authority.sales === "threadflo") gaps.push("Confirmed source bills or exact sale-line allocation are incomplete.");
  let productEvidence: unknown;
  if (productId) {
    try { productEvidence = (await readProductEvidence(actor, entity, productId)).bundle; }
    catch (error) { if (!(error instanceof AuthError) || ![403, 404, 503].includes(error.status)) throw error; }
  }
  const p = operational?.product;
  const amount = (value: number | null) => value !== null && Number.isFinite(Number(value)) ? Math.round(Number(value) * 100) : null;
  return productStockProfile({
    product: { id: p?.id ?? connected?.productRef ?? subject, title: p?.title ?? connected?.title ?? "Reviewed channel product",
      designId: p?.design_id, category: p?.category, supplierId: readPurchase ? p?.supplier_id : null, article: p?.internal_code,
      href: p ? `/more/products/${p.id}` : undefined },
    location, subject, variant: sku || (connected ? config?.provider_variant : null) || null, sku: sku || connected?.sku, unit, from, to, asOf, authority, policy,
    stockKnown: !!operational && (physicalStock.some(row => row.unit === unit) ||
      (salesLines.some(row => row.unit === unit) && physicalStock.every(row => row.unit))),
    stock: physicalStock.map(row => ({ id: row.id, unit: row.unit, sku: row.sku, status: row.status, quantity: Number(row.quantity),
      held: row.held, reserved: row.reserved, receivedAt: row.received_date ?? undefined, costMinor: readPurchase ? amount(row.cost_price) : null })),
    sales: authority.sales === "shopify" ? connected?.sales ?? [] : salesLines.map(row => ({
      id: row.id, unit: row.unit, quantity: Number(row.quantity), returned: Number(row.returned), revenueMinor: amount(row.total),
      returnedMinor: Number(row.returned) === 0 ? 0 : null, currency: null, at: row.sale_date, href: `/sales/record-sale?visit=${row.visit_id}`,
    })),
    salesCoverage: authority.sales === "shopify" ? connected?.coverage ?? "missing" : complete ? "complete_recorded_window" :
      salesLines.length ? "partial" : "missing",
    forecastCoverage: authority.sales === "shopify" ? !!connected && reviewed.salesComplete && config?.authority.onlineSalesScope === "account" : undefined,
    incoming: reviewed.incoming, history: reviewed.history, refs, gaps, conflicts, productEvidence, supplierEvidence,
    storefront: connected?.available, connectedConsent: connected?.consent,
    channelScope: connected && config?.provider_account && config.provider_variant && config.provider_location ? {
      account: config.provider_account, variant: config.provider_variant, location: config.provider_location,
      accountSales: config.authority.onlineSalesScope === "account",
    } : undefined,
  });
}

const compareFingerprint = (profile: Profile, decision: Decision) =>
  hashPayload({ decision, product: profile.product.id, unit: profile.unit, location: profile.location, variant: profile.variant,
    authority: profile.authority, consent: profile.connectedConsent, channelScope: profile.channelScope, conflicts: profile.conflicts, gaps: profile.gaps,
    metrics: Object.fromEntries(Object.entries(profile.metrics).map(([key, metric]) => [key, metric.value])),
    policy: profile.policy, incoming: profile.incoming, sourceRecords: profile.sourceRecords, forecast: profile.forecast,
    productEvidence: (profile.productEvidence as { profile?: unknown } | undefined)?.profile ?? null });

async function authorizeCase(actor: OperationalActor, entity: string, row: Case, config?: PolicyRecord) {
  const profile = row.evidence;
  if (profile.policy.currency || profile.policy.unitCostMinor !== undefined || profile.policy.leadDays?.length || profile.incoming !== null || profile.supplierEvidence.length || profile.metrics.stockInvestment.value !== null || row.recommendation.expenditureMinor !== undefined)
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
  }
}

async function readCase(actor: OperationalActor, entity: string, location: string, id: string) {
  await assertLocation(actor, entity, location);
  const row = checked(await db().from("product_stock_cases").select("*").eq("business_id", actor.businessId)
    .eq("entity_id", entity).eq("location_id", location).eq("id", uuid(id)).maybeSingle()) as Case | null;
  if (!row) throw new AuthError("Case is outside this scope.", 404);
  await authorizeCase(actor, entity, row, (await policies(actor, entity, location)).find(config => config.subject === row.subject));
  return row;
}

export async function stockCases(actor: OperationalActor, entity: string, location: string) {
  await assertLocation(actor, entity, location);
  const [result, config] = await Promise.all([
    db().from("product_stock_cases").select("*").eq("business_id", actor.businessId).eq("entity_id", entity).eq("location_id", location)
      .order("created_at", { ascending: false }).limit(30), policies(actor, entity, location),
  ]);
  const own = checked(result) as Case[];
  const permitted: Case[] = [];
  for (const row of own) {
    try { await authorizeCase(actor, entity, row, config.find(entry => entry.subject === row.subject)); permitted.push(row); }
    catch (error) { if (!(error instanceof AuthError) || error.status !== 403) throw error; }
  }
  return permitted;
}

export async function stockCaseHistory(actor: OperationalActor, entity: string, location: string, id: string) {
  const row = await readCase(actor, entity, location, id);
  const events = checked(await db().from("product_stock_case_events").select("*").eq("case_id", row.id).order("revision").limit(100));
  const config = (await policies(actor, entity, location)).find(entry => entry.subject === row.subject);
  // A later recommendation may have switched to local evidence. Check the provenance of each historical event independently.
  const visible = [];
  for (const event of events as { id: string; kind: string; payload: { evidence?: Profile; recommendation?: Decision; sourceProfile?: Profile } }[]) {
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
  const config = await policies(actor, entity, location);
  const unique = [...new Map(selections.map(row => [JSON.stringify([row.subject, row.unit]), row])).values()];
  const profiles: Profile[] = [];
  for (const selection of unique) profiles.push(await readStockProfile(actor, selection, now, undefined, config));
  const ids = [];
  for (const [index, profile] of profiles.entries()) {
    for (const decision of assessProduct(profile, profiles.filter(peer => peer.connectedConsent === profile.connectedConsent))) {
      const id = checked(await db().rpc("product_stock_detect", {
        p_business: actor.businessId, p_entity: entity, p_location: location, p_subject: unique[index].subject,
        p_unit: profile.unit, p_kind: decision.kind, p_actor: actor.userId, p_fingerprint: compareFingerprint(profile, decision),
        p_evidence: profile, p_recommendation: decision, p_at: now.toISOString(),
      }));
      ids.push(id);
    }
  }
  return { checked: profiles.length, cases: ids };
}

const commands = new Set(["approve","reject","dismiss","snooze","resolve","reopen","handoff","outcome"]);
export async function reviewStockCase(actor: OperationalActor, input: { entity: string; location: string; id: string; revision: number; command: string; reason?: string }, now = new Date()) {
  if (!adminRole(actor.role)) throw new AuthError("Review requires a branch manager.", 403);
  if (!commands.has(input.command) || !Number.isSafeInteger(input.revision)) throw new AuthError("Invalid case review.", 400);
  const row = await readCase(actor, input.entity, input.location, input.id);
  if (row.revision !== input.revision) throw new AuthError("This case has changed. Reload and review the current recommendation.", 409);
  const selection = { entity: input.entity, location: input.location, subject: row.subject, unit: row.unit };
  let fingerprint: string | null = null;
  let payload: unknown = { reason: input.reason?.trim().slice(0, 600) ?? null };
  if (input.command === "approve" || input.command === "handoff") {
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
      stockoutRisk: profile.forecast.risk, caseId: row.id, investigation: row.kind === "replenishment_risk"
        ? "Review planned exposure against the available balance and the replenishment risk."
        : "Review exposure and placement for this scoped product.", sourceProfile: profile,
    };
  }
  if (input.command === "outcome") {
    const after = await readStockProfile(actor, selection, now, row.evidence.asOf.slice(0, 10));
    const outcome = compareOutcome(row.evidence, after);
    if (!outcome) throw new AuthError("A subsequent comparable observation is required.", 422);
    const history = await stockCaseHistory(actor, input.entity, input.location, row.id);
    const handoff = [...history].reverse().find(event => event.kind === "handoff");
    payload = { ...outcome, ...(handoff && { verifiedAction: { kind: "advertising_review_requested", event: handoff.id } }), sourceProfile: after };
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
  return { profile, options, model: recommendation, evidence: Object.fromEntries(keys.map((key, i) => [key, references[i]])) };
}
