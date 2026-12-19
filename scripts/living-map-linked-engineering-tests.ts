import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { captureOrigin, originKey, originSelection, repositoryOrigin, type CapturedOrigin, type RepositoryOrigin } from "../lib/observability/engineering-origin";
import { hash } from "./engineering-control-plane/contract.mjs";
import { approvedPlan, verifierIdentity } from "./engineering-control-plane/phase4/contracts.mjs";
import { followUpFor, WorkspaceStore } from "./engineering-control-plane/phase4/state.mjs";
import { git } from "./engineering-control-plane/phase4/baseline.mjs";
import { assertIntegratedTree } from "./engineering-control-plane/phase4/verify-integration.mjs";
import { goalHref, intakeHref, workspaceLocation, workspaceRoute } from "../app/internal/control-room/goals/workspace-location";

const source = "a".repeat(40);
const pin = { repository: "https://github.com/Mady356/threadflo.git", baseline: "b".repeat(40), ref: "refs/heads/codex/integration" };
const key = originKey("finding", "TF-13");
const writePath = "app/internal/control-room/evidence.tsx";
const selector = (packet: RepositoryOrigin) => ({ kind: packet.kind, id: packet.id, revision: packet.revision, digest: packet.digest });
const parsedPlan = (path = writePath) => approvedPlan(JSON.stringify({
  interpretation: "Explain snapshot consistency", systems: ["Control Room"], reads: [path], checks: [],
  acceptance: ["Show the existing limited read guarantee"], risks: [], requirements: "One scoped copy change",
  tasks: [{ id: "coverage", title: "Explain existing coverage", depends: [], writes: [path] }],
}), () => true);

function submit(store: WorkspaceStore, packet: CapturedOrigin, idempotencyKey = randomUUID()) {
  const command = { action: "submit", key: idempotencyKey, objective: "Explain non-transactional workflow evidence in the operator inspector",
    origin: selector(packet) };
  return { id: store.dispatch("founder", command, pin, packet), command };
}

function command(store: WorkspaceStore, id: string, action: string, packet: RepositoryOrigin | null, additional = {}, selection = pin) {
  const goal = store.viewWorkspace(id);
  return store.dispatch("founder", { id, key: randomUUID(), action, digest: goal.digest, fence: goal.fence, ...additional }, selection, packet);
}

test("server records reject fabricated selectors and preserve source and observation provenance", async () => {
  const packet = repositoryOrigin(key, source);
  assert.equal(packet.recordedStatus, "partial");
  assert.equal(repositoryOrigin(key, "c".repeat(40)).digest, packet.digest);
  const request = originSelection({ ...selector(packet), observationDays: 7 });
  assert.equal(repositoryOrigin(request, source).digest, packet.digest);
  assert.equal(repositoryOrigin(packet, source).digest, packet.digest);
  assert.throws(() => originSelection({ ...selector(packet), evidence: ["fabricated"] }), /invalid_origin/);
  assert.throws(() => repositoryOrigin(originKey("investigation", "ENG-999"), source), /origin_not_found/);
  await assert.rejects(() => captureOrigin({ ...selector(packet), revision: pin.baseline }, packet), /origin_changed/);
  await assert.rejects(() => captureOrigin({ ...selector(packet), digest: "0".repeat(64) }, packet), /origin_changed/);

  const window = { days: 7, from: "2026-12-01T00:00:00Z", to: "2026-12-08T00:00:00Z" };
  const captured = await captureOrigin({ ...selector(packet), observationDays: 7 }, packet, async () => ({
    window, metric: { source: "Living Map workflow metrics", scope: "global_operator", observedAt: window.to, state: "insufficient",
      reason: "one_or_more_rates_withheld", value: { window, results: [], inputs: [{
        source: "ops_events", recordsRead: 100, rowLimit: 100, available: true, truncated: true, reason: "row_limit_reached", consistency: null,
      }] } },
  }));
  assert.equal(captured.observation?.window.from, window.from);
  assert.equal(captured.observation?.scope, "global_operator");
  assert.equal(captured.observation?.state, "insufficient");
  assert.equal(captured.observation?.coverage[0].truncated, true);
  assert.equal(captured.observation?.environment, "local_operator_view");
});

