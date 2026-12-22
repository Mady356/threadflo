import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { projectComponentRegistry } from "../lib/living-map/component-workspace";
import { handoffNotes, sessionCommand, sessionFor, sessionView, type KnowledgeActor } from "../lib/living-map/scoped-session-service";
import { SharedKnowledge } from "../lib/living-map/shared-knowledge";
import { WorkspaceStore } from "./engineering-control-plane/phase4/state.mjs";

const component = "module:purchase";
const other = "workflow:purchase.orders";
const founder: KnowledgeActor = { id: randomUUID(), founder: true };
const client: KnowledgeActor = { id: "client:journey", founder: false, read: [component], write: [component] };

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "threadflo-session-notes-"));
  const file = join(root, "review.sqlite");
  const store = new SharedKnowledge(file);
  const goals = new WorkspaceStore(file);
  t.after(() => {
    goals.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  });
  const registry = projectComponentRegistry(null, () => null);
  function save(text: string, scope = component) {
    const ref = { id: randomUUID(), component: scope };
    store.save(founder.id, { ...ref, expectedVersion: 0, status: "open", text, links: {} });
    return { ...ref, expectedVersion: 1 };
  }
  function create(input: object = {}, actor = founder, session: string = randomUUID()) {
    return sessionCommand(store, goals, actor, registry, { action: "create", key: session, session,
      input: { title: "Review", objective: "Check partial arrivals", components: [component], writable: [component], ...input } });
  }
  return { store, save, create, view: (id: string) => sessionView(store, goals, client, sessionFor(store, client, id), registry) };
}

test("a founder can opt into live note links and retry creation without duplicate activity", t => {
  const { store, save, create, view } = fixture(t);
  const a = save("The last box is pending.");
  const b = save("Check count on receipt.");
  save("Leave this note in Purchase.");
  const input = { participants: [client.id], notes: [a, b, a] };
  const { sessionId } = create(input);
  assert.deepEqual(store.session(sessionId)?.notes, [{ id: a.id, component }, { id: b.id, component }]);
  assert.deepEqual(view(sessionId).notes.map(n => n.id), [a.id, b.id]);
  const purchase = view(sessionId).components[0];
  assert.equal(purchase.id, component);
  assert.deepEqual(purchase.references?.pullRequests.map(pr => pr.href.split("/").at(-1)), ["21", "100", "117", "136"]);
  assert.deepEqual(purchase.references?.designs.map(f => new URL(f.href).searchParams.get("node-id")), ["2931-22227"]);
  assert.ok(purchase.references?.nextCheck);
  store.save(founder.id, { ...a, text: "Two boxes arrived.", status: "open", links: {} });
  assert.equal(create(input, founder, sessionId).sessionId, sessionId);
  assert.deepEqual(store.activity(sessionId).map(e => e.action), ["attach_note", "attach_note", "session.created"]);
  assert.equal(view(sessionId).notes[0].text, "Two boxes arrived.");
  assert.equal(handoffNotes(store, store.session(sessionId)!)[0].version, 2);
  store.save(founder.id, { ...a, expectedVersion: 2, text: "/Users/example/private-file", status: "open", links: {} });
  assert.deepEqual(view(sessionId).notes.map(n => n.id), [b.id]);
  assert.deepEqual(handoffNotes(store, store.session(sessionId)!).map(n => n.id), [b.id]);
});

test("invalid note selections leave no session, activity, or partial receipt", t => {
  const { store, save, create } = fixture(t);
  const a = save("Share this");
  const changed = save("Old revision");
  const closed = save("Already settled");
  const secret = save("/Users/example/private-file");
  const outside = save("Different scope", other);
  store.save(founder.id, { ...changed, text: "Updated", status: "open", links: {} });
  store.save(founder.id, { ...closed, text: "Done", status: "resolved", links: {} });
  const session = randomUUID();
  function denied(input: object, error: RegExp, actor = founder) {
    assert.throws(() => create(input, actor, session), error);
    assert.equal(store.session(session), null);
    assert.deepEqual(store.activity(session), []);
  }
  denied({ notes: [a] }, /scope_denied/, client);
  denied({ notes: [a, outside] }, /scope_denied/);
  denied({ notes: [a], writable: [] }, /scope_denied/);
  denied({ notes: [a, secret] }, /scope_denied/);
  denied({ notes: [a, { ...outside, component }] }, /note_conflict/);
  denied({ notes: [a, changed] }, /note_conflict/);
  denied({ notes: [a, { ...closed, expectedVersion: 2 }] }, /note_conflict/);
  denied({ notes: [a, { ...a, expectedVersion: 9 }] }, /note_conflict/);
  denied({ notes: [{ ...a, expectedVersion: 0 }] }, /invalid_command/);
  denied({ notes: [{ ...a, text: "Untrusted note" }] }, /invalid_command/);
  denied({ notes: Array(41).fill(a) }, /invalid_command/);
  assert.equal(create({ notes: [a] }, founder, session).sessionId, session);
  assert.equal(store.session(session)?.notes.length, 1);
});

test("creating a session without a note selection still works for scoped writers and founders", t => {
  const { store, save, create } = fixture(t);
  save("No automatic sharing");
  for (const actor of [client, founder]) {
    const { sessionId } = create({}, actor);
    assert.deepEqual(store.session(sessionId)?.notes, []);
    assert.deepEqual(store.activity(sessionId).map(e => e.action), ["session.created"]);
  }
});
