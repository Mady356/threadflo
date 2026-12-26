/**
 * Shopify orders, products and stock: a made-up shop read into a throwaway Postgres with every migration applied.
 *   PATH=/usr/lib/postgresql/16/bin:$PATH node --import tsx scripts/shopify-commerce-read-tests.mts   (not as root)
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as commerce from "../lib/integrations/shopify/commerce-read";
import { buildReview } from "../lib/integrations/shopify/variant-review";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./security-pg17-harness";
const { ORDERS_QUERY, VARIANTS_QUERY, orderRow, readCatalogue, readOrders } = commerce;

// The queries themselves: read-only, and nothing about the buyer.
for (const query of [ORDERS_QUERY, VARIANTS_QUERY]) {
  assert.match(query, /^query /);
  assert.doesNotMatch(query, /mutation|customer|email|phone|address|note|tags|firstName|lastName|clientIp|customAttributes/i);
}

const usd = (amount: string, currencyCode = "INR") => ({ shopMoney: { amount, currencyCode } });
const T = Date.parse("2026-12-24T10:00:00Z"), iso = (ms: number) => new Date(ms).toISOString();
const order = (n: number, patch: Record<string, unknown> = {}) => ({
  id: `gid://shopify/Order/${n}`, name: `#${n}`, createdAt: iso(T - 86_400_000), processedAt: iso(T - 86_400_000), updatedAt: iso(T - 3_600_000 + n * 1000), cancelledAt: null, test: false,
  displayFinancialStatus: "PENDING", displayFulfillmentStatus: "UNFULFILLED", currencyCode: "INR", paymentGatewayNames: ["Cash on Delivery (COD)"],
  currentTotalPriceSet: usd("1498.10"), totalOutstandingSet: usd("1498.10"),
  lineItems: { pageInfo: { hasNextPage: false }, nodes: [{ id: `l${n}`, title: "Trail Cap", variantTitle: "Olive", sku: "CAP-7", currentQuantity: 2, unfulfilledQuantity: 2, variant: { id: "v1" }, discountedTotalSet: usd("1498.10") }] },
  ...patch,
});
const variant = (n: number, patch: Record<string, unknown> = {}) => ({
  id: `v${n}`, sku: `CAP-${n}`, inventoryQuantity: n, selectedOptions: [{ name: " Colour ", value: "Olive" }], inventoryItem: { id: `i${n}`, tracked: true }, product: { id: "p1", title: "Trail Cap" }, ...patch,
});
/** A shop that pages, and records each filter it was sent. */
function shop(data: { orders?: any[]; variants?: any[]; failAt?: number; repeatCursor?: boolean }, size = 2) {
  const filters: string[] = []; let calls = 0;
  const query = async (text: string, variables: any): Promise<any> => {
    calls += 1;
    if (data.failAt === calls) throw new Error("shop went away");
    const all = text === ORDERS_QUERY ? data.orders ?? [] : data.variants ?? [], start = Number(variables.after ?? 0);
    if (variables.filter) filters.push(variables.filter);
    const page = { nodes: all.slice(start, start + size), pageInfo: { hasNextPage: start + size < all.length, endCursor: data.repeatCursor ? "0" : String(start + size) } };
    return text === ORDERS_QUERY ? { orders: page } : { productVariants: page };
  };
  return { query: query as commerce.Query, filters };
}
assert.throws(() => orderRow(order(1, { currentTotalPriceSet: usd("10", "USD") }) as never), /could not read/, "a total in another currency is refused, not relabelled");