test("linked creation replays by idempotency key and unsupported investigations are handoffs", async t => {
  const store = new WorkspaceStore(":memory:");
  t.after(() => store.close());
  const packet = await captureOrigin(selector(repositoryOrigin(key, source)), repositoryOrigin(key, source));
  const { id, command: input } = submit(store, packet);
  assert.equal(store.commandReceipt("founder", input), id);
  assert.equal(store.dispatch("founder", input, pin), id);
  assert.throws(() => store.dispatch("founder", { ...input, objective: "Different scope" }, pin, packet), /idempotency_conflict/);
  assert.throws(() => store.dispatch("founder", { ...input, key: randomUUID() }, pin), /invalid_origin/);
  assert.equal(store.viewWorkspace(id).source, pin.baseline);
  assert.equal(store.origin(id)?.captured.revision, source);
  const followup = submit(store, packet);
  assert.notEqual(followup.id, id);
  assert.equal(store.linkedWork(key, pin).goals.length, 2);
  const legacy = store.dispatch("founder", { action: "submit", key: randomUUID(), objective: "An unlinked goal" }, pin);
  assert.equal(store.origin(legacy), null);

  const report = repositoryOrigin(originKey("investigation", "ENG-005"), source);
  const out = submit(store, await captureOrigin(selector(report), report)).id;
  assert.equal(store.viewWorkspace(out).stage, "handoff");
  assert.equal(store.viewWorkspace(out).status, "paused");
  assert.equal(store.status(out).approval, undefined);
  assert.throws(() => command(store, out, "resume", report), /scope_unsupported/);
  assert.throws(() => store.claim(out), /no matching approval/);
  const supported = repositoryOrigin(originKey("investigation", "ENG-006"), source);
  assert.equal(store.viewWorkspace(submit(store, await captureOrigin(selector(supported), supported)).id).status, "queued");
});

