import { createHash } from "node:crypto";
import { configuredPilot, merchantAgentPilot, requirePilot } from "./merchant-agent-pilot";
import { AuthError } from "@/lib/server/auth";
import { intelligenceLocalDB } from "@/lib/server/intelligence-database";
import { checked, db, scope, uuid } from "@/lib/server/intelligence-workspace";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { readOrderStock, type OrderStockLine } from "./order-operations-stock";
import { remainingSalesOrderLineQuantity } from "@/lib/threadflo/sales-order";
import { analyze, type Evidence, type Finding, type OrderInput, type OrderProfile, type TrackedAllocation } from "@/lib/intelligence/order-operations/profile";

type NativeLine = OrderStockLine & { quantity: number; cancelled?: number; invoiced?: number };
type SalesOrder = {
  id: string; reference: string; revision: number; status: OrderInput["commercial"];
  created_at: string | Date; updated_at: string | Date;
  document: { lines: NativeLine[]; deliveryMethod?: string; acceptedAt?: string };
};
type Supplement = Pick<OrderInput, "coverage" | "fulfillment" | "location" | "commerceId" | "observations" | "stock" | "shipments" | "policy">;
export type Case = {
  id: string; order_id: string; kind: Finding["kind"]; subject: string; status: string; revision: number; fingerprint: string;
  finding: Finding; outcome: Evidence | null; allocation_state: TrackedAllocation[]; episode_started_at: string; updated_at: string; recurrence_count: number;
};
type Action = {
  id: string; case_id: string; status: string; fingerprint: string; approved_by: string; proposal: Finding;
  started_at: string | null; receipt: unknown;
};
type Monitor = { business_id: string; entity_id: string; actor_id: string; lease_id: string };
const projectionColumns = "id,reference,revision,status,created_at,updated_at,document";
const ownerReview = (actor: OperationalActor) => ["owner", "admin", "manager"].includes(actor.role);
export const orderOpsFixturesEnabled = () => process.env.THREADFLO_ORDER_OPERATIONS_FIXTURES === "1" && Boolean(intelligenceLocalDB());
const stamp = (value: string | Date) => new Date(value).toISOString();

function readFailure(message?: string) {
  if (message?.includes("order_ops_stale")) return new AuthError("The order or case changed. Review its current evidence.", 409);
  if (message?.includes("order_ops_missing_case")) return new AuthError("Case unavailable for this order.", 404);
  if (message?.includes("order_ops_invalid_transition") || message?.includes("23505"))
    return new AuthError("This case has already changed. Reload its current status.", 409);
  return new AuthError("Order Operations data is unavailable. Confirm the database configuration and retry.", 503);
}

async function fixtureSupplement(business: string, entity: string, order: string): Promise<Supplement | null> {
  if (!orderOpsFixturesEnabled()) return null;
  const data = await intelligenceLocalDB()!.query(
    "select evidence from order_ops_fixture.order_evidence where business_id=$1 and entity_id=$2 and order_id=$3", [business, entity, order],
  );
  return data.rows[0]?.evidence ?? null;
}

async function inventoryAllowed(actor: OperationalActor, entity: string) {
  if (!merchantAgentPilot(actor.businessId).stock) return false;
  try { await scope(actor, entity, "inventory"); return true; }
  catch (error) { if (error instanceof AuthError && error.status === 403) return false; throw error; }
}

