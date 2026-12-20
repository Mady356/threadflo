import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { hostedHqConfig, isHostedHqDeployment, isHqPilotIdentity } from "../lib/observability/hosted-hq-config";
import { readHostedGrant, withPostgresLedger } from "../lib/living-map/hosted-ledger";
import { projectComponentRegistry } from "../lib/living-map/component-workspace";
import { itemGoal } from "../lib/living-map/directory-items";
import { publishedAssessments, sessionAccess, sessionCommand, sessionFor, type KnowledgeActor } from "../lib/living-map/scoped-session-service";
import { verifySessionDecisions } from "../lib/living-map/session-decision-verification";
import { founderToday, recordVisit, visitWindow } from "../lib/living-map/founder-feed";
import { origin } from "./engineering-control-plane/phase4/workspace-policy.mjs";

test("the hosted HQ gate fails closed for production, merchant projects and fixture configuration", () => {
  const ref = "x".repeat(20);
  const env = { THREADFLO_HOSTED_HQ: "1", SATVASEEKR_APP_ENV: "staging", VERCEL_ENV: "preview",
    THREADFLO_HQ_SUPABASE_REF: ref, NEXT_PUBLIC_SUPABASE_URL: `https://${ref}.supabase.co`,
    THREADFLO_ENGINEERING_ORIGIN: "https://hq.preview.example.com" };
  assert.equal(isHostedHqDeployment({ ...env, VERCEL_ENV: "production" }), false);
  assert.deepEqual(hostedHqConfig(env), { ref, origin: env.THREADFLO_ENGINEERING_ORIGIN });
  for (const overrides of [
    { VERCEL_ENV: "production" }, { SATVASEEKR_APP_ENV: "production" },
    { NEXT_PUBLIC_SUPABASE_URL: "https://hedaspnaeqwekzdeuukd.supabase.co" },
    { THREADFLO_HQ_SUPABASE_REF: "sfspqwxkkurnajxywekc", NEXT_PUBLIC_SUPABASE_URL: "https://sfspqwxkkurnajxywekc.supabase.co" },
    { THREADFLO_BRAIN_MODE: "fixture" }, { THREADFLO_ENGINEERING_STATE_DIR: "/tmp/private" },
    { SUPABASE_SERVICE_ROLE_KEY: "configured" }, { NEXT_PUBLIC_THREADFLO_AUTH_COOKIE_DOMAIN: ".example.com" },
    { THREADFLO_ENGINEERING_ORIGIN: "http://127.0.0.1:3780" },
  ]) assert.equal(hostedHqConfig({ ...env, ...overrides }), null);
});

test("the integration pilot needs its exact disposable project, Preview origin and synthetic identities", () => {
  const ref = "ddteqtrpqmsmfklgbrov";
  const env = { THREADFLO_HOSTED_HQ: "1", SATVASEEKR_APP_ENV: "staging", VERCEL_ENV: "preview",
    THREADFLO_HQ_SUPABASE_REF: ref, NEXT_PUBLIC_SUPABASE_URL: `https://${ref}.supabase.co`,
    THREADFLO_ENGINEERING_ORIGIN: "https://threadflo-hq-pilot-satvaseekr.vercel.app" };
  assert.equal(hostedHqConfig(env), null);
  const pilot = { ...env, THREADFLO_HQ_INTEGRATION_PILOT: "1" };
  assert.equal(hostedHqConfig(pilot)?.pilot, true);
  for (const overrides of [
    { VERCEL_ENV: "production" }, { THREADFLO_ENGINEERING_ORIGIN: "https://example.org" },
    { THREADFLO_HQ_SUPABASE_REF: "hedaspnaeqwekzdeuukd", NEXT_PUBLIC_SUPABASE_URL: "https://hedaspnaeqwekzdeuukd.supabase.co" },
    { THREADFLO_BRAIN_MODE: "fixture" },
  ]) assert.equal(hostedHqConfig({ ...pilot, ...overrides }), null);
  assert.equal(isHqPilotIdentity("hq-pilot-founder-a@example.com"), true);
  assert.equal(isHqPilotIdentity("p15-owner@example.com"), false);
  assert.equal(isHqPilotIdentity("hq-pilot-founder-a@example.org"), false);
});

