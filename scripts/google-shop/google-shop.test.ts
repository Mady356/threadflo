// npm run test:google-shop. The real SQL in an in-process Postgres behind the real server code. Every name is made up.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { itemsFile, stockFile, type Entry } from "../../lib/google-shop/feed";
import { nameProblem, offerName, stockOf, tidy } from "../../lib/google-shop/model";
import { googleShopOn } from "../../lib/google-shop/release";
import { changeGoogleShop, googleFile, googlePhoto, readGoogleShop } from "../../lib/server/google-shop";
import type { OperationalActor } from "../../lib/server/operational/authz";
import { middleware } from "../../middleware";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, SHOP = id(1), GROUP = id(2), MAIN = id(3), SECOND = id(4), OTHER = id(5), FLOOR = id(11), STORE = id(12), KARIGAR = id(13);
const owner: OperationalActor = { userId: id(9), businessId: SHOP, businessGroupId: GROUP, role: "owner", isDemo: false }, branch = { id: MAIN, name: "Made Up & Daughters" };
const DESIGN = id(100), MAROON = id(101), GREEN = id(102), IVORY = id(103), RAYON = id(104), SMALL = id(105), BARE = id(106), UNPRICED = id(107), METRES = id(108), MIXED = id(109), HELD = id(110), AWAY = id(111), ELSEWHERE = id(112);

test("off for everyone unless a business is named", () => {
  assert.equal(googleShopOn(SHOP, undefined), false); assert.equal(googleShopOn(SHOP, "all"), false); assert.equal(googleShopOn("", ""), false); assert.equal(googleShopOn(SHOP, ` ${OTHER}, ${SHOP.toUpperCase()} `), true);
});

test("a buyer never reads a code or a supplier's name", () => {
  const offer = (title: string, colour = "", fabric = "", category = "", size = "") => offerName({ title, colour, fabric, category, size }, ["Kalpana Textiles", "Silk House"]);
  assert.deepEqual(offer("Ivory cotton kurti", "Ivory"), { name: "Ivory cotton kurti", rename: false }); assert.deepEqual(offer("MAROON SILK SAREE"), { name: "Maroon silk saree", rename: false }); assert.deepEqual(offer("Banarasi saree", "Maroon", "", "", "Free"), { name: "Banarasi saree, maroon, size Free", rename: false });
  assert.deepEqual(offer("KL/2231", "Maroon", "Silk", "Sarees"), { name: "Maroon silk saree", rename: false }); assert.deepEqual(offer("Kalpana party wear", "Green", "", "Kurtis"), { name: "Green kurti", rename: false }); assert.deepEqual(offer("Silk party saree", "", "Silk"), { name: "Silk party saree", rename: false });
  assert.deepEqual(offer("Rayon kurti 14KG"), { name: "", rename: true }); assert.deepEqual(offer("KL2231", "", "", "Uncategorised"), { name: "", rename: true }); assert.deepEqual(offer("Kurti", "", "", "Kurti"), { name: "", rename: true });
  assert.equal(tidy("  A\u0000b\n<b> "), "A b b"); assert.match(nameProblem("ab"), /buyer would call/); assert.match(nameProblem("x".repeat(71)), /under 70/); for (const bad of ["Call 98000 00001", "Saree www.shop.example", "Saree at a@b.example"]) assert.match(nameProblem(bad), /Leave out/); assert.equal(nameProblem("3 piece suit set"), "");
  assert.deepEqual([0, 1, 2, 3, 90].map(stockOf), ["out", "few", "few", "in", "in"]);
});

