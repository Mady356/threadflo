// npm run test:picks. The real SQL and the real Supabase client, on an in-process Postgres. Every name is made up.
import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { addDays, ALPHABET, callHer, CODE, codeFrom, comeMessage, comingProblem, comingWords, indiaDay, indiaHour, isDay, rowWords, sendMessage, shopFrom, stateOf, whatsappLink, type PicksRow } from "../../lib/picks/model";
import { picksOn } from "../../lib/picks/release";
import { answerPicks, listPicks, offerPicks, picksPage, picksPhoto, readPicks, sendPicks, setPicksShop, stopPicks } from "../../lib/server/picks";
import type { OperationalActor } from "../../lib/server/operational/authz";
import { middleware } from "../../middleware";
import { serve, type Stand } from "./rest";
import { ADITI, BARE, CODED, DESIGN, FLOOR, GROUP, HELPER, id, KARIGAR, KURTA, LEHENGA, MAIN, OTHER, OWNER, RED, SAREE, SECOND, SELLER, shop, SHOP, STRANGER, TEXTILES } from "./shop";

const actor = (userId: string, role: OperationalActor["role"]): OperationalActor => ({ userId, businessId: SHOP, businessGroupId: GROUP, role, isDemo: false }), owner = actor(OWNER, "owner"), seller = actor(SELLER, "sales"), helper = actor(HELPER, "sales"), branch = { id: MAIN, name: "Kesar Lane" };
const DETAILS = { name: "Kesar Lane", whatsapp: "+91 98000 00001", address: "12 Kesar Lane, Kolkata" }, code = (link: string) => link.split("/p/")[1];
const client = (s: Stand): any => createClient("http://picks.test", "service", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: (input, init) => serve(s, new Request(input as string, init)) } });
async function open() { process.env.THREADFLO_PICKS = SHOP; const s = await shop(), db = client(s); await setPicksShop(owner, branch, DETAILS, db); return { s, db, sql: s.sql }; }
let next = 900; const send = (db: any, who = seller, more: Record<string, unknown> = {}) => sendPicks(who, branch, { id: id(next++), location: FLOOR, customer: ADITI, items: [LEHENGA, SAREE, DESIGN], prices: true, video: true, ...more }, db);
const refuses = (work: Promise<unknown>, status: number, words: RegExp) => assert.rejects(work, (e: any) => { assert.equal(e.status, status, e.message); assert.match(e.message, words); return true; });

test("off for everyone unless a business is named", () => {
  assert.equal(picksOn(SHOP, undefined), false); assert.equal(picksOn(SHOP, "all"), false); assert.equal(picksOn("", ""), false); assert.equal(picksOn(SHOP, ` ${OTHER}, ${SHOP.toUpperCase()} `), true);
});

test("a link cannot be guessed or misread", () => {
  assert.equal(ALPHABET.length, 31); assert.doesNotMatch(ALPHABET, /[ilo01]/); const codes = new Set(Array.from({ length: 500 }, () => codeFrom(crypto.getRandomValues(new Uint8Array(64))))); assert.equal(codes.size, 500); for (const c of codes) assert.match(c, CODE);
  assert.equal(codeFrom(new Uint8Array(64).fill(255)), "", "a byte that would favour some letters is not used");
});

