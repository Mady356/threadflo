// The AI employees: hiring, and the first one, WhatsApp. The real SQL runs in an in-process Postgres behind the real server
// code, from a linked number to what the person sees. WhatsApp itself is made up here. The AI's answers are written here; no provider is called.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { EMPLOYEES } from "../../lib/employees/registry";
import { hired } from "../../lib/employees/hired";
import { readTeam, setHired } from "../../lib/employees/server";
import type { Model } from "../../lib/online-agent/talk";
import { fromLinker, linker } from "../../lib/whatsapp/intake";
import { knownFor, wordsOf } from "../../lib/whatsapp/known";
import { fullPhone, look, type Parts } from "../../lib/whatsapp/model";
import { accept, dayFrom, prompt, readChats, type Chat, type Message } from "../../lib/whatsapp/read";
import { whatsappShops } from "../../lib/whatsapp/release";
import { act, loadRows, readState } from "../../lib/whatsapp/server";
import { client } from "../whatsapp/sql-client";
// @ts-ignore -- a plain script
import { service } from "../../whatsapp-link/service.mjs";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, SHOP = id(1), OTHER = id(2), OWNER = id(3), WORKER = id(4), GROUP = id(5), ENTITY = id(6), LINK = id(7);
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
  await pg.exec(`insert into whatsapp_links(business_id,user_id,status,id,phone) values('${SHOP}','${OWNER}','linked','${LINK}','919000000000'); insert into business_parts values('${SHOP}',false,false,false); set role service_role`);
  return { pg, db, log };
}
let n = 0; const AT = Math.floor(Date.parse("2027-01-02T05:00:00Z") / 1000);
type Sent = Record<string, unknown>; const GROUP_CHAT = "120363000000000001@g.us", GROUP_2 = "120363000000000002@g.us";
const sent = (chat: string, body: string | null, more: Sent = {}): Sent => ({ chat, id: `m${++n}`, me: false, kind: "text", body, at: new Date((AT + n) * 1000).toISOString(), ...more });
const list = (...of: [string, string | null, number?][]) => of.map(([key, name, people]) => ({ key, name, people: people ?? null }));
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

