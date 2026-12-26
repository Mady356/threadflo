// The online agent's server side: the real migration in an in-process Postgres, a made-up shop and a stand-in for the AI.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { daily, forgetAgent, ownerState, readSales, saveAgent, setLive, tryExample } from "../../lib/online-agent/owner";
import { SETTLES_AFTER, TERMS } from "../../lib/online-agent/fees";
import { LINE_CODE } from "../../lib/online-agent/orders";
import { MOST } from "../../lib/online-agent/rules";
import { SAMPLE_SETTINGS, sampleFloor, sampleShop, standIn } from "../../lib/online-agent/sample";
import type { Model } from "../../lib/online-agent/talk";
import { agentCard, answerShopper, floorOf, hashOf, pieceAdded, Refused, visitorOf, type Asked, type Outside } from "../../lib/online-agent/server";
import { pgClient } from "./pg-client";

const SHOP = "00000000-0000-4000-8000-000000000001", OTHER = "00000000-0000-4000-8000-000000000002", STORE = "kesar-lane.myshopify.com", HOST = "kesarlane.example", DAY = 86_400_000;
async function rig({ live = true, on = SHOP } = {}) {
  process.env.THREADFLO_ONLINE_AGENT = on;
  const pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key); create table businesses(id uuid primary key);
    create table provider_connections(business_id uuid not null references businesses(id) on delete cascade, provider text not null, account_id text not null, account_name text, granted_scope text[] not null default '{read_products,read_orders}', primary key (business_id, provider));
    insert into businesses values ('${SHOP}'), ('${OTHER}'); insert into provider_connections values ('${SHOP}', 'shopify', '${STORE}', 'Kesar Lane'), ('${OTHER}', 'shopify', 'other-shop.myshopify.com', 'Other');`);
  await pg.exec(readFileSync("supabase/migrations/20261225230000_online_agent.sql", "utf8"));
  const db = pgClient(pg), out: Outside = { db, model: () => standIn, shop: () => sampleShop(), floor: () => sampleFloor };
  await db.from("online_agents").insert({ business_id: SHOP, shop: STORE, domains: [HOST, STORE], live, settings: SAMPLE_SETTINGS, fee_share: TERMS.share, fee_most: TERMS.most, month_most: TERMS.month });
  const ask = (say: string, more: Partial<Asked> = {}) => answerShopper({ shop: STORE, say, host: HOST, ip: "203.0.113.7", ...more }, out);
  const rows = async (sql: string) => (await pg.query<any>(sql)).rows;
  return { pg, db, out, ask, rows };
}
const refused = (code: string) => (e: unknown) => e instanceof Refused && e.code === code;

test("a shopper is answered, the chat carries on, and nothing that names them is kept", async () => {
  const { ask, rows } = await rig();
  const one = await ask("a red lehenga for a wedding, I am on 98765 43210 or asha@example.com");
  assert.equal(one.pieces[0].title, "Maroon Silk Lehenga Set"); assert.match(one.ref, /^[a-z0-9]{12}$/); assert.equal(one.whatsapp, null);
  const two = await ask("which size for me? bust 36 waist 30 hip 38", { chat: one.chat });
  assert.equal(two.chat, one.chat); assert.match(two.say, /^M is the closest size/);
  const [chat] = await rows("select * from online_agent_chats");
  assert.equal(chat.asks, 2); assert.equal(chat.talk.length, 4); assert.equal(chat.busy_until, null); assert.ok(chat.cost > 0); assert.equal(chat.key_hash, hashOf(one.chat));
  assert.equal(chat.talk[0].text, "a red lehenga for a wedding, I am on [number removed] or [email removed]");
  assert.doesNotMatch(JSON.stringify(await rows("select * from online_agent_chats, online_agent_days")), /98765|asha|203\.0\.113/);
});

test("only the store's own address, a live agent and a named business get an answer", async () => {
  const { ask, db, rows } = await rig();
  await assert.rejects(ask("hi", { host: "evil.example" }), refused("off")); await assert.rejects(ask("hi", { host: "" }), refused("off")); await assert.rejects(ask("hi", { shop: "other-shop.myshopify.com" }), refused("off"));
  const { chat } = await ask("hi"); await assert.rejects(ask("again", { chat, host: "evil.example" }), refused("off"));
  assert.deepEqual(await agentCard(STORE, db), { on: true, name: "Kesar Lane assistant", whatsapp: "https://wa.me/919800000001?text=Hi%2C%20I%20have%20a%20question%20about%20your%20website." });
  await setLive(SHOP, false, db); await assert.rejects(ask("again", { chat }), refused("off")); assert.deepEqual(await agentCard(STORE, db), { on: false }); await setLive(SHOP, true, db);
  await db.from("provider_connections").update({ account_id: "moved.myshopify.com" }).eq("business_id", SHOP); await assert.rejects(ask("again", { chat }), refused("off")); assert.deepEqual(await agentCard(STORE, db), { on: false });
  process.env.THREADFLO_ONLINE_AGENT = OTHER; await assert.rejects(ask("again", { chat }), refused("off"));
  process.env.THREADFLO_ONLINE_AGENT = ""; await assert.rejects(ask("hi"), refused("off")); assert.deepEqual(await agentCard(STORE, db), { on: false });
  assert.equal((await rows("select count(*)::int n from online_agent_chats"))[0].n, 1);
});

test("two messages at once: one is answered, the other is told to wait, and nothing is paid for twice", async () => {
  const { out, ask, rows } = await rig(), { chat } = await ask("hi"); let calls = 0;
  const slow: Outside = { ...out, model: () => async (a, s) => { if (a.only !== "verdict") calls += 1; await new Promise((r) => setTimeout(r, 60)); return standIn(a, s); } }, send = () => answerShopper({ shop: STORE, chat, say: "hello", host: HOST, ip: "x" }, slow);
  const both = await Promise.allSettled([send(), send()]);
  assert.deepEqual(both.map((b) => b.status).sort(), ["fulfilled", "rejected"]); assert.ok(both.some((b) => b.status === "rejected" && refused("busy")(b.reason))); assert.equal(calls, 1); assert.equal((await rows("select asks from online_agent_chats"))[0].asks, 2);
});

test("when the AI fails the shopper hears so, the chat is free again and the cost so far counts", async () => {
  const { out, ask, rows } = await rig(); let n = 0;
  const failing: Outside = { ...out, model: () => async (a, s) => { if (++n > 1) throw Error("500 from the provider"); return standIn(a, s); } };
  await assert.rejects(answerShopper({ shop: STORE, say: "a red lehenga", host: HOST, ip: "x" }, failing), refused("down"));
  const [chat] = await rows("select * from online_agent_chats"); assert.equal(chat.busy_until, null); assert.equal(chat.cost, 180 + MOST.unknown); assert.equal(chat.talk.length, 1); // The call that was cut off may still be billed.
  assert.equal((await rows("select cost from online_agent_days where who = ''"))[0].cost, 180 + MOST.unknown); assert.ok(await ask("hi"));
});

test("limits: a visitor, a shop's day and its cost each stop at their own line", async () => {
  const { ask, rows, pg, db } = await rig(); await ask("hi");
  await pg.query("update online_agent_days set opens = $1 where who <> ''", [MOST.visitorOpens]); await assert.rejects(ask("hi"), refused("slow")); assert.ok(await ask("hi", { ip: "198.51.100.9" }));
  await pg.query("update online_agent_days set cost = $1, salt = 'salt' where who = ''", [MOST.dayCost]); await assert.rejects(ask("hi", { ip: "198.51.100.10" }), refused("resting"));
  // The visitor is a hash whose salt goes with the day.
  const days = await rows("select * from online_agent_days"); assert.ok(days.filter((d) => d.who).every((d) => /^[0-9a-f]{64}$/.test(d.who) && d.salt === null));
  await pg.exec("update online_agent_days set day = day - 1"); await db.rpc("online_agent_clean", { p_business: SHOP, p_day: days[0].day.toISOString().slice(0, 10) });
  assert.deepEqual((await rows("select who, salt from online_agent_days")).map((d) => [d.who, d.salt]), [["", null]]);
});

test("the day's limit holds in a rush and when words cannot be stored: the cost is held first and always counted", async () => {
  const { out, ask, rows, pg } = await rig(), day = async () => (await rows("select cost from online_agent_days where who = ''"))[0].cost;
  await pg.query("insert into online_agent_days(business_id, day, who, salt, cost) values ($1, (now() at time zone 'Asia/Kolkata')::date, '', 's', $2)", [SHOP, MOST.dayCost - MOST.hold]);
  let finish = () => {}; const gate = new Promise<void>((r) => { finish = r; }), slow: Outside = { ...out, model: () => async (a, s) => { await gate; return standIn(a, s); } }, first = answerShopper({ shop: STORE, say: "hi", host: HOST, ip: "a" }, slow);
  while ((await day()) < MOST.dayCost) await new Promise((r) => setTimeout(r, 5)); await assert.rejects(ask("hi", { ip: "b" }), refused("resting")); finish(); await first; assert.equal(await day(), MOST.dayCost - MOST.hold + 240);
  // Half an emoji is refused by the database, whether the shopper typed it or the AI copied it.
  const copies: Model = async (a) => (a.only === "verdict" ? standIn(a) : { calls: [{ id: "x", name: "answer", args: { say: "Let me see \ud83d", show: [], choices: [], person: false, wanted: { what: "saree", colour: "red", detail: "\u{1f60a}".repeat(31) } } }], words: "", raw: [], cost: 500 });
  await pg.exec("update online_agent_days set cost = 0 where who = ''"); await answerShopper({ shop: STORE, say: "red saree, \ud83d", host: HOST, ip: "c" }, { ...out, model: () => copies }); assert.equal(await day(), 560); const [c] = await rows("select talk, busy_until from online_agent_chats order by opened_at desc limit 1"); assert.equal(c.talk.length, 2); assert.equal(c.busy_until, null);
  const broken = { ...out.db, rpc: (name: string, a: any) => (name === "online_agent_said" && a.p_lines.length ? Promise.resolve({ data: null, error: { code: "22P05" } }) : out.db.rpc(name, a)) }; await answerShopper({ shop: STORE, say: "hi", host: HOST, ip: "d" }, { ...out, db: broken }); assert.equal(await day(), 560 + 240);
});

test("a chat that is a day old or very long starts again by itself, and old words are deleted", async () => {
  const { ask, rows, pg } = await rig(), { chat } = await ask("hi");
  await pg.query("update online_agent_chats set asks = $1", [MOST.chatAsks]); const next = await ask("a kurta", { chat }); assert.notEqual(next.chat, chat);
  await pg.query("update online_agent_chats set last_at = now() - interval '2 days' where key_hash = $1", [hashOf(next.chat)]); const third = await ask("a dupatta", { chat: next.chat }); assert.notEqual(third.chat, next.chat);
  await pg.query("update online_agent_chats set last_at = now() - interval '31 days', wanted = '{\"what\":\"saree\",\"colour\":\"\",\"detail\":\"\"}' where key_hash = $1", [hashOf(chat)]); await ask("hello", { ip: "198.51.100.9" });
  const old = await rows(`select talk, wanted, asks from online_agent_chats where key_hash = '${hashOf(chat)}'`); assert.deepEqual(old[0].talk, []); assert.equal(old[0].wanted.what, "saree"); assert.equal(old[0].asks, MOST.chatAsks);
});

test("the owner's own try answers while the agent is off, is never counted, and cannot reach another shop or a real chat", async () => {
  const { ask, db, rows } = await rig({ live: false }), mine = { host: "", ip: "owner", trial: SHOP };
  const tried = await ask("a red lehenga", mine); assert.ok(tried.pieces.length); await assert.rejects(ask("hi", { trial: OTHER, host: "" }), refused("off"));
  await setLive(SHOP, true, db); const real = await ask("hi"); assert.notEqual((await ask("more", { chat: tried.chat })).chat, tried.chat); assert.notEqual((await ask("more", { ...mine, chat: real.chat })).chat, real.chat);
  const state = await ownerState(SHOP, Date.now(), db); assert.equal(state.month.chats, 2); assert.equal(state.talks.length, 2);
  assert.equal((await rows("select count(*)::int n from online_agent_chats where trial"))[0].n, 2);
});

const order = (n: number, ref: string, o: Record<string, unknown> = {}, line: Record<string, unknown> = {}) => ({
  id: `gid://shopify/Order/${n}`, name: `#${n}`, createdAt: new Date(Date.now() + 1000).toISOString(), processedAt: new Date(Date.now() + 1000).toISOString(), updatedAt: new Date(Date.now() + 2000 + n).toISOString(), cancelledAt: null, test: false, currencyCode: "INR", displayFinancialStatus: "PAID", returnStatus: "NO_RETURN",
  fulfillments: [{ createdAt: new Date(Date.now() + DAY).toISOString(), status: "SUCCESS" }], lineItems: { nodes: [{ id: `gid://shopify/LineItem/${n}`, title: "Maroon Silk Lehenga Set", quantity: 1, currentQuantity: 1, unfulfilledQuantity: 0, product: { id: "gid://shopify/Product/9001" }, customAttributes: [{ key: LINE_CODE, value: ref }], discountedUnitPriceAfterAllDiscountsSet: { shopMoney: { amount: "12500.0", currencyCode: "INR" } }, ...line }] }, ...o,
});
const site = (shop = STORE, hosts = [HOST], says = shop) => ({ shop: { myshopifyDomain: says, primaryDomain: { host: hosts[0] }, domainsPaginated: { nodes: hosts.map((host) => ({ host })) } } });
const store = (orders: unknown[], fail = false, hosts?: string[]) => async () => ({ shop: STORE, name: "Kesar Lane", scopes: ["read_orders"], query: async (text: string, v: any) => { if (/AgentStore/.test(text)) return site(STORE, hosts) as any; if (fail && v.after) throw Error("gone"); return { orders: { nodes: orders, pageInfo: { hasNextPage: fail, endCursor: fail ? "next" : null } } } as any; } });
const later = Date.now() + (SETTLES_AFTER + 2) * DAY;

