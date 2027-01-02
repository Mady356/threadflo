// The AI employees: hiring, and the first one, WhatsApp. The real SQL runs in an in-process Postgres behind the real server
// code, from Meta's signed webhook to what the person sees. The AI's answers are written here; no provider is called.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { EMPLOYEES } from "../../lib/employees/registry";
import { hired, readTeam, setHired } from "../../lib/employees/server";
import { handleCloudWebhookPost } from "../../lib/communications/webhook";
import { parseCloudWebhook } from "../../lib/communications/providers/cloud";
import type { Model } from "../../lib/online-agent/talk";
import { takeMessages } from "../../lib/whatsapp/intake";
import { knownFor, wordsOf } from "../../lib/whatsapp/known";
import { look, type Parts } from "../../lib/whatsapp/model";
import { accept, dayFrom, prompt, readChats, type Chat, type Message } from "../../lib/whatsapp/read";
import { whatsappShops } from "../../lib/whatsapp/release";
import { act, loadRows, readState } from "../../lib/whatsapp/server";
import { client } from "../whatsapp/sql-client";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, SHOP = id(1), OTHER = id(2), OWNER = id(3), WORKER = id(4), GROUP = id(5), ENTITY = id(6), SENDER = "100000000000001";
const owner = { businessId: SHOP, businessGroupId: GROUP, userId: OWNER, role: "owner" as const }, staff = { ...owner, userId: WORKER, role: "sales" as const };
const MEERA = "919800000001", RAMESH = "919800000002", FRIEND = "919800000003", NONE: Parts = { purchase: false, production: false, sales: false };