test("the files are valid whatever the words are", () => {
  const e: Entry = { key: "k1", name: `Red "gota" & <b>zari</b> \u0007 'set' ₹ नमस्ते 🧵\uD800`, group: "g1", category: "Suit_set", fabric: "", colour: "Red", size: "", occasion: "wedding", price: 1994.5, pieces: 2, photo: "https://app.example/shop-photo/k1/a.jpg" };
  for (const xml of [itemsFile("A & B", "https://app.example/", [e, { ...e, key: "k2" }]), stockFile("A & B", "https://app.example/", "SHOP & 1", [e]), itemsFile("Empty", "https://app.example/", []), stockFile("No code yet", "https://app.example/", "", [e])]) assert.equal(XMLValidator.validate(xml), true);
  const [item] = read(itemsFile("A & B", "https://app.example/", [e, { ...e, key: "k2" }])); assert.equal(item.title, `Red "gota" & <b>zari</b>  'set' ₹ नमस्ते 🧵`); assert.equal(item.price, "1994.50 INR"); assert.equal(item.product_type, "Suit set"); assert.equal(item.item_group_id, "g1"); assert.equal(item.size, undefined);
  assert.equal(read(itemsFile("A", "https://app.example/", [e]))[0].item_group_id, undefined, "one alone is not a group"); assert.deepEqual(read(stockFile("A", "https://app.example/", "SHOP & 1", [e])), [{ store_code: "SHOP & 1", id: "k1", availability: "limited_availability", price: "1994.50 INR" }]);
});
const parser = new XMLParser({ removeNSPrefix: true, parseTagValue: false, isArray: (name) => name === "item", trimValues: false });
const read = (xml: string): Record<string, string>[] => parser.parse(xml).rss.channel.item ?? [];

