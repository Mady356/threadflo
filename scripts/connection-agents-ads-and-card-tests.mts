/**
 * Adverts for sold-out pieces (27) and the card inside Shopify (9). A made-up Meta, a made-up shop and a made-up database; no network.
 *   node --import tsx --test scripts/connection-agents-ads-and-card-tests.mts
 * The card itself (shopify/extensions/pieces-card) and the files for Sidekick are not run here. Only what they ask is.
 */
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { actor, business, entity, group, installFakeDatabase, otherBusiness, otherEntity, stores, uuid } from "./connection-agents/fake-db.mts";

const key = randomBytes(32).toString("hex");
Object.assign(process.env, { THREADFLO_SHOPIFY_COMMERCE: "1", META_APP_ID: "1", META_APP_SECRET: "meta-secret", META_LOGIN_CONFIG_ID: "2", META_REDIRECT_URI: "http://localhost/cb", META_TOKEN_ENCRYPTION_KEY: key,
  PROVIDER_TOKEN_ENCRYPTION_KEY: key, SHOPIFY_CLIENT_ID: "app-id", SHOPIFY_CLIENT_SECRET: "app-secret", SHOPIFY_REDIRECT_URI: "http://localhost/cb" });
const fake = installFakeDatabase(), stored = globalThis.fetch;
// readNow writes its own news on the shop's row. Everything else goes to the made-up database as it is.
globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(String(typeof input === "string" || input instanceof URL ? input : input.url));
  if (init.method === "PATCH" && url.pathname.endsWith("/provider_connections")) { Object.assign(fake.tables.provider_connections[0], JSON.parse(init.body)); return new Response(null, { status: 204 }); }
  return stored(input, init);
}) as typeof fetch;
const { encryptSecret, keyFromEnv } = await import("../lib/integrations/accounting/crypto");
const { MOST_CALLS, advertFor, productPage } = await import("../lib/integrations/meta-ads/adverts");
const { readAdverts, readAdvertsDue } = await import("../lib/server/connection-agents/readers/meta-adverts");
const { soldOutWords } = await import("../lib/server/connection-agents/agents/adverts-sold-out");
const { linesFor, listFor, viewFor } = await import("../lib/server/connection-agents/index");
const { MODULES } = await import("../lib/server/connection-agents/modules");
const { shopOfToken } = await import("../lib/integrations/shopify/session-token");
const { readNow } = await import("../lib/integrations/providers/shopify");
const { seal } = await import("../lib/integrations/providers/store");
const route = await import("../app/api/shopify-card/route");
const { middleware } = await import("../middleware");

