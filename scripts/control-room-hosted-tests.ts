// Hosted Control Room ledger tests.
//
// Requires a disposable loopback PostgreSQL superuser URL in
// CONTROL_ROOM_TEST_DATABASE_URL. The suite creates and drops its own database.
//   CONTROL_ROOM_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55432/postgres \
//     node --import tsx --test scripts/control-room-hosted-tests.ts
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { Client, Pool } from "pg";
import { projectComponentRegistry } from "../lib/living-map/component-workspace";
import { itemGoal } from "../lib/living-map/directory-items";
import { changes, hostedLimits, hydrate, ledgerTables, runHostedLedger, snapshot, type LedgerConnection } from "../lib/living-map/hosted-ledger";
import { hostedControlRoom } from "../lib/observability/engineering-access";
import { publishedAssessments, sessionCommand, type KnowledgeActor } from "../lib/living-map/scoped-session-service";
import { SharedKnowledge } from "../lib/living-map/shared-knowledge";

const admin = process.env.CONTROL_ROOM_TEST_DATABASE_URL;
const migration = readFileSync("supabase/migrations/20261217120000_control_room_hosted_ledger.sql", "utf8");
const database = `control_room_test_${process.pid}`;
const founder: KnowledgeActor = { id: randomUUID(), founder: true };
const registry = projectComponentRegistry(null, () => null);
const item = registry.components.find(entry => entry.id === "model:visual-matching")!;
let runtime: Pool;
let superuser: Pool;

if (admin) {
  const parsed = new URL(admin);
  if (!["127.0.0.1", "localhost"].includes(parsed.hostname)) throw new Error("Use a disposable loopback database");
}

const url = (user: string, password?: string) => {
  const target = new URL(admin!);
  target.username = user;
  target.password = password ?? "";
  target.pathname = "/" + database;
  return target.toString();
};

before(async () => {
  if (!admin) return;
  const root = new Client({ connectionString: admin });
  await root.connect();
  await root.query(`DROP DATABASE IF EXISTS ${database}`);
  await root.query(`CREATE DATABASE ${database}`);
  for (const role of ["anon", "authenticated", "service_role"])
    await root.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='${role}') THEN CREATE ROLE ${role} NOLOGIN; END IF; END $$`);
  await root.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='control_room_test_app') THEN CREATE ROLE control_room_test_app LOGIN PASSWORD 'disposable'; END IF; END $$`);
  await root.end();
  superuser = new Pool({ connectionString: url(new URL(admin).username) });
  await superuser.query(migration);
  await superuser.query(migration); // Re-applying is a no-op.
  await superuser.query("GRANT control_room_runtime TO control_room_test_app");
  for (const role of ["anon", "authenticated", "service_role"]) await superuser.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
  runtime = new Pool({ connectionString: url("control_room_test_app", "disposable"), max: 6 });
});

after(async () => {
  if (!admin) return;
  await runtime?.end();
  await superuser?.end();
  const root = new Client({ connectionString: admin });
  await root.connect();
  await root.query(`DROP DATABASE IF EXISTS ${database}`);
  await root.end();
});

async function connection(): Promise<LedgerConnection> {
  const client = await runtime.connect();
  return { client, release: () => client.release() };
}

const ledger = <T>(write: boolean, run: Parameters<typeof runHostedLedger<T>>[2]) =>
  connection().then(open => runHostedLedger(open, write, run));

const send = (body: object) => ledger(true, (store, goals) => sessionCommand(store, goals, founder, registry, body));
const command = (session: string, action: string, input: object, key = randomUUID()) =>
  ledger(false, store => store.session(session)?.version).then(version =>
    send({ action, key, session, ...(version !== undefined && { version }), input }));

const head = async () => (await superuser.query("SELECT revision FROM control_room.ledger_head WHERE ledger='knowledge'")).rows[0]?.revision;
const rowCount = async () => Number((await superuser.query("SELECT count(*) FROM control_room.ledger_rows")).rows[0].count);

test("merchant and service roles cannot read the hosted ledger", { skip: !admin && "no disposable database" }, async () => {
  for (const role of ["anon", "authenticated", "service_role"]) {
    const client = await superuser.connect();
    try {
      await client.query("BEGIN");
      await client.query(`SET LOCAL ROLE ${role}`);
      await client.query("SAVEPOINT probe");
      await assert.rejects(client.query("SELECT * FROM control_room.ledger_rows"), /permission denied/);
      await client.query("ROLLBACK TO SAVEPOINT probe");
      await assert.rejects(client.query("SELECT * FROM control_room.ledger_head"), /permission denied/);
    } finally { await client.query("ROLLBACK"); client.release(); }
  }
});