test("Postgres durably serializes approvals, history, retries and scoped handoff access", async t => {
  // Only use a disposable cluster on a private local socket.
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  assert.match(host ?? "", /^\/(?:private\/)?tmp\/threadflo-hq-pg\.[a-zA-Z0-9]+$/);
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options);
  let app = new Pool({ ...options, user: "threadflo_hq_runtime" });
  t.after(async () => { await app.end(); await admin.end(); });
  await admin.query("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE threadflo_hq_runtime LOGIN");
  await admin.query(await readFile(new URL("../supabase/hq/001_private_ledger.sql", import.meta.url), "utf8"));
  await admin.query("GRANT threadflo_hq_writer TO threadflo_hq_runtime");
  for (const role of ["anon", "authenticated", "service_role"]) {
    const client = await admin.connect();
    try {
      await client.query(`SET ROLE ${role}`);
      await assert.rejects(client.query("SELECT snapshot FROM threadflo_hq.ledger"), { code: "42501" });
    } finally { await client.query("RESET ROLE"); client.release(); }
  }

  const component = "model:visual-matching";
  const revision = "f".repeat(40);
  const registry = projectComponentRegistry(revision, () => null);
  const goalText = itemGoal(registry.components.find(item => item.id === component)!)!;
  const founder = { id: randomUUID(), founder: true };
  const cofounder = { id: randomUUID(), founder: true };
  const merchant = { id: randomUUID(), founder: false };
  const session = randomUUID();
  const client = { id: "client:hq-review", founder: false, read: [component], write: [component], session };
  const otherSession = randomUUID();
  const token = randomBytes(32).toString("base64url");
  const digest = createHash("sha256").update(token).digest("hex");
  await admin.query(`INSERT INTO threadflo_hq.client_grants(token_hash, principal, session_id, component, can_write, expires_at)
    VALUES ($1, $2, $3, $4, true, statement_timestamp() + interval '10 minutes')`, [digest, client.id, session, component]);
  const authorization = "Bearer " + token;
  assert.deepEqual(await readHostedGrant(app, authorization), client);
  await assert.rejects(app.query("UPDATE threadflo_hq.client_grants SET revoked_at=statement_timestamp()"), { code: "42501" });

  const draft = { title: "Synthetic shared assessment", objective: "Review the label fixture.",
    components: [component], writable: [component], participants: [cofounder.id, client.id] };
  const command = (action: string, input: object, actor: KnowledgeActor = founder, target = session, key = randomUUID()) =>
    withPostgresLedger(app, true, (store, goals) => {
      return sessionCommand(store, goals, actor, registry, { action, key, session: target,
        version: store.session(target)?.version, input });
    });

  await command("create", draft);
  await command("create", draft, founder, otherSession);
  assert.ok(await withPostgresLedger(app, false, store => sessionAccess(sessionFor(store, cofounder, session), founder)));
  await assert.rejects(withPostgresLedger(app, false, store => sessionFor(store, merchant, session)), /not_found/);
  await assert.rejects(withPostgresLedger(app, false, store => sessionFor(store, client, otherSession)), /not_found/);

  const key = randomUUID();
  const noteId = randomUUID();
  const note = { action: "note", key, version: 1, session, input: {
    id: noteId, component, text: "Synthetic observation.", expectedVersion: 0,
  } };
  const submitNote = () => withPostgresLedger(app, true, (store, goals) => sessionCommand(store, goals, client, registry, note));
  await Promise.all([submitNote(), submitNote()]);
  await assert.rejects(command("record_output", { id: randomUUID(), component: "module:sales",
    title: "Outside scope", summary: "Synthetic output" }, client), /scope_denied/);

  const decision = randomUUID();
  const assessment = { id: decision, item: component, goal: goalText, score: 2, rationale: "Limited synthetic examples.",
    evidence: ["https://example.com/synthetic-evidence"], milestone: "Review all labeled pairs." };
  await command("propose_assessment", assessment, client);
  await command("submit_decision", { id: decision, version: 1 }, client);
  await assert.rejects(command("approve", { id: decision, version: 2 }, client), /approval_required/);
  assert.deepEqual(await withPostgresLedger(app, false, store => publishedAssessments(store, cofounder, registry)), {});
  const attempts = await Promise.allSettled([
    command("approve", { id: decision, version: 2 }, founder),
    command("approve", { id: decision, version: 2 }, cofounder),
  ]);
  assert.equal(attempts.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(attempts.filter(result => result.status === "rejected").length, 1);
  const approvedRevision = await withPostgresLedger(app, false, store => publishedAssessments(store, cofounder, registry)[component].revision);
  await command("pin", { decisions: [{ id: decision, revision: approvedRevision }] }, cofounder);
  const pinned = await withPostgresLedger(app, true, async (store, goals) => {
    const approved = publishedAssessments(store, cofounder, registry)[component];
    assert.equal(approved.assessment.score, 2);
    const current = sessionFor(store, cofounder, session);
    await verifySessionDecisions(store, null, current.pinned);
    assert.equal(current.pinned.decisions[0].authority?.revision, approved.revision);
    const packet = { session, version: current.version, pinned: current.pinned, notes: [] };
    const command = { action: "submit", key: randomUUID(), objective: current.objective, session, contextVersion: current.version };
    const handoff = goals.dispatch(cofounder.id, command, { repository: origin, baseline: revision, ref: revision }, null, packet);
    return { handoff, revision: approved.revision };
  });
  const newer = randomUUID();
  await command("propose_assessment", { ...assessment, id: newer, score: 3 }, client);
  await command("submit_decision", { id: newer, version: 1 }, client);
  await command("approve", { id: newer, version: 2 }, cofounder);
  await app.end();
  app = new Pool({ ...options, user: "threadflo_hq_runtime" });

  await withPostgresLedger(app, false, (store, goals) => {
    assert.equal(store.note(component, noteId)?.version, 1);
    assert.equal(store.activity(session).filter(item => item.reference === noteId).length, 1);
    const history = store.decisionHistory(value => sessionAccess(value, cofounder));
    assert.ok(history.decisions.some(record => record.id === decision && record.authority?.revision === pinned.revision));
    assert.equal(publishedAssessments(store, founder, registry)[component].id, newer);
    assert.ok(goals.canReadKnowledgeHandoff(pinned.handoff, client.id));
    assert.equal(goals.canReadKnowledgeHandoff(pinned.handoff, merchant.id), false);
    const workspace = goals.workspace(pinned.handoff);
    assert.equal("stage" in workspace && workspace.stage, "handoff");
    assert.equal(goals.knowledgeHandoff(pinned.handoff).pinned.decisions[0].assessment.assessment.score, 2);
  });

  await assert.rejects(withPostgresLedger(app, true, store => {
    store.sessionEvent(session, founder.id, "test.never_committed", null);
    throw new Error("test_rollback");
  }), /test_rollback/);
  assert.equal(await withPostgresLedger(app, false, store => store.activity(session).some(row => row.action === "test.never_committed")), false);
  await admin.query("UPDATE threadflo_hq.client_grants SET revoked_at=statement_timestamp() WHERE token_hash=$1", [digest]);
  assert.equal(await readHostedGrant(app, authorization), null);

  // A snapshot saved before founder visits existed still opens, and gains the table on the next write.
  const revisionNow = async () => Number((await admin.query("SELECT revision FROM threadflo_hq.ledger")).rows[0].revision);
  await withPostgresLedger(app, true, store => { store.db.exec("DROP TABLE founder_visits"); });
  const ids = registry.components.map(item => item.id);
  const first = await withPostgresLedger(app, false, store => founderToday(store, cofounder, ids, "Co", Date.now(), founder.id));
  assert.equal(first.since, null);
  assert.equal(first.due, true);
  assert.ok(first.entries.some(entry => !entry.own && entry.kind === "session"));
  // A founder outside both sessions reads the shared note and nothing recorded in a session.
  const outside = await withPostgresLedger(app, false, store => founderToday(store, { id: randomUUID(), founder: true }, ids, "New", Date.now(), ""));
  assert.deepEqual([outside.sessions.length, ...new Set(outside.entries.map(entry => entry.kind))], [0, "note"]);
  const before = await revisionNow();
  const later = Date.now() + visitWindow + 60_000;
  assert.equal(await withPostgresLedger(app, true, store => recordVisit(store, founder.id, "Founder")), true);
  assert.equal(await revisionNow(), before + 1);
  // A second open in the same visit, by either route, leaves the ledger row untouched.
  assert.equal(await withPostgresLedger(app, true, store => recordVisit(store, founder.id, "Founder")), false);
  assert.equal(await revisionNow(), before + 1);
  assert.equal(await withPostgresLedger(app, true, store => recordVisit(store, founder.id, "Founder", later)), true);
  const seen = await withPostgresLedger(app, false, store => founderToday(store, cofounder, ids, "Co", later, founder.id));
  assert.deepEqual(seen.founders.map(item => [item.name, item.self]), [["Co", true], ["Founder", false]]);
  assert.equal((await withPostgresLedger(app, false, store => store.visits()))[0].previous !== null, true);
});