test("a fee comes only from a kept piece that a chat put in the bag, once, inside the month's limit", async () => {
  const { ask, db, rows, pg } = await rig(), { ref, chat } = await ask("a red lehenga"); await pieceAdded({ chat, host: HOST }, db); await pieceAdded({ chat, host: "evil.example" }, db); await pg.exec("update online_agent_chats set last_at = last_at + interval '1 day'");
  const all = [order(1, ref), order(2, "zzzzzzzzzzzz"), order(3, ref, { cancelledAt: new Date().toISOString() }), order(4, ref, {}, { currentQuantity: 0 }), order(5, ref, { displayFinancialStatus: "PENDING" }), order(6, ref, { returnStatus: "IN_PROGRESS" }), order(7, ref, { test: true }), order(8, ref, { currencyCode: "USD" }), order(9, ref, { createdAt: "2026-01-01T00:00:00Z", processedAt: "2026-01-01T00:00:00Z" })];
  await readSales(SHOP, Date.now(), db, store(all) as any);
  assert.deepEqual((await rows("select order_name, state, why, fee from online_agent_sales order by order_name")).map((r) => [r.order_name, r.state, r.why, r.fee]), [["#1", "waiting", null, 0], ["#3", "not_kept", "cancelled", 0], ["#4", "not_kept", "returned", 0], ["#5", "waiting", null, 0], ["#6", "waiting", null, 0]]);
  await pg.query("update online_agents set month_most = 15000"); // ₹150 a month
  await readSales(SHOP, later, db, store([]) as any); await readSales(SHOP, later, db, store([order(1, ref, {}, { currentQuantity: 0 })]) as any);
  const kept = async () => (await rows("select order_name, state, fee from online_agent_sales where settled_at is not null and state = 'kept' order by order_name")).map((r) => [r.order_name, r.fee]);
  assert.deepEqual(await kept(), [["#1", 10000]]); // 2% of ₹12,500 is ₹250, and one piece is never more than ₹100. Settled stays settled.
  await readSales(SHOP, later, db, store([order(5, ref), order(6, ref)]) as any); assert.deepEqual(await kept(), [["#1", 10000], ["#5", 5000], ["#6", 0]]);
  const state = await ownerState(SHOP, later, db); assert.equal(state.month.fee, 15000); assert.equal((await ownerState(SHOP, Date.now(), db)).month.added, 1); assert.equal(state.month.kept, 3); assert.equal(state.sales.find((s) => s.order === "#3")!.note, "Order cancelled. No fee.");
});

