/**
 * Security unit checks for operational authz helpers (no live DB required).
 * Run: npm run test:ops-security
 */
import assert from "node:assert/strict";
import { runAuthOnboardingTests } from "./auth-onboarding-tests";
import { databaseKeyBindingProblems } from "../lib/server/environment";
import { assertOperationRole, hashPayload, idempotencyReplayDecision } from "../lib/server/operational/authz";
import { AuthError } from "../lib/server/auth";
import { limitsHit, scopeOperationalRows } from "../lib/server/operational/snapshot";

async function main() {
  await runAuthOnboardingTests();
  const a = hashPayload({ product_id: "p1", quantity: 2 });
  const b = hashPayload({ product_id: "p1", quantity: 2 });
  const c = hashPayload({ product_id: "p1", quantity: 3 });
  assert.equal(a, b);
  assert.notEqual(a, c);

  assert.equal(idempotencyReplayDecision(null, a), "start");
  assert.equal(idempotencyReplayDecision({ status: "committed", request_hash: a }, a), "replay");
  assert.equal(idempotencyReplayDecision({ status: "committed", request_hash: a }, c), "mismatch");
  assert.equal(idempotencyReplayDecision({ status: "in_progress", request_hash: a }, a), "in_progress");
  assert.equal(idempotencyReplayDecision({ status: "failed", request_hash: a }, c), "start");

  assert.doesNotThrow(() => assertOperationRole("sales", "sale"));
  assert.doesNotThrow(() => assertOperationRole("purchase", "purchase_inward"));
  assert.doesNotThrow(() => assertOperationRole("production", "job_issue"));
  assert.throws(() => assertOperationRole("sales", "purchase_inward"), (error: unknown) => error instanceof AuthError && error.status === 403);
  assert.throws(() => assertOperationRole("purchase", "sale"), (error: unknown) => error instanceof AuthError && error.status === 403);
  assert.throws(() => assertOperationRole("viewer", "godown_transfer"), (error: unknown) => error instanceof AuthError && error.status === 403);

  const ours = new Set(["purchase-a", "sale-a", "job-a"]);
  const scoped = scopeOperationalRows({
    purchaseIds: new Set(["purchase-a"]),
    saleIds: new Set(["sale-a"]),
    jobIds: new Set(["job-a"]),
    purchaseLines: [
      { purchase_entry_id: "purchase-a", id: "line-a" },
      { purchase_entry_id: "purchase-b", id: "line-b" },
    ],
    saleLines: [
      { sale_entry_id: "sale-a", id: "sline-a" },
      { sale_entry_id: "sale-other", id: "sline-b" },
    ],
    jobIssueSlips: [
      { job_id: "job-a", id: "slip-a" },
      { job_id: "job-other", id: "slip-b" },
    ],
    jobReceiveRecords: [
      { job_id: "job-a", id: "recv-a" },
      { job_id: null, id: "orphan" },
      { id: "orphan-missing" },
      { job_id: "job-other", id: "recv-b" },
    ],
    purchaseReturns: [
      { purchase_entry_id: "purchase-a", id: "ret-a" },
      { purchase_entry_id: "purchase-b", id: "ret-b" },
    ],
  });
  assert.deepEqual(scoped.purchaseLines.map((row) => row.id), ["line-a"]);
  assert.deepEqual(scoped.saleLines.map((row) => row.id), ["sline-a"]);
  assert.deepEqual(scoped.jobIssueSlips.map((row) => row.id), ["slip-a"]);
  assert.deepEqual(scoped.jobReceiveRecords.map((row) => row.id), ["recv-a"]);
  assert.deepEqual(scoped.purchaseReturns.map((row) => row.id), ["ret-a"]);
  assert.equal(ours.has("purchase-a"), true);

  assert.deepEqual(limitsHit([
    { name: "products", rows: 10, limit: 10 },
    { name: "sales", rows: 3, limit: 2000 },
  ]), ["products"]);

  const jwt = (ref: string, role: string) => {
    const payload = Buffer.from(JSON.stringify({ ref, role })).toString("base64url");
    return `h.${payload}.s`;
  };
  const stagingUrl = "https://zfxfdnwidxkwbznmnwoy.supabase.co";
  const productionUrl = "https://hedaspnaeqwekzdeuukd.supabase.co";
  assert.deepEqual(databaseKeyBindingProblems({
    declaredEnv: "staging",
    url: stagingUrl,
    anonKey: jwt("zfxfdnwidxkwbznmnwoy", "anon"),
    serviceKey: jwt("zfxfdnwidxkwbznmnwoy", "service_role"),
  }), []);
  assert.ok(databaseKeyBindingProblems({
    declaredEnv: "production",
    url: stagingUrl,
    anonKey: jwt("zfxfdnwidxkwbznmnwoy", "anon"),
    serviceKey: jwt("zfxfdnwidxkwbznmnwoy", "service_role"),
  }).length > 0);
  assert.ok(databaseKeyBindingProblems({
    declaredEnv: "production",
    url: productionUrl,
    anonKey: jwt("hedaspnaeqwekzdeuukd", "anon"),
    serviceKey: jwt("zfxfdnwidxkwbznmnwoy", "service_role"),
  }).some((problem) => problem.includes("does not match")));
  assert.ok(databaseKeyBindingProblems({
    declaredEnv: "staging",
    url: productionUrl,
    anonKey: jwt("hedaspnaeqwekzdeuukd", "anon"),
  }).some((problem) => problem.includes("Staging must not")));
  assert.deepEqual(databaseKeyBindingProblems({
    declaredEnv: "production",
    url: productionUrl,
    anonKey: jwt("hedaspnaeqwekzdeuukd", "anon"),
    serviceKey: jwt("hedaspnaeqwekzdeuukd", "service_role"),
    operationalBackend: "supabase",
  }), []);
  assert.deepEqual(databaseKeyBindingProblems({
    declaredEnv: "production",
    url: productionUrl,
    anonKey: jwt("hedaspnaeqwekzdeuukd", "anon"),
    operationalBackend: "supabase",
    requireServiceKey: false,
  }), []);
  assert.ok(databaseKeyBindingProblems({
    declaredEnv: "production",
    url: productionUrl,
    anonKey: jwt("hedaspnaeqwekzdeuukd", "anon"),
    operationalBackend: "supabase",
    requireServiceKey: true,
  }).some((problem) => problem.includes("belong to another project")));
  assert.ok(databaseKeyBindingProblems({
    declaredEnv: "production",
    url: productionUrl,
    anonKey: jwt("hedaspnaeqwekzdeuukd", "anon"),
    serviceKey: jwt("hedaspnaeqwekzdeuukd", "service_role"),
  }).some((problem) => problem.includes("operational backend is disabled")));
  assert.ok(databaseKeyBindingProblems({
    nodeEnv: "production",
    url: stagingUrl,
    anonKey: jwt("zfxfdnwidxkwbznmnwoy", "anon"),
    serviceKey: jwt("zfxfdnwidxkwbznmnwoy", "service_role"),
  }).some((problem) => problem.includes("Declared environment is missing")));
  assert.ok(databaseKeyBindingProblems({
    declaredEnv: "production",
    url: stagingUrl,
    anonKey: jwt("zfxfdnwidxkwbznmnwoy", "anon"),
    serviceKey: jwt("zfxfdnwidxkwbznmnwoy", "service_role"),
    operationalBackend: "supabase",
  }).some((problem) => problem.includes("wrong project")));
  assert.ok(databaseKeyBindingProblems({
    vercelEnv: "production",
    declaredEnv: "production",
    url: productionUrl,
    anonKey: jwt("zfxfdnwidxkwbznmnwoy", "anon"),
    serviceKey: jwt("zfxfdnwidxkwbznmnwoy", "service_role"),
    operationalBackend: "supabase",
  }).some((problem) => problem.includes("belong to another project")));
  assert.deepEqual(databaseKeyBindingProblems({
    nodeEnv: "production",
    nextPhase: "phase-production-build",
    url: stagingUrl,
    anonKey: jwt("zfxfdnwidxkwbznmnwoy", "anon"),
    serviceKey: jwt("zfxfdnwidxkwbznmnwoy", "service_role"),
  }), []);
  assert.deepEqual(databaseKeyBindingProblems({
    nodeEnv: "development",
    url: stagingUrl,
    anonKey: jwt("zfxfdnwidxkwbznmnwoy", "anon"),
    serviceKey: jwt("zfxfdnwidxkwbznmnwoy", "service_role"),
  }), []);
  assert.ok(databaseKeyBindingProblems({
    nodeEnv: "development",
    url: productionUrl,
    anonKey: jwt("hedaspnaeqwekzdeuukd", "anon"),
    serviceKey: jwt("hedaspnaeqwekzdeuukd", "service_role"),
  }).some((problem) => problem.includes("Local development must stay on the staging")));
  assert.deepEqual(databaseKeyBindingProblems({
    declaredEnv: "production",
    url: productionUrl,
    anonKey: `sb_publishable_${"a".repeat(31)}`,
    serviceKey: `sb_secret_${"b".repeat(20)}`,
    operationalBackend: "supabase",
  }), []);
  assert.ok(databaseKeyBindingProblems({
    declaredEnv: "staging",
    url: productionUrl,
    anonKey: `sb_publishable_${"a".repeat(31)}`,
    operationalBackend: "supabase",
  }).some((problem) => problem.includes("Staging must not")));

  console.log(JSON.stringify({ ok: true, hashStable: true, roles: true, orphansDropped: true, keyBinding: true, authOnboarding: true }));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
