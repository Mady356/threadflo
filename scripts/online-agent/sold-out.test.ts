// Sold out pieces: the rules, the real migration in an in-process Postgres, and both addresses, with a made-up shop and a stand-in for Shopify.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { ASK, factRows, isBySize, itemLine, KEEP_DAYS, madeHere, messageFor, named, shopperPhone, wanted, type Facts, type Row } from "../../lib/online-agent/asks";
import { askFor, askHash, cleanAsks, factsFor, forgetAsks, giveUp, itemAsked, markMessaged, planFor, setSoldOut, soldOutBrief, soldOutCard, soldOutState, takeBack, tapped } from "../../lib/online-agent/asks-server";
import { NotRight } from "../../lib/online-agent/rules";
import { Refused } from "../../lib/online-agent/server";
import { hosted, pgClient } from "./pg-client";

const SHOP = "00000000-0000-4000-8000-000000000001", OTHER = "00000000-0000-4000-8000-000000000002", STORE = "kesar-lane.myshopify.com", HOST = "kesarlane.example", DAY = 86_400_000;
const ITEM = "10000000-0000-4000-8000-000000000001", XL_ITEM = "10000000-0000-4000-8000-000000000002", BRANCH = "20000000-0000-4000-8000-000000000001";
/** The parts of the app this reads. The real ones come from hundreds of earlier migrations; docs/agents/sold-out-pieces.md says how it was tried on those. */
const APP = `create table business_groups(id uuid primary key, auth_business_id uuid);
  create table products(id uuid primary key, business_group_id uuid, current_entity_id uuid, parent_product_id uuid, color text, metadata jsonb default '{}');
  create table channel_variant_observations(business_id uuid, provider text, provider_account_id text, external_variant_id text, external_product_id text, options jsonb, fingerprint text, deleted_at timestamptz);
  create table channel_variant_mappings(business_id uuid, provider text, provider_account_id text, external_variant_id text, decision text, product_id uuid, decided_fingerprint text);
  create table inventory_locations(id uuid primary key, location_type text);
  create table production_jobs(id uuid primary key default gen_random_uuid(), business_group_id uuid, company_entity_id uuid, workspace jsonb);
  create table external_parties(id uuid primary key, name text); create table purchase_entries(id uuid primary key, business_group_id uuid, supplier_id uuid, status text, invoice_date date); create table purchase_line_items(purchase_entry_id uuid, product_id uuid, quantity numeric);
  create table stock(product_id uuid, location_id uuid, status text, quantity numeric, metadata jsonb default '{}'); create table plans(document jsonb, progress jsonb);
  create function sales_catalogue_stock_summary(p_group uuid, p_products uuid[]) returns jsonb language sql as $$ select coalesce(jsonb_agg(to_jsonb(s)), '[]') from public.stock s where s.product_id = any(p_products) $$;
  create function production_order_progress_page(p_business uuid, p_group uuid, p_entity uuid, p_id uuid default null, p_query text default '', p_state text default 'active', p_offset integer default 0) returns table(document jsonb, progress jsonb) language sql as $$ select p.document, p.progress from public.plans p where strpos(p.document::text, p_query) > 0 $$;
  insert into business_groups values ('${SHOP}', '${SHOP}'); insert into products values ('${ITEM}', '${SHOP}', '${BRANCH}', null, null, '{}'), ('${XL_ITEM}', '${SHOP}', '${BRANCH}', '${ITEM}', 'Maroon', '{"size":"XL"}');`;