test("if the store stops answering halfway nothing is settled, and the next read finishes it", async () => {
  const { ask, db, rows } = await rig(), { ref } = await ask("a red lehenga"); await readSales(SHOP, Date.now(), db, store([order(1, ref)]) as any);
  await assert.rejects(readSales(SHOP, later, db, store([order(2, ref)], true) as any, 60_000)); assert.equal((await rows("select count(*)::int n from online_agent_sales where settled_at is not null"))[0].n, 0);
  await readSales(SHOP, later, db, store([]) as any); assert.equal((await rows("select count(*)::int n from online_agent_sales where state = 'kept'"))[0].n, 1);
});

test("no fee for a piece the chat never showed, an old chat, more pieces than were put in, one not yet sent, or one nobody checked in time", async () => {
  const { ask, db, rows } = await rig(), { ref, chat } = await ask("a red lehenga"), fees = async () => Object.fromEntries((await rows("select order_name, state, why, fee from online_agent_sales")).map((r) => [r.order_name, [r.state, r.why, r.fee]])), at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
  const other = order(1, ref, {}, { product: { id: "gid://shopify/Product/9002" } }), gone = order(2, ref, {}, { product: null }), old = order(3, ref, { processedAt: at(32) }), six = order(4, ref, {}, { quantity: 6, currentQuantity: 6 }), unsent = order(5, ref, {}, { unfulfilledQuantity: 1 }), called = order(6, ref, { fulfillments: [{ createdAt: at(1), status: "CANCELLED" }] }), last = order(7, ref, { fulfillments: [{ createdAt: at(1), status: "SUCCESS" }, { createdAt: at(15), status: "SUCCESS" }] });
  const goodwill = order(8, ref, { displayFinancialStatus: "PARTIALLY_REFUNDED" }), inspected = order(9, ref, { returnStatus: "INSPECTION_COMPLETE" });
  await readSales(SHOP, later, db, store([other, gone, old, six, unsent, called, last, goodwill, inspected]) as any); assert.deepEqual(await fees(), { "#4": ["kept", null, 10000], "#5": ["waiting", null, 0], "#6": ["waiting", null, 0], "#7": ["waiting", null, 0], "#8": ["waiting", null, 0], "#9": ["waiting", null, 0] });
  // Shopify shows 60 days. The owner looked on day 5 and again on day 61: a return in between was never seen, so nobody pays.
  const two = await rig(), again = await two.ask("a red lehenga"); await readSales(SHOP, Date.now() + 5 * DAY, two.db, store([order(1, again.ref)]) as any); await readSales(SHOP, Date.now() + 61 * DAY, two.db, store([]) as any); assert.deepEqual((await two.rows("select state, why, fee from online_agent_sales")).map((r) => [r.state, r.why, r.fee]), [["not_kept", "too_late", 0]]);
  for (let i = 0; i < 2; i++) await pieceAdded({ chat, host: HOST }, db); await readSales(SHOP, later, db, store([order(10, ref, {}, { quantity: 6, currentQuantity: 6 })]) as any); assert.deepEqual((await fees())["#10"], ["kept", null, 20000]);
});