test("only chosen chats are ever written down, and a stopped link keeps nothing", async () => {
  const { pg, db } = await shop(), rows = async (q: string) => (await pg.query<any>(q)).rows, take = (chats: object[], messages: Sent[], shops = [SHOP], link = LINK) => linker({ do: "take", link, chats, messages }, { db, shops }) as Promise<{ working: boolean; kept: number }>;
  const all = list([MEERA, null], [FRIEND, "Papa"], [RAMESH, "Ramesh bhai"], [GROUP_CHAT, "Resellers", 86]), secret = [sent(MEERA, "SECRET one"), sent(FRIEND, "SECRET two"), sent(GROUP_CHAT, "SECRET three")];
  delete process.env.THREADFLO_WHATSAPP_PART; assert.deepEqual(await linker({ do: "poll", held: [LINK] }, { db, shops: [] }), { run: [], gone: [] }, "off: nothing runs, and a link is not cut either");
  assert.equal((await take(all, secret, [])).working, false); assert.equal((await take(all, secret)).working, false, "released, and not hired"); assert.equal((await rows("select 1 from whatsapp_chats")).length, 0);
  process.env.THREADFLO_WHATSAPP_PART = SHOP; await setHired(owner, "whatsapp", true, Date.now(), db); assert.equal((await take(all, secret, [SHOP], id(77))).working, false, "a link nobody has");
  assert.deepEqual(await take(all, secret), { working: true, kept: 0 }); assert.deepEqual(await rows("select name, role, people, phone from whatsapp_chats order by name"), [{ name: "Meera Textiles", role: "buyer", people: null, phone: MEERA }, { name: "Papa", role: null, people: null, phone: FRIEND }, { name: "Ramesh bhai", role: "karigar", people: null, phone: RAMESH }, { name: "Resellers", role: null, people: 86, phone: null }]);
  const everywhere = JSON.stringify(await Promise.all(["whatsapp_chats", "whatsapp_messages", "whatsapp_items", "whatsapp_asks", "whatsapp_designs"].map((t) => rows(`select * from ${t}`)))); assert.doesNotMatch(everywhere, /SECRET/);
  const chats = (await loadRows(owner, Date.now(), db)).chats; await act(owner, { do: "chats", ids: chats.filter((c) => c.name !== "Papa").map((c) => c.id) }, Date.now(), db);
  assert.deepEqual((await linker({ do: "poll", held: [] }, { db, shops: [SHOP] }) as any).run.map((r: any) => [r.id, r.attempt, r.first, r.chosen.sort()]), [[LINK, 0, false, [GROUP_CHAT, MEERA, RAMESH].sort()]]);
  const a = sent(MEERA, "Is it there?"), next = [a, sent(FRIEND, "SECRET"), sent(RAMESH, "ok", { me: true })]; assert.equal((await take([], next)).kept, 2); assert.equal((await take([], next)).kept, 0, "a repeat is kept once");
  await take([], [{ chat: MEERA, id: a.id, edit: true, body: "Is the red one there?" }, { chat: RAMESH, id: next[2].id, gone: true }]); assert.deepEqual(await rows("select body from whatsapp_messages"), [{ body: "Is the red one there?" }], "a correction is followed, and a deleted message goes");
  // A paused employee keeps the link. Only its owner ends it.
  await setHired(owner, "whatsapp", false, Date.now(), db); assert.deepEqual(await linker({ do: "poll", held: [LINK] }, { db, shops: [SHOP] }), { run: [], gone: [] }); assert.equal((await take([], [sent(MEERA, "x")])).working, false); await setHired(owner, "whatsapp", true, Date.now(), db);
  await act(owner, { do: "stop" }, Date.now(), db); assert.deepEqual(await linker({ do: "poll", held: [LINK, id(99)] }, { db, shops: [SHOP] }), { run: [], gone: [LINK] }); for (const t of ["whatsapp_messages", "whatsapp_chats"]) assert.equal((await rows(`select 1 from ${t}`)).length, 0); assert.equal((await rows("select phone from whatsapp_links"))[0].phone, null); assert.equal((await take(all, [])).working, false); await pg.close();
});

test("a photo posted in two groups is one design, and its replies are counted once for each buyer", async () => {
  process.env.THREADFLO_WHATSAPP_PART = SHOP; const { pg, db, log } = await shop(), now = (AT + 3600) * 1000, take = (...messages: Sent[]) => linker({ do: "take", link: LINK, chats: list([GROUP_CHAT, "Resellers", 86], [GROUP_2, "Buyers", 20], [MEERA, "Meera"]), messages }, { db, shops: [SHOP] });
  await setHired(owner, "whatsapp", true, now, db); await take(); await act(owner, { do: "chats", ids: (await loadRows(owner, now, db)).chats.map((c) => c.id) }, now, db);
  const file = "ab".repeat(32), one = sent(GROUP_CHAT, "Maroon lehenga\n₹2,400", { me: true, kind: "photo", file }), two = sent(GROUP_2, "Maroon lehenga", { me: true, kind: "photo", file }), by = (who: string, who_phone: string, reply_to: unknown, chat = GROUP_CHAT) => sent(chat, "available?", { who, who_phone, reply_to });
  await take(one, two, sent(MEERA, "for you", { me: true, kind: "photo", file }), by("Meera", MEERA, one.id), by("Meera", MEERA, two.id, GROUP_2), by("Anita", FRIEND, two.id, GROUP_2), by("Nobody", RAMESH, "unknown"));
  const s = await readState(owner, now, db); assert.deepEqual(s.designs.map((d) => [d.name, d.groups, d.asked, d.mine.map((b) => b.name).sort()]), [["Maroon lehenga", 2, 2, ["Anita", "Meera"]]]);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(20)]).toString("base64"), photo = (data: string, f = file) => linker({ do: "photo", link: LINK, file: f, data }, { db, shops: [SHOP] }); assert.deepEqual(await photo(jpeg), { ok: true }); assert.deepEqual(await photo(jpeg), { ok: false }, "once"); assert.deepEqual(await photo(jpeg, "cd".repeat(32)), { ok: false }); await assert.rejects(photo("aGVsbG8="), /Not understood/); assert.equal(log.filter((l) => l.startsWith("upload")).length, 1); await pg.close();
});

