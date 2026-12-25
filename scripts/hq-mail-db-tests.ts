import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { connectMailbox, disconnectMailbox, forgetMailStored, gmailConnection, handleMail, mailboxByKey, mailMessages, mailView } from "../lib/hq-mail/store";
import { connectionGuides } from "../lib/living-map/hq-connection-guides";

const code = (name: string) => ({ code: name });

test("Gmail in HQ: one key per mailbox, one row per email, and removing the label deletes", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  assert.match(host ?? "", /^\/(?:private\/)?tmp\/threadflo-hq-pg\.[a-zA-Z0-9]+$/);
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options), app = new Pool({ ...options, user: "threadflo_hq_runtime", max: 4 });
  t.after(async () => { await app.end(); await admin.end(); });
  const sql = async (name: string) => admin.query(await readFile(new URL("../supabase/hq/" + name, import.meta.url), "utf8"));
  if (!(await admin.query("SELECT to_regnamespace('threadflo_hq') AS found")).rows[0].found) {
    await admin.query("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE threadflo_hq_runtime LOGIN");
    await sql("001_private_ledger.sql"); await admin.query("GRANT threadflo_hq_writer TO threadflo_hq_runtime");
  }
  const mady = { id: randomUUID(), label: "mady" }, advik = { id: randomUUID(), label: "advik" };
  await admin.query("DROP TABLE IF EXISTS threadflo_hq.mail_copies, threadflo_hq.mail_messages, threadflo_hq.mail_threads, threadflo_hq.mail_mailboxes"); forgetMailStored();
  assert.deepEqual(await gmailConnection(app, mady.id), { state: "unstored", mailboxes: [] }); assert.equal((await mailView(app, mady.id)).state, "unstored");
  await assert.rejects(connectMailbox(app, mady), code("mail_unstored"));
  await sql("016_mail.sql"); await sql("016_mail.sql");
  for (const role of ["anon", "authenticated", "service_role"]) assert.equal((await admin.query("SELECT has_table_privilege($1, 'threadflo_hq.mail_messages', 'select') AS may", [role])).rows[0].may, false);
  await assert.rejects(app.query("UPDATE threadflo_hq.mail_messages SET body = 'x'"), code("42501"));

  const open = async (key: string) => (await mailboxByKey(app, "Bearer " + key))!;
  const a = await connectMailbox(app, mady), b = await connectMailbox(app, advik);
  assert.equal(await mailboxByKey(app, "Bearer tfgm_" + "x".repeat(43)), null); assert.equal(await mailboxByKey(app, null), null);
  assert.ok(!JSON.stringify((await admin.query("SELECT * FROM threadflo_hq.mail_mailboxes")).rows).includes(a));
  const sync = async (key: string, address: string, threads: [string, string][], over = {}) => (await handleMail(app, await open(key), { action: "sync", address, state: "ok", complete: true, threads, ...over })).wanted;
  const email = (id: string, over = {}) => ({ id, messageId: `<${id}@example.test>`, date: "Thu, 24 Dec 2026 10:00:00 +0530", at: Date.parse("2026-12-24T04:30:00Z"), sent: false, from: "Shop <shop@example.test>", to: "a@example.test, b@example.test", cc: "", subject: "Rates", text: "<b>500</b>\0", files: ["r.pdf"], ...over });
  const thread = async (key: string, id: string, history: string, messages: unknown[]) => handleMail(app, await open(key), { action: "thread", thread: id, history, messages });
  const stored = async () => (await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.mail_messages")).rows[0].n;
  const later = () => admin.query("UPDATE threadflo_hq.mail_threads SET missing_at = missing_at - interval '1 hour'");

  await assert.rejects(thread(a, "aaaaaaaa", "1", [email("cccccccc")]), code("sync_first"));
  assert.deepEqual(await sync(a, "A@Example.test", [["aaaaaaaa", "1"], ["aaaaaaab", "1"]]), ["aaaaaaaa", "aaaaaaab"]);
  await assert.rejects(sync(a, "other@example.test", []), code("other_mailbox")); await assert.rejects(sync(b, "a@example.test", []), code("already_connected"));
  // The same email in both mailboxes is stored once; the sender's copy marks it as ours. A malformed one is left out.
  assert.deepEqual(await thread(a, "aaaaaaaa", "1", [email("cccccccc"), email("cccccccd", { at: "x" }), { nope: 1 }]), { stored: 1, malformed: 2 });
  await thread(a, "aaaaaaaa", "1", [email("cccccccc")]); assert.equal(await stored(), 1);
  assert.deepEqual(await sync(a, "a@example.test", [["aaaaaaaa", "1"], ["aaaaaaab", "1"]]), ["aaaaaaab"]); assert.deepEqual(await sync(a, "a@example.test", [["aaaaaaaa", "2"]]), ["aaaaaaaa"]);
  await sync(b, "b@example.test", [["bbbbbbbb", "5"]]); await thread(b, "bbbbbbbb", "5", [email("dddddddd", { messageId: "<cccccccc@example.test>", sent: true }), email("dddddddf", { messageId: "<cccccccc@example.test>", from: "Fake <fake@example.test>", text: "copied id" })]);
  assert.equal(await stored(), 2);
  const view = await mailView(app, mady.id); assert.equal(view.conversations.length, 1); assert.deepEqual([view.conversations[0].threads.length, view.conversations[0].emails], [2, 2]);
  assert.deepEqual(view.mailboxes.map(box => [box.mine, box.label, box.address, box.conversations]), [[true, "mady", "a@example.test", 1], [false, "advik", "b@example.test", 1]]);
  const emails = await mailMessages(app, view.conversations[0].threads); assert.deepEqual(emails.map(item => [item.ours, item.from.address, item.text]).sort(), [[false, "fake@example.test", "copied id"], [true, "shop@example.test", "<b>500</b>"]]);
  await assert.rejects(mailMessages(app, ["x"]), code("invalid_command"));

  // Nothing is deleted by a partial list, a missing label, or one empty list. A second complete one deletes; the other copy stays.
  await sync(a, "a@example.test", [], { complete: false }); await sync(a, "a@example.test", [], { state: "no_label" }); await later();
  assert.equal((await gmailConnection(app, mady.id)).mailboxes[0].problem, "no_label"); assert.equal((await gmailConnection(app, mady.id)).mailboxes[0].conversations, 1);
  await sync(a, "a@example.test", []); await sync(a, "a@example.test", []); assert.equal((await gmailConnection(app, mady.id)).mailboxes[0].conversations, 1);
  await sync(a, "a@example.test", [["aaaaaaaa", "1"]]); await later(); await sync(a, "a@example.test", []); assert.equal((await gmailConnection(app, mady.id)).mailboxes[0].conversations, 1);
  await later(); await sync(a, "a@example.test", []); assert.equal((await gmailConnection(app, mady.id)).mailboxes[0].conversations, 0); assert.equal(await stored(), 2);

  // Only the owner replaces the script or disconnects. A new key ends the old one.
  const box = (await open(b)).id; await assert.rejects(connectMailbox(app, mady, box), code("unknown_mailbox")); await assert.rejects(disconnectMailbox(app, mady.id, box), code("unknown_mailbox"));
  const held = await open(b), fresh = await connectMailbox(app, advik, box); assert.equal(await mailboxByKey(app, "Bearer " + b), null); assert.equal((await open(fresh)).id, box);
  await disconnectMailbox(app, advik.id, box); assert.equal(await stored(), 0);
  await assert.rejects(handleMail(app, held, { action: "thread", thread: "bbbbbbbb", history: "5", messages: [] }), code("unauthorized"));
  for (const body of [null, {}, { action: "thread", thread: "../x", history: "1", messages: [] }, { action: "sync", address: "a@example.test", state: "ok", threads: [["zz", "1"]] }]) await assert.rejects(handleMail(app, await open(a), body), code("invalid_command"));
  await connectMailbox(app, mady); await connectMailbox(app, mady); await assert.rejects(connectMailbox(app, mady), code("too_many_mailboxes"));

  // Two mailboxes writing the same email at the same time.
  const c = await connectMailbox(app, advik); await sync(c, "c@example.test", []);
  await Promise.all(Array.from({ length: 6 }, (_, i) => thread(i % 2 ? a : c, "eeeeeeee", String(i), [email("ffffffff")]))); assert.equal(await stored(), 1);
});

test("the SQL in the WhatsApp guide adds an account HQ accepts", async t => {
  const admin = new Pool({ host: process.env.THREADFLO_HQ_TEST_SOCKET, database: "postgres", port: 56771 }); t.after(() => admin.end());
  for (const name of ["009_whatsapp.sql", "010_whatsapp_connector.sql", "015_whatsapp_groups.sql"]) await admin.query(await readFile(new URL("../supabase/hq/" + name, import.meta.url), "utf8"));
  const text = connectionGuides.whatsapp.parts.flatMap(part => part.steps).find(step => step.code?.startsWith("insert"))!.code!;
  const { rowCount } = await admin.query(text.replaceAll("<Name>", "Example").replaceAll("<number>", "910000000000").replaceAll("<user id>", randomUUID()));
  assert.equal(rowCount, 1); await admin.query("DELETE FROM threadflo_hq.whatsapp_accounts WHERE routing_key = '910000000000'");
});