test("a day with more orders than one reading can hold is finished in turns, never started over", async () => {
  const { ask, db, rows } = await rig(), { ref } = await ask("a red lehenga"), pages = [1, 2, 3].map((n) => [order(n, ref)]), asked: (string | null)[] = [], busy = async () => ({ shop: STORE, name: null, scopes: ["read_orders"], query: async (text: string, v: any) => { if (/AgentStore/.test(text)) return site() as any; asked.push(v.after); const i = Number(v.after ?? 0); return { orders: { nodes: pages[i], pageInfo: { hasNextPage: i < 2, endCursor: String(i + 1) } } } as any; } });
  for (let i = 0; i < 3; i++) await readSales(SHOP, later, db, busy as any, -1); assert.deepEqual(asked, [null, "1", "2"]); assert.equal((await rows("select count(*)::int n from online_agent_sales where state = 'kept'"))[0].n, 3); assert.equal((await rows("select orders_cursor from online_agents"))[0].orders_cursor, null);
});

test("disconnecting Shopify deletes what shoppers wrote and turns the agent off; the daily clean-up does the same for a shop that slipped through", async () => {
  const { ask, db, rows, pg } = await rig(), { chat, ref } = await ask("green saree under 5000"), left = async () => (await rows("select o.live, c.talk, c.wanted, (select count(*)::int from online_agent_days where who <> '' or salt is not null) d from online_agents o join online_agent_chats c using (business_id)")).map((r) => [r.live, r.talk.length, r.wanted, r.d]);
  await readSales(SHOP, Date.now(), db, store([order(1, ref, {}, { product: { id: "gid://shopify/Product/9001" } })], false, ["new-name.example", "kesarlane.example"]) as any); assert.deepEqual((await rows("select domains from online_agents"))[0].domains, ["new-name.example", "kesarlane.example", STORE]);
  await forgetAgent(SHOP, db); assert.deepEqual(await left(), [[false, 0, null, 0]]); await assert.rejects(ask("hi", { chat }), refused("off"));
  const slipped = await rig(); await slipped.ask("green saree"); await slipped.pg.exec("delete from provider_connections"); assert.deepEqual(await daily([SHOP, OTHER], Date.now(), slipped.db, (async () => { throw Error("not connected"); }) as any), { cleaned: true, shops: 2, read: 0 }); assert.deepEqual((await slipped.rows("select live from online_agents")).map((r) => r.live), [false]); assert.deepEqual((await slipped.rows("select talk from online_agent_chats"))[0].talk, []);
  await forgetAgent(SHOP, { rpc: async () => ({ error: { code: "PGRST202" } }) } as any); void pg;
});

