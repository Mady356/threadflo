/** Checked pieces: one worker's own jobs, pieces only, and silent when there is nothing to say. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { mayReadWorkerHistory, workerPieces, workerWindowStart, type WorkerJobFacts } from "@/lib/app-checks/worker-pieces";
import { everyRow, rowsForIds } from "@/lib/server/checks/rows";

const now = new Date("2026-12-25T06:00:00Z"), BRANCH = "11111111-1111-4111-8111-111111111111";
function job(n: number, over: { returned?: number; rework?: number; date?: string; unit?: string } = {}): WorkerJobFacts {
  const { returned = 32, rework = 0, date = `2026-12-${String(n).padStart(2, "0")}`, unit = "pcs" } = over;
  return {
    id: `job-${n}`, reference: `JI/${n}`, process: "Embroidery", outputs: [{ unit, returned }],
    receipts: [{ date, at: `${date}T05:00:00Z`, lines: [{ quantity: returned, held: rework, unit }] }],
    issues: [
      { at: `${date}T04:00:00Z`, lines: [{ quantity: returned, unit }] },
      ...(rework ? [{ at: `${date}T06:00:00Z`, lines: [{ kind: "rework", quantity: rework, unit }] }] : []),
    ],
  };
}
const see = (jobs: WorkerJobFacts[]) => workerPieces({ business: "b", worker: "w", jobs, now });

test("counts the pieces and lists the jobs with rework, newest first", () => {
  const view = see([job(1), job(2, { rework: 4 }), job(3), job(4, { rework: 2 }), job(5)])!;
  assert.equal(view.detail, "6 of 160 needed rework");
  assert.deepEqual([view.jobs, view.pieces, view.rework], ["5", "160", "6"]);
  assert.deepEqual(view.rows.map((row) => [row.title, row.detail, row.value]), [
    ["JI/4 · Embroidery", "32 pcs · 4 Dec", "2 pcs"], ["JI/2 · Embroidery", "32 pcs · 2 Dec", "4 pcs"]]);
  assert.equal(view.more, null);
});

test("silent with fewer than five jobs, or when nothing needed rework", () => {
  assert.equal(see([job(1, { rework: 4 }), job(2), job(3), job(4)]), null);
  assert.equal(see([1, 2, 3, 4, 5].map((n) => job(n))), null);
  assert.equal(see([]), null);
});

test("a piece sent back twice is one piece", () => {
  const again = job(1, { rework: 4 });
  again.receipts.push({ date: "2026-12-05", at: "2026-12-05T05:00:00Z", lines: [{ kind: "rework", quantity: 4, held: 3, unit: "pcs" }] });
  again.issues.push({ at: "2026-12-06T05:00:00Z", lines: [{ kind: "rework", quantity: 3, unit: "pcs" }] });
  assert.equal(see([again, job(2), job(3), job(4), job(5)])!.rework, "4");
  again.issues.push({ at: "2026-12-07T05:00:00Z", lines: [{ kind: "rework", quantity: 2, unit: "pcs" }] });
  assert.equal(see([again, job(2), job(3), job(4), job(5)])!.rework, "6");
});

test("metres are never added to pieces, and old jobs are left out", () => {
  const five = [job(1, { rework: 4 }), job(2), job(3), job(4), job(5)];
  const view = see([...five, job(6, { unit: "m", returned: 90, rework: 10 }), job(7, { date: "2026-05-01", rework: 9 })])!;
  assert.deepEqual([view.jobs, view.pieces, view.rework], ["5", "160", "4"]);
  assert.equal(workerWindowStart("2026-12-25"), "2026-06-29");
});

test("a rework return does not make an old job new", () => {
  const old = job(7, { date: "2026-05-01", rework: 9 });
  old.receipts.push({ date: "2026-12-20", at: "2026-12-20T05:00:00Z", lines: [{ kind: "rework", quantity: 9, held: 0, unit: "pcs" }] });
  assert.equal(see([old, job(2), job(3), job(4), job(5)]), null);
});

test("figures that are missing or do not agree say nothing", () => {
  const four = [job(1, { rework: 4 }), job(2), job(3), job(4), job(6)];
  const missing = job(5); missing.outputs = [{ unit: "pcs" }];
  const tooMany = job(5, { returned: 2, rework: 9 });
  const noQuantity = job(5); noQuantity.issues.push({ at: "2026-12-06T05:00:00Z", lines: [{ kind: "rework", unit: "pcs" }] });
  for (const odd of [missing, tooMany, noQuantity]) assert.equal(see([...four, odd]), null);
});

test("ten jobs are listed and the rest are counted", () => {
  const view = see(Array.from({ length: 14 }, (_, n) => job(n + 1, { rework: 1 })))!;
  assert.equal(view.rows.length, 10);
  assert.equal(view.more, "The latest 10 of 14 jobs with rework.");
  assert.equal(view.rows[0].value, "1 pc");
});

test("a read that is cut short is never a count", async () => {
  const page = (total: number) => async (from: number, to: number) => ({ data: Array.from({ length: Math.max(0, Math.min(total, to + 1) - from) }, (_, n) => n), error: null });
  assert.equal((await everyRow(page(1200), 2000))!.length, 1200);
  assert.equal(await everyRow(page(2001), 2000), null);
  assert.equal(await everyRow(page(1), 0), null);
  assert.deepEqual(await everyRow(page(0), 0), []);
  await assert.rejects(everyRow(async () => ({ data: null, error: { message: "x" } }), 10));
  assert.equal((await rowsForIds(Array.from({ length: 250 }, String), async (ids) => ({ data: ids, error: null }), 300))!.length, 250);
  assert.equal(await rowsForIds(Array.from({ length: 250 }, String), async (ids) => ({ data: ids, error: null }), 240), null);
});

test("only people who may read worker history, checked before any read", () => {
  for (const role of ["owner", "admin", "manager", "production"] as const) assert.equal(mayReadWorkerHistory(role, BRANCH, []), true);
  for (const role of ["sales", "purchase", "inventory", "viewer"] as const) assert.equal(mayReadWorkerHistory(role, BRANCH, []), false);
  assert.equal(mayReadWorkerHistory("manager", BRANCH, [{ company_entity_id: BRANCH, permissions: { view_external_worker_ledger: false } }]), false);
  assert.equal(mayReadWorkerHistory("manager", BRANCH, [{ company_entity_id: "other", permissions: { view_external_worker_ledger: false } }]), true);
  const reader = readFileSync("lib/server/checks/worker-pieces.ts", "utf8");
  assert.ok(reader.indexOf("productionAccess(actor, entity)") < reader.indexOf("createSupabaseAdminClient();"));
  assert.ok(reader.indexOf("if (!mayReadWorkerHistory(") < reader.indexOf("createSupabaseAdminClient();"));
  for (const filter of ['"production_jobs.business_group_id", actor.businessGroupId', '"production_jobs.company_entity_id", entity']) assert.ok(reader.includes(filter));
  assert.doesNotMatch(reader, /\.(insert|update|delete|upsert|rpc)\(/);
});

test("plain words, and nobody is compared", () => {
  const words = JSON.stringify(see([job(1, { rework: 4 }), job(2), job(3), job(4), job(5)])) + readFileSync("components/threadflo/checks/WorkerPieces.tsx", "utf8");
  assert.doesNotMatch(words, /\b(agent|AI|engine|insight|rejected|score|rank|best|worst|average)\b|—|%/i);
});