type Size = { id: string; title: string; on: boolean; left?: number | null; options?: string[]; product?: { id: string; title: string; handle: string; only?: boolean } };
const LEHENGA = { id: "900", title: "Maroon Silk Lehenga Set", handle: "maroon-lehenga" }, CAP = { id: "950", title: "Classic Cap, Navy", handle: "classic-cap", only: true }, POOKIE = { id: "960", title: "Pookie Cap", handle: "pookie" };
async function rig({ on = SHOP, live = true } = {}) {
  process.env.THREADFLO_ONLINE_AGENT = on;
  const pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create role service_role; create table businesses(id uuid primary key);
    create table provider_connections(business_id uuid not null references businesses(id) on delete cascade, provider text not null, account_id text not null, account_name text, granted_scope text[] not null default '{read_products}', primary key (business_id, provider));
    insert into businesses values ('${SHOP}'), ('${OTHER}'); insert into provider_connections values ('${SHOP}', 'shopify', '${STORE}', 'Kesar Lane'), ('${OTHER}', 'shopify', 'other-shop.myshopify.com', 'Other'); ${APP}`);
  await pg.exec(readFileSync("supabase/migrations/20261226210000_sold_out_pieces.sql", "utf8"));
  const db = pgClient(pg), rows = async (sql: string) => (await pg.query<any>(sql)).rows, asked: string[][] = [];
  const store: Record<string, Size> = { 11: { id: "11", title: "XL", on: false, left: 0, options: ["Size"], product: LEHENGA }, 12: { id: "12", title: "S", on: false, left: 0, options: ["Size"], product: LEHENGA }, 21: { id: "21", title: "Default Title", on: false, left: 0, options: ["Title"], product: CAP }, 31: { id: "31", title: "Non custom", on: false, left: 0, options: ["Type"], product: POOKIE } };
  const shopify = { down: false, shop: STORE };
  const read: any = async () => ({ shop: shopify.shop, name: "Kesar Lane", scopes: ["read_products"], query: async (text: string, { ids }: { ids?: string[] } = {}) => {
    if (shopify.down) throw Error("Shopify could not be read (503)");
    if (/ThreadfloAgentStore/.test(text)) return { shop: { myshopifyDomain: shopify.shop, primaryDomain: { host: HOST }, domainsPaginated: { nodes: [{ host: shopify.shop }] } } };
    asked.push(ids!); return { nodes: ids!.map((id) => { const v = store[id.split("/").pop()!]; return v ? { id, title: v.title, availableForSale: v.on, inventoryQuantity: v.left ?? null, selectedOptions: v.options!.map((name) => ({ name })), product: { id: `gid://shopify/Product/${v.product!.id}`, title: v.product!.title, handle: v.product!.handle, hasOnlyDefaultVariant: Boolean(v.product!.only) } } : null; }) };
  } });
  if (live) await setSoldOut(SHOP, true, db, read);
  const here = (variant = "11", more: object = {}) => ({ shop: STORE, variant, host: HOST, ip: "203.0.113.7", ...more });
  const state = (now = Date.now()) => soldOutState(SHOP, now, db, read), tap = async (variant: string, n: number, open = false) => { for (let i = 0; i < n; i++) await tapped(here(variant), open, db); };
  const match = async (variant: string, product: string, item: string, options: object = { size: "XL" }) => { await pg.query("insert into channel_variant_observations values ($1,'shopify',$2,$3,$4,$5,'f1',null)", [SHOP, STORE, `gid://shopify/ProductVariant/${variant}`, `gid://shopify/Product/${product}`, options]); await pg.query("insert into channel_variant_mappings values ($1,'shopify',$2,$3,'confirmed',$4,'f1')", [SHOP, STORE, `gid://shopify/ProductVariant/${variant}`, item]); };
  return { pg, db, rows, read, store, shopify, asked, here, state, tap, match };
}
const refused = (code: string) => (e: unknown) => e instanceof Refused && e.code === code;

