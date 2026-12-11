import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { startCluster, type Cluster } from "./security-pg17-harness";

const fixtureSchema = `
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid());
  create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
  create role authenticated; create role anon;
  create table businesses (id uuid primary key default gen_random_uuid(), name text not null);
  create table user_profiles (id uuid primary key default gen_random_uuid(), user_id uuid, business_id uuid);
  create table inventory_locations (id uuid primary key default gen_random_uuid(), name text);
`;

export async function verifyBridgeClaimConcurrency({ client: db, connect }: Pick<Cluster, "client" | "connect">) {
  await db.query(fixtureSchema);
  await db.query(await readFile(new URL("../supabase/migrations/053_threadflo_bridge.sql", import.meta.url), "utf8"));
  const { rows: [business, foreign] } = await db.query<{ id: string }>(
    "insert into businesses(name) values ('Fixture A'), ('Fixture B') returning id",
  );
  const { rows: [device] } = await db.query<{ id: string }>(
    "insert into bridge_devices(business_id,name,secret_hash) values ($1,'Fixture device','synthetic') returning id", [business.id],
  );
  const { rows: [printer] } = await db.query<{ id: string }>(`
    insert into printers(business_id,device_id,system_name,display_name,purpose,language)
    values ($1,$2,'Fixture printer','Fixture printer','labels','zpl') returning id`, [business.id, device.id]);
  const { rows: prints } = await db.query<{ id: string }>(`
    insert into print_jobs(business_id,printer_id,title,quantity)
    values ($1,$2,'Safe to recover',5), ($1,$2,'Interrupted after progress',5) returning id`, [business.id, printer.id]);
  const { rows: [readJob, writeJob] } = await db.query<{ id: string }>(`
    insert into sync_jobs(business_id,device_id,category,operation,direction,title,is_idempotent)
    values ($1,$2,'erp','health_check','check','Read check',true),
      ($1,$2,'erp','create_sale','push','Uncertain financial effect',false) returning id`, [business.id, device.id]);

  const holder = await connect();
  const peer = await connect();
  const pidSql = "select pg_backend_pid() pid";
  assert.notEqual((await holder.query(pidSql)).rows[0].pid, (await peer.query(pidSql)).rows[0].pid);
  await holder.query("set statement_timeout='8s'; set lock_timeout='3s'");
  await peer.query("set statement_timeout='8s'; set lock_timeout='3s'");

  const printClaim = "select id,attempt_count from bridge_claim_print_jobs($1,$2,1)";
  const syncClaim = "select id,attempt_count from bridge_claim_sync_jobs($1,$2,1)";
  const args = [business.id, device.id];

  // Keep the first claim uncommitted while a different backend claims the next row.
  for (const [sql, expected, attempts] of [
    [printClaim, prints.map(job => job.id), "print_job_attempts"],
    [syncClaim, [readJob.id, writeJob.id], "sync_attempts"],
  ] as const) {
    await holder.query("begin");
    try {
      const first = (await holder.query(sql, args)).rows;
      const second = (await peer.query(sql, args)).rows;
      assert.equal(first.length, 1);
      assert.equal(second.length, 1);
      assert.deepEqual(new Set([first[0].id, second[0].id]), new Set(expected));
      assert.deepEqual([first[0].attempt_count, second[0].attempt_count], [1, 1]);
      await holder.query("commit");
    } catch (error) {
      await holder.query("rollback");
      throw error;
    }
    assert.equal((await peer.query(sql, args)).rowCount, 0, "committed claims are not delivered twice");
    assert.equal((await peer.query(sql, [foreign.id, device.id])).rowCount, 0, "foreign business cannot claim these jobs");
    const audit = await db.query(`select job_id, attempt_no from ${attempts} where business_id=$1`, [business.id]);
    assert.equal(audit.rowCount, 2, "each original claim has one stored attempt");
    assert(audit.rows.every(row => row.attempt_no === 1));
  }

  await db.query(`update print_jobs set lease_expires_at=now()-interval '1 second'
    where business_id=$1`, [business.id]);
  await db.query("update print_jobs set status='printing',labels_printed=2 where id=$1", [prints[1].id]);
  await db.query(`update sync_jobs set lease_expires_at=now()-interval '1 second'
    where business_id=$1`, [business.id]);

  assert.deepEqual((await peer.query(printClaim, args)).rows, [{ id: prints[0].id, attempt_count: 2 }]);
  assert.deepEqual((await peer.query(syncClaim, args)).rows, [{ id: readJob.id, attempt_count: 2 }]);
  assert.deepEqual((await db.query("select status,error_code,attempt_count,labels_printed from print_jobs where id=$1", [prints[1].id])).rows,
    [{ status: "failed", error_code: "interrupted", attempt_count: 1, labels_printed: 2 }]);
  assert.deepEqual((await db.query("select status,error_code,attempt_count from sync_jobs where id=$1", [writeJob.id])).rows,
    [{ status: "failed", error_code: "interrupted", attempt_count: 1 }]);
  assert.equal((await peer.query(printClaim, args)).rowCount, 0);
  assert.equal((await peer.query(syncClaim, args)).rowCount, 0);
  console.log("PASS real PostgreSQL concurrent Bridge sessions claim distinct work, recover undispatched print and read leases, and hold uncertain effects");
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const cluster = await startCluster("threadflo_bridge_claim_isolated");
  if (typeof cluster === "string") throw new Error(cluster);
  try { await verifyBridgeClaimConcurrency(cluster); }
  finally { await cluster.stop(); }
}
