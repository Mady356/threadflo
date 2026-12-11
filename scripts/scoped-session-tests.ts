import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { projectComponentRegistry } from "../lib/living-map/component-workspace";
import { syncDecision, verifyPinnedDecisions } from "../lib/living-map/decision-authority";
import { contextChanges, publishedAssessments, publishedItemGoals, sessionAccess, sessionCommand, sessionFor, synchronizeDecision } from "../lib/living-map/scoped-session-service";
import { itemGoal } from "../lib/living-map/directory-items";
import { verifySessionDecisions } from "../lib/living-map/session-decision-verification";
import { SharedKnowledge } from "../lib/living-map/shared-knowledge";
import { currentBaseline } from "../scripts/engineering-control-plane/phase4/baseline.mjs";
import { WorkspaceStore } from "../scripts/engineering-control-plane/phase4/state.mjs";
import type { Decision } from "../lib/living-map/scoped-session";

const founder = { id: "54000000-0000-4000-8000-000000000001", founder: true };
const production = "module:production";
const decisionChapter = "1BdZkSM-xQZrUFpFvNwiVzhQPin08TTl4g0dyTlxqffo";
const heading = "Threadflo Control Room decision records";
function environment(t: TestContext, mode: string) {
  const prior = { ...process.env };
  process.env.THREADFLO_BRAIN_MODE = mode;
  t.after(() => {
    for (const name of ["THREADFLO_BRAIN_MODE", "THREADFLO_BRAIN_EDITOR_TOKEN", "THREADFLO_BRAIN_TAB"]) {
      if (prior[name] === undefined) delete process.env[name];
      else process.env[name] = prior[name];
    }
  });
}

test("HQ goal approval preserves old context and outputs remain bound to the authorized session and target", t => {
  environment(t, "fixture");
  const root = mkdtempSync(join(tmpdir(), "threadflo-hq-scope-"));
  const db = join(root, "state.sqlite");
  const ledger = new SharedKnowledge(db);
  const goals = new WorkspaceStore(db);
  t.after(() => { goals.close(); ledger.close(); rmSync(root, { force: true, recursive: true }); });
  const registry = projectComponentRegistry(null, () => null);
  const registered = itemGoal(registry.components.find(item => item.id === production)!)!;
  const cofounder = { id: "54000000-0000-4000-8000-000000000002", founder: true };
  const contributor = { id: "client:production", founder: false, read: [production], write: [production] };
  const readOnly = { ...contributor, write: [] };
  const session = randomUUID();
  const parallel = randomUUID();
  const run = (action: string, input: object, principal = founder, target = session) =>
    sessionCommand(ledger, goals, principal, registry, { action, key: randomUUID(), session: target, input, version: ledger.session(target)?.version });
  const criteria = ["A successful scan opens the matching product."];
  const draft = { title: "Production scan flow", objective: "Review barcode navigation.", completionCriteria: criteria,
    components: [production], writable: [production], participants: [contributor.id, cofounder.id] };
  run("create", draft);
  run("create", { ...draft, participants: [] }, founder, parallel);

  const id = randomUUID();
  const output = { id, component: production, title: "Barcode flow", summary: "One synthetic outcome.", source: "https://example.com/design" };
  assert.throws(() => run("record_output", output, readOnly), /scope_denied/);
  assert.throws(() => run("record_output", { ...output, component: "module:sales" }, contributor), /scope_denied/);
  run("record_output", output, contributor);
  run("record_output", { ...output, id: randomUUID(), title: "Private result" }, founder, parallel);
  const visible = ledger.recentOutputs(production, session => sessionAccess(session, cofounder));
  assert.deepEqual(visible.map(record => record.id), [id]);
  assert.deepEqual(visible[0].target, { objective: draft.objective, completionCriteria: criteria });
  assert.deepEqual(visible[0].goal, { text: registered, revision: null });
  assert.throws(() => run("edit", { completionCriteria: ["Rewrite the criteria."] }, readOnly), /scope_denied/);
  run("edit", { completionCriteria: ["Review both outcomes."] });
  assert.deepEqual(ledger.session(session)?.outputs?.[0].target.completionCriteria, criteria);

  const assessment = { id: randomUUID(), item: production, goal: registered, score: 2, rationale: "Synthetic evidence.",
    evidence: ["https://example.com/design"], milestone: "Review the matching product." };
  run("propose_assessment", assessment, contributor);
  const wording = "Trace each piece from issue through receipt and reconcile corrections.";
  const change = { id: randomUUID(), item: production, goal: registered, wording, rationale: "Make corrections explicit." };
  const competing = { ...change, id: randomUUID(), wording: "Follow the result and check movements." };
  run("propose_goal_change", change, contributor);
  run("propose_goal_change", competing, founder, parallel);
  run("submit_decision", { id: change.id, version: 1 }, contributor);
  run("submit_decision", { id: competing.id, version: 1 }, founder, parallel);
  assert.deepEqual(publishedItemGoals(ledger), {});
  assert.throws(() => run("approve", { id: change.id, version: 2 }, contributor), /approval_required/);
  const oldContext = ledger.session(session)!.pinned;
  run("approve", { id: change.id, version: 2 }, cofounder);
  const current = publishedItemGoals(ledger)[production];
  assert.equal(current.text, wording);
  assert.equal(current.revision, ledger.decision(change.id)?.authority?.revision);
  assert.throws(() => run("approve", { id: competing.id, version: 2 }, founder, parallel), /decision_changed/);
  run("submit_decision", { id: assessment.id, version: 1 }, contributor);
  assert.throws(() => run("approve", { id: assessment.id, version: 2 }), /decision_changed/);
  assert.ok(contextChanges(ledger, ledger.session(session)!, registry).some(change => change.id === production));
  assert.equal(goals.knowledgeCurrent({ session, pinned: oldContext }), false);
  const later = randomUUID();
  run("create", draft, founder, later);
  assert.deepEqual(ledger.session(later)?.pinned.itemGoals?.[production], current);
  assert.equal(goals.knowledgeCurrent({ session: later, pinned: { ...ledger.session(later)!.pinned, completionCriteria: criteria } }), true);
  assert.equal(ledger.session(session)?.outputs?.[0].goal?.text, registered);
});