const shop = "example-sarees.myshopify.com", site = "example-sarees.test", ads = "act_100", HOUR = 3_600_000, now = Date.now();
const day = (days: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(now + days * 24 * HOUR)), yesterday = day(-1);
const [L, XL, S, LOOSE] = [10, 11, 12, 13].map(uuid), lehenga = "gid://shopify/Product/1", dupatta = "gid://shopify/Product/2";
const choice = (id: string, size: string, item: string | null, over = {}) => ({ product: lehenga, choice: id, title: "Lehenga", options: { colour: "Maroon", size }, onSale: true, item, size: item ? size : null, colour: "Maroon", ...over });
const unit = (product: string, location: string, quantity: number, metadata: object = {}) => ({ product_id: product, location_id: location, status: "in_stock", quantity, metadata });
const advert = (id: string, over = {}) => ({ ad: id, name: "Wedding advert", spend: 640, currency: "INR", observedAt: new Date(now).toISOString(), product: lehenga, ...over });
type Setup = { on?: string[]; released?: string; adverts?: object[]; choices?: any[]; units?: object[]; jobs?: unknown; currency?: string; shopify?: boolean; expires?: string | null };
function start({ on = ["adverts-sold-out", "inside-shopify"], released = business, adverts = [advert("1")], choices = [choice("v1", "L", L), choice("v2", "XL", XL)], units = [unit(L, "here", 2), unit(XL, "here", 0)], jobs = { unsaid: 0, held: [] }, currency = "INR", shopify = true, expires = null }: Setup = {}) {
  process.env.THREADFLO_CONNECTION_AGENTS = released;
  const connection = (id: string) => ({ business_id: id, provider: "shopify", account_id: shop, account_name: "Example", access_ciphertext: seal("token"), refresh_ciphertext: null, access_expires_at: null, refresh_expires_at: null, granted_scope: ["read_products", "read_orders", "read_inventory"], last_read_summary: null, last_error: null, created_at: "2026-12-24T10:00:00+00:00" });
  fake.reset({ provider_connections: shopify ? [connection(business)] : [], accounting_connections: [], business_groups: [{ id: group, auth_business_id: business }], company_entities: [{ id: entity, business_group_id: group }, { id: otherEntity, business_group_id: group }],
    meta_ads_connections: [{ business_id: business, ad_account_id: ads, currency, token_ciphertext: encryptSecret("meta-token", keyFromEnv(key)!), token_expires_at: expires }], shopify_card_asks: [],
    inventory_locations: [{ id: "here", company_entity_id: entity, location_type: "store" }, { id: "branch", company_entity_id: otherEntity, location_type: "store" }, { id: "karigar", company_entity_id: entity, location_type: "external_party" }] });
  fake.rpc.connection_agent_switches_of = body => body.p_business === business ? Object.fromEntries(on.map(one => [one, { on: true }])) : {};
  fake.rpc.meta_adverts_of = body => { assert.deepEqual([body.p_business, body.p_account, body.p_ads_account, body.p_day], [business, shop, ads, yesterday]); return adverts; };
  fake.rpc.channel_choices_of = body => choices.filter(one => !body.p_products || body.p_products.includes(one.product));
  fake.rpc.sales_catalogue_stock_summary = body => (units as any[]).filter(one => body.p_products.includes(one.product_id));
  fake.rpc.pieces_with_karigars = () => jobs;
  fake.rpc.record_meta_adverts = () => 1;
  fake.rpc.shopify_card_asked = body => { fake.tables.shopify_card_asks = [{ business_id: body.p_business, provider_account_id: body.p_account, last_asked_at: body.p_at }]; return null; };
}
const bothShops = async () => [entity, otherEntity];
const item = async (setup?: Setup, role = "owner", where = stores) => { start(setup); return (await linesFor(actor(role), "item", entity, new URLSearchParams({ product: uuid(20) }), MODULES, where)).map(line => line.kind === "row" ? [line.title, line.detail] : line); };

// --- 27: what is asked of Meta -----------------------------------------------------------------------------------------------------
let asked: { url: URL; method: string }[] = [], answers: { insights: any[]; ads: any[] };
const PEOPLE = { targeting: { age_min: 18, geo_locations: { cities: [{ name: "Madeup City" }] } }, creative_note: "Madeup Customer +91 90000 43211" };
const link = (url: string) => ({ object_story_spec: { link_data: { link: url, message: PEOPLE.creative_note } } });
const ad = (id: string, creative: object, over = {}) => ({ id, name: "Wedding advert", creative, ...PEOPLE, ...over });
const spent = (id: string, spend = "640.00", over = {}) => ({ ad_id: id, spend, account_currency: "INR", date_start: yesterday, date_stop: yesterday, age: "25-34", ...over });
const http = (async (input: any, init: any) => {
  const url = new URL(String(input)), edge = url.pathname.split("/").pop() as "insights" | "ads";
  asked.push({ url, method: init.method });
  const at = Number(url.searchParams.get("after") ?? 0), pages = answers[edge];
  return Response.json({ data: pages[at] ?? [], paging: { cursors: { after: String(at + 1) }, ...(at + 1 < pages.length && { next: "https://graph.facebook.com/next" }) } });
}) as typeof fetch;
const meta = (insights: any[], list: any[]) => { asked = []; answers = { insights: [insights], ads: [list] }; };
const saved = () => fake.calls.filter(call => call.path.endsWith("/rpc/record_meta_adverts")).map(call => call.body);
const good = `https://www.${site}/products/Maroon-Lehenga?utm_source=meta&variant=1`;

