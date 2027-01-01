/**
 * The store behind agents 4, 6, 7 and 8 (20270101120000), on a throwaway Postgres cluster with every migration applied. Made-up data only.
 *
 *   PATH=/usr/lib/postgresql/16/bin:$PATH node --import tsx scripts/connection-agents-shopify-listings-db-tests.mts   (not as root)
 */
import assert from "node:assert/strict";
import { readListingFacts, readOrders, type Query, type Rpc } from "../lib/integrations/shopify/commerce-read";
import { saleableUnit } from "../lib/threadflo/retail-workflow";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./security-pg17-harness";

const cluster = await startCluster("threadflo_shopify_more");
if (typeof cluster === "string") { console.log("SKIP " + cluster); process.exit(2); }
const db = cluster.client;
const q = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as T[];
const one = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await q<T>(sql, params))[0];
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, A = uuid(1), B = uuid(2), group = uuid(3), store = uuid(4), other = uuid(5), owner = uuid(6), shop = "example-caps.myshopify.com";
let passed = 0;
const check = async (name: string, run: () => Promise<void>) => { await run(); passed += 1; console.log("ok - " + name); };
const now = Date.now(), at = (minutes: number) => new Date(now + minutes * 60_000).toISOString(), gid = (n: number) => "gid://shopify/Order/" + n;
const order = (n: number, over = {}) => ({ id: gid(n), name: "#" + n, placedAt: at(-3000 + n), updatedAt: at(0), cancelledAt: null, isTest: false, financialStatus: "PAID", fulfilmentStatus: "UNFULFILLED", currency: "INR", total: 749, outstanding: 0, paymentMethods: [], linesComplete: true,
  lines: [{ id: "a" + n, title: "Ridge Cap", option: "Sand", sku: null, variant: "v1", quantity: 1, toSend: 1, total: "749" }, { id: "b" + n, title: "Trail Cap", option: null, sku: null, variant: "v9", quantity: 1, toSend: 1, total: "0" }], ...over });
const orders = (rows: object[], minute: number, business = A) => q("select record_channel_orders($1,$2,$3,$4::jsonb)", [business, shop, at(minute), JSON.stringify(rows)]);
const asked = (value: string) => ({ asked: [{ name: "Text", value }], cut: false });
const custom = async (rows: object[], minute: number, business = A, account = shop) => (await one("select record_channel_custom_lines($1,$2,$3,$4::jsonb) n", [business, account, at(minute), JSON.stringify(rows)])).n;
const held = async () => (await q("select line_id, asked->0->>'value' v from channel_custom_lines where business_id=$1 order by 1", [A])).map(row => [row.line_id, row.v]);

