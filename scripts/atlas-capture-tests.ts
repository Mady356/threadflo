import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { projectComponentRegistry } from "../lib/living-map/component-workspace";
import { clientPrincipal, handoffNotes, publishedAssessments, publishedItemGoals, sessionAccess, sessionCommand, sessionFor, sessionView } from "../lib/living-map/scoped-session-service";
import { SharedKnowledge } from "../lib/living-map/shared-knowledge";
import { WorkspaceStore } from "./engineering-control-plane/phase4/state.mjs";

test("scoped conversation capture survives discovery refresh and stops at founder review", { timeout: 15000 }, async t => {
  const previous = process.env.THREADFLO_BRAIN_MODE;
  process.env.THREADFLO_BRAIN_MODE = "fixture";
  const root = mkdtempSync(join(tmpdir(), "threadflo-atlas-capture-"));
  const path = join(root, "state.sqlite");
  const ledger = new SharedKnowledge(path);
  const goals = new WorkspaceStore(path);
  const registry = projectComponentRegistry(null, () => null);
  const item = "module:purchase";
  const other = "workflow:purchase.orders";
  const session = randomUUID();
  const token = randomBytes(32).toString("base64url");
  const actor = "client:atlas-capture";
  let writable: string[] = [item];
  const grant = () => JSON.stringify([{ id: actor, session, read: [item, other], write: writable,
    expires: new Date(Date.now() + 60000).toISOString(), sha256: createHash("sha256").update(token).digest("hex") }]);
  const founder = { id: randomUUID(), founder: true };
  sessionCommand(ledger, goals, founder, registry, { action: "create", key: randomUUID(), session,
    input: { title: "Purchase review", objective: "Check partial receipts", participants: [actor],
      components: [item, other], writable: [item, other] } });
  // The loopback adapter substitutes only HTTP routing. The grants, session service and ledger are real.
  let loseResponse: "propose" | "submit_decision" | undefined;
  let afterProposal: (() => void) | undefined;
  const server = createServer(async (req, res) => {
    try {
      const principal = clientPrincipal(req.headers.authorization ?? null, grant());
      const url = new URL(req.url!, "http://127.0.0.1");
      if (!principal || url.pathname !== "/api/internal/living-map/sessions") throw new Error("not_found");
      let target = url.searchParams.get("session");
      if (req.method === "POST") {
        let data = "";
        for await (const chunk of req) data += chunk;
        const command = JSON.parse(data);
        target = sessionCommand(ledger, goals, principal, registry, command).sessionId;
        if (command.action === "propose" && afterProposal) {
          afterProposal();
          afterProposal = undefined;
        }
        if (loseResponse === command.action) {
          loseResponse = undefined;
          return res.destroy();
        }
      }
      res.end(JSON.stringify(sessionView(ledger, goals, principal, sessionFor(ledger, principal, target!), registry)));
    } catch (error) {
      res.writeHead(400).end(JSON.stringify({ error: error instanceof Error ? error.message : "unknown" }));
    }
  });
  t.after(() => {
    server.close();
    server.closeAllConnections();
    goals.close();
    ledger.close();
    rmSync(root, { recursive: true, force: true });
    if (previous === undefined) delete process.env.THREADFLO_BRAIN_MODE;
    else process.env.THREADFLO_BRAIN_MODE = previous;
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port;
  const connect = async (profile: Record<string, string>) => {
    const client = spawn(process.execPath, ["scripts/scoped-session-mcp.mjs"], {
      env: { NODE_ENV: "test", THREADFLO_ENGINEERING_ORIGIN: origin, THREADFLO_SCOPED_CLIENT_TOKEN: token, ...profile },
    });
    t.after(() => { client.kill(); });
    const lines = createInterface({ input: client.stdout })[Symbol.asyncIterator]();
    const rpc = async (method: string, params: object = {}) => {
      const id = randomUUID();
      client.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      const response = JSON.parse((await lines.next()).value);
      assert.equal(response.id, id);
      return response;
    };
    assert.equal((await rpc("tools/list")).error.code, -32002);
    const discover = async () => {
      const init = await rpc("initialize", { protocolVersion: "2025-11-25" });
      assert.equal(init.result.protocolVersion, "2025-11-25");
      client.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
      const tools = (await rpc("tools/list")).result.tools;
      return Object.fromEntries(tools.map((tool: { name: string }) => [tool.name, tool]));
    };
    const call = async (name: string, args: object, expectedError?: string) => {
      const { result } = await rpc("tools/call", { name, arguments: args });
      const text = result.content[0].text;
      if (expectedError) {
        assert.equal(result.isError, true);
        assert.equal(text, expectedError);
        return;
      }
      assert.ok(!result.isError, text);
      return JSON.parse(text);
    };
    return { call, discover };
  };
  const generic = await connect({});
  const { call, discover } = await connect({ THREADFLO_DISCUSSION_SESSION: session, THREADFLO_DISCUSSION_MODE: "capture" });
  const readOnly = await connect({ THREADFLO_DISCUSSION_SESSION: session });
  const genericTools = await generic.discover();
  assert.ok(genericTools.update_session);
  assert.ok(!genericTools.capture_for_review);
  assert.deepEqual(Object.keys(await readOnly.discover()), ["read_session"]);
  assert.deepEqual((await readOnly.call("read_session", { session })).write, []);
  const expectedTools = ["read_session", "add_note", "propose_decision", "propose_goal_change", "propose_assessment", "submit_for_founder_approval", "capture_for_review"];
  for (let refresh = 0; refresh < 2; refresh++) {
    const byName = await discover();
    assert.deepEqual(Object.keys(byName), expectedTools);
    assert.equal(byName.read_session.inputSchema.properties.session.const, session);
    assert.deepEqual(byName.add_note.inputSchema.properties.input.properties.kind.enum, ["observation", "idea", "question"]);
    assert.equal(byName.propose_decision.inputSchema.properties.input.properties.draft.type, "boolean");
    assert.equal(byName.capture_for_review.inputSchema.properties.input.properties.confirmed.const, true);
    assert.equal(byName.capture_for_review.annotations.readOnlyHint, false);
    assert.equal(byName.add_note.annotations.readOnlyHint, false);
    assert.equal(byName.read_session.annotations.readOnlyHint, true);
    for (const name of ["approve", "authorize_brain_write", "handoff", "pin", "execute"]) assert.ok(!(name in byName));
  }
  const command = (input: object) => ({ session, input, key: randomUUID(), version: ledger.session(session)!.version });
  const initial = await call("read_session", { session });
  assert.deepEqual(initial.write, [item]);
  assert.deepEqual(initial.discussion, { tools: expectedTools, goalItems: [item] });
  await call("read_session", { session: randomUUID() }, "scope_denied");
  await call("update_session", command({ title: "Change" }), "scope_denied");
  const goal = initial.components.find((record: { id: string }) => record.id === item).goal;
  assert.ok(goal);
  const idea = { id: randomUUID(), component: item, kind: "idea", text: "Keep unreceived lines visible." };
  const request = command(idea);
  await readOnly.call("add_note", request, "scope_denied");
  assert.equal(ledger.session(session)?.version, 1);
  await call("add_note", request);
  await call("add_note", request);
  assert.equal(ledger.session(session)?.version, 2);
  await call("add_note", { ...request, input: { ...idea, text: "Changed" } }, "idempotency_conflict");
  await call("add_note", command({ ...idea, id: randomUUID() }), "note_conflict");
  await call("add_note", command({ ...idea, component: other }), "scope_denied");
  await call("add_note", command({ ...idea, kind: "approved" }), "invalid_command");
  await call("add_note", command({ ...idea, text: "/Users/private/secrets" }), "invalid_command");
  await call("add_note", command({ ...idea, id: randomUUID(), kind: "question", text: "Who closes a short shipment?" }));
  await call("add_note", command({ ...idea, id: randomUUID(), kind: "observation", text: "Only one box arrived." }));
  await call("add_note", command({ id: randomUUID(), component: item, text: "Legacy wording" }));
  const notes = handoffNotes(ledger, ledger.session(session)!);
  assert.deepEqual(notes.map(note => note.text), ["Idea · " + idea.text, "Question · Who closes a short shipment?",
    "Observation · Only one box arrived.", "Legacy wording"]);
  const evidence = ["https://example.com/receipt"];
  const draft = { id: randomUUID(), components: [item], text: "Keep pending lines open.", draft: true,
    rationale: "The supplier ships in stages.", notes: [idea.id], evidence };
  await call("propose_decision", command({ ...draft, notes: [randomUUID()] }), "scope_denied");
  await call("propose_decision", command({ ...draft, evidence: ["http://example.com/receipt"] }), "invalid_command");
  const proposal = command(draft);
  await call("propose_decision", proposal);
  await call("propose_decision", proposal);
  assert.equal(ledger.decision(draft.id)?.status, "draft");
  assert.deepEqual(ledger.decision(draft.id)?.sources, [{ id: idea.id, component: item, version: 1 }]);
  const submission = command({ id: draft.id, version: 1 });
  writable = [];
  assert.deepEqual(Object.keys(await discover()), ["read_session"]);
  await generic.call("update_session", command({ title: "Change" }), "scope_denied");
  await generic.call("submit_for_founder_approval", submission, "scope_denied");
  await call("add_note", command({ ...idea, id: randomUUID() }), "scope_denied");
  await call("update_session", command({ title: "Change" }), "scope_denied");
  await call("submit_for_founder_approval", submission, "scope_denied");
  writable = [other];
  assert.deepEqual(Object.keys(await discover()), ["read_session", "add_note", "propose_decision", "submit_for_founder_approval", "capture_for_review"]);
  assert.deepEqual((await call("read_session", { session })).discussion.goalItems, []);
  await call("submit_for_founder_approval", submission, "scope_denied");
  const childNote = { id: randomUUID(), component: other, kind: "question", text: "Can one order have several receipts?" };
  await call("add_note", command(childNote));
  assert.equal(ledger.note(item, childNote.id), null);
  assert.equal(ledger.note(other, childNote.id)?.text, "Question · " + childNote.text);
  await call("propose_decision", command({ ...draft, id: randomUUID(), components: [other] }), "scope_denied");
  writable = [item];
  await call("submit_for_founder_approval", submission, "session_conflict");
  await call("submit_for_founder_approval", command(submission.input));
  const change = { id: randomUUID(), item, goal, evidence, wording: "Track each receipt and open balance.", rationale: draft.rationale };
  await call("propose_goal_change", command(change));
  const assessment = { id: randomUUID(), item, goal, evidence, score: 2, milestone: "Verify the balance.", rationale: draft.rationale };
  await call("propose_assessment", command({ ...assessment, goal: "Outdated" }), "decision_changed");
  await call("propose_assessment", command(assessment));
  const view = await call("read_session", { session });
  assert.equal(view.decisions.length, 3);
  assert.equal(ledger.decision(draft.id)?.status, "awaiting_approval");
  assert.equal(ledger.decision(change.id)?.status, "proposed");
  assert.equal(ledger.decision(assessment.id)?.status, "proposed");
  assert.deepEqual(publishedItemGoals(ledger), {});
  assert.deepEqual(publishedAssessments(ledger, founder, registry), {});
  assert.equal(view.session.budget.modelCalls, 0);
  const inbox = () => ledger.founderInbox("approvals", record => sessionAccess(record, founder)).items;
  const agreed = { confirmed: true, component: item, text: "Show the remaining balance after each delivery.",
    rationale: draft.rationale, evidence, notes: [idea.id] };
  const review = command(agreed);
  await readOnly.call("capture_for_review", review, "scope_denied");
  await call("capture_for_review", { ...review, session: randomUUID() }, "scope_denied");
  await call("capture_for_review", command({ ...agreed, component: other }), "scope_denied");
  await call("capture_for_review", command({ ...agreed, confirmed: false }), "invalid_command");
  await call("capture_for_review", command({ ...agreed, action: "approve" }), "invalid_command");
  await call("capture_for_review", command({ ...agreed, text: "/Users/private/secrets" }), "invalid_command");
  assert.equal(ledger.session(session)!.version, review.version);
  // Simulate a lost response after each commit. The same arguments must resume
  // across a new client process without creating duplicate decisions or activity.
  loseResponse = "propose";
  await call("capture_for_review", review, "request_failed");
  assert.equal(ledger.decision(review.key)?.status, "proposed");
  assert.ok(!inbox().some(entry => entry.id === review.key));
  const restarted = await connect({ THREADFLO_DISCUSSION_SESSION: session, THREADFLO_DISCUSSION_MODE: "capture" });
  await restarted.discover();
  loseResponse = "submit_decision";
  await restarted.call("capture_for_review", review, "request_failed");
  const receipt = await call("capture_for_review", review);
  assert.deepEqual(receipt, { session, component: item, version: review.version + 2, decisionId: review.key,
    text: agreed.text, status: "awaiting_approval" });
  const readback = await restarted.call("read_session", { session });
  assert.equal(readback.decisions.find((entry: { id: string }) => entry.id === receipt.decisionId).status, receipt.status);
  assert.deepEqual(await restarted.call("capture_for_review", review), receipt);
  await call("capture_for_review", { ...review, input: { ...agreed, text: "Changed" } }, "idempotency_conflict");
  assert.equal(ledger.session(session)!.version, review.version + 2);
  assert.deepEqual(ledger.decision(review.key)?.sources, [{ component: item, id: idea.id, version: 1 }]);
  assert.equal(ledger.decision(review.key)?.approval, null);
  assert.equal(ledger.decision(review.key)?.authority, null);
  const matches = inbox().filter(entry => entry.id === review.key);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].session, session);
  assert.equal(matches[0].title, agreed.text);
  assert.deepEqual(matches[0].components, [item]);
  // Every write still passes the API's current scope and version checks.
  afterProposal = () => { writable = []; };
  const revoked = command({ ...agreed, text: "Track short deliveries separately." });
  await call("capture_for_review", revoked, "scope_denied");
  assert.equal(ledger.decision(revoked.key)?.status, "proposed");
  writable = [item];
  afterProposal = () => { sessionCommand(ledger, goals, founder, registry, { action: "edit", ...command({ objective: "Review returns" }) }); };
  const stale = command({ ...agreed, text: "Record the supplier reference." });
  await call("capture_for_review", stale, "session_conflict");
  await call("capture_for_review", stale, "session_conflict");
  assert.equal(ledger.decision(stale.key)?.status, "proposed");
  assert.ok(!inbox().some(entry => entry.id === stale.key || entry.id === revoked.key));
  sessionCommand(ledger, goals, founder, registry, { action: "status", ...command({ status: "paused" }) });
  assert.deepEqual(Object.keys(await discover()), ["read_session"]);
  await call("add_note", command(idea), "scope_denied");
  await call("capture_for_review", command(agreed), "scope_denied");
});

