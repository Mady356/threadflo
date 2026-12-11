import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { decisionChapter, decisionSection, prepareDecisionSection, readDecisionDocument } from "../lib/living-map/brain-document";
import { refreshBrainIndex } from "../lib/living-map/decision-authority";
import { projectBrainDecisions } from "../lib/living-map/brain-index";
import { projectComponentRegistry } from "../lib/living-map/component-workspace";
import { engineeringTransition } from "../lib/living-map/engineering-transition";
import { clientPrincipal, componentKnowledge, contextChanges, scopedClientSetup, sessionCommand, sessionFor } from "../lib/living-map/scoped-session-service";
import { SharedKnowledge } from "../lib/living-map/shared-knowledge";
import { currentBaseline, git } from "./engineering-control-plane/phase4/baseline.mjs";
import { includedAllowance } from "./engineering-control-plane/phase4/included-allowance.mjs";
import { WorkspaceStore } from "./engineering-control-plane/phase4/state.mjs";
import { runWorkspace } from "./engineering-control-plane/phase4/worker.mjs";
import { createHash } from "node:crypto";

const node = "module:observability";
const founder = { id: "54000000-0000-4000-8000-000000000001", founder: true };
const secondFounder = { id: "54000000-0000-4000-8000-000000000002", founder: true };
const paragraph = (texts: string[], headingId?: string) => ({
  endIndex: 500, paragraph: { paragraphStyle: { headingId, namedStyleType: headingId ? "HEADING_1" : "NORMAL_TEXT" },
    elements: texts.map(content => ({ textRun: { content } })) },
});
function source(wording = "Exact rule.", marker = false) {
  const content = [
    paragraph(["DEC-010 — Complete updates across the brain\n"], "h.oa04l4l8tqdr"),
    paragraph(["Accepted • Recorded 2 November 2026 •", " Owner: Founder\n"]),
    paragraph(["Current rule: ", wording + "\n"]),
    paragraph(["Reason / replaces: strengthens DEC-008.\n"]),
    ...(marker ? [paragraph([decisionSection + "\n"]), paragraph(["\n"])] : []),
  ];
  return { documentId: decisionChapter, revisionId: "current-native-revision", tabs: [{ tabProperties: { tabId: "parent" },
    childTabs: [{ tabProperties: { tabId: "t.0" }, documentTab: { body: { content } } }] }] };
}

test("native tab read handles multiple text runs and detects the missing write section and changed wording", () => {
  const first = readDecisionDocument(source());
  assert.equal(first.sectionReady, false);
  assert.equal(first.insertAt, 499);
  assert.equal(readDecisionDocument(source("Exact rule.", true)).sectionReady, true);
  const alteredTail = source("Exact rule.", true);
  alteredTail.tabs[0].childTabs[0].documentTab.body.content.push(paragraph(["Unrelated body heading\n"], "different"));
  assert.equal(readDecisionDocument(alteredTail).sectionReady, false);
  assert.throws(() => readDecisionDocument(source(), "unapproved"), /brain_revision_unavailable/);
  const index = projectBrainDecisions(first, "direct");
  assert.equal(index.records[0]?.text, "Exact rule.");
  assert.deepEqual(index.records[0]?.components, [node]);
  assert.deepEqual(index.unavailable, ["MAP-001"]);
  const different = projectBrainDecisions(readDecisionDocument(source("Changed exact rule.")), "direct");
  assert.notEqual(different.records[0].authority?.revision, index.records[0].authority?.revision);
  const renamedDocumentRevision = projectBrainDecisions({ ...first, revision: "different-native-revision" }, "direct");
  assert.equal(renamedDocumentRevision.records[0].authority?.revision, index.records[0].authority?.revision);
});

test("the section dry run requires a blank safe tail and the exact current revision", () => {
  const doc = source();
  const tab = doc.tabs[0].childTabs[0];
  tab.documentTab.body.content.push(paragraph(["\n"]));
  const read = readDecisionDocument(doc);
  const packet = prepareDecisionSection(read);
  assert.equal(packet.tabId, "t.0");
  assert.equal(packet.requestBody.writeControl.requiredRevisionId, doc.revisionId);
  assert.deepEqual(packet.requestBody.requests, [{ insertText: { location: { tabId: "t.0", index: 499 },
    text: "Threadflo Control Room decision records\n" } }]);
  assert.throws(() => prepareDecisionSection(readDecisionDocument(source())), /brain_section_requires_manual_review/);
  assert.throws(() => prepareDecisionSection(readDecisionDocument(source("Exact rule.", true))), /brain_section_requires_manual_review/);
});