test("the words: a size that was picked is named, a page that was only opened names none, and each choice reads right", () => {
  const row = (o: Partial<Row> = {}): Row => ({ variant: "1", product: "9", handle: "x", title: "Maroon Silk Lehenga Set", choice: "XL", bySize: true, onSale: false, pieces: 0, missing: false, readAt: null, stopped: false, whole: false, week: 23, opens: 0, asks: [], ...o }), ask = (n: number, done = 0) => Array.from({ length: n }, (_, i) => ({ id: String(i), phone: "919800000001", askedAt: "2026-12-21T06:00:00Z", messagedAt: i < done ? "2026-12-22T06:00:00Z" : null })), line = (...o: Partial<Row>[]) => itemLine(o.map(row));
  assert.equal(line({ asks: ask(4) }), "4 waiting for XL · tapped 23 times this week"); assert.equal(line({ asks: ask(4, 1), week: 1 }), "3 waiting for XL"); assert.equal(line({}), "XL tapped 23 times this week"); assert.equal(line({ asks: ask(4) }, { choice: "S", asks: ask(2), week: 8 }), "6 waiting for XL and S · tapped 31 times this week");
  // It comes one way only, so its page is opened and nothing is picked.
  assert.equal(line({ choice: "", asks: ask(1), week: 0, opens: 1200 }), "1 waiting · opened 1,200 times this week"); assert.equal(line({ choice: "", week: 0, opens: 23 }), "Opened 23 times this week");
  // Every size is sold out, so the page opens on S. That does not mean anybody wanted S.
  assert.equal(line({ choice: "S", week: 0, opens: 40 }), "Opened 40 times this week"); assert.equal(line({ choice: "S", week: 1, opens: 40 }), "Opened 40 times this week"); assert.equal(line({ choice: "S", week: 0, opens: 40 }, {}), "XL tapped 23 times this week"); assert.equal(line({ choice: "S", week: 0, opens: 40, asks: ask(2) }), "2 waiting for S · opened 40 times this week");
  // Back on the store: that is what the owner needs to know, for as long as somebody is waiting.
  assert.equal(line({ asks: ask(4), onSale: true }), "4 waiting for XL · on your store again"); assert.equal(line({ asks: ask(4), onSale: true }, { choice: "S", asks: ask(2) }), "6 waiting for XL and S · XL on your store again");
  // Nothing worth saying: too few, back with nobody waiting, given up on, unknown to Shopify, or never read.
  for (const quiet of [{ week: 2 }, { week: 0, opens: 2 }, { onSale: true }, { stopped: true }, { missing: true }, { title: null }, { week: 0, asks: ask(2, 2) }]) assert.equal(line(quiet), null, JSON.stringify(quiet));
  assert.deepEqual(wanted(row({ week: 1 })), { choice: "XL", words: "tapped once this week" }); assert.deepEqual(wanted(row({ week: 0, asks: ask(1, 1) })), { choice: "XL", words: "" });
  assert.deepEqual([["Size"], ["Colour", "Size"], ["Color"], ["Type"], ["Size", "Finish"], ["Title"], []].map(isBySize), [true, true, true, false, false, false, false]);
  assert.equal(named({ title: "Pookie Cap", choice: "Custom", bySize: false }), "Pookie Cap (Custom)"); assert.equal(messageFor("Kesar Lane", row(), true, "https://kesarlane.example/products/x?variant=1"), "Namaste from Kesar Lane. You asked us for the Maroon Silk Lehenga Set in XL. It is here again: https://kesarlane.example/products/x?variant=1");
  assert.equal(messageFor("Kesar Lane", row({ choice: "" }), false, null), "Namaste from Kesar Lane. You asked us for the Maroon Silk Lehenga Set on our website. ");
});
test("only a number WhatsApp could reach is taken, however it is typed", () => {
  for (const [typed, kept] of [["98000 00001", "919800000001"], ["+91 98000-00001", "919800000001"], ["09800000001", "919800000001"], ["+971 50 123 4567", "971501234567"]]) assert.equal(shopperPhone(typed), kept);
  for (const wrong of ["", "12345", "1234567890", "+91 11 2345 6789", "hello", null, "9".repeat(17), {}]) assert.throws(() => shopperPhone(wrong), NotRight);
});