test("27 · only two lists of Meta's can be asked for, and only read", async () => {
  start(); meta([spent("1")], [ad("1", link(good))]);
  assert.deepEqual(await readAdverts(business, http), { adverts: 1 });
  assert.deepEqual(asked.map(one => [one.method, one.url.origin + one.url.pathname]), [["GET", "https://graph.facebook.com/v27.0/act_100/insights"], ["GET", "https://graph.facebook.com/v27.0/act_100/ads"]]);
  assert.deepEqual([asked[0].url.searchParams.get("date_preset"), asked[0].url.searchParams.get("level"), asked[1].url.searchParams.get("effective_status")], ["yesterday", "ad", '["ACTIVE"]']);
  for (const { url } of asked) assert.doesNotMatch(decodeURIComponent(url.search), /targeting|audience|breakdowns|age|gender|region|email|phone|message|meta-token/i);
});

test("27 · of an advert only its id, name, spend, currency and product are kept, and nothing of people", async () => {
  start(); meta([spent("1")], [ad("1", link(good))]); await readAdverts(business, http);
  const [{ p_observed_at, ...rest }] = saved();
  assert.deepEqual(rest, { p_business: business, p_account: ads, p_adverts: [{ id: "1", day: yesterday, spend: "640.00", currency: "INR", name: "Wedding advert", host: site, handle: "maroon-lehenga" }] });
  assert.ok(Date.parse(p_observed_at)); assert.doesNotMatch(JSON.stringify(fake.calls), /Madeup|43211|25-34|meta-token/);
});

test("27 · while it is not released, off, in another currency or signed out, Meta is never asked", async () => {
  meta([spent("1")], [ad("1", link(good))]);
  start({ released: "" }); assert.equal(await readAdverts(business, http), null); assert.deepEqual(await readAdvertsDue(now + HOUR, http), { read: 0, failed: 0, left: 0 }); assert.equal(fake.calls.length, 0, "and the database is asked nothing");
  start({ released: `${business}:cash-owed` }); assert.equal(await readAdverts(business, http), null); assert.equal(fake.calls.length, 0);
  for (const setup of [{ on: [] }, { currency: "USD" }, { expires: "2020-01-01T00:00:00Z" }]) { start(setup); assert.equal(await readAdverts(business, http), null); assert.equal(saved().length, 0); }
  assert.equal(asked.length, 0);
  start(); assert.deepEqual(await readAdvertsDue(now + HOUR, http), { read: 1, failed: 0, left: 0 }); start(); assert.deepEqual(await readAdvertsDue(now - HOUR, http), { read: 0, failed: 0, left: 1 });
});

test("27 · a read has a fixed limit, and a failed one stores nothing", async () => {
  start(); asked = []; answers = { insights: Array.from({ length: 50 }, (_, i) => [spent(String(i + 1))]), ads: Array.from({ length: 50 }, (_, i) => [ad(String(i + 1), link(good))]) };
  await readAdverts(business, http); assert.equal(asked.length, MOST_CALLS.insights + MOST_CALLS.ads); assert.equal(saved()[0].p_adverts.length, MOST_CALLS.insights, "what was not read is left out");
  start(); await assert.rejects(readAdverts(business, (async () => Response.json({ error: { code: 17, message: "secret words" } }, { status: 400 })) as any), /limiting requests/); assert.equal(saved().length, 0);
});

test("27 · only an advert that runs, spent rupees and opens one product is kept", async () => {
  const kept = async (row: object, one: object) => { start(); meta([row], [one]); await readAdverts(business, http); return saved()[0].p_adverts.length; };
  assert.equal(await kept(spent("1"), ad("1", link(good))), 1);
  for (const row of [spent("1", "0"), spent("1", "640", { account_currency: "USD" }), spent("2"), spent("1", "lots")]) assert.equal(await kept(row, ad("1", link(good))), 0);
  assert.equal(await kept(spent("1"), ad("1", link(good), { adset: { end_time: new Date(now - HOUR).toISOString() } })), 0, "its dates are over"); assert.equal(await kept(spent("1"), ad("1", link(good), { adset: { end_time: new Date(now + HOUR).toISOString() } })), 1);
  const other = `https://${site}/products/other`, page = { host: site, handle: "maroon-lehenga" };
  assert.deepEqual(advertFor({ object_story_spec: { video_data: { call_to_action: { value: { link: good } } } } }), page);
  assert.deepEqual(advertFor({ asset_feed_spec: { link_urls: [{ website_url: good }] } }), page);
  for (const creative of [undefined, {}, link(`https://${site}/`), link(`https://${site}/collections/new`), link("https://wa.me/910000000000"), { ...link(good), product_set_id: "9" }, { object_story_spec: { link_data: { link: good, child_attachments: [{ link: good }, { link: other }] } } }, { object_story_spec: { link_data: { link: `https://${site}/`, child_attachments: [{ link: good }] } } }])
    assert.equal(advertFor(creative), null, JSON.stringify(creative));
  assert.deepEqual(productPage(`https://${site}/en-in/collections/new/products/a%20b/`), { host: site, handle: "a b" });
  for (const wrong of ["", "nonsense", "javascript:/products/x", `https://${site}/products/`, `https://${site}/products/a/reviews`, `https://${site}/products/%E0%A4%A`]) assert.equal(productPage(wrong), null, wrong);
});