/** The parts of the database client this code uses, over real SQL, as the server's own role. */
function client(pg: PGlite, state: { fail: string; files: Map<string, Buffer>; log: string[] }): any {
  const column = (c: string) => { const [, alias, path] = /^(?:([a-z_]+):)?(.+)$/.exec(c)!; return path.includes("->") ? `${path.replace(/(->>?)([a-z_]+)/g, "$1'$2'")} as ${alias}` : path; };
  const run = async (sql: string, args: unknown[]) => { state.log.push(sql); if (state.fail && sql.includes(state.fail)) return { data: null, error: { message: "down" } }; try { return { data: JSON.parse(JSON.stringify((await pg.query(sql, args)).rows)) as any[], error: null }; } catch (error) { return { data: null, error }; } };
  return {
    from(table: string) {
      const args: unknown[] = [], where: string[] = [], order: string[] = []; let cols = "*", tail = "", verb = "select", values: any, options: any; const p = (v: unknown) => `$${args.push(v)}`;
      const q: any = { select: (c: string) => { cols = c.split(",").map(column).join(","); return q; }, update: (v: any) => { verb = "update"; values = v; return q; }, upsert: (v: any, o: any) => { verb = "insert"; values = [v].flat(); options = o; return q; },
        eq: (c: string, v: unknown) => { where.push(`${c}::text = ${p(v)}`); return q; }, neq: (c: string, v: unknown) => { where.push(`${c}::text <> ${p(v)}`); return q; }, is: (c: string) => { where.push(`${c} is null`); return q; }, in: (c: string, v: unknown[]) => { where.push(`${c}::text = any(${p(v)}::text[])`); return q; },
        order: (c: string, o?: any) => { order.push(`${c}${o?.ascending === false ? " desc" : ""}`); return q; }, limit: (n: number) => { tail = ` limit ${n}`; return q; }, range: (a: number, b: number) => { tail = ` limit ${b - a + 1} offset ${a}`; return q; },
        then: (ok: any, no: any) => { const cond = where.length ? ` where ${where.join(" and ")}` : "", names = verb === "insert" ? Object.keys(values[0]) : Object.keys(values ?? {});
          const sql = verb === "select" ? `select ${cols} from ${table}${cond}${order.length ? ` order by ${order.join(",")}` : ""}${tail}` : verb === "update" ? `update ${table} set ${names.map((k) => `${k} = ${p(values[k])}`).join(", ")}${cond}` : `insert into ${table}(${names.join(",")}) values${values.map((v: any) => `(${names.map((k) => p(v[k])).join(",")})`).join(",")} on conflict(${options.onConflict}) do ${options.ignoreDuplicates ? "nothing" : `update set ${names.map((k) => `${k} = excluded.${k}`).join(", ")}`}`;
          return run(sql, args).then(ok, no); } };
      return q;
    },
    rpc: async (name: string, a: object) => { const keys = Object.keys(a), r = await run(`select ${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(",")}) r`, Object.values(a)); return r.data ? { data: r.data[0].r, error: null } : r; },
    storage: { from: () => ({ download: async (path: string) => { const f = state.files.get(path); return f ? { data: new Blob([new Uint8Array(f)]), error: null } : { data: null, error: { message: "missing" } }; } }) },
  };
}
const asset = (n: number) => id(500 + n), path = (n: number) => `business/${SHOP}/capture/${asset(n)}/original.jpg`;
async function shop() {
  const pg = new PGlite(), state = { fail: "", files: new Map<string, Buffer>(), log: [] as string[] };
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls; alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    create table businesses(id uuid primary key); create table company_entities(id uuid primary key, business_group_id uuid, name text, is_active boolean default true);
    create table inventory_locations(id uuid primary key, company_entity_id uuid, name text, location_type text, is_active boolean default true);
    create table external_parties(id uuid default gen_random_uuid(), business_group_id uuid, name text, party_type text);
    create table products(id uuid primary key, business_group_id uuid, current_entity_id uuid, parent_product_id uuid, item_master_id uuid, title text, category text, fabric text, color text, occasion text, price numeric, status text default 'active', metadata jsonb default '{}', internal_code text default 'SECRET-CODE', supplier_id uuid, wholesale_rate numeric default 777.17, created_at timestamptz default now());
    create table inventory_units(id uuid default gen_random_uuid(), product_id uuid, location_id uuid, status text default 'in_stock', quantity numeric, selling_price numeric, cost_price numeric default 666.13, metadata jsonb default '{}', created_at timestamptz default now());
    create table clothing_profiles(id uuid primary key, business_id uuid, entity_id uuid, target_type text, target_id text, line_id text, document jsonb);
    create table capture_assets(id uuid primary key, business_id uuid, entity_id uuid, line_id text, mode text default 'product', status text default 'stored', target_type text, target_id text, original_path text, removal_requested_at timestamptz, metadata jsonb);
    create table product_profile_bindings(profile_id uuid, business_id uuid, entity_id uuid, product_id uuid, draft_id text, line_id text);`);
  for (const f of ["20261213030000_sales_catalogue_stock_summary", "20261226030000_google_shop"]) await pg.exec(readFileSync(`supabase/migrations/${f}.sql`, "utf8"));
  const item = (n: string, title: string, more: Record<string, unknown> = {}) => pg.query(`insert into products(id,business_group_id,current_entity_id,title,parent_product_id,category,fabric,color,price,metadata) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [n, GROUP, more.entity ?? MAIN, title, more.parent ?? null, more.category ?? null, more.fabric ?? null, more.colour ?? null, more.price ?? null, more.meta ?? {}]);
  const stock = (n: string, quantity: number, more: Record<string, unknown> = {}) => pg.query("insert into inventory_units(product_id,location_id,quantity,selling_price,status,metadata) values($1,$2,$3,$4,$5,$6)", [n, more.at ?? FLOOR, quantity, more.price ?? null, more.status ?? "in_stock", more.meta ?? {}]);
  const photo = async (n: string, a: number, more: Record<string, any> = {}) => {
    const draft = more.draft ? { target_type: "draft", target_id: "draft-1" } : { target_type: "product", target_id: n }, w = more.width ?? 1200, h = more.height ?? 1600;
    await pg.query("insert into clothing_profiles values($1,$2,$3,'product',$4,'line',$5)", [id(700 + a), SHOP, MAIN, n, { subject: { scope: "variant" }, assets: [{ asset_id: asset(a), kind: "image", roles: ["front"], component_ids: ["main"] }] }]);
    await pg.query("insert into capture_assets(id,business_id,entity_id,line_id,target_type,target_id,original_path,metadata) values($1,$2,$3,'line',$4,$5,$6,$7)", [asset(a), SHOP, MAIN, draft.target_type, draft.target_id, path(a), { original: { mime_type: more.mime ?? "image/jpeg", width_px: w, height_px: h }, derivatives: more.derivatives ?? [] }]);
    if (more.draft) await pg.query("insert into product_profile_bindings values($1,$2,$3,$4,'draft-1','line')", [id(700 + a), SHOP, MAIN, n]);
  };
  await pg.exec(`insert into businesses values('${SHOP}'),('${OTHER}'); insert into company_entities values('${MAIN}','${GROUP}','${branch.name}'),('${SECOND}','${GROUP}','Second shop'); insert into inventory_locations values('${FLOOR}','${MAIN}','Shop floor','godown'),('${STORE}','${MAIN}','Store room','godown'),('${KARIGAR}','${MAIN}','SECRET karigar','external_party'); insert into external_parties(business_group_id,name,party_type) values('${GROUP}','Kalpana Textiles','supplier');`);
  await item(DESIGN, "KL/2231 Kalpana", { category: "Sarees", fabric: "Silk", price: 4200 }); await item(MAROON, "KL/2231 Kalpana", { parent: DESIGN, category: "Sarees", fabric: "Silk", meta: { colour: "Maroon", gst_inclusive_retail_rate: 4500 } }); await item(GREEN, "KL/2231 Kalpana", { parent: DESIGN, category: "Sarees", meta: { colour: "Green" } });
  await item(IVORY, "Ivory cotton kurti", { category: "Kurti", meta: { gst_inclusive_retail_rate: 1850 } }); await item(RAYON, "Rayon kurti 14KG", { price: 900 }); await item(SMALL, "Pink party gown", { price: 3000 }); await item(BARE, "Blue party gown", { price: 3000 }); await item(UNPRICED, "Black party gown"); await item(METRES, "Lining cloth", { price: 90, meta: { unit: "Mtr" } }); await item(MIXED, "Red party gown", { price: 3000 }); await item(HELD, "White party gown", { price: 3000 }); await item(AWAY, "Grey party gown", { price: 3000 }); await item(ELSEWHERE, "Not this branch", { price: 3000, entity: SECOND });
  await stock(MAROON, 1); await stock(GREEN, 4); await stock(IVORY, 2); await stock(IVORY, 5, { at: STORE }); for (const n of [RAYON, SMALL, BARE, UNPRICED, METRES]) await stock(n, 3); await stock(MIXED, 1, { price: 900 }); await stock(MIXED, 1, { price: 950 }); await stock(HELD, 1, { meta: { reservation: "r" } }); await stock(HELD, 1, { status: "sold" }); await stock(AWAY, 3, { at: STORE }); await stock(ELSEWHERE, 3);
  await photo(MAROON, 1); await photo(GREEN, 2, { draft: true }); await photo(IVORY, 3); await photo(RAYON, 4); await photo(SMALL, 5, { width: 400 }); await photo(UNPRICED, 6); await photo(MIXED, 7); await photo(HELD, 8); await photo(AWAY, 9); await photo(METRES, 10);
  await pg.exec("set role service_role"); process.env.THREADFLO_GOOGLE_SHOP = SHOP;
  return { pg, state, db: client(pg, state), sql: (q: string, a: unknown[] = []) => pg.query(q, a).then((r) => r.rows as any[]) };
}
const file = async (db: any, sql: (q: string) => Promise<any[]>, which: "products" | "stock", agent = "Mozilla/5.0 Chrome") => (await googleFile((await sql("select token from google_shops"))[0].token, which, agent, db))!;