test("a tap is a number and nothing more; a number is kept only when it is typed, and she can take it back", async () => {
  const { db, rows, here, tap, state } = await rig(); await tap("11", 3); await tap("11", 2, true);
  assert.deepEqual((await rows("select variant_id, taps, opens from sold_out_taps")), [{ variant_id: "11", taps: 3, opens: 2 }]); assert.equal((await rows("select count(*)::int n from sold_out_asks"))[0].n, 0);
  const { key } = await askFor({ ...here(), phone: "98000 00001" }, db); assert.match(key, /^[\w-]{32}$/); const [kept] = await rows("select * from sold_out_asks"); assert.equal(kept.phone, "919800000001"); assert.equal(kept.key_hash, askHash(key));
  // The visitor's address is nowhere, and what she looked at is not tied to her.
  assert.doesNotMatch(JSON.stringify([await rows("select * from sold_out_days"), await rows("select * from sold_out_taps"), await rows("select * from sold_out_pieces")]), /203\.0\.113|9800000001/); assert.ok((await rows("select who from sold_out_days where who <> ''")).every((d) => /^[0-9a-f]{64}$/.test(d.who)));
  await takeBack("x".repeat(32), db); assert.equal((await state()).waiting, 1); await setSoldOut(SHOP, false, db); await takeBack(key, db); assert.equal((await rows("select count(*)::int n from sold_out_asks"))[0].n, 0); // It works with the switch off too.
});
test("asking twice keeps her place, and asking again after a message puts her back in line", async () => {
  const { db, rows, here, state } = await rig(), ask = (phone: string, variant = "11") => askFor({ ...here(variant), phone }, db);
  const one = await ask("98000 00001"); await ask("98000 00002"); await db.from("sold_out_asks").update({ asked_at: "2026-12-20T06:00:00Z" }).eq("phone", "919800000001"); const two = await ask("+91 98000 00001"); assert.notEqual(one.key, two.key);
  let people = (await state()).pieces[0].people; assert.deepEqual(people.map((p) => p.phone), ["•••• 0001", "•••• 0002"]); await takeBack(one.key, db); assert.equal((await state()).waiting, 2);
  await markMessaged(SHOP, people[0].id, db); people = (await state()).pieces[0].people; assert.deepEqual(people.map((p) => p.messaged), [true, false]); assert.equal((await state()).waiting, 1);
  await ask("98000 00001"); people = (await state()).pieces[0].people; assert.deepEqual(people.map((p) => [p.phone, p.messaged]), [["•••• 0002", false], ["•••• 0001", false]]);
  await markMessaged(OTHER, people[0].id, db); assert.equal((await state()).waiting, 2); await assert.rejects(markMessaged(SHOP, "1; drop", db), NotRight); void rows;
});
test("only the store's own address, a live switch and a named business are listened to", async () => {
  const { db, rows, here, read, shopify } = await rig(), ask = (more: object = {}) => askFor({ ...here("11", more), phone: "9800000001" }, db), none = async () => assert.equal((await rows("select count(*)::int n from sold_out_asks"))[0].n, 0);
  for (const more of [{ host: "evil.example" }, { host: "" }, { shop: "other-shop.myshopify.com" }]) { await assert.rejects(ask(more), refused("off")); await assert.rejects(tapped(here("11", more), false, db), refused("off")); }
  assert.deepEqual(await soldOutCard(STORE, db), { stopped: [], whole: [] }); assert.equal(await soldOutCard("other-shop.myshopify.com", db), null);
  await setSoldOut(SHOP, false, db); await assert.rejects(ask(), refused("off")); assert.equal(await soldOutCard(STORE, db), null); await setSoldOut(SHOP, true, db, read);
  process.env.THREADFLO_ONLINE_AGENT = OTHER; await assert.rejects(ask(), refused("off")); process.env.THREADFLO_ONLINE_AGENT = ""; await assert.rejects(ask(), refused("off")); assert.equal(await soldOutCard(STORE, db), null); process.env.THREADFLO_ONLINE_AGENT = SHOP; await none();
  await db.from("provider_connections").update({ account_id: "moved.myshopify.com" }).eq("business_id", SHOP); await assert.rejects(ask(), refused("off")); assert.equal(await soldOutCard(STORE, db), null);
  // Two businesses can never listen on one store.
  shopify.shop = STORE; await assert.rejects(setSoldOut(OTHER, true, db, read), refused("taken"));
});
test("limits: a visitor, a shop's day, one phone number and invented pieces each stop at their own line", async () => {
  const { pg, db, here, rows } = await rig(), ask = (phone: string, variant = "11", ip = "a") => askFor({ ...here(variant, { ip }), phone }, db); await ask("9800000001");
  await pg.query("update sold_out_days set asks = $1 where who <> ''", [ASK.visitorAsks]); await assert.rejects(ask("9800000002"), refused("slow")); await ask("9800000002", "11", "b");
  await pg.query("update sold_out_days set taps = $1 where who <> ''", [ASK.visitorTaps]); await assert.rejects(tapped(here("11", { ip: "a" }), false, db), refused("slow"));
  for (let i = 0; i < ASK.phoneAsks; i++) await ask("9800000003", String(500 + i), `v${i}`); await assert.rejects(ask("9800000003", "11", "z"), refused("slow")); await ask("9800000003", "500", "y");
  await pg.query("update sold_out_days set asks = $1 where who = ''", [ASK.dayAsks]); await assert.rejects(ask("9800000004", "11", "c"), refused("resting"));
  await pg.query(`insert into sold_out_pieces(business_id, variant_id) select '${SHOP}', g::text from generate_series(100000, ${100000 + ASK.pieces}) g`); await assert.rejects(tapped(here("777", { ip: "d" }), false, db), refused("resting")); assert.equal((await rows("select count(*)::int n from sold_out_pieces where variant_id = '777'"))[0].n, 0);
});