test("a founder session, assessment and approval persist across requests", { skip: !admin && "no disposable database" }, async () => {
  process.env.THREADFLO_BRAIN_MODE = "unconfigured";
  const session = randomUUID();
  const createKey = randomUUID();
  const create = { title: "Review visual matching", objective: "Review the goal against a synthetic example.",
    components: [item.id], writable: [item.id] };
  const body = { action: "create", key: createKey, session, input: create };
  const receipt = await send(body);
  assert.deepEqual(receipt, { sessionId: session, decisionId: null });
  const afterCreate = await head();
  const rows = await rowCount();

  // A replay with the same key returns the stored receipt and writes nothing.
  assert.deepEqual(await send(body), receipt);
  // The same key with a different body is refused.
  await assert.rejects(send({ ...body, input: { ...create, title: "Changed" } }), /idempotency_conflict/);
  assert.equal(await head(), afterCreate);
  assert.equal(await rowCount(), rows);

  const assessment = randomUUID();
  await command(session, "propose_assessment", { id: assessment, item: item.id, goal: itemGoal(item), score: 2,
    rationale: "Synthetic fixture example", evidence: ["https://example.invalid/fixture"], milestone: "Review more examples" });
  await command(session, "submit_decision", { id: assessment, version: 1 });
  await command(session, "approve", { id: assessment, version: 2 });

  const published = await ledger(false, store => publishedAssessments(store, founder, registry));
  assert.equal(published[item.id].assessment.score, 2);
  const view = await ledger(false, store => ({ session: store.session(session), activity: store.activity(session) }));
  assert.equal(view.session?.status, "active");
  assert.deepEqual(view.activity.map(entry => entry.action).reverse(), ["session.created", "propose_assessment", "submit_decision", "approve"]);
});

test("reads never change the durable ledger", { skip: !admin && "no disposable database" }, async () => {
  const revision = await head();
  const rows = await rowCount();
  await ledger(false, store => store.save(founder.id, { id: randomUUID(), component: item.id, expectedVersion: 0, status: "open", text: "Discarded", links: {} }));
  assert.equal(await head(), revision);
  assert.equal(await rowCount(), rows);
});

test("a failed write rolls back every row", { skip: !admin && "no disposable database" }, async () => {
  const revision = await head();
  const rows = await rowCount();
  await assert.rejects(ledger(true, store => {
    store.save(founder.id, { id: randomUUID(), component: item.id, expectedVersion: 0, status: "open", text: "Rolled back", links: {} });
    throw new Error("simulated_failure");
  }), /simulated_failure/);
  assert.equal(await head(), revision);
  assert.equal(await rowCount(), rows);
});

test("concurrent writers are serialized and none is lost", { skip: !admin && "no disposable database" }, async () => {
  const ids = Array.from({ length: 8 }, () => randomUUID());
  await Promise.all(ids.map(id => ledger(true, async store => {
    const saved = store.save(founder.id, { id, component: item.id, expectedVersion: 0, status: "open", text: `Parallel ${id}`, links: {} });
    await new Promise(resolve => setTimeout(resolve, 20));
    return saved;
  })));
  const notes = await ledger(false, store => store.notes(item.id).notes.map(note => note.id));
  for (const id of ids) assert.ok(notes.includes(id));

  // Two edits from the same version: exactly one wins, the other sees a conflict.
  const [note] = ids;
  const results = await Promise.all(["First edit", "Second edit"].map(text => ledger(true, store =>
    store.save(founder.id, { id: note, component: item.id, expectedVersion: 1, status: "open", text, links: {} }))));
  assert.deepEqual(results.map(result => result.conflict).sort(), [false, true]);
  const stored = await ledger(false, store => store.note(item.id, note));
  assert.equal(stored?.version, 2);
});

test("competing approvals of the same assessment slot resolve to one winner", { skip: !admin && "no disposable database" }, async () => {
  process.env.THREADFLO_BRAIN_MODE = "unconfigured";
  const session = randomUUID();
  await command(session, "create", { title: "Rival review", objective: "Compare two proposed ratings.",
    components: [item.id], writable: [item.id] });
  const current = (await ledger(false, store => publishedAssessments(store, founder, registry)))[item.id];
  const proposals = [randomUUID(), randomUUID()];
  for (const [index, id] of proposals.entries()) {
    await command(session, "propose_assessment", { id, item: item.id, goal: itemGoal(item), score: 3 + index,
      rationale: "Synthetic rival", evidence: ["https://example.invalid/rival"], milestone: "Review more examples" });
    await command(session, "submit_decision", { id, version: 1 });
  }
  const outcomes = await Promise.allSettled(proposals.map(id => command(session, "approve", { id, version: 2 })));
  assert.equal(outcomes.filter(outcome => outcome.status === "fulfilled").length, 1);
  const rejected = outcomes.find(outcome => outcome.status === "rejected") as PromiseRejectedResult;
  assert.match(String(rejected.reason), /decision_conflict|session_conflict/);
  const published = (await ledger(false, store => publishedAssessments(store, founder, registry)))[item.id];
  assert.notEqual(published.revision, current?.revision);
  assert.ok([3, 4].includes(published.assessment.score));
});

