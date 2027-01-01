// npm run test:item-barcodes. The rules, and the real SQL in an in-process Postgres. Every name is made up.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { barcodeForms, barcodeItemsOn, productBarcode, sameBarcode } from "../../lib/item-barcode";
import { lookUpBarcode } from "../../lib/server/item-barcode";
import { barcodeRequest } from "../../lib/server/item-master-catalogue";
import { resolveCandidates, type Candidate } from "../../lib/scanner/identity";
import type { OperationalActor } from "../../lib/server/operational/authz";

const EAN = "8901234567890", UPC = "036000291452";
test("off unless the switch is exactly 1", () => { for (const value of [undefined, "", "0", "true"]) assert.equal(barcodeItemsOn(value), false); assert.equal(barcodeItemsOn("1"), true); });

test("only a real product barcode counts", () => {
  for (const good of [EAN, UPC, "96385074", "0" + UPC, "8901 2345 67890"]) assert.ok(productBarcode(good), good);
  for (const bad of ["8901234567894", "123", "TFACDEFG", "", "0000000000000", "https://example.invalid/8901234567890"]) assert.equal(productBarcode(bad), null, bad);
  assert.ok(sameBarcode(UPC, "0" + UPC)); assert.ok(barcodeForms("0" + UPC).includes(UPC)); assert.ok(!sameBarcode(EAN, UPC));
});