export async function orderProfile(actor: OperationalActor, entity: string, order: string, now = Date.now()) {
  await scope(actor, entity, "sales");
  const result = await db().from("sales_orders").select(projectionColumns).eq("id", uuid(order))
    .eq("business_id", actor.businessId).eq("business_group_id", actor.businessGroupId).eq("company_entity_id", entity).maybeSingle();
  if (result.error) throw readFailure();
  const row = result.data as SalesOrder | null;
  if (!row) throw new AuthError("Order unavailable in this branch.", 404);
  const [supplement, stockAllowed] = await Promise.all([
    fixtureSupplement(actor.businessId, entity, order), inventoryAllowed(actor, entity),
  ]);
  const retrievedAt = new Date(now).toISOString();
  const orderEvidence: Evidence = {
    source: "Threadflo Sales", account: actor.businessId, record: order, version: String(row.revision),
    observedAt: stamp(row.updated_at), retrievedAt, coverage: "complete", trust: "verified",
  };
  const reservations = stockAllowed ? checked(await db().from("sales_order_reservations").select("id,line_id,stock_id,quantity,invoiced_quantity,created_at")
    .eq("order_id", order).eq("business_id", actor.businessId).eq("company_entity_id", entity)
    .eq("status", "held").order("id").limit(501)) as { id: string; line_id: string; stock_id: string; quantity: number | string; invoiced_quantity: number | string; created_at: string | Date }[] : [];
  const reservationCoverage = stockAllowed && reservations.length <= 500;
  const activeSupplement = supplement?.coverage === "available" ? supplement : null;
  const coverage = supplement?.coverage ?? "unavailable";
  const nativeStock = !orderOpsFixturesEnabled() && stockAllowed
    ? reservationCoverage ? await readOrderStock(actor, entity, order, row.document.lines ?? [], reservations) : { stock: [], reviews: [] }
    : undefined;
  const reviews = new Map(nativeStock?.reviews.map(review => [review.subject, review]));
  const input: OrderInput = {
    business: actor.businessId, entity, order, reference: row.reference, revision: String(row.revision),
    commercial: row.status, createdAt: stamp(row.created_at),
    // Saving a Sales demand record never proves merchant acceptance time.
    acceptedAt: activeSupplement?.policy && row.document.acceptedAt ? row.document.acceptedAt : null,
    fulfillment: activeSupplement?.fulfillment ?? (row.document.deliveryMethod === "collection" ? "collection" : "unknown"),
    location: activeSupplement?.location, commerceId: activeSupplement?.commerceId,
    lines: (row.document.lines ?? []).map((line) => {
      const held = (reservationCoverage ? reservations : []).filter(item => item.line_id === line.id);
      const review = reviews.get(line.id);
      const quantities = { quantity: Number(line.quantity), cancelled: Number(line.cancelled ?? 0), invoiced: Number(line.invoiced ?? 0) };
      return {
        id: line.id, product: line.productId ?? null, variant: review ? review.variant : line.variantId ?? null,
        stockLocation: review?.location,
        requestedQuantity: quantities.quantity, cancelledQuantity: quantities.cancelled, invoicedQuantity: quantities.invoiced,
        quantity: remainingSalesOrderLineQuantity(quantities), unit: line.unit,
        reserved: numberOrNull(reservationCoverage, held.reduce((sum, item) => sum + (Number(item.quantity) - Number(item.invoiced_quantity)), 0)),
        reservationEvidence: held.map(item => ({
          ...orderEvidence, record: item.id, observedAt: stamp(item.created_at), version: `held:${item.quantity}:${item.invoiced_quantity}`,
        })),
      };
    }),
    orderEvidence, coverage, observations: activeSupplement?.observations ?? [],
    stock: nativeStock?.stock ?? (stockAllowed ? activeSupplement?.stock ?? [] : []), allocationReviews: nativeStock?.reviews,
    shipments: activeSupplement?.shipments ?? [], policy: activeSupplement?.policy,
  };
  return analyze(input, nativeStock ? Math.max(now, Date.now()) : now);
}

function numberOrNull(covered: boolean, value: number) {
  return covered && Number.isFinite(value) && value >= 0 ? value : null;
}

