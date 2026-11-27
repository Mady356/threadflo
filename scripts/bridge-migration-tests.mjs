// Executes supabase/migrations/053_threadflo_bridge.sql in PGlite and checks the
// claim functions: device routing, no double claims, lease expiry semantics.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const db = new PGlite();
await db.exec(`
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid());
  create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
  create role authenticated; create role anon;
  create table businesses (id uuid primary key default gen_random_uuid(), name text not null);
  create table user_profiles (id uuid primary key default gen_random_uuid(), user_id uuid, business_id uuid);
  create table inventory_locations (id uuid primary key default gen_random_uuid(), name text);
`);
await db.exec(readFileSync(new URL("../supabase/migrations/053_threadflo_bridge.sql", import.meta.url), "utf8"));
// Applying twice must be safe.
await db.exec(readFileSync(new URL("../supabase/migrations/053_threadflo_bridge.sql", import.meta.url), "utf8"));

const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const all = async (sql, params = []) => (await db.query(sql, params)).rows;

const a = (await one(`insert into businesses (name) values ('Palki') returning id`)).id;
const b = (await one(`insert into businesses (name) values ('Other') returning id`)).id;
const dev1 = (await one(`insert into bridge_devices (business_id, name, secret_hash) values ($1, 'Warehouse PC', 'x') returning id`, [a])).id;
const dev2 = (await one(`insert into bridge_devices (business_id, name, secret_hash) values ($1, 'Billing PC', 'y') returning id`, [a])).id;
const devB = (await one(`insert into bridge_devices (business_id, name, secret_hash) values ($1, 'Other PC', 'z') returning id`, [b])).id;
const p1 = (await one(`insert into printers (business_id, device_id, system_name, display_name, purpose, language) values ($1,$2,'ZDesigner ZD421','Zebra ZD421','labels','zpl') returning id`, [a, dev1])).id;
const p2 = (await one(`insert into printers (business_id, device_id, system_name, display_name, purpose, language) values ($1,$2,'HP','HP LaserJet','documents','driver') returning id`, [a, dev2])).id;

for (let i = 0; i < 6; i++) {
  await db.query(`insert into print_jobs (business_id, title, printer_id, quantity) values ($1, $2, $3, 10)`, [a, `job ${i}`, i % 2 ? p2 : p1]);
}

// Device routing: dev1 only gets jobs for its printer.
const c1 = await all(`select * from bridge_claim_print_jobs($1, $2, 10)`, [a, dev1]);
assert.equal(c1.length, 3);
assert.ok(c1.every((j) => j.printer_id === p1 && j.status === "claimed" && j.attempt_count === 1));
// Nothing left for dev1; dev2 gets its own three.
assert.equal((await all(`select * from bridge_claim_print_jobs($1, $2, 10)`, [a, dev1])).length, 0);
assert.equal((await all(`select * from bridge_claim_print_jobs($1, $2, 10)`, [a, dev2])).length, 3);
// Tenant isolation: another business's device can't claim anything here, even passing business a.
assert.equal((await all(`select * from bridge_claim_print_jobs($1, $2, 10)`, [a, devB])).length, 0);
assert.equal((await all(`select * from bridge_claim_print_jobs($1, $2, 10)`, [b, dev1])).length, 0);
// Attempts recorded.
assert.equal((await one(`select count(*)::int n from print_job_attempts where business_id = $1`, [a])).n, 6);

// Lease expiry: claimed but nothing printed -> requeued; partially printed -> failed/interrupted.
const [j0, j1] = c1;
await db.query(`update print_jobs set lease_expires_at = now() - interval '1 second' where id = $1`, [j0.id]);
await db.query(`update print_jobs set status='printing', labels_printed = 4, lease_expires_at = now() - interval '1 second' where id = $1`, [j1.id]);
await db.query(`select bridge_release_expired_print_leases($1)`, [a]);
const r0 = await one(`select * from print_jobs where id = $1`, [j0.id]);
const r1 = await one(`select * from print_jobs where id = $1`, [j1.id]);
assert.equal(r0.status, "queued");
assert.equal(r0.claimed_by_device_id, null);
assert.equal(r1.status, "failed");
assert.equal(r1.error_code, "interrupted");
assert.equal(r1.labels_printed, 4);
assert.equal((await one(`select status from print_job_attempts where job_id = $1 and attempt_no = 1`, [j1.id])).status, "abandoned");
// Requeued job is reclaimed with a new fencing token.
const again = await all(`select * from bridge_claim_print_jobs($1, $2, 10)`, [a, dev1]);
assert.equal(again.length, 1);
assert.equal(again[0].attempt_count, 2);

