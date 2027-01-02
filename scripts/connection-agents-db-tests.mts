/**
 * The store behind the agents on a shop's connections, on a throwaway Postgres cluster with every migration applied.
 * Made-up parcels and payments only. What is known is never replaced by nothing; nothing is kept after a disconnect.
 *
 *   PATH=/usr/lib/postgresql/16/bin:$PATH node --import tsx scripts/connection-agents-db-tests.mts
 */
import assert from "node:assert/strict";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./security-pg17-harness";

const cluster = await startCluster("threadflo_connection_agents");
if (typeof cluster === "string") { console.log("SKIP " + cluster); process.exit(2); }
const db = cluster.client;
const q = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as T[];
const one = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await q<T>(sql, params))[0];
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, A = uuid(1), B = uuid(2), user = uuid(5);
let passed = 0;
const check = async (name: string, run: () => Promise<void>) => { await run(); passed += 1; console.log("ok - " + name); };
const refused = (promise: Promise<unknown>, message: RegExp) => assert.rejects(promise, message);
const record = (business: string, provider: string, account: string, at: string, source: string, parcels: object[]) =>
  one<{ n: number }>("select record_courier_parcels($1,$2,$3,$4,$5,$6::jsonb) as n", [business, provider, account, at, source, JSON.stringify(parcels)]);
const parcel = (ref = "p1") => one("select * from courier_parcels where business_id=$1 and parcel_ref=$2", [A, ref]);

