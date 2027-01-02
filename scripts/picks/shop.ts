// A made-up shop for the picks checks. Every name, number and photo is invented.
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import sharp from "sharp";
import type { Stand } from "./rest";

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const SHOP = id(1), GROUP = id(2), MAIN = id(3), SECOND = id(4), OTHER = id(5), OWNER = id(9), SELLER = id(10), HELPER = id(8), FLOOR = id(11), STORE = id(12), KARIGAR = id(13), ADITI = id(21), TEXTILES = id(22), STRANGER = id(23);
export const LEHENGA = id(100), SAREE = id(101), DESIGN = id(102), MUSTARD = id(103), RED = id(104), KURTA = id(105), CODED = id(106), BARE = id(107);
/** `extensions` are for checks that need more of Postgres than this shop does, such as pgvector. */
export async function shop(photos: Partial<Record<string, Buffer>> = {}, extensions?: Record<string, any>): Promise<Stand & { sql: (q: string, a?: unknown[]) => Promise<any[]> }> {
  const pg = new PGlite(extensions ? { extensions } : undefined), files = new Map<string, Buffer>();
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls; alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    create table businesses(id uuid primary key, name text); create table business_groups(id uuid primary key, name text, is_demo boolean default false, auth_business_id uuid);
    create table company_entities(id uuid primary key, business_group_id uuid, name text, entity_type text, gstin text, is_active boolean default true, default_godown_id uuid);
    create table entity_access(id uuid primary key default gen_random_uuid(), user_id uuid, company_entity_id uuid, permissions jsonb);
    create table customers(id uuid primary key, business_group_id uuid, name text, phone text);
    create table inventory_locations(id uuid primary key, company_entity_id uuid, name text, location_type text, is_active boolean default true);
    create table external_parties(id uuid default gen_random_uuid(), business_group_id uuid, name text, party_type text);
    create table products(id uuid primary key, business_group_id uuid, current_entity_id uuid, parent_product_id uuid, item_master_id uuid, title text, category text, fabric text, color text, occasion text, price numeric, status text default 'active', internal_code text default 'SECRET-CODE', metadata jsonb default '{}', created_at timestamptz default now());
    create table item_masters(id uuid primary key, business_group_id uuid, name text, default_unit text default 'pcs');
    create table inventory_units(id uuid default gen_random_uuid(), product_id uuid, location_id uuid, status text default 'in_stock', quantity numeric, selling_price numeric, cost_price numeric default 666.13, metadata jsonb default '{}', business_group_id uuid default '${GROUP}');
    create table clothing_profiles(id uuid primary key, business_id uuid, entity_id uuid, target_type text, target_id text, line_id text, document jsonb);
    create table capture_assets(id uuid primary key, business_id uuid, entity_id uuid, line_id text, mode text default 'product', status text default 'stored', target_type text, target_id text, original_path text, removal_requested_at timestamptz, metadata jsonb);
    create table product_profile_bindings(profile_id uuid, business_id uuid, entity_id uuid, product_id uuid, draft_id text, line_id text);`);
  for (const f of ["20261213030000_sales_catalogue_stock_summary", "20261226120000_picks_links"]) await pg.exec(readFileSync(`supabase/migrations/${f}.sql`, "utf8"));
  await pg.exec(`insert into businesses values('${SHOP}','Kesar Lane'),('${OTHER}','Someone else'); insert into business_groups values('${GROUP}','Kesar Lane',false,'${SHOP}'); insert into company_entities(id,business_group_id,name) values('${MAIN}','${GROUP}','Kesar Lane'),('${SECOND}','${GROUP}','Second shop');
    insert into inventory_locations values('${FLOOR}','${MAIN}','Shop floor','showroom'),('${STORE}','${MAIN}','Store room','godown'),('${KARIGAR}','${MAIN}','With the karigar','external_party');
    insert into external_parties(business_group_id,name,party_type) values('${GROUP}','Kalpana Mills','supplier');
    insert into customers values('${ADITI}','${GROUP}','Aditi Sharma','9800012345'),('${TEXTILES}','${GROUP}','Meera Textiles',''),('${STRANGER}','${OTHER}','Not ours','9800099999');`);
  const item = (n: string, title: string, price: number | null, more: { parent?: string; category?: string; fabric?: string; colour?: string } = {}) => pg.query("insert into products(id,business_group_id,current_entity_id,title,price,parent_product_id,category,fabric,metadata) values($1,$2,$3,$4,$5,$6,$7,$8,$9)", [n, GROUP, MAIN, title, price, more.parent ?? null, more.category ?? null, more.fabric ?? null, more.colour ? { colour: more.colour } : {}]);
  const stock = (n: string, quantity: number, place = FLOOR) => pg.query("insert into inventory_units(product_id,location_id,quantity) values($1,$2,$3)", [n, place, quantity]);
  const photo = async (n: string, a: number) => {
    const path = `business/${SHOP}/capture/${id(500 + a)}/original.jpg`, bytes = photos[n] ?? await sharp({ create: { width: 900, height: 1200, channels: 3, background: { r: 120 + a * 9, g: 40, b: 60 } } }).withExif({ IFD0: { Artist: "SECRET-PHONE" }, IFD3: { GPSLatitude: "22/1 34/1 0/1" } }).jpeg().toBuffer();
    await pg.query("insert into clothing_profiles values($1,$2,$3,'product',$4,'line',$5)", [id(700 + a), SHOP, MAIN, n, { subject: { scope: "design" }, assets: [{ asset_id: id(500 + a), kind: "image", roles: ["front"], component_ids: ["main"] }] }]);
    await pg.query("insert into capture_assets(id,business_id,entity_id,line_id,target_type,target_id,original_path,metadata) values($1,$2,$3,'line','product',$4,$5,$6)", [id(500 + a), SHOP, MAIN, n, path, { original: { mime_type: "image/jpeg", width_px: 900, height_px: 1200 } }]); files.set(path, bytes);
  };
  await item(LEHENGA, "Maroon silk lehenga set", 12500); await item(SAREE, "Green organza saree", 6800); await item(DESIGN, "Bandhani dupatta", 1450); await item(MUSTARD, "Bandhani dupatta", 1450, { parent: DESIGN, colour: "Mustard" }); await item(RED, "Bandhani dupatta", 1650, { parent: DESIGN, colour: "Red" });
  await item(KURTA, "Ivory cotton kurta", 2200); await item(CODED, "KL/2231 Kalpana", 900); await item(BARE, "Blue cotton stole", 700);
  await stock(LEHENGA, 1); await stock(SAREE, 1); await stock(MUSTARD, 3); await stock(RED, 1, STORE); await stock(KURTA, 2, STORE); await stock(KURTA, 7, KARIGAR); await stock(CODED, 2); await stock(BARE, 5);
  await photo(LEHENGA, 1); await photo(SAREE, 2); await photo(MUSTARD, 3); await photo(KURTA, 4); await photo(CODED, 5);
  await pg.exec("set role service_role");
  return { pg, files, log: [], fail: "", sql: (q, a = []) => pg.query(q, a).then((r) => r.rows as any[]) };
}