try {
  await db.query(PLATFORM);
  for (const file of await migrationFiles(true)) await db.query(await migrationText(file));
  await q("insert into businesses(id,name) values ($1,'Synthetic caps'),($2,'Other shop')", [A, B]);
  await q("insert into auth.users(id,email) values ($1,'owner@sample.invalid')", [owner]);
  await q("insert into business_groups(id,name,auth_business_id) values ($1,'Synthetic caps',$2)", [group, A]);
  await q("insert into user_profiles(user_id,business_id,full_name,role) values ($1,$2,'Owner','owner')", [owner, A]);
  await q("insert into company_entities(id,name,business_group_id) values ($1,'Store one',$3),($2,'Store two',$3)", [store, other, group]);
  for (const business of [A, B]) await q("insert into provider_connections(business_id,provider,account_id,access_ciphertext,granted_scope) values ($1,'shopify',$2,'v1:x','{read_products,read_orders}')", [business, shop]);
  await db.query("set role service_role"); // what the app uses: proves the grants as well as the logic

  await check("what was asked for is kept only for lines still to send, and replaced whole", async () => {
    await orders([order(1), order(2), order(3, { fulfilmentStatus: "FULFILLED" }), order(4, { cancelledAt: at(0) })], 1);
    assert.equal(await custom([{ id: gid(1), lines: [{ id: "a1", ...asked("ONE") }, { id: "b1", ...asked("TWO") }, { id: "not-on-it", ...asked("X") }] }, { id: gid(2), lines: [{ id: "a2", ...asked("THREE") }] }, { id: gid(3), lines: [{ id: "a3", ...asked("SENT") }] }, { id: gid(4), lines: [{ id: "a4", ...asked("OFF") }] }, { id: gid(99), lines: [{ id: "a", ...asked("NOWHERE") }] }], 1), 3);
    assert.deepEqual(await held(), [["a1", "ONE"], ["a2", "THREE"], ["b1", "TWO"]]);
    await custom([{ id: gid(2), lines: [] }], 2); assert.deepEqual(await held(), [["a1", "ONE"], ["b1", "TWO"]], "nothing asked for any more");
    await custom([{ id: gid(1), lines: [{ id: "a1", ...asked("OLD") }] }], 0); assert.deepEqual(await held(), [["a1", "ONE"], ["b1", "TWO"]], "a slower, older read changes nothing");
    await assert.rejects(custom([], 3, A, "other.myshopify.com"), /channel_not_connected/);
  });
  await check("too many, too long or misshapen is refused, and the error never repeats the words", async () => {
    for (const lines of [[{ id: "a1", asked: Array.from({ length: 11 }, () => ({ name: "n", value: "SECRETWORD" })) }], [{ id: "a1", ...asked("SECRETWORD".repeat(30)) }], [{ id: "a1", asked: "SECRETWORD" }], [{ id: "a1", asked: [{ name: "n" }] }]])
      await assert.rejects(custom([{ id: gid(1), lines }], 3), (error: any) => /channel_custom_invalid/.test(error.message) && !/SECRETWORD/.test(JSON.stringify(error) + error.message));
  });
  await check("the list names orders and lines, oldest first, and never the words", async () => {
    await custom([{ id: gid(2), lines: [{ id: "a2", ...asked("THREE") }] }], 3);
    const list = (await one("select channel_custom_orders($1,$2) l", [A, shop])).l;
    assert.deepEqual(list.map((row: any) => [row.id, row.name, row.lines]), [[gid(1), "#1", ["a1", "b1"]], [gid(2), "#2", ["a2"]]]);
    assert.ok(!/ONE|TWO|THREE/.test(JSON.stringify(list)));
    const page = (await one("select channel_orders_page($1,$2,'to_send','','{}',0,50) p", [A, shop])).p; assert.ok(page.total === 2 && !/ONE|TWO|THREE/.test(JSON.stringify(page)), "nor does the list of online orders");
    assert.deepEqual((await one("select channel_custom_orders($1,$2) l", [B, shop])).l, []);
  });
  await check("the words go the moment a piece is sent, the order is cancelled or Shopify no longer has it", async () => {
    const part = order(1, { fulfilmentStatus: "PARTIALLY_FULFILLED", updatedAt: at(4) }); part.lines[0].toSend = 0;
    await orders([part], 4); assert.deepEqual(await held(), [["a2", "THREE"], ["b1", "TWO"]], "the line that was sent");
    await orders([order(1, { fulfilmentStatus: "FULFILLED", updatedAt: at(5) })], 5); assert.deepEqual(await held(), [["a2", "THREE"]]);
    await custom([{ id: gid(1), lines: [{ id: "b1", ...asked("LATE") }] }], 6); assert.deepEqual(await held(), [["a2", "THREE"]], "and words that arrive after the send are not kept");
    await orders([order(2, { cancelledAt: at(6), updatedAt: at(6) })], 6); assert.deepEqual(await held(), []);
    await orders([order(5)], 6); await custom([{ id: gid(5), lines: [{ id: "a5", ...asked("FIVE") }] }], 6);
    await q("select record_channel_orders_checked($1,$2,$3,'[]',$4::jsonb)", [A, shop, at(7), JSON.stringify([gid(5)])]); assert.deepEqual(await held(), [], "deleted in Shopify");
    await orders([order(6)], 6); await custom([{ id: gid(6), lines: [{ id: "a6", ...asked("SIX") }] }], 6);
    await db.query("reset role"); await db.query("alter table channel_orders disable trigger user"); await q("update channel_orders set placed_at = now() - interval '200 days' where external_order_id=$1", [gid(6)]); await db.query("alter table channel_orders enable trigger user"); await db.query("set role service_role");
    await custom([], 7); assert.deepEqual(await held(), [], "one that grew too old");
  });
  await check("switching it off removes the words at once, and only that switch does", async () => {
    await orders([order(7)], 8); await custom([{ id: gid(7), lines: [{ id: "a7", ...asked("SEVEN") }] }], 8);
    const turn = (key: string, on: boolean) => q("select set_connection_agent($1,$2,$3,$4,null)", [A, owner, key, on]);
    await turn("custom-orders", true); await turn("listing-check", true); await turn("listing-check", false); assert.equal((await held()).length, 1);
    await turn("custom-orders", false); assert.deepEqual(await held(), []);
  });
  await check("the reasons for returns are replaced order by order, and read for one item or all", async () => {
    const back = (id: string, over = {}) => ({ id, line: "a1", variant: "v1", reason: "SIZE_TOO_SMALL", name: "Size was too small", quantity: 1, at: at(0), ...over }), put = (rows: object[], minute: number) => q("select record_channel_return_reasons($1,$2,$3,$4::jsonb)", [A, shop, at(minute), JSON.stringify(rows)]);
    await put([{ id: gid(1), returns: [back("r1"), back("r2")] }, { id: gid(77), returns: [back("r9")] }], 9);
    await put([{ id: gid(1), returns: [back("r2")] }, { id: gid(3), returns: [back("r3", { line: "a3", variant: null })] }], 10);
    await put([{ id: gid(1), returns: [] }], 8);
    assert.deepEqual((await q("select return_line_id r from channel_return_reasons order by 1")).map(row => row.r), ["r2", "r3"], "an order Threadflo never read has none, and an older read changes nothing");
  });

  const design = uuid(20), [navy, white, rust, loose, cloth, single] = [21, 22, 23, 24, 25, 26].map(uuid), [here, worker, away] = [31, 32, 33].map(uuid);
  await db.query("reset role");
  await q("insert into products(id,sku,title,category,status,business_group_id,current_entity_id,metadata) values ($1,'D1','Cotton kurta','Kurta','approved_for_sampling',$2,$3,'{}')", [design, group, store]);
  for (const [id, colour, category, metadata] of [[navy, "Navy", "Kurta", '{"size":"M"}'], [white, "White", "Kurta", "{}"], [rust, "Rust", "Kurta", "{}"], [loose, "Plain", "Kurta", '{"unit":"mtr"}'], [cloth, "Grey", "fabric", "{}"]] as const)
    await q("insert into products(id,sku,title,category,status,business_group_id,current_entity_id,parent_product_id,color,metadata) values ($1::uuid,$1::text,'Cotton kurta',$2,'approved_for_sampling',$3,$4,$5,$6,$7::jsonb)", [id, category, group, store, design, colour, metadata]);
  await q("insert into products(id,sku,title,category,status,business_group_id,current_entity_id,metadata) values ($1,'S1','No colours','Kurta','approved_for_sampling',$2,$3,'{}')", [single, group, store]);
  await q("insert into inventory_locations(id,company_entity_id,name,location_type) values ($1,$4,'Shop','store'),($2,$4,'With a karigar','external_party'),($3,$5,'Second shop','store')", [here, worker, away, store, other]);
  const pieces: [string, string, number, string, object, string?][] = [[navy, here, 3, "in_stock", {}], [navy, here, 1, "in_stock", { reservation: "" }], [navy, here, 5, "reserved", {}], [navy, here, 5, "in_stock", { reservation: { order: 1 } }], [navy, here, 5, "in_stock", { condition: "damaged" }], [navy, here, 5, "in_stock", { inventoryStage: "wip" }],
    [navy, here, 5, "in_stock", { ownership: "customer" }], [navy, worker, 7, "in_stock", {}, "elsewhere"], [navy, away, 7, "in_stock", {}, "elsewhere"], [white, here, 2, "in_stock", { inventoryStage: "finished", ownership: "own" }], [rust, here, 6, "in_stock", {}], [loose, here, 20, "in_stock", {}], [cloth, here, 9, "in_stock", {}], [single, here, 4, "in_stock", {}]];
  for (const [product, location, quantity, status, metadata] of pieces) await q("insert into inventory_units(product_id,company_entity_id,location_id,sku,quantity,status,metadata) values ($1,$2,$3,'X',$4,$5,$6::jsonb)", [product, location === away ? other : store, location, quantity, status, JSON.stringify(metadata)]);
  await q("insert into product_media(product_id,media_type,media_url,purpose) values ($1,'image','/x.png','product_photo')", [white]);
  await db.query("set role service_role");
  const unlisted = async (business = A) => (await one("select channel_unlisted_items($1,$2,$3,$4,50) u", [business, shop, group, store])).u;

  await check("nothing is said to be missing from the website until something is matched", async () => {
    await q("select record_channel_variant_observations($1,'shopify',$2,$3,true,$4::jsonb)", [A, shop, at(0), JSON.stringify([["v1", "M", "p1"], ["v2", "L", "p1"], ["v3", "M", "p2"]].map(([id, size, product]) => ({ id, productId: product, inventoryItemId: "i" + id, productTitle: "Kurta " + product, options: { colour: "Rust", size }, sku: id })))]);
    assert.deepEqual(await unlisted(), { matched: 0, unmatched: 3, items: 0, pieces: 0, rows: [] });
    const print = (await one("select fingerprint f from channel_variant_observations where business_id=$1 and external_variant_id='v1'", [A])).f;
    await q("select decide_channel_variant_mappings($1,$2,$3,$4,'shopify',$5,$6)", [A, group, owner, uuid(50), shop, JSON.stringify([{ variant: "v1", action: "confirm", product: rust, fingerprint: print }])]);
    const found = await unlisted(), same = pieces.filter(([product, , quantity, status, metadata, where]) => product === navy && !where && saleableUnit({ status, quantity, metadata: metadata as Record<string, unknown> })).reduce((sum, piece) => sum + piece[2], 0);
    assert.deepEqual(found, { matched: 1, unmatched: 2, items: 2, pieces: 6, rows: [{ id: navy, title: "Cotton kurta", colour: "Navy", size: "M", pieces: 4, photo: false }, { id: white, title: "Cotton kurta", colour: "White", size: null, pieces: 2, photo: true }] },
      "not the matched one, cloth, metres, pieces elsewhere, or an item that cannot be matched because it has no colours");
    assert.equal(found.rows[0].pieces, same, "the pieces Sell would sell, by its own rule");
    assert.equal((await unlisted(B)).matched, 0);
    // Live, an item's catalogue record can say it is sold by the metre. That table is not in these migrations, so it is made here.
    await db.query("reset role"); await q("create table item_masters(id uuid primary key, business_group_id uuid, default_unit text)"); await q("alter table products add column if not exists item_master_id uuid");
    await q("insert into item_masters values ($1,$2,'mtr')", [uuid(60), group]); await q("update products set item_master_id=$1 where id=$2", [uuid(60), white]); await q("grant select on item_masters to service_role"); await db.query("set role service_role");
    assert.deepEqual((await unlisted()).rows.map((row: any) => row.id), [navy]);
  });
  await check("a listing is found from the item or its colour, with all its choices, and only for its own stores", async () => {
    const put = (minute: number, rows: object[], complete: boolean) => q("select record_channel_listings($1,$2,$3,$4::jsonb,$5)", [A, shop, at(minute), JSON.stringify(rows), complete]);
    const of = async (item: string, entities = [store]) => (await one("select channel_listings_of($1,$2,$3,$4) l", [A, shop, item, entities])).l;
    assert.deepEqual(await of(rust), [], "not read yet");
    const facts = (id: string, photos: number | null) => ({ id, status: "ACTIVE", photos, descriptionLength: 0, soldOut: ["v2"] });
    await put(1, [facts("p1", 1), facts("p2", null)], false); await put(1, [], true);
    const [listing, ...rest] = await of(design);
    assert.deepEqual([rest.length, listing.id, listing.title, listing.photos, listing.soldOut, listing.choices.map((choice: any) => choice.id)], [0, "p1", "Kurta p1", 1, ["v2"], ["v1", "v2"]]);
    assert.equal((await of(rust)).length, 1); assert.deepEqual([await of(navy), await of(rust, [other])], [[], []]);
    await put(2, [facts("p1", 2)], false); assert.equal((await one("select count(*)::int n from channel_listings")).n, 2, "half a read removes nothing"); await put(2, [], true); assert.equal((await one("select count(*)::int n from channel_listings")).n, 1);
    await put(1, [facts("p1", 9)], false); assert.equal((await of(rust))[0].photos, 2, "an older read changes nothing");
  });
  await check("a returned piece is joined to its item, and a test order never counts", async () => {
    const reasons = async (item: string | null, entities = [store]) => (await one("select channel_return_reasons_of($1,$2,$3,$4,$5) r", [A, shop, item, entities, at(-100_000)])).r;
    assert.deepEqual((await reasons(design)).map((row: any) => [row.order, row.reason, row.quantity, row.product, row.options.size]), [["#1", "SIZE_TOO_SMALL", 1, rust, "M"]]);
    assert.deepEqual([(await reasons(navy)).length, (await reasons(rust, [other])).length], [0, 0]);
    assert.deepEqual((await reasons(null)).map((row: any) => [row.order, row.title]).sort(), [["#1", "Kurta p1"], ["#3", "Ridge Cap"]], "on its own page also those of no known item");
    await orders([order(1, { isTest: true, fulfilmentStatus: "FULFILLED", updatedAt: at(20) })], 20); assert.deepEqual(await reasons(design), []);
  });
  await check("the reader's own words fit the store, and a second read of the same shop changes nothing", async () => {
    const rpc: Rpc = async (name, args) => { const keys = Object.keys(args); return (await one(`select ${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(",")}) r`, keys.map(key => args[key] !== null && typeof args[key] === "object" ? JSON.stringify(args[key]) : args[key]))).r; };
    const money = { shopMoney: { amount: "749.00", currencyCode: "INR" } }, last = { pageInfo: { hasNextPage: false } }, node = (n: number, status: string, toSend: number) => ({ id: gid(n), name: "#" + n, createdAt: at(-60), processedAt: at(-60), updatedAt: at(29), cancelledAt: null, test: false, displayFinancialStatus: "PAID", displayFulfillmentStatus: status, currencyCode: "INR", paymentGatewayNames: [], currentTotalPriceSet: money, totalOutstandingSet: money,
      lineItems: { ...last, nodes: [{ id: "a" + n, title: "Ridge Cap", variantTitle: null, sku: null, quantity: 1, currentQuantity: 1, unfulfilledQuantity: toSend, variant: { id: "v1" }, discountedTotalSet: money }] } });
    const answers: Record<string, any> = { ThreadfloOrders: { orders: { ...last, nodes: [node(40, "UNFULFILLED", 1), node(41, "FULFILLED", 0)] } }, ThreadfloTracking: { nodes: [{ id: gid(41), fulfillments: [{ status: "SUCCESS", createdAt: at(-30), trackingInfo: [{ number: "12345678901234", company: "Delhivery" }] }] }] },
      ThreadfloCustom: { nodes: [{ id: gid(40), lineItems: { nodes: [{ id: "a40", customAttributes: [{ key: "Text", value: "SAMPLE" }] }] } }] }, ThreadfloReturned: { nodes: [{ id: gid(41), returnStatus: "RETURNED" }] },
      ThreadfloReturns: { nodes: [{ id: gid(41), returns: { nodes: [{ id: "r", status: "CLOSED", createdAt: at(-10), returnLineItems: { nodes: [{ id: "rl", quantity: 1, returnReason: "COLOR", returnReasonDefinition: null, fulfillmentLineItem: { lineItem: { id: "a41", variant: { id: "v1" } } } }] } }] } }] },
      ThreadfloSoldOut: { productVariants: { ...last, nodes: [{ id: "v1", inventoryQuantity: 0, inventoryPolicy: "DENY", inventoryItem: { tracked: true }, product: { id: "p1" } }] } }, ThreadfloListings: { products: { ...last, nodes: [{ id: "p1", status: "ACTIVE", description: "", media: { ...last, nodes: [] } }] } } };
    const query = (async (text: string, variables: any) => answers[/^query (\w+)/.exec(text)![1]] ?? { nodes: variables.ids.map((id: string) => ({ id })) }) as Query;
    for (const minute of [30, 31]) {
      await readOrders(query, rpc, { businessId: A, account: shop, since: null, deadline: Date.now() + 60_000, now: now + minute * 60_000, want: new Set(["tracking", "custom", "returns"] as const) });
      assert.equal(await readListingFacts(query, rpc, { businessId: A, account: shop, deadline: Date.now() + 60_000, now: now + minute * 60_000 }), true);
      assert.deepEqual([(await held()).filter(([line]) => line === "a40"), (await one("select tracking->0->>'number' n from channel_orders where external_order_id=$1", [gid(41)])).n, (await one("select reason from channel_return_reasons where external_order_id=$1", [gid(41)])).reason, await q("select external_product_id p, photos, sold_out from channel_listings")],
        [[["a40", "SAMPLE"]], "12345678901234", "COLOR", [{ p: "p1", photos: 0, sold_out: ["v1"] }]]);
    }
  });
  await check("nobody but the server can read or write any of it", async () => {
    for (const role of ["anon", "authenticated"]) {
      await db.query("reset role"); await db.query("set role " + role);
      for (const table of ["channel_custom_lines", "channel_listings", "channel_return_reasons"]) await assert.rejects(q("select 1 from " + table), /permission denied/);
      for (const call of ["record_channel_custom_lines($1,'x',now(),'[]')", "forget_channel_custom_lines($1)", "record_channel_listings($1,'x',now(),'[]',true)", "record_channel_return_reasons($1,'x',now(),'[]')", "channel_custom_orders($1,'x')", "channel_unlisted_items($1,'x',$1,$1,1)", "channel_item_units($1)", "channel_listings_of($1,'x',$1,'{}')", "channel_return_reasons_of($1,'x',$1,'{}',now())"])
        await assert.rejects(q("select " + call, [A]), /permission denied/, call);
    }
    await db.query("reset role"); await db.query("set role service_role");
  });
  await check("disconnecting the shop removes all of it, and no stock or sale ever moved", async () => {
    await orders([order(8)], 40); await custom([{ id: gid(8), lines: [{ id: "a8", ...asked("EIGHT") }] }], 40);
    const all = async () => one("select (select count(*) from channel_custom_lines)::int c, (select count(*) from channel_listings)::int l, (select count(*) from channel_return_reasons)::int r");
    const before = await all(); assert.ok(before.c && before.l && before.r);
    await q("select forget_channel($1)", [A]); assert.deepEqual(await all(), { c: 0, l: 0, r: 0 });
    await assert.rejects(custom([], 41), /channel_not_connected/);
    assert.deepEqual(await one("select (select count(*) from inventory_units)::int u, (select count(*) from sale_entries)::int s, (select count(*) from production_jobs)::int j"), { u: pieces.length, s: 0, j: 0 });
  });
  console.log(`\n${passed} checks passed`);
} finally {
  await cluster.stop();
}