test("27 · where each product's page is, asked of Shopify only while this is on", async () => {
  let names: string[] = [], saves: { name: string; args: any }[] = [], broken = false;
  const none = { pageInfo: { hasNextPage: false }, nodes: [] as any[] };
  const shopify = (async (_url: any, init: any) => {
    const { query } = JSON.parse(init.body), name = /^query (\w+)/.exec(query)![1]; names.push(name); assert.doesNotMatch(query, /mutation/);
    if (broken && name === "ThreadfloProductPages") return new Response("{}", { status: 400 });
    const data: Record<string, unknown> = { ThreadfloConnectionCheck: { shop: { name: "Example", myshopifyDomain: shop, currencyCode: "INR" }, productsCount: { count: 1 }, locations: { nodes: [] } }, ThreadfloOrders: { orders: none }, ThreadfloVariants: { productVariants: none },
      ThreadfloProductPages: { products: { ...none, nodes: [{ id: lehenga, handle: "maroon-lehenga", onlineStoreUrl: `https://www.${site}/products/maroon-lehenga` }, { id: dupatta, handle: "hidden", onlineStoreUrl: null }] } } };
    assert.ok(data[name], name); return Response.json({ data: data[name] });
  }) as typeof fetch;
  const save = async (name: string, args: any) => { saves.push({ name, args }); return []; }, read = (what: "all" | "orders") => { names = []; saves = []; return readNow(business, shopify, save as any, what); }, pages = () => saves.filter(one => one.name === "record_channel_product_pages").map(one => [one.args.p_pages, one.args.p_complete]);
  start({ on: ["inside-shopify"] }); await read("all"); assert.ok(!names.includes("ThreadfloProductPages")); assert.ok(!("pagesAskedAt" in fake.tables.provider_connections[0].last_read_summary));
  fake.rpc.connection_agent_switches_of = () => ({ "adverts-sold-out": { on: true } });
  await read("orders"); assert.deepEqual(pages(), [[[{ id: lehenga, handle: "maroon-lehenga", host: site }], false], [[], true]], "as soon as it is on; a product that is not on the website has no page");
  await read("orders"); assert.ok(!names.includes("ThreadfloProductPages"), "then with the products, once a day"); await read("all"); assert.ok(names.includes("ThreadfloProductPages"));
  broken = true; assert.deepEqual(await read("all"), { ok: true }); assert.equal(pages().length, 0); assert.equal(fake.tables.provider_connections[0].last_read_summary.pagesFailed, true);
});

// --- 27: what the owner reads ------------------------------------------------------------------------------------------------------
test("27 · the line: what was spent, and the size that is gone", async () => {
  assert.deepEqual(await item(), [["Advert running", "₹640 spent yesterday · XL is sold out"]]);
  assert.deepEqual(await item({ adverts: [advert("1"), advert("2", { spend: "96.50" })] }), [["2 adverts running", "₹736.50 spent yesterday · XL is sold out"]]);
  assert.deepEqual(await item({ units: [unit(L, "here", 0), unit(XL, "here", 0)] }), [["Advert running", "₹640 spent yesterday · every size is sold out"]]);
  assert.deepEqual(await item({ units: [unit(L, "here", 2), unit(XL, "here", 1)] }), [], "nothing is gone"); assert.deepEqual(await item({ adverts: [] }), []);
  const pc = { pieces: 0, unsure: 0 }, out = new Map([[L, pc], [XL, pc], [S, pc]]), have = (one: string) => new Map([...out, [one, { pieces: 1, unsure: 0 }]]);
  const three = [choice("a", "S", S), choice("b", "L", L), choice("c", "XL", XL)]; assert.equal(soldOutWords(three, have(S)), "L and XL are sold out");
  assert.equal(soldOutWords([choice("a", "L", L, { options: {} })], out), "it is sold out");
  assert.equal(soldOutWords([choice("a", "L", L), choice("b", "XL", XL, { options: { colour: "Rust", size: "XL" } })], have(L)), "Rust / XL is sold out");
  assert.equal(soldOutWords([choice("a", "L", L, { options: { colour: "Rust" } }), choice("b", "L", XL, { options: { colour: "Sand" } })], out), "all of it is sold out");
});