test("the owner sees names from their own Shopify, the most waited for first, and numbers that were made up are never shown", async () => {
  const { db, here, tap, state, asked, store, shopify } = await rig(); for (const [i, v] of [["1", "12"], ["2", "11"], ["3", "11"]]) await askFor({ ...here(v), phone: `980000000${i}` }, db); await tap("21", 5, true); await tap("31", 4, true); await tap("12", 1); await tap("404", 9);
  const s = await state(); assert.equal(s.live, true); assert.equal(s.seen, true); assert.equal(s.waiting, 3); assert.equal(s.address, HOST); assert.equal(s.stale, false);
  assert.deepEqual(s.pieces.map((p) => [p.title, p.line, p.waiting]), [["Maroon Silk Lehenga Set", "XL", 2], ["Maroon Silk Lehenga Set", "S · tapped once this week", 1], ["Classic Cap, Navy", "Opened 5 times this week", 0], ["Pookie Cap", "Opened 4 times this week", 0]]); assert.deepEqual(s.pieces.map((p) => p.whole), [false, false, false, true]);
  assert.deepEqual(s.pieces[0].siblings, ["12"]); assert.equal(s.pieces[0].url, "https://kesarlane.example/products/maroon-lehenga?variant=11"); assert.match(decodeURIComponent(s.pieces[0].people[0].href), /^https:\/\/wa\.me\/919800000002\?text=Namaste from Kesar Lane\. You asked us for the Maroon Silk Lehenga Set in XL on our website\. $/); assert.match(decodeURIComponent((await state()).pieces[3].title), /Pookie/);
  // Read once, then left alone for a while. One Shopify did not know is not asked about again today.
  assert.equal(asked.length, 1); await state(Date.now() + 6 * 60_000); assert.equal(asked.length, 2); assert.ok(!asked[1].some((id) => id.endsWith("/404")));
  // Shopify away: the last known names, and the page says so.
  shopify.down = true; const old = await state(Date.now() + 20 * 60_000); assert.equal(old.stale, true); assert.equal(old.pieces[0].title, "Maroon Silk Lehenga Set"); shopify.down = false;
  // Back on the store, two of them for two people and then one.
  store[11] = { ...store[11], on: true, left: 1 }; const back = (await state(Date.now() + 30 * 60_000)).pieces[0]; assert.equal(back.back, true); assert.equal(back.left, 1); assert.deepEqual(back.people.map((p) => p.ifLeft), [false, true]); assert.match(decodeURIComponent(back.people[0].href), /It is here again: https:\/\/kesarlane\.example\/products\/maroon-lehenga\?variant=11$/);
  store[11] = { ...store[11], left: -3 }; assert.equal((await state(Date.now() + 40 * 60_000)).pieces[0].left, null);
});
test("not making it again, in one size or in any: the numbers go at once, the page is told, and it can be undone", async () => {
  const { db, here, state, rows } = await rig(), numbers = async () => (await rows("select variant_id v from sold_out_asks order by 1")).map((r) => r.v), ask = (variant: string) => askFor({ ...here(variant), phone: "9800000001" }, db), { key } = await ask("11"); await ask("12"); await ask("31"); await state();
  await giveUp(SHOP, "11", true, false, db); assert.deepEqual(await numbers(), ["12", "31"]); assert.deepEqual(await soldOutCard(STORE, db), { stopped: ["11"], whole: [] }); await assert.rejects(ask("11"), refused("stopped")); await takeBack(key, db);
  let s = await state(); assert.deepEqual([s.pieces.map((p) => p.variant), s.stopped.map((p) => [p.title, p.line, p.whole]), s.waiting], [["12", "31"], [["Maroon Silk Lehenga Set", "XL", false]], 2]);
  await giveUp(SHOP, "11", false, false, db); assert.deepEqual(await soldOutCard(STORE, db), { stopped: [], whole: [] }); await ask("11"); assert.equal((await state()).waiting, 3);
  // The whole piece: every size of it, and no other piece.
  await giveUp(SHOP, "11", true, true, db); assert.deepEqual(await numbers(), ["31"]); assert.deepEqual(await soldOutCard(STORE, db), { stopped: ["11", "12"], whole: ["900"] }); s = await state(); assert.deepEqual(s.stopped.map((p) => [p.line, p.whole]), [["Every size", true], ["Every size", true]]);
  await giveUp(SHOP, "12", false, true, db); assert.deepEqual(await soldOutCard(STORE, db), { stopped: [], whole: [] }); await assert.rejects(giveUp(SHOP, "11'; --", true, false, db), NotRight);
});
test("a number goes after 60 days, a visitor's hash with its day, and everything when Shopify is disconnected", async () => {
  const { pg, db, here, rows, tap, state } = await rig(), left = async () => (await rows("select (select count(*)::int from sold_out_asks) asks, (select count(*)::int from sold_out_taps) taps, (select count(*)::int from sold_out_pieces) pieces, (select count(*)::int from sold_out_days where who <> '') who, (select live from sold_out_shops) live"))[0];
  await askFor({ ...here(), phone: "9800000001" }, db); await askFor({ ...here("12"), phone: "9800000002" }, db); await tap("21", 1); assert.deepEqual(await left(), { asks: 2, taps: 1, pieces: 3, who: 1, live: true });
  await pg.query("update sold_out_asks set asked_at = now() - ($1 || ' days')::interval where phone = '919800000001'", [KEEP_DAYS + 1]); await pg.query("update sold_out_asks set asked_at = now() - ($1 || ' days')::interval where phone = '919800000002'", [KEEP_DAYS - 1]);
  assert.equal(await cleanAsks(Date.now() + DAY, db), true); assert.deepEqual(await left(), { asks: 1, taps: 1, pieces: 2, who: 0, live: true }); assert.equal((await rows("select count(*)::int n from sold_out_days where salt is not null"))[0].n, 0);
  await forgetAsks(SHOP, db); assert.deepEqual(await left(), { asks: 0, taps: 0, pieces: 0, who: 0, live: false }); assert.equal((await state()).live, false);
  // The daily run does the same for a shop that moved to another store, and a database without this part is left alone.
  const again = await rig(); await askFor({ ...again.here(), phone: "9800000001" }, again.db); await again.db.from("provider_connections").update({ account_id: "moved.myshopify.com" }).eq("business_id", SHOP); await cleanAsks(Date.now(), again.db); assert.equal((await again.rows("select count(*)::int n from sold_out_pieces"))[0].n, 0);
  const none = { rpc: async () => ({ data: null, error: { code: "PGRST202" } }), from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { code: "PGRST205" } }), eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }) } as any;
  assert.equal(await cleanAsks(Date.now(), none), true); await forgetAsks(SHOP, none); assert.equal(await soldOutBrief(SHOP, Date.now(), none), null); await assert.rejects(soldOutState(SHOP, Date.now(), none), refused("off"));
});
test("another store connected later starts empty", async () => {
  const { db, here, read, shopify, rows } = await rig(); await askFor({ ...here(), phone: "9800000001" }, db); shopify.shop = "new-lane.myshopify.com"; await db.from("provider_connections").update({ account_id: "new-lane.myshopify.com" }).eq("business_id", SHOP);
  await setSoldOut(SHOP, true, db, read); assert.equal((await rows("select count(*)::int n from sold_out_asks"))[0].n, 0); assert.deepEqual((await rows("select shop, live from sold_out_shops"))[0], { shop: "new-lane.myshopify.com", live: true });
});