test("days are Indian days, wherever the phone is", () => {
  assert.equal(indiaDay(new Date("2026-12-26T18:29:00Z")), "2026-12-26"); assert.equal(indiaDay(new Date("2026-12-26T18:30:00Z")), "2026-12-27"); assert.equal(indiaHour(new Date("2026-12-26T18:30:00Z")), 0); assert.equal(addDays("2026-12-31", 1), "2027-01-01"); assert.ok(!isDay("2026-02-30")); assert.ok(!isDay("26/12/2026"));
  const today = "2026-12-26"; for (const [c, words, says] of [[{ day: today, part: "evening" }, "Coming this evening", " this evening"], [{ day: "2026-12-27", part: "afternoon" }, "Coming Sunday afternoon", " on Sunday afternoon"], [{ day: "2027-01-02", part: "morning" }, "Coming 2 January, morning", " on 2 January, in the morning"], [{ day: null, part: "later" }, "Coming soon", ""], [{ day: "2026-12-25", part: "morning" }, "", null]] as const) {
    assert.equal(comingWords(c, today), words); if (says !== null) assert.equal(comeMessage("Kesar Lane", c, today, "L"), `Hello Kesar Lane, we would like to come${says} to see the pieces you sent. L`);
  }
  for (const bad of [{ day: "2026-12-25", part: "morning" }, { day: "2027-06-01", part: "morning" }, { day: null, part: "morning" }, { day: today, part: "later" }, { day: today, part: "midnight" }, { day: "soon", part: "morning" }]) assert.notEqual(comingProblem(bad as any, today), "", JSON.stringify(bad)); assert.equal(comingProblem({ day: today, part: "morning" }, today), "");
});

test("the messages are ones a shop would send", () => {
  assert.deepEqual(["Aditi Sharma", "Mrs Sharma", "Dr. Sen", "Meera Textiles", "Walk-in", "R. Gupta", "", "नेहा वर्मा", "Mrs"].map(callHer), ["Aditi ji", "Mrs Sharma ji", "Dr. Sen ji", "", "", "", "", "नेहा ji", ""]);
  assert.equal(sendMessage("Aditi Sharma", 3, "L"), "Namaste Aditi ji, yeh rahe aapki pasand ke 3 pieces: L"); assert.equal(sendMessage("Meera Textiles", 1, "L"), "Namaste, yeh raha aapki pasand ka piece: L");
  assert.equal(whatsappLink("+91 98000 12345", "a b&c"), "https://wa.me/919800012345?text=a%20b%26c"); assert.equal(whatsappLink("", "hi"), "https://wa.me/?text=hi"); assert.equal(whatsappLink("not a number"), "https://wa.me/");
  assert.deepEqual(shopFrom({ ...DETAILS, name: " Kesar\n Lane <b>" }), { name: "Kesar Lane b", whatsapp: "9800000001", address: DETAILS.address }); for (const [bad, why] of [[{ ...DETAILS, name: "" }, /name/], [{ ...DETAILS, whatsapp: "12345" }, /10-digit/], [{ ...DETAILS, address: "" }, /address/], [null, /name/]] as const) assert.match(String(shopFrom(bad)), why);
  assert.deepEqual([[1, 0], [0, 2], [0, 0]].map(([a, b]) => stateOf(a, b)), ["here", "elsewhere", "gone"]);
  const row: PicksRow = { id: "x", customer: "A", pieces: 3, hearts: 0, opened: null, coming: null, sent: "" }, at = "2026-12-26"; assert.equal(rowWords(row, at), "Not opened yet · 3 pieces"); assert.equal(rowWords({ ...row, pieces: 1, opened: "2026-12-25T10:00:00Z" }, at), "Opened yesterday · 1 piece"); assert.equal(rowWords({ ...row, opened: "2026-12-26T01:00:00Z", coming: { day: "2026-12-27", part: "afternoon" } }, at), "Coming Sunday afternoon · 3 pieces"); assert.equal(rowWords({ ...row, opened: "2026-12-26T01:00:00Z", coming: { day: "2026-12-20", part: "morning" } }, at), "Opened today · 3 pieces");
});