test("27 · a piece of unknown size, one never counted and one in another shop are not sold out", async () => {
  const loose = [choice("v1", "L", L), choice("v2", "XL", LOOSE, { size: null })];
  assert.deepEqual(await item({ choices: loose, units: [unit(L, "here", 2), unit(LOOSE, "here", 1)] }), [], "a piece with no size written may be the one");
  assert.deepEqual(await item({ choices: loose, units: [unit(L, "here", 2), unit(LOOSE, "here", 0), unit(LOOSE, "here", 1, { pieceSize: "S" })] }), [["Advert running", "₹640 spent yesterday · XL is sold out"]], "one that says it is another size is not it");
  assert.deepEqual(await item({ units: [unit(L, "here", 2)] }), [], "nobody ever counted XL");
  assert.deepEqual(await item({ units: [unit(L, "here", 2), unit(XL, "branch", 1)] }, "owner", bothShops), [], "the other shop has one"); assert.equal((await item({ units: [unit(L, "here", 2), unit(XL, "karigar", 4)] })).length, 1, "a piece with a karigar cannot be sold");
});

test("27 · no claim on an unmatched product, a size not sold online, or a shop that is not connected", async () => {
  assert.deepEqual(await item({ choices: [choice("v1", "L", L), choice("v2", "XL", null)] }), [], "not matched"); assert.deepEqual(await item({ choices: [] }), []);
  assert.deepEqual(await item({ units: [unit(L, "here", 0), unit(XL, "here", 0)], choices: [choice("v1", "L", L), choice("v2", "XL", null)] }), [["Advert running", "₹640 spent yesterday · L is sold out"]], "and with one unmatched, never every size");
  assert.deepEqual(await item({ choices: [choice("v1", "L", L), choice("v2", "XL", XL, { onSale: false })] }), [], "the shop does not sell it online");
  assert.deepEqual(await item({ shopify: false }), []); assert.ok(!fake.calls.some(call => call.path.includes("meta_adverts_of")));
  assert.deepEqual(await item({ adverts: [advert("1"), advert("1", { product: dupatta })] }), [], "one address, two products");
  assert.deepEqual(await item({ adverts: [advert("1", { currency: "USD" })] }), [], "not rupees");
});

test("27 · only an owner or admin, only while on, and its list opens Meta's own page", async () => {
  for (const role of ["sales", "manager", "viewer"]) assert.deepEqual(await item({}, role), [], role); assert.equal((await item({}, "admin")).length, 1);
  assert.deepEqual(await item({ on: [] }), []); assert.deepEqual(await item({ released: "" }), []); assert.equal(fake.calls.length, 0);
  start(); const view = (await viewFor(actor(), "adverts-sold-out", "list", new URLSearchParams(), entity, MODULES, stores))!;
  assert.deepEqual(view.sections, [{ heading: "1 advert", rows: [{ title: "Wedding advert", detail: "₹640 spent yesterday · XL is sold out", href: `/more/products/${XL}` }] }]); assert.match(view.bottom!, /^Read from Meta /);
  assert.deepEqual(view.actions, [{ kind: "link", label: "Open your adverts in Meta", href: "https://www.facebook.com/adsmanager", external: true }]);
  assert.equal((await listFor(actor(), "meta_ads", MODULES, stores)).find(one => one.number === 27)?.count, "1 advert"); assert.equal(await viewFor(actor("sales"), "adverts-sold-out", "list", new URLSearchParams(), entity, MODULES, stores), null);
});