test("the program that holds the links needs its secret, and a wrong word changes nothing", async () => {
  const secret = "s".repeat(32); assert.ok(fromLinker(`Bearer ${secret}`, secret)); for (const [h, s] of [[null, secret], ["Bearer x", secret], ["Bearer ", ""], ["Bearer short", "short"]] as const) assert.equal(fromLinker(h, s), false);
  for (const body of [null, {}, { do: "sql" }, { do: "report", link: "1", attempt: 0, state: "linked" }, { do: "report", link: LINK, attempt: 0, state: "code", code: "<b>" }]) await assert.rejects(linker(body, { db: {}, shops: [] }), /Not understood/);
  assert.equal(whatsappShops("all, x").length, 0); for (const [typed, full] of [["98000 00001", "919800000001"], ["+91 98000-00001", "919800000001"], ["09800000001", "919800000001"], ["+1 909 555 0100", "19095550100"], ["12345", null], [null, null]] as const) assert.equal(fullPhone(typed), full);
});

/** WhatsApp, made up: one socket for each connection, driven by the test. */
function phone() {
  const sockets: any[] = [], w = { self: "919000000000", unlinked: 0, asked: [] as string[], closed: 0 };
  const whatsapp = { authParts: { initAuthCreds: () => ({ registered: false }), BufferJSON: { replacer: undefined, reviver: undefined }, proto: {} }, normalize: (m: any) => m, download: async () => Buffer.from([0xff, 0xd8, 1]),
    connect: ({ on, auth }: any) => { const s = { on, auth, self: () => w.self, selfLid: () => null, lookup: async () => null, code: async (p: string) => { w.asked.push(p); return "ABCD2345"; }, close: () => { w.closed++; }, unlink: async () => { w.unlinked++; } }; sockets.push(s); return s; } };
  return { w, whatsapp, sockets, emit: async (name: string, value: object) => { sockets.at(-1).on(name, value); await new Promise((r) => setTimeout(r, 60)); } };
}
const wa = (chat: string, body: string, more: any = {}) => ({ key: { remoteJid: chat.includes("@") ? chat : `${chat}@s.whatsapp.net`, id: `w${++n}`, fromMe: false, ...more.key }, messageTimestamp: Math.floor(Date.now() / 1000) - 60, pushName: more.name ?? "Someone", message: more.message ?? { conversation: body } });