test("a linked goal preserves origin and handoff through restart, delivery and correction", async t => {
  const root = mkdtempSync(join(tmpdir(), "linked-engineering-test-"));
  const filename = join(root, "state.sqlite");
  let store = new WorkspaceStore(filename);
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const record = repositoryOrigin(key, source);
  const packet = await captureOrigin(selector(record), record);
  const { id } = submit(store, packet);
  const discovery = store.claim(id);
  const step = store.begin(id, discovery.fence, discovery.spec.budget)!;
  store.verifying(id, discovery.fence, step.id, 50);
  assert.throws(() => store.discoveredWorkspace(id, discovery.fence, step.id, parsedPlan("lib/living-map/engineering-coordination.ts")), /scope_unsupported/);
  assert(store.discoveredWorkspace(id, discovery.fence, step.id, parsedPlan()));
  const planDigest = store.viewWorkspace(id).planDigest;
  const updated = { ...packet, revision: "c".repeat(40), digest: "e".repeat(64), summary: "Changed evidence" };
  assert.throws(() => command(store, id, "approve", updated, { planDigest }), /origin_changed/);
  assert.throws(() => command(store, id, "approve", packet, { planDigest }, { ...pin, baseline: "d".repeat(40) }), /baseline_advanced/);
  command(store, id, "approve", packet, { planDigest });
  const run = store.claim(id, 999999);
  const attempt = store.begin(id, run.fence, run.spec.budget)!;
  const task = store.workspace(id).plan.tasks[0];
  store.taskStart(id, run.fence, attempt.id, task);
  store.verifying(id, run.fence, attempt.id, 80);
  assert(store.handoff(id, run.fence, attempt.id, task, { [writePath]: "Synthetic verified edit" }));
  const initial = store.viewWorkspace(id).tasks[0].handoff;
  store.close();
  store = new WorkspaceStore(filename);
  store.recover(id);
  assert.deepEqual(store.viewWorkspace(id).tasks[0].handoff, initial);
  assert.deepEqual(store.origin(id)?.captured, packet);
  command(store, id, "resume", packet);
  const resumed = store.claim(id);
  const failedRepair = store.begin(id, resumed.fence, resumed.spec.budget)!;
  store.progress(id, resumed.fence, null, "acceptance.check", { check: "types", passed: false });
  store.progress(id, resumed.fence, failedRepair.id, "model.session", { stage: "correction" });
  assert.equal(store.linkedWork(key, pin).goals[0].correction, "Repairing required checks: types");
  store.stop(id, resumed.fence, "failed", "model_token_budget");
  assert.equal(store.viewWorkspace(id).checkRepairRetry, true);
  command(store, id, "resume", packet);
  assert.equal(store.viewWorkspace(id).stage, "implementation");
  assert.equal(store.viewWorkspace(id).approved, planDigest);
  const interrupted = store.claim(id);
  store.stop(id, interrupted.fence, "failed", "workspace_execution_unavailable");
  assert.equal(store.linkedWork(key, pin).goals[0].checkRepairRetry, true);
  command(store, id, "resume", packet);
  const startedWithExpiredDeadline = store.claim(id);
  // Fixture for a retry dispatched after the original deadline while the verifier was down.
  const priorDeadline = Date.now() - 10_000;
  store.write("UPDATE goals SET deadline=? WHERE id=?", priorDeadline, id);
  store.stop(id, startedWithExpiredDeadline.fence, "failed", "budget_exhausted");
  assert.equal(store.viewWorkspace(id).checkRepairRetry, true);
  const dispatches = store.all("SELECT id,at FROM events WHERE goal=? AND kind='dispatch.claimed' ORDER BY id", id);
  const firstImplementation = dispatches[1];
  const firstAt = Number(firstImplementation.at), firstEvent = Number(firstImplementation.id);
  store.write("UPDATE events SET at=? WHERE id=?", firstAt - 2 * resumed.spec.budget.wallMs, firstEvent);
  assert.equal(store.viewWorkspace(id).checkRepairRetry, false);
  assert.throws(() => command(store, id, "resume", packet), /invalid_transition/);
  store.write("UPDATE events SET at=? WHERE id=?", firstAt - 10_000, firstEvent);
  command(store, id, "resume", packet);
  const retryReceipt = store.viewWorkspace(id).events.findLast(event => event.kind === "verification.requested");
  assert(retryReceipt?.details.remainingWallMs > 0);
  assert(retryReceipt?.details.remainingWallMs <= resumed.spec.budget.wallMs - 10_000);
  const repaired = store.claim(id);
  const patch = "synthetic isolated fixture patch", artifact = hash(patch);
  const repair = store.begin(id, repaired.fence, repaired.spec.budget)!;
  store.verifying(id, repaired.fence, repair.id, 60);
  assert(store.correctionHandoff(id, repaired.fence, repair.id, { [writePath]: "saved repair" }, [writePath], artifact));
  store.progress(id, repaired.fence, null, "acceptance.check", { check: "living-map", passed: false, candidate: artifact });
  store.stop(id, repaired.fence, "failed", "budget_exhausted");
  assert.equal(store.viewWorkspace(id).checkRepairVerificationOnly, true);
  command(store, id, "resume", packet);
  assert.equal(store.viewWorkspace(id).stage, "verification_retry");
  assert.equal(store.workspace(id).edits[writePath], "saved repair");
  const rechecked = store.claim(id);
  const review = store.begin(id, rechecked.fence, rechecked.spec.budget)!;
  store.verifying(id, rechecked.fence, review.id, 60);
  const verification = verifierIdentity(rechecked.spec, artifact, {});
  assert(store.settle(id, rechecked.fence, review.id, {
    passed: true, source: pin.baseline, artifact, verification, checks: [{ check: "types", passed: true }],
  }, { result: "ready", finding: "Synthetic review record" }, { patch, name: "fixture.patch", sha256: artifact }));
  command(store, id, "authorize_delivery", packet, { patch: artifact });
  const candidate = "1".repeat(40);
  store.write("UPDATE workspace_goals SET delivery=? WHERE goal=?", JSON.stringify({ candidate, destination: "local-review" }), id);
  store.event(id, null, "ci.observed", { candidate: "2".repeat(40), artifact, state: "success" });
  const linked = store.linkedWork(key, pin).goals[0];
  assert.equal(linked.ci, null);
  assert.equal(linked.followUp?.state, "awaiting_integration");
  assert.equal(linked.followUp?.candidateVerified, true);
  assert.equal(store.origin(id)?.captured.recordedStatus, "partial");
  command(store, id, "request_changes", packet, { patch: artifact, text: "Account for the existing snapshot limitation." });
  const corrected = store.linkedWork(key, pin).goals[0];
  assert.equal(corrected.artifact, null);
  assert.equal(corrected.deliveryApproved, false);
  assert.equal(corrected.correction, "Account for the existing snapshot limitation.");
  assert.equal(store.one("SELECT digest FROM workspace_candidates WHERE goal=?", id)?.digest, artifact);
  command(store, id, "pause", null);
  command(store, id, "revalidate_origin", updated, { originDigest: updated.digest, originRevision: updated.revision });
  assert.equal(store.origin(id)?.captured.digest, packet.digest);
  assert.equal(store.origin(id)?.reviewed.digest, updated.digest);
  assert.equal(store.viewWorkspace(id).approved, null);
});