// --- 9: the card's question --------------------------------------------------------------------------------------------------------
const b64 = (value: unknown) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
const sign = (claims: object = {}, secret = "app-secret", header: object = { alg: "HS256", typ: "JWT" }) => {
  const seconds = Math.floor(Date.now() / 1000), body = `${b64(header)}.${b64({ iss: `https://${shop}/admin`, dest: `https://${shop}`, aud: "app-id", sub: "42", exp: seconds + 60, nbf: seconds - 1, iat: seconds - 1, jti: "j", sid: "s", ...claims })}`;
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
};
const ask = async (token: string | null, body: unknown = { product: lehenga }) => { const answer = await route.POST(new Request("https://app.threadflo.in/api/shopify-card", { method: "POST", headers: token === null ? {} : { authorization: `Bearer ${token}` }, body: typeof body === "string" ? body : JSON.stringify(body) })); return [answer.status, await answer.json()] as const; };
const NO = [404, { error: "Not found" }] as const, asks = () => fake.calls.filter(call => call.path.includes("shopify_card_asked")).length;
const held = (product: string, pieces: number, due: string | null) => ({ product, pieces, with: [{ entity, name: "Madeup Karigar", due }] });

test("9 · a good token is answered with counts and dates, and nothing else", async () => {
  start({ units: [unit(L, "here", 2), unit(L, "branch", 1), unit(XL, "here", 0)], jobs: { unsaid: 0, held: [held(L, 1, "2027-01-05"), held(XL, 1, "2027-01-07")] } });
  const [status, answer] = await ask(sign());
  assert.deepEqual([status, answer], [200, { products: [{ product: lehenga, choices: 2, matched: 2, inShop: 3, noSize: 0, withKarigar: 2, maybeMore: false, due: "2027-01-07" }], more: false }]);
  for (const [name, value] of Object.entries(answer.products[0])) assert.ok(name === "product" ? value === lehenga : value === null || ["number", "boolean"].includes(typeof value) || /^\d{4}-\d{2}-\d{2}$/.test(String(value)), name);
  assert.doesNotMatch(JSON.stringify(answer), /Madeup|Maroon|price|INR|customer/i); assert.ok(!fake.calls.some(call => /channel_orders|sales_visits|ciphertext/.test(call.path)), "no order, sale or stored token is looked at");
});

test("9 · what is not known is never zero", async () => {
  const one = async (setup: Setup) => { start(setup); return (await ask(sign()))[1].products[0]; };
  assert.deepEqual(await one({ choices: [choice("v1", "L", null)] }), { product: lehenga, choices: 1, matched: 0, inShop: null, noSize: 0, withKarigar: null, maybeMore: false, due: null }); assert.equal((await one({ choices: [] })).choices, 0);
  assert.equal((await one({ units: [] })).inShop, null, "never counted"); assert.deepEqual(await one({ choices: [choice("v2", "XL", LOOSE, { size: null })], units: [unit(LOOSE, "here", 2)], jobs: { unsaid: 0, held: [held(LOOSE, 2, day(1))] } }).then(({ inShop, noSize, withKarigar, maybeMore }) => [inShop, noSize, withKarigar, maybeMore]), [0, 2, null, true]);
  assert.deepEqual(await one({ jobs: null }).then(({ withKarigar, maybeMore }) => [withKarigar, maybeMore]), [null, true]); assert.deepEqual(await one({ jobs: { unsaid: 1, held: [held(L, 1, day(1)), held(XL, 2, null)] } }).then(({ withKarigar, maybeMore, due }) => [withKarigar, maybeMore, due]), [3, true, null], "one has no date, so none is given");
});

test("9 · the products that have pieces with a karigar, for Sidekick's question", async () => {
  start({ choices: [choice("v1", "L", L), choice("v2", "M", S, { product: dupatta })], jobs: { unsaid: 0, held: [held(S, 4, "2027-01-09")] } });
  const [, answer] = await ask(sign(), { withKarigar: true }); assert.deepEqual(answer.products.map((one: any) => [one.product, one.withKarigar, one.due]), [[dupatta, 4, "2027-01-09"]]);
});

