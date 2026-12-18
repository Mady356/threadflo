import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import test, { type TestContext } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { SharedKnowledge } from "../lib/living-map/shared-knowledge";
import { WorkspaceStore } from "./engineering-control-plane/phase4/state.mjs";
import { projectComponentRegistry } from "../lib/living-map/component-workspace";
import { sessionCommand, sessionView, sessionFor, eligibleAgents, type KnowledgeActor } from "../lib/living-map/scoped-session-service";
import { founderActivity } from "../lib/living-map/founder-activity";
import { evidenceChanges, queueRows, sessionDraft } from "../lib/living-map/work-queue";
import { snapshot } from "../lib/living-map/github-changes";
import { atlas } from "../lib/living-map/atlas";

const registry = projectComponentRegistry(null, () => null);
const scope = "step:purchase.return-source";
const other = "module:sales";
const founder = { id: randomUUID(), founder: true };
const agent = { id: "client:review", founder: false, read: [scope], write: [scope] };
const session = randomUUID();
const grant = (id: string, write = [scope]) => ({
  id, sha256: createHash("sha256").update(id).digest("hex"), read: [scope], write, expires: "2099-01-01",
});
const grants = [grant(agent.id), grant("client:read", []), { ...grant("client:old"), expires: "2000-01-01" },
  { ...grant("client:limited"), session }, grant("client:check")];

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "tf-map-"));
  const file = join(dir, "test.sqlite");
  const prev = process.env.THREADFLO_SCOPED_CLIENTS;
  process.env.THREADFLO_SCOPED_CLIENTS = JSON.stringify(grants);
  const db = new SharedKnowledge(file);
  const goals = new WorkspaceStore(file);
  t.after(() => {
    db.close(); goals.close(); rmSync(dir, { recursive: true, force: true });
    if (prev === undefined) delete process.env.THREADFLO_SCOPED_CLIENTS;
    else process.env.THREADFLO_SCOPED_CLIENTS = prev;
  });
  function run(action: string, input: object, who: KnowledgeActor = founder,
      version = db.session(session)?.version, key: string = randomUUID()) {
    return sessionCommand(db, goals, who, registry, { action, session, version, input, key });
  }
  const input = { title: "Invoice lookup", objective: "Verify a shared code", components: [scope], writable: [scope] };
  const read = () => founderActivity(db, founder, [scope, other]);
  return { db, goals, file, run, input, read };
}

test("assignments require founder authority, one exact writable scope and a current grant", t => {
  const { run, input, db } = fixture(t);
  assert.deepEqual(eligibleAgents(scope), ["client:check", agent.id]);
  assert.deepEqual(eligibleAgents(other), []);
  for (const assignee of ["client:old", "client:read", "client:unknown"])
    assert.throws(() => run("create", { ...input, assignee }), /scope_denied/);
  assert.throws(() => run("create", { ...input, assignee: agent.id }, agent), /scope_denied/);
  assert.throws(() => run("create", { ...input, components: [other, scope], assignee: agent.id }), /scope_denied/);
  assert.throws(() => run("create", { ...input, components: [other], writable: [other], assignee: agent.id }), /scope_denied/);
  assert.equal(db.session(session), null);
});