test("the merchant sees what is ready, and why the rest is not", async () => {
  const { db } = await shop(), v = await readGoogleShop(owner, branch, db), names = Object.fromEntries(v.items.map((i) => [i.id, i.name]));
  assert.deepEqual(names, { [MAROON]: "Maroon silk saree", [GREEN]: "Green silk saree", [IVORY]: "Ivory cotton kurti", [RAYON]: "", [AWAY]: "Grey party gown" }); assert.ok(v.items.every((i) => !i.shown)); assert.equal(v.items.find((i) => i.id === RAYON)!.rename, true);
  assert.deepEqual(v.left, [{ why: "photo", count: 1 }, { why: "small", count: 1 }, { why: "price", count: 1 }, { why: "prices", count: 1 }, { why: "metres", count: 1 }]);
  assert.deepEqual(v.places.map((p) => p.name), ["Shop floor", "Store room"]); assert.deepEqual(v.shop, { places: [], storeCode: "", paused: false, lookedAt: null, links: null });
  assert.deepEqual([v.items.find((i) => i.id === MAROON)!.price, v.items.find((i) => i.id === GREEN)!.price], [4500, 4200]); assert.doesNotMatch(JSON.stringify(v), /SECRET|666\.13|777\.17/);
});

test("Google reads only what was chosen: no counts, costs, codes, suppliers or ids of ours", async () => {
  const { db, sql, state } = await shop();
  let v = await changeGoogleShop(owner, branch, { do: "show", items: [{ id: MAROON, name: "MAROON SILK SAREE" }, { id: GREEN, name: "Green silk saree" }, { id: IVORY, name: "Ivory cotton kurti" }] }, db); assert.equal(v.items.filter((i) => i.shown).length, 3); const { links } = v.shop;
  v = await changeGoogleShop(owner, branch, { do: "shop", places: [FLOOR], storeCode: " SHOP1 " }, db); assert.deepEqual([v.shop.places, v.shop.storeCode, v.shop.links], [[FLOOR], "SHOP1", links], "the links stay the same"); assert.ok(!v.items.some((i) => i.id === AWAY), "only pieces in the chosen places count now");
  const items = read(await file(db, sql, "products")), stock = read(await file(db, sql, "stock")), text = (await file(db, sql, "products")) + (await file(db, sql, "stock"));
  assert.deepEqual(items.map((i) => [i.title, i.price, i.color, i.material]).sort(), [["Green silk saree", "4200.00 INR", "Green", "Silk"], ["Ivory cotton kurti", "1850.00 INR", undefined, undefined], ["Maroon silk saree", "4500.00 INR", "Maroon", "Silk"]]);
  const key = Object.fromEntries(items.map((i) => [i.title, i.id])), had = Object.fromEntries(stock.map((s) => [s.id, `${s.store_code} ${s.availability} ${s.price}`])); assert.deepEqual([had[key["Maroon silk saree"]], had[key["Green silk saree"]], had[key["Ivory cotton kurti"]]], ["SHOP1 limited_availability 4500.00 INR", "SHOP1 in_stock 4200.00 INR", "SHOP1 limited_availability 1850.00 INR"]);
  const group = (t: string) => items.find((i) => i.title === t)!.item_group_id; assert.ok(group("Maroon silk saree") && group("Maroon silk saree") === group("Green silk saree")); assert.equal(group("Ivory cotton kurti"), undefined);
  assert.doesNotMatch(text, /SECRET|KL\/2231|Kalpana|666\.13|777\.17|quantity|00000000-0000|party gown|Rayon|karigar/i); assert.ok(items.every((i) => /^https:\/\/app\.threadflo\.in\/shop-photo\/[0-9a-f]{32}\/[0-9a-f]{8}\.jpg$/.test(i.image_link)));
  assert.ok(!state.log.some((q) => /cost_price|internal_code|wholesale_rate/.test(q)), "costs and codes are never even asked for");
});