test("Brain authentication failures are distinguishable and never attempt a write", async t => {
  const secretKey = "THREADFLO_BRAIN_READ_TOKEN";
  const previous = process.env[secretKey];
  process.env[secretKey] = "fixture";
  t.after(() => { if (previous === undefined) delete process.env[secretKey]; else process.env[secretKey] = previous; });
  let response = 401;
  const mock = t.mock.method(globalThis, "fetch", (_url: RequestInfo | URL, options?: RequestInit) => {
    assert.equal(options?.method, undefined);
    return Promise.resolve(new Response("", { status: response }));
  });
  await assert.rejects(refreshBrainIndex(), /brain_sign_in_required/);
  response = 403;
  await assert.rejects(refreshBrainIndex(), /brain_permission_denied/);
  assert.equal(mock.mock.callCount(), 2);
});

test("expired and revoked client credentials cannot read the shared ledger", () => {
  const token = "A".repeat(43);
  const grant = { id: "client:qa", sha256: createHash("sha256").update(token).digest("hex"),
    expires: "2020-01-01T00:00:00Z", read: [node], write: [] };
  const header = "Bearer " + token;
  assert.equal(clientPrincipal(header, JSON.stringify([grant])), null);
  assert.equal(clientPrincipal(header, "[]"), null);
  assert.equal(scopedClientSetup(JSON.stringify([grant])), "setup_required");
  assert.equal(scopedClientSetup(JSON.stringify([{ ...grant, expires: "2080-01-01T00:00:00Z" }])), "grant_ready");
  assert.equal(clientPrincipal(header, JSON.stringify([{ ...grant, expires: "2080-01-01T00:00:00Z" }]))?.id, grant.id);
});

test("transition pins exact scope and separate authority and preserves the original handoff", async t => {
  const root = mkdtempSync(join(tmpdir(), "threadflo-connection-test-"));
  const state = join(root, "state.sqlite");
  const store = new SharedKnowledge(state);
  const goals = new WorkspaceStore(state);
  t.after(() => { goals.close(); store.close(); rmSync(root, { recursive: true, force: true }); });
  const prior = process.env.THREADFLO_ENGINEERING_BASE_REF;
  const exactSource = git(process.cwd(), "rev-parse", "HEAD").trim();
  process.env.THREADFLO_ENGINEERING_BASE_REF = exactSource;
  t.after(() => { if (prior) process.env.THREADFLO_ENGINEERING_BASE_REF = prior; else delete process.env.THREADFLO_ENGINEERING_BASE_REF; });
  const baseline = currentBaseline();
  const index = projectBrainDecisions(readDecisionDocument(source()), "direct");
  store.saveBrainIndex(index);
  const registry = projectComponentRegistry(baseline.baseline, () => null);
  const id = randomUUID();
  const run = (action: string, input: object, actor = founder) =>
    sessionCommand(store, goals, actor, registry, { action, input, session: id, key: randomUUID(), version: store.session(id)?.version });
  run("create", { title: "Control Room", objective: "Make the accepted evidence scope legible to operators.",
    components: [node], writable: [node], participants: [secondFounder.id] });
  assert.equal(sessionFor(store, secondFounder, id).creator, founder.id);
  assert.throws(() => sessionFor(store, { ...secondFounder, id: randomUUID() }, id), /not_found/);
  const pinnedClient = { id: "client:qa", founder: false, read: [node, "module:production"], write: [], session: id };
  assert.throws(() => componentKnowledge(store, goals, pinnedClient, registry, "module:production"), /not_found/);
  run("attach_finding", { id: "TF-13" }, secondFounder);
  run("pin", { decisions: [{ id: "DEC-010", revision: index.records[0]?.authority?.revision }] });
  const session = store.session(id)!;
  const knowledge = { session: id, version: session.version, pinned: session.pinned, notes: [] };
  const original = goals.dispatch(founder.id, { action: "submit", key: randomUUID(), objective: session.objective },
    baseline, null, knowledge);
  const handoffView = goals.viewWorkspace(original);
  assert.equal(handoffView.budget.turns, 0);
  assert.throws(() => goals.dispatch(founder.id, { action: "resume", key: randomUUID(), id: original, digest: handoffView.digest, fence: 0 }, baseline), /revalidation_required/);
  const plan = engineeringTransition(goals, session, original, "TF-13");
  assert.equal(plan.preview.baseline, baseline.baseline);
  assert(plan.preview.paths.every(path => path.startsWith("app/internal/control-room/")));
  assert(plan.preview.checks.includes("control-room"));
  process.env.THREADFLO_ENGINEERING_BASE_REF = "6710ff5a5decd7655070ee068f848a92eccd40f1";
  assert.throws(() => engineeringTransition(goals, session, original, "TF-13"), /revalidation_required/);
  process.env.THREADFLO_ENGINEERING_BASE_REF = exactSource;
  const origin = { ...plan.origin, observation: null };
  const command = { action: "submit", key: randomUUID(), objective: session.objective, origin };
  const promoted = { ...knowledge, transition: { source: original, checks: plan.preview.checks } };
  const goal = goals.dispatch(secondFounder.id, command, baseline, origin, promoted);
  assert.equal(goals.dispatch(secondFounder.id, command, baseline, origin, promoted), goal);
  assert.equal(goals.viewWorkspace(goal).status, "paused");
  assert.equal(goals.viewWorkspace(goal).approved, null);
  assert.equal(goals.viewWorkspace(goal).origin?.reviewed.digest, origin.digest);
  assert.equal(goals.knowledgeHandoff(goal).pinned.decisions[0].authority.revision, index.records[0]?.authority?.revision);
  assert.equal(goals.viewWorkspace(original).stage, "handoff");
  assert.throws(() => goals.dispatch(secondFounder.id, { ...command, key: randomUUID() }, baseline, origin, promoted), /revalidation_required/);

  const fork = goals.viewWorkspace(goal);
  goals.dispatch(secondFounder.id, { action: "resume", key: randomUUID(), id: goal, digest: fork.digest, fence: fork.fence }, baseline, origin);
  let invoked = false;
  const enabled = process.env.THREADFLO_ENGINEERING_INCLUDED_ONLY;
  delete process.env.THREADFLO_ENGINEERING_INCLUDED_ONLY;
  try {
    await runWorkspace(goals, root, goal, process.cwd(), {
      invoke: async () => { invoked = true; throw new Error("test_model_called"); },
      makeRunner: () => { throw new Error("test_workspace_started"); },
    });
  } finally { if (enabled) process.env.THREADFLO_ENGINEERING_INCLUDED_ONLY = enabled; }
  assert.equal(invoked, false);
  assert.equal(goals.viewWorkspace(goal).reason, "included_allowance_unavailable");
  assert.equal(goals.viewWorkspace(goal).status, "paused");

  store.saveBrainIndex(projectBrainDecisions(readDecisionDocument(source("Changed wording.")), "direct"));
  assert.deepEqual(contextChanges(store, session, registry).map(item => item.id), ["DEC-010", "decisions"]);
  assert.equal(goals.knowledgeCurrent(goals.knowledgeHandoff(goal)), false);
  assert.throws(() => engineeringTransition(goals, session, original, "TF-13"), /revalidation_required/);
});