test("fixture readback, session scope and exact handoff remain durable across connections", async t => {
  environment(t, "fixture");
  const root = mkdtempSync(join(tmpdir(), "threadflo-scoped-session-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const db = join(root, "state.sqlite");
  const ledger = new SharedKnowledge(db);
  const goals = new WorkspaceStore(db);
  t.after(() => { goals.close(); ledger.close(); });
  const baseline = currentBaseline(process.cwd(), "6710ff5a5decd7655070ee068f848a92eccd40f1");
  const registry = projectComponentRegistry(baseline.baseline, () => null);
  const session = randomUUID();
  const actor = { id: "client:test", founder: false, read: [production], write: [production] };
  const run = (action: string, input: object, principal = founder, key = randomUUID()) =>
    sessionCommand(ledger, goals, principal, registry, { action, key, session, input, version: ledger.session(session)?.version });
  run("create", { title: "Production", objective: "Review scanning", components: [production], writable: [production], participants: [actor.id] });
  assert.equal(sessionFor(ledger, actor, session).version, 1);
  assert.throws(() => sessionFor(ledger, { ...actor, read: [] }, session), /not_found/);
  assert.throws(() => run("edit", { writable: ["module:accounting"] }, actor), /scope_denied/);
  const id = randomUUID();
  run("propose", { id, text: "Scan once.", rationale: "Simpler flow.", criteria: ["Use the exact identifier."], components: [production] }, actor);
  run("submit_decision", { id, version: 1 }, actor);
  assert.throws(() => run("approve", { id, version: 2 }, actor), /approval_required/);
  run("approve", { id, version: 2 });
  await synchronizeDecision(ledger, root, founder, session, id);
  assert.equal(ledger.decision(id)?.status, "sync_failed");
  assert.equal(ledger.decision(id)?.authority, null);
  const authority = join(root, "decision-authority.fixture");
  writeFileSync(authority, heading + "\n");
  await Promise.all([synchronizeDecision(ledger, root, founder, session, id), synchronizeDecision(ledger, root, founder, session, id)]);
  const decision = ledger.decision(id)!;
  assert.equal(decision.status, "approved");
  assert.equal(readFileSync(authority, "utf8").split("THREADFLO_DECISION_V1 ").length, 2);
  await verifyPinnedDecisions(root, [decision]);
  const ref = { id, revision: decision.authority!.revision };
  run("pin", { decisions: [ref] });

  const snapshot = ledger.session(session)!;
  const knowledge = { session, version: snapshot.version, pinned: snapshot.pinned, notes: [] };
  const command = { action: "submit", key: randomUUID(), objective: snapshot.objective };
  assert.throws(() => goals.dispatch(founder.id, command, baseline, null, { ...knowledge, version: 1 }), /revalidation_required/);
  const goal = goals.dispatch(founder.id, command, baseline, null, knowledge);
  assert.equal(goals.dispatch(founder.id, command, baseline, null, knowledge), goal);
  assert.equal(goals.viewWorkspace(goal).stage, "handoff");
  assert.equal(goals.viewWorkspace(goal).budget.turns, 0);
  assert.equal(goals.canReadKnowledgeHandoff(goal, actor.id), true);
  assert.equal(goals.canReadKnowledgeHandoff(goal, randomUUID()), false);
  assert.throws(() => goals.dispatch(founder.id, { action: "replan", id: goal, key: randomUUID(), digest: goals.viewWorkspace(goal).digest, fence: 0 }, baseline), /revalidation_required/);

  const replacement = randomUUID();
  run("propose", { id: replacement, text: "Confirm identity first.", rationale: "Avoid ambiguous scans.",
    components: [production], previous: ref });
  run("submit_decision", { id: replacement, version: 1 });
  run("approve", { id: replacement, version: 2 });
  await synchronizeDecision(ledger, root, founder, session, replacement);
  assert.equal(ledger.decision(id)?.status, "superseded");
  assert.equal(ledger.decision(replacement)?.status, "approved");
  assert.equal(contextChanges(ledger, ledger.session(session)!, registry)[0].id, id);
  await assert.rejects(verifyPinnedDecisions(root, [decision]), /decision_changed/);

  run("status", { status: "paused" });
  assert.throws(() => run("note", { id: randomUUID(), component: production, expectedVersion: 0, text: "Paused" }), /invalid_transition/);
  run("status", { status: "active" });
  run("status", { status: "archived" });
  const reopened = new SharedKnowledge(db);
  try {
    assert.equal(reopened.session(session)?.status, "archived");
    assert.equal(reopened.session(session)?.pinned.decisions[0].authority?.revision, ref.revision);
    assert.equal(goals.knowledgeHandoff(goal).pinned.decisions[0].authority.revision, ref.revision);
  } finally { reopened.close(); }
});

test("Docs adapter uses the exact revision guard and reads back after a lost acknowledgement", async t => {
  environment(t, "brain");
  process.env.THREADFLO_BRAIN_EDITOR_TOKEN = "fixture-editor-token";
  process.env.THREADFLO_BRAIN_TAB = "t.0";
  let revision = "before";
  let body = heading + "\n";
  const inserted: string[] = [];
  let concurrentEdit = false;
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(new URL(url).origin, "https://docs.googleapis.com");
    assert.equal(new Headers(options.headers).get("authorization"), "Bearer fixture-editor-token");
    if (url.endsWith(":batchUpdate")) {
      const update = JSON.parse(String(options.body));
      assert.equal(update.writeControl.requiredRevisionId, revision);
      if (concurrentEdit) {
        revision = "an-editor-advanced-the-document";
        return Response.json({ error: { status: "FAILED_PRECONDITION" } }, { status: 400 });
      }
      assert.deepEqual(update.requests[0].insertText.location, { tabId: "t.0", index: body.length });
      const text = update.requests[0].insertText.text;
      body += text;
      inserted.push(text);
      revision = "verified-revision";
      throw new Error("fixture_lost_acknowledgement");
    }
    return Response.json({ documentId: decisionChapter, revisionId: revision,
      tabs: [{ tabProperties: { tabId: "t.0" }, documentTab: { body: {
        content: body.split("\n").map(text => ({ endIndex: body.length + 1, paragraph: { elements: [{ textRun: { content: text } }] } })),
      } } }],
    });
  });
  const decision: Decision = {
    id: randomUUID(), sessionId: randomUUID(), version: 3, status: "sync_pending", text: "Inspect the exact scan.",
    rationale: "Avoid ambiguous matches.", criteria: ["Use exact identity."], components: [production], evidence: [],
    sources: [], discussion: [], previous: null, author: founder.id, created: "2026-12-06T00:00:00Z", updated: "2026-12-06T00:00:00Z",
    approval: { by: founder.id, at: "2026-12-06T00:00:00Z", version: 2, authority: "brain" }, authority: null, syncError: null,
    writeAuthorization: { founder: founder.id, approvedVersion: 2, at: "2026-12-06T00:00:01Z" },
  };
  await assert.rejects(syncDecision("/unused", { ...decision,
    approval: { ...decision.approval!, authority: "fixture" } }), /brain_authority_mismatch/);
  assert.equal(inserted.length, 0);
  await assert.rejects(syncDecision("/unused", { ...decision, writeAuthorization: undefined }), /brain_write_authorization_required/);
  assert.equal(inserted.length, 0);
  const first = await syncDecision("/unused", decision);
  assert.equal(first.revision, "verified-revision");
  assert.equal(first.mode, "brain");
  assert.equal((await syncDecision("/unused", decision)).revision, first.revision);
  assert.equal(inserted.length, 1);
  await verifyPinnedDecisions("/unused", [{ ...decision, authority: first }]);
  await assert.rejects(syncDecision("/unused", { ...decision, text: "Different wording." }), /brain_decision_conflict/);
  assert.equal(inserted.length, 1);
  concurrentEdit = true;
  await assert.rejects(syncDecision("/unused", { ...decision, id: randomUUID() }), /brain_access_failed/);
  assert.equal(inserted.length, 1);
});

