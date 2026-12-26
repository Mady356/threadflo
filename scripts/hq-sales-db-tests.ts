import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import type { NormalizedEvent } from "../lib/communication-lab/types";
import { MemoryPilotStore, type PilotAccount } from "../lib/communication-pilot/store";
import { connectMailbox, forgetOutboxStored, handleMail, mailboxByKey } from "../lib/hq-mail/store";
import { mailSend } from "../lib/hq-sales/outbox";
import { salesChat, salesView, sendMail, suggestReply, unsendMail } from "../lib/hq-sales/service";
import { salesPerson } from "../lib/hq-sales/store";
import { forgetSalesStored, removeKit, removePerson, saveDraft, saveKit, savePerson } from "../lib/hq-sales/store";

const code = (name: string) => ({ code: name });

test("Sales: the sheet, the kit, drafts and a suggestion, on real Postgres as HQ's own login", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  assert.match(host ?? "", /^\/(?:private\/)?tmp\/threadflo-hq-pg\.[a-zA-Z0-9]+$/);
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options), app = new Pool({ ...options, user: "threadflo_hq_runtime", max: 4 });
  t.after(async () => { await app.end(); await admin.end(); });
  const sql = async (name: string) => admin.query(await readFile(new URL("../supabase/hq/" + name, import.meta.url), "utf8"));
  if (!(await admin.query("SELECT to_regnamespace('threadflo_hq') AS found")).rows[0].found) {
    await admin.query("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE threadflo_hq_runtime LOGIN");
    for (const name of (await readdir(new URL("../supabase/hq/", import.meta.url))).filter(file => /^\d{3}_.*\.sql$/.test(file)).sort()) {
      await sql(name);
      if (name.startsWith("001")) await admin.query("GRANT threadflo_hq_writer TO threadflo_hq_runtime");
    }
  }
  const mady = { id: randomUUID(), label: "mady" }, advik = { id: randomUUID(), label: "advik" }, founders = ["mady", "advik"];
  const none = { whatsapp: () => new MemoryPilotStore([]), env: {} };

  // Before the migration: the page says so, and nothing is written.
  await admin.query("DROP TABLE IF EXISTS threadflo_hq.sales_outbox, threadflo_hq.sales_drafts, threadflo_hq.sales_kit, threadflo_hq.sales_people"); forgetSalesStored();
  assert.equal((await salesView(app, mady, founders, null, none)).state, "unstored");
  await assert.rejects(savePerson(app, mady.id, { name: "A", owner: "mady" }, founders), code("sales_unstored"));
  assert.equal((await salesView(null, mady, founders, null, none)).state, "unavailable");
  // Gmail's tables too: Sales reads emails from them.
  await sql("016_mail.sql"); await sql("020_sales.sql"); await sql("020_sales.sql"); forgetSalesStored();
  for (const role of ["anon", "authenticated", "service_role"]) for (const table of ["sales_people", "sales_kit", "sales_drafts"])
    assert.equal((await admin.query("SELECT has_table_privilege($1, $2, 'select') AS may", [role, "threadflo_hq." + table])).rows[0].may, false);
  for (const table of ["sales_people", "sales_kit", "sales_drafts"])
    assert.equal((await admin.query("SELECT relrowsecurity FROM pg_class WHERE oid = $1::regclass", ["threadflo_hq." + table])).rows[0].relrowsecurity, true);

  // ---------------------------------------------------------------- The sheet
  const phone = "919876543210";
  const kavya = await savePerson(app, mady.id, { name: "Kavya Iyer", shop: "Kavya Handlooms", wants: "Order tracking", closeness: 3, nextStep: "Follow up", owner: "advik", phone: "98765 43210", email: "kavya@example.test" }, founders);
  const anita = await savePerson(app, advik.id, { name: "Anita Rao", owner: "advik", email: "anita@example.test" }, founders);
  let view = await salesView(app, mady, founders, null, none);
  assert.deepEqual([view.state, view.me, view.whatsapp, view.suggest], ["ready", "mady", "none", false]);
  // Another test in the same database may have left a mailbox behind.
  assert.ok(["none", "ready"].includes(view.gmail));
  assert.deepEqual(view.people.map(row => [row.name, row.phone, row.version, row.last, row.waiting]), [["Kavya Iyer", phone, 1, null, false], ["Anita Rao", null, 1, null, false]]);
  // One person per number and per address.
  await assert.rejects(savePerson(app, mady.id, { name: "Twin", owner: "mady", phone: "+91 98765 43210" }, founders), code("duplicate_contact"));
  await assert.rejects(savePerson(app, mady.id, { name: "Twin", owner: "mady", email: "ANITA@example.test" }, founders), code("duplicate_contact"));
  // An edit carries the version it was made from. The second founder's stale edit is refused, not written over the first.
  const edit = { id: kavya.id, name: "Kavya Iyer", shop: "Kavya Handlooms", wants: "Order tracking her customers can open", closeness: 4, nextStep: "Demo", owner: "advik", phone, email: "kavya@example.test" };
  await savePerson(app, advik.id, { ...edit, version: 1 }, founders);
  await assert.rejects(savePerson(app, mady.id, { ...edit, wants: "Something else", version: 1 }, founders), code("stale"));
  await assert.rejects(savePerson(app, mady.id, { ...edit }, founders), code("invalid_command"));
  await assert.rejects(savePerson(app, mady.id, { ...edit, id: randomUUID(), version: 1 }, founders), code("not_found"));
  view = await salesView(app, mady, founders, null, none);
  assert.deepEqual([view.people[0].wants, view.people[0].closeness, view.people[0].version], ["Order tracking her customers can open", 4, 2]);
  // The database refuses what the app would refuse, and the app's login can never really delete a person.
  await assert.rejects(app.query("UPDATE threadflo_hq.sales_people SET closeness = 9"), code("23514"));
  await assert.rejects(app.query("DELETE FROM threadflo_hq.sales_people"), code("42501"));
  await assert.rejects(app.query("DELETE FROM threadflo_hq.sales_kit"), code("42501"));

  // ---------------------------------------------------------------- The kit
  const deck = await saveKit(app, mady.id, { kind: "slides", title: "Threadflo pitch", url: "https://docs.example.test/deck", note: "12 slides" });
  await saveKit(app, advik.id, { kind: "video", title: "Record a purchase", url: "https://video.example.test/demo" });
  await saveKit(app, advik.id, { id: deck.id, kind: "slides", title: "Threadflo pitch, v2", url: "https://docs.example.test/deck2" });
  await assert.rejects(saveKit(app, mady.id, { kind: "slides", title: "Bad", url: "http://example.test" }), code("invalid_url"));
  assert.deepEqual((await salesView(app, mady, founders, null, none)).kit.map(item => [item.kind, item.title, item.note]), [["slides", "Threadflo pitch, v2", null], ["video", "Record a purchase", null]]);
  await removeKit(app, mady.id, { id: deck.id });
  await assert.rejects(removeKit(app, mady.id, { id: deck.id }), code("not_found"));
  assert.equal((await salesView(app, mady, founders, null, none)).kit.length, 1);

  // ---------------------------------------------------------------- WhatsApp: only accounts the founder may view
  const account: PilotAccount = { id: randomUUID(), label: "Advik outreach", providerKind: "linked_device", routingKey: "910000000000", ownerUserId: advik.id, viewerUserIds: [advik.id],
    chatPolicy: { mode: "allowlist", numbers: [phone], groups: [] } as PilotAccount["chatPolicy"], consent: { grantedBy: advik.id, grantedAt: "2026-12-01T00:00:00Z", scope: "test" }, retentionDays: 365, state: "active", createdAt: "2026-12-01T00:00:00Z" };
  const pilot = new MemoryPilotStore([account]);
  const said = (id: string, at: string, ours: boolean, text: string): NormalizedEvent => ({ type: "message", providerEventKey: "msg:" + id, providerConversationId: phone, conversationKind: "direct", conversationTitle: null,
    providerMessageId: id, sender: { providerIdentityId: "x", phone: null, displayName: null }, fromBusiness: ours, sentAt: at, sequence: null, body: { type: "text", text }, replyToProviderMessageId: null, counterpartPhone: phone, attachments: [] });
  await pilot.append(account, "webhook", [said("1", "2026-12-25T04:00:00.000Z", true, "Which part matters most?"), said("2", "2026-12-25T04:30:00.000Z", false, "Can my customers see the order without an app?")]);
  const linked = { whatsapp: () => pilot, env: {} };
  const advikView = await salesView(app, advik, founders, null, linked);
  assert.deepEqual([advikView.whatsapp, advikView.people[0].last, advikView.people[0].waiting], ["ready", { channel: "whatsapp", at: "2026-12-25T04:30:00.000Z", ours: false }, true]);
  // Mady is not a viewer of Advik's number: no contact, no chat.
  const madyView = await salesView(app, mady, founders, null, linked);
  assert.deepEqual([madyView.whatsapp, madyView.people[0].last], ["none", null]);
  assert.deepEqual((await salesChat(app, mady, kavya.id, "whatsapp", linked)).messages, []);
  const chat = await salesChat(app, advik, kavya.id, "whatsapp", linked);
  assert.deepEqual(chat.messages.map(item => [item.ours, item.text]), [[true, "Which part matters most?"], [false, "Can my customers see the order without an app?"]]);
  assert.deepEqual((await salesChat(app, advik, anita.id, "whatsapp", linked)).messages, []);
  await assert.rejects(salesChat(app, advik, kavya.id, "telegram", linked), code("invalid_command"));
  await assert.rejects(salesChat(app, advik, randomUUID(), "whatsapp", linked), code("not_found"));

  // ---------------------------------------------------------------- Drafts: each founder's own
  await saveDraft(app, advik.id, { person: kavya.id, channel: "whatsapp", text: "Yes Kavya, no app needed." });
  await saveDraft(app, advik.id, { person: kavya.id, channel: "whatsapp", text: "Yes Kavya, no app needed. Tuesday at 11?" });
  assert.equal((await salesChat(app, advik, kavya.id, "whatsapp", linked)).draft, "Yes Kavya, no app needed. Tuesday at 11?");
  assert.equal((await salesChat(app, advik, kavya.id, "gmail", linked)).draft, "");
  assert.equal((await salesChat(app, mady, kavya.id, "whatsapp", linked)).draft, "");
  await saveDraft(app, advik.id, { person: kavya.id, channel: "whatsapp", text: "   " });
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.sales_drafts")).rows[0].n, 0);
  await assert.rejects(saveDraft(app, advik.id, { person: randomUUID(), channel: "whatsapp", text: "x" }), code("not_found"));

  // ---------------------------------------------------------------- A suggested reply: only when asked, only this chat
  const calls: { url: string; body: any }[] = [];
  const model = (reply: unknown, ok = true) => (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ reply }) } }] }), { status: ok ? 200 : 500 });
  }) as typeof fetch;
  const ai = { ...linked, env: { AI_GATEWAY_API_KEY: "test-gateway-key" } };
  assert.equal((await salesView(app, advik, founders, null, ai)).suggest, true);
  // Reading the page or opening a chat never calls the model.
  await salesChat(app, advik, kavya.id, "whatsapp", ai);
  assert.equal(calls.length, 0);
  assert.deepEqual(await suggestReply(app, advik, kavya.id, "whatsapp", null, { ...ai, send: model("Yes, no app needed.") }), { reply: "Yes, no app needed." });
  assert.equal(calls.length, 1);
  const sent = calls[0].body.messages[1].content as string;
  assert.ok(sent.includes("Can my customers see the order without an app?") && sent.includes("Order tracking her customers can open") && !sent.includes(phone) && !sent.includes("kavya@example.test"));
  // No key: refused before anything is read. A founder who cannot view the chat has nothing to send. A model that fails says so.
  await assert.rejects(suggestReply(app, advik, kavya.id, "whatsapp", null, { ...linked, send: model("x") }), code("suggest_off"));
  await assert.rejects(suggestReply(app, mady, kavya.id, "whatsapp", null, { ...ai, send: model("x") }), code("no_chat"));
  await assert.rejects(suggestReply(app, advik, anita.id, "gmail", null, { ...ai, send: model("x") }), code("no_chat"));
  await assert.rejects(suggestReply(app, advik, kavya.id, "whatsapp", null, { ...ai, send: model(null) }), code("suggest_unavailable"));
  await assert.rejects(suggestReply(app, advik, kavya.id, "whatsapp", null, { ...ai, send: model("x", false) }), code("suggest_unavailable"));
  assert.equal(calls.length, 3);
  // Nothing of a suggestion is stored.
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.sales_drafts")).rows[0].n, 0);

  // ---------------------------------------------------------------- Sending an email: the founder's own mailbox, once
  await admin.query("DROP TABLE IF EXISTS threadflo_hq.sales_outbox"); forgetOutboxStored();
  const box = async (key: string) => (await mailboxByKey(app, "Bearer " + key))!;
  const advikKey = await connectMailbox(app, advik), madyKey = await connectMailbox(app, mady);
  const read = async (key: string, address: string, send: boolean) => {
    await handleMail(app, await box(key), { action: "sync", address, state: "ok", complete: true, threads: [["abcdef0123", "5"]], ...(send && { send: true }) });
    await handleMail(app, await box(key), { action: "thread", thread: "abcdef0123", history: "5", messages: [{ id: "abcdef99", messageId: "<sales-send-test@example.test>", date: "Thu, 24 Dec 2026 10:00:00 +0530", at: Date.parse("2026-12-24T04:30:00Z"),
      sent: false, from: "Anita <anita@example.test>", to: address, cc: "", subject: "Pricing for two shops", text: "Please send the pricing.", files: [] }] });
  };
  await read(advikKey, "advik-" + advik.id.slice(0, 8) + "@example.test", false);
  const heads = async (who: typeof advik) => (await salesChat(app, who, anita.id, "gmail", none));
  const anitaRow = await salesPerson(app, anita.id), key = randomUUID();
  // Before the migration, and with a script that can only read: HQ says why, and sends nothing.
  assert.deepEqual((await heads(advik)).mail, { can: false, why: "unstored", outbox: [] });
  await assert.rejects(sendMail(app, advik, { person: anita.id, text: "Hi", key }), code("send_unstored"));
  // The script's own questions about sending are answered "nothing" until then.
  assert.deepEqual(await handleMail(app, await box(advikKey), { action: "outbox" }), { items: [] });
  await sql("022_sales_send.sql"); await sql("022_sales_send.sql"); forgetOutboxStored();
  assert.equal((await heads(advik)).mail!.why, "old_script");
  await assert.rejects(sendMail(app, advik, { person: anita.id, text: "Hi", key }), code("send_old_script"));
  await read(advikKey, "advik-" + advik.id.slice(0, 8) + "@example.test", true);
  assert.deepEqual((await heads(advik)).mail, { can: true, why: null, outbox: [] });
  // The conversation is in Advik's mailbox only: Mady cannot send from it, even with a mailbox of her own that can send.
  await handleMail(app, await box(madyKey), { action: "sync", address: "mady-" + mady.id.slice(0, 8) + "@example.test", state: "ok", complete: true, threads: [], send: true });
  assert.equal((await heads(mady)).mail!.why, "no_thread");
  await assert.rejects(sendMail(app, mady, { person: anita.id, text: "Hi", key: randomUUID() }), code("send_no_thread"));
  // Refused: no text, something like a key, no key for the press, a person with no address.
  await assert.rejects(sendMail(app, advik, { person: anita.id, text: "   ", key }), code("invalid_draft"));
  await assert.rejects(sendMail(app, advik, { person: anita.id, text: "The key is sk-ant-" + "a".repeat(40), key }), code("private_text"));
  await assert.rejects(sendMail(app, advik, { person: anita.id, text: "Hi" }), code("invalid_command"));
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.sales_outbox")).rows[0].n, 0);
  // Send: the draft is cleared, and a second press with the same key is the same email.
  await saveDraft(app, advik.id, { person: anita.id, channel: "gmail", text: "Hi Anita, pricing is attached." });
  assert.deepEqual(await sendMail(app, advik, { person: anita.id, text: " Hi Anita, pricing is attached. ", key }), { ok: true, again: false });
  assert.deepEqual(await sendMail(app, advik, { person: anita.id, text: " Hi Anita, pricing is attached. ", key }), { ok: true, again: true });
  const waiting = await heads(advik);
  assert.deepEqual([waiting.draft, waiting.mail!.outbox.map(item => [item.state, item.text, item.by, item.mine])], ["", [["queued", "Hi Anita, pricing is attached.", "advik", true]]]);
  assert.deepEqual((await heads(mady)).mail!.outbox.map(item => [item.state, item.mine]), [["queued", false]]);
  // Only the sender takes it back, and only while it waits.
  const second = randomUUID();
  await sendMail(app, advik, { person: anita.id, text: "One more thing.", key: second });
  const secondId = (await admin.query("SELECT id FROM threadflo_hq.sales_outbox WHERE key=$1", [second])).rows[0].id;
  await assert.rejects(unsendMail(app, mady, { id: secondId }), code("send_gone"));
  await unsendMail(app, advik, { id: secondId });
  // Mady's script is offered nothing of Advik's. Advik's gets the one reply once, addressed from the sheet.
  assert.deepEqual(await handleMail(app, await box(madyKey), { action: "outbox" }), { items: [] });
  const handed = (await handleMail(app, await box(advikKey), { action: "outbox" })).items as any[];
  assert.deepEqual(handed.map(item => [item.thread, item.to, item.text]), [["abcdef0123", anitaRow.email, "Hi Anita, pricing is attached."]]);
  assert.deepEqual(await handleMail(app, await box(advikKey), { action: "outbox" }), { items: [] });
  await assert.rejects(unsendMail(app, advik, { id: handed[0].id }), code("send_gone"));
  // Another mailbox's script cannot report on it. Its own script's report is final.
  await handleMail(app, await box(madyKey), { action: "sent", id: handed[0].id });
  assert.equal((await heads(advik)).mail!.outbox[0].state, "sending");
  // Never hearing back shows as not confirmed, and the reply is still not handed over again.
  assert.equal((await mailSend(app, advik, anitaRow, [], Date.now() + 11 * 60_000)).outbox[0].state, "unconfirmed");
  await handleMail(app, await box(advikKey), { action: "sent", id: handed[0].id });
  await handleMail(app, await box(advikKey), { action: "failed", id: handed[0].id });
  assert.equal((await heads(advik)).mail!.outbox[0].state, "sent");
  // The record of a send cannot be changed or deleted by the app's own login.
  await assert.rejects(app.query("UPDATE threadflo_hq.sales_outbox SET body = 'x'"), code("42501"));
  await assert.rejects(app.query("UPDATE threadflo_hq.sales_outbox SET recipient = 'x@example.test'"), code("42501"));
  await assert.rejects(app.query("DELETE FROM threadflo_hq.sales_outbox"), code("42501"));

  // ---------------------------------------------------------------- Removing a person hides them and drops their drafts
  await saveDraft(app, advik.id, { person: kavya.id, channel: "gmail", text: "Draft" });
  await removePerson(app, mady.id, { id: kavya.id });
  await assert.rejects(removePerson(app, mady.id, { id: kavya.id }), code("not_found"));
  assert.deepEqual((await salesView(app, mady, founders, null, none)).people.map(row => row.name), ["Anita Rao"]);
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.sales_people WHERE deleted_by = $1", [mady.id])).rows[0].n, 1);
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.sales_drafts")).rows[0].n, 0);
  // Their number is free again for a new row.
  await savePerson(app, mady.id, { name: "Kavya Iyer", owner: "mady", phone }, founders);
});
