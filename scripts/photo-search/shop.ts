// The made-up shop of the picks checks, with more stock for Find from a photo. Every name and photo is invented: the
// "photos" are stripes, dots and checks drawn here, so two pieces can be alike in ways the checks can count on.
import { readFileSync } from "node:fs";
import { vector } from "@electric-sql/pglite/vector";
import sharp from "sharp";
import { FLOOR, GROUP, id, KARIGAR, MAIN, OTHER, SECOND, shop, SHOP, STORE } from "../picks/shop";

export type Pattern = "stripes" | "dots" | "checks" | "plain";
export const RED: [number, number, number] = [200, 30, 40], GREEN: [number, number, number] = [40, 150, 60], BLUE: [number, number, number] = [40, 80, 200], PINK: [number, number, number] = [240, 130, 170], IVORY: [number, number, number] = [250, 245, 230];
/** A picture of cloth that is not cloth: one colour, with a pattern in a darker shade of it. `shift` moves the pattern a little, as a second photo of the same thing would. */
export async function picture(pattern: Pattern, [r, g, b]: [number, number, number], shift = 0, width = 600, height = 800): Promise<Buffer> {
  const px = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dark = pattern === "stripes" ? Math.floor((y + shift) / 100) % 2 === 0 : pattern === "checks" ? (Math.floor((x + shift) / 150) + Math.floor(y / 200)) % 2 === 0 : pattern === "dots" ? ((x + shift) % 150 - 75) ** 2 + (y % 200 - 100) ** 2 < 1600 : false;
    const k = dark ? 0.45 : 1, i = (y * width + x) * 3; px[i] = r * k; px[i + 1] = g * k; px[i + 2] = b * k;
  }
  return sharp(px, { raw: { width, height, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
}
export const base64 = (bytes: Buffer) => bytes.toString("base64");

export const LEHERIYA = id(200), LEHERIYA_RED = id(201), LEHERIYA_GREEN = id(202), LEHERIYA_BLUE = id(203), BUTTI_RED = id(204), CHECK_PINK = id(205), SOLD_OUT = id(206), ONE_PHOTO = id(210), ONE_IVORY = id(211), ONE_PINK = id(212), ELSEWHERE = id(220), NOT_OURS = id(230), VISIT = id(300), OLD_VISIT = id(301);
export async function photoShop() {
  const s = await shop({}, { vector }), { pg, files } = s;
  await pg.exec(`reset role; create schema if not exists extensions; create extension if not exists vector with schema extensions; grant usage on schema extensions to anon, authenticated, service_role;
    create table sale_entries(id uuid primary key default gen_random_uuid(), business_group_id uuid, company_entity_id uuid, status text, sale_date date, sales_visit_id uuid);
    create table sales_visit_lines(id uuid primary key default gen_random_uuid(), visit_id uuid, product_id uuid, quantity numeric, returned numeric default 0);
    create table purchase_entries(id uuid primary key, business_group_id uuid, company_entity_id uuid, invoice_date date, status text default 'confirmed');
    create table purchase_line_items(id uuid primary key default gen_random_uuid(), purchase_entry_id uuid, product_id uuid, rate numeric, created_at timestamptz default now());`);
  await pg.exec(readFileSync("supabase/migrations/20270101100000_photo_search.sql", "utf8"));
  let n = 0;
  const item = (product: string, title: string, price: number | null, more: { parent?: string; category?: string; fabric?: string; colour?: string; work?: string; entity?: string; group?: string } = {}) =>
    pg.query("insert into products(id,business_group_id,current_entity_id,title,price,parent_product_id,category,fabric,metadata,created_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,now()-make_interval(mins=>$10))", [product, more.group ?? GROUP, more.entity ?? MAIN, title, price, more.parent ?? null, more.category ?? null, more.fabric ?? null, { ...(more.colour ? { colour: more.colour } : {}), ...(more.work ? { purchase_attributes: { work: more.work } } : {}) }, ++n]);
  const stock = (product: string, quantity: number, place = FLOOR) => pg.query("insert into inventory_units(product_id,location_id,quantity) values($1,$2,$3)", [product, place, quantity]);
  const photo = async (product: string, bytes: Buffer, more: { business?: string; entity?: string } = {}) => {
    const a = 600 + ++n, business = more.business ?? SHOP, entity = more.entity ?? MAIN, path = `business/${business}/capture/${id(a)}/original.jpg`;
    await pg.query("insert into clothing_profiles values($1,$2,$3,'product',$4,'line',$5)", [id(800 + a), business, entity, product, { subject: { scope: "design" }, assets: [{ asset_id: id(a), kind: "image", roles: ["front"], component_ids: ["main"] }] }]);
    await pg.query("insert into capture_assets(id,business_id,entity_id,line_id,target_type,target_id,original_path,metadata) values($1,$2,$3,'line','product',$4,$5,$6)", [id(a), business, entity, product, path, { original: { mime_type: "image/jpeg", width_px: 600, height_px: 800 } }]); files.set(path, bytes);
    return { asset: id(a), path };
  };
  // One design in three colours, each photographed: the same stripes.
  await item(LEHERIYA, "Leheriya saree", 4200, { category: "Sarees", fabric: "Georgette" });
  for (const [product, colour, rgb, work] of [[LEHERIYA_RED, "Red", RED, "Zari look"], [LEHERIYA_GREEN, "Green", GREEN, ""], [LEHERIYA_BLUE, "Royal blue", BLUE, "Zari look, Print"]] as const) { await item(product, "Leheriya saree", product === LEHERIYA_BLUE ? 4600 : 4200, { parent: LEHERIYA, colour, category: "Sarees", fabric: "Georgette", work }); await photo(product, await picture("stripes", rgb)); }
  await stock(LEHERIYA_RED, 2); await stock(LEHERIYA_GREEN, 1, STORE); await stock(LEHERIYA_BLUE, 3);
  // The same red with another pattern, and another pattern altogether.
  await item(BUTTI_RED, "Butti saree", 3900, { category: "Sarees", fabric: "Silk", colour: "Red" }); await photo(BUTTI_RED, await picture("dots", RED)); await stock(BUTTI_RED, 1);
  await item(CHECK_PINK, "Checks kurta set", 2600, { category: "Kurta sets", fabric: "Cotton", colour: "Rani" }); await photo(CHECK_PINK, await picture("checks", PINK)); await stock(CHECK_PINK, 4);
  // Photographed, and none left to sell.
  await item(SOLD_OUT, "Sold out saree", 5000, { category: "Sarees", colour: "Red" }); await photo(SOLD_OUT, await picture("stripes", RED, 10));
  // A design photographed once, sold as two colours that have no photo of their own.
  await item(ONE_PHOTO, "Chanderi dupatta", 1800, { category: "Dupattas", fabric: "Chanderi" }); await photo(ONE_PHOTO, await picture("checks", IVORY));
  await item(ONE_IVORY, "Chanderi dupatta", 1800, { parent: ONE_PHOTO, colour: "Ivory", category: "Dupattas", fabric: "Chanderi" }); await item(ONE_PINK, "Chanderi dupatta", 1900, { parent: ONE_PHOTO, colour: "Pink", category: "Dupattas", fabric: "Chanderi" });
  await stock(ONE_IVORY, 2); await stock(ONE_PINK, 1, STORE);
  // In the shop's second branch, and in somebody else's business. Neither may ever be found from the first.
  await pg.query("insert into inventory_locations values($1,$2,'Second floor','showroom')", [id(14), SECOND]);
  await item(ELSEWHERE, "Second shop saree", 4000, { category: "Sarees", colour: "Red", entity: SECOND }); await photo(ELSEWHERE, await picture("stripes", RED), { entity: SECOND }); await stock(ELSEWHERE, 5, id(14));
  await pg.query("insert into business_groups values($1,'Someone else',false,$2)", [id(6), OTHER]); await pg.query("insert into company_entities(id,business_group_id,name) values($1,$2,'Their shop')", [id(7), id(6)]); await pg.query("insert into inventory_locations values($1,$2,'Their floor','showroom')", [id(15), id(7)]);
  await item(NOT_OURS, "Their saree", 4000, { category: "Sarees", colour: "Red", entity: id(7), group: id(6) }); await photo(NOT_OURS, await picture("stripes", RED), { business: OTHER, entity: id(7) }); await stock(NOT_OURS, 5, id(15));
  // What sold and what was paid, for the owner's check.
  await pg.query("insert into sale_entries(business_group_id,company_entity_id,status,sale_date,sales_visit_id) values($1,$2,'returned',current_date,$3),($1,$2,'confirmed',current_date-200,$4)", [GROUP, MAIN, VISIT, OLD_VISIT]);
  await pg.query("insert into sales_visit_lines(visit_id,product_id,quantity,returned) values($1,$2,3,1),($1,$3,1,0),($4,$2,9,0)", [VISIT, LEHERIYA_RED, BUTTI_RED, OLD_VISIT]);
  await pg.query("insert into purchase_entries(id,business_group_id,company_entity_id,invoice_date) values($1,$2,$3,'2026-11-12'),($4,$2,$3,'2026-08-01')", [id(400), GROUP, MAIN, id(401)]);
  await pg.query("insert into purchase_line_items(purchase_entry_id,product_id,rate) values($1,$2,1850),($3,$2,1700),($1,$4,1600)", [id(400), LEHERIYA_RED, id(401), BUTTI_RED]);
  await pg.exec("set role service_role");
  return s;
}
export { FLOOR, GROUP, KARIGAR, MAIN, OTHER, SECOND, SHOP, STORE, id };
