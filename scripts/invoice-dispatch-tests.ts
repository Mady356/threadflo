import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  dispatchInvoiceRun,
  scheduleInvoiceRun,
} from "../lib/server/invoice-dispatch";
import type { GarmentJob } from "../lib/server/garment-queue";

async function main() {
  const run = {
    id: "capture",
    mode: "invoice",
    status: "queued",
    business_id: "business",
    user_id: "user",
  };
  const job: GarmentJob = {
    id: "job",
    business_id: "business",
    capture_run_id: "capture",
    status: "queued",
    lease_until: "",
    job_input: { kind: "invoice", userId: "user" },
    image_id: null,
    job_key: "key",
    output: {},
    stages: [],
    attempts: 0,
    claim_token: "",
    worker_id: "",
    started_at: "",
    created_at: "",
    completed_at: null,
    error: null,
    attempt_history: [],
  };
  const worked: string[] = [];
  const deps = {
    find: async (id: string) => {
      assert.equal(id, run.id);
      return job;
    },
    work: async (id: string) => {
      worked.push(id);
      return true;
    },
  };
  assert.equal(await dispatchInvoiceRun(run, deps), true);
  assert.deepEqual(worked, ["job"]);
  job.status = "processing";
  job.lease_until = new Date(Date.now() + 60_000).toISOString();
  assert.equal(
    await dispatchInvoiceRun({ ...run, status: "processing" }, deps),
    false,
  );
  job.lease_until = new Date(Date.now() - 1_000).toISOString();
  assert.equal(
    await dispatchInvoiceRun({ ...run, status: "processing" }, deps),
    true,
  );
  for (const status of ["failed", "needs_review", "cancelled"]) {
    job.status = status;
    assert.equal(await dispatchInvoiceRun(run, deps), false);
  }
  job.status = "queued";
  assert.equal(
    await dispatchInvoiceRun({ ...run, mode: "product" }, deps),
    false,
  );
  assert.equal(
    await dispatchInvoiceRun({ ...run, status: "completed" }, deps),
    false,
  );
  assert.equal(
    await dispatchInvoiceRun({ ...run, business_id: "foreign" }, deps),
    false,
  );
  assert.equal(
    await dispatchInvoiceRun({ ...run, user_id: "foreign" }, deps),
    false,
  );
  job.job_input.kind = "garment";
  assert.equal(await dispatchInvoiceRun(run, deps), false);
  const callbacks: (() => Promise<void>)[] = [];
  scheduleInvoiceRun(run, (cb) => callbacks.push(cb));
  scheduleInvoiceRun({ ...run, mode: "product" }, (cb) => callbacks.push(cb));
  assert.equal(
    callbacks.length,
    1,
    "Only invoice POSTs schedule background execution",
  );
  const route = await readFile("app/api/capture/runs/[id]/route.ts", "utf8");
  const get = route.slice(
    route.indexOf("export async function GET"),
    route.indexOf("export async function POST"),
  );
  assert(
    !get.includes("scheduleInvoiceRun(") && !get.includes("retryCapture("),
    "GET must remain read-only",
  );
  assert(
    route.includes('body.action === "resume"') &&
      route.includes("scheduleInvoiceRun(row, after)"),
  );
  console.log(
    "PASS invoice-only bounded dispatch, exact job targeting, live-lease avoidance, expiry recovery, tenant/user guards, terminal-state safety, POST scheduling and read-only GET.",
  );
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