test("linking end to end: number, code, chats, groups, then stopping takes it off the phone", async (t) => {
  process.env.THREADFLO_WHATSAPP_PART = SHOP; const { pg, db } = await shop(), p = phone(), home = mkdtempSync(join(tmpdir(), "link-")), lines: string[] = []; t.after(() => rmSync(home, { recursive: true, force: true })); await pg.exec("update whatsapp_links set status = 'off', phone = null");
  const ask = (body: object) => linker(body, { db, shops: [SHOP], read: async () => 0 }), run = () => service({ home, key: Buffer.alloc(32, 7), ask, whatsapp: p.whatsapp, log: ((l: string) => { lines.push(l); }) as any }), state = () => readState(owner, Date.now(), db); let s = run();
  await assert.rejects(act(owner, { do: "link", phone: "90000 00000" }, Date.now(), db), /does not work here yet/); await setHired(owner, "whatsapp", true, Date.now(), db); await assert.rejects(act(owner, { do: "link", phone: "123" }, Date.now(), db), /not a full phone number/);
  assert.equal((await act(owner, { do: "link", phone: "90000 00000" }, Date.now(), db)).link.step, "waiting"); assert.equal(await s.round(), 3000); await p.emit("connection", { qr: "1" }); await p.emit("connection", { qr: "2" }); assert.deepEqual(p.w.asked, ["919000000000"]); assert.deepEqual([(await state()).link.step, (await state()).link.code], ["code", "ABCD2345"]);
  p.sockets.at(-1).auth.creds.registered = true; await p.emit("connection", { connection: "close", lastDisconnect: { error: { output: { statusCode: 515 } } } }); await p.emit("connection", { connection: "open" }); assert.equal((await state()).linked, true); assert.equal((await state()).link.code, null);
  await p.emit("history", { contacts: [{ id: `${MEERA}@s.whatsapp.net`, name: "Meera" }, { id: `${FRIEND}@s.whatsapp.net`, name: "Papa" }], chats: [{ id: GROUP_CHAT, name: "Resellers", participant: Array(86).fill({}), conversationTimestamp: 1 }], messages: [wa(MEERA, "4 lehenga book karo"), wa(FRIEND, "SECRET dinner")] });
  await s.round(); assert.deepEqual((await state()).chats.map((c) => [c.name, c.people]), [["Meera", null], ["Papa", null], ["Resellers", 86]]); assert.equal((await pg.query("select 1 from whatsapp_messages")).rows.length, 0);
  await act(owner, { do: "chats", ids: (await state()).chats.filter((c) => c.name !== "Papa").map((c) => c.id) }, Date.now(), db); await s.round(); await s.round(); assert.deepEqual((await pg.query("select body from whatsapp_messages")).rows, [{ body: "4 lehenga book karo" }], "what waited is kept for chosen chats only");
  const sum = Buffer.alloc(32, 5), post = wa(GROUP_CHAT, "", { key: { fromMe: true }, message: { imageMessage: { caption: "Blue saree", fileSha256: sum } } });
  await p.emit("messages", { messages: [post, wa(GROUP_CHAT, "", { key: { participant: `${MEERA}@s.whatsapp.net` }, name: "Meera", message: { extendedTextMessage: { text: "price?", contextInfo: { stanzaId: post.key.id, participant: "919000000000@s.whatsapp.net" } } } }), wa(FRIEND, "SECRET lunch")] }); await s.round();
  const d = (await state()).designs[0]; assert.deepEqual([d.name, d.asked, d.mine[0].phone, Boolean(d.photo)], ["Blue saree", 1, MEERA, true]); assert.doesNotMatch(JSON.stringify(await Promise.all(["whatsapp_chats", "whatsapp_messages", "whatsapp_asks"].map(async (x) => (await pg.query(`select * from ${x}`)).rows))), /SECRET/);
  // Nothing readable is left on that computer, and nothing private is logged.
  const disk = (readdirSync(home, { recursive: true, withFileTypes: true }) as any[]).filter((f) => f.isFile()).map((f) => readFileSync(join(f.parentPath, f.name)).toString("latin1")).join(""); assert.ok(disk.length); assert.doesNotMatch(disk, /SECRET|Meera|9198000|saree/); assert.doesNotMatch(lines.join(), /SECRET|Meera|9198000|9190000/);
  // The program restarts: nobody types a code again. Then the phone removes it.
  s.stop(); s = run(); const count = p.sockets.length; await s.round(); assert.equal(p.sockets.length, count + 1); await p.emit("connection", { connection: "open" }); assert.equal(p.w.asked.length, 1);
  await p.emit("connection", { connection: "close", lastDisconnect: { error: { output: { statusCode: 401 } } } }); let now = await state(); assert.equal(now.linked, false); assert.match(now.link.trouble!, /was disconnected/); assert.equal(now.chats.filter((c) => c.chosen).length, 2, "the chosen chats are remembered for the next time");
  // Linked again, then a refusal by WhatsApp is never retried, and the person has to wait.
  await s.round(); await act(owner, { do: "link", phone: "90000 00000" }, Date.now(), db); await s.round(); await p.emit("connection", { qr: "1" }); await p.emit("connection", { connection: "open" }); await p.emit("connection", { connection: "close", lastDisconnect: { error: { output: { statusCode: 403 } } } }); const tries = p.sockets.length; await s.round(); await s.round(); assert.equal(p.sockets.length, tries); await assert.rejects(act(owner, { do: "link", phone: "90000 00000" }, Date.now(), db), /refused to connect/);
  await act(owner, { do: "link", phone: "90000 00000" }, Date.now() + 8 * 86_400_000, db); await s.round(); await p.emit("connection", { qr: "1" }); await p.emit("connection", { connection: "open" }); await act(owner, { do: "stop" }, Date.now(), db); await s.round(); assert.equal(p.w.unlinked, 1); assert.equal(existsSync(join(home, "links", LINK)), false); await pg.close();
});