// Revoked devices claim nothing.
await db.query(`update print_jobs set status='queued' where id = $1`, [j1.id]);
await db.query(`update bridge_devices set revoked_at = now() where id = $1`, [dev1]);
assert.equal((await all(`select * from bridge_claim_print_jobs($1, $2, 10)`, [a, dev1])).length, 0);
await db.query(`update bridge_devices set revoked_at = null where id = $1`, [dev1]);

// Idempotency keys are unique per business.
await db.query(`insert into print_jobs (business_id, title, printer_id, quantity, idempotency_key) values ($1,'k',$2,1,'po-1032')`, [a, p1]);
await assert.rejects(db.query(`insert into print_jobs (business_id, title, printer_id, quantity, idempotency_key) values ($1,'k',$2,1,'po-1032')`, [a, p1]));

// One primary ERP per business.
await db.query(`insert into erp_connections (business_id, provider, display_name, is_primary, connection_mode, device_id) values ($1,'tally','TallyPrime',true,'bridge_local_http',$2)`, [a, dev1]);
await assert.rejects(db.query(`insert into erp_connections (business_id, provider, display_name, is_primary, connection_mode) values ($1,'success','Success ERP',true,'bridge_odbc')`, [a]));
const conn = (await one(`insert into erp_connections (business_id, provider, display_name, is_primary, connection_mode, device_id) values ($1,'success','Success ERP',false,'bridge_files',$2) returning id`, [a, dev2])).id;

// Sync claims: device routing, check-first ordering, backoff, and interrupted writes.
await db.query(`insert into sync_jobs (business_id, connection_id, device_id, category, operation, direction, title, is_idempotent) values
  ($1,$2,$3,'erp','create_sale','push','Sales → Success',false),
  ($1,$2,$3,'erp','health_check','check','Check Success',true),
  ($1,$2,$3,'erp','create_purchase','push','Later',false)`, [a, conn, dev2]);
await db.query(`update sync_jobs set next_attempt_at = now() + interval '5 minutes' where title = 'Later'`);
const s = await all(`select * from bridge_claim_sync_jobs($1, $2, 10)`, [a, dev2]);
assert.deepEqual(s.map((x) => x.operation), ["health_check", "create_sale"]);
assert.equal((await all(`select * from bridge_claim_sync_jobs($1, $2, 10)`, [a, dev1])).length, 0);
await db.query(`update sync_jobs set lease_expires_at = now() - interval '1 second' where status = 'running'`);
await db.query(`select * from bridge_claim_sync_jobs($1, $2, 0)`, [a, dev1]);
const after = await all(`select operation, status, error_code from sync_jobs where business_id = $1 order by operation`, [a]);
assert.deepEqual(after.find((x) => x.operation === "health_check"), { operation: "health_check", status: "queued", error_code: null });
assert.deepEqual(after.find((x) => x.operation === "create_sale"), { operation: "create_sale", status: "failed", error_code: "interrupted" });

// Concurrency: two claims racing on separate connections never share a job.
const db2Jobs = [];
for (let i = 0; i < 20; i++) db2Jobs.push(db.query(`insert into print_jobs (business_id, title, printer_id, quantity) values ($1,'race',$2,1)`, [a, p1]));
await Promise.all(db2Jobs);
const [x, y] = await Promise.all([
  all(`select id from bridge_claim_print_jobs($1, $2, 25)`, [a, dev1]),
  all(`select id from bridge_claim_print_jobs($1, $2, 25)`, [a, dev1]),
]);
const ids = [...x, ...y].map((r) => r.id);
assert.equal(new Set(ids).size, ids.length, "a job was claimed twice");

console.log("bridge migration tests passed");

// Physical observations start empty for old jobs and cannot rewrite native status.
await db.exec(readFileSync(new URL("../supabase/migrations/20261127073827_bridge_desktop_print_review.sql", import.meta.url), "utf8"));
const testObservation = await one(`insert into print_jobs (business_id, printer_id, title, quantity, kind, status)
  values ($1, $2, 'Sample', 1, 'test', 'completed') returning id, operator_outcome`, [a, p1]);
assert.equal(testObservation.operator_outcome, null);
assert.deepEqual(await one(`update print_jobs set operator_outcome = 'missing', operator_reviewed_at = now()
  where business_id = $1 and id = $2 returning status, operator_outcome`, [a, testObservation.id]),
  { status: "completed", operator_outcome: "missing" });
await assert.rejects(db.query(`update print_jobs set operator_outcome = 'requeued' where id = $1`, [testObservation.id]), /check constraint/);
assert.ok(await one("select 1 from pg_indexes where indexname = 'print_jobs_desktop_order_idx'"));
console.log("Desktop print migration preserves native outcomes and validates operator evidence.");
