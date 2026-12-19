import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { closeIntelligenceDB, intelligenceLocalDB } from "../lib/server/intelligence-database";
import { advanceFixtureAction, attention, caseDetail, monitorOnce, observeOrder, orderProfile, queueDueReconciliation, queueMonitoring, reviewCase } from "../lib/server/order-operations";
import { analyze } from "../lib/intelligence/order-operations/profile";
import { comparable, conflict, deliverFailedOrder, entity, failed, fixtureEvidence, foreign, noEvidence, normal,
  otherEntity, owner, returned, salesperson, seedOrders, shortage, updateFixture } from "./order-operations-fixture";

async function main() {
  const db = intelligenceLocalDB();
  if (!db || process.env.THREADFLO_ORDER_OPERATIONS_FIXTURES !== "1") throw Error("Use isolated Order Operations fixtures.");
  const browserSeedOnly = process.argv.includes("--seed-only");
  process.env.THREADFLO_AGENT_PILOT_BUSINESS_ID = owner.businessId;
  process.env.THREADFLO_PRODUCT_STOCK_PILOT = "1";
  process.env.THREADFLO_ORDER_OPERATIONS_PILOT = "1";
  await seedOrders(db, browserSeedOnly ? 0 : 22);
  if (browserSeedOnly) return;
  const shortageFixture = await fixtureEvidence(db, shortage);
  const initialStock = shortageFixture.stock[0];
  await updateFixture(db, shortage, { ...shortageFixture, stock: [{
    ...initialStock, metrics: { available: { ...initialStock.metrics.available, value: 4 } },
  }] });
  const select = async (order: string, kind: string) => {
    const rows = (await attention(owner, entity)).cases;
    const selected = rows.find(item => item.orderId === order && item.kind === kind);
    assert.ok(selected, `Missing ${kind} on ${order}`);
    return caseDetail(owner, entity, selected.id);
  };
  const observed = await observeOrder(owner, entity, normal);
  assert.equal(observed.findings.length, 0);
  assert.equal(observed.shipments.length, 2);
  assert.equal(observed.shipments[0].lifecycle.handover.value, "handed_over");
  assert.equal(observed.shipments[1].lifecycle.delivery.value, "delivered");
  assert.equal(observed.lifecycle.payment.value, "captured");
  assert.equal(observed.inventory[0].state, "available");
  assert.doesNotMatch(JSON.stringify(observed), /PRIVATE|9876543210/);
  assert.equal((await orderProfile(owner, entity, noEvidence)).order.acceptedAt, null);

  const replay = structuredClone(observed.order);
  const target = replay.shipments[1];
  const delivered = target.observations.find(row => row.dimension === "delivery")!;
  target.observations.unshift({ ...delivered, value: "failed_attempt", record: "older-event",
    observedAt: new Date(Date.parse(delivered.observedAt) - 86_400_000).toISOString() });
  target.observations.push(delivered, delivered);
  const replayed = analyze(replay, Date.now());
  assert.equal(replayed.shipments[1].lifecycle.delivery.value, "delivered");
  assert.equal(replayed.shipments[1].lifecycle.delivery.evidence.length, 2);
  const stale = structuredClone(observed.order);
  const tracking = stale.shipments[0].observations.find(row => row.dimension === "tracking")!;
  tracking.observedAt = new Date(Date.now() - 48 * 3600_000).toISOString();
  assert.ok(analyze(stale, Date.now()).findings.some(item => item.kind === "tracking_stale"));
  delete stale.policy;
  assert.ok(analyze(stale, Date.now()).findings.every(item => item.kind !== "tracking_stale"));
  console.log("PASS A normal prepaid multi-shipment order, duplicate/out-of-order and reviewed tracking interval");

  await assert.rejects(orderProfile(foreign, entity, normal), { status: 403 });
  await assert.rejects(orderProfile(owner, otherEntity, normal), { status: 404 });
  assert.equal((await orderProfile(salesperson, entity, normal)).inventory[0].state, "unknown");
  const grants = await db.connect();
  try {
    await grants.query("begin");
    await grants.query("set local role authenticated");
    await assert.rejects(grants.query("select * from order_ops_cases"), { code: "42501" });
  } finally { await grants.query("rollback"); grants.release(); }
  console.log("PASS tenant, branch, Inventory domain and SQL access boundaries");

  await queueMonitoring(owner, entity, "full");
  const job = (await Promise.allSettled([
    monitorOnce(owner, entity, async () => { throw Error("worker stopped before checkpoint"); }),
    monitorOnce(owner, entity, async () => { throw Error("worker stopped before checkpoint"); }),
  ]));
  assert.equal(job.filter(result => result.status === "rejected").length, 1);
  assert.equal(job.filter(result => result.status === "fulfilled" && result.value.status === "idle").length, 1);
  await db.query("update order_ops_monitor set lease_until=now()-interval '1 second' where entity_id=$1", [entity]);
  const batch = await monitorOnce(owner, entity);
  assert.deepEqual(batch, { processed: 25, status: "pending" });
  assert.deepEqual(await monitorOnce(owner, entity), { processed: 4, status: "completed" });
  await queueMonitoring(owner, entity, "incremental");
  assert.deepEqual(await monitorOnce(owner, entity), { processed: 0, status: "completed" });
  await db.query("update sales_orders set updated_at=clock_timestamp() where id=$1", [normal]);
  await queueMonitoring(owner, entity, "incremental");
  assert.deepEqual(await monitorOnce(owner, entity), { processed: 1, status: "completed" });
  await queueMonitoring(owner, entity, "full");
  await db.query("update user_profiles set role='sales' where user_id=$1", [owner.userId]);
  assert.deepEqual(await monitorOnce(owner, entity), { processed: 0, status: "denied" });
  await db.query("update user_profiles set role='owner' where user_id=$1", [owner.userId]);
  await queueMonitoring(owner, entity, "incremental");
  await monitorOnce(owner, entity);
  await db.query("update order_ops_monitor set touched_at=now()-interval '10 minutes' where entity_id=$1", [entity]);
  await queueDueReconciliation(5);
  assert.deepEqual(await monitorOnce(owner, entity), { processed: 25, status: "pending" });
  assert.deepEqual(await monitorOnce(owner, entity), { processed: 4, status: "completed" });
  console.log("PASS leased monitor, concurrent claim, restart, keyset pagination, incremental and revoked actor");

  let delivery = await select(failed, "failed_delivery");
  assert.equal(delivery.revisions.length, 1);
  assert.match(JSON.stringify(delivery.case.finding.evidence), /as reported by the carrier/);
  assert.equal(delivery.case.finding.proposal, "fixture_reattempt");
  const cid = delivery.case.id;
  await assert.rejects(reviewCase(salesperson, entity, cid, delivery.case.revision, "investigate"), { status: 403 });
  await reviewCase(owner, entity, cid, delivery.case.revision, "investigate");
  delivery = await caseDetail(owner, entity, cid);
  await assert.rejects(reviewCase(owner, entity, cid, delivery.case.revision - 1, "approve"), { status: 409 });
  const approval = await reviewCase(owner, entity, cid, delivery.case.revision, "approve") as { actionId: string };
  await Promise.all([advanceFixtureAction(owner, entity, cid, approval.actionId), advanceFixtureAction(owner, entity, cid, approval.actionId)]);
  delivery = await caseDetail(owner, entity, cid);
  if (delivery.case.status !== "action_acknowledged") assert.equal(delivery.case.status, "outcome_uncertain");
  // A separately invoked worker recovers from the committed provider receipt. It cannot submit twice.
  await closeIntelligenceDB();
  await advanceFixtureAction(owner, entity, cid, approval.actionId);
  await advanceFixtureAction(owner, entity, cid, approval.actionId);
  const reopened = intelligenceLocalDB()!;
  assert.equal((await reopened.query("select count(*)::int as n from order_ops_fixture.receipts where action_id=$1", [approval.actionId])).rows[0].n, 1);
  delivery = await caseDetail(owner, entity, cid);
  assert.equal(delivery.case.status, "action_acknowledged");
  assert.equal(delivery.case.outcome, null);
  await deliverFailedOrder(reopened);
  await observeOrder(owner, entity, failed);
  delivery = await caseDetail(owner, entity, cid);
  assert.equal(delivery.case.status, "resolved");
  assert.equal(delivery.case.outcome?.record, "fixture-proof-of-delivery");
  assert.equal(delivery.actions[0].status, "verified");
  const next = await select(comparable, "failed_delivery");
  assert.equal(next.learning[0].caseId, cid);
  assert.equal(next.learning[0].action, approval.actionId);
  console.log("PASS B and learning, one persisted provider receipt and separate verified delivery");

  const stockProfile = await orderProfile(owner, entity, shortage);
  const stockLine = stockProfile.inventory[0].line;
  const lot = randomUUID();
  const reservation = randomUUID();
  await reopened.query("insert into products(id,title,status,business_group_id,current_entity_id) values($1,'Fixture inventory','active',$2,$3)",
    [stockLine.product, owner.businessGroupId, entity]);
  await reopened.query("insert into inventory_locations(id,name,business_group_id,company_entity_id) values($1,'Fixture fulfillment location',$2,$3)",
    [stockProfile.order.location, owner.businessGroupId, entity]);
  await reopened.query("insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status) values($1,$2,1,$3,$4,'reserved')",
    [lot, stockLine.product, entity, stockProfile.order.location]);
  await reopened.query(`insert into sales_order_reservations(id,business_id,company_entity_id,order_id,line_id,stock_id,quantity,source_snapshot,created_by)
    values($1,$2,$3,$4,$5,$6,2,'{}',$7)`, [reservation, owner.businessId, entity, shortage, stockLine.id, lot, owner.userId]);
  const runStockMonitor = async () => {
    await queueMonitoring(owner, entity, "full");
    assert.deepEqual(await monitorOnce(owner, entity), { processed: 25, status: "pending" });
    assert.deepEqual(await monitorOnce(owner, entity), { processed: 4, status: "completed" });
  };
  const changed = shortageFixture;
  const checkedAt = Date.now() - 2000;
  const snapshot = changed.stock[0];
  snapshot.orderLineId = stockLine.id;
  snapshot.conflicts = ["Held reservation records 2 pieces; the allocated lot has 1."];
  snapshot.evidence = { ...snapshot.evidence, version: "verified-mismatch", observedAt: new Date(checkedAt).toISOString(),
    retrievedAt: new Date(checkedAt + 1500).toISOString() };
  await updateFixture(reopened, shortage, changed);
  await runStockMonitor();
  const mismatched = await select(shortage, "stock_blocked");
  assert.equal(mismatched.case.revision, 1);
  assert.deepEqual(mismatched.revisions.map((revision: { event: string }) => revision.event), ["detected"]);
  assert.equal(mismatched.case.finding.severity, "blocker");
  assert.equal(mismatched.handoff.target, "product_stock");
  assert.deepEqual(mismatched.handoff.executionAuthority, []);
  assert.equal(mismatched.profile.inventory[0].incoming?.[0].quantity, 2);
  await assert.rejects(caseDetail(salesperson, entity, mismatched.case.id), { status: 403 });
  const reconcileStock = async () => {
    await runStockMonitor();
    return caseDetail(owner, entity, mismatched.case.id);
  };
  assert.equal(mismatched.case.status, "open");
  assert.equal(mismatched.case.outcome, null);
  assert.equal(mismatched.case.subject, stockLine.id);
  assert.equal(mismatched.case.finding.evidence[0].version, "verified-mismatch");
  assert.equal(mismatched.case.finding.requiresOrderLineCheck, true);
  assert.deepEqual(mismatched.profile.inventory.map(({ line, state }) => [line.requestedQuantity, line.quantity, line.reserved, state]), [[2, 2, 2, "conflict"]]);
  const differentLine = { ...mismatched.profile.inventory[0].line, id: randomUUID() };
  assert.equal(analyze({ ...mismatched.profile.order, lines: [differentLine] }, Date.now()).inventory[0].state, "reserved");

  await updateFixture(reopened, shortage, { ...changed, stock: [] });
  assert.equal((await reconcileStock()).case.status, "open", "a missing recheck cannot clear the verified conflict");
  const productWide = {
    ...snapshot, orderLineId: undefined, conflicts: [],
    metrics: { available: { ...snapshot.metrics.available, value: 6 } },
    evidence: { ...snapshot.evidence, record: "product-wide-availability", version: "six-available",
      observedAt: new Date(checkedAt + 500).toISOString() },
  };
  await updateFixture(reopened, shortage, { ...changed, stock: [productWide] });
  const unchecked = await reconcileStock();
  assert.equal(unchecked.case.id, mismatched.case.id);
  assert.equal(unchecked.case.revision, mismatched.case.revision);
  assert.equal(unchecked.case.status, "open", "product-wide availability does not verify the affected allocation");
  assert.equal(unchecked.case.outcome, null);
  assert.ok(unchecked.revisions.every((revision: { event: string }) => revision.event !== "outcome_verified"));

  // A later shortage finding can replace the current card, but the allocation
  // requirement belongs to the whole unresolved episode.
  const emptyProduct = {
    ...productWide, metrics: { available: { ...productWide.metrics.available, value: 0 } },
    evidence: { ...productWide.evidence, version: "zero-available", observedAt: new Date(checkedAt + 250).toISOString() },
  };
  await reopened.query("update sales_order_reservations set status='released' where id=$1", [reservation]);
  await updateFixture(reopened, shortage, { ...changed, stock: [emptyProduct] });
  assert.equal((await reconcileStock()).case.finding.message, "Required stock is unavailable.");
  await reopened.query("update sales_order_reservations set status='held' where id=$1", [reservation]);
  await updateFixture(reopened, shortage, { ...changed, stock: [productWide] });
  const afterShortage = await reconcileStock();
  assert.equal(afterShortage.case.status, "open");
  assert.equal(afterShortage.case.outcome, null);
  assert.ok(afterShortage.revisions.every((revision: { event: string }) => revision.event !== "outcome_verified"));

  const consistentEvidence = { ...snapshot.evidence, version: "allocation-corrected", observedAt: new Date(checkedAt + 1000).toISOString() };
  await updateFixture(reopened, shortage, { ...changed, stock: [{ ...snapshot, conflicts: [], evidence: {
    ...consistentEvidence, freshUntil: consistentEvidence.observedAt,
  } }] });
  assert.equal((await reconcileStock()).case.status, "open", "an expired recheck cannot clear the verified conflict");
  await updateFixture(reopened, shortage, { ...changed, stock: [{ ...snapshot, conflicts: [], evidence: {
    ...consistentEvidence, observedAt: new Date(checkedAt - 1000).toISOString(),
  } }] });
  assert.equal((await reconcileStock()).case.status, "open", "a recheck older than the conflict cannot clear it");
  await reopened.query("update inventory_units set quantity=2 where id=$1", [lot]);
  await updateFixture(reopened, shortage, { ...changed, stock: [{ ...snapshot, conflicts: [], evidence: consistentEvidence }] });
  const corrected = await reconcileStock();
  assert.equal(corrected.case.status, "resolved");
  assert.equal(corrected.case.outcome?.version, "allocation-corrected");
  assert.equal(corrected.profile.inventory[0].state, "reserved");
  assert.equal(corrected.revisions.filter((revision: { event: string }) => revision.event === "outcome_verified").length, 1);
  assert.equal((await reconcileStock()).case.revision, corrected.case.revision, "repeated correction does not record another resolution");

  const ordinaryOrder = { ...changed, commerceId: undefined, observations: [] };
  await updateFixture(reopened, noEvidence, { ...ordinaryOrder, stock: [emptyProduct] });
  await runStockMonitor();
  const ordinary = await select(noEvidence, "stock_blocked");
  assert.equal(ordinary.case.status, "open");
  await updateFixture(reopened, noEvidence, { ...ordinaryOrder, stock: [productWide] });
  await runStockMonitor();
  const replenished = await caseDetail(owner, entity, ordinary.case.id);
  assert.equal(replenished.case.status, "resolved");
  assert.equal(replenished.case.outcome?.version, "six-available");


  await reopened.query(`update sales_orders set document=jsonb_set(document,'{lines,0,invoiced}','1'),revision=revision+1,updated_at=clock_timestamp() where id=$1`, [shortage]);
  await reopened.query("update sales_order_reservations set invoiced_quantity=1 where id=$1", [reservation]);
  await reopened.query("update inventory_units set quantity=1 where id=$1", [lot]);
  const sales = (await reopened.query(
    "select sales_v2_order_fulfilment($1,$2,$3,$4,$5) as fulfillment",
    [owner.businessId, owner.businessGroupId, entity, owner.userId, shortage],
  )).rows[0].fulfillment;
  assert.equal(sales.reservations.find((row: { id: string }) => row.id === reservation)?.quantity, 1);
  const partial = (await orderProfile(owner, entity, shortage)).inventory[0];
  assert.deepEqual([partial.line.requestedQuantity, partial.line.invoicedQuantity, partial.line.quantity, partial.line.reserved, partial.state],
    [2, 1, 1, 1, "reserved"]);
  await reopened.query(`update sales_orders set document=jsonb_set(document,'{lines,0,cancelled}','1'),revision=revision+1,updated_at=clock_timestamp() where id=$1`, [shortage]);
  await reopened.query("update sales_order_reservations set status='released' where id=$1", [reservation]);
  const cancelledRemainder = (await orderProfile(owner, entity, shortage)).inventory[0];
  assert.deepEqual([cancelledRemainder.line.quantity, cancelledRemainder.line.reserved, cancelledRemainder.state], [0, 0, "no_demand"]);
  console.log("PASS C monitor requires exact-line proof after a verified conflict; product-wide replenishment resolves ordinary shortages; Sales balances agree");

  const refund = await select(returned, "refund_review");
  assert.equal(refund.profile.shipments[0].lifecycle.physical_return.value, "received");
  assert.equal(refund.profile.shipments[0].lifecycle.inspection.value, "pending");
  assert.equal(refund.profile.shipments[0].lifecycle.inventory_disposition.value, "undecided");
  assert.equal(refund.profile.lifecycle.settlement.value, "outstanding");
  assert.equal(refund.handoff.target, "cash_reconciliation");
  await reviewCase(owner, entity, refund.case.id, refund.case.revision, "investigate");
  const review = await caseDetail(owner, entity, refund.case.id);
  await reviewCase(owner, entity, review.case.id, review.case.revision, "approve");
  assert.equal((await caseDetail(owner, entity, review.case.id)).case.status, "staff_follow_up");
  assert.equal((await reopened.query("select count(*)::int as n from order_ops_fixture.receipts")).rows[0].n, 1);
  console.log("PASS D COD, physical receipt, inspection, inventory disposition and separate refund staff task");

  const uncertain = await select(conflict, "tracking_conflict");
  assert.equal(uncertain.profile.shipments[0].lifecycle.delivery.conflict, true);
  assert.equal(uncertain.case.finding.proposal, "staff_task");
  const revoked = await fixtureEvidence(reopened, conflict);
  revoked.coverage = "revoked";
  await updateFixture(reopened, conflict, revoked);
  await observeOrder(owner, entity, conflict);
  const later = await caseDetail(owner, entity, uncertain.case.id);
  assert.equal(later.case.status, "open");
  assert.equal(later.case.outcome, null);
  assert.deepEqual(later.profile.shipments, []);
  assert.doesNotMatch(JSON.stringify(later), /carrier-disagreement|Customer unavailable/);
  await reviewCase(owner, entity, next.case.id, next.case.revision, "investigate");
  const pending = await caseDetail(owner, entity, next.case.id);
  const nextAction = await reviewCase(owner, entity, next.case.id, pending.case.revision, "approve") as { actionId: string };
  await reopened.query("update sales_orders set revision=revision+1,status='cancelled',updated_at=clock_timestamp() where id=$1", [comparable]);
  const cancellation = await observeOrder(owner, entity, comparable);
  assert.ok(cancellation.findings.some(row => row.kind === "cancellation"));
  await advanceFixtureAction(owner, entity, pending.case.id, nextAction.actionId);
  assert.ok((await caseDetail(owner, entity, pending.case.id)).actions.some(action => action.status === "superseded"));
  assert.equal((await reopened.query("select count(*)::int as n from order_ops_fixture.receipts")).rows[0].n, 1);
  console.log("PASS E conflict and revoked source abstention, stale approval after cancellation");
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(closeIntelligenceDB);