test("a write that would exceed the hosted limit is refused and the ledger stays readable", { skip: !admin && "no disposable database" }, async () => {
  const revision = await head();
  const limit = hostedLimits.rows;
  hostedLimits.rows = await rowCount() + 1;
  try {
    await assert.rejects(ledger(true, store => store.save(founder.id, { id: randomUUID(), component: item.id,
      expectedVersion: 0, status: "open", text: "Over the limit", links: {} })), /ledger_too_large/);
  } finally { hostedLimits.rows = limit; }
  assert.equal(await head(), revision);
  assert.ok((await ledger(false, store => store.notes(item.id))).notes.length > 0);
});

test("hydration refuses rows that do not match the ledger schema", () => {
  const store = new SharedKnowledge(":memory:");
  try {
    const tables = ledgerTables(store);
    assert.ok(tables.every(table => table.key.length));
    assert.throws(() => hydrate(store, [{ tbl: "unknown_table", row: { id: "x" } }], tables), /ledger_schema_invalid/);
    assert.throws(() => hydrate(store, [{ tbl: "component_notes", row: { id: "x", injected: 1 } }], tables), /ledger_schema_invalid/);
    assert.throws(() => hydrate(store, [{ tbl: "component_note_versions", row: { id: "missing", version: 1, author: "a",
      updatedAt: "t", text: "x", status: "open", links: "{}" } }], tables), /ledger_integrity_failed/);
    const note = { id: randomUUID(), component: item.id, createdAt: "t", createdBy: "a", version: 1 };
    assert.throws(() => hydrate(store, [{ tbl: "component_notes", key: JSON.stringify(["other"]), row: note }], tables), /ledger_key_mismatch/);
    hydrate(store, [{ tbl: "component_notes", key: JSON.stringify([note.id]), row: note }], tables);
    assert.throws(() => hydrate(store, Array.from({ length: hostedLimits.rows + 1 }, () => ({ tbl: "component_notes", row: {} })), tables), /ledger_too_large/);
  } finally { store.close(); }
});

test("snapshots detect inserted, updated and deleted rows", () => {
  const store = new SharedKnowledge(":memory:");
  try {
    const before = snapshot(store);
    const id = randomUUID();
    store.save(founder.id, { id, component: item.id, expectedVersion: 0, status: "open", text: "One", links: {} });
    const inserted = changes(before, snapshot(store));
    assert.deepEqual(inserted.upserts.map(row => row.tbl).sort(), ["component_note_versions", "component_notes"]);
    const middle = snapshot(store);
    store.save(founder.id, { id, component: item.id, expectedVersion: 1, status: "resolved", text: "One", links: {} });
    const updated = changes(middle, snapshot(store));
    assert.equal(updated.upserts.length, 2);
    assert.equal(updated.deletes.length, 0);
    assert.deepEqual(changes(snapshot(store), snapshot(store)), { upserts: [], deletes: [] });
  } finally { store.close(); }
});

test("hosted mode needs every setting and never serves fixture authority or a local ledger", () => {
  const ca = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----";
  const ready = { THREADFLO_CONTROL_ROOM_HOSTED: "1", THREADFLO_CONTROL_ROOM_ORIGIN: "https://hq.threadflo.in",
    THREADFLO_ENGINEERING_FOUNDER_IDS: randomUUID(), THREADFLO_CONTROL_ROOM_DATABASE_URL: "postgresql://app@db.example.invalid:6543/postgres",
    THREADFLO_CONTROL_ROOM_DATABASE_CA: ca } as unknown as NodeJS.ProcessEnv;
  assert.deepEqual(hostedControlRoom(ready), { origin: "https://hq.threadflo.in" });
  assert.equal(hostedControlRoom({ ...ready, THREADFLO_CONTROL_ROOM_HOSTED: "0" }), null);
  assert.equal(hostedControlRoom({ ...ready, THREADFLO_CONTROL_ROOM_ORIGIN: "http://hq.threadflo.in" }), null);
  assert.equal(hostedControlRoom({ ...ready, THREADFLO_BRAIN_MODE: "fixture" }), null);
  assert.equal(hostedControlRoom({ ...ready, THREADFLO_ENGINEERING_STATE_DIR: "/private/state" }), null);
  assert.equal(hostedControlRoom({ ...ready, THREADFLO_ENGINEERING_FOUNDER_IDS: " " }), null);
  assert.equal(hostedControlRoom({ ...ready, THREADFLO_CONTROL_ROOM_DATABASE_CA: "" }), null);
  assert.equal(hostedControlRoom({ ...ready, THREADFLO_CONTROL_ROOM_DATABASE_URL: "https://db.example.invalid" }), null);
  for (const query of ["?sslmode=no-verify", "?sslmode=disable", "?ssl=false", "#x"])
    assert.equal(hostedControlRoom({ ...ready, THREADFLO_CONTROL_ROOM_DATABASE_URL: ready.THREADFLO_CONTROL_ROOM_DATABASE_URL + query }), null);
});