test("a sale, a new price, a rename and taking an item off reach Google the next time it looks", async () => {
  const { pg, db, sql } = await shop(); await changeGoogleShop(owner, branch, { do: "show", items: [{ id: MAROON, name: "Maroon silk saree" }, { id: IVORY, name: "Ivory cotton kurti" }] }, db); await changeGoogleShop(owner, branch, { do: "shop", places: [FLOOR], storeCode: "SHOP1" }, db);
  const [before] = read(await file(db, sql, "products")).filter((i) => i.title === "Maroon silk saree");
  await pg.query("update inventory_units set status='sold' where product_id=$1", [MAROON]); await pg.query("update products set metadata=metadata||'{\"gst_inclusive_retail_rate\":1999}' where id=$1", [IVORY]);
  let stock = read(await file(db, sql, "stock")); assert.deepEqual(stock.map((s) => [s.availability, s.price]).sort(), [["limited_availability", "1999.00 INR"], ["out_of_stock", "4500.00 INR"]]);
  await changeGoogleShop(owner, branch, { do: "show", items: [{ id: MAROON, name: "Deep maroon silk saree" }] }, db); const after = read(await file(db, sql, "products")).find((i) => i.id === before.id)!; assert.equal(after.title, "Deep maroon silk saree", "the same item to Google, with a new name");
  await pg.query("update products set metadata='{}' where id=$1", [IVORY]); assert.equal(read(await file(db, sql, "products")).length, 1, "an item without a price is not sent"); assert.equal((await readGoogleShop(owner, branch, db)).items.find((i) => i.id === IVORY)!.why, "price");
  assert.equal((await changeGoogleShop(owner, branch, { do: "show", items: [{ id: IVORY, name: "Ivory cotton long kurti" }] }, db)).items.find((i) => i.id === IVORY)!.name, "Ivory cotton long kurti", "it can still be renamed while it waits"); await changeGoogleShop(owner, branch, { do: "stop", items: [IVORY] }, db); await assert.rejects(changeGoogleShop(owner, branch, { do: "show", items: [{ id: IVORY, name: "Ivory cotton kurti" }] }, db), /changed/, "but not put on");
  await changeGoogleShop(owner, branch, { do: "stop", items: [MAROON] }, db); stock = read(await file(db, sql, "stock")); assert.equal(stock.length, 0);
  await changeGoogleShop(owner, branch, { do: "show", items: [{ id: MAROON, name: "Maroon silk saree" }] }, db).catch((e) => assert.fail(e)); assert.equal(read(await file(db, sql, "products"))[0].id, before.id, "put back, it is still the same item to Google");
  // Colours added to a design later are sold as themselves, so the design itself drops out.
  await pg.query("insert into products(id,business_group_id,current_entity_id,parent_product_id,title) values($1,$2,$3,$4,'x')", [id(130), GROUP, MAIN, MAROON]); assert.equal(read(await file(db, sql, "products")).length, 0);
});