function fingerprint(profile: OrderProfile, finding: Finding) {
  const shipment = profile.shipments.find(row => row.id === finding.subject);
  const observations = finding.proposal === "fixture_reattempt"
    ? [profile.lifecycle.address, profile.lifecycle.payment_eligibility].flatMap(state => state.evidence)
    : [];
  const evidence = [...finding.evidence, ...observations, ...(shipment ? [shipment.evidence] : []),
    ...(profile.order.policy ? [profile.order.policy.evidence] : [])]
    .map(item => [item.source, item.account, item.record, item.version, item.observedAt, item.coverage, item.trust]);
  return createHash("sha256").update(JSON.stringify([
    profile.order.revision, profile.order.coverage, finding.kind, finding.subject, finding.severity, finding.owner, finding.proposal,
    finding.message, finding.recommendation, finding.dueAt, shipment?.account, shipment?.trackingIds, shipment?.mapping, evidence,
    ...(finding.requiresOrderLineCheck === undefined ? [] : [finding.requiresOrderLineCheck]),
  ])).digest("hex");
}

async function caseCommand(actor: OperationalActor, profile: OrderProfile, command: string, item: Case | null, data: unknown) {
  const result = await db().rpc("order_ops_case_command", {
    p_business: actor.businessId, p_entity: profile.order.entity, p_actor: actor.userId, p_order: profile.order.order,
    p_order_revision: Number(profile.order.revision), p_command: command, p_case: item?.id ?? null,
    p_revision: item?.revision ?? null, p_data: data,
  });
  if (result.error) throw readFailure(result.error.message);
  return result.data as unknown;
}

export async function observeOrder(actor: OperationalActor, entity: string, order: string) {
  const profile = await orderProfile(actor, entity, order);
  await caseCommand(actor, profile, "observe", null, {
    findings: profile.findings.map(finding => ({ kind: finding.kind, subject: finding.subject, fingerprint: fingerprint(profile, finding), finding })),
    outcomes: profile.outcomes, allocationReviews: profile.order.allocationReviews,
  });
  return profile;
}

async function readCase(actor: OperationalActor, entity: string, id: string) {
  await scope(actor, entity, "sales");
  const result = await db().from("order_ops_cases").select("*").eq("id", uuid(id))
    .eq("business_id", actor.businessId).eq("entity_id", entity).maybeSingle();
  if (result.error) throw readFailure();
  if (!result.data) throw new AuthError("Case unavailable in this branch.", 404);
  return result.data as Case;
}

export async function attention(actor: OperationalActor, entity: string) {
  await scope(actor, entity, "sales");
  const rows = checked(await db().from("order_ops_cases").select("id,order_id,kind,subject,status,revision,finding,updated_at")
    .eq("business_id", actor.businessId).eq("entity_id", entity)
    .neq("status", "resolved").neq("status", "dismissed").order("updated_at", { ascending: false }).order("id").limit(50)) as Case[];
  const stockAllowed = await inventoryAllowed(actor, entity);
  const records = rows.filter(item => stockAllowed || item.finding.owner !== "inventory");
  const orders = records.length ? checked(await db().from("sales_orders").select("id,reference")
    .eq("business_id", actor.businessId).eq("company_entity_id", entity).in("id", [...new Set(records.map(row => row.order_id))])) as { id: string; reference: string }[] : [];
  const references = new Map(orders.map(row => [row.id, row.reference]));
  return {
    cases: records.filter(item => references.has(item.order_id)).map(item => ({
      id: item.id, orderId: item.order_id, orderReference: references.get(item.order_id), status: item.status, kind: item.kind,
      message: item.finding.message, owner: item.finding.owner, updatedAt: item.updated_at,
    })),
    monitoring: checked(await db().from("order_ops_monitor").select("status,mode,touched_at").eq("business_id", actor.businessId)
      .eq("entity_id", entity).maybeSingle()),
    canMonitor: ownerReview(actor),
  };
}

/** Cash links the existing order-owned refund case without creating an action. */
export async function readRefundCaseReferences(actor: OperationalActor, entity: string, orders: string[]) {
  if (!merchantAgentPilot(actor.businessId).orders || !orders.length) return [];
  try {
    await scope(actor, entity, "sales");
  } catch (error) {
    if (error instanceof AuthError && error.status === 403) return [];
    throw error;
  }
  return checked(await db().from("order_ops_cases").select("id,order_id")
    .eq("business_id", actor.businessId).eq("entity_id", entity).eq("kind", "refund_review").eq("subject", "")
    .in("order_id", [...new Set(orders)]))
    .map(({ id, order_id }) => ({ caseId: id as string, orderId: order_id as string }));
}

