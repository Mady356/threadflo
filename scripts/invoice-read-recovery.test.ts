// A bill read that dies midway: the real claim function decides when it is stale, and that only one reader runs at a time.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { invoiceReadMessage, READING_NEEDS_ANOTHER_TRY, READING_STOPPED, READING_STOPPED_FOR_GOOD } from "../lib/threadflo/invoice-read-message";

const MIGRATION = "supabase/migrations/20261212130000_cap_classification_worker_lane.sql";
const BUSINESS = "30000000-0000-4000-8000-000000000002", RUN = "30000000-0000-4000-8000-000000000020", JOB = "30000000-0000-4000-8000-000000000021";
type Job = { status: string; error: string | null; attempts: number; claim_token: string | null; lease_until: string | null; completed_at: string | null; attempt_history: { event: string; attempt: number }[] };

/** The job table as the lease migrations leave it (016 + 031), with one queued bill read, and the claim function exactly as shipped. */
async function database() {
  const pg = new PGlite();
  await pg.exec(`
    create table capture_runs(id uuid primary key, business_id uuid not null, entity_id uuid, mode text not null, profile_shape jsonb not null default '{}');
    create table visual_pipeline_runs(
      id uuid primary key, business_id uuid not null, capture_run_id uuid references capture_runs(id), status text not null,
      stages jsonb not null default '[]', error text, started_at timestamptz, completed_at timestamptz, created_at timestamptz not null default now(),
      lease_protocol integer not null default 0, job_key text, job_input jsonb not null default '{}', output jsonb, worker_id text, claim_token uuid,
      lease_until timestamptz, heartbeat_at timestamptz, attempts integer not null default 0, next_attempt_at timestamptz not null default now(),
      attempt_history jsonb not null default '[]');
    insert into capture_runs(id,business_id,mode) values('${RUN}','${BUSINESS}','invoice');
    insert into visual_pipeline_runs(id,business_id,capture_run_id,status,lease_protocol,job_key,job_input) values('${JOB}','${BUSINESS}','${RUN}','queued',1,'made-up-bill','{"kind":"invoice"}');`);
  const sql = readFileSync(MIGRATION, "utf8");
  const start = sql.indexOf("create or replace function public.claim_capture_job_scoped"), end = sql.indexOf("revoke all on function public.claim_capture_job_scoped");
  assert.ok(start >= 0 && end > start, "the claim function is in the migration");
  await pg.exec(sql.slice(start, end));
  const claim = async (worker: string) => (await pg.query<{ job: Job | null }>("select public.claim_capture_job($1,60,$2,'invoice') as job", [worker, JOB])).rows[0].job;
  const job = async () => (await pg.query<Job>("select status,error,attempts,claim_token,lease_until,completed_at,attempt_history from visual_pipeline_runs where id=$1", [JOB])).rows[0];
  const die = () => pg.exec(`update visual_pipeline_runs set lease_until=clock_timestamp()-interval '1 second' where id='${JOB}'`); // the server stopped: nobody renews the lease
  const backoffOver = () => pg.exec(`update visual_pipeline_runs set next_attempt_at=clock_timestamp()-interval '1 second' where id='${JOB}'`);
  return { pg, claim, job, die, backoffOver };
}

test("only one reader runs a bill at a time", async () => {
  const { pg, claim, job } = await database();
  const [first, second] = [await claim("reader-one"), await claim("reader-two")];
  assert.ok(first, "the first reader gets the bill");
  assert.equal(second, null, "a second reader is turned away while the first holds it");
  // Asking again and again (the screen asks every 30 seconds) changes nothing while the first is alive.
  for (let i = 0; i < 5; i++) assert.equal(await claim("reader-three"), null);
  const now = await job();
  assert.equal(now.status, "processing"); assert.equal(now.attempts, 1); assert.equal(now.claim_token, first.claim_token);
  assert.deepEqual(now.attempt_history.map((h) => h.event), ["claimed"]);
  await pg.close();
});

test("a read whose server died is seen as stopped the next time it is looked at, and is read again once, by one reader", async () => {
  const { pg, claim, job, die, backoffOver } = await database();
  const dead = await claim("server-that-dies");
  assert.ok(dead);
  await die();
  // Next look: nobody is given the bill in the same breath. The dead read is noted and put back in the queue.
  assert.equal(await claim("next-look"), null);
  let now = await job();
  assert.equal(now.status, "queued"); assert.equal(now.error, "worker_interrupted"); assert.equal(now.lease_until, null); assert.equal(now.attempts, 1);
  assert.equal(invoiceReadMessage(now.error), "Reading stopped. Try again.");
  // It waits a few seconds before the retry; looking again early does not start it.
  assert.equal(await claim("too-early"), null);
  await backoffOver();
  const [retry, twin] = [await claim("retry"), await claim("retry-pressed-twice")];
  assert.ok(retry, "the retry gets the bill");
  assert.equal(twin, null, "pressing retry twice does not start a second read");
  assert.notEqual(retry.claim_token, dead.claim_token, "the dead reader's ticket is no longer good");
  now = await job();
  assert.equal(now.status, "processing"); assert.equal(now.attempts, 2); assert.equal(now.error, null);
  assert.deepEqual(now.attempt_history.map((h) => h.event), ["claimed", "interrupted", "claimed"]);
  // Still one job for the one bill: nothing was copied.
  assert.equal((await pg.query("select 1 from visual_pipeline_runs")).rows.length, 1);
  await pg.close();
});

test("a read that dies three times stops for good instead of staying 'processing'", async () => {
  const { pg, claim, job, die, backoffOver } = await database();
  for (let attempt = 1; attempt <= 3; attempt++) {
    assert.ok(await claim(`try-${attempt}`), `try ${attempt} starts`);
    await die();
    assert.equal(await claim("next-look"), null);
    await backoffOver();
  }
  const now = await job();
  assert.equal(now.status, "failed"); assert.equal(now.error, "worker_interrupted: retry limit reached"); assert.equal(now.attempts, 3); assert.ok(now.completed_at);
  assert.equal(await claim("after-the-limit"), null);
  assert.equal(invoiceReadMessage(now.error), "Reading stopped three times. Replace the invoice or enter it manually.");
  await pg.close();
});

test("staff see plain words, never the job's short code", () => {
  for (const code of ["worker_interrupted", "job_deadline_exceeded", "worker_failed", "provider_timeout", "provider_failure"]) assert.equal(invoiceReadMessage(code), READING_STOPPED, code);
  assert.equal(invoiceReadMessage("worker_interrupted: retry limit reached"), READING_STOPPED_FOR_GOOD);
  for (const other of ["sources_changed", "validation_failed", "source_download_failed", "missing_provider_configuration", "some_new_code: detail", "", "  ", null, undefined, 42]) assert.equal(invoiceReadMessage(other), READING_NEEDS_ANOTHER_TRY, String(other));
  // A sentence written for people is shown as it is.
  for (const sentence of ["Three attempts used. Saved originals remain available for manual review.", "Capture run not found."]) assert.equal(invoiceReadMessage(sentence), sentence);
  // The purchase screen uses it for a failed read, asks the server to pick the same read up again, and never asks from a plain look.
  const screen = readFileSync("components/threadflo/purchase-entry/PurchaseEntry.tsx", "utf8");
  assert.match(screen, /setNotice\(invoiceReadMessage\(row\.error\)\)/);
  assert.match(screen, /\{ action: "resume" \}/);
});