test("a shop with one place needs no choice, and a place that closes stops counting", async () => {
  const { pg, db, sql } = await shop(); await pg.exec(`reset role; update inventory_locations set is_active=false where id='${STORE}'`); let v = await changeGoogleShop(owner, branch, { do: "show", items: [{ id: GREEN, name: "Green silk saree" }] }, db); v = await changeGoogleShop(owner, branch, { do: "shop", storeCode: "SHOP1" }, db); assert.deepEqual(v.shop.places, [FLOOR]); assert.equal(read(await file(db, sql, "stock"))[0].availability, "in_stock");
  await pg.exec(`update inventory_locations set is_active=true where id='${STORE}'`); assert.deepEqual((await readGoogleShop(owner, branch, db)).shop.places, [], "with two places the merchant is asked"); assert.equal(read(await file(db, sql, "stock"))[0].availability, "out_of_stock", "and nothing is promised until they answer");
  await changeGoogleShop(owner, branch, { do: "shop", places: [FLOOR, STORE] }, db); await pg.exec(`update inventory_locations set is_active=false where id='${FLOOR}'`); assert.equal(read(await file(db, sql, "stock"))[0].availability, "out_of_stock");
});

test("stopping empties both files, and a bad moment never sends half a shop", async () => {
  const { pg, db, sql, state } = await shop(); await changeGoogleShop(owner, branch, { do: "show", items: [{ id: MAROON, name: "Maroon silk saree" }] }, db); await changeGoogleShop(owner, branch, { do: "shop", places: [FLOOR], storeCode: "SHOP1" }, db);
  assert.equal(await googleFile("x".repeat(43), "products", "", db), null);
  for (const table of ["from products", "sales_catalogue_stock_summary", "from clothing_profiles", "from capture_assets", "from google_listings"]) { state.fail = table; await assert.rejects(file(db, sql, "products"), /could not read/, table); } state.fail = "";
  await file(db, sql, "stock", "Mozilla/5.0 (Windows NT 10.0) Chrome/140"); assert.equal((await readGoogleShop(owner, branch, db)).shop.lookedAt, null, "a person opening the link is not Google");
  await file(db, sql, "stock", "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"); const looked = (await readGoogleShop(owner, branch, db)).shop.lookedAt; assert.ok(looked); state.fail = "update google_shops"; await file(db, sql, "stock", "Googlebot"); state.fail = "";
  await changeGoogleShop(owner, branch, { do: "pause" }, db); assert.equal(read(await file(db, sql, "products")).length + read(await file(db, sql, "stock")).length, 0); assert.equal((await readGoogleShop(owner, branch, db)).items.filter((i) => i.shown).length, 1, "the choice is kept");
  await changeGoogleShop(owner, branch, { do: "resume" }, db); assert.equal(read(await file(db, sql, "products")).length, 1); process.env.THREADFLO_GOOGLE_SHOP = ""; assert.equal(read(await file(db, sql, "products")).length, 0, "switched off for the business"); process.env.THREADFLO_GOOGLE_SHOP = SHOP;
  await pg.exec("reset role"); await pg.query("update company_entities set is_active=false where id=$1", [MAIN]); assert.equal(read(await file(db, sql, "products")).length, 0, "a closed branch shows nothing");
});

