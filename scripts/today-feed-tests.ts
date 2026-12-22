import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { SharedKnowledge } from "../lib/living-map/shared-knowledge";
import { WorkspaceStore } from "./engineering-control-plane/phase4/state.mjs";
import { projectComponentRegistry } from "../lib/living-map/component-workspace";
import { sessionCommand, type KnowledgeActor } from "../lib/living-map/scoped-session-service";
import { founderName, founderToday, recordVisit, visitState, visitWindow, type FeedEntry } from "../lib/living-map/founder-feed";
import { nextUp, searchHq, sinceLastVisit, type SearchItem } from "../lib/living-map/today";
import { snapshot } from "../lib/living-map/github-changes";
import { atlas } from "../lib/living-map/atlas";
import { journeyByComponent } from "../lib/living-map/journeys";

const registry = projectComponentRegistry(null, () => null);
const ids = registry.components.map(item => item.id);
const visible = new Set(ids);
const scope = "step:purchase.return-source";
const me = { id: randomUUID(), founder: true };
const other = { id: randomUUID(), founder: true };
const allowlist = [me.id, other.id].join(",");

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "tf-today-"));
  const file = join(dir, "test.sqlite");
  const db = new SharedKnowledge(file);
  const goals = new WorkspaceStore(file);
  t.after(() => { db.close(); goals.close(); rmSync(dir, { recursive: true, force: true }); });
  const run = (actor: KnowledgeActor, session: string, action: string, input: object) =>
    sessionCommand(db, goals, actor, registry, { action, session, version: db.session(session)?.version, input, key: randomUUID() });
  const read = (viewer: KnowledgeActor = me, now = Date.now()) => founderToday(db, viewer, ids, "Me", now, allowlist);
  return { db, file, run, read };
}
const draft = { title: "Shared return check", objective: "Verify a shared code", components: [scope], writable: [scope] };

test("the list holds other people's readable work, newest first, and never the viewer's own", async t => {
  const { db, run, read } = fixture(t);
  const shared = randomUUID(), hidden = randomUUID(), mine = randomUUID();
  run(other, shared, "create", { ...draft, participants: [me.id] });
  run(other, hidden, "create", { ...draft, title: "Private to the co-founder" });
  run(other, hidden, "record_output", { id: randomUUID(), component: scope, title: "Private output", summary: "Kept out" });
  await wait(5);
  const cut = new Date().toISOString();
  await wait(5);
  run(me, mine, "create", { ...draft, title: "My own session" });
  db.save(me.id, { id: randomUUID(), component: scope, text: "My own note", expectedVersion: 0, status: "open", links: {} });
  db.save(other.id, { id: randomUUID(), component: scope, text: "Count the returned caps", expectedVersion: 0, status: "open", links: {} });
  await wait(5);
  const decision = randomUUID();
  run(other, shared, "propose", { id: decision, components: [scope], text: "Use exact labels.", rationale: "Example." });
  await wait(5);
  run(other, shared, "record_output", { id: randomUUID(), component: scope, title: "Return report", summary: "Two changes checked" });

  const today = read();
  assert.doesNotMatch(JSON.stringify(today), /Private/);
  assert.equal(today.sessions.some(item => item.id === hidden), false);
  assert.deepEqual(today.sessions.map(item => item.id).sort(), [shared, mine].sort());
  assert.ok(today.entries.some(entry => entry.own && /My own session/.test(entry.title)));
  // The co-founder sees their private session. The membership rule decides, not the role.
  assert.match(JSON.stringify(read(other)), /Private output/);
  assert.throws(() => founderToday(db, { id: "client:review", founder: false, read: [scope] }, ids, "Agent"), /scope_denied/);

  const first = sinceLastVisit(today.entries, { ...snapshot, requests: [] }, visible, null);
  assert.deepEqual(first.map(row => row.title), ["Co-founder recorded an output: Return report",
    "Co-founder proposed a decision: Use exact labels.", "Co-founder added a note: Count the returned caps",
    "Co-founder started work: Shared return check"]);
  assert.equal(first[0].detail, "Output · " + journeyByComponent[scope].name);
  assert.match(first[1].href, new RegExp("session=" + shared + "#decision-" + decision + "$"));
  assert.ok(first.every(row => !/My own/.test(row.title)));
  const later = sinceLastVisit(today.entries, { ...snapshot, requests: [] }, visible, cut);
  assert.equal(later.length, 3);
  assert.deepEqual(sinceLastVisit(today.entries, { ...snapshot, requests: [] }, visible, new Date().toISOString()), []);
  assert.deepEqual(sinceLastVisit(today.entries, { ...snapshot, requests: [] }, new Set<string>(), null), []);

  // Names come from each founder's own visit record.
  recordVisit(db, other.id, "Advik");
  assert.match(read().entries.find(entry => !entry.own)!.title, /^Advik /);
});