test("a matched item: its one line, and what the shop already knows about it", async () => {
  const { pg, db, here, tap, match, read, rows } = await rig(), asked = (item = ITEM) => itemAsked(SHOP, item, Date.now(), db, read); await tap("11", 4); await askFor({ ...here(), phone: "9800000001" }, db); assert.equal(await asked(), null);
  await match("11", "900", XL_ITEM); assert.deepEqual(await asked(), { line: "1 waiting for XL · tapped 4 times this week", variant: "11" }); assert.deepEqual(await asked(XL_ITEM), await asked()); assert.equal(await asked("10000000-0000-4000-8000-0000000000ff"), null); await assert.rejects(asked("1' or true"), NotRight);
  let facts = await factsFor(SHOP, "11", db); assert.deepEqual(facts, { item: XL_ITEM, entity: BRANCH, shop: 0, planned: 0, making: 0, allSizes: false, made: null, bought: null }); assert.deepEqual(factRows(facts), [{ label: "In the shop", value: "0 pcs" }, { label: "With a karigar", value: "0 pcs" }]); assert.equal(madeHere(facts), true);
  await pg.query("insert into inventory_locations values ('30000000-0000-4000-8000-000000000001', 'showroom')"); await pg.query("insert into stock values ($1, '30000000-0000-4000-8000-000000000001', 'in_stock', 3, '{}')", [XL_ITEM]);
  const line = (returned: number, quantity = 10, more: object = {}) => ({ productId: XL_ITEM, quantity, returned, lost: 0, ...more }), job = (workspace: object) => pg.query("insert into production_jobs(business_group_id, company_entity_id, workspace) values ($1, $2, $3)", [SHOP, BRANCH, workspace]);
  const order = (id: string, lines: [string, string, number][]) => pg.query("insert into plans values ($1, $2)", [{ id, items: lines.map(([item, productId]) => ({ id: item, productId })) }, { state: "in_progress", items: lines.map(([itemId, , remaining]) => ({ itemId, remaining })) }]);
  await job({ status: "completed", issueDate: "2026-11-01", completedAt: "2026-11-17T00:00:00Z", outputs: [line(10)] }); await job({ status: "completed", issueDate: "2026-08-01", completedAt: "2026-08-05T00:00:00Z", outputs: [line(7)] }); await job({ status: "draft", outputs: [line(0, 50)] });
  await job({ status: "completed", mode: "same", issueDate: "2026-12-01", completedAt: "2026-12-02T00:00:00Z", outputs: [line(1, 1)] }); // One piece went out for a repair and came back: that is not how long it takes to make.
  await job({ status: "active", mode: "same", outputs: [line(2, 6)] }); // 4 out, without an order.
  // Two lines on one order, and the karigar has the cloth for the first only. An older job names the whole order. One is on paper only.
  await order("o1", [["i1", XL_ITEM, 8], ["i2", XL_ITEM, 3], ["i3", ITEM, 99]]); await job({ status: "active", receiptWorkflowVersion: 2, orderGroups: [{ id: "g1", orderId: "o1" }], inputs: [{ orderGroupId: "g1", orderItemId: "i1" }], outputs: [line(2, 2, { orderItemId: "i1" })] });
  await order("o2", [["i4", XL_ITEM, 5]]); await job({ status: "active", orderGroups: [{ id: "g2", orderId: "o2" }], outputs: [line(0, 5, { orderItemId: "i4" })] }); await order("o3", [["i5", XL_ITEM, 20]]); await job({ status: "completed", orderGroups: [{ id: "g3", orderId: "o3" }], outputs: [] });
  facts = await factsFor(SHOP, "11", db); assert.deepEqual(factRows(facts), [{ label: "In the shop", value: "3 pcs" }, { label: "With a karigar", value: "17 pcs" }, { label: "Planned", value: "23 pcs" }, { label: "Last made", value: "10 pcs in 16 days" }]);
  const plan = await planFor(SHOP, { variant: "11", entity: BRANCH }, Date.now(), db, read); assert.deepEqual(plan.items.map(({ description, productId, quantity, unit, instructions }) => ({ description, productId, quantity, unit, text: instructions.text })), [{ description: "Maroon Silk Lehenga Set in XL", productId: XL_ITEM, quantity: 1, unit: "pcs", text: "Asked for online: 1 waiting, tapped 4 times this week." }]); assert.equal(plan.status, "planned"); assert.equal(plan.entity, BRANCH);
  assert.equal((await planFor(SHOP, { variant: "11", entity: SHOP }, Date.now(), db, read)).items[0].productId, undefined); await assert.rejects(planFor(SHOP, { variant: "999", entity: BRANCH }, Date.now(), db, read), NotRight);
  // Shopify changed the size since the owner matched it: the match is not used until it is looked at again.
  await db.from("channel_variant_observations").update({ fingerprint: "f2" }).eq("provider", "shopify"); assert.equal(await asked(), null); assert.equal(await factsFor(SHOP, "11", db), null); void rows;
});
test("a piece that is only ever bought is not offered to be made, and an item that holds every size says so", async () => {
  const { pg, db, tap, match, state, read } = await rig(); await tap("11", 3); await state(); await match("11", "900", ITEM); await pg.query("insert into external_parties values ('40000000-0000-4000-8000-000000000001', 'Meera Textiles')"); await pg.query("insert into purchase_entries values ('50000000-0000-4000-8000-000000000001', $1, '40000000-0000-4000-8000-000000000001', 'confirmed', '2026-11-03')", [SHOP]); await pg.query("insert into purchase_line_items values ('50000000-0000-4000-8000-000000000001', $1, 12)", [ITEM]);
  const facts = await factsFor(SHOP, "11", db) as Facts; assert.equal(madeHere(facts), false); assert.equal(facts.allSizes, true); assert.deepEqual(factRows(facts), [{ label: "In the shop", value: "0 pcs" }, { label: "With a karigar, all sizes", value: "0 pcs" }, { label: "Last bought", value: "12 pcs, Meera Textiles, 3 November" }]);
  // Its page was opened and nobody said which one they wanted, so the order names none and the owner chooses.
  await tap("31", 4, true); await state(); await match("31", "960", XL_ITEM, { type: "Non custom" }); const [line] = (await planFor(SHOP, { variant: "31", entity: BRANCH }, Date.now(), db, read)).items; assert.deepEqual([line.description, line.productId, line.quantity, line.instructions.text], ["Pookie Cap", undefined, 1, "Asked for online: opened 4 times this week."]);
});