const id = (n: number) => `99000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { userId: id(4), businessId: id(1), businessGroupId: id(2), role: "owner" } as OperationalActor;

test("a scan finds the shop's own item first", async () => {
  let rows: unknown[] = [], scope: unknown[] = [];
  const query = { select: () => query, eq: (...a: unknown[]) => { scope = a; return query; }, in: () => query, limit: async () => ({ data: rows, error: null }) };
  const look = (code: string) => lookUpBarcode(actor, id(3), code, { allow: async () => ({ id: id(3), name: "Shop" }), db: () => ({ from: () => query }) as never });
  rows = [{ id: id(9), title: "Saved cap", current_entity_id: id(3) }]; assert.deepEqual(await look(EAN), { kind: "exists", item: { id: id(9), title: "Saved cap" } }); assert.deepEqual(scope, ["business_group_id", id(2)]);
  rows = [{ id: id(9), title: "Saved cap", current_entity_id: id(8) }]; assert.deepEqual(await look(EAN), { kind: "exists", item: null }, "no name from another branch");
  rows = []; assert.deepEqual(await look("123"), { kind: "invalid" }); assert.deepEqual(await look(EAN), { kind: "new", barcode: EAN });
  await assert.rejects(lookUpBarcode({ ...actor, role: "karigar" } as unknown as OperationalActor, id(3), EAN), /not permitted/);
});

test("the server checks the barcode and HSN again, and takes neither while the switch is off", () => {
  assert.throws(() => barcodeRequest({ barcode: EAN }, false), /not turned on/); assert.deepEqual(barcodeRequest({}, false), {}); assert.deepEqual(barcodeRequest({ barcode: "", hsn: "" }, true), {});
  assert.deepEqual(barcodeRequest({ barcode: EAN, hsn: "6505" }, true), { barcode: EAN, hsn: "6505" });
  assert.throws(() => barcodeRequest({ barcode: "8901234567894" }, true), /Scan the product barcode again/); assert.throws(() => barcodeRequest({ barcode: EAN, hsn: "65" }, true), /4, 6 or 8 digits/); assert.throws(() => barcodeRequest({ barcode: [EAN] }, true), /again/);
});

test("the barcode is saved once per business, with no stock", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create table businesses(id uuid primary key);create table business_groups(id uuid primary key,auth_business_id uuid);create table company_entities(id uuid primary key,business_group_id uuid);
      create table user_profiles(user_id uuid,business_id uuid,role text);create table entity_access(user_id uuid,company_entity_id uuid,permissions jsonb);
      create table products(id uuid primary key,business_group_id uuid,sku text,title text,category text,status text,product_type text,source_type text,created_by uuid,current_entity_id uuid,parent_product_id uuid,item_master_id uuid,internal_code text,barcode text,metadata jsonb,updated_at timestamptz);
      create table inventory_units(id uuid,product_id uuid,company_entity_id uuid,location_id uuid,barcode text,quantity numeric,status text,metadata jsonb,selling_price numeric);create table inventory_locations(id uuid,name text,company_entity_id uuid,location_type text);
      create table production_jobs(id uuid,company_entity_id uuid,business_group_id uuid,workspace jsonb,status text,created_by uuid,product_id uuid,created_at timestamptz);create table job_issue_slips(job_id uuid,slip_number text);
      create table external_parties(id uuid,name text,supplier_code text,metadata jsonb);create table item_colour_code_aliases(business_id uuid,product_id uuid,code text);
      insert into businesses values('${id(1)}');insert into business_groups values('${id(2)}','${id(1)}');insert into company_entities values('${id(3)}','${id(2)}');insert into user_profiles values('${id(4)}','${id(1)}','owner');`);
    for (const file of ["056_item_master_catalogue", "098_master_business_code_creation", "20261129055000_catalogue_edit_details", "20261206040000_scanner_label_lookup", "20261211090000_scanner_current_piece_label", "20270101080000_item_barcodes"]) await db.exec(readFileSync(`supabase/migrations/${file}.sql`, "utf8"));
    const create = async (over: object, operation = randomUUID()) => (await db.query<{ r: { id: string } }>("select item_master_command($1,$2,$3,$4,$5,$6) r", [id(1), id(2), id(4), id(3), operation, { action: "create", title: "Made-up cap", code: "", category: "accessory", unit: "pcs", parent: null, colour: "", size: "", ...over }])).rows[0].r;
    const row = async (item: string) => (await db.query<{ barcode: string | null; metadata: Record<string, unknown> }>("select barcode,metadata from products where id=$1", [item])).rows[0];
    const operation = randomUUID(), cap = await create({ barcode: EAN, hsn: "650500" }, operation), saved = await row(cap.id);
    assert.deepEqual([saved.barcode, saved.metadata.hsn_sac, saved.metadata.unit], [EAN, "650500", "pcs"]);
    const scan = async (code: string) => resolveCandidates((await db.query<{ r: Candidate[] }>("select scanner_label_candidates($1,$2,null,$3,false,$4) r", [id(2), id(3), code, id(4)])).rows[0].r);
    const seen = await scan(EAN); assert.ok(seen.kind === "match" && seen.record.productId === cap.id && seen.record.name === "Made-up cap", "the existing scanner finds it from the brand's barcode");
    assert.equal((await scan("4006381333931")).kind, "unknown");
    assert.deepEqual(await create({ barcode: EAN, hsn: "650500" }, operation), cap, "a retry adds nothing");
    await assert.rejects(create({ barcode: EAN }), /catalogue_barcode_in_use/); await assert.rejects(create({ code: EAN }), /catalogue_code_in_use/);
    await create({ barcode: UPC }); await assert.rejects(create({ barcode: "0" + UPC }), /catalogue_barcode_in_use/);
    await create({ code: "96385074" }); await assert.rejects(create({ barcode: "96385074" }), /catalogue_barcode_in_use/, "already used as an item code");
    await assert.rejects(create({ barcode: "abc" }), /catalogue_invalid/); await assert.rejects(create({ hsn: "65" }), /catalogue_invalid/);
    const plain = await row((await create({})).id); assert.equal(plain.barcode, null); assert.ok(!("hsn_sac" in plain.metadata));
    const size = await create({ parent: cap.id, colour: "Navy", size: "Free", barcode: "4006381333931" }); assert.equal((await row(size.id)).barcode, "4006381333931"); assert.equal((await row(cap.id)).barcode, EAN);
    assert.equal((await db.query<{ n: number }>("select count(*)::int n from inventory_units")).rows[0].n, 0);
    assert.equal((await db.query<{ ok: boolean }>("select has_function_privilege('authenticated','item_master_command(uuid,uuid,uuid,uuid,uuid,jsonb)','execute') ok")).rows[0].ok, false);
  } finally { await db.close(); }
});