const cluster = await startCluster("threadflo_shopify_read");
if (typeof cluster === "string") { console.log("SKIP " + cluster); process.exit(2); }
const db = cluster.client, q = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as any[];
try {
  await db.query(PLATFORM);
  for (const file of await migrationFiles(true)) await db.query(await migrationText(file));
  const A = randomUUID(), B = randomUUID(), account = "example-caps.myshopify.com";
  await q("insert into businesses(id,name) values ($1,'Synthetic caps'),($2,'Other shop')", [A, B]);
  await db.query("set role service_role"); // what the app uses: proves the grants as well as the logic
  const rpc: commerce.Rpc = async (name, args) => {
    const keys = Object.keys(args);
    const values = keys.map(k => (args[k] !== null && typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k]));
    return (await q(`select ${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(",")}) r`, values))[0].r;
  };
  const far = Date.now() + 60_000, at = (businessId: string, now = T) => ({ businessId, account, deadline: far, now });
  const orders = (business = A) => q("select order_name n, total::text, outstanding::text, fulfilment_status f, lines, lines_complete c from channel_orders where business_id=$1 order by external_order_id", [business]);

  // Every page is stored, once, however often it is read.
  const first = shop({ orders: [order(1), order(2), order(3)] });
  const read = await readOrders(first.query, rpc, { ...at(A), since: null });
  assert.deepEqual(read, { read: 3, upTo: order(3).updatedAt, complete: true });
  await readOrders(shop({ orders: [order(1), order(2), order(3)] }).query, rpc, { ...at(A), since: null });
  assert.deepEqual((await orders()).map(o => o.n), ["#1", "#2", "#3"], "no order is counted twice");
  assert.equal((await orders())[0].total, "1498.10");
  assert.equal(first.filters[0], `updated_at:>='${iso(T - 60 * 86_400_000)}'`, "the first read asks for 60 days");

  // The next read asks only for changes, with a small overlap, and a newer copy wins whichever finishes last.
  const next = shop({ orders: [order(2, { displayFulfillmentStatus: "FULFILLED", updatedAt: iso(T) })] });
  await readOrders(next.query, rpc, { ...at(A, T + 1000), since: read.upTo });
  assert.equal(next.filters[0], `updated_at:>='${iso(Date.parse(read.upTo!) - 600_000)}'`);
  assert.equal((await orders())[1].f, "FULFILLED");
  await readOrders(shop({ orders: [order(2)] }).query, rpc, { ...at(A, T + 2000), since: null });
  assert.equal((await orders())[1].f, "FULFILLED", "a slow, older read cannot undo a newer order");

  // Interrupted reads keep what arrived and say where to carry on.
  const late = await readOrders(shop({ orders: [order(8)] }).query, rpc, { ...at(A), since: read.upTo, deadline: 0 });
  assert.deepEqual(late, { read: 0, upTo: read.upTo, complete: false });
  await assert.rejects(readOrders(shop({ orders: [order(4), order(5), order(6)], failAt: 2 }).query, rpc, { ...at(A), since: null }), /went away/);
  assert.equal((await orders()).length, 5, "the page before the failure is kept");
  await assert.rejects(readOrders(shop({ orders: [order(1), order(2), order(3), order(4)], repeatCursor: true }).query, rpc, { ...at(A), since: null }), /could not read/, "a repeating cursor stops");
  await readOrders(shop({ orders: [order(7, { lineItems: { ...order(7).lineItems, pageInfo: { hasNextPage: true } } })] }).query, rpc, { ...at(A), since: null });
  assert.equal((await orders()).find(o => o.n === "#7").c, false, "an order with more lines than were read is marked");

  // Another business connected to the same address sees only its own copy.
  await readOrders(shop({ orders: [order(1)] }).query, rpc, { ...at(B), since: null });
  assert.equal((await orders(B)).length, 1);
  assert.equal((await orders()).length, 6);

  // What Sales lists: a page at a time, in this business and shop only, and every order in exactly one of the two lists.
  const page = async (view: string, find = "", variants: string[] = [], offset = 0, limit = 50, business = A, shopName = account) => {
    const { total, orders: rows } = (await q("select channel_orders_page($1,$2,$3,$4,$5,$6,$7) r", [business, shopName, view, find, variants, offset, limit]))[0].r;
    assert.ok(rows.every((o: any) => !("business_id" in o))); return { total, names: rows.map((o: any) => o.order_name) };
  };
  await readOrders(shop({ orders: [order(20, { cancelledAt: iso(T), processedAt: iso(T - 60_000) }), order(21, { processedAt: iso(T), lineItems: { pageInfo: { hasNextPage: false }, nodes: [{ id: "l", title: "100% Wool_Cap", variantTitle: null, sku: null, currentQuantity: 1, unfulfilledQuantity: 1, variant: { id: "v9" }, discountedTotalSet: usd("5") }] } })] }).query, rpc, { ...at(A, T + 9000), since: null });
  const open = await page("to_send"), done = await page("done");
  assert.equal(open.total + done.total, (await orders()).length); assert.deepEqual(done.names.sort(), ["#2", "#20"], "sent and cancelled"); assert.equal(open.names[0], "#21", "newest first");
  assert.deepEqual([(await page("to_send", "", [], 1, 2)).names.length, (await page("to_send", "", [], 1, 2)).total], [2, open.total]);
  assert.deepEqual((await page("to_send", "#21")).names, ["#21"]); assert.deepEqual((await page("to_send", "wool_c")).names, ["#21"]);
  assert.equal((await page("to_send", "100_")).total, 0, "a search never works as a pattern"); assert.equal((await page("to_send", "cap-7")).total, open.total - 1);
  assert.deepEqual((await page("to_send", "UF-label", ["v9"])).names, ["#21"], "the variant behind a scanned label");
  assert.equal((await page("to_send", "", [], 0, 50, B)).total, 1); assert.equal((await page("to_send", "", [], 0, 50, A, "other.myshopify.com")).total, 0);

  // Products and stock.
  const levels = async () => Object.fromEntries((await q("select external_variant_id v, available a from channel_stock_levels where business_id=$1", [A])).map(r => [r.v, r.a]));
  const live = async () => (await q("select external_variant_id v from channel_variant_observations where business_id=$1 and deleted_at is null order by 1", [A])).map(r => r.v);
  const all = [variant(1), variant(2), variant(3, { inventoryItem: { id: "i3", tracked: false } })];
  assert.deepEqual(await readCatalogue(shop({ variants: all }).query, rpc, at(A)), { variants: 3, complete: true });
  assert.deepEqual(await levels(), { v1: 1, v2: 2, v3: null }, "an untracked item is unknown, not zero");
  assert.deepEqual(await live(), ["v1", "v2", "v3"]);
  assert.deepEqual((await q("select options from channel_variant_observations where business_id=$1 limit 1", [A]))[0].options, { colour: "Olive" });
  await assert.rejects(readCatalogue(shop({ variants: [variant(1), variant(2), variant(4)], failAt: 2 }).query, rpc, at(A, T + 1000)), /went away/);
  assert.deepEqual(await live(), ["v1", "v2", "v3"], "a broken read never makes a product disappear");
  assert.deepEqual(Object.keys(await levels()).sort(), ["v1", "v2", "v3"]);
  await readCatalogue(shop({ variants: [variant(1), variant(2, { inventoryQuantity: -1 })] }).query, rpc, at(A, T + 2000));
  assert.deepEqual(await live(), ["v1", "v2"], "a complete read removes what the shop no longer has");
  assert.deepEqual(await levels(), { v1: 1, v2: -1 }, "oversold stays negative");

  // What can be compared: matches that still hold, with the pieces of them waiting to be sent. Counted the way the matching screen counts.
  await db.query("reset role");
  const owner = randomUUID(), group = randomUUID(), design = randomUUID(), [olive, rust, slate, sand] = [1, 2, 3, 4].map(() => randomUUID());
  await q("insert into auth.users(id,email) values ($1,'owner@sample.invalid')", [owner]);
  await q("insert into business_groups(id,name,auth_business_id) values ($1,'Synthetic caps',$2)", [group, A]);
  await q("insert into user_profiles(user_id,business_id,full_name,role) values ($1,$2,'Owner','owner')", [owner, A]);
  await q("insert into products(id,sku,title,category,status,business_group_id,metadata) values ($1,'D1','Trail Cap','Headwear','approved_for_sampling',$2,'{}')", [design, group]);
  for (const [i, id] of [olive, rust, slate, sand].entries()) await q("insert into products(id,sku,title,category,status,business_group_id,parent_product_id,metadata) values ($1,$2,$3,'Headwear','approved_for_sampling',$4,$5,'{}')", [id, "C" + i, "Trail Cap " + i, group, design]);
  await db.query("set role service_role");
  const five = [1, 2, 3, 4, 5].map(n => variant(n + 10, n === 3 ? { inventoryItem: { id: "i13", tracked: false } } : {}));
  await readCatalogue(shop({ variants: five }).query, rpc, at(A, T + 20_000));
  const matches = async (business = A, shopName = account) => (await q("select channel_stock_matches($1,$2) r", [business, shopName]))[0].r;
  const seen = async () => (await q("select channel_variant_review_data($1,$2,$3,'shopify',$4) r", [A, group, owner, account]))[0].r;
  const review = async () => { const { counts, items } = buildReview(account, await seen()); return items.length - counts.confirmed - counts.rejected; };
  const decide = async (list: [string, string, string?][]) => { const prints = Object.fromEntries((await seen()).observations.map((o: any) => [o.id, o.fingerprint]));
    return (await q("select decide_channel_variant_mappings($1,$2,$3,$4,'shopify',$5,$6) r", [A, group, owner, randomUUID(), account, JSON.stringify(list.map(([v, action, product]) => ({ variant: v, action, ...(product && { product }), fingerprint: prints[v] })))]))[0].r; };
  assert.deepEqual([(await matches()).items, (await matches()).unmatched, (await matches()).toReview, await review()], [[], 5, 5, 5], "nothing matched yet");
  assert.equal((await decide([["v11", "confirm", olive], ["v12", "confirm", rust], ["v13", "confirm", slate], ["v14", "reject"]])).applied, 4);
  const sells = (n: number, toSend: number, over = {}) => order(n, { updatedAt: iso(T + n), lineItems: { pageInfo: { hasNextPage: false }, nodes: [{ id: "x" + n, title: "Trail Cap", variantTitle: null, sku: null, currentQuantity: 3, unfulfilledQuantity: toSend, variant: { id: "v11" }, discountedTotalSet: usd("5") }] }, ...over });
  await readOrders(shop({ orders: [sells(31, 2), sells(32, 1, { displayFulfillmentStatus: "PARTIALLY_FULFILLED" }), sells(33, 0, { displayFulfillmentStatus: "FULFILLED" }), sells(34, 3, { cancelledAt: iso(T) }), sells(35, 3, { displayFulfillmentStatus: "RESTOCKED" })] }).query, rpc, { ...at(A, T + 21_000), since: null });
  const both = await matches();
  assert.deepEqual(both.items.map((i: any) => [i.product, i.available, i.waiting]), [[olive, 11, 3], [rust, 12, 0], [slate, null, 0]], "waiting: two and one, not the sent, cancelled or restocked");
  assert.deepEqual([both.items[0].title, both.items[0].options], ["Trail Cap", { colour: "Olive" }]); assert.equal(Date.parse(both.readAt), T + 20_000);
  assert.deepEqual([both.unmatched, both.toReview, await review()], [1, 1, 1], "a refused item is decided");
  // Changed or removed in Shopify, or archived here: no longer compared until a person looks again.
  await readCatalogue(shop({ variants: [variant(11, { sku: "NEW" }), five[1], five[2], five[3]] }).query, rpc, at(A, T + 30_000));
  await db.query("reset role"); await q("update products set status='archived' where id=$1", [rust]); await db.query("set role service_role");
  assert.deepEqual((await matches()).items.map((i: any) => i.product), [slate]); assert.deepEqual([(await matches()).unmatched, (await matches()).toReview, await review()], [2, 2, 2]);
  await readCatalogue(shop({ variants: five.slice(0, 2) }).query, rpc, at(A, T + 40_000));
  assert.deepEqual([(await matches()).items.map((i: any) => i.product), (await matches()).unmatched, (await matches()).toReview, await review()], [[olive], 1, 3, 3], "two decided items are gone from Shopify");
  for (const [business, shopName] of [[B, account], [A, "other.myshopify.com"]]) assert.deepEqual(await matches(business, shopName), { items: [], readAt: null, toReview: 0, unmatched: 0 });

  // Nothing of Threadflo's own moved, and no signed-in browser can read the shop's orders directly.
  assert.deepEqual((await q("select (select count(*) from sale_entries)::int s, (select count(*) from inventory_units)::int u, (select count(*) from sales_orders)::int o"))[0], { s: 0, u: 0, o: 0 });
  for (const role of ["anon", "authenticated"]) {
    await db.query(`reset role; set role ${role}`);
    for (const table of ["channel_orders", "channel_stock_levels"]) await assert.rejects(q(`select 1 from ${table}`), /permission denied/);
    await assert.rejects(q("select record_channel_orders($1,'x',now(),'[]')", [A]), /permission denied/);
    await assert.rejects(q("select channel_orders_page($1,'x','done','','{}',0,5)", [A]), /permission denied/);
    await assert.rejects(q("select channel_stock_matches($1,'x')", [A]), /permission denied/);
  }
  console.log("PASS Shopify orders, products and stock: paging, repeat reads, late and broken reads, business scope, grants, no buyer details, what can be compared, no change to Threadflo stock or sales");
} finally { await cluster.stop?.(); }