test("the public address, end to end: a store's page is heard, and nobody else is", async (t) => {
  const { pg, rows, db } = await rig(), real = globalThis.fetch, env = { ...process.env }, REF = "abcdefghij0123456789", supabase = await hosted(pg, "sold\\_out\\_%"); t.after(() => { globalThis.fetch = real; process.env = env; });
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co`, NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_x", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_x", SATVASEEKR_APP_ENV: "development" });
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => { const url = new URL(input instanceof Request ? input.url : String(input)); assert.equal(url.host, `${REF}.supabase.co`); return supabase(url, JSON.parse(String(init.body ?? "null"))); }) as typeof fetch;
  const { POST } = await import("../../app/api/shop-ask/route"), { GET } = await import("../../app/api/shop-chat/route");
  const send = async (body: unknown, headers: Record<string, string> = {}) => { const r = await POST(new Request("https://app.threadflo.in/api/shop-ask", { method: "POST", headers: { origin: `https://${HOST}`, "x-real-ip": "203.0.113.7", "content-type": "text/plain", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) })); assert.equal(r.headers.get("access-control-allow-origin"), "*"); assert.equal(r.headers.get("cache-control"), "no-store"); assert.equal(r.headers.get("set-cookie"), null); return [r.status, await r.json()] as const; };
  const card = async () => (await GET(new Request(`https://app.threadflo.in/api/shop-chat?shop=${STORE}`))).json(), count = async () => (await rows("select (select count(*)::int from sold_out_asks) asks, (select coalesce(sum(taps), 0)::int from sold_out_taps) taps"))[0], asking = { shop: STORE, variant: "11", phone: "98000 00001" };
  // This store has no chat, only this, and its page is told so in one answer.
  assert.deepEqual(await card(), { on: false, soldOut: { stopped: [], whole: [] } });
  for (const bad of ["", "not json", "[]", "null", { shop: STORE }, { shop: "evil.example", variant: "11", tap: true }, { shop: STORE, variant: "11; drop table", tap: true }, { shop: STORE, variant: 11, tap: true }, { variant: "11", phone: "9800000001" }]) assert.deepEqual((({ 0: status, 1: { code } }) => [status, code])(await send(bad)), [400, "bad"], JSON.stringify(bad));
  assert.equal((await send("x".repeat(3000)))[0], 413); assert.deepEqual((({ 0: status, 1: { code } }) => [status, code])(await send({ ...asking, phone: "12345" })), [400, "number"]);
  for (const origin of ["https://evil.example", "null", `https://${HOST}.evil.example`]) for (const body of [asking, { ...asking, phone: undefined, tap: true }]) assert.deepEqual((({ 0: status, 1: { code } }) => [status, code])(await send(body, { origin })), [404, "off"], origin);
  assert.deepEqual(await count(), { asks: 0, taps: 0 });
  assert.deepEqual(await send({ shop: STORE, variant: "11", tap: true }), [200, { ok: true }]); assert.deepEqual(await send({ shop: STORE, variant: "11", open: true }), [200, { ok: true }]); assert.deepEqual(await rows("select taps, opens from sold_out_taps"), [{ taps: 1, opens: 1 }]); const [status, { key, ...rest }] = await send(asking); assert.equal(status, 200); assert.deepEqual(rest, {}); assert.match(key, /^[\w-]{32}$/); assert.deepEqual(await count(), { asks: 1, taps: 1 });
  // A wrong key is told the same as a right one, so a key cannot be guessed at.
  for (const wrong of ["too short", "x".repeat(32), 7]) assert.deepEqual(await send({ back: true, key: wrong }), [200, { ok: true }]); assert.equal((await count()).asks, 1); assert.deepEqual(await send({ back: true, key }, { origin: "https://anywhere.example" }), [200, { ok: true }]); assert.equal((await count()).asks, 0);
  await giveUp(SHOP, "11", true, false, db); assert.deepEqual(await card(), { on: false, soldOut: { stopped: ["11"], whole: [] } }); assert.deepEqual((({ 0: s, 1: { code } }) => [s, code])(await send(asking)), [409, "stopped"]);
  await setSoldOut(SHOP, false, db); assert.deepEqual(await card(), { on: false }); assert.deepEqual((({ 0: s, 1: { code } }) => [s, code])(await send(asking)), [404, "off"]);
});