async function shop() {
  const pg = new PGlite({ parsers: { 1082: (v: string) => v } }), log: string[] = [], db = client(pg, log, []);
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls; alter default privileges in schema public grant all on tables to anon, authenticated, service_role; create schema auth; create table auth.users(id uuid primary key); create table businesses(id uuid primary key);
    insert into auth.users values('${OWNER}'),('${WORKER}'); insert into businesses values('${SHOP}'),('${OTHER}');
    create table business_groups(id uuid, auth_business_id uuid); insert into business_groups values('${GROUP}','${SHOP}');
    create table external_parties(id uuid, business_group_id uuid, name text, phone text, party_type text); create table customers(id uuid, business_group_id uuid, name text, phone text); create table sales_orders(id uuid, business_id uuid); create table production_orders(id uuid, business_id uuid);
    insert into external_parties values('${id(10)}','${GROUP}','Ramesh Karigar','098000 00002','karigar'); insert into customers values('${id(11)}','${GROUP}','Meera Textiles','+91 98000 00001');`);
  for (const f of ["20261225200000_whatsapp_part", "20270102090000_employees"]) await pg.exec(readFileSync(`supabase/migrations/${f}.sql`, "utf8"));
  await pg.exec(`insert into whatsapp_links(business_id,user_id,status,sender_id) values('${SHOP}','${OWNER}','linked','${SENDER}'); insert into business_parts values('${SHOP}',false,false,false); set role service_role`);
  return { pg, db, log };
}
let n = 0; const AT = Math.floor(Date.parse("2027-01-02T05:00:00Z") / 1000);
const text = (from: string, body: string, name = "Someone") => ({ field: "messages", value: { metadata: { phone_number_id: SENDER }, contacts: [{ wa_id: from, profile: { name } }], messages: [{ id: `wamid.${++n}`, from, timestamp: String(AT + n), type: "text", text: { body } }] } });
const voice = (from: string) => ({ field: "messages", value: { metadata: { phone_number_id: SENDER }, contacts: [{ wa_id: from }], messages: [{ id: `wamid.${++n}`, from, timestamp: String(AT + n), type: "audio", audio: { id: "1" } }] } });
const echo = (to: string, body: string) => ({ field: "smb_message_echoes", value: { metadata: { phone_number_id: SENDER }, message_echoes: [{ id: `wamid.${++n}`, from: "919000000000", to, timestamp: String(AT + n), type: "text", text: { body } }] } });
const events = (...changes: object[]) => parseCloudWebhook({ object: "whatsapp_business_account", entry: [{ changes }] });
const says = (...items: object[]): Model => async () => ({ calls: [{ id: "1", name: "record", args: { items } }], words: "", raw: [], cost: 1 });
const made = (kind: string, from: string[], more = {}) => ({ kind, from, what: "", product: null, lines: [], rate: null, total: null, due: null, work: null, reply: null, ...more });
const quiet = (pg: PGlite) => pg.exec("update whatsapp_messages set kept_at = now() - interval '1 minute'; update whatsapp_chats set reading_until = null");

test("every employee can be worth buying alone: no job names another employee or another area", () => {
  for (const e of EMPLOYEES) { assert.ok(e.jobs.length); assert.ok(e.never.length); for (const j of e.jobs) assert.doesNotMatch(`${j.name} ${j.does}`, /\b(Purchase|Production|Sales) (part|assistant|area)|turn on|needs/i); }
});

test("hiring: off until released, the owner decides, and nothing it made is lost", async () => {
  const { pg, db } = await shop(); delete process.env.THREADFLO_WHATSAPP_PART;
  await assert.rejects(readTeam(owner, Date.now(), db), /not available yet/); await assert.rejects(setHired(owner, "whatsapp", true, Date.now(), db), /not available yet/);
  process.env.THREADFLO_WHATSAPP_PART = SHOP; let t = await readTeam(owner, Date.now(), db); assert.equal(t.employees[0].state, "can_hire"); assert.equal(t.employees[0].work, null); assert.equal(await hired(SHOP, "whatsapp", db), false);
  await assert.rejects(setHired(staff, "whatsapp", true, Date.now(), db), /Only the owner/); await assert.rejects(setHired(owner, "someone", true, Date.now(), db), /not available/); await assert.rejects(setHired(owner, "whatsapp", "yes", Date.now(), db), /not available/);
  t = await setHired(owner, "whatsapp", true, Date.now(), db); assert.equal(t.employees[0].state, "at_work"); assert.ok(t.employees[0].since);
  // A shop with every other area off. What is missing is never "buy another one".
  assert.ok(t.employees[0].together.every((x) => !x.on)); assert.deepEqual([...new Set(t.employees[0].jobs.map((j) => j.needs))], ["Threadflo has not switched the reader on yet.", "Threadflo has not switched this on yet."]);
  assert.equal((await readTeam(staff, Date.now(), db)).manage, false); t = await setHired(owner, "whatsapp", false, Date.now(), db); assert.equal(t.employees[0].state, "stopped"); assert.equal(await hired(SHOP, "whatsapp", db), false);
  for (const role of ["anon", "authenticated"]) for (const table of ["business_employees", "whatsapp_messages"]) { await pg.exec(`reset role; set role ${role}`); await assert.rejects(pg.query(`select * from ${table}`), /permission denied/); } await pg.close();
});

test("only chosen chats are ever written down, and only a karigar's messages go on to the job messages", async () => {
  const { pg, db } = await shop(), all = events(text(MEERA, "SECRET one"), text(FRIEND, "SECRET two", "Papa"), echo(FRIEND, "SECRET three"));
  assert.equal(await takeMessages(all, { rpc() { throw Error("asked"); } }, []), all, "with nobody named, the database is not asked and nothing changes");
  // Released, and not hired: nothing is kept, not even a name.
  assert.deepEqual(await takeMessages(all, db, [SHOP]), []); assert.equal((await pg.query("select 1 from whatsapp_chats")).rows.length, 0);
  process.env.THREADFLO_WHATSAPP_PART = SHOP; await setHired(owner, "whatsapp", true, Date.now(), db);
  assert.deepEqual(await takeMessages(all, db, [SHOP]), []); assert.deepEqual((await pg.query("select name, role, chosen from whatsapp_chats order by name")).rows, [{ name: "Meera Textiles", role: "buyer", chosen: false }, { name: "Papa", role: null, chosen: false }]);
  const everywhere = async () => JSON.stringify((await Promise.all(["whatsapp_chats", "whatsapp_messages", "whatsapp_items", "whatsapp_asks"].map((t) => pg.query(`select * from ${t}`)))).map((r) => r.rows)); assert.doesNotMatch(await everywhere(), /SECRET/);
  await takeMessages(events(text(RAMESH, "hello")), db, [SHOP]); const chats = (await loadRows(owner, Date.now(), db)).chats; await act(owner, { do: "chats", ids: chats.filter((c) => c.name !== "Papa").map((c) => c.id) }, Date.now(), db);
  const next = events(text(MEERA, "Is it there?"), text(RAMESH, "10 pieces ready"), text(FRIEND, "SECRET"), echo(RAMESH, "ok")), pass = await takeMessages(next, db, [SHOP]);
  assert.equal(pass.length, 1); assert.equal(pass[0].kind === "message" && pass[0].from.phone, RAMESH); await takeMessages(next, db, [SHOP]); assert.deepEqual((await pg.query("select me, body from whatsapp_messages order by said_at")).rows, [{ me: false, body: "Is it there?" }, { me: false, body: "10 pieces ready" }, { me: true, body: "ok" }], "a repeat is kept once");
  // Somebody else's number is left exactly as it was.
  const foreign = events({ ...text(MEERA, "x"), value: { ...text(MEERA, "x").value, metadata: { phone_number_id: "999999999" } } }); assert.deepEqual(await takeMessages(foreign, db, [SHOP]), foreign);
  await assert.rejects(takeMessages(next, { rpc: async () => ({ data: null, error: {} }) }, [SHOP]), /unavailable/, "not stored means Meta sends it again");
  await act(owner, { do: "stop" }, Date.now(), db); assert.equal((await pg.query("select 1 from whatsapp_messages")).rows.length, 0); assert.deepEqual(await takeMessages(next, db, [SHOP]), []); assert.equal((await pg.query("select 1 from whatsapp_chats")).rows.length, 0); await pg.close();
});

test("the webhook still refuses an unsigned message, and leaves other numbers alone while this is off", async () => {
  process.env.WHATSAPP_APP_SECRET = "fixture"; delete process.env.THREADFLO_WHATSAPP_PART; const raw = Buffer.from(JSON.stringify({ object: "whatsapp_business_account", entry: [] }));
  assert.equal((await handleCloudWebhookPost(raw, "sha256=00")).status, 401); assert.equal(whatsappShops("all, x").length, 0);
  assert.equal((await handleCloudWebhookPost(raw, `sha256=${createHmac("sha256", "fixture").update(raw).digest("hex")}`)).status, 200);
});

const chat: Chat = { id: id(20), business_id: SHOP, user_id: OWNER, name: "Meera Textiles", role: null, phone: MEERA, failed: 0 };
const msg = (k: number, me: boolean, body: string | null, kind: Message["kind"] = "text"): Message => ({ id: id(100 + k), message_id: `w${k}`, me, kind, body, said_at: new Date((AT + k) * 1000).toISOString() });
test("the AI's answer is checked against the chat: nothing that was not said gets through", () => {
  const fresh = [msg(1, false, "Maroon lehenga 4 book karo, ₹1,200 each"), msg(2, true, "ok"), msg(3, false, "aur price for 5 kurtas?")];
  const r = accept({ items: [
    made("order", ["m1", "m2"], { what: "4 maroon lehengas", product: "maroon lehenga", lines: [{ item: "Maroon lehenga", quantity: "4 pieces" }], rate: "₹1200", total: "₹4,800", due: "Friday" }),
    made("answer", ["m3"], { what: "the price for 5 kurtas", product: "kurta", reply: "₹900 each, shall I keep 5?" }),
    made("job", ["m1"], { what: "4 lehengas" }), made("order", ["m9"]), made("transfer_money", ["m1"]), made("promise_by_us", ["m1"], { what: "pay ₹90000" })] }, chat, fresh, []);
  assert.deepEqual(r.items.map((i) => i.kind), ["order", "answer"], "a job the buyer wrote, an unknown message and an unknown kind are dropped");
  assert.equal(r.items[0].data.title, "Order for Meera: 4 maroon lehengas"); assert.deepEqual(r.items[0].data.fields, [{ label: "Maroon lehenga", value: "4 pieces", key: "quantity" }, { label: "Price", value: "₹1200", key: "rate" }, { label: "Needed by", value: null }], "a worked-out total and an invented day are left out");
  assert.equal(r.items[1].data.reply, undefined, "a price nobody gave is never drafted"); assert.equal(r.role, "buyer");
  // Already answered on the phone; and what an earlier order says cannot be made twice.
  assert.equal(accept({ items: [made("answer", ["m1"], { what: "x" })] }, chat, [msg(1, false, "price?"), msg(2, true, "900")], []).items.length, 0); assert.equal(accept({ items: [made("order", ["m1"])] }, chat, [msg(2, true, "ok")], [msg(1, false, "4 book")]).items.length, 0);
  // Numbers said in words count; a wrong one does not.
  const two = (q: string) => accept({ items: [made("order", ["m1"], { lines: [{ item: "Saree", quantity: q }] })] }, chat, [msg(1, false, "do saree bhej dena")], []).items[0].data.fields![0].value; assert.equal(two("2 pieces"), "2 pieces"); assert.equal(two("3 pieces"), null);
  const shut = accept({ items: [] }, chat, [msg(1, false, null, "voice"), msg(2, false, null, "photo")], []).items; assert.equal(shut.length, 1); assert.equal(shut[0].data.unopened, true); assert.match(shut[0].data.title, /2 photos, files or voice notes/);
  const private_ = prompt([msg(1, false, "my number 98765 43210, mail a@b.com")], []); assert.doesNotMatch(private_, /43210|a@b/);
  assert.deepEqual(accept("nonsense", chat, fresh, []).items, []); const ask = accept({ items: [made("asked_for", ["m1", "m2"], { what: "x", product: "lehenga in green" })] }, chat, [msg(1, false, "green lehenga?"), msg(2, true, "nahi hai")], []).asks[0]; assert.equal(ask.topic, "Lehenga in green"); assert.doesNotMatch(ask.person_key, /98000/);
});
test("a promised day is only read when it is plain", () => {
  const at = "2027-01-02T20:00:00Z"; // already 3 January, a Sunday, in the shop
  for (const [w, d] of [["kal", "2027-01-04"], ["parso", "2027-01-05"], ["day after tomorrow", "2027-01-05"], ["aaj", "2027-01-03"], ["Friday", "2027-01-08"], ["Sunday", "2027-01-10"], ["in 3 days", "2027-01-06"], ["4-5 din", null], ["soon", null], [null, null]] as const) assert.equal(dayFrom(w, at), d, String(w));
});

test("WhatsApp alone, with every other area off: from a message to an approved record", async () => {
  process.env.THREADFLO_WHATSAPP_PART = SHOP; const { pg, db, log } = await shop(), now = (AT + 3600) * 1000, take = (...c: object[]) => takeMessages(events(...c), db, [SHOP]);
  await setHired(owner, "whatsapp", true, now, db); await take(text(MEERA, "hi"), text(RAMESH, "hi")); await act(owner, { do: "chats", ids: (await loadRows(owner, now, db)).chats.map((c) => c.id) }, now, db);
  await take(text(MEERA, "4 maroon lehenga book karo")); const read = (ask: Model) => readChats({ db, ask, shops: [SHOP] });
  assert.equal(await read(says()), 0, "a chat still being written in is left to finish"); await quiet(pg);
  const order = says(made("order", ["m1"], { what: "4 maroon lehengas", product: "maroon lehenga", lines: [{ item: "Maroon lehenga", quantity: "4" }] })); assert.equal(await read(order), 1); assert.equal(await read(order), 0);
  let s = await readState(owner, now, db); assert.deepEqual(s.approve.map((i) => i.title), ["Order for Meera: 4 maroon lehengas"]); assert.equal(s.approve[0].known, undefined); assert.ok(!log.some((q) => /from (products|production_jobs|inventory_locations)/.test(q)), "alone, it asks no other area for anything");
  // A question, then the owner answers it on the phone: it stops waiting by itself.
  await take(text(MEERA, "price?")); await quiet(pg); await read(says(made("answer", ["m2"], { what: "the price", reply: "Main check karke batati hoon." }))); s = await readState(owner, now, db); assert.equal(s.answer.length, 1); assert.equal(s.answer[0].reply, "Main check karke batati hoon.");
  await take(echo(MEERA, "950")); await quiet(pg); await read(says()); assert.equal((await readState(owner, now, db)).answer.length, 0);
  await take(voice(RAMESH), text(RAMESH, "20 pieces ready, kal bhejta hoon")); await quiet(pg); await read(says(made("promise_to_us", ["m2"], { what: "20 pieces tomorrow", due: "kal" })));
  s = await readState(owner, now, db); assert.equal(s.promised.length, 0, "it waits for its day"); assert.equal((await readState(owner, now + 86_400_000, db)).promised.length, 1);
  let work = (await readTeam(owner, now, db)).employees[0].work!; assert.deepEqual([work.counts.waiting, work.counts.missed], [1, 1]); assert.match(work.missed[0].title, /sent a voice note/); assert.match(work.waiting[0].href, /^\/whatsapp\/approve\//);
  await act(owner, { do: "approve", id: work.waiting[0].id }, now, db); work = (await readTeam(owner, now, db)).employees[0].work!; assert.deepEqual([work.counts.right, work.counts.corrected, work.counts.wrong], [1, 0, 0]);
  assert.deepEqual((await readTeam(staff, now, db)).employees[0].work!.counts, { waiting: 0, missed: 0, right: 0, corrected: 0, wrong: 0 }, "nobody else sees it");
  // The AI failing never loses a message, and after several tries the person gets it as it is.
  await take(text(MEERA, "LAST WORDS")); const down: Model = async () => { throw Error("down"); }, quietLog = console.error, said: string[] = []; console.error = (...a) => { said.push(JSON.stringify(a)); };
  for (let i = 0; i < 4; i++) { await quiet(pg); assert.equal(await read(down), 1); } console.error = quietLog; assert.equal(said.length, 3); assert.doesNotMatch(said.join(), /LAST WORDS|Meera|9198/); work = (await readTeam(owner, now, db)).employees[0].work!; assert.ok(work.missed.some((m) => /could not be read/.test(m.title)));
  // Let go: new messages are not kept, and what it made stays.
  await setHired(owner, "whatsapp", false, now, db); const before = (await pg.query("select 1 from whatsapp_messages")).rows.length; await take(text(MEERA, "after")); assert.equal((await pg.query("select 1 from whatsapp_messages")).rows.length, before); assert.equal((await readTeam(owner, now, db)).employees[0].work!.counts.right, 1); await pg.close();
});

test("together: a question shows the shop's pieces, and a karigar's message shows their open work", async () => {
  const { pg, db } = await shop(); await pg.exec(`reset role; create table inventory_locations(id uuid, company_entity_id uuid, location_type text); create table products(id uuid, business_group_id uuid, name text, color text, item_master_id uuid); create table production_jobs(workspace jsonb, business_group_id uuid, assigned_party_id uuid, status text, company_entity_id uuid); create table inventory_units(product_id uuid, location_id uuid, status text, quantity numeric, selling_price numeric, metadata jsonb);
    insert into inventory_locations values('${id(30)}','${ENTITY}','store'),('${id(31)}','${ENTITY}','external_party'),('${id(32)}','${id(99)}','store'); insert into products values('${id(40)}','${GROUP}','Lehenga','Maroon',null),('${id(41)}','${GROUP}','Lehenga','Green',null),('${id(42)}','${id(98)}','Lehenga','Maroon',null);
    insert into inventory_units values('${id(40)}','${id(30)}','in_stock',3,null,'{}'),('${id(40)}','${id(30)}','in_stock',1,null,'{"reservation":"x"}'),('${id(40)}','${id(31)}','in_stock',9,null,'{}'),('${id(40)}','${id(32)}','in_stock',7,null,'{}');
    insert into production_jobs values('{"status":"active","worker":"${id(10)}","due":"2027-01-03","outputs":[{"unit":"pcs","quantity":20,"returned":5}]}','${GROUP}','${id(10)}','active','${ENTITY}');`);
  await pg.exec(readFileSync("supabase/migrations/20261213030000_sales_catalogue_stock_summary.sql", "utf8")); await pg.exec("set role service_role");
  const base = { user_id: OWNER, status: "open" as const, design_id: null, due_on: null, said_at: new Date(AT * 1000).toISOString(), decided_at: null }, now = AT * 1000;
  const state = look({ linked: true, people: 1, asks: [], designs: [], chats: [], topics: [], parts: NONE, can: NONE, made: [], items: [{ ...base, id: "q", kind: "answer", person: "Meera", role: "buyer", phone: MEERA, data: { title: "", source: "message", about: "maroon lehengas" } }, { ...base, id: "k", kind: "promise_to_us", person: "Ramesh", role: "karigar", phone: RAMESH, data: { title: "", source: "message" } }] }, { id: OWNER, admin: true }, now), items = [...state.answer, ...state.promised];
  const every = { purchase: true, production: true, sales: true }, ask = (uses: Parts, can = every, entities = [ENTITY]) => knownFor(owner, items, { uses, can }, db, async () => entities, now);
  const k = await ask(every); assert.deepEqual(k.get("q"), [{ part: "sales", text: "3 in the shop · Lehenga" }], "held pieces, pieces with a karigar and another branch's pieces are not counted"); assert.deepEqual(k.get("k"), [{ part: "production", text: "15 pcs still with them · 1 open job · due tomorrow" }]);
  assert.equal((await ask(NONE)).size, 0); assert.equal((await ask(every, { ...every, sales: false })).has("q"), false, "a role that cannot sell is not told the stock"); assert.equal((await ask(every, every, [])).size, 0); assert.deepEqual(wordsOf("the Maroon lehengas"), ["maroon", "lehenga"]); await pg.close();
});
