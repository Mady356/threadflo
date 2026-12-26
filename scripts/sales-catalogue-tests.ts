import assert from "node:assert/strict";
import { stagePiece } from "../lib/threadflo/retail-workflow";
import { randomUUID } from "node:crypto";
import { salesLocalDB, closeSalesDB } from "../lib/server/sales-database";
import { salesCatalogueLookup, salesCataloguePage, type CatalogueFilters } from "../lib/server/sales-catalogue";
import { salesCommand } from "../lib/server/sales-workspace";
import { closeProductionDB } from "../lib/server/production-workspace";
import type { SalesVisit } from "../lib/threadflo/sales-visit";
import type { OperationalActor } from "../lib/server/operational/authz";

// Fictional fixture business, fresh IDs per run so the suite can repeat on one database.
const owner: OperationalActor = {
  userId: randomUUID(),
  businessId: randomUUID(),
  businessGroupId: randomUUID(),
  role: "owner",
  isDemo: true,
};
const seller: OperationalActor = { ...owner, userId: randomUUID(), role: "sales" };
const outsider: OperationalActor = {
  userId: randomUUID(),
  businessId: randomUUID(),
  businessGroupId: randomUUID(),
  role: "owner",
  isDemo: true,
};
const entity = randomUUID(),
  shop = randomUUID(),
  godown = randomUUID(),
  outsiderEntity = randomUUID(),
  outsiderShop = randomUUID();
const none: CatalogueFilters = { query: "", category: "", occasion: "", liked: null, maxPrice: null };

