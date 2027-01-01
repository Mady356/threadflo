/**
 * What the Shiprocket reader stores, on a throwaway Postgres cluster with every migration applied: repeats, late news, whose
 * turn it is to be asked about, the wallet, the address for parcel news, and that nothing is left after a disconnect. Made-up data only.
 *
 *   PATH=/usr/lib/postgresql/16/bin:$PATH node --import tsx scripts/connection-agents-shiprocket-reading-db-tests.mts
 */
import assert from "node:assert/strict";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./security-pg17-harness";
import { orderMoney, orderParcels, pushedParcel, weightDifferences } from "../lib/server/connection-agents/readers/shiprocket-parcels";

const cluster = await startCluster("threadflo_shiprocket_reading");
if (typeof cluster === "string") { console.log("SKIP " + cluster); process.exit(2); }
const db = cluster.client;
const q = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as T[];
const one = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await q<T>(sql, params))[0];
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, A = uuid(1), B = uuid(2), account = "1234567", now = new Date("2027-01-01T06:30:00Z");
let passed = 0;
const check = async (name: string, run: () => Promise<void>) => { await run(); passed += 1; console.log("ok - " + name); };
const record = (at: string, source: string, parcels: object[]) => q("select record_courier_parcels($1,'shiprocket',$2,$3,$4,$5::jsonb)", [A, account, at, source, JSON.stringify(parcels)]);
const parcel = (ref: string) => one("select * from courier_parcels where business_id=$1 and parcel_ref=$2", [A, ref]);
const order = (id: number, over: object = {}) => ({ id, channel_order_id: "#1038", customer_name: "Meena Madeup", customer_phone: "9000012345", status: "IN TRANSIT", status_code: 20, payment_method: "cod", cod: 1, total: 1498, is_return: 0, rto_risk: "High", updated_at: "30 Dec 2026, 04:10 PM", shipments: [{ id: 1, courier: "Xpress", awb: "AWB" + id, weight: "0.5" }], ...over });
const push = (id: number, over: object = {}) => { const found = pushedParcel({ awb: "AWB" + id, courier_name: "Xpress", shipment_status: "UNDELIVERED", shipment_status_id: 21, order_id: "#1038", sr_order_id: id, undelivered_reason: "Customer not available", delivery_attempt_count: 2, date: "2026-12-31 11:05:00", scans: [{ date: "2026-12-31 11:05:00", "sr-status": 21 }], ...over }, now)!; return { ref: found.order, ...found.news }; };
const toAsk = async (limit = 100, before = "2027-01-01T00:00:00Z") => (await q("select courier_parcels_to_ask($1,'shiprocket',$2,$3,'2026-10-03T00:00:00Z',$4) as ref", [A, account, before, limit])).map(row => row.ref);

