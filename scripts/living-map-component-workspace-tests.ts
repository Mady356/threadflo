import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { assembleComponentSession, containsOrigin, projectComponentRegistry } from "../lib/living-map/component-workspace";
import { ComponentNotes, noteChange } from "../lib/living-map/component-notes";
import { GRAPH_EDGES, GRAPH_NODES, nodeNeighbourhood } from "../lib/living-map/graph";
import { goalHref, intakeHref, workspaceLocation } from "../app/internal/control-room/goals/workspace-location";

const revision = "a".repeat(40);
const root = "module:observability";
const origin = { kind: "finding", id: "TF-13" } as const;
const founder = "54000000-0000-4000-8000-000000000001";

test("projection retains the real graph, evidence gaps, and scope of verification", () => {
  const registry = projectComponentRegistry(revision, () => null);
  assert.deepEqual(registry.components.map(component => component.id), GRAPH_NODES.map(node => node.id));
  assert.deepEqual(registry.edges, GRAPH_EDGES);
  assert.equal(registry.components.some(node => node.state === "verified"), false);
  const observability = registry.components.find(node => node.id === root)!;
  assert.equal(containsOrigin(observability, origin), true);
  assert.equal(observability.state, "insufficient");
  const stale = projectComponentRegistry(revision, (_pin, paths) => paths.slice(0, 1));
  assert.equal(stale.components.find(node => node.id === root)?.state, "stale");
  const source = nodeNeighbourhood("workflow:purchase.inward")!;
  assert.deepEqual(registry.edges.filter(edge => edge.from === source.node.id), source.outgoing);
  assert.equal(registry.components.find(node => node.id === "module:sales")?.findings.includes("TF-13"), false);
});

test("session assembly carries pinned evidence and related goals without execution authority", () => {
  const registry = projectComponentRegistry(revision, () => null);
  const input = { sessionId: randomUUID(), goal: "Inspect the evidence", componentIds: [root] };
  const related = { id: randomUUID(), origin };
  const unrelated = { id: randomUUID(), origin: { kind: "finding", id: "TF-Z99" } as const };
  const context = { revision, writable: true, linkedWork: [related, unrelated], registry };
  const session = assembleComponentSession(input, context);
  assert.deepEqual(session.knowledgeWrite, { componentIds: [root], resource: "component_notes" });
  assert.equal(session.executionAuthority, null);
  assert.equal(session.budget.modelCalls, 0);
  assert.equal(session.pinned.repository, revision);
  assert.ok(session.pinned.decisions.some(decision => decision.id === "MAP-001"));
  assert.ok(session.pinned.evidence.every(item => item.revision.length === 40));
  assert.deepEqual(session.linkedWork, [related]);
  assert.equal(assembleComponentSession(input, { ...context, writable: false }).knowledgeWrite, null);
  assert.throws(() => assembleComponentSession({ ...input, componentIds: ["module:fake"] }, context), /invalid_component_context/);
});

test("notes persist, reject unrelated fields and protect append-only edit history on concurrent updates", t => {
  const directory = mkdtempSync(join(tmpdir(), "threadflo-component-notes-"));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const database = join(directory, "notes.sqlite");
  const payload = { id: randomUUID(), component: root, expectedVersion: 0, text: "An observation", status: "open", links: {} };
  assert.throws(() => noteChange({ ...payload, component: "module:invented" }), /invalid_note/);
  assert.throws(() => noteChange({ ...payload, executionAuthority: "allowed" }), /invalid_note/);
  const staging = new ComponentNotes(database);
  try {
    const created = staging.save(founder, noteChange(payload));
    assert.equal(created.note?.version, 1);
    assert.deepEqual(staging.save(founder, noteChange(payload)), created);
  } finally { staging.close(); }
  const first = new ComponentNotes(database);
  const second = new ComponentNotes(database);
  t.after(() => { first.close(); second.close(); });
  assert.equal(first.notes(root).notes[0].text, payload.text);
  assert.equal(first.note("module:sales", payload.id), null);
  assert.equal(first.save(founder, noteChange({ ...payload, expectedVersion: 1, text: "Checked", status: "resolved" })).conflict, false);
  const collision = second.save(founder, noteChange({ ...payload, expectedVersion: 1, text: "Conflicting" }));
  assert.equal(collision.conflict, true);
  assert.equal(collision.note?.text, "Checked");
  assert.equal(second.save(founder, noteChange({ ...payload, expectedVersion: 2, text: "Checked", status: "archived" })).note?.version, 3);
  assert.deepEqual(first.history(root, payload.id).versions.map(item => [item.version, item.status, item.text]),
    [[3, "archived", "Checked"], [2, "resolved", "Checked"], [1, "open", "An observation"]]);
  assert.equal(first.notes(root).notes[0].createdBy, founder);
});

test("goal and intake URLs keep a safe component context without granting authority", () => {
  const id = randomUUID();
  const read = (href: string) => workspaceLocation(new URL(href, "http://127.0.0.1").searchParams);
  assert.equal(read(goalHref(id, root)).component, root);
  assert.equal(read(intakeHref(origin, root)).component, root);
  assert.deepEqual(read(intakeHref(origin, root)).origin, origin);
  assert.equal(read(goalHref(id, "https://elsewhere.invalid")).component, null);
  assert.equal(read(goalHref(id, root) + "&component=module:sales").component, null);
});