test("staff see the pieces as she will read them, and only an owner writes the shop's details", async () => {
  process.env.THREADFLO_PICKS = SHOP; const s = await shop(), db = client(s), first = await offerPicks(owner, branch, FLOOR, [LEHENGA, KURTA, DESIGN, CODED, BARE], db);
  assert.equal(first.shop, null); assert.equal(first.canSetShop, true); assert.deepEqual(first.suggest, { name: "Kesar Lane", address: "" }, "no business details screen in this database, so the branch's name");
  assert.deepEqual(first.items.map((i) => [i.name, i.price, i.from, i.here, i.elsewhere, Boolean(i.photo)]), [["Maroon silk lehenga set", 12500, false, 1, 0, true], ["Ivory cotton kurta", 2200, false, 0, 2, true], ["Bandhani dupatta", 1450, true, 3, 1, true], ["Piece 4", 900, false, 2, 0, true], ["Blue cotton stole", 700, false, 5, 0, false]], "a design counts its colours, a code or a supplier's name is never read out, and pieces with a karigar are not ours to show");
  await refuses(setPicksShop(seller, branch, DETAILS, db), 403, /owner or admin/); await refuses(send(db), 409, /owner or admin/); await refuses(setPicksShop(owner, branch, { ...DETAILS, whatsapp: "1" }, db), 400, /10-digit/);
  await setPicksShop(owner, branch, DETAILS, db); const again = await offerPicks(seller, branch, FLOOR, [LEHENGA], db); assert.deepEqual(again.shop, { name: "Kesar Lane", whatsapp: "9800000001", address: "12 Kesar Lane, Kolkata" }); assert.equal(again.canSetShop, false);
  await refuses(offerPicks(seller, branch, FLOOR, [], db), 400, /1 to 12/); await refuses(offerPicks(seller, branch, FLOOR, Array.from({ length: 13 }, (_, i) => id(i + 1)), db), 400, /1 to 12/); await refuses(offerPicks(seller, branch, FLOOR, ["x' or 1=1"], db), 400, /1 to 12/);
});

test("her page has the pieces, and nothing about her, the counts, the codes or the costs", async () => {
  const { db, s } = await open(), made = await send(db, seller, { items: [LEHENGA, KURTA, DESIGN, CODED, BARE] }); assert.match(made.link, /^https:\/\/threadflo\.in\/p\/[a-hjkmnp-z2-9]{12}$/); assert.deepEqual([made.customer, made.phone, made.pieces], ["Aditi Sharma", "9800012345", 4], "the one with no photo is left out");
  const page = await picksPage(code(made.link), db); assert.ok(page && !page.closed); assert.deepEqual(page.items.map((i) => [i.n, i.name, i.price, i.state, i.hearts]), [[1, "Maroon silk lehenga set", "₹12,500", "here", 0], [2, "Ivory cotton kurta", "₹2,200", "elsewhere", 0], [3, "Bandhani dupatta", "From ₹1,450", "here", 0], [4, "Piece 4", "₹900", "here", 0]]);
  assert.deepEqual(Object.keys(page).sort(), ["closed", "code", "coming", "items", "shop", "today", "video"]); assert.deepEqual(Object.keys(page.items[0]).sort(), ["hearts", "n", "name", "photo", "price", "state"]);
  const all = JSON.stringify(page); assert.doesNotMatch(all, /Aditi|Sharma|98000 ?12345|SECRET|KL\/2231|Kalpana|666|00000000-0000|Store room|karigar/i); assert.ok(!s.log.some((q) => /cost_price|internal_code/.test(q)), "costs and codes are never even asked for");
  const quiet = await picksPage(code((await send(db, seller, { prices: false, video: false })).link), db); assert.ok(quiet && !quiet.closed && !quiet.video && quiet.items.every((i) => i.price === "")); assert.doesNotMatch(JSON.stringify(quiet), /₹|12,?500/);
});