test("nobody can show another branch's items, someone else's places, or an unfit name", async () => {
  const { pg, db } = await shop(), show = (n: string, name = "Some nice saree") => changeGoogleShop(owner, branch, { do: "show", items: [{ id: n, name }] }, db);
  for (const n of [ELSEWHERE, id(999), DESIGN, SMALL, BARE, UNPRICED, METRES, MIXED]) await assert.rejects(show(n), /changed/, n); await assert.rejects(show(MAROON, "Call 9800000001"), /Leave out codes/); await assert.rejects(show("x"), /at a time/); await assert.rejects(changeGoogleShop(owner, branch, { do: "show", items: [] }, db), /at a time/);
  for (const places of [[], [KARIGAR], [id(998)], [FLOOR, KARIGAR]]) await assert.rejects(changeGoogleShop(owner, branch, { do: "shop", places }, db), /customers can visit/); await assert.rejects(changeGoogleShop(owner, branch, { do: "shop", storeCode: "दुकान" }, db), /store code/); await assert.rejects(changeGoogleShop(owner, branch, { do: "sell" } as never, db), /not possible/);
  assert.equal((await pg.query("select 1 from google_shops")).rows.length, 0, "a refused change leaves nothing behind");
  for (const role of ["anon", "authenticated"]) for (const t of ["google_shops", "google_listings"]) { await pg.exec(`reset role; set role ${role}`); await assert.rejects(pg.query(`select * from ${t}`), /permission denied/); }
});