async function main() {
  const db = salesLocalDB();
  assert(db, "Explicit isolated Sales database required");
  assert.equal((await db.query("select current_database() name")).rows[0].name, "threadflo_sales_20261001");
  assert((await db.query("select to_regclass('public.item_tax_profiles') as profiles")).rows[0].profiles,
    "Apply migration 087 to the isolated Sales test database before running this suite");
  for (const a of [owner, outsider]) {
    await db.query("insert into businesses(id,name) values($1,'Fictional catalogue tests') on conflict do nothing", [a.businessId]);
    await db.query("insert into business_groups(id,name,auth_business_id,is_demo) values($1,'Fictional catalogue tests',$2,true) on conflict do nothing", [a.businessGroupId, a.businessId]);
  }
  for (const a of [owner, seller, outsider]) {
    await db.query("insert into auth.users(id,email) values($1,$2) on conflict do nothing", [a.userId, `${a.role}-${a.userId.slice(-2)}@example.invalid`]);
    // The legacy users table names the Sales role "salesperson".
    await db.query("insert into users(id,name,role) values($1,'Catalogue operator',$2) on conflict do nothing", [a.userId, a.role === "sales" ? "salesperson" : a.role]);
  }
  await db.query("insert into company_entities(id,name,business_group_id) values($1,'Catalogue branch',$2),($3,'Other business branch',$4) on conflict do nothing", [entity, owner.businessGroupId, outsiderEntity, outsider.businessGroupId]);
  await db.query("update company_entities set gstin='27AAACF1234A1Z3',address='1 Fictional Road',gst_registration_review=$2 where id=$1", [entity, {
    gstin: "27AAACF1234A1Z3", kind: "regular", reviewedOn: "2026-09-01", turnoverByYear: {},
  }]);
  await db.query("insert into inventory_locations(id,name,company_entity_id,business_group_id) values($1,'Shop floor',$2,$3),($4,'Godown',$2,$3),($5,'Other shop',$6,$7) on conflict do nothing", [shop, entity, owner.businessGroupId, godown, outsiderShop, outsiderEntity, outsider.businessGroupId]);
  // Membership per the authoritative sign-in contract (user_profiles); the seller also needs a branch Sales grant.
  await db.query("insert into user_profiles(user_id,business_id,full_name,role) values($1,$2,'Catalogue owner','owner'),($3,$2,'Catalogue seller','sales'),($4,$5,'Other business owner','owner') on conflict do nothing", [owner.userId, owner.businessId, seller.userId, outsider.userId, outsider.businessId]);
  await db.query("insert into entity_access(user_id,company_entity_id,permissions) values($1,$2,$3)", [seller.userId, entity, { view: true, sales_entry: true, browse_sale_products: true }]);

  async function product(title: string, opts: { category?: string; price?: number; status?: string; group?: string; barcode?: string; metadata?: object; color?: string } = {}) {
    const id = randomUUID();
    await db!.query(
      "insert into products(id,sku,title,category,business_group_id,status,price,barcode,metadata,color) values($1,$2||'-'||left(($1::uuid)::text,8),$2,$3,$4,$5,$6,$7,$8,$9)",
      [id, title, opts.category || "Saree", opts.group || owner.businessGroupId, opts.status || "active", opts.price ?? null, opts.barcode || null, opts.metadata || {}, opts.color || null],
    );
    return id;
  }
  async function unit(productId: string, location: string, quantity: number, status = "in_stock", sellingPrice: number | null = null, metadata: object = {}) {
    await db!.query(
      "insert into inventory_units(id,product_id,company_entity_id,location_id,sku,quantity,status,selling_price,cost_price,metadata) values($1,$2,$3,$4,'U',$5,$6,$7,100,$8)",
      [randomUUID(), productId, entity, location, quantity, status, sellingPrice, metadata],
    );
  }

  const chanderi = await product("Blue Chanderi Saree", { price: 5000, barcode: "CAT-CH-01" });
  await db.query("select append_item_tax_profile($1,$2,$3,null)", [owner.businessGroupId, chanderi, {
    id: randomUUID(), effectiveFrom: "2025-09-22", status: "approved", hsn: "520812", description: "Fictional woven cotton cloth",
    category: "fabric", form: "fabric", construction: "woven", fibre: "cotton", rule: "fixed", rate: 5,
    treatment: "standard", source: "manual", reference: "Isolated fixed-rate fixture", evidence: "Review approved for test only.",
  }]);
  await unit(chanderi, shop, 1, "in_stock", 4800);
  await unit(chanderi, shop, 1, "in_stock", 4800);
  await unit(chanderi, shop, 1, "reserved", 4800);
  await unit(chanderi, shop, 1, "in_stock", 4800, { reservation: "customer hold" });
  const purchase = randomUUID();
  await db.query("insert into purchase_entries(id,company_entity_id,business_group_id,invoice_number) values($1,$2,$3,'CAT-INV-1')", [purchase, entity, owner.businessGroupId]);
  await db.query("insert into purchase_line_items(id,purchase_entry_id,product_id,raw_description,quantity,rate,gst_rate) values($1,$2,$3,'Chanderi',4,3000,12)", [randomUUID(), purchase, chanderi]);

  const ghagra = await product("Rani Ghagra Set", { category: "Lehenga", price: 9000, metadata: { gst_inclusive_retail_rate: 9500, purchase_attributes: { work: "Sequins, Mirror work", otherColours: "Copper" } } });
  await unit(ghagra, godown, 1, "in_stock", 9900);
  await product("Archived Kurta", { status: "archived" });
  await product("Foreign Dupatta", { group: outsider.businessGroupId, barcode: "CAT-CH-01" });
  for (let i = 0; i < 45; i++) await product(`Zari Stole ${String(i).padStart(2, "0")}`, { category: "Stole", price: 1000 + i });

  // First page: 40 items, archived and other-business products excluded, title order.
  const first = await salesCataloguePage(owner, { entity, location: shop, filters: none, offset: 0 });
  assert.equal(first.total, 47);
  assert.equal(first.catalogueSize, 47);
  assert.equal(first.items.length, 40);
  assert.equal(first.next, 40);
  assert.deepEqual(first.items.slice(0, 2).map((i) => i.product.title), ["Blue Chanderi Saree", "Rani Ghagra Set"]);
  assert(!first.items.some((i) => ["Archived Kurta", "Foreign Dupatta"].includes(i.product.title)));
  assert.deepEqual(first.categories, ["Lehenga", "Saree", "Stole"]);
  assert.equal(first.location.name, "Shop floor");
  const second = await salesCataloguePage(owner, { entity, location: shop, filters: none, offset: 40 });
  assert.equal(second.items.length, 7);
  assert.equal(second.next, null);
  assert.equal(second.categories, undefined);
  assert.equal(new Set([...first.items, ...second.items].map((i) => i.product.id)).size, 47);

  // Stock and price follow confirm-time rules: sellable units at this location only.
  const ch = first.items[0];
  assert.equal(ch.stock.here, 2);
  assert.equal(ch.stock.reserved, 2);
  assert.equal(ch.stock.label, "2 available here");
  assert.equal(ch.line.rate, 4800);
  assert.equal(ch.line.gst, undefined);
  assert.equal(ch.line.hsn, "520812");
  // Since 81c25344 the line shows the business-facing code (business/master/internal code, SKU) before the barcode.
  assert.equal(ch.line.code, (await db!.query("select sku from products where id=$1", [chanderi])).rows[0].sku);
  assert.notEqual(ch.line.code, "CAT-CH-01");
  const gh = first.items[1];
  assert.equal(gh.stock.here, 0);
  assert.equal(gh.stock.label, "1 available elsewhere");
  // Receipt pricing (sales-pricing.ts): the only physical piece's receipt price is authoritative (godown 9900);
  // the product/master rate (9500) is a preview only when no stock row exists. Catalogue rate = lowest matching variant (d2818cbc).
  assert.equal(gh.line.rate, 9900, "No units here: the real piece's receipt price, not the product preset");
  const atGodown = await salesCatalogueLookup(owner, { entity, location: godown, ids: [ghagra] });
  assert.equal(atGodown.items[0].line.rate, 9900);
  assert.equal(atGodown.items[0].stock.here, 1);

  // Search, category, liked and price filters.
  const search = (filters: Partial<CatalogueFilters>) =>
    salesCataloguePage(owner, { entity, location: shop, filters: { ...none, ...filters }, offset: 0 }).then((r) => r.items.map((i) => i.product.title));
  assert.deepEqual(await search({ query: "chanderi" }), ["Blue Chanderi Saree"]);
  assert.deepEqual(await search({ query: "cat-ch-01" }), ["Blue Chanderi Saree"]);
  assert.deepEqual(await search({ category: "Lehenga" }), ["Rani Ghagra Set"]);
  assert.deepEqual(await search({ liked: [ghagra, randomUUID()] }), ["Rani Ghagra Set"]);
  assert.deepEqual(await search({ maxPrice: 1001 }), ["Zari Stole 00", "Zari Stole 01"]);
  assert.deepEqual(await search({ query: "dupatta" }), [], "Other business products never match");
  for (const query of ["sequins", "mirror work", "copper"]) assert.deepEqual(await search({ query }), ["Rani Ghagra Set"], `Work and other colours saved with the purchase are found: ${query}`);
  assert.deepEqual(await search({ query: "otherColours" }), [], "The names of the saved details are not searched");

  // Exact lookups for scans and variants stay inside the business.
  assert.deepEqual((await salesCatalogueLookup(owner, { entity, location: shop, code: " cat-ch-01 " })).items.map((i) => i.product.id), [chanderi]);
  assert.deepEqual((await salesCatalogueLookup(outsider, { entity: outsiderEntity, location: outsiderShop, code: "CAT-CH-01" })).items.map((i) => i.product.title), ["Foreign Dupatta"]);

  // A location outside the branch is refused.
  await assert.rejects(salesCataloguePage(owner, { entity, location: outsiderShop, filters: none, offset: 0 }), /authorised selling location/);
  await assert.rejects(salesCatalogueLookup(outsider, { entity: outsiderEntity, location: shop, ids: [chanderi] }), /authorised selling location/);

  // Parity: a non-manager confirms a sale built from catalogue lines unchanged.
  // Sales V2 checkout binds each line to an actual sellable lot, as the UI does with stagePiece (two 1-pc lots here).
  const lots = (await db!.query("select id,quantity,selling_price from inventory_units where product_id=$1 and location_id=$2 and status='in_stock' and coalesce(metadata->>'reservation','')='' order by id", [chanderi, shop])).rows;
  assert.equal(lots.length, 2);
  const lines = lots.map((lot: any) => stagePiece({
    id: randomUUID(), pid: ch.product.id, name: ch.line.name, code: ch.line.code, qty: 1, unit: ch.line.unit,
    rate: ch.line.rate, gst: ch.line.gst, disc: 0, hsn: ch.line.hsn, handover: "Take now",
  } as any, { id: lot.id, barcode: null, quantity: Number(lot.quantity), colour: "", revision: 0, unit: ch.line.unit, serialized: false, retailPreset: Number(lot.selling_price) } as any, []));
  const id = randomUUID();
  const visit: SalesVisit = {
    id, revision: 0, status: "active", createdAt: "2026-10-11T10:00:00Z", updatedAt: "2026-10-11T10:00:00Z",
    operator: "Catalogue operator", context: { buyingFor: "", occasion: "", age: "", budget: "" }, reactions: {}, requests: [],
    filters: { query: "", category: "", occasion: "", liked: false, maxPrice: "" }, view: "items", scroll: 0,
    payments: [{ id: randomUUID(), mode: "UPI", amount: 9600 }], noPurchaseReason: "",
    document: { id, form: "si", h: { company_entity_id: entity, godown: shop, party: "", date: "2026-10-11", tax_inclusive: true, supply_mode: "pickup" }, lines, conf: {}, history: [] },
  } as SalesVisit;
  const confirmed = await salesCommand(seller, { id, revision: 0, eventId: randomUUID(), action: "confirm", document: visit, payload: {} } as any);
  assert.equal(Number(confirmed.total), 9600);
  assert.equal(confirmed.document.document.taxSnapshot.lines[0].rate, 5);
  const after = await salesCatalogueLookup(owner, { entity, location: shop, ids: [chanderi] });
  assert.equal(after.items[0].stock.here, 0, "Sold units no longer count as sellable");

  console.log("PASS sales catalogue: 40-item pages, business isolation, location authorisation, confirm-rule price/GST/stock, search/category/liked/price filters, scans, non-manager confirm parity");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeSalesDB();
    await closeProductionDB().catch(() => undefined);
  });
