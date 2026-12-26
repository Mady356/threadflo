// Forwarded bills: made-up phones and files, the real SQL in an in-process Postgres, and a stand-in for Meta.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { billInboxOn, billSetup, drainBillInbox, idFor, newLinkCode, processBillItems, SAY, startLink, unlinkPhone, type BillDraft } from "../lib/communications/bill-inbox";
import { parseCloudWebhook } from "../lib/communications/providers/cloud";
import { isBillEvent, recordBillMessages } from "../lib/communications/bill-inbox";

const SHOP = "00000000-0000-4000-8000-000000000001", OTHER = "00000000-0000-4000-8000-000000000002", USER = "00000000-0000-4000-8000-000000000003", ENTITY = "00000000-0000-4000-8000-000000000004";
const PHONE = "919800000001", STRANGER = "919800000002", BILLS = "555000111", JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(50)]);
Object.assign(process.env, { WHATSAPP_CLOUD_ACCESS_TOKEN: "token", WHATSAPP_APP_SECRET: "secret", WHATSAPP_CLOUD_PHONE_NUMBER_ID: "111222333", WHATSAPP_BILLS_PHONE_NUMBER_ID: BILLS, WHATSAPP_BILLS_NUMBER: "+91 98000 00099" });

/** Just enough of the database client: the filters the module uses, over real SQL. */
function client(pg: PGlite): any {
  const query = (table: string) => {
    const where: string[] = [], args: unknown[] = []; let kind = "select", cols = "*", tail = "", values: any, options: any = {};
    const filter = (op: string) => (c: string, v: unknown) => { args.push(v); where.push(`${c} ${op} $${args.length}`); return q; };
    const run = async () => {
      try {
        const cond = where.length ? ` where ${where.join(" and ")}` : "";
        if (kind === "select") { const { rows } = await pg.query(`select ${options.head ? "count(*)::int n" : cols} from ${table}${cond}${tail}`, args); return options.head ? { count: (rows[0] as any).n, error: null } : { data: rows, error: null }; }
        if (kind === "delete") { await pg.query(`delete from ${table}${cond}`, args); return { error: null }; }
        if (kind === "update") { const keys = Object.keys(values), n = args.length; await pg.query(`update ${table} set ${keys.map((k, i) => `${k}=$${n + i + 1}`).join(",")}${cond}`, [...args, ...Object.values(values)]); return { error: null }; }
        for (const row of [values].flat()) { const keys = Object.keys(row); await pg.query(`insert into ${table}(${keys.join(",")}) values(${keys.map((_, i) => `$${i + 1}`).join(",")})${options.ignoreDuplicates ? " on conflict do nothing" : ""}`, Object.values(row)); }
        return { error: null };
      } catch (error) { return { data: null, error }; }
    };
    const q: any = { select: (c: string, o = {}) => { cols = c; options = o; return q; }, insert: (v: any) => { kind = "insert"; values = v; return q; }, upsert: (v: any, o: any) => { kind = "insert"; values = v; options = o; return q; }, update: (v: any) => { kind = "update"; values = v; return q; }, delete: () => { kind = "delete"; return q; },
      eq: filter("="), gte: filter(">="), order: (c: string) => { tail = ` order by ${c}`; return q; }, maybeSingle: async () => { const r: any = await run(); return { data: r.data?.[0] ?? null, error: r.error }; }, then: (a: any, b: any) => run().then(a, b) };
    return q;
  };
  return { from: query, rpc: async (name: string, p: Record<string, unknown>) => { try {
    const sql = `select * from ${name}(${Object.keys(p).map((k, i) => `${k} => $${i + 1}`).join(",")})`, { rows } = await pg.query(sql, Object.values(p));
    return { data: name === "link_bill_sender" ? (rows[0] as any)[name] : rows, error: null }; } catch (error) { return { data: null, error }; } } };
}
async function rig() {
  const pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key); create table businesses(id uuid primary key);
    insert into auth.users values('${USER}'); insert into businesses values('${SHOP}'),('${OTHER}');`);
  await pg.exec(readFileSync("supabase/migrations/20261225090000_bill_inbox.sql", "utf8"));
  const db = client(pg), said: [string, string][] = [], drafts: any[] = [], fetched: string[] = [];
  const r = { pg, db, said, drafts, fetched, media: JPEG as Buffer, fails: 0, read: true, url: "https://lookaside.fbsbx.com/whatsapp/file" };
  const http = async (input: any, init: any = {}) => {
    const url = String(input);
    if (url.endsWith("/messages")) { const b = JSON.parse(init.body); said.push([b.to, b.text.body]); assert.match(url, new RegExp(`/${BILLS}/messages$`)); return new Response("{}"); }
    fetched.push(url); assert.equal(new Headers(init.headers).get("authorization"), "Bearer token");
    if (url.startsWith("https://graph.facebook.com/")) return Response.json({ url: r.url, file_size: r.media.length });
    return new Response(new Uint8Array(r.media));
  };
  const work = (limit = 5) => processBillItems(limit, { db, http: http as typeof fetch, draft: async (sender, item, file): Promise<BillDraft> => { if (r.fails-- > 0) throw Error("storage"); drafts.push({ sender, item, file }); return { draftId: idFor(item.message_id, "draft"), read: r.read }; } });
  const send = async (id: string, from: string, message: object, to = BILLS) => { const events = parseCloudWebhook({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: to }, contacts: [{ wa_id: from, profile: { name: "Someone" } }], messages: [{ id, from, timestamp: "1790000000", ...message }] } }] }] }); await recordBillMessages(events.filter(isBillEvent), db); return events; };
  const item = async (id: string) => (await pg.query("select * from bill_inbox_items where message_id=$1", [id])).rows[0] as any;
  return Object.assign(r, { work, send, item });
}
const image = (extra = {}) => ({ type: "image", image: { id: "77700011122", caption: "private words", ...extra } }), text = (body: string) => ({ type: "text", text: { body } });
const actor = { businessId: SHOP, userId: USER };

test("a person links their phone once with a code, and a forwarded bill becomes one draft in their shop", async () => {
  const r = await rig(), link = await startLink(actor, ENTITY, r.db);
  assert.match(link.href, /^https:\/\/wa\.me\/919800000099\?text=.*TF-[A-Z0-9]{8}$/);
  assert.ok(!JSON.stringify((await r.pg.query("select * from bill_inbox_codes")).rows).includes(link.code.slice(3))); // only a hash is kept
  await r.send("m1", PHONE, text(`Link this phone to Threadflo: ${link.code}`)); await r.work();
  assert.deepEqual(r.said, [[PHONE, SAY.linked]]); assert.deepEqual((await billSetup(actor, r.db)).phones.map((p) => p.ends), ["0001"]);
  // The code is spent: another phone cannot use it.
  await r.send("m2", STRANGER, text(link.code)); await r.work(); assert.deepEqual(r.said.at(-1), [STRANGER, SAY.badCode]);

  await r.send("m3", PHONE, image()); await r.send("m3", PHONE, image()); await r.work(); await r.work();
  assert.equal(r.drafts.length, 1); assert.deepEqual([r.drafts[0].sender.business_id, r.drafts[0].sender.entity_id, r.drafts[0].file.mime, r.drafts[0].file.name], [SHOP, ENTITY, "image/jpeg", "WhatsApp bill.jpg"]);
  assert.equal(r.said.at(-1)![1], SAY.ready(idFor("m3", "draft"))); assert.equal((await r.item("m3")).status, "drafted");
  assert.ok(!JSON.stringify((await r.pg.query("select * from bill_inbox_items")).rows).includes("private words"));
  assert.match(idFor("m3", "draft"), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/); assert.notEqual(idFor("m3", "draft"), idFor("m3", "reading"));

  r.read = false; await r.send("m4", PHONE, { type: "document", document: { id: "77700011123", filename: "bill 22.pdf" } }); r.media = Buffer.from("%PDF-1.7 something"); await r.work();
  assert.equal(r.drafts[1].file.name, "bill 22.pdf"); assert.equal(r.drafts[1].file.mime, "application/pdf"); assert.equal((await r.item("m4")).status, "unread");

  // Someone else cannot remove it; the owner of the phone can, and bills then stop.
  const [phone] = (await billSetup(actor, r.db)).phones;
  assert.equal(await unlinkPhone({ businessId: OTHER, userId: USER }, phone.id, r.db), false); assert.equal(await unlinkPhone(actor, phone.id, r.db), true);
  await r.send("m5", PHONE, image()); await r.work(); assert.equal(r.drafts.length, 2); assert.equal(r.said.at(-1)![1], SAY.unknown);
});

test("strangers, chatter, wrong files, expired codes and unsafe links make nothing", async () => {
  const r = await rig(); await r.pg.query("insert into bill_inbox_senders values($1,$2,$3,$4)", [PHONE, SHOP, USER, ENTITY]);
  await r.send("s1", STRANGER, image()); await r.send("s2", STRANGER, image()); await r.work();
  assert.deepEqual(r.said, [[STRANGER, SAY.unknown]]); // said once a day
  await r.send("t1", PHONE, text("thanks")); await r.send("t2", PHONE, text("ok")); await r.work(); assert.equal(r.said.filter(([, s]) => s === SAY.notBill).length, 1);
  assert.equal(r.fetched.length, 0);
  r.media = Buffer.from("MZ this is a program"); await r.send("f1", PHONE, image()); await r.work(); assert.equal((await r.item("f1")).reason, "file_type");
  r.media = JPEG; r.url = "https://evil.example/file"; await r.send("f2", PHONE, image()); await r.work(); assert.ok(!r.fetched.some((u) => u.includes("evil")));
  const { code, hash } = newLinkCode(); await r.pg.query("insert into bill_inbox_codes values($1,$2,$3,$4,now()-interval '1 minute')", [hash, SHOP, USER, ENTITY]);
  await r.send("c1", STRANGER, text(code)); await r.work(); assert.equal(r.said.at(-1)![1], SAY.badCode);
  assert.equal(r.drafts.length, 0);
});

test("a stumble is tried again, three times at most, and never twice at once", async () => {
  const r = await rig(); await r.pg.query("insert into bill_inbox_senders values($1,$2,$3,$4)", [PHONE, SHOP, USER, ENTITY]);
  await r.send("a", PHONE, image()); r.fails = 1; await drainBillInbox(() => r.work(2), async () => {});
  assert.equal(r.drafts.length, 1); assert.equal((await r.item("a")).attempts, 2);
  await r.send("b", PHONE, image()); r.fails = 9; await drainBillInbox(() => r.work(2), async () => {});
  assert.deepEqual([(await r.item("b")).status, (await r.item("b")).attempts, r.said.at(-1)![1]], ["failed", 3, SAY.again]);
  await r.send("c", PHONE, image()); await r.pg.query("select * from claim_bill_items(5)"); r.fails = 0; assert.equal(await r.work(), 0); // someone is on it
  await r.pg.query("update bill_inbox_items set claimed_at=now()-interval '5 minutes' where message_id='c'"); assert.equal(await r.work(), 1); // they stopped
});

test("the shops' own numbers are untouched, and nothing happens until it is set up", async () => {
  const r = await rig(); assert.equal((await r.send("x", PHONE, image(), "111222333")).filter(isBillEvent).length, 0); assert.equal(await r.item("x"), undefined);
  for (const access of ["anon", "authenticated"]) await assert.rejects(r.pg.exec(`set role ${access}; select * from bill_inbox_senders`)).finally(() => r.pg.exec("reset role"));
  const { handleCloudWebhookPost } = await import("../lib/communications/webhook"), raw = Buffer.from("{}");
  assert.equal((await handleCloudWebhookPost(raw, "sha256=00")).status, 401); assert.notEqual(createHmac("sha256", "secret").update(raw).digest("hex"), "00");
  const before = process.env.WHATSAPP_BILLS_PHONE_NUMBER_ID; process.env.WHATSAPP_BILLS_PHONE_NUMBER_ID = "111222333"; assert.equal(billInboxOn(), false); // never the shop's own number
  delete process.env.WHATSAPP_BILLS_PHONE_NUMBER_ID; assert.equal(billInboxOn(), false); assert.equal(await r.work(), 0); process.env.WHATSAPP_BILLS_PHONE_NUMBER_ID = before;
});