test("photos go out upright and small, without the place and time a phone writes in them", async () => {
  const { pg, db, sql, state } = await shop(); await changeGoogleShop(owner, branch, { do: "show", items: [{ id: MAROON, name: "Maroon silk saree" }, { id: GREEN, name: "Green silk saree" }] }, db); await changeGoogleShop(owner, branch, { do: "shop", places: [FLOOR], storeCode: "S" }, db);
  const taken = await sharp({ create: { width: 2400, height: 1800, channels: 3, background: "#7a1f2b" } }).jpeg().withExif({ IFD0: { Make: "SECRET PHONE" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "22/1 34/1 0/1" } }).withMetadata({ orientation: 6 }).toBuffer(); assert.ok(taken.includes("SECRET PHONE")); state.files.set(path(1), taken); state.files.set(path(2), taken);
  const parts = async (t: string) => /shop-photo\/(\w+)\/(\w+)\.jpg/.exec(read(await file(db, sql, "products")).find((i) => i.title === t)!.image_link)!.slice(1) as [string, string], [key, version] = await parts("Maroon silk saree");
  const out = await googlePhoto(key, version, db); assert.ok(out && "bytes" in out); const m = await sharp(out.bytes).metadata(); assert.deepEqual([m.format, m.width, m.height, m.exif, m.orientation], ["jpeg", 1200, 1600, undefined, undefined]); assert.ok(!out.bytes.includes("SECRET"));
  assert.deepEqual(await googlePhoto(key, "00000000", db), { now: `/shop-photo/${key}/${version}.jpg` }); assert.equal(await googlePhoto("0".repeat(32), version, db), null);
  // A larger copy the app already made is used, and an iPhone original without one is not offered.
  await pg.query("update capture_assets set metadata=$1 where id=$2", [{ original: { mime_type: "image/heic", width_px: 3000, height_px: 4000 }, derivatives: [{ purpose: "analysis", file: { storage_key: path(1).replace("original", "analysis"), mime_type: "image/jpeg", width_px: 1800, height_px: 2400 } }] }, asset(1)]); assert.notEqual((await parts("Maroon silk saree"))[1], version);
  await pg.query("update capture_assets set metadata=$1 where id=$2", [{ original: { mime_type: "image/heic", width_px: 3000, height_px: 4000 }, derivatives: [] }, asset(1)]); assert.equal(await googlePhoto(key, version, db), null);
  const [green, now] = await parts("Green silk saree"); assert.ok(await googlePhoto(green, now, db)); await pg.query("update capture_assets set removal_requested_at=now() where id=$1", [asset(2)]); assert.equal(await googlePhoto(green, now, db), null, "a photo someone asked to remove is gone from both"); assert.equal(read(await file(db, sql, "products")).length, 0);
  await pg.query("update capture_assets set removal_requested_at=null, business_id=$1 where id=$2", [OTHER, asset(2)]); assert.equal(await googlePhoto(green, now, db), null, "never another business's photo"); await pg.query("update capture_assets set business_id=$1 where id=$2", [SHOP, asset(2)]); assert.ok(await googlePhoto(green, now, db));
  await pg.exec(`reset role; update products set status='archived' where id='${GREEN}'`); assert.equal(await googlePhoto(green, now, db), null, "an item put away takes its photo with it"); await pg.exec(`update products set status='active' where id='${GREEN}'`); assert.ok(await googlePhoto(green, now, db));
  await changeGoogleShop(owner, branch, { do: "stop", items: [GREEN] }, db); assert.equal(await googlePhoto(green, now, db), null);
});

test("only Google's exact addresses open without signing in", async () => {
  const open = async (path: string, method = "GET") => (await middleware(new NextRequest(`https://app.threadflo.in${path}`, { method, headers: { host: "app.threadflo.in" } }))).headers, token = "A".repeat(43), key = "a".repeat(32);
  for (const path of [`/shop-feed/${token}/products.xml`, `/shop-feed/${token}/stock.xml`, `/shop-photo/${key}/0a1b2c3d.jpg`]) for (const method of ["GET", "HEAD"]) assert.equal((await open(path, method)).get("x-middleware-next"), "1", path);
  assert.equal((await open(`/shop-feed/${token}/products.xml`)).get("cache-control"), "private, no-store"); assert.equal((await open(`/shop-photo/${key}/0a1b2c3d.jpg`)).get("cache-control"), null, "the photo sets its own hour");
  for (const [path, method] of [[`/shop-feed/${token}/products.xml`, "POST"], [`/shop-feed/${token.slice(1)}/products.xml`, "GET"], [`/shop-feed/${token}/other.xml`, "GET"], [`/shop-feed/${token}`, "GET"], [`/shop-photo/${key}/x.jpg`, "GET"], [`/shop-photo/${key}/0a1b2c3d.jpg/more`, "GET"], ["/more/integrations/google", "GET"], ["/api/integrations/google-shop", "GET"]] as const) assert.equal((await open(path, method)).get("x-middleware-next"), null, path);
});