async function actions(caseId: string) {
  return checked(await db().from("order_ops_actions").select("*").eq("case_id", caseId)
    .order("approved_at", { ascending: false }).limit(20)) as Action[];
}

export async function caseDetail(actor: OperationalActor, entity: string, id: string) {
  const item = await readCase(actor, entity, id);
  if (item.finding.owner === "inventory" && !await inventoryAllowed(actor, entity))
    throw new AuthError("This case requires branch inventory access.", 403);
  const profile = await orderProfile(actor, entity, item.order_id);
  const available = profile.order.coverage === "available";
  const current = profile.findings.find(row => row.kind === item.kind && row.subject === item.subject);
  const actionRows = available ? await actions(item.id) : [];
  const handoff = {
    business: profile.order.business, entity, order: item.order_id,
    caseId: item.id, shipmentId: available && profile.shipments.some(row => row.id === item.subject) ? item.subject : null,
    actionId: item.kind === "refund_review" ? item.id : actionRows[0]?.id ?? item.id, executionAuthority: [] as never[],
    target: item.finding.owner === "inventory" ? "product_stock" : item.finding.owner === "cash" ? "cash_reconciliation" : "customer_assistance",
    evidence: current?.evidence ?? [],
    staffExplanation: [item.finding.message, item.finding.recommendation, ...item.finding.unknown].join(" "),
  };
  const learning = available && current?.proposal === "fixture_reattempt" ? await comparableLearning(actor, entity, item, profile) : [];
  const revisions = checked(await db().from("order_ops_history").select("revision,event,created_at").eq("case_id", item.id)
    .order("revision", { ascending: false }).limit(40));
  const visibleFinding = current ?? { ...item.finding, evidence: [], unknown: ["Current evidence for this case"], proposal: "staff_task" };
  return { case: { ...item, finding: visibleFinding, outcome: available || item.finding.owner === "inventory" ? item.outcome : null }, profile,
    handoff, learning, revisions, canReview: ownerReview(actor), canExecuteFixture: orderOpsFixturesEnabled() && available,
    actions: actionRows.map(({ id: actionId, status, receipt, approved_by }) =>
      ({ id: actionId, status, receipt, canAdvance: approved_by === actor.userId && ownerReview(actor) })) };
}

async function comparableLearning(actor: OperationalActor, entity: string, item: Case, profile: OrderProfile) {
  const shipment = profile.shipments.find(row => row.id === item.subject);
  if (!shipment?.destinationGroup || !profile.lifecycle.payment_method.value) return [];
  const candidates = checked(await db().from("order_ops_cases").select("id,order_id,subject,episode_started_at,updated_at,outcome")
    .eq("business_id", actor.businessId).eq("entity_id", entity).eq("kind", item.kind)
    .eq("status", "resolved").neq("order_id", item.order_id).order("updated_at", { ascending: false }).limit(10)) as Case[];
  const learning = [];
  for (const prior of candidates) {
    const source = await fixtureSupplement(actor.businessId, entity, prior.order_id);
    const comparable = source?.coverage === "available" && source.shipments.some(row => row.id === prior.subject &&
      row.mapping === "verified" && row.account === shipment.account && row.service === shipment.service && row.courier === shipment.courier &&
      row.destinationGroup === shipment.destinationGroup) &&
      source.observations.some(row => row.dimension === "payment_method" && row.trust === "verified" && row.value === profile.lifecycle.payment_method.value);
    if (!comparable || !prior.outcome) continue;
    const verifiedAction = (await actions(prior.id)).find(row => row.status === "verified");
    if (verifiedAction) learning.push({ caseId: prior.id, action: verifiedAction.id, observedOutcome: prior.outcome,
      minutesToResolution: Math.max(0, Math.round((Date.parse(prior.updated_at) - Date.parse(prior.episode_started_at)) / 60000)),
      note: "A prior reattempt was acknowledged and delivery was later verified for this account, service, destination group and payment method. The evidence does not establish causation." });
  }
  return learning.slice(0, 3);
}