test("goal routes distinguish selection, linked intake and new intake", () => {
  const first = "cd4db028-8794-442d-9ab9-32c4e557222d";
  const next = "14c1ab47-9621-4cb1-b4d0-8874ff230cad";
  const route = (href: string) => workspaceLocation(new URL(href, "http://localhost").searchParams);
  const history = [goalHref(first), goalHref(next), workspaceRoute, intakeHref(key) + "&days=30"];

  assert.deepEqual(history.map(href => route(href).id), [first, next, null, null]);
  assert.deepEqual(history.map(href => route(href).origin), [null, null, null, key]);
  assert.equal(route(history[3]).days, 30);
  assert.equal(route(history[1]).href, goalHref(next));
  assert.equal(route(goalHref(first) + "&originKind=finding&originId=TF-13").href, goalHref(first));
  assert.equal(route(intakeHref(key) + "&id=invalid").href, workspaceRoute);
  assert.equal(route(goalHref(first) + "&id=" + next).href, workspaceRoute);
  assert.equal(route(intakeHref({ kind: "investigation", id: "ENG-005" })).origin?.id, "ENG-005");
});

test("integration is append-only, exact to the current candidate and revision, and replay safe", async t => {
  const store = new WorkspaceStore(":memory:");
  t.after(() => store.close());
  const record = repositoryOrigin(key, source);
  const packet = await captureOrigin(selector(record), record);
  const { id } = submit(store, packet);
  const discovery = store.claim(id);
  const discoveryAttempt = store.begin(id, discovery.fence, discovery.spec.budget)!;
  store.verifying(id, discovery.fence, discoveryAttempt.id, 20);
  const plan = parsedPlan();
  assert(store.discoveredWorkspace(id, discovery.fence, discoveryAttempt.id, plan));
  command(store, id, "approve", packet, { planDigest: store.viewWorkspace(id).planDigest });
  const run = store.claim(id);
  const attempt = store.begin(id, run.fence, run.spec.budget)!;
  store.verifying(id, run.fence, attempt.id, 20);
  const patch = "unchanged reviewed fixture", artifact = hash(patch);
  const checks: string[] = plan.checks;
  const inputs = { image: "sha256:" + hash("image"), lock: hash("lock"), manifest: hash("manifest"),
    recipe: hash("recipe"), checks };
  const candidateVerifier = verifierIdentity(run.spec, artifact, inputs);
  const checkList = (revision: string, verification: string, allPassed: boolean) =>
    checks.map((check, index) => ({ check, source: revision, artifact, verification, elapsedMs: 80, passed: allPassed || index !== 0 }));
  const reviewed = { result: "ready", source: pin.baseline, artifact, verification: candidateVerifier.key };
  assert(store.settle(id, run.fence, attempt.id, {
    passed: true, source: pin.baseline, artifact, verification: candidateVerifier,
    checks: checkList(pin.baseline, candidateVerifier.key, true).map(check => ({ ...check, candidate: artifact })),
  }, reviewed, { patch, sha256: artifact, name: "fixture.patch" }));
  assert.throws(() => store.integrationSubject(id), /integration_authority_missing/);
  command(store, id, "authorize_delivery", packet, { patch: artifact });
  const delivery = { source: pin.baseline, destination: "local-review", sha256: artifact, verification: candidateVerifier.key,
    candidate: "8".repeat(40), tree: "7".repeat(40), files: [writePath] };
  store.write("UPDATE workspace_goals SET delivery=? WHERE goal=?", JSON.stringify(delivery), id);
  const subject = store.integrationSubject(id);
  const integrated = { ...pin, baseline: "9".repeat(40) };
  const verifier = verifierIdentity({ ...run.spec, baseline: integrated.baseline }, artifact, { ...inputs, integration: hash("protocol") });
  const receipt = { id: randomUUID(), subject, revision: integrated.baseline, environment: "local_offline",
    observedAt: new Date().toISOString(), verifier, checks: checkList(integrated.baseline, verifier.key, true) };
  assert.throws(() => command(store, id, "record_integration", packet, { receipt }), /invalid_command/);
  assert.throws(() => store.recordIntegration(id, { ...receipt, subject: { ...subject, artifact: hash("wrong") } }), /integration_receipt_mismatch/);
  assert.throws(() => store.recordIntegration(id, { ...receipt, revision: "0".repeat(40) }), /integration_receipt_mismatch/);
  assert.throws(() => store.recordIntegration(id, { ...receipt, checks: receipt.checks.slice(1) }), /integration_receipt_mismatch/);
  assert.throws(() => store.recordIntegration(id, { ...receipt, checks: checkList(pin.baseline, verifier.key, true) }), /integration_receipt_mismatch/);
  assert.equal(store.integrationHistory(id).length, 0);
  const failed = { ...receipt, id: randomUUID(), checks: checkList(integrated.baseline, verifier.key, false) };
  assert.equal(store.recordIntegration(id, failed).passed, false);
  assert.equal(followUpFor(store.viewWorkspace(id, integrated))?.state, "failed");
  assert.equal(store.recordIntegration(id, receipt).passed, true);
  assert.equal(store.recordIntegration(id, receipt).passed, true);
  assert.equal(store.integrationHistory(id).length, 2);
  assert.throws(() => store.recordIntegration(id, { ...receipt, checks: failed.checks }), /integration_receipt_conflict/);
  assert.equal(store.linkedWork(key, integrated).goals[0].followUp?.state, "verified");
  assert.equal(followUpFor(store.viewWorkspace(id, pin))?.state, "stale");
  command(store, id, "request_changes", packet, { patch: artifact, text: "Revise the saved candidate." });
  assert.equal(followUpFor(store.viewWorkspace(id, integrated))?.state, "mismatched");
  assert.equal(store.integrationHistory(id)[0].subject.candidate, delivery.candidate);
  assert.equal(store.integrationHistory(id)[1].passed, false);
  assert.deepEqual(store.origin(id)?.captured, packet);
});