test("hearts add up from many phones at once, and only the shop reads the totals", async () => {
  const { db, sql } = await open(), made = await send(db), c = code(made.link); await Promise.all([1, 1, 1, 3, 3, 2].map((n) => answerPicks(c, { do: "heart", n, on: true }, db))); await answerPicks(c, { do: "heart", n: 2, on: false }, db); for (let i = 0; i < 3; i++) await answerPicks(c, { do: "heart", n: 2, on: false }, db); await answerPicks(c, { do: "open" }, db); await answerPicks(c, { do: "open" }, db);
  const seen = await readPicks(seller, branch, made.id, db); assert.deepEqual(seen.items.map((i) => [i.name, i.hearts, i.here, i.elsewhere]), [["Maroon silk lehenga set", 3, 1, 0], ["Bandhani dupatta", 2, 3, 1], ["Green organza saree", 0, 1, 0]], "most liked first, never below none"); assert.deepEqual([seen.hearts, seen.opens, seen.pieces, seen.phone, seen.closed], [5, 2, 3, "9800012345", false]);
  await sql("update picks_items set hearts = 99 where position = 1"); await sql("update picks_links set opens = 9999"); assert.ok(await answerPicks(c, { do: "heart", n: 1, on: true }, db)); assert.ok(await answerPicks(c, { do: "open" }, db)); assert.deepEqual((await sql("select hearts from picks_items where position = 1"))[0].hearts, 99);
  assert.equal(await answerPicks(c, { do: "heart", n: 9, on: true }, db), false, "no such piece"); for (const bad of [{ do: "heart", n: 0, on: true }, { do: "heart", n: 1.5, on: true }, { do: "heart", n: 1, on: "yes" }, { do: "price", n: 1 }, {}]) await refuses(answerPicks(c, bad as any, db), 400, /not (here|possible)/);
  assert.deepEqual((await sql("select column_name from information_schema.columns where table_name in ('picks_links','picks_items') and column_name ~ '(ip|agent|device|phone|session|visitor)$'")), [], "there is nowhere to keep who tapped");
  const ours = ["id", "code", "business_id", "entity_id", "location_id", "customer_id", "prices", "video", "stopped_at", "expires_at", "created_by", "created_at", "link_id", "position", "product_id", "name"], columns = (await sql("select distinct column_name from information_schema.columns where table_name in ('picks_links','picks_items') order by 1")).map((r) => r.column_name as string);
  assert.deepEqual(columns.filter((c) => !ours.includes(c)), ["coming_at", "coming_on", "coming_part", "hearts", "last_opened_at", "opens"], "the privacy page says this is all that is kept about her visit (app/legal/privacy): change both together");
});

test("the shop is told the day the page was last opened, and a heart alone is not an open", async () => {
  const { db } = await open(), c = code((await send(db)).link), opened = async () => (await listPicks(seller, branch, db))[0].opened; assert.equal(await opened(), null);
  await answerPicks(c, { do: "heart", n: 1, on: true }, db); assert.equal(await opened(), null); await answerPicks(c, { do: "open" }, db); assert.ok(Math.abs(Date.now() - Date.parse((await opened())!)) < 60_000);
});

test("choosing a day", async () => {
  const { db } = await open(), made = await send(db), c = code(made.link), day = addDays(indiaDay(new Date()), 1); assert.ok(await answerPicks(c, { do: "coming", day, part: "afternoon" }, db)); const page = await picksPage(c, db); assert.ok(page && !page.closed); assert.deepEqual(page.coming, { day, part: "afternoon" }); const seen = await readPicks(owner, branch, made.id, db); assert.deepEqual(seen.coming, { day, part: "afternoon" }); assert.ok(seen.comingSaid);
  assert.ok(await answerPicks(c, { do: "coming", day: null, part: "later" }, db)); assert.deepEqual((await readPicks(owner, branch, made.id, db)).coming, { day: null, part: "later" }); await refuses(answerPicks(c, { do: "coming", day: addDays(day, -5), part: "morning" }, db), 400, /from today/); await refuses(answerPicks(c, { do: "coming", day: "2026-13-45", part: "morning" }, db), 400, /from today/);
});

test("a piece that sells says Gone, and one moved away asks her to check first", async () => {
  const { db, sql } = await open(), c = code((await send(db)).link), state = async () => { const p = await picksPage(c, db); return p && !p.closed ? p.items.map((i) => [i.state, i.price]) : null; };
  await sql("update inventory_units set status = 'sold' where product_id = $1", [SAREE]); await sql("update inventory_units set location_id = $2 where product_id = $1", [LEHENGA, id(12)]); assert.deepEqual(await state(), [["elsewhere", "₹12,500"], ["gone", ""], ["here", "From ₹1,450"]]);
  await sql("update products set status = 'archived' where id = $1", [LEHENGA]); await sql("delete from inventory_units where product_id = $1", [RED]); const [gone] = (await state())!; assert.deepEqual(gone, ["gone", ""]);
});