test("assessment approval checks the exact goal and current predecessor atomically", async t => {
  environment(t, "unconfigured");
  const root = mkdtempSync(join(tmpdir(), "threadflo-assessment-"));
  const db = join(root, "state.sqlite");
  const ledger = new SharedKnowledge(db);
  const goals = new WorkspaceStore(db);
  t.after(() => { goals.close(); ledger.close(); rmSync(root, { force: true, recursive: true }); });
  const registry = projectComponentRegistry(null, () => null);
  const item = registry.components.find(item => item.id === "model:visual-matching")!;
  const goal = itemGoal(item);
  const first = randomUUID(), followup = randomUUID();
  const send = (session: string, action: string, input: object, selectedRegistry = registry) =>
    sessionCommand(ledger, goals, founder, selectedRegistry, {
      action, key: randomUUID(), session, version: ledger.session(session)?.version, input,
    });
  for (const session of [first, followup])
    send(session, "create", { title: "Review visual matching", objective: "Review the goal against a synthetic example.",
      components: [item.id], writable: [item.id] });
  const base = { item: item.id, goal, score: 2, rationale: "Synthetic fixture example",
    evidence: ["https://example.invalid/fixture"], milestone: "Review more examples" };
  const one = randomUUID(), two = randomUUID(), rival = randomUUID();
  assert.throws(() => send(first, "propose_assessment", { ...base, id: one, goal: "Earlier goal" }), /decision_changed/);
  assert.throws(() => send(first, "propose_assessment", { ...base, id: one, score: 6 }), /invalid_command/);
  assert.throws(() => send(first, "propose_assessment", { ...base, id: one, evidence: [] }), /invalid_command/);
  assert.throws(() => send(first, "propose_assessment", { ...base, id: one, milestone: null }), /invalid_command/);
  send(first, "propose_assessment", { ...base, id: one });
  assert.deepEqual(publishedAssessments(ledger, founder, registry), {});
  send(first, "submit_decision", { id: one, version: 1 });
  const changedRegistry = { ...registry, components: registry.components.map(record =>
    record.id === item.id ? { ...record, summary: "New goal" } : record) };
  assert.throws(() => send(first, "approve", { id: one, version: 2 }, changedRegistry), /decision_changed/);
  send(first, "approve", { id: one, version: 2 });
  const original = publishedAssessments(ledger, founder, registry)[item.id];
  assert.equal(original.assessment.score, 2);
  assert.deepEqual(publishedAssessments(ledger, { id: randomUUID(), founder: true }, registry), {});
  assert.deepEqual(publishedAssessments(ledger, founder, changedRegistry), {});
  assert.throws(() => send(first, "propose", { id: randomUUID(), components: [item.id],
    text: "Ordinary decision.", rationale: "Separate decision.", previous: { id: one, revision: original.revision } }), /decision_conflict/);
  send(first, "pin", { decisions: [{ id: one, revision: original.revision }] });
  const pinned = ledger.session(first)!.pinned;
  await verifySessionDecisions(ledger, root, pinned);
  send(followup, "propose_assessment", { ...base, id: two, score: 3 });
  send(followup, "propose_assessment", { ...base, id: rival, score: 4 });
  for (const id of [two, rival]) send(followup, "submit_decision", { id, version: 1 });
  assert.equal(publishedAssessments(ledger, founder, registry)[item.id].revision, original.revision);
  send(followup, "approve", { id: two, version: 2 });
  assert.throws(() => send(followup, "approve", { id: rival, version: 2 }), /decision_conflict/);
  assert.equal(publishedAssessments(ledger, founder, registry)[item.id].assessment.score, 3);
  assert.equal(ledger.decision(one)?.authority?.revision, original.revision);
  assert.equal(ledger.decision(rival)?.status, "awaiting_approval");
  assert.equal(pinned.decisions[0].assessment?.revision, original.revision);
  await assert.rejects(verifySessionDecisions(ledger, root, pinned), /decision_changed/);
  process.env.THREADFLO_BRAIN_MODE = "fixture";
  assert.deepEqual(publishedAssessments(ledger, founder, registry), {});
});