test("creation, replay, handover, stale edits and revoked agents preserve the session boundary", t => {
  const { run, db, goals, file, input, read } = fixture(t);
  const note = randomUUID();
  db.save(founder.id, { id: note, component: scope, text: "Never include this text in counts", expectedVersion: 0, status: "open", links: {} });
  const key = randomUUID();
  const create = { action: "create", key, session, input: { ...input, assignee: agent.id,
    notes: [{ id: note, component: scope, expectedVersion: 1 }] } };
  for (let i = 0; i < 2; i++) sessionCommand(db, goals, founder, registry, create);
  const reopened = new SharedKnowledge(file);
  try {
    const saved = sessionFor(reopened, agent, session);
    assert.deepEqual(saved.participants, [agent.id]);
    assert.equal(saved.budget.modelCalls, 0);
    assert.equal(saved.version, 1);
    const view = sessionView(reopened, goals, agent, saved, registry);
    assert.equal(view.eligibleAgents, undefined);
    assert.equal(view.notes.length, 1);
    assert.equal(view.goals.length, 0);
  } finally { reopened.close(); }
  assert.equal(read()[scope].assignments, 1);
  assert.doesNotMatch(JSON.stringify(read()), /Never include|sha256|2099-/);
  assert.throws(() => run("assign", { assignee: "client:check" }, agent), /scope_denied/);
  assert.throws(() => run("edit", { components: [scope, other] }), /scope_denied/);
  run("assign", { assignee: "client:limited" });
  assert.throws(() => sessionFor(db, agent, session), /not_found/);
  assert.throws(() => run("assign", { assignee: null }, founder, 1), /session_conflict/);
  process.env.THREADFLO_SCOPED_CLIENTS = "[]";
  assert.equal(read()[scope].latest?.expired, true);
  run("assign", { assignee: null });
  assert.equal(read()[scope].assignments, 0);
  assert.deepEqual(db.session(session)?.participants, []);
});

test("private threads never displace visible work and paused approvals survive beyond the recent window", t => {
  const { run, input, db, read } = fixture(t);
  run("create", input);
  const id = randomUUID();
  run("propose", { id, components: [scope], text: "Use exact labels.", rationale: "Example." });
  run("submit_decision", { id, version: 1 });
  const base = db.session(session)!;
  for (let i = 0; i < 45; i++) {
    const hidden = randomUUID();
    db.saveSession({ ...base, id: hidden, updated: "2090-01-01", creator: randomUUID(), title: "Private", components: [other] });
    db.saveDecision({ ...db.decision(id)!, id: randomUUID(), sessionId: hidden, components: [other] });
  }
  assert.equal(read()[other].sessions, 0);
  assert.equal(read()[other].pending, 0);
  assert.equal(read()[scope].decision?.id, id);
  run("status", { status: "paused" });
  assert.equal(read()[scope].sessions, 0);
  assert.equal(read()[scope].decision?.paused, true);
  assert.throws(() => run("assign", { assignee: agent.id }), /invalid_transition/);
  assert.throws(() => founderActivity(db, agent, [scope]), /scope_denied/);
  assert.deepEqual(Object.keys(founderActivity(db, founder, [other])), [other]);
});

test("queue follows open note versions and only direct evidence changes, without generating a score", t => {
  const { db, read } = fixture(t);
  const note = { component: scope, id: randomUUID(), links: {}, text: "A note" };
  db.save(founder.id, { ...note, expectedVersion: 0, status: "open" });
  const queue = () => queueRows(registry.components, read(), { available: false, goals: [], more: false }, snapshot);
  assert.ok(queue().find(r => r.id === scope)?.flags.includes("Notes"));
  db.save(founder.id, { ...note, expectedVersion: 1, status: "resolved" });
  assert.equal(read()[scope].notes, 0);
  const feed = { ...snapshot, source: "github" as const, requests: snapshot.requests.map(pr =>
    [100, 127].includes(pr.number) ? { ...pr, head: "a".repeat(40) } : pr) };
  assert.ok(evidenceChanges("module:purchase", feed).length);
  assert.ok(evidenceChanges("step:purchase.return-confirm", feed).length);
  assert.deepEqual(evidenceChanges("workflow:purchase.new", feed), []);
  assert.deepEqual(evidenceChanges("module:purchase", snapshot), []);
});

test("every component can seed a valid editable session without any default assignment or note", () => {
  for (const [id, entry] of Object.entries(atlas)) {
    const draft = sessionDraft(id)!;
    assert.deepEqual(Object.keys(draft), ["objective", "criteria"]);
    assert.ok(draft.objective.length > 0 && draft.objective.length <= 850, id);
    assert.ok(draft.criteria.every(text => text.length > 0 && text.length <= 350), id);
    if (entry.proposed) assert.match(draft.objective, /Do not implement/);
  }
  assert.equal(sessionDraft("constructor"), undefined);
});