test("with no shop switched on, the public address never asks the database", async () => {
  const { s, db } = await open(), c = code((await send(db)).link), asked = s.log.length; for (const setting of [undefined, "", " , "]) { if (setting === undefined) delete process.env.THREADFLO_PICKS; else process.env.THREADFLO_PICKS = setting; assert.equal(await picksPage(c, db), null); assert.equal(await picksPhoto(c, 1, "00000000", db), null); assert.equal(await answerPicks(c, { do: "open" }, db), false); }
  assert.equal(s.log.length, asked);
});

test("a page closes when it is stopped, old, switched off or the branch is closed, and then says only whose it was", async () => {
  const { db, sql } = await open(), made = await send(db), c = code(made.link), shut = async (why: string) => { assert.deepEqual(await picksPage(c, db), { closed: true, shop: { name: "Kesar Lane", whatsapp: "9800000001" } }, why); assert.equal(await answerPicks(c, { do: "heart", n: 1, on: true }, db), false, why); assert.equal(await answerPicks(c, { do: "coming", day: indiaDay(new Date()), part: "evening" }, db), false, why); };
  const photo = (await picksPage(c, db) as any).items[0].photo as string, [, n, version] = /\/(\d+)-([0-9a-f]{8})\.jpg$/.exec(photo)!; assert.ok(await picksPhoto(c, Number(n), version, db));
  process.env.THREADFLO_PICKS = OTHER; await shut("switched off"); process.env.THREADFLO_PICKS = SHOP; await sql("update company_entities set is_active = false where id = $1", [MAIN]); await shut("closed branch"); await sql("update company_entities set is_active = true"); await sql("update picks_links set expires_at = now() - interval '1 minute'"); await shut("old"); assert.equal(await picksPhoto(c, Number(n), version, db), null); await sql("update picks_links set expires_at = now() + interval '1 day'");
  assert.equal((await picksPage(c, db))?.closed, false); await stopPicks(seller, branch, made.id, db); await shut("stopped"); assert.equal(await picksPhoto(c, Number(n), version, db), null, "its photos stop too"); assert.equal((await readPicks(seller, branch, made.id, db)).closed, true); assert.deepEqual(await listPicks(owner, branch, db), []);
  for (const none of ["aaaaaaaaaaaa", "AAAAAAAAAAAA", "", "x' or 1=1 --", `${c}x`]) assert.equal(await picksPage(none, db), null);
});

test("sending twice makes one page, and only what the shop has can be sent", async () => {
  const { db, sql } = await open(), one = id(990), a = await send(db, seller, { id: one }), b = await send(db, seller, { id: one }); assert.deepEqual(a, b); assert.equal((await sql("select count(*)::int n from picks_items"))[0].n, 3); await refuses(send(db, helper, { id: one }), 409, /again/); await refuses(send(db, seller, { id: one, customer: TEXTILES }), 409, /again/);
  await refuses(send(db, seller, { customer: STRANGER }), 400, /customer/); await refuses(send(db, seller, { customer: undefined }), 400, /customer/); await refuses(send(db, seller, { location: KARIGAR }), 400, /selling from/); await refuses(send(db, seller, { items: [BARE] }), 409, /photo/); await refuses(send(db, seller, { items: [id(4444)] }), 409, /photo/); await refuses(sendPicks(seller, { id: SECOND, name: "Second" }, { id: id(991), location: FLOOR, customer: ADITI, items: [LEHENGA] }, db), 400, /selling from/);
  await sql("update picks_links set expires_at = now() - interval '61 days', created_at = now() - interval '91 days'"); await send(db); assert.equal((await sql("select count(*)::int n from picks_links"))[0].n, 1, "a page that closed two months ago is deleted, with its customer and day");
});