test("the store and its addresses come from Shopify, never from what was typed, and one store has one agent", async () => {
  const { db, rows } = await rig(), reader = (shop: string, host: string, says = shop) => async () => ({ shop, name: null, scopes: [], query: async () => site(shop, [host, `in.${host}`], says) as any });
  await saveAgent(OTHER, { settings: { ...SAMPLE_SETTINGS, name: "Other shop", shop: STORE, domains: ["evil.example"] }, limit: 500 }, db, reader("other-shop.myshopify.com", "Other.Example") as any);
  const [row] = await rows(`select * from online_agents where business_id = '${OTHER}'`); assert.deepEqual([row.shop, row.domains, row.live, row.month_most, row.fee_share], ["other-shop.myshopify.com", ["other.example", "in.other.example", "other-shop.myshopify.com"], false, 50000, TERMS.share]); assert.equal(row.settings.shop, undefined);
  await assert.rejects(saveAgent(OTHER, { settings: SAMPLE_SETTINGS, limit: 500 }, db, reader(STORE, HOST) as any), refused("taken")); await assert.rejects(saveAgent(OTHER, { settings: SAMPLE_SETTINGS, limit: 500 }, db, reader(STORE, HOST, "third.myshopify.com") as any), /different store/); for (const limit of ["", 0, 499, 1.5]) await assert.rejects(saveAgent(OTHER, { settings: SAMPLE_SETTINGS, limit }, db, reader(STORE, HOST) as any), /between 500 and/); await assert.rejects(saveAgent(OTHER, { settings: { ...SAMPLE_SETTINGS, name: " " }, limit: 500 }, db, reader(STORE, HOST) as any), /name shoppers will see/);
  await setLive(SHOP, true, db); await saveAgent(SHOP, { settings: SAMPLE_SETTINGS, limit: 500 }, db, reader("moved-store.myshopify.com", "moved.example") as any); assert.equal((await rows(`select live from online_agents where business_id = '${SHOP}'`))[0].live, false);
});