test("pull requests join the list by GitHub's own update time, and a first visit shows ten", () => {
  const entries: FeedEntry[] = Array.from({ length: 14 }, (_, index) => ({ id: "s" + index, own: false, kind: "session",
    at: new Date(Date.UTC(2026, 11, 1 + index)).toISOString(), title: "Entry " + index, detail: "Session", component: scope, href: "/x" }));
  const first = sinceLastVisit(entries, snapshot, visible, null);
  assert.equal(first.length, 10);
  const times = first.map(row => Date.parse(row.at));
  assert.deepEqual(times, [...times].sort((a, b) => b - a));
  const tracked = snapshot.requests.find(pr => [100, 127].includes(pr.number))!;
  const feed = { ...snapshot, source: "github" as const, requests: snapshot.requests.map(pr =>
    pr.number === tracked.number ? { ...pr, state: "Merged" as const, updatedAt: "2027-01-02T00:00:00Z" } : pr) };
  const rows = sinceLastVisit(entries, feed, visible, "2027-01-01T00:00:00Z");
  assert.deepEqual(rows.map(row => row.id), ["pr" + tracked.number]);
  assert.match(rows[0].detail, /^Pull request · Merged · .*→ Merged/);
  assert.equal(sinceLastVisit(entries, snapshot, visible, "2027-01-01T00:00:00Z").length, 0);
});

test("a visit is written once per visit, an older snapshot gains the table, and only listed founders appear", t => {
  const { db, file, read } = fixture(t);
  db.save(other.id, { id: randomUUID(), component: scope, text: "Kept", expectedVersion: 0, status: "open", links: {} });
  db.db.exec("DROP TABLE founder_visits");
  const reopened = new SharedKnowledge(file);
  try {
    assert.deepEqual(reopened.visits(), []);
    assert.equal(reopened.notes(scope).notes.length, 1);
  } finally { reopened.close(); }

  const start = Date.parse("2026-12-18T09:00:00Z");
  assert.deepEqual(visitState(db, me.id, start), { since: null, due: true });
  assert.equal(recordVisit(db, me.id, "Mady", start), true);
  // Reloads, and returning from the Map, continue the same visit without another write.
  assert.equal(recordVisit(db, me.id, "Mady", start + 60_000), false);
  assert.deepEqual(visitState(db, me.id, start + 60_000), { since: null, due: false });
  assert.equal(db.visits().length, 1);
  // The next visit measures from the one before it and keeps doing so while it lasts.
  const next = start + visitWindow;
  assert.deepEqual(visitState(db, me.id, next), { since: new Date(start).toISOString(), due: true });
  assert.equal(recordVisit(db, me.id, "Mady", next), true);
  assert.deepEqual(visitState(db, me.id, next + 1000), { since: new Date(start).toISOString(), due: false });
  assert.deepEqual(db.visits().map(visit => ({ ...visit })), [{ founder: me.id, seen: new Date(next).toISOString(), previous: new Date(start).toISOString(), name: "Mady" }]);

  recordVisit(db, other.id, "Advik", next);
  recordVisit(db, randomUUID(), "Removed founder", next);
  assert.deepEqual(read(me, next + 1000).founders, [{ name: "Me", self: true, seen: null },
    { name: "Advik", self: false, seen: new Date(next).toISOString() }]);
  assert.equal(founderName({ name: null, email: "someone@example.com" }), "someone");
  assert.equal(founderName({ name: " Mady ", email: "someone@example.com" }), "Mady");
  assert.doesNotMatch(JSON.stringify(read()), /@/);
});

test("next up starts with recently touched items, then the App modules, and stops at four", () => {
  const modules = ["module:purchase", "module:production", "module:sales"];
  const rows = nextUp([{ at: "2026-12-01T00:00:00Z", component: "module:sales" }, { at: "2026-12-03T00:00:00Z", component: scope },
    { at: "2026-12-02T00:00:00Z", component: "unknown:item" }], visible,
    { [scope]: { assessment: { milestone: "Count every returned piece." } }, "module:sales": { assessment: { milestone: null } } });
  assert.deepEqual(rows.map(row => row.id), [scope, "module:sales", "module:purchase", "module:production"]);
  assert.deepEqual(rows.map(row => row.recent), [true, true, false, false]);
  assert.equal(rows[0].check, "Count every returned piece.");
  assert.equal(rows[1].check, atlas["module:sales"].next);
  assert.deepEqual(nextUp([], visible, {}).map(row => row.id).slice(0, 3), modules);
  assert.deepEqual(nextUp([], new Set(["module:sales"]), {}).map(row => row.id), ["module:sales"]);
});

test("search needs every word, ranks names first and groups in a fixed order", () => {
  const item = (id: string, group: SearchItem["group"], title: string, detail = "", more = ""): SearchItem =>
    ({ id, group, title, detail, more, href: "/" + id });
  const items = [item("n1", "Notes, decisions and evidence", "Advik added a note: purchase caps", "Note · Purchase"),
    item("m1", "Map", "Supplier return", "App · Purchase", "Send goods back"), item("m2", "Map", "Purchase", "App", "Record what arrived"),
    item("m3", "Map", "New purchase", "App · Purchase"), item("w1", "Work", "Check purchase receipts", "Session · active · Purchase")];
  const found = searchHq(items, "  PURCHASE ");
  assert.deepEqual(found.map(group => group.group), ["Map", "Work", "Notes, decisions and evidence"]);
  assert.deepEqual(found[0].items.map(hit => hit.id), ["m2", "m3", "m1"]);
  assert.deepEqual(searchHq(items, "purchase return")[0].items.map(hit => hit.id), ["m1"]);
  assert.deepEqual(searchHq(items, "arrived").flatMap(group => group.items.map(hit => hit.id)), ["m2"]);
  assert.deepEqual(searchHq(items, "purchase", 1)[0].items.map(hit => hit.id), ["m2"]);
  assert.deepEqual(searchHq(items, "   "), []);
  assert.deepEqual(searchHq(items, "zebra"), []);
});
