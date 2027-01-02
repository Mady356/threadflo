/**
 * Online payments in the store, on a throwaway Postgres cluster with every migration applied. Made-up payments only.
 *
 *   PATH=/usr/lib/postgresql/16/bin:$PATH node --import tsx scripts/connection-agents-razorpay-db-tests.mts
 */
import assert from "node:assert/strict";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./security-pg17-harness";

const cluster = await startCluster("threadflo_connection_agents_razorpay");
if (typeof cluster === "string") { console.log("SKIP " + cluster); process.exit(2); }
const db = cluster.client, q = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as Record<string, any>[];
const A = "00000000-0000-4000-8000-000000000001", account = "acc_Made1Up";
let passed = 0;
const check = async (name: string, run: () => Promise<void>) => { await run(); passed += 1; console.log("ok - " + name); };
const record = (at: string, rows: object[]) => q("select record_gateway_lines($1,$2,$3,$4::jsonb) as n", [A, account, at, JSON.stringify(rows)]);
const sent = { ref: "setl_1", kind: "settlement", amount: 1462.05, fee: 0, tax: 0, state: "created", happenedAt: "2026-12-30T05:00:00Z", settlementRef: "setl_1" };

try {
  await db.query(PLATFORM);
  for (const file of await migrationFiles(true)) {
    if (file.name === "20270101140000_gateway_reading.sql") {
      await q("insert into businesses(id,name) values ($1,'Synthetic caps')", [A]);
      await q("insert into provider_connections(business_id,provider,account_id,access_ciphertext,granted_scope) values ($1,'razorpay',$2,'v1:x','{read_only}')", [A, account]);
      await check("before the update, an amount sent to the bank has no place", async () => { await assert.rejects(record("2026-12-30T06:00:00Z", [sent]), /gateway_lines_kind_check/); });
      await record("2026-12-30T06:00:00Z", [{ ref: "pay_1", kind: "payment", amount: 1498, state: "captured", happenedAt: "2026-12-28T05:00:00Z" }]);
    }
    await db.query(await migrationText(file));
  }
  await check("after it, the amount is kept beside the payments, and nothing already held is touched", async () => {
    await record("2026-12-30T07:00:00Z", [sent]);
    await record("2026-12-31T07:00:00Z", [{ ...sent, state: "processed", bankReference: "MADEUP8810" }]);
    const rows = await q("select line_ref,kind,state,amount,bank_reference from gateway_lines order by line_ref");
    assert.deepEqual(rows.map(r => [r.line_ref, r.kind, r.state, Number(r.amount), r.bank_reference]), [["pay_1", "payment", "captured", 1498, null], ["setl_1", "settlement", "processed", 1462.05, "MADEUP8810"]]);
  });
  await check("any other kind is still refused", async () => { await assert.rejects(record("2026-12-31T08:00:00Z", [{ ...sent, ref: "trf_1", kind: "transfer" }]), /gateway_lines_kind_check/); });
  await check("signed-in people still cannot read it", async () => {
    await db.query("set role authenticated");
    try { await assert.rejects(db.query("select 1 from public.gateway_lines limit 1"), /permission denied/); } finally { await db.query("reset role"); }
  });
  await check("disconnecting removes the amounts sent too", async () => {
    await q("select forget_gateway($1)", [A]);
    assert.equal((await q("select count(*)::int n from gateway_lines"))[0].n, 0);
  });
  console.log(`\n${passed} checks passed`);
} finally { await cluster.stop(); }