test("stock is told only for a match the owner confirmed and Shopify has not changed since", async () => {
  const { pg, db } = await rig(), at = `'${SHOP}', 'shopify', '${STORE}'`, P = (n: number) => `00000000-0000-4000-9000-00000000000${n}`;
  await pg.exec(`create table business_groups(id uuid, auth_business_id uuid); insert into business_groups values ('${P(9)}', '${SHOP}');
    create table channel_variant_observations(business_id uuid, provider text, provider_account_id text, external_variant_id text, external_product_id text, options jsonb, fingerprint text, deleted_at timestamptz);
    create table products(id uuid, business_group_id uuid, color text, metadata jsonb); insert into products values ('${P(1)}', '${P(9)}', null, '{"size":"M"}'), ('${P(2)}', '${P(9)}', null, null);
    create table inventory_locations(id uuid, location_type text); insert into inventory_locations values ('${P(5)}', 'shop'), ('${P(6)}', 'external_party'), ('${P(7)}', 'transit');
    create table channel_variant_mappings(business_id uuid, provider text, provider_account_id text, external_variant_id text, decision text, product_id uuid, decided_fingerprint text);
    insert into channel_variant_observations values (${at}, 'v1', 'p1', '{"size":"M"}', 'a', null), (${at}, 'v2', 'p1', '{"size":"L"}', 'changed', null), (${at}, 'v3', 'p1', '{"size":"S"}', 'c', null), (${at}, 'v4', 'p1', '{"size":"XL"}', 'd', now()), ('${OTHER}', 'shopify', '${STORE}', 'v1', 'p1', '{"size":"M"}', 'a', null);
    insert into channel_variant_mappings values (${at}, 'v1', 'confirmed', '${P(1)}', 'a'), (${at}, 'v2', 'confirmed', '${P(2)}', 'b'), (${at}, 'v3', 'rejected', null, 'c'), (${at}, 'v4', 'confirmed', '${P(4)}', 'd');
    create function sales_catalogue_stock_summary(p_group uuid, p_products uuid[]) returns jsonb language sql as $$ select case when p_group = '${P(9)}' and p_products = array['${P(1)}','${P(2)}']::uuid[] then '[{"product_id":"${P(1)}","location_id":"${P(5)}","status":"in_stock","quantity":2,"metadata":{}},{"product_id":"${P(1)}","location_id":"${P(6)}","status":"in_stock","quantity":4,"metadata":{}},{"product_id":"${P(1)}","location_id":"${P(7)}","status":"in_stock","quantity":5,"metadata":{}},{"product_id":"${P(1)}","status":"in_stock","quantity":3,"metadata":{"reservation":"x"}},{"product_id":"${P(1)}","status":"sold","quantity":9,"metadata":{}}]'::jsonb end $$;`);
  assert.deepEqual([...(await floorOf(db, SHOP, STORE)(["p1", "p2"]))], [["p1", [{ variant: "v1", label: "M", pieces: 2 }]]]); assert.equal((await floorOf(db, OTHER, STORE)(["p1"])).size, 0);
});