test("integration accepts intervening work and requires renewed review when reviewed bytes differ", t => {
  const root = mkdtempSync(join(tmpdir(), "test-integrated-tree-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (...args: string[]) => git(root, ...args).trimEnd();
  run("init", "-q");
  run("config", "user.name", "Integration fixture");
  run("config", "user.email", "fixture@example.invalid");
  run("config", "commit.gpgsign", "false");
  mkdirSync(join(root, "app/internal/control-room"), { recursive: true });
  const target = join(root, writePath);
  writeFileSync(target, "original\n");
  run("add", "--", writePath);
  run("commit", "-qm", "baseline");
  const source = run("rev-parse", "HEAD");
  writeFileSync(target, "reviewed\n");
  run("add", "--", writePath);
  run("commit", "-qm", "reviewed candidate");
  const candidate = run("rev-parse", "HEAD");
  const candidateTree = run("rev-parse", candidate + "^{tree}");
  const patch = git(root, "diff", source, candidate);
  const subject = { source, candidate, candidateTree, artifact: hash(patch), files: [writePath] };
  run("checkout", "-qb", "integration", source);
  writeFileSync(join(root, "other.txt"), "intervening work\n");
  run("add", "--", "other.txt");
  run("commit", "-qm", "intervening work");
  const unrelated = run("rev-parse", "HEAD");
  const scratch = () => mkdtempSync(join(root, "receipt-"));
  assert.throws(() => assertIntegratedTree(root, scratch(), subject, patch, unrelated), /integration_candidate_changed/);
  run("cherry-pick", candidate);
  const integrated = run("rev-parse", "HEAD");
  assertIntegratedTree(root, scratch(), subject, patch, integrated);
  assert.throws(() => assertIntegratedTree(root, scratch(), { ...subject, artifact: hash("wrong") }, patch, integrated), /integration_candidate_mismatch/);
  writeFileSync(target, "unreviewed resolution\n");
  run("add", "--", writePath);
  run("commit", "-qm", "changed reviewed bytes");
  assert.throws(() => assertIntegratedTree(root, scratch(), subject, patch, run("rev-parse", "HEAD")), /integration_candidate_changed/);
});