test("allowance fails closed for key auth, active credit balances, stale quota or unknown subscription", () => {
  const account = { account: { type: "chatgpt", planType: "plus" } };
  const primary = { usedPercent: 42, resetsAt: Math.floor(Date.now() / 1000) + 120 };
  const rateLimits = { planType: "plus", limitId: "codex", credits: { hasCredits: false, unlimited: false }, primary };
  assert.equal(includedAllowance(account, { rateLimits }).state, "included");
  const businessPlan = "self_serve_business_prolite";
  const business = { account: { type: "chatgpt", planType: businessPlan } };
  assert.equal(includedAllowance(business, { rateLimits }).state, "included_quota_unverified");
  assert.equal(includedAllowance(business, { rateLimits: { ...rateLimits, planType: businessPlan } }).state, "included");
  assert.equal(includedAllowance(business, { rateLimits: { ...rateLimits, planType: businessPlan, credits: null } }).state, "included_quota_unverified");
  assert.equal(includedAllowance({ account: { type: "chatgpt", planType: "self_serve_business_usage_based" } },
    { rateLimits: { ...rateLimits, planType: "self_serve_business_usage_based" } }).state, "subscription_unverified");
  assert.equal(includedAllowance({ account: { type: "apiKey" } }, { rateLimits }).state, "subscription_unverified");
  assert.equal(includedAllowance(account, { rateLimits: { ...rateLimits, credits: null } }).state, "included_quota_unverified");
  assert.equal(includedAllowance(account, { rateLimits: { ...rateLimits, credits: { hasCredits: true, unlimited: false } } }).state, "included_quota_unverified");
  assert.equal(includedAllowance(account, { rateLimits: { ...rateLimits, primary: { ...primary, usedPercent: 100 } } }).state, "included_quota_unavailable");
});
