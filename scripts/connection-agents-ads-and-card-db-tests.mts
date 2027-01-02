/**
 * The store behind agents 27 and 9 (20270101160000_adverts), on a throwaway Postgres cluster with every migration applied. Made-up data only.
 *
 *   PATH=/usr/lib/postgresql/16/bin:$PATH node --import tsx scripts/connection-agents-ads-and-card-db-tests.mts   (not as root)
 */
import assert from "node:assert/strict";
import { readRunningAdverts } from "../lib/integrations/meta-ads/adverts";
import { readPages } from "../lib/integrations/shopify/commerce-read";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./security-pg17-harness";

const cluster = await startCluster("threadflo_adverts");
if (typeof cluster === "string") { console.log("SKIP " + cluster); process.exit(2); }
const db = cluster.client;
const q = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as T[];
const one = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await q<T>(sql, params))[0];
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, A = uuid(1), B = uuid(2), group = uuid(3), store = uuid(4), owner = uuid(6), design = uuid(20), large = uuid(21), other = uuid(22);
const shop = "example-sarees.myshopify.com", site = "example-sarees.test", ads = "act_100", DAY = "2026-12-31", now = Date.now(), at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
let passed = 0;
const check = async (name: string, run: () => Promise<void>) => { await run(); passed += 1; console.log("ok - " + name); };
const advert = (id: string, over = {}) => ({ id, day: DAY, name: "Advert " + id, spend: "640.00", currency: "INR", host: site, handle: "lehenga", ...over });
const record = async (rows: object[], minute: number, business = A, account = ads) => (await one("select record_meta_adverts($1,$2,$3,$4::jsonb) n", [business, account, at(minute), JSON.stringify(rows)])).n;
const pages = (rows: object[], minute: number, complete = false, account = shop) => q("select record_channel_product_pages($1,$2,$3,$4::jsonb,$5)", [A, account, at(minute), JSON.stringify(rows), complete]);
const found = async (item: string | null = null, business = A, day = DAY) => (await one("select meta_adverts_of($1,$2,$3,$4,$5) a", [business, shop, ads, day, item])).a.map((row: any) => [row.ad, row.product]);
const choices = async (products: string[] | null, business = A) => (await one("select channel_choices_of($1,$2,$3) c", [business, shop, products])).c;