test("another phone than the one typed is unlinked, and nothing of it is kept", async (t) => {
  process.env.THREADFLO_WHATSAPP_PART = SHOP; const { pg, db } = await shop(), p = phone(), home = mkdtempSync(join(tmpdir(), "link-")); t.after(() => rmSync(home, { recursive: true, force: true })); await pg.exec("update whatsapp_links set status = 'off'"); await setHired(owner, "whatsapp", true, Date.now(), db); await act(owner, { do: "link", phone: "90000 00000" }, Date.now(), db);
  const s = service({ home, key: Buffer.alloc(32, 7), ask: (b: object) => linker(b, { db, shops: [SHOP] }), whatsapp: p.whatsapp }); await s.round(); await p.emit("connection", { qr: "1" }); p.w.self = "919111111111"; await p.emit("history", { contacts: [], chats: [], messages: [wa(MEERA, "x")] }); await p.emit("connection", { connection: "open" });
  assert.equal(p.w.unlinked, 1); const now = await readState(owner, Date.now(), db); assert.match(now.link.trouble!, /different phone/); assert.equal(now.chats.length, 0); s.stop(); await pg.close();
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
test("in a group, a record is about one person, and the group's own chatter stays quiet", () => {
  const room: Chat = { ...chat, name: "Resellers", phone: null }, by = (k: number, who: string, who_phone: string | null, body: string | null, kind: Message["kind"] = "text"): Message => ({ ...msg(k, false, body, kind), who, who_phone });
  const fresh = [by(1, "Meera Shah", MEERA, "4 maroon book karo"), by(2, "Anita", FRIEND, "green hai?"), msg(3, true, "green nahi hai"), by(4, "Anita", FRIEND, null, "photo")];
  const r = accept({ items: [made("order", ["m1"], { what: "4 maroon" }), made("order", ["m1", "m2"]), made("asked_for", ["m2", "m3"], { product: "green lehenga" }), made("answer", ["m1"], { what: "if 4 are kept" }), made("job", ["m3"])] }, room, fresh, []);
  assert.deepEqual(r.items.map((i) => [i.kind, i.person, i.phone, i.role ?? null]), [["order", "Meera Shah", MEERA, "buyer"], ["answer", "Meera Shah", MEERA, null], ["job", "Resellers", null, "karigar"]]); assert.match(r.items[0].data.title, /^Order for Meera: 4 maroon$/);
  assert.deepEqual([r.asks[0].person, r.asks[0].phone, r.role, r.answered], ["Anita", FRIEND, null, null]); assert.match(prompt(fresh, []), /THEM1: 4 maroon[\s\S]*THEM2: green hai[\s\S]*ME: green nahi/); assert.doesNotMatch(prompt(fresh, []), /Meera|Anita|98000/);
});
test("a promised day is only read when it is plain", () => {
  const at = "2027-01-02T20:00:00Z"; // already 3 January, a Sunday, in the shop
  for (const [w, d] of [["kal", "2027-01-04"], ["parso", "2027-01-05"], ["day after tomorrow", "2027-01-05"], ["aaj", "2027-01-03"], ["Friday", "2027-01-08"], ["Sunday", "2027-01-10"], ["in 3 days", "2027-01-06"], ["4-5 din", null], ["soon", null], [null, null]] as const) assert.equal(dayFrom(w, at), d, String(w));
});

test("WhatsApp alone, with every other area off: from a message to an approved record", async () => {
  process.env.THREADFLO_WHATSAPP_PART = SHOP; const { pg, db, log } = await shop(), now = (AT + 3600) * 1000, take = (...messages: Sent[]) => linker({ do: "take", link: LINK, chats: list([MEERA, null], [RAMESH, null]), messages }, { db, shops: [SHOP] }), text = (chat: string, body: string) => sent(chat, body), voice = (chat: string) => sent(chat, null, { kind: "voice" }), echo = (chat: string, body: string) => sent(chat, body, { me: true });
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