test("a salesperson sees their own, a manager sees the branch, and another business sees nothing", async () => {
  const { db } = await open(), mine = await send(db), theirs = await send(db, helper, { customer: TEXTILES }); assert.deepEqual((await listPicks(seller, branch, db)).map((p) => p.id), [mine.id]); assert.deepEqual((await listPicks(actor(id(77), "manager"), branch, db)).map((p) => p.customer).sort(), ["Aditi Sharma", "Meera Textiles"]);
  await refuses(readPicks(seller, branch, theirs.id, db), 404, /not here/); await refuses(stopPicks(seller, branch, theirs.id, db), 404, /not here/); await refuses(readPicks(owner, { id: SECOND, name: "x" }, mine.id, db), 404, /not here/); await refuses(readPicks({ ...owner, businessId: OTHER }, branch, mine.id, db), 404, /not here/); await refuses(readPicks(owner, branch, "nonsense", db), 404, /not here/); assert.equal((await readPicks(owner, branch, theirs.id, db)).customer, "Meera Textiles");
});

test("a photo carries nothing the phone wrote, and only the right address opens it", async () => {
  const { db, s } = await open(), c = code((await send(db)).link), page = await picksPage(c, db); assert.ok(page && !page.closed); const original = [...s.files.values()][0]; assert.ok((await sharp(original).metadata()).exif, "the shop's own photo has them");
  for (const i of page.items) { const [, n, version] = /^\/p\/[a-hjkmnp-z2-9]{12}\/(\d+)-([0-9a-f]{8})\.jpg$/.exec(i.photo!)!, bytes = await picksPhoto(c, Number(n), version, db), about = await sharp(bytes!).metadata(); assert.equal(about.format, "jpeg"); assert.ok(!about.exif); assert.ok(!bytes!.includes("SECRET")); }
  assert.equal(await picksPhoto(c, 1, "00000000", db), null); assert.equal(await picksPhoto(c, 11, "00000000", db), null); s.files.clear(); const [, version] = /-([0-9a-f]{8})/.exec(page.items[0].photo!)!; await refuses(picksPhoto(c, 1, version, db), 503, /later/);
});

test("nobody reaches the tables without the server, and a bad read is never a closed page", async () => {
  const { db, s, sql } = await open(), c = code((await send(db)).link); s.fail = "picks_items"; await refuses(picksPage(c, db) as Promise<unknown>, 503, /again/i); s.fail = "";
  for (const role of ["anon", "authenticated"]) { await s.pg.exec(`reset role; set role ${role}`); for (const q of ["select * from picks_links", "select * from picks_items", "select * from picks_shops", `select picks_answer('${c}', 'open')`, "update picks_items set hearts = 9"]) await assert.rejects(sql(q), /permission denied/, `${role}: ${q}`); } await s.pg.exec("reset role; set role service_role");
});

test("only the page, its photos and its taps open without signing in", async () => {
  const c = "abcdefghjkmn", ask = (path: string, method = "GET", host = "app.threadflo.in") => middleware(new NextRequest(`https://${host}${path}`, { method, headers: { host } })), through = async (...a: Parameters<typeof ask>) => (await ask(...a)).headers.get("x-middleware-next") === "1";
  for (const host of ["app.threadflo.in", "threadflo.in", "www.threadflo.in"]) { assert.ok(await through(`/p/${c}`, "GET", host), host); assert.ok(await through(`/p/${c}/1-0a1b2c3d.jpg`, "GET", host), host); assert.ok(await through(`/api/picks/${c}`, "POST", host), host); }
  for (const [path, method] of [[`/p/${c}`, "POST"], ["/p/short", "GET"], [`/p/${c}/../../sales`, "GET"], [`/p/${c}/all.jpg`, "GET"], [`/api/picks/${c}`, "GET"], ["/api/picks/x", "POST"], ["/api/sales/picks", "GET"], ["/api/sales/picks", "POST"], ["/sales/picks", "GET"]] as const) assert.ok(!(await through(path, method)), `${method} ${path}`);
  const page = await ask(`/p/${c}`); assert.equal(page.headers.get("x-robots-tag"), "noindex, nofollow"); assert.equal(page.headers.get("cache-control"), "private, no-store"); assert.equal(page.headers.get("referrer-policy"), "same-origin");
});