test("a size counts only pieces of that size: one item can hold several, with the size written on each piece", async () => {
  const { pg, db } = await rig(), at = `'${SHOP}', 'shopify', '${STORE}'`, P = (n: number) => `00000000-0000-4000-9000-00000000000${n}`, unit = (n: number, quantity: number, metadata: object) => ({ product_id: P(n), location_id: P(5), status: "in_stock", quantity, metadata });
  // 1: a colourway holding S, M and unlabelled pieces. 2: an item that is itself size L. 3: a saree. 4: a colourway whose colour the shop names differently from Shopify.
  const stock = [unit(1, 2, { pieceSize: "S", pieceColour: "Maroon" }), unit(1, 1, { pieceSize: " m ", pieceColour: "maroon" }), unit(1, 3, {}), unit(2, 4, {}), unit(2, 5, { pieceSize: "XL" }), unit(3, 6, { pieceSize: "Free size", pieceColour: "Green" }), unit(4, 7, { pieceColour: "Wine", size: "M" }), unit(4, 8, { pieceColour: "Black", pieceSize: "M" })];
  await pg.exec(`create table business_groups(id uuid, auth_business_id uuid); insert into business_groups values ('${P(9)}', '${SHOP}'); create table inventory_locations(id uuid, location_type text);
    create table products(id uuid, business_group_id uuid, color text, metadata jsonb); insert into products values ('${P(1)}', '${P(9)}', 'Maroon', '{}'), ('${P(2)}', '${P(9)}', null, '{"size":"L","colour":"Red"}'), ('${P(3)}', '${P(9)}', 'Green', null), ('${P(4)}', '${P(9)}', 'Wine', '{}');
    create table channel_variant_observations(business_id uuid, provider text, provider_account_id text, external_variant_id text, external_product_id text, options jsonb, fingerprint text, deleted_at timestamptz);
    create table channel_variant_mappings(business_id uuid, provider text, provider_account_id text, external_variant_id text, decision text, product_id uuid, decided_fingerprint text);
    insert into channel_variant_observations values (${at}, 'v1', 'p1', '{"size":"M","colour":"Maroon"}', 'a', null), (${at}, 'v2', 'p2', '{"size":"L"}', 'a', null), (${at}, 'v3', 'p3', '{"title":"Default Title"}', 'a', null), (${at}, 'v4', 'p4', '{"blouse size":"M","color":"Burgundy"}', 'a', null);
    insert into channel_variant_mappings select business_id, provider, provider_account_id, external_variant_id, 'confirmed', ('00000000-0000-4000-9000-00000000000' || substr(external_variant_id, 2))::uuid, 'a' from channel_variant_observations;
    create function sales_catalogue_stock_summary(p_group uuid, p_products uuid[]) returns jsonb language sql as $$ select '${JSON.stringify(stock)}'::jsonb $$;`);
  const got = await floorOf(db, SHOP, STORE)(["p1", "p2", "p3", "p4"]);
  assert.deepEqual([...got].map(([p, v]) => [p, v[0].label, v[0].pieces]).sort(), [["p1", "M / Maroon", 1], ["p2", "L", 4], ["p3", "One size", 6], ["p4", "Burgundy / M", 7]]);
});

