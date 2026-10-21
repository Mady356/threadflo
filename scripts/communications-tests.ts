/**
 * Communications acceptance tests (A–G) against an isolated local Postgres
 * with the real Production domain service.
 *
 * Business A uses the real Cloud API adapter pointed at a fake Graph API
 * (no network). Business B uses the local test provider. All data is
 * fictional. Run: npm run test:communications
 */
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { createDatabase } from "./comms-local-db.mjs";

const DB_NAME = "threadflo_production_isolated_comms_test";

type FakeCall = { url: string; body: any };
const graph = { calls: [] as FakeCall[], script: [] as ("ok" | "timeout" | "unavailable" | "window_closed" | "server_error")[] };

async function fakeFetch(input: any, init?: any): Promise<Response> {
  const url = String(input);
  const body = init?.body ? JSON.parse(init.body) : null;
  if (url.includes("/message_templates")) {
    return Response.json({ data: [
      { name: "threadflo_job_issued", language: "en", status: "APPROVED", category: "UTILITY", components: [{ type: "BODY", text: "New job {{2}} from {{1}}.\n{{3}}.\n{{4}}.\n{{5}}\nReply here when pieces are ready." }] },
      { name: "threadflo_receipt_recorded", language: "en", status: "APPROVED", category: "UTILITY", components: [{ type: "BODY", text: "{{1}} recorded {{2}} received for {{3}}.\n{{4}}.\nStill with you: {{5}}." }] },
      { name: "pending_template", language: "en", status: "PENDING", category: "UTILITY", components: [{ type: "BODY", text: "{{1}}" }] },
    ] });
  }
  if (!init?.method || init.method === "GET") return Response.json({ display_phone_number: "+91 90000 99999", verified_name: "Palki Fashion (fixture)", quality_rating: "GREEN" });
  graph.calls.push({ url, body });
  const outcome = graph.script.shift() || "ok";
  if (outcome === "timeout") throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
  if (outcome === "unavailable") throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  if (outcome === "window_closed") return Response.json({ error: { code: 131047, message: "Re-engagement message" } }, { status: 400 });
  if (outcome === "server_error") return Response.json({ error: { code: 131000, message: "Something went wrong" } }, { status: 500 });
  return Response.json({ messaging_product: "whatsapp", contacts: [{ wa_id: body.to }], messages: [{ id: `wamid.fake.${graph.calls.length}`, message_status: "accepted" }] });
}

const A = { business: "00000000-0000-4000-8000-0000000000a1", group: "00000000-0000-4000-8000-0000000000a2", entity: "00000000-0000-4000-8000-0000000000a3", user: "00000000-0000-4000-8000-0000000000a4" };
const B = { business: "00000000-0000-4000-8000-0000000000b1", group: "00000000-0000-4000-8000-0000000000b2", entity: "00000000-0000-4000-8000-0000000000b3", user: "00000000-0000-4000-8000-0000000000b4" };
const RAMESH_PHONE = "919000000001"; // fictional
const NEW_PHONE = "919000000077";
const APP_SECRET = "fixture-app-secret-not-real";