export async function reviewCase(actor: OperationalActor, entity: string, id: string, revision: number, decision: string) {
  if (!ownerReview(actor)) throw new AuthError("Order operations review requires a manager, administrator or owner.", 403);
  const item = await readCase(actor, entity, id);
  const profile = await orderProfile(actor, entity, item.order_id);
  if (item.finding.owner === "inventory" && !await inventoryAllowed(actor, entity))
    throw new AuthError("This case requires branch inventory access.", 403);
  const current = profile.findings.find(row => row.kind === item.kind && row.subject === item.subject);
  if (decision === "approve" && (!current || item.fingerprint !== fingerprint(profile, current)))
    throw new AuthError("The recommendation changed. Recheck the order before approving.", 409);
  if (!["investigate", "approve", "dismiss", "escalate"].includes(decision) || !Number.isSafeInteger(revision))
    throw new AuthError("Choose a current case decision.", 400);
  const shipment = profile.shipments.find(row => row.id === current?.subject);
  return caseCommand(actor, profile, decision, { ...item, revision }, current ? {
    fingerprint: fingerprint(profile, current), proposal: current.proposal,
    scope: { business: actor.businessId, entity, order: item.order_id, orderRevision: profile.order.revision,
      shipment: shipment?.id ?? null, providerAccount: shipment?.account ?? null, trackingIds: shipment?.trackingIds ?? [] },
  } : {});
}

/** Fixture provider owns receipts in the isolated DB. Lookup is read-only and never submits. */
export async function advanceFixtureAction(actor: OperationalActor, entity: string, caseId: string, actionId: string) {
  if (!orderOpsFixturesEnabled() || !ownerReview(actor)) throw new AuthError("Synthetic execution is unavailable.", 403);
  const item = await readCase(actor, entity, caseId);
  const profile = await orderProfile(actor, entity, item.order_id);
  const action = (await actions(item.id)).find(row => row.id === uuid(actionId) && row.approved_by === actor.userId);
  if (!action) throw new AuthError("Action unavailable.", 404);
  if (profile.order.coverage !== "available") throw new AuthError("Current source access is required for this action.", 409);
  const pool = intelligenceLocalDB()!;
  const data = { action: action.id };
  if (action.status === "sending" || action.status === "uncertain") {
    const receipt = (await pool.query("select receipt from order_ops_fixture.receipts where action_id=$1", [action.id])).rows[0]?.receipt;
    if (receipt) return caseCommand(actor, profile, "acknowledge", item, { ...data, receipt });
    return caseCommand(actor, profile, "uncertain", item, data);
  }
  if (action.status !== "approved") return null;
  const current = profile.findings.find(row => row.kind === item.kind && row.subject === item.subject);
  const currentHash = current && fingerprint(profile, current);
  if (current?.proposal !== "fixture_reattempt" || currentHash !== action.fingerprint)
    return caseCommand(actor, profile, "stale", item, data);
  const claimed = await caseCommand(actor, profile, "send", item, { ...data, fingerprint: currentHash });
  if (!claimed) return null;
  try {
    const result = await pool.query<{ receipt: unknown; lose_response: boolean }>(
      "select * from order_ops_fixture.submit_reattempt($1,$2,$3,$4,$5)", [actor.businessId, entity, item.order_id, item.subject, action.id],
    );
    if (!result.rows[0] || result.rows[0].lose_response) return caseCommand(actor, profile, "uncertain", item, { ...data, ownCall: true });
    return caseCommand(actor, profile, "acknowledge", item, { ...data, receipt: result.rows[0].receipt });
  } catch {
    return caseCommand(actor, profile, "uncertain", item, { ...data, ownCall: true });
  }
}