try {
  await db.query(PLATFORM);
  for (const file of await migrationFiles(true)) await db.query(await migrationText(file));
  await q("insert into businesses(id,name) values ($1,'Synthetic caps'),($2,'Other shop')", [A, B]);
  const connect = (business: string, id: string) => q("insert into provider_connections(business_id,provider,account_id,access_ciphertext,refresh_ciphertext,granted_scope) values ($1,'shiprocket',$2,'v1:x','v1:y','{unscoped_token}')", [business, id]);
  await connect(A, account); await connect(B, "7654321");

  await check("a list and a push about one parcel, twice and out of order, end in the same place", async () => {
    await record("2026-12-30T11:00:00Z", "read", orderParcels(order(10038), now));
    for (let i = 0; i < 2; i += 1) await record("2026-12-31T05:36:00Z", "push", [push(10038)]);
    await record("2026-12-31T05:40:00Z", "push", [push(10038, { shipment_status: "OUT FOR DELIVERY", shipment_status_id: 17, date: "2026-12-31 08:00:00", scans: null, undelivered_reason: "", delivery_attempt_count: 1 })]);
    await record("2026-12-31T05:50:00Z", "read", orderParcels(order(10038), now));
    const row = await parcel("10038");
    assert.deepEqual([row.state, row.failure_reason, row.tries, row.order_ref, row.risk, Number(row.collect), row.entered_grams, row.state_at.toISOString(), row.last_scan_at.toISOString()], ["failed", "Customer not available", 2, "#1038", "High", 1498, 500, "2026-12-31T05:35:00.000Z", "2026-12-31T05:35:00.000Z"]);
    await record("2026-12-31T06:00:00Z", "read", orderMoney(order(10038, { awb_data: { charged_weight: "1", charges: { freight_charges: "70.80", cod_charges: "35" } } }), now));
    const priced = await parcel("10038"); assert.deepEqual([priced.state, priced.failure_reason, Number(priced.freight), Number(priced.cash_fee), priced.charged_grams, priced.payout_state], ["failed", "Customer not available", 70.8, 35, 1000, null], "asking what it cost says nothing of where it is");
    assert.equal((await one("select count(*)::int n from courier_parcels")).n, 1);
    assert.ok(!/Meena|9000012345/.test(JSON.stringify(await q("select * from courier_parcels"))));
  });

  await check("whose turn it is: what is not known, the longest waiting first, and each once in a while", async () => {
    const delivered = (id: number, day: string, over: object = {}) => orderParcels(order(id, { status: "DELIVERED", status_code: 7, delivered_date: `2026-12-${day} 12:00:00`, awb_data: { charges: { freight_charges: "70" } }, ...over }), now);
    await record("2026-12-31T07:00:00Z", "read", [...delivered(201, "22"), ...delivered(202, "20"), ...delivered(203, "21", { cod_recieved_hover_text: "Payment received successfully on 28 Dec 2026" }), ...delivered(204, "19", { payment_method: "prepaid", cod: 0 }), ...delivered(205, "18", { payment_method: "prepaid", cod: 0, awb_data: {} }),
      ...orderParcels(order(206, { status_code: 1, shipments: [{ id: 5, awb: "" }] }), now), ...orderParcels(order(207, { status_code: 5 }), now), ...orderParcels(order(208, { status_code: 16, awb_data: { charges: { freight_charges: "70" } } }), now),
      { ref: "209/5", waybill: "AWBPART", state: "delivered", cashOnDelivery: true }, { ref: "210", waybill: "AWB210", state: "delivered", cashOnDelivery: true, stateAt: "2026-08-01T00:00:00Z" }]);
    assert.deepEqual(await toAsk(), ["205", "202", "201", "208"], "paid, priced, not sent, cancelled, a second parcel and an old one are not asked about");
    assert.deepEqual(await toAsk(2), ["205", "202"]); assert.deepEqual(await toAsk(0), []);
    await q("select courier_parcels_asked($1,'shiprocket',$2,'2027-01-01T05:00:00Z',$3)", [A, account, ["205", "202", "no-such-parcel"]]);
    assert.deepEqual(await toAsk(), ["201", "208"]); assert.deepEqual(await toAsk(100, "2027-01-02T01:00:00Z"), ["201", "208", "205", "202"], "the next day they come after those not asked about yet");
  });

  await check("the wallet is one row, the newest balance, and only for the account that is connected", async () => {
    const wallet = (at: string, balance: number, id = account) => q("select record_courier_wallet($1,'shiprocket',$2,$3,$4)", [A, id, at, balance]);
    await wallet("2026-12-31T05:00:00Z", 212.4); await wallet("2026-12-31T06:00:00Z", -50); await wallet("2026-12-31T05:30:00Z", 900);
    assert.deepEqual((await q("select provider, provider_account_id, balance, observed_at from courier_wallets")).map(row => [row.provider, row.provider_account_id, Number(row.balance), row.observed_at.toISOString()]), [["shiprocket", account, -50, "2026-12-31T06:00:00.000Z"]]);
    await assert.rejects(wallet("2026-12-31T07:00:00Z", 1, "9999999"), /provider_not_connected/);
  });

  await check("the address for parcel news stays, its token is replaced, and only a hash is taken", async () => {
    const make = (token: string, id = account) => one("select make_courier_news_address($1,'shiprocket',$2,$3) as id", [A, id, token]);
    const first = await make("a".repeat(64)), second = await make("b".repeat(64)); assert.equal(first.id, second.id); assert.match(first.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4/);
    assert.deepEqual((await q("select token_hash from courier_news_addresses")).map(row => row.token_hash), ["b".repeat(64)]);
    await assert.rejects(make("the token itself"), /token_hash/); await assert.rejects(make("c".repeat(64), "9999999"), /provider_not_connected/);
  });

  await check("weight differences go in as the reader makes them", async () => {
    const rows = weightDifferences([{ awb_code: "AWB10038", order_id: 10038, channel_order_id: "#1038", applied_weight: 0.5, charged_weight: 1.5, total_applied_amount: 70, total_charged_amount: 208 }, { awb_code: "AWB10038X", order_id: 10038, applied_weight: 0.5, charged_weight: 1 }], now);
    await q("select record_courier_weight_differences($1,'shiprocket',$2,$3,$4::jsonb,true)", [A, account, now.toISOString(), JSON.stringify(rows)]);
    assert.deepEqual((await q("select parcel_ref, charged_grams, entered_grams, extra from courier_weight_differences order by 1")).map(row => [row.parcel_ref, row.charged_grams, row.entered_grams, row.extra && Number(row.extra)]), [["10038", 1500, 500, 138], ["10038/AWB10038X", 1000, 500, null]]);
  });

  await check("nobody but the server can read or write any of it", async () => {
    for (const role of ["anon", "authenticated"]) {
      await db.query(`set role ${role}`);
      try {
        for (const table of ["courier_wallets", "courier_parcel_asks", "courier_news_addresses"]) await assert.rejects(db.query(`select 1 from public.${table} limit 1`), /permission denied/);
        for (const call of [`make_courier_news_address('${A}','shiprocket','${account}','${"d".repeat(64)}')`, `record_courier_wallet('${A}','shiprocket','${account}',now(),1)`, `courier_parcels_to_ask('${A}','shiprocket','${account}',now(),now(),1)`, `courier_parcels_asked('${A}','shiprocket','${account}',now(),'{}')`]) await assert.rejects(db.query(`select public.${call}`), /permission denied/);
      } finally { await db.query("reset role"); }
    }
  });

  await check("a disconnect leaves nothing, whichever way the connection goes, and touches no other shop", async () => {
    await q("select record_courier_wallet($1,'shiprocket','7654321',now(),5)", [B]);
    const left = async () => Promise.all(["courier_parcels", "courier_weight_differences", "courier_wallets", "courier_parcel_asks", "courier_news_addresses", "provider_connections"].map(async table => (await one(`select count(*)::int n from ${table} where business_id=$1`, [A])).n));
    assert.ok((await left()).every(n => n > 0)); await q("select forget_courier($1,'shiprocket')", [A]); assert.deepEqual(await left(), [0, 0, 0, 0, 0, 0]);
    await connect(A, account); await record("2026-12-31T05:36:00Z", "push", [push(10038)]); await q("select record_courier_wallet($1,'shiprocket',$2,now(),5)", [A, account]);
    await q("delete from provider_connections where business_id=$1 and provider='shiprocket'", [A]); assert.deepEqual(await left(), [0, 0, 0, 0, 0, 0], "the plain way, used while nothing is released, clears them too");
    assert.equal((await one("select count(*)::int n from courier_wallets")).n, 1);
  });
  console.log(`\n${passed} checks passed`);
} finally {
  await cluster.stop();
}