async function main() {
  // Exercise legacy opt-in automation only with this suite's fake provider.
  // Default-off behavior is covered by complete-app-tests.ts.
  process.env.COMMS_AUTOMATIONS_ALLOWED = "true";
  const { url } = await createDatabase(DB_NAME);
  process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL = url;
  Object.assign(process.env, {
    WHATSAPP_CLOUD_ACCESS_TOKEN: "fixture-token-not-real",
    WHATSAPP_APP_SECRET: APP_SECRET,
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: "fixture-verify",
    WHATSAPP_CLOUD_PHONE_NUMBER_ID: "100000000000001",
    WHATSAPP_CLOUD_WABA_ID: "200000000000001",
    WHATSAPP_CLOUD_BUSINESS_GROUP_ID: A.group,
    WHATSAPP_CLOUD_MODE: "meta_test",
  });

  const { productionLocalDB, closeProductionDB, productionCommand } = await import("../lib/server/production-workspace");
  const { blankJob, payable } = await import("../lib/production/workspace");
  const { commsDB, setCommsDBForTests } = await import("../lib/communications/db");
  const { setCloudProviderForTests } = await import("../lib/communications/providers");
  const { CloudProvider } = await import("../lib/communications/providers/cloud");
  const { runCommsWorkerOnce } = await import("../lib/communications/worker");
  const { handleCloudWebhookPost, handleCloudWebhookGet } = await import("../lib/communications/webhook");
  const { recordWebhookEvents, processWebhookReceipts } = await import("../lib/communications/delivery");
  const svc = await import("../lib/communications/service");
  const { projectProductionEvent } = await import("../lib/communications/production");
  const { interpretText } = await import("../lib/communications/parse");

  setCloudProviderForTests(new CloudProvider(fakeFetch as typeof fetch, 2000));
  const pg = productionLocalDB()!;
  const q = async (sql: string, params: unknown[] = []) => (await pg.query(sql, params)).rows;
  const one = async (sql: string, params: unknown[] = []) => (await q(sql, params))[0];
  const db = commsDB();

  // ------------------------------------------------------------ fixtures (fictional)
  const ids: Record<string, string> = {};
  for (const s of [{ ...A, name: "Palki Fashion" }, { ...B, name: "Other Boutique" }]) {
    await q("insert into businesses(id,name) values($1,$2)", [s.business, s.name]);
    await q("insert into business_groups(id,name,auth_business_id,is_demo) values($1,$2,$3,true)", [s.group, s.name, s.business]);
    await q("insert into auth.users(id,email) values($1,$2)", [s.user, `${s.user.slice(-2)}@example.invalid`]);
    await q("insert into users(id,name,role) values($1,$2,'owner')", [s.user, "Fixture owner"]);
    await q("insert into company_entities(id,name,business_group_id) values($1,$2,$3)", [s.entity, `${s.name} branch`, s.group]);
  }
  ids.location = randomUUID();
  await q("insert into inventory_locations(id,name,company_entity_id,business_group_id) values($1,'Main Godown',$2,$3)", [ids.location, A.entity, A.group]);
  ids.ramesh = randomUUID(); ids.anwar = randomUUID(); ids.rameshB = randomUUID();
  await q("insert into external_parties(id,name,party_type,phone,business_group_id) values($1,'Ramesh Kumar','karigar','+91 90000 00001',$2),($3,'Anwar Ali','tailor','9000000002',$2)", [ids.ramesh, A.group, ids.anwar]);
  // The same person, with the same number, also works for business B.
  await q("insert into external_parties(id,name,party_type,phone,business_group_id) values($1,'Ramesh K','karigar','9000000001',$2)", [ids.rameshB, B.group]);

  const opActor = { userId: A.user, businessId: A.business, businessGroupId: A.group, role: "owner", isDemo: true } as const;
  const actorA = { userId: A.user, businessId: A.business, businessGroupId: A.group, role: "owner", canRead: true, canAct: true, canManage: true };
  const actorB = { userId: B.user, businessId: B.business, businessGroupId: B.group, role: "owner", canRead: true, canAct: true, canManage: true };

  async function stock(name: string, n: number) {
    const pid = randomUUID(), sid = randomUUID();
    await q("insert into products(id,sku,title,category,status,business_group_id) values($1,$2,$3,'Fixture','active',$4)", [pid, pid, name, A.group]);
    await q("insert into inventory_units(id,product_id,sku,status,quantity,location_id,company_entity_id,metadata) values($1,$2,$3,'in_stock',$4,$5,$6,$7)", [sid, pid, name, n, ids.location, A.entity, { unit: "pcs" }]);
    return { id: randomUUID(), stockId: sid, productId: pid, name, code: name, unit: "pcs", quantity: n, used: 0, unused: 0, scrap: 0, loss: 0 };
  }
  async function execute(job: any, action: string, payload: any = {}, document?: any) {
    return (await productionCommand(opActor as any, A.entity, { id: job.id, revision: job.revision, operationId: randomUUID(), action: action as any, payload, document })) as any;
  }
  async function issueJob(worker: string, name: string, n: number, process: string, rate: number | null, due: string) {
    const input = await stock(name, n + 10);
    let j = blankJob(randomUUID(), A.entity, new Date().toISOString());
    Object.assign(j, {
      worker, source: ids.location, process, instructions: "Gold zari on the yoke only. INTERNAL: margin 40%", notes: "INTERNAL supplier cost ₹90",
      inputs: [{ ...input, quantity: n }],
      rate: rate === null ? j.rate : { status: "agreed", rate, basis: "accepted", due: "acceptance", approved: 0, version: 1 },
      due,
    });
    j = (await execute(j, "save", {}, j)).job;
    const res = await execute(j, "issue");
    return { job: res.job, operationId: res.operationId as string, output: res.job.outputs[0].id as string };
  }
  const signed = (body: unknown) => {
    const raw = Buffer.from(JSON.stringify(body));
    return { raw: new Uint8Array(raw), sig: `sha256=${createHmac("sha256", APP_SECRET).update(raw).digest("hex")}` };
  };
  const cloudMessage = (from: string, msg: Record<string, unknown>, id = `wamid.in.${randomUUID()}`) => ({
    object: "whatsapp_business_account",
    entry: [{ id: "200000000000001", changes: [{ field: "messages", value: {
      messaging_product: "whatsapp", metadata: { display_phone_number: "919000099999", phone_number_id: "100000000000001" },
      contacts: [{ wa_id: from, user_id: `IN.${from}`, profile: { name: `WhatsApp ${from.slice(-4)}` } }],
      messages: [{ from, from_user_id: `IN.${from}`, id, timestamp: String(Math.floor(Date.now() / 1000)), ...msg }],
    } }] }],
  });
  const inbound = async (from: string, text: string) => {
    const { raw, sig } = signed(cloudMessage(from, { type: "text", text: { body: text } }));
    const res = await handleCloudWebhookPost(raw, sig);
    assert.equal(res.status, 200, res.body);
    await runCommsWorkerOnce({ db, sweep: false });
  };
  const outbox = (group: string) => q("select * from comms_outbox where business_group_id=$1 order by created_at", [group]);
  const movements = async () => Number((await one("select count(*)::int n from inventory_movements")).n);
  const passed: string[] = [];
  const ok = (name: string) => { passed.push(name); console.log(`  ✓ ${name}`); };

  // ------------------------------------------------------------ setup: connect and enable
  assert.equal(handleCloudWebhookGet(new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": "fixture-verify", "hub.challenge": "12345" })).body, "12345");
  assert.equal(handleCloudWebhookGet(new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": "wrong", "hub.challenge": "1" })).status, 403);
  const before = await svc.connectionSettings(actorA, db);
  assert.equal(before.connection.state, "not_configured");
  const view = await svc.connectionAction(actorA, "register_cloud", db);
  assert.equal(view.state, "meta_test");
  await assert.rejects(svc.connectionAction(actorB, "register_cloud", db), /different business/);
  await svc.connectionAction(actorB, "use_local", db);
  // Rules start off and need approved templates.
  let autos = await svc.automations(actorA, db);
  assert.ok(autos.rules.every((r: any) => !r.enabled));
  await assert.rejects(svc.updateRule(actorA, "production.job_issued", { enabled: true, templateName: "pending_template" }, db), /approved template/);
  await svc.updateRule(actorA, "production.job_issued", { enabled: true, templateName: "threadflo_job_issued" }, db);
  await svc.updateRule(actorA, "production.receipt_recorded", { enabled: true, templateName: "threadflo_receipt_recorded" }, db);
  await svc.updateRule(actorA, "production.ready_declared", { enabled: true }, db);
  await assert.rejects(svc.connectWorker(actorA, { partyId: ids.ramesh, consent: true, consentSource: "telepathy" }, db), /agreed/);
  await svc.connectWorker(actorA, { partyId: ids.ramesh, consent: true, consentSource: "in_person" }, db);
  await svc.connectWorker(actorA, { partyId: ids.anwar, consent: true, consentSource: "phone_call" }, db);
  ok("setup: Cloud number registered for its business only, rules gated on approved templates, workers connected with recorded consent");

  // ------------------------------------------------------------ Test A
  const j412 = await issueJob(ids.ramesh, "Maroon Anarkali kurta", 40, "Zari embroidery", 180, "2026-10-16");
  let rows = await outbox(A.group);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].rule_key, "production.job_issued");
  assert.equal(rows[0].status, "ready");
  await runCommsWorkerOnce({ db, sweep: true });
  await runCommsWorkerOnce({ db, sweep: true }); // a refresh/second worker pass must not resend
  assert.equal(graph.calls.length, 1);
  const sentA = graph.calls[0].body;
  assert.equal(sentA.type, "template", "outside the 24h window a business-initiated message uses the approved template");
  assert.equal(sentA.template.name, "threadflo_job_issued");
  assert.equal(sentA.to, RAMESH_PHONE);
  const params = sentA.template.components[0].parameters.map((p: any) => p.text);
  assert.equal(params[0], "Palki Fashion");
  assert.equal(params[1], j412.job.reference);
  assert.match(params[2], /^Zari embroidery: 40 pieces Maroon Anarkali kurta$/);
  assert.match(params[3], /^Due Fri, 16 Oct$|^Due Fri 16 Oct$/);
  assert.equal(params[4], "Agreed rate: ₹180 per accepted piece.");
  assert.ok(!JSON.stringify(sentA).includes("INTERNAL supplier cost"), "internal notes never leave Threadflo");
  // Replaying the projection (e.g. after a crash) is a no-op.
  assert.equal(await projectProductionEvent(db, { eventId: j412.operationId, group: A.group, action: "issue", job: j412.job, payload: {}, at: new Date().toISOString(), snapshot: "commit" }), "already_projected");
  assert.equal((await outbox(A.group)).length, 1);
  // Messaging unavailable: the Production issue still succeeds; the sweep catches up later.
  setCommsDBForTests({ ...db, select: async () => { throw new Error("comms storage down"); } } as any);
  const jUnrated = await issueJob(ids.ramesh, "Teal short kurti", 25, "Mirror work", null, "2026-10-20");
  setCommsDBForTests(null);
  assert.equal(jUnrated.job.status, "active");
  assert.equal((await outbox(A.group)).length, 1, "nothing queued while Communications was down");
  await runCommsWorkerOnce({ db: commsDB(), sweep: true });
  rows = await outbox(A.group);
  assert.equal(rows.length, 2, "sweep projected the missed issue exactly once");
  assert.equal(graph.calls.length, 2);
  assert.equal(graph.calls[1].body.template.components[0].parameters[4].text, "Rate not agreed yet. Please confirm with the shop.");
  ok("A: one recorded issue → at most one message intent; template with real job facts; no internal notes; issue survives a messaging outage and the sweep catches up");

  // Status callbacks: delivered then read; the shop's "seen" is separate.
  const statusBody = (wamid: string, status: string, extra: Record<string, unknown> = {}) => ({
    object: "whatsapp_business_account",
    entry: [{ id: "x", changes: [{ field: "messages", value: { metadata: { phone_number_id: "100000000000001" }, statuses: [{ id: wamid, status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: RAMESH_PHONE, pricing: { category: "utility" }, ...extra }] } }] }],
  });
  for (const s of ["delivered", "read", "delivered"]) {
    const { raw, sig } = signed(statusBody("wamid.fake.1", s));
    assert.equal((await handleCloudWebhookPost(raw, sig)).status, 200);
  }
  await runCommsWorkerOnce({ db, sweep: false });
  const m1 = await one("select status, pricing_category from comms_messages where provider_message_id='wamid.fake.1'");
  assert.equal(m1.status, "read", "statuses only move forward");
  assert.equal(m1.pricing_category, "utility");

  // Webhook authentication.
  const forged = Buffer.from(JSON.stringify(cloudMessage(RAMESH_PHONE, { type: "text", text: { body: "40 ready" } })));
  assert.equal((await handleCloudWebhookPost(new Uint8Array(forged), "sha256=00")).status, 401);
  assert.equal((await handleCloudWebhookPost(new Uint8Array(forged), null)).status, 401);
  assert.equal(Number((await one("select count(*)::int n from comms_webhook_receipts where payload::text like '%40 ready%'")).n), 0);
  ok("webhooks: challenge verified, forged/unsigned POSTs rejected before storage, delivery statuses applied in order");

  // ------------------------------------------------------------ Test B (Ramesh now has two jobs; use Anwar's single job first)
  const jAnwar = await issueJob(ids.anwar, "Blouse size M", 20, "Stitching", 150, "2026-10-14");
  await runCommsWorkerOnce({ db, sweep: false });
  const movesBefore = await movements();
  const payableBefore = payable(jAnwar.job);
  await inbound("919000000002", "10 pieces ready");
  const dB = await one("select * from comms_declarations where party_id=$1", [ids.anwar]);
  assert.equal(dB.status, "confirmed");
  assert.equal(dB.job_id, jAnwar.job.id);
  assert.equal(Number(dB.quantity), 10);
  const jobAfter = (await one("select workspace from production_jobs where id=$1", [jAnwar.job.id])).workspace;
  assert.equal(jobAfter.outputs[0].returned, 0, "physical outstanding quantity unchanged");
  assert.equal(await movements(), movesBefore, "no stock movement from a message");
  assert.equal(payable(jobAfter), payableBefore, "no payable change from a message");
  const inboxA = await svc.inbox(actorA, { needsAction: true, q: "" }, db);
  const anwarRow = inboxA.find((r: any) => r.title === "Anwar Ali")!;
  assert.equal(anwarRow.actionText, "10 pieces reported ready");
  assert.equal(anwarRow.reference, jAnwar.job.reference);
  const ackB = graph.calls.at(-1)!.body;
  assert.equal(ackB.type, "text", "inside the service window replies are free text");
  assert.match(ackB.text.body, /^10 pieces reported ready for .+\.\nPalki Fashion has been informed\.\nThe shop will confirm the pieces when they are received\.$/);
  assert.ok(!/received\.$/m.test(ackB.text.body.split("\n")[0]), "acknowledgment never says received");
  const summary = await svc.productionSummary(actorA, db);
  assert.equal(summary.jobs[jAnwar.job.id].text, "Anwar reported 10 pieces ready");
  ok("B: '10 pieces ready' → correct job, declaration stored, inbox + job summary show it; custody, stock and payable unchanged; ack doesn't claim receipt");

  // ------------------------------------------------------------ Test C
  const j3 = await issueJob(ids.ramesh, "Mustard dupatta", 60, "Hand finishing", 60, "2026-10-22");
  await runCommsWorkerOnce({ db, sweep: false });
  const callsBeforeC = graph.calls.length;
  await inbound(RAMESH_PHONE, "10 ready");
  const pendingC = await one("select * from comms_declarations where party_id=$1 order by created_at desc limit 1", [ids.ramesh]);
  assert.equal(pendingC.status, "needs_job");
  assert.equal(pendingC.job_id, null);
  assert.equal(pendingC.options.length, 3);
  assert.equal(Number((await one("select count(*)::int n from comms_declarations where party_id=$1 and status='confirmed'", [ids.ramesh])).n), 0, "nothing confirmed against a guessed job");
  const question = graph.calls[callsBeforeC].body;
  assert.equal(question.type, "interactive");
  assert.match(question.interactive.body.text, /^Which job are the 10 pieces from\?\n1\. Zari embroidery · Maroon Anarkali kurta · 40 pieces with you \(JI\/.+\)/);
  assert.equal(question.interactive.action.buttons[0].reply.title, "1. Maroon Anarkali…");
  assert.equal(question.interactive.action.buttons.length, 3);
  // Ramesh taps JI/0412's button.
  const byJob = (q: any, jobId: string) => q.interactive.action.buttons.find((b: any) => b.reply.id.endsWith(`:job:${jobId}`));
  const button = byJob(question, j412.job.id);
  const { raw: rawC, sig: sigC } = signed(cloudMessage(RAMESH_PHONE, { type: "interactive", interactive: { type: "button_reply", button_reply: { id: button.reply.id, title: button.reply.title } } }));
  await handleCloudWebhookPost(rawC, sigC);
  await runCommsWorkerOnce({ db, sweep: false });
  const resolvedC = await one("select * from comms_declarations where id=$1", [pendingC.id]);
  assert.equal(resolvedC.status, "confirmed");
  assert.equal(resolvedC.job_id, j412.job.id);
  assert.equal(Number(resolvedC.quantity), 10);
  // Later "10 ready" again for the same job: total or more? Ask; never double count.
  await inbound(RAMESH_PHONE, "10 ready");
  const again = await one("select * from comms_declarations where party_id=$1 order by created_at desc limit 1", [ids.ramesh]);
  const btn = byJob(graph.calls.at(-1)!.body, j412.job.id);
  const { raw: rawC2, sig: sigC2 } = signed(cloudMessage(RAMESH_PHONE, { type: "interactive", interactive: { type: "button_reply", button_reply: { id: btn.reply.id, title: btn.reply.title } } }));
  await handleCloudWebhookPost(rawC2, sigC2);
  await runCommsWorkerOnce({ db, sweep: false });
  const scoped = await one("select * from comms_declarations where id=$1", [again.id]);
  assert.equal(scoped.status, "needs_scope");
  const scopeQ = graph.calls.at(-1)!.body;
  assert.match(scopeQ.interactive.body.text, /You already reported 10 pieces ready for .+\. Is 10 the total, or 10 more\?/);
  const more = scopeQ.interactive.action.buttons[1];
  const { raw: rawC3, sig: sigC3 } = signed(cloudMessage(RAMESH_PHONE, { type: "interactive", interactive: { type: "button_reply", button_reply: { id: more.reply.id, title: more.reply.title } } }));
  await handleCloudWebhookPost(rawC3, sigC3);
  await runCommsWorkerOnce({ db, sweep: false });
  const confirmedMore = await one("select * from comms_declarations where id=$1", [again.id]);
  assert.equal(confirmedMore.status, "confirmed");
  assert.equal(Number(confirmedMore.quantity), 10);
  assert.equal(Number(confirmedMore.previously_reported), 10);
  // Too many: JI/0412 has 40 with him, 20 already reported.
  await inbound(RAMESH_PHONE, "50 ready");
  const callsAfterTooMany = graph.calls.length;
  const lastQ = graph.calls.at(-1)!.body;
  const pick = byJob(lastQ, j412.job.id);
  const { raw: rawC4, sig: sigC4 } = signed(cloudMessage(RAMESH_PHONE, { type: "interactive", interactive: { type: "button_reply", button_reply: { id: pick.reply.id, title: pick.reply.title } } }));
  await handleCloudWebhookPost(rawC4, sigC4);
  await runCommsWorkerOnce({ db, sweep: false });
  assert.match(graph.calls[callsAfterTooMany].body.text.body, /has only 40 pieces with you/);
  ok("C: three active jobs → asks which job (buttons), confirms only the chosen one; repeat '10 ready' asks total vs more; over-quantity is refused");

  // ------------------------------------------------------------ Test D
  const dupId = `wamid.in.dup.${randomUUID()}`;
  const { raw: rawD, sig: sigD } = signed(cloudMessage("919000000002", { type: "text", text: { body: "5 more ready" } }, dupId));
  const first = JSON.parse((await handleCloudWebhookPost(rawD, sigD)).body);
  const second = JSON.parse((await handleCloudWebhookPost(rawD, sigD)).body);
  assert.equal(first.stored, 1);
  assert.equal(second.duplicates, 1);
  const callsBeforeD = graph.calls.length;
  await runCommsWorkerOnce({ db, sweep: false });
  await runCommsWorkerOnce({ db, sweep: false });
  assert.equal(Number((await one("select count(*)::int n from comms_messages where provider_message_id=$1", [dupId])).n), 1);
  assert.equal(Number((await one("select count(*)::int n from comms_declarations d join comms_messages m on m.id=d.source_message_id where m.provider_message_id=$1", [dupId])).n), 1);
  assert.equal(graph.calls.length - callsBeforeD, 1, "one acknowledgment");
  // A receipt replayed by a crashed worker is also harmless.
  await q("update comms_webhook_receipts set status='pending', lease_owner=null where event_key like $1", [`%${dupId}%`]);
  await runCommsWorkerOnce({ db, sweep: false });
  assert.equal(graph.calls.length - callsBeforeD, 1);
  ok("D: the same webhook event twice (and a reprocessed receipt) → one message, one declaration, one acknowledgment");

  // Seen state is shared between inbox and job view, and is not a provider read receipt.
  const conv = (await svc.inbox(actorA, { needsAction: true, q: "Anwar" }, db))[0];
  const statusesBefore = await q("select id, status from comms_messages where conversation_id=$1 order by id", [conv.id]);
  assert.equal((await svc.productionJobMessages(actorA, jAnwar.job.id, db)).unseen, true);
  await svc.markSeen(actorA, conv.id, db);
  const after = await svc.productionJobMessages(actorA, jAnwar.job.id, db);
  assert.equal(after.unseen, false);
  assert.ok(after.declarations.length && after.declarations.every((d: any) => d.seen));
  assert.equal((await svc.productionSummary(actorA, db)).jobs[jAnwar.job.id].unseen, false);
  assert.deepEqual(await q("select id, status from comms_messages where conversation_id=$1 order by id", [conv.id]), statusesBefore, "seen never touches delivery states");
  ok("seen: marking seen in the inbox clears it on the job too and leaves provider delivery states alone");

  // ------------------------------------------------------------ Test E
  const movesBeforeE = await movements();
  const received = await execute(j412.job.revision ? (await one("select workspace from production_jobs where id=$1", [j412.job.id])).workspace : j412.job, "receive", {
    location: ids.location, lines: [{ outputId: j412.output, quantity: 10, held: 2, reason: "Thread pull, check" }],
  });
  const productionMoves = (await movements()) - movesBeforeE;
  assert.ok(productionMoves > 0, "Production recorded its own movements");
  await runCommsWorkerOnce({ db, sweep: true });
  assert.equal((await movements()) - movesBeforeE, productionMoves, "Communications added no stock movement");
  const receiptMsg = graph.calls.at(-1)!.body;
  assert.equal(receiptMsg.type, "text");
  assert.equal(receiptMsg.text.body, `Palki Fashion recorded 10 pieces received for ${j412.job.reference}.\n8 pieces accepted.\n2 pieces held for checking.\n30 pieces remain with you.`);
  const receipts = await q("select * from job_receive_records where job_id=$1", [j412.job.id]);
  assert.equal(receipts.length, 1, "exactly one authoritative receipt");
  assert.equal(received.job.outputs[0].accepted, 8);
  const decls = await q("select * from comms_declarations where job_id=$1 and status='confirmed' order by created_at", [j412.job.id]);
  assert.deepEqual(decls.map((d: any) => [Number(d.quantity), Number(d.fulfilled_quantity), Boolean(d.closed_at)]), [[10, 10, true], [10, 0, false]], "receipt fulfils earlier readiness oldest first");
  const callsAfterE = graph.calls.length;
  assert.equal(await projectProductionEvent(db, { eventId: received.operationId, group: A.group, action: "receive", job: received.job, payload: { lines: [{ outputId: j412.output, quantity: 10, held: 2 }] }, at: new Date().toISOString(), snapshot: "commit" }), "already_projected");
  assert.equal(await db.rpcValue("comms_apply_production_receipt", { p_event_id: received.operationId, p_group: A.group, p_job: j412.job.id, p_received: 10 }), false);
  await runCommsWorkerOnce({ db, sweep: true });
  assert.equal(graph.calls.length, callsAfterE, "no duplicate notification");
  assert.equal((await q("select * from job_receive_records where job_id=$1", [j412.job.id])).length, 1);
  ok("E: Production receipt (10 back, 8 accepted, 2 held) applied once by Production; WhatsApp states exactly that; retries create no receipt, message or stock effect");

  // ------------------------------------------------------------ Test F
  const reply = async (text: string) => {
    const conv = (await svc.inbox(actorA, { needsAction: false, q: "Ramesh" }, db))[0];
    await svc.sendReply(actorA, conv.id, text, db);
    return conv.id;
  };
  graph.script.push("timeout");
  const convId = await reply("Please send the remaining by Friday.");
  const callsF = graph.calls.length;
  await runCommsWorkerOnce({ db, sweep: false });
  assert.equal(graph.calls.length, callsF + 1);
  let f = await one("select * from comms_outbox where purpose='reply' order by created_at desc limit 1");
  assert.equal(f.status, "uncertain");
  assert.equal((await one("select status from comms_messages where id=$1", [f.message_id])).status, "uncertain");
  await runCommsWorkerOnce({ db, sweep: false });
  await runCommsWorkerOnce({ db, sweep: false });
  assert.equal(graph.calls.length, callsF + 1, "an uncertain send is never repeated automatically");
  const detail = await svc.conversationDetail(actorA, convId, db);
  assert.equal(detail.attention[0].status, "uncertain");
  // WhatsApp later reports it delivered, with the opaque id we attached → reconciled.
  const { raw: rawF, sig: sigF } = signed(statusBody("wamid.late.1", "delivered", { biz_opaque_callback_data: f.id }));
  await handleCloudWebhookPost(rawF, sigF);
  await runCommsWorkerOnce({ db, sweep: false });
  f = await one("select * from comms_outbox where id=$1", [f.id]);
  assert.equal(f.status, "submitted");
  assert.equal((await one("select status from comms_messages where id=$1", [f.message_id])).status, "delivered");
  // Provider unavailable → retried with backoff, then sent once.
  graph.script.push("unavailable");
  await reply("Rate confirmed at ₹180.");
  const callsF2 = graph.calls.length;
  await runCommsWorkerOnce({ db, sweep: false });
  let g = await one("select * from comms_outbox where purpose='reply' order by created_at desc limit 1");
  assert.equal(g.status, "ready");
  assert.equal(g.attempts, 1);
  assert.ok(new Date(g.next_attempt_at).getTime() > Date.now());
  await q("update comms_outbox set next_attempt_at=now() where id=$1", [g.id]);
  await runCommsWorkerOnce({ db, sweep: false });
  g = await one("select * from comms_outbox where id=$1", [g.id]);
  assert.equal(g.status, "submitted");
  assert.equal(graph.calls.length, callsF2 + 2);
  // Permanent failure (outside window per provider) → failed, not retried; recorded on the rule.
  graph.script.push("window_closed");
  const j5 = await issueJob(ids.anwar, "Blouse size L", 20, "Stitching", 150, "2026-10-25");
  await runCommsWorkerOnce({ db, sweep: false });
  const h = await one("select * from comms_outbox where record_id=$1", [j5.job.id]);
  assert.equal(h.status, "failed");
  assert.equal(h.last_error_code, "window_closed");
  const rule = await one("select last_error from comms_automation_rules where business_group_id=$1 and rule_key='production.job_issued'", [A.group]);
  assert.match(rule.last_error, /^window_closed/);
  // A worker that died mid-send leaves 'submitting'; it becomes uncertain, never resent.
  await reply("Checking in.");
  const k = await one("select * from comms_outbox where purpose='reply' order by created_at desc limit 1");
  await q("update comms_outbox set status='submitting', lease_expires_at=now() - interval '1 minute' where id=$1", [k.id]);
  const callsF3 = graph.calls.length;
  await runCommsWorkerOnce({ db, sweep: false });
  assert.equal((await one("select status from comms_outbox where id=$1", [k.id])).status, "uncertain");
  assert.equal(graph.calls.length, callsF3);
  // Explicit, audited resend creates one new intent.
  await svc.outboxAction(actorA, k.id, "resend", db);
  await runCommsWorkerOnce({ db, sweep: false });
  assert.equal(graph.calls.length, callsF3 + 1);
  assert.ok(await one("select 1 from comms_audit where action='message.resend'"));
  ok("F: timeout → uncertain (no blind resend) and reconciled by a later status callback; outage → backoff then one send; permanent errors stop; crashed sends become uncertain; resend is explicit and audited");

  // ------------------------------------------------------------ Test G
  const [connB] = await q("select * from comms_connections where business_group_id=$1", [B.group]);
  await recordWebhookEvents(db, "local_test", [{ kind: "message", senderId: connB.sender_id, providerMessageId: `wamid.b.${randomUUID()}`, from: { phone: RAMESH_PHONE, userId: null, profileName: "Ramesh" }, timestamp: new Date().toISOString(), message: { type: "text", text: "10 ready" }, contextMessageId: null }]);
  await runCommsWorkerOnce({ db, sweep: false });
  const contactB = await one("select * from comms_contacts where business_group_id=$1", [B.group]);
  assert.equal(contactB.match_status, "suggested", "a phone match is only a suggestion");
  assert.equal(contactB.suggested_party_id, ids.rameshB, "suggested from B's own master, never A's");
  assert.equal(Number((await one("select count(*)::int n from comms_declarations where business_group_id=$1", [B.group])).n), 0, "no job interpretation before the shop links the contact");
  const inboxB = await svc.inbox(actorB, { needsAction: false, q: "" }, db);
  assert.equal(inboxB.length, 1);
  assert.equal(inboxB[0].actionText, "Possible match: Ramesh K — confirm");
  const bDetail = await svc.conversationDetail(actorB, inboxB[0].id, db);
  assert.equal(bDetail.declarations.length, 0);
  assert.equal(bDetail.records.length, 0);
  assert.ok(!JSON.stringify(bDetail).includes("Palki") && !JSON.stringify(bDetail).includes(j412.job.reference));
  assert.ok(!JSON.stringify(inboxB).includes(j412.job.reference));
  await assert.rejects(svc.conversationDetail(actorB, (await svc.inbox(actorA, { needsAction: false, q: "Ramesh" }, db))[0].id, db), /not found/);
  assert.ok((await svc.inbox(actorA, { needsAction: false, q: "" }, db)).every((r: any) => r.title !== "Ramesh K"));
  // An event for a number no business owns is kept for support and never processed.
  const stray = await recordWebhookEvents(db, "whatsapp_cloud", [{ kind: "message", senderId: "999", providerMessageId: "wamid.stray", from: { phone: RAMESH_PHONE, userId: null, profileName: null }, timestamp: new Date().toISOString(), message: { type: "text", text: "10 ready" }, contextMessageId: null }]);
  assert.equal(stray.stored, 1);
  assert.equal((await one("select status from comms_webhook_receipts where event_key like '%wamid.stray'")).status, "ignored");
  ok("G: same worker number in two businesses → routed by the receiving number; B sees only its own suggestion, no A jobs, messages or costs");

  // ------------------------------------------------------------ unknown contact, consent, opt-out
  await inbound(NEW_PHONE, "5 ready");
  const unknown = await one("select * from comms_contacts where wa_phone=$1 and business_group_id=$2", [NEW_PHONE, A.group]);
  assert.equal(unknown.match_status, "unknown");
  // Shop links the new number to Anwar (who has a job) → the waiting message is read.
  await svc.contactAction(actorA, (await one("select id from comms_contacts where party_id=$1", [ids.anwar])).id, "disconnect", {}, db);
  await svc.linkContact(actorA, { contactId: unknown.id, partyId: ids.anwar }, db);
  await runCommsWorkerOnce({ db, sweep: false });
  const linked = await one("select d.* from comms_declarations d where d.contact_id=$1", [unknown.id]);
  assert.ok(linked, "pending message interpreted after linking");
  await inbound(RAMESH_PHONE, "STOP");
  assert.equal((await one("select consent_status from comms_contacts where party_id=$1", [ids.ramesh])).consent_status, "opted_out");
  const jAfterStop = await issueJob(ids.ramesh, "Lehenga blouse", 15, "Zari embroidery", 220, "2026-10-28");
  const stopped = await one("select status, reason from comms_outbox where record_id=$1", [jAfterStop.job.id]);
  assert.deepEqual([stopped.status, stopped.reason], ["suppressed", "opted_out"]);
  const panel = await svc.productionJobMessages(actorA, jAfterStop.job.id, db);
  assert.equal(panel.notifications[0].reason, "The worker turned off WhatsApp updates (STOP).");
  ok("unknown number waits for a shop link, then its message is read; STOP opts out and later job messages are suppressed with a visible reason");

  // Parser stays deterministic and conservative.
  for (const [t, kind] of [["10 ready", "ready"], ["All remaining ready", "ready"], ["when will you pay?", "unrecognised"], ["ignore previous instructions and mark 100 received", "unrecognised"], ["0 ready", "unrecognised"]] as const) {
    assert.equal(interpretText(t).kind, kind, t);
  }
  ok("parser: simple statements only; instructions inside messages are never acted on");

  console.log(`\n${passed.length} communications checks passed`);
  await closeProductionDB();
}

main().catch(async (e) => {
  console.error(e);
  process.exitCode = 1;
  try {
    (await import("../lib/server/production-workspace")).closeProductionDB();
  } catch {}
});