try {
  await db.query(PLATFORM);
  for (const file of await migrationFiles(true)) await db.query(await migrationText(file));
  await q("insert into businesses(id,name) values ($1,'Synthetic caps'),($2,'Other shop')", [A, B]);
  const scope: Record<string, string> = { shopify: "{read_products,read_orders}", razorpay: "{read_only}" };
  const connect = (business: string, provider: string, account: string) => q("insert into provider_connections(business_id,provider,account_id,access_ciphertext,granted_scope) values ($1,$2,$3,'v1:x',$4)", [business, provider, account, scope[provider] ?? "{unscoped_token}"]);
  await connect(A, "shiprocket", "1234567"); await connect(A, "delhivery", "Example Caps"); await connect(A, "razorpay", "acc_Made1Up"); await connect(A, "shopify", "example-caps.myshopify.com"); await connect(B, "shiprocket", "7654321");

  await check("nothing is stored for a connection that is not there, or for another account", async () => {
    await refused(record(A, "shiprocket", "9999999", "2026-12-20T05:00:00Z", "read", [{ ref: "p1" }]), /provider_not_connected/);
    await refused(record(uuid(3), "shiprocket", "1234567", "2026-12-20T05:00:00Z", "read", [{ ref: "p1" }]), /provider_not_connected/);
    await refused(record(A, "shiprocket", "", "2026-12-20T05:00:00Z", "read", []), /courier_parcels_invalid/);
    await refused(record(A, "shiprocket", "1234567", "2026-12-20T05:00:00Z", "read", { not: "a list" } as any), /courier_parcels_invalid/);
    assert.equal((await one("select count(*)::int n from courier_parcels")).n, 0);
  });

  await check("a read, a push and a file each add what they know and take nothing away", async () => {
    await record(A, "shiprocket", "1234567", "2026-12-20T05:00:00Z", "read", [{ ref: "p1", waybill: "W1", courier: "Delhivery", orderRef: "#1029", cashOnDelivery: true, collect: 1498, state: "picked_up", stateAt: "2026-12-20T04:00:00Z",
      bookedAt: "2026-12-19T05:00:00Z", pickedUpAt: "2026-12-20T04:00:00Z", freight: 70, cashFee: 20, chargedGrams: 500, enteredGrams: 500, risk: "low", tries: 0 }, { ref: "" }, { waybill: "no ref" }]);
    assert.equal((await one("select count(*)::int n from courier_parcels")).n, 1, "a parcel with no id of its own is not stored");
    // The courier pushes where it is. It knows nothing of the money.
    await record(A, "shiprocket", "1234567", "2026-12-21T09:00:00Z", "push", [{ ref: "p1", state: "failed", stateAt: "2026-12-21T08:00:00Z", stateWords: "Undelivered", failureReason: "Customer not available", tries: 1, lastScanAt: "2026-12-21T08:00:00Z" }]);
    let row = await parcel();
    assert.deepEqual([row.state, row.failure_reason, row.tries, Number(row.freight), Number(row.cash_fee), row.order_ref, row.risk, row.source], ["failed", "Customer not available", 1, 70, 20, "#1029", "low", "push"]);
    // An older push arrives late: where the parcel is does not go backwards, and the count of tries does not fall.
    await record(A, "shiprocket", "1234567", "2026-12-21T09:05:00Z", "push", [{ ref: "p1", state: "moving", stateAt: "2026-12-20T20:00:00Z", tries: 0, lastScanAt: "2026-12-20T20:00:00Z" }]);
    row = await parcel();
    assert.deepEqual([row.state, row.failure_reason, row.tries, row.last_scan_at.toISOString()], ["failed", "Customer not available", 1, "2026-12-21T08:00:00.000Z"]);
    await record(A, "shiprocket", "1234567", "2026-12-22T09:00:00Z", "push", [{ ref: "p1", state: "delivered", stateAt: "2026-12-22T08:00:00Z", deliveredAt: "2026-12-22T08:00:00Z", tries: 2 }]);
    row = await parcel();
    assert.deepEqual([row.state, row.failure_reason, row.tries, row.delivered_at.toISOString(), row.picked_up_at.toISOString()], ["delivered", null, 2, "2026-12-22T08:00:00.000Z", "2026-12-20T04:00:00.000Z"], "the old reason goes with the old state");
    // A payout file knows only that it was paid.
    await record(A, "shiprocket", "1234567", "2026-12-30T09:00:00Z", "file", [{ ref: "p1", payoutState: "paid", payoutAt: "2026-12-28T05:00:00Z", payoutReference: "UTR4471", payoutAmount: 1498 }]);
    row = await parcel();
    assert.deepEqual([row.state, row.payout_state, row.payout_reference, Number(row.payout_amount), Number(row.collect)], ["delivered", "paid", "UTR4471", 1498, 1498], "a file that does not say where the parcel is leaves that alone");
    await record(A, "shiprocket", "1234567", "2026-12-31T09:00:00Z", "read", [{ ref: "p1", state: "delivered", stateAt: "2026-12-22T08:00:00Z", payoutState: "due" }]);
    assert.equal((await parcel()).payout_state, "paid", "once paid, a poorer answer does not make it due again");
    assert.equal((await parcel()).observed_at.toISOString(), "2026-12-31T09:00:00.000Z");
  });

  await check("the list of weight differences keeps only what the courier still lists", async () => {
    const weights = (at: string, rows: object[], complete: boolean) => q("select record_courier_weight_differences($1,'shiprocket','1234567',$2,$3::jsonb,$4)", [A, at, JSON.stringify(rows), complete]);
    await weights("2026-12-24T05:00:00Z", [{ ref: "p1", orderRef: "#1029", chargedGrams: 1500, enteredGrams: 500, extra: 138, state: "open" }, { ref: "p2", chargedGrams: 1000, enteredGrams: 500, extra: 69 }, { ref: "p3" }], true);
    assert.equal((await one("select count(*)::int n from courier_weight_differences")).n, 2, "a row with no charged weight is not a difference");
    await weights("2026-12-25T05:00:00Z", [{ ref: "p1", chargedGrams: 1500, state: "accepted" }], false);
    assert.equal((await one("select count(*)::int n from courier_weight_differences")).n, 2, "half a list removes nothing");
    await weights("2026-12-25T05:00:00Z", [], true);
    const left = await q("select parcel_ref, state, entered_grams, extra from courier_weight_differences");
    assert.deepEqual(left.map(r => [r.parcel_ref, r.state, r.entered_grams, Number(r.extra)]), [["p1", "accepted", 500, 138]]);
  });

  await check("a payment keeps what the settlement list said when the payment list is read again", async () => {
    const lines = (at: string, rows: object[], account = "acc_Made1Up") => q("select record_gateway_lines($1,$2,$3,$4::jsonb)", [A, account, at, JSON.stringify(rows)]);
    await lines("2026-12-20T05:00:00Z", [{ ref: "pay_1", kind: "payment", orderRef: "1029", amount: 1498, method: "upi", state: "captured", happenedAt: "2026-12-18T09:00:00Z" }]);
    await lines("2026-12-21T05:00:00Z", [{ ref: "pay_1", kind: "payment", amount: 1498, fee: 30, tax: 5.4, state: "captured", happenedAt: "2026-12-18T09:00:00Z", settlementRef: "setl_1", settledAt: "2026-12-20T05:00:00Z", bankReference: "UTR8810" }]);
    await lines("2026-12-22T05:00:00Z", [{ ref: "pay_1", kind: "payment", orderRef: "1029", amount: 1498, method: "upi", state: "captured", happenedAt: "2026-12-18T09:00:00Z" },
      { ref: "disp_1", kind: "dispute", paymentRef: "pay_1", amount: 1498, state: "open", happenedAt: "2026-12-22T01:00:00Z", answerBy: "2027-01-06T18:29:00Z", reason: "Goods not received" }]);
    const pay = await one("select * from gateway_lines where line_ref='pay_1'");
    assert.deepEqual([pay.order_ref, pay.method, Number(pay.fee), pay.settlement_ref, pay.bank_reference], ["1029", "upi", 30, "setl_1", "UTR8810"]);
    await lines("2026-12-19T05:00:00Z", [{ ref: "pay_1", kind: "payment", amount: 1, state: "failed", happenedAt: "2026-12-18T09:00:00Z" }]);
    assert.equal((await one("select state from gateway_lines where line_ref='pay_1'")).state, "captured", "an older read never replaces a newer one");
    await refused(lines("2026-12-22T05:00:00Z", [{ ref: "pay_2", kind: "payment", amount: 1, state: "captured", happenedAt: "2026-12-18T09:00:00Z" }], "acc_Other"), /provider_not_connected/);
  });

  await check("an owner's switch keeps the shop's numbers until they are changed", async () => {
    const set = (key: string, on: boolean, settings: object | null) => q("select set_connection_agent($1,$2,$3,$4,$5::jsonb)", [A, user, key, on, settings === null ? null : JSON.stringify(settings)]);
    assert.deepEqual((await one("select connection_agent_switches_of($1) as s", [A])).s, {});
    await set("parcels-not-moving", true, { scanDays: 5 });
    await set("parcels-not-moving", false, null);
    await set("cash-owed", true, null);
    assert.deepEqual((await one("select connection_agent_switches_of($1) as s", [A])).s, { "parcels-not-moving": { on: false, settings: { scanDays: 5 } }, "cash-owed": { on: true, settings: {} } });
    assert.deepEqual((await one("select connection_agent_switches_of($1) as s", [B])).s, {}, "another business's switches are its own");
    await refused(set("Not A Key", true, null), /connection_agent_switches_agent_key_check/);
    await refused(set("cash-owed", true, [] as any), /connection_agent_invalid/);
  });

  await check("a sent order keeps its tracking numbers, and an older reader that sends none still works", async () => {
    const orders = (rows: object[], at: string) => q("select record_channel_orders($1,'example-caps.myshopify.com',$2,$3::jsonb)", [A, at, JSON.stringify(rows)]);
    const base = { id: "gid://shopify/Order/1", name: "#1044", placedAt: "2026-12-30T05:00:00Z", updatedAt: "2026-12-30T06:00:00Z", cancelledAt: null, isTest: false, financialStatus: "PAID", fulfilmentStatus: "FULFILLED", currency: "INR", total: 749, outstanding: 0, paymentMethods: [], lines: [], linesComplete: true };
    await orders([base], "2026-12-30T06:05:00Z");
    assert.deepEqual((await one("select tracking from channel_orders where order_name='#1044'")).tracking, []);
    await orders([{ ...base, updatedAt: "2026-12-30T07:00:00Z", tracking: [{ number: "12345678901234", company: "Delhivery", at: "2026-12-30T06:30:00Z" }] }], "2026-12-30T07:05:00Z");
    assert.deepEqual((await one("select tracking from channel_orders where order_name='#1044'")).tracking, [{ number: "12345678901234", company: "Delhivery", at: "2026-12-30T06:30:00Z" }]);
  });

  await check("nobody but the server can read or write any of it", async () => {
    for (const role of ["anon", "authenticated"]) for (const table of ["connection_agent_switches", "courier_parcels", "courier_weight_differences", "gateway_lines"]) {
      await db.query(`set role ${role}`);
      try { await refused(db.query(`select 1 from public.${table} limit 1`), /permission denied/); await refused(db.query(`select public.forget_courier('${A}','shiprocket')`), /permission denied/); }
      finally { await db.query("reset role"); }
    }
  });

  await check("disconnecting a courier removes what it brought, and only that", async () => {
    await record(A, "delhivery", "Example Caps", "2026-12-30T05:00:00Z", "scan", [{ ref: "12345678901234", waybill: "12345678901234", orderRef: "#1044" }]);
    await record(B, "shiprocket", "7654321", "2026-12-30T05:00:00Z", "read", [{ ref: "p1", state: "moving" }]);
    assert.equal((await one("select state from courier_parcels where parcel_ref='12345678901234'")).state, "unknown", "a waybill somebody added says nothing yet of where the parcel is");
    await refused(q("select forget_courier($1,'razorpay')", [A]), /courier_unknown/);
    await q("select forget_courier($1,'shiprocket')", [A]);
    const left = await q("select business_id, provider from courier_parcels order by provider, business_id");
    assert.deepEqual(left.map(r => [r.business_id, r.provider]), [[A, "delhivery"], [B, "shiprocket"]]);
    assert.equal((await one("select count(*)::int n from courier_weight_differences where business_id=$1", [A])).n, 0);
    assert.equal((await one("select count(*)::int n from provider_connections where business_id=$1 and provider='shiprocket'", [A])).n, 0);
    await refused(record(A, "shiprocket", "1234567", "2026-12-31T05:00:00Z", "push", [{ ref: "p1", state: "moving" }]), /provider_not_connected/);
    await q("select forget_gateway($1)", [A]);
    assert.equal((await one("select count(*)::int n from gateway_lines where business_id=$1", [A])).n, 0);
  });
  console.log(`\n${passed} checks passed`);
} finally {
  await cluster.stop();
}
