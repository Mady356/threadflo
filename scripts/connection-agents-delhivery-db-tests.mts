/**
 * The parcel store after 20270101130000_delhivery_reading, on a throwaway Postgres with every migration applied. Made-up parcels only.
 *
 *   PATH=/usr/lib/postgresql/16/bin:$PATH node --import tsx scripts/connection-agents-delhivery-db-tests.mts
 */
import assert from "node:assert/strict";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./security-pg17-harness";

const cluster = await startCluster("threadflo_delhivery_reading");
if (typeof cluster === "string") { console.log("SKIP " + cluster); process.exit(2); }
const db = cluster.client, A = "00000000-0000-4000-8000-000000000001", account = "Example Caps", waybill = "12345678901234";
const one = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0];
const record = (at: string, source: string, parcel: object) => one("select record_courier_parcels($1,'delhivery',$2,$3,$4,$5::jsonb)", [A, account, at, source, JSON.stringify([{ ref: waybill, waybill, ...parcel }])]);
const held = () => one("select * from courier_parcels where parcel_ref=$1", [waybill]);
let passed = 0;
const check = async (name: string, run: () => Promise<void>) => { await run(); passed += 1; console.log("ok - " + name); };
try {
  await db.query(PLATFORM);
  for (const file of await migrationFiles(true)) await db.query(await migrationText(file));
  await db.query("insert into businesses(id,name) values ($1,'Synthetic caps')", [A]);
  await db.query("insert into provider_connections(business_id,provider,account_id,access_ciphertext,granted_scope) values ($1,'delhivery',$2,'v1:x','{unscoped_token}')", [A, account]);

  await check("the first news of a waybill somebody typed is taken, however old the news is", async () => {
    await record("2026-12-31T06:30:00Z", "scan", { orderRef: "#1044", state: "unknown" });
    await record("2026-12-31T06:40:00Z", "file", { payoutState: "paid", payoutAt: "2026-12-30T06:30:00Z", payoutAmount: 749 });
    await record("2026-12-31T07:00:00Z", "read", { state: "delivered", stateWords: "Delivered · Pune Hub", stateAt: "2026-12-29T08:00:00Z", deliveredAt: "2026-12-29T08:00:00Z" });
    const row = await held();
    assert.deepEqual([row.state, row.state_words, row.state_at.toISOString(), row.order_ref, row.payout_state], ["delivered", "Delivered · Pune Hub", "2026-12-29T08:00:00.000Z", "#1044", "paid"]);
  });
  await check("older news still never replaces newer, and no news replaces nothing", async () => {
    await record("2026-12-31T08:00:00Z", "read", { state: "failed", stateAt: "2026-12-28T08:00:00Z", failureReason: "Customer not available" });
    await record("2026-12-31T08:05:00Z", "read", {});
    await record("2026-12-31T08:10:00Z", "read", { state: "unknown", stateWords: "Something New" });
    const row = await held();
    assert.deepEqual([row.state, row.state_words, row.failure_reason, row.observed_at.toISOString()], ["delivered", "Delivered · Pune Hub", null, "2026-12-31T08:10:00.000Z"]);
  });
  await check("Delhivery's own word is kept for a status Threadflo does not know", async () => {
    await db.query("delete from courier_parcels");
    await record("2026-12-31T06:30:00Z", "scan", { state: "unknown" });
    await record("2026-12-31T07:00:00Z", "read", { state: "unknown", stateWords: "Something New" });
    await record("2026-12-31T08:00:00Z", "read", {});
    const row = await held();
    assert.deepEqual([row.state, row.state_words, row.state_at], ["unknown", "Something New", null]);
  });
  await check("the function keeps its rights: only the server may call it", async () => {
    for (const role of ["anon", "authenticated"]) {
      await db.query(`set role ${role}`);
      try { await assert.rejects(record("2026-12-31T08:00:00Z", "read", {}), /permission denied/); } finally { await db.query("reset role"); }
    }
  });
  console.log(`\n${passed} checks passed`);
} finally { await cluster.stop(); }