try {
  await db.query(PLATFORM);
  for (const file of await migrationFiles(true)) await db.query(await migrationText(file));
  await q("insert into businesses(id,name) values ($1,'Synthetic sarees'),($2,'Other shop')", [A, B]);
  await q("insert into auth.users(id,email) values ($1,'owner@sample.invalid')", [owner]);
  await q("insert into business_groups(id,name,auth_business_id) values ($1,'Synthetic sarees',$2)", [group, A]);
  await q("insert into user_profiles(user_id,business_id,full_name,role) values ($1,$2,'Owner','owner')", [owner, A]);
  await q("insert into company_entities(id,name,business_group_id) values ($1,'Store one',$2)", [store, group]);
  for (const business of [A, B]) {
    await q("insert into provider_connections(business_id,provider,account_id,access_ciphertext,granted_scope) values ($1,'shopify',$2,'v1:x','{read_products}')", [business, shop]);
    await q("insert into meta_ads_connections(business_id,meta_user_id,token_ciphertext,granted_permissions,ad_account_id,currency) values ($1,'1','v1:x','{ads_read}',$2,'INR')", [business, ads]);
  }
  await q("insert into products(id,sku,title,category,status,business_group_id,current_entity_id,metadata) values ($1,'D1','Lehenga','Lehenga','approved_for_sampling',$2,$3,'{}')", [design, group, store]);
  for (const [id, colour] of [[large, "Maroon"], [other, "Green"]]) await q("insert into products(id,sku,title,category,status,business_group_id,current_entity_id,parent_product_id,color,metadata) values ($1::uuid,$1::text,'Lehenga','Lehenga','approved_for_sampling',$2,$3,$4,$5,'{\"size\":\"L\"}')", [id, group, store, design, colour]);
  await db.query("set role service_role"); // what the app uses: proves the grants as well as the logic
  await q("select record_channel_variant_observations($1,'shopify',$2,$3,true,$4::jsonb)", [A, shop, at(0), JSON.stringify([["v1", "L", "p1"], ["v2", "XL", "p1"], ["v3", "M", "p2"]].map(([id, size, product]) => ({ id, productId: product, inventoryItemId: "i" + id, productTitle: "Lehenga", options: { colour: "Maroon", size }, sku: id })))]);
  const print = (await one("select fingerprint f from channel_variant_observations where business_id=$1 and external_variant_id='v1'", [A])).f;
  await q("select decide_channel_variant_mappings($1,$2,$3,$4,'shopify',$5,$6)", [A, group, owner, uuid(50), shop, JSON.stringify([{ variant: "v1", action: "confirm", product: large, fingerprint: print }])]);

  await check("each read replaces the one before, and an older or foreign one changes nothing", async () => {
    assert.equal(await record([advert("1"), advert("2")], 1), 2); assert.equal(await record([advert("3")], 2), 1);
    assert.equal(await record([advert("4")], 1), 0); assert.deepEqual((await q("select ad_id a from meta_adverts where business_id=$1", [A])).map(row => row.a), ["3"]);
    await assert.rejects(record([], 3, A, "act_999"), /meta_ads_not_connected/); await assert.rejects(record([advert("x")], 3), /check constraint/); assert.equal((await q("select 1 from meta_adverts")).length, 1, "a refused read leaves what was there");
    await record([advert("1", { spend: "99" }), advert("2", { host: shop }), advert("3", { host: "elsewhere.test" }), advert("4", { handle: "unknown" }), advert("5", { handle: "dupatta", spend: "5" })], 3);
  });
  await check("an advert is tied to a product only by this shop's own address", async () => {
    await pages([{ id: "p1", host: site, handle: "lehenga" }, { id: "p2", host: site, handle: "dupatta" }, { id: "p3", host: site, handle: "gone" }], 1); await pages([{ id: "p1", host: site, handle: "lehenga" }, { id: "p2", host: site, handle: "dupatta" }], 2);
    await pages([{ id: "p1", host: site, handle: "old" }], 0); await pages([], 2, true); assert.equal((await q("select 1 from channel_product_pages")).length, 2, "one taken off the website goes");
    assert.deepEqual(await found(), [["2", "p1"], ["1", "p1"], ["5", "p2"]]); assert.deepEqual(await found(null, A, "2026-12-30"), []); assert.deepEqual(await found(null, B), []);
    await assert.rejects(pages([], 3, false, "other.myshopify.com"), /channel_not_connected/);
  });
  await check("on an item: its design and its matched size, and no other", async () => {
    assert.deepEqual(await found(design), [["2", "p1"], ["1", "p1"]]); assert.deepEqual(await found(large), [["2", "p1"], ["1", "p1"]]); assert.deepEqual(await found(other), []);
  });
  await check("the choices of a product, each with its item only where a person matched it", async () => {
    assert.deepEqual((await choices(["p1"])).map((row: any) => [row.product, row.choice, row.item, row.onSale, row.options.size, row.size]), [["p1", "v1", large, true, "L", "L"], ["p1", "v2", null, true, "XL", null]]);
    assert.deepEqual((await choices(null)).map((row: any) => row.choice), ["v1", "v2"], "every product with a match, whole"); assert.deepEqual(await choices([]), []); assert.deepEqual(await choices(null, B), []);
    assert.deepEqual(Object.keys((await choices(["p2"]))[0]).sort(), ["choice", "colour", "item", "onSale", "options", "product", "size", "title"]);
  });
  await check("when Shopify last asked is the latest time, once for each business", async () => {
    for (const minute of [5, 7, 6]) await q("select shopify_card_asked($1,$2,$3)", [A, shop, at(minute)]); assert.deepEqual(await q("select business_id b, last_asked_at t from shopify_card_asks"), [{ b: A, t: new Date(at(7)) }]);
    await assert.rejects(q("select shopify_card_asked($1,'other.myshopify.com',now())", [A]), /channel_not_connected/);
  });
  await check("what the two readers really send is taken", async () => {
    const sent = await readRunningAdverts((async (edge: string) => edge === "insights" ? { data: [{ ad_id: "77", spend: "96.5", account_currency: "INR", date_start: DAY }] } : { data: [{ id: "77", name: "n".repeat(300), creative: { object_story_spec: { link_data: { link: `https://www.${site}/products/lehenga` } } } }] }) as any);
    assert.equal(await record(sent, 10), 1); assert.deepEqual(await one("select length(name) n, spend::text s, day::text d from meta_adverts where ad_id='77'"), { n: 200, s: "96.50", d: DAY });
    const saves: string[] = [], ok = await readPages((async () => ({ products: { pageInfo: { hasNextPage: false }, nodes: [{ id: "p1", handle: "Lehenga", onlineStoreUrl: `https://www.${site}/products/lehenga` }] } })) as any, async (name, args) => { saves.push(name); return q(`select ${name}($1,$2,$3,$4::jsonb,$5)`, [args.p_business, args.p_account, args.p_observed_at, JSON.stringify(args.p_pages), args.p_complete]); }, { businessId: A, account: shop, deadline: Date.now() + 60_000, now: now + 11 * 60_000 });
    assert.deepEqual([ok, saves.length], [true, 2]); assert.deepEqual(await found(), [["77", "p1"]]);
  });
  await check("nobody but the server can read or write any of it", async () => {
    for (const role of ["anon", "authenticated"]) {
      await db.query("reset role"); await db.query("set role " + role);
      for (const table of ["meta_adverts", "channel_product_pages", "shopify_card_asks"]) await assert.rejects(q("select 1 from " + table), /permission denied/);
      for (const call of ["record_meta_adverts($1,'x',now(),'[]')", "record_channel_product_pages($1,'x',now(),'[]',true)", "meta_adverts_of($1,'x','x',current_date,null)", "channel_choices_of($1,'x',null)", "shopify_card_asked($1,'x',now())"]) await assert.rejects(q("select " + call, [A]), /permission denied/, call);
    }
    await db.query("reset role"); await db.query("set role service_role");
  });
  await check("disconnecting takes it all away", async () => {
    await q("delete from meta_ads_connections where business_id=$1", [A]); assert.equal((await q("select 1 from meta_adverts")).length, 0);
    await q("select forget_channel($1)", [A]); assert.equal((await q("select 1 from channel_product_pages union all select 1 from shopify_card_asks")).length, 0);
  });
  console.log(`\n${passed} checks passed`);
} finally {
  await cluster.stop();
}