test("a founder rating belongs to one step, independent of the workflow, module and product", t => {
  const prior = process.env.THREADFLO_BRAIN_MODE;
  process.env.THREADFLO_BRAIN_MODE = "fixture";
  const root = mkdtempSync(join(tmpdir(), "threadflo-atlas-assessment-"));
  const db = join(root, "state.sqlite");
  const ledger = new SharedKnowledge(db);
  const goals = new WorkspaceStore(db);
  t.after(() => {
    ledger.close();
    goals.close();
    rmSync(root, { force: true, recursive: true });
    if (prior === undefined) delete process.env.THREADFLO_BRAIN_MODE;
    else process.env.THREADFLO_BRAIN_MODE = prior;
  });
  const registry = projectComponentRegistry(null, () => null);
  const session = randomUUID();
  const founder = { id: randomUUID(), founder: true };
  const child = "step:purchase.return-two-locations";
  const send = (action: string, input: object) => sessionCommand(ledger, goals, founder, registry,
    { action, input, session, key: randomUUID(), version: ledger.session(session)?.version });
  send("create", { title: "Review a purchase return", objective: "Reconcile the supplier balance.",
    components: [child], writable: [child] });
  const goal = sessionView(ledger, goals, founder, sessionFor(ledger, founder, session), registry).components[0].goal;
  assert(goal);
  const proposal = { goal, score: 3, rationale: "A synthetic receipt reconciled once.",
    milestone: "Verify a retry.", evidence: ["https://example.invalid/synthetic"] };
  assert.throws(() => send("propose_assessment", { ...proposal, id: randomUUID(), item: "workflow:purchase.return" }));
  const id = randomUUID();
  send("propose_assessment", { ...proposal, id, item: child });
  send("submit_decision", { id, version: 1 });
  assert.deepEqual(publishedAssessments(ledger, founder, registry), {});
  send("approve", { id, version: 2 });
  const published = publishedAssessments(ledger, founder, registry);
  assert.deepEqual(Object.keys(published), [child]);
  assert.equal(published[child].assessment.score, 3);
  assert.equal(published[child].assessment.goal, goal);
});
