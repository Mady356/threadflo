import assert from "node:assert/strict";
import { closeIntelligenceDB, intelligenceLocalDB } from "../lib/server/intelligence-database";
import { advanceFixtureAction, attention, caseDetail, monitorOnce, observeOrder, orderProfile, queueDueReconciliation, queueMonitoring, reviewCase } from "../lib/server/order-operations";
import { analyze } from "../lib/intelligence/order-operations/profile";
import { comparable, conflict, deliverFailedOrder, entity, failed, fixtureEvidence, foreign, noEvidence, normal,
  otherEntity, owner, returned, salesperson, seedOrders, shortage, updateFixture } from "./order-operations-fixture";

async function main() {
  const db = intelligenceLocalDB();
  if (!db || process.env.THREADFLO_ORDER_OPERATIONS_FIXTURES !== "1") throw Error("Use isolated Order Operations fixtures.");
  const browserSeedOnly = process.argv.includes("--seed-only");
  await seedOrders(db, browserSeedOnly ? 0 : 22);
  if (browserSeedOnly) return;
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

  const stock = await select(shortage, "stock_blocked");
  assert.equal(stock.case.finding.severity, "blocker");
  assert.equal(stock.handoff.target, "product_stock");
  assert.deepEqual(stock.handoff.executionAuthority, []);
  assert.equal(stock.profile.inventory[0].incoming?.[0].quantity, 2);
  await assert.rejects(caseDetail(salesperson, entity, stock.case.id), { status: 403 });
  const changed = await fixtureEvidence(reopened, shortage);
  changed.stock[0].conflicts = ["existing_reservation_conflict"];
  await updateFixture(reopened, shortage, changed);
  assert.equal((await observeOrder(owner, entity, shortage)).inventory[0].state, "conflict");
  console.log("PASS C exact Product & Stock contract, shortage and reservation-conflict handoff");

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