test("9 · a token that is wrong in any way gets the one refusal, and the database is not asked", async () => {
  start(); const seconds = Math.floor(Date.now() / 1000), other = "other-shop.myshopify.com", swapped = sign().split(".");
  swapped[1] = b64({ ...JSON.parse(Buffer.from(swapped[1], "base64url").toString()), dest: `https://${other}` });
  const wrong: [string, string | null][] = [["none", null], ["empty", ""], ["not a token", "abc"], ["wrong secret", sign({}, "another-secret")], ["changed after signing", swapped.join(".")], ["no signature", sign().split(".").slice(0, 2).join(".") + "."], ["alg none", sign({}, "app-secret", { alg: "none" })], ["padded", sign() + "="],
    ["expired", sign({ exp: seconds - 1 })], ["no expiry", sign({ exp: undefined })], ["not yet", sign({ nbf: seconds + 30 })], ["another app", sign({ aud: "other-app" })], ["issuer of another shop", sign({ iss: `https://${other}/admin` })], ["not Shopify's address", sign({ dest: "https://evil.test", iss: "https://evil.test/admin" })]];
  for (const [what, token] of wrong) assert.deepEqual(await ask(token), NO, what); assert.equal(fake.calls.length, 0);
  assert.equal(shopOfToken(sign({}, ""), { clientId: "app-id", clientSecret: "" }), null, "a missing secret proves nothing"); assert.equal(shopOfToken(sign(), { clientId: "app-id", clientSecret: "app-secret" }), shop);
  assert.deepEqual(await ask(sign({ dest: `https://${other}`, iss: `https://${other}/admin` })), NO, "a good token of a shop that is not connected"); assert.equal(asks(), 0);
});

test("9 · off, not released, two businesses or a question it cannot read: the same refusal", async () => {
  start({ released: "" }); assert.deepEqual(await ask(sign()), NO); assert.equal(fake.calls.length, 0);
  for (const setup of [{ on: [] }, { on: ["adverts-sold-out"] }, { released: `${business}:can-go-today` }, { shopify: false }]) { start(setup); assert.deepEqual(await ask(sign()), NO, JSON.stringify(setup)); assert.equal(asks(), 0); }
  start({ released: `${business},${otherBusiness}` }); fake.tables.provider_connections.push({ ...fake.tables.provider_connections[0], business_id: otherBusiness }); assert.equal((await ask(sign()))[0], 200, "the other has it off");
  fake.rpc.connection_agent_switches_of = () => ({ "inside-shopify": { on: true } }); assert.deepEqual(await ask(sign()), NO, "two businesses share the shop");
  start(); for (const body of ["{", "null", {}, { product: "1" }, { product: "gid://shopify/Customer/1" }, { withKarigar: "yes" }, "x".repeat(5000)]) assert.deepEqual(await ask(sign(), body), NO, String(body)); assert.equal(asks(), 0);
  start(); fake.broken.add("channel_choices_of"); assert.deepEqual(await ask(sign()), [503, { error: "Not done" }]);
});

test("9 · one address passes the sign-in wall, for the two kinds of question only, and only Shopify's page may ask", async () => {
  const through = async (path: string, method: string) => (await middleware(new NextRequest(`https://app.threadflo.in${path}`, { method, headers: { host: "app.threadflo.in" } }))).headers.get("x-middleware-next") === "1";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "";
  assert.deepEqual([await through("/api/shopify-card", "POST"), await through("/api/shopify-card", "OPTIONS")], [true, true]);
  for (const [path, method] of [["/api/shopify-card", "GET"], ["/api/shopify-card/x", "POST"], ["/api/shopify-cards", "POST"], ["/api/connection-agents", "POST"]]) assert.equal(await through(path, method), false, path);
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  const before = route.OPTIONS(); assert.equal(before.status, 204); assert.equal(before.headers.get("access-control-allow-origin"), "https://extensions.shopifycdn.com");
});

test("9 · in Threadflo it adds no line, and says when Shopify last asked", async () => {
  const row = async () => (await listFor(actor(), "shopify", MODULES, stores)).find(one => one.number === 9)!.count;
  start({ on: ["inside-shopify"] }); assert.deepEqual(MODULES["inside-shopify"].lines, undefined); assert.equal(await row(), "Shopify has not asked yet"); await ask(sign()); assert.match((await row())!, /^Last asked \d/);
});
