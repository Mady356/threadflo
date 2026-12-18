/**
 * Background snapshot loads for one account share a request; a refresh after a commit never
 * reuses a request that started before the commit, and answers are numbered in request order.
 * Usage: NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase node --import tsx scripts/perf/snapshot-request-tests.ts
 */
import assert from "node:assert/strict";

(globalThis as unknown as { window: object }).window = {};
process.env.NEXT_PUBLIC_OPERATIONAL_BACKEND = "supabase";
const pending: Array<(body: unknown) => void> = [];
let calls = 0;
globalThis.fetch = (async () => {
  calls++;
  const body = await new Promise((resolve) => pending.push(resolve));
  return new Response(JSON.stringify(body), { status: 200 });
}) as typeof fetch;

async function main() {
  const { hydrateOperationalFromServer } = await import("../../lib/operational/hydrate");
  const { refreshOperationalCache } = await import("../../lib/operational/commit");
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  const a = hydrateOperationalFromServer("user:biz"), b = hydrateOperationalFromServer("user:biz");
  assert.equal(a, b, "two screens share one background request");
  assert.equal(calls, 1);
  const other = hydrateOperationalFromServer("other:biz");
  assert.notEqual(other, a, "another account never shares it");
  assert.equal(calls, 2);

  const refreshed = refreshOperationalCache("user:biz");
  assert.equal(calls, 3, "a refresh after a commit makes a new request");
  hydrateOperationalFromServer("user:biz");
  assert.equal(calls, 3, "later background loads join the post-commit request");

  // The pre-commit request finishes first: it must not drop the post-commit request from sharing.
  pending[0]({ data: { products: ["before commit"] }, complete: true });
  await a; await tick();
  hydrateOperationalFromServer("user:biz");
  assert.equal(calls, 3, "the older request finishing did not remove the newer shared request");
  pending[2]({ data: { products: ["after commit"] }, complete: true });
  pending[1]({ data: {}, complete: true });
  const [old, fresh] = await Promise.all([a, refreshed]);
  assert.ok(old.requestSeq < fresh.requestSeq, "answers are numbered in request order");
  await tick();
  const next = hydrateOperationalFromServer("user:biz");
  assert.ok(next, "a new background load after everything finished");
  assert.equal(calls, 4, "the finished requests left no stale entry behind");
  console.log("snapshot requests: 9/9 checks passed");
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
