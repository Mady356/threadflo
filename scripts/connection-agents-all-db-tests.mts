/**
 * The eight database updates of the connection agents together, in their order, on a throwaway Postgres with every migration
 * applied: the one function two of them write, and what is left of each connection when it is ended. Made-up records only.
 *
 *   PATH=/usr/lib/postgresql/16/bin:$PATH node --import tsx scripts/connection-agents-all-db-tests.mts
 */
import assert from "node:assert/strict";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./security-pg17-harness";

const OURS = ["20270101090000_connection_agents.sql", "20270101100000_courier_reading.sql", "20270101110000_online_order_sales.sql", "20270101120000_shopify_more_reading.sql", "20270101130000_delhivery_reading.sql", "20270101140000_gateway_reading.sql", "20270101150000_books_reading.sql", "20270101160000_adverts.sql"];
const cluster = await startCluster("threadflo_connection_agents_all");
if (typeof cluster === "string") { console.log("SKIP " + cluster); process.exit(2); }
const db = cluster.client, A = "00000000-0000-4000-8000-000000000001", C = "00000000-0000-4000-8000-000000000050", shop = "example-caps.myshopify.com", at = "2026-12-31T06:00:00Z";
const q = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as any[];
const accounts: Record<string, string> = { shopify: shop, shiprocket: "1234567", delhivery: "EXAMPLE CAPS SURFACE", razorpay: "acc_Made1Up" };
const connect = (provider: string) => q("insert into provider_connections(business_id,provider,account_id,access_ciphertext,granted_scope) values ($1,$2,$3,'v1:x',$4)", [A, provider, accounts[provider], provider === "razorpay" ? ["read_only"] : provider === "shopify" ? ["read_products"] : ["unscoped_token"]]);
const record = (provider: string, when: string, source: string, parcel: object) => q("select record_courier_parcels($1,$2,$3,$4,$5,$6::jsonb)", [A, provider, accounts[provider], when, source, JSON.stringify([{ ref: "1", waybill: "1", ...parcel }])]);
const held = async (provider: string) => (await q("select * from courier_parcels where provider=$1", [provider]))[0];
const left = async (table: string, where = "true") => (await q(`select count(*)::int n from ${table} where business_id=$1 and ${where}`, [A]))[0].n as number;
let passed = 0;
const check = async (name: string, run: () => Promise<void>) => { await run(); passed += 1; console.log("ok - " + name); };
try {
  await db.query(PLATFORM);
  const files = await migrationFiles(true), ours = files.filter(file => file.name.startsWith("20270101"));
  await check("the eight go on in their order, after everything else, each once", async () => {
    assert.deepEqual(ours.map(file => file.name), OURS); assert.deepEqual(files.slice(-OURS.length), ours);
    for (const file of files) await db.query(await migrationText(file));
  });
  await q("insert into businesses(id,name) values ($1,'Synthetic caps')", [A]);
  for (const provider of Object.keys(accounts)) await connect(provider);

  await check("record_courier_parcels is written by the base and by Delhivery only, and holds what both couriers need", async () => {
    const writers: string[] = []; for (const file of files) if (/create (or replace )?function public\.record_courier_parcels/i.test(await migrationText(file))) writers.push(file.name);
    assert.deepEqual(writers, [OURS[0], OURS[4]]);
    // Shiprocket: a push, then a list read later that knows less. The newest word wins, and nothing known is lost.
    await record("shiprocket", "2026-12-30T06:00:00Z", "push", { orderRef: "#1042", state: "failed", stateWords: "UNDELIVERED", stateAt: "2026-12-30T05:00:00Z", failureReason: "Customer not available", tries: 2, lastScanAt: "2026-12-30T05:00:00Z", freight: 62, payoutState: "paid", payoutReference: "SRPAY1" });
    await record("shiprocket", at, "read", { state: "moving", stateAt: "2026-12-29T05:00:00Z", tries: 1, lastScanAt: "2026-12-29T05:00:00Z", payoutState: "due" });
    const one = await held("shiprocket");
    assert.deepEqual([one.state, one.failure_reason, one.tries, one.last_scan_at.toISOString(), one.order_ref, Number(one.freight), one.payout_state, one.payout_reference, one.observed_at.toISOString()], ["failed", "Customer not available", 2, "2026-12-30T05:00:00.000Z", "#1042", 62, "paid", "SRPAY1", "2026-12-31T06:00:00.000Z"]);
    // Delhivery: typed at six, and its news is from two days before.
    await record("delhivery", at, "scan", { orderRef: "#1044", state: "unknown" });
    await record("delhivery", "2026-12-31T06:05:00Z", "file", { payoutState: "paid", payoutAt: "2026-12-30T06:30:00Z", payoutReference: "DLPAY1", payoutAmount: 700 });
    await record("delhivery", "2026-12-31T06:10:00Z", "read", { state: "delivered", stateAt: "2026-12-29T08:00:00Z", collect: 749 });
    const two = await held("delhivery");
    assert.deepEqual([two.state, two.state_at.toISOString(), two.order_ref, Number(two.collect), Number(two.payout_amount)], ["delivered", "2026-12-29T08:00:00.000Z", "#1044", 749, 700]);
    await assert.rejects(q("select record_courier_parcels($1,'delhivery','ANOTHER',$2,'read',$3::jsonb)", [A, at, JSON.stringify([{ ref: "9" }])]), /./, "not the connected account");
  });

  await check("ending a courier removes what it brought, by its function or with the connection's row alone", async () => {
    await q("select record_courier_wallet($1,'shiprocket',$2,$3,212)", [A, accounts.shiprocket, at]); await q("select make_courier_news_address($1,'shiprocket',$2,$3)", [A, accounts.shiprocket, "a".repeat(64)]);
    await q("select forget_courier($1,'shiprocket')", [A]);
    assert.deepEqual([await left("courier_parcels", "provider='shiprocket'"), await left("courier_wallets"), await left("courier_news_addresses"), await left("courier_parcels", "provider='delhivery'")], [0, 0, 0, 1], "and the other courier's stay");
    await q("delete from provider_connections where business_id=$1 and provider='delhivery'", [A]); assert.equal(await left("courier_parcels"), 0);
    await assert.rejects(record("delhivery", at, "read", {}), /./, "a save after the connection ended");
  });

  await check("ending Razorpay removes payments, refunds, questions and amounts sent to the bank", async () => {
    const lines = ["payment", "refund", "dispute", "settlement"].map(kind => ({ ref: kind + "_1", kind, amount: 1498, fee: 35.4, tax: 5.4, state: "x", happenedAt: at }));
    await q("select record_gateway_lines($1,$2,$3,$4::jsonb)", [A, accounts.razorpay, at, JSON.stringify(lines)]); assert.equal(await left("gateway_lines"), 4);
    await q("select forget_gateway($1)", [A]); assert.equal(await left("gateway_lines"), 0);
  });

  await check("ending Shopify removes orders with their tracking, custom words and listings", async () => {
    await q("insert into channel_listings(business_id,provider,provider_account_id,external_product_id,status,description_length,observed_at) values ($1,'shopify',$2,'p1','ACTIVE',0,$3)", [A, shop, at]);
    const shopOrder = { id: "gid://shopify/Order/5551", name: "#1042", placedAt: at, updatedAt: at, lines: [], tracking: [{ number: "12345678901234", company: "Delhivery", at }] };
    await q("insert into channel_orders(business_id,provider,provider_account_id,external_order_id,order_name,placed_at,source_updated_at,financial_status,fulfilment_status,currency,total,outstanding,lines,lines_complete,tracking,observed_at) values ($1,'shopify',$2,$3,'#1042',$4,$4,'PAID','UNFULFILLED','INR',1,0,'[]',true,$5::jsonb,$4)", [A, shop, shopOrder.id, at, JSON.stringify(shopOrder.tracking)]);
    await q("insert into channel_custom_lines(business_id,provider,provider_account_id,external_order_id,line_id,asked,observed_at) values ($1,'shopify',$2,$3,'l1','[]',$4)", [A, shop, shopOrder.id, at]);
    await q("select forget_channel($1)", [A]);
    assert.deepEqual([await left("channel_orders"), await left("channel_custom_lines"), await left("channel_listings")], [0, 0, 0]);
  });

  await check("ending Zoho Books keeps what was read, and takes nothing more", async () => {
    await q("insert into accounting_connections(id,business_id,provider,status,provider_organization_id) values ($1,$2,'zoho_books','connected','60000000001')", [C, A]);
    const save = () => q("select replace_books_bank_lines($1,$2,'60000000001',$3,$4::jsonb)", [A, C, at, JSON.stringify([{ id: "1", day: "2026-12-28", amount: 18412 }])]);
    await save(); await q("update accounting_connections set status='disconnected' where id=$1", [C]);
    assert.equal(await left("accounting_financial_cache", "remote_type='books_bank_line'"), 1); await assert.rejects(save(), /books_not_connected/);
  });

  await check("the timer's three hours between two readings of Zoho Books", async () => {
    await q("update accounting_connections set status='connected' where id=$1", [C]);
    const begin = async (when: string, gap: number) => (await q("select begin_books_reading($1,$2,'60000000001',$3,$4,$5) as held", [A, C, when, when.slice(0, 10), gap]))[0].held;
    assert.ok(await begin("2026-12-31T01:08:00Z", 10800)); assert.equal(await begin("2026-12-31T03:38:00Z", 10800), null); assert.ok(await begin("2026-12-31T03:40:00Z", 60), "a person need not wait for it");
    assert.equal(await begin("2026-12-31T06:08:00Z", 10800), null); assert.ok(await begin("2026-12-31T06:41:00Z", 10800));
  });
  console.log(`\n${passed} checks passed`);
} finally { await cluster.stop(); }