test("the example shop answers with the real checks, keeps nothing, and stops at a day's worth", async () => {
  const { rows } = await rig(), lie = { calls: 0 }, model: Model = async (a, s) => { lie.calls += 1; return standIn(a, s); }, ask = (say: unknown, talk?: unknown, business = SHOP) => tryExample(business, { say, talk }, Date.now(), () => model);
  const one = await ask("a red lehenga for a wedding, I am on 98765 43210"); assert.equal(one.pieces[0].title, "Maroon Silk Lehenga Set"); assert.equal(one.whatsapp, null);
  const two = await ask("which size for me? bust 37 waist 31", [{ who: "agent", text: "This one.", pieces: one.pieces }, null, "x", { who: "system", text: 5, pieces: [{ id: "evil" }] }]); assert.match(two.say, /^L is the closest size/);
  await assert.rejects(ask("  "), refused("empty")); await assert.rejects(ask({ a: 1 }), refused("empty")); await assert.rejects(tryExample(SHOP, { say: "hi" }, Date.now(), () => async () => { throw Error("500"); }), refused("down"));
  for (let i = 0; i < 97; i++) await ask("hi"); await assert.rejects(ask("hi"), refused("slow")); assert.ok(await ask("hi", [], OTHER)); await assert.rejects(ask("hi"), refused("slow"), "another business asking does not start this one's count again");
  assert.ok(await tryExample(SHOP, { say: "hi" }, Date.now() + DAY, () => model)); assert.equal((await rows("select (select count(*) from online_agent_chats) + (select count(*) from online_agent_days) n"))[0].n, 0);
});

test("the tables and functions are closed to everyone but the app's server", async () => {
  const { rows } = await rig();
  assert.deepEqual(await rows("select relname from pg_class where relname like 'online\\_agent%' and relkind = 'r' and not relrowsecurity"), []);
  assert.deepEqual(await rows("select table_name, grantee from information_schema.role_table_grants where table_name like 'online\\_agent%' and grantee in ('anon','authenticated','PUBLIC')"), []);
  assert.deepEqual(await rows("select proname from pg_proc where proname like 'online\\_agent\\_%' and (has_function_privilege('anon', oid, 'execute') or has_function_privilege('authenticated', oid, 'execute') or not has_function_privilege('service_role', oid, 'execute'))"), []);
  assert.equal(visitorOf("2001:db8:1:2:3:4:5:6, 10.0.0.1"), "2001:db8:1:2"); assert.equal(visitorOf("203.0.113.7"), "203.0.113.7"); assert.equal(visitorOf("2001:db8::1"), "2001:db8:0:0"); assert.equal(visitorOf("2001:db8::2"), visitorOf("2001:0db8:0:0::9")); assert.equal(visitorOf(null), "unknown");
});