async function monitorCommand(command: string, business: string | null, entity: string | null, actor: string | null,
  lease: string | null = null, at: string | null = null, id: string | null = null) {
  const result = await db().rpc("order_ops_monitor_command", {
    p_command: command, p_business: business, p_entity: entity, p_actor: actor, p_lease: lease, p_at: at, p_id: id,
  });
  if (result.error) throw readFailure(result.error.message);
  return result.data;
}

export async function queueDueReconciliation(intervalMinutes: number) {
  if (!configuredPilot().orders) throw new AuthError("Agent unavailable.", 404);
  if (!intelligenceLocalDB() || !Number.isInteger(intervalMinutes) || intervalMinutes < 1)
    throw new Error("Local reconciliation requires a positive review interval.");
  const cutoff = new Date(Date.now() - intervalMinutes * 60_000).toISOString();
  return monitorCommand("periodic", null, null, null, null, cutoff);
}

export async function queueMonitoring(actor: OperationalActor, entity: string, mode: "full" | "incremental") {
  requirePilot("orders", actor.businessId);
  if (!ownerReview(actor)) throw new AuthError("Monitoring requires a manager, administrator or owner.", 403);
  await scope(actor, entity, "sales");
  await monitorCommand(mode, actor.businessId, entity, actor.userId);
}

async function currentMonitorActor(job: Monitor, provided?: OperationalActor): Promise<OperationalActor> {
  const profile = checked(await db().from("user_profiles").select("role").eq("user_id", job.actor_id)
    .eq("business_id", job.business_id).maybeSingle()) as { role: OperationalActor["role"] } | null;
  const group = provided?.businessGroupId ?? (checked(await db().from("business_groups").select("id")
    .eq("auth_business_id", job.business_id).maybeSingle()) as { id: string } | null)?.id ?? job.business_id;
  if (!profile) throw new AuthError("Monitoring authority was revoked.", 403);
  const actor = { userId: job.actor_id, businessId: job.business_id, businessGroupId: group, role: profile.role, isDemo: false };
  if (!ownerReview(actor)) throw new AuthError("Monitoring authority was revoked.", 403);
  await scope(actor, job.entity_id, "sales");
  return actor;
}

export async function monitorOnce(provided?: OperationalActor, entity?: string, beforeAdvance?: () => Promise<void>) {
  if (!configuredPilot().orders) throw new AuthError("Agent unavailable.", 404);
  if (!provided && !intelligenceLocalDB()) throw new AuthError("A scoped actor is required.", 403);
  if (provided) {
    requirePilot("orders", provided.businessId);
    if (!entity || !ownerReview(provided)) throw new AuthError("Monitoring requires branch review access.", 403);
    await scope(provided, entity, "sales");
  }
  const job = await monitorCommand("claim", provided?.businessId ?? null, entity ?? null, null) as Monitor | null;
  if (!job) return { processed: 0, status: "idle" };
  requirePilot("orders", job.business_id);
  const command = (name: string, at?: string, id?: string) =>
    monitorCommand(name, job.business_id, job.entity_id, job.actor_id, job.lease_id, at, id);
  try {
    const actor = await currentMonitorActor(job, provided);
    const page = await command("page") as { id: string; updated_at: string }[];
    for (const row of page) {
      const current = await currentMonitorActor(job, actor);
      await observeOrder(current, job.entity_id, row.id);
    }
    if (beforeAdvance) await beforeAdvance();
    const last = page.at(-1);
    if (page.length === 25 && last) await command("advance", last.updated_at, last.id);
    else await command("completed");
    return { processed: page.length, status: page.length === 25 ? "pending" : "completed" };
  } catch (error) {
    if (!(error instanceof AuthError) || error.status !== 403) throw error;
    await command("denied");
    return { processed: 0, status: "denied" };
  }
}
