/**
 * Proposed P01 + P02 on throwaway PostgreSQL clusters carrying the full application migration chain.
 * Synthetic fixtures only. Never points at a hosted project.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type pg from "pg";
import { installChain } from "./chain";
import { SNAPSHOT_DIR } from "./effective-functions";
import { EDITS } from "./generate-p02";

const DIR = "docs/architecture/product-operations-generalization/proposed-migrations";
const P01 = readFileSync(`${DIR}/P01_product_variants.sql`, "utf8");
const P02 = readFileSync(`${DIR}/P02_receipt_tracking_mode.sql`, "utf8");
const pass = (m: string) => console.log(`PASS ${m}`);

type Ctx = { g: string; e: string; l1: string; l2: string; actor: string };
async function seed(db: pg.Client): Promise<Ctx> {
  const b = randomUUID(), g = randomUUID(), e = randomUUID(), l1 = randomUUID(), l2 = randomUUID(), actor = randomUUID();
  await db.query(`insert into businesses(id,name) values($1,'Synthetic business')`, [b]);
  await db.query(`insert into business_groups(id,name,auth_business_id) values($1,'Synthetic group',$2)`, [g, b]);
  await db.query(`insert into auth.users(id,email) values($1,$2)`, [actor, `${actor}@example.invalid`]);
  await db.query(`insert into company_entities(id,name,business_group_id) values($1,'Synthetic branch',$2)`, [e, g]);
  await db.query(`insert into inventory_locations(id,name,company_entity_id,business_group_id) values($1,'Shop',$3,$4),($2,'Godown',$3,$4)`, [l1, l2, e, g]);
  return { g, e, l1, l2, actor };
}
async function product(db: pg.Client, c: Ctx, title: string, extra: Record<string, unknown> = {}) {
  const id = randomUUID();
  await db.query(`insert into products(id,title,status,business_group_id,current_entity_id) values($1,$2,'active',$3,$4)`, [id, title, c.g, c.e]);
  for (const [k, v] of Object.entries(extra)) await db.query(`update products set ${k}=$2 where id=$1`, [id, v]);
  return id;
}
async function variant(db: pg.Client, c: Ctx, productId: string, mode: string, options: object, extra: { sku?: string; barcode?: string } = {}) {
  return (await db.query(`insert into product_variants(business_group_id,product_id,tracking_mode,option_values,sku,barcode) values($1,$2,$3,$4,$5,$6) returning id`,
    [c.g, productId, mode, JSON.stringify(options), extra.sku ?? null, extra.barcode ?? null])).rows[0].id as string;
}
function inward(db: pg.Client, c: Ctx, invoice: string, lines: object[]) {
  return db.query(`select commit_purchase_inward($1,$2,$3,null,$4,current_date,0,0,0,true,$5) r`, [c.g, c.actor, c.e, invoice, JSON.stringify(lines)]).then(r => r.rows[0].r);
}
const line = (c: Ctx, productId: string, quantity: number, extra: object = {}) =>
  ({ product_id: productId, location_id: c.l1, quantity, rate: 100, unit: "pcs", physical_identity: true, sku: "ART-1", ...extra });
const units = (db: pg.Client, productId: string) =>
  db.query(`select * from inventory_units where product_id=$1 order by created_at, id`, [productId]).then(r => r.rows);
const onHand = (db: pg.Client, productId: string, location?: string) =>
  db.query(`select coalesce(sum(quantity),0)::numeric n from inventory_units where product_id=$1 and status='in_stock' and ($2::uuid is null or location_id=$2)`, [productId, location ?? null]).then(r => Number(r.rows[0].n));
async function refuses(p: Promise<unknown>, code: string, label: string) {
  await assert.rejects(p, (e: Error) => e.message.includes(code), label);
}
const shape = (rows: any[]) => rows.map(r => ({ quantity: Number(r.quantity), status: r.status, serial: r.metadata?.physicalIdentityVersion ?? null, uf: /^UF-/.test(r.barcode ?? ""), sku: r.sku, unit: r.metadata?.unit }));

async function legacyCompatibility() {
  // Before/after on one populated database: P01 + P02 must leave existing rows and barcodes untouched,
  // and a legacy (no variant, no default) receipt must produce the identical row shape afterwards.
  const c = await installChain("legacy");
  try {
    const db = c.client, ctx = await seed(db);
    const saree = await product(db, ctx, "Synthetic saree"), lot = await product(db, ctx, "Synthetic fabric roll");
    await inward(db, ctx, "LEG-1", [line(ctx, saree, 3), line(ctx, lot, 12.5, { unit: "m" })]);
    const before = await db.query(`select * from inventory_units order by id`).then(r => r.rows);
    await db.query(P01); await db.query(P02);
    const after = await db.query(`select * from inventory_units order by id`).then(r => r.rows);
    assert.deepEqual(after.map(({ variant_id, ...r }) => r), before, "existing stock rows unchanged");
    assert.ok(after.every(r => r.variant_id === null));
    pass(`P01+P02 on a populated chain: ${before.length} existing rows, product codes and UF- barcodes unchanged`);
    const saree2 = await product(db, ctx, "Synthetic saree 2"), lot2 = await product(db, ctx, "Synthetic fabric roll 2");
    await inward(db, ctx, "LEG-2", [line(ctx, saree2, 3), line(ctx, lot2, 12.5, { unit: "m" })]);
    assert.deepEqual(shape(await units(db, saree2)), shape(await units(db, saree)));
    assert.deepEqual(shape(await units(db, lot2)), shape(await units(db, lot)));
    pass("legacy receipt decision unchanged: v3 garment pcs -> 3 serialized UF- pieces; metre line -> one quantity row");
    // Untouched consequential functions keep their snapshotted bodies.
    const replaced = new Set(EDITS.map(([f]) => f));
    const manifest = JSON.parse(readFileSync(`${SNAPSHOT_DIR}/manifest.json`, "utf8")) as Record<string, { sha256: string; file: string }>;
    const { createHash } = await import("node:crypto");
    for (const [sig, m] of Object.entries(manifest)) {
      const def = (await db.query(`select pg_get_functiondef($1::regprocedure) d`, [sig])).rows[0].d;
      const same = createHash("sha256").update(def).digest("hex") === m.sha256;
      assert.equal(same, !replaced.has(m.file), `${sig} ${replaced.has(m.file) ? "replaced" : "unchanged"}`);
    }
    pass(`${Object.keys(manifest).length - replaced.size} other snapshotted functions unchanged; ${replaced.size} replaced as reviewed`);
  } finally { await c.stop(); }
}

async function generalization() {
  const c = await installChain("general", [P01, P02]);
  try {
    const db = c.client, ctx = await seed(db);

    // Quantity caps by product default (no variants).
    const cap = await product(db, ctx, "Synthetic cap", { tracking_mode_default: "quantity", attribute_schema_id: "headwear.cap.v1" });
    await inward(db, ctx, "CAP-1", [line(ctx, cap, 500)]);
    let rows = await units(db, cap);
    assert.equal(rows.length, 1); assert.equal(Number(rows[0].quantity), 500); assert.equal(rows[0].metadata.physicalIdentityVersion, undefined);
    assert.ok(!/^UF-/.test(rows[0].barcode ?? ""));
    assert.equal((await db.query(`select count(*)::int n, sum(quantity)::int q from inventory_movements where product_id=$1 and movement_type='inward'`, [cap])).rows[0].q, 500);
    pass("receiving 500 quantity-tracked caps creates 1 stock row of 500 (no piece records, no UF- barcodes) and one inward movement of 500");

    // Serialized garments by variant: permanent identities with the variant link.
    const kurta = await product(db, ctx, "Synthetic kurta");
    const kurtaM = await variant(db, ctx, kurta, "serialized", { size: "M" }, { sku: "KR-M" });
    await inward(db, ctx, "KR-1", [line(ctx, kurta, 2, { variant_id: kurtaM })]);
    rows = await units(db, kurta);
    assert.equal(rows.length, 2); assert.ok(rows.every(r => r.metadata.physicalIdentityVersion === 1 && /^UF-/.test(r.barcode) && Number(r.quantity) === 1 && r.variant_id === kurtaM));
    assert.equal((await db.query(`select metadata->>'variant_id' v from purchase_line_items where product_id=$1`, [kurta])).rows[0].v, kurtaM);
    pass("receiving serialized garments still creates permanent UF- identities (qty 1 each), now linked to the variant and recorded on the purchase line");
    await refuses(db.query(`select apply_stock_delta($1,$2,$3,-1,array['in_stock'],'sold')`, [kurta, ctx.l1, ctx.e]), "retail_exact_stock_transition_required", "serialized exact-piece guard");
    pass("serialized pieces keep exact-piece custody: product-level quantity decrement still refused");

    // Cap with S/M variants.
    const vcap = await product(db, ctx, "Synthetic variant cap", { attribute_schema_id: "headwear.cap.v1" });
    const s = await variant(db, ctx, vcap, "quantity", { size: "S", colour: "Navy" }, { sku: "CAP-1", barcode: "8901234500011" });
    const m = await variant(db, ctx, vcap, "quantity", { size: "M", colour: "Navy" }, { sku: "CAP-1", barcode: "8901234500012" });
    await inward(db, ctx, "VC-1", [line(ctx, vcap, 500, { variant_id: s }), line(ctx, vcap, 200, { variant_id: m, location_id: ctx.l2 })]);
    rows = await units(db, vcap);
    assert.deepEqual(rows.map(r => [r.variant_id, Number(r.quantity)]).sort(), [[s, 500], [m, 200]].sort());
    pass("same merchant SKU on two variants is allowed; per-variant quantity rows at their locations");
    await refuses(inward(db, ctx, "VC-2", [line(ctx, vcap, 5)]), "variant_required", "receipt without variant");
    await refuses(inward(db, ctx, "VC-3", [line(ctx, vcap, 5, { variant_id: kurtaM })]), "variant_outside_product", "foreign variant");
    pass("a product with live variants refuses unscoped or foreign-variant receipts");

    // Partial sale and return, exact quantities.
    const sale = (pid: string, q: number, loc = ctx.l1) => db.query(`select commit_sale($1,$2,$3,'Walk-in','S-'||gen_random_uuid(),current_date,0,true,$4) r`,
      [ctx.g, ctx.actor, ctx.e, JSON.stringify([{ product_id: pid, quantity: q, location_id: loc, rate: 10 }])]).then(r => r.rows[0].r);
    const sold = await sale(cap, 120);
    assert.equal(await onHand(db, cap), 380);
    const saleId = sold.saleId ?? sold.sale_id ?? (await db.query(`select id from sale_entries order by created_at desc limit 1`)).rows[0].id;
    await db.query(`select commit_sales_return($1,$2,$3,$4,$5,7,$6,'Size','resellable',70,true)`, [ctx.g, ctx.actor, cap, ctx.l1, ctx.e, saleId]);
    assert.equal(await onHand(db, cap), 387);
    await refuses(db.query(`select commit_sales_return($1,$2,$3,$4,$5,114,$6,'x','resellable',0,true)`, [ctx.g, ctx.actor, cap, ctx.l1, ctx.e, saleId]), "return_exceeds_sale", "over-return");
    pass("partial sale of 120 of 500 leaves 380; return of 7 restores 387; returning more than sold is refused");

    const soldS = await sale(vcap, 30);
    rows = await units(db, vcap);
    assert.equal(rows.filter(r => r.variant_id === s && r.status === "in_stock").reduce((n, r) => n + Number(r.quantity), 0), 470);
    assert.ok(rows.filter(r => r.status === "sold").every(r => r.variant_id === s), "sold split keeps the variant");
    assert.ok(soldS);
    await inward(db, ctx, "VC-4", [line(ctx, vcap, 10, { variant_id: m })]);
    await refuses(sale(vcap, 5), "variant_scope_required", "product-level sale across variants");
    await refuses(db.query(`select commit_sales_return($1,$2,$3,$4,$5,1,$6,'x','resellable',0,true)`, [ctx.g, ctx.actor, vcap, ctx.l1, ctx.e, (await db.query(`select id from sale_entries order by created_at desc limit 1`)).rows[0].id]), "variant_scope_required", "unscoped return");
    pass("variant stock never FIFO-mixes: splits keep variant_id; product-level sale/return across variants fails closed");

    // Transfer (legacy product-level path) keeps exact quantities.
    await db.query(`select commit_godown_transfer($1,$2,$3,$4,$5,$6,100,'Restock')`, [ctx.g, ctx.actor, cap, ctx.l1, ctx.l2, ctx.e]);
    assert.equal(await onHand(db, cap, ctx.l1), 287); assert.equal(await onHand(db, cap, ctx.l2), 100);
    pass("transfer of 100 quantity caps: 287 shop / 100 godown, exact");

    // Concurrency: two sessions selling from the same 500-unit row cannot oversell.
    const conc = await product(db, ctx, "Synthetic concurrent cap", { tracking_mode_default: "quantity" });
    await inward(db, ctx, "CC-1", [line(ctx, conc, 500)]);
    const [a, b] = [await c.connect(), await c.connect()];
    await a.query("begin"); await b.query("begin");
    await a.query(`select apply_stock_delta($1,$2,$3,-300,array['in_stock'],'sold')`, [conc, ctx.l1, ctx.e]);
    const second = b.query(`select apply_stock_delta($1,$2,$3,-300,array['in_stock'],'sold')`, [conc, ctx.l1, ctx.e]);
    await new Promise(r => setTimeout(r, 300));
    await a.query("commit");
    await refuses(second, "insufficient_stock", "second concurrent sale"); await b.query("rollback");
    assert.equal(await onHand(db, conc), 200);
    pass("concurrent sales of 300 + 300 against 500: second blocks on the row lock, then is refused; 200 remain");

    // Tracking-mode transitions.
    await refuses(db.query(`update product_variants set tracking_mode='serialized' where id=$1`, [s]), "tracking_mode_stock_on_hand", "variant mode change with stock");
    await refuses(db.query(`update products set tracking_mode_default='serialized' where id=$1`, [cap]), "tracking_mode_stock_on_hand", "product default change with stock");
    await refuses(db.query(`update product_variants set status='archived' where id=$1`, [s]), "variant_stock_on_hand", "archive with stock");
    const empty = await variant(db, ctx, vcap, "quantity", { size: "L", colour: "Navy" });
    await db.query(`update product_variants set tracking_mode='serialized' where id=$1`, [empty]);
    assert.equal((await units(db, vcap)).filter(r => r.variant_id === empty).length, 0);
    pass("tracking mode changes are refused with stock on hand and allowed at zero without inventing pieces");

    // Identity guards.
    await refuses(variant(db, ctx, cap, "quantity", {}, { barcode: "UF-123" }), "product_variants_barcode_check", "UF- variant barcode");
    await refuses(variant(db, ctx, vcap, "quantity", { size: "XL" }, { barcode: "8901234500011" }), "product_variants_live_barcode", "duplicate live variant barcode");
    await refuses(variant(db, ctx, vcap, "quantity", { size: "S", colour: "Navy" }), "product_variants_live_options", "duplicate option combination");
    await refuses(db.query(`update inventory_units set variant_id=$1 where product_id=$2 and variant_id=$3`, [m, vcap, s]), "immutable_variant_link", "relink");
    await refuses(db.query(`insert into inventory_units(product_id,location_id,company_entity_id,quantity,status) values($1,$2,$3,5,'in_stock')`, [vcap, ctx.l1, ctx.e]), "variant_scope_required", "unscoped insert");
    await refuses(db.query(`update product_variants set product_id=$1 where id=$2`, [cap, s]), "immutable_variant_product", "move variant");
    const other = await seed(db);
    await refuses(db.query(`insert into product_variants(business_group_id,product_id,tracking_mode) values($1,$2,'quantity')`, [other.g, cap]), "variant_product_outside_business", "cross-tenant variant");
    pass("variant barcode stays outside UF- space, live barcodes/options unique, links immutable, unscoped and cross-tenant writes refused");

    const roll = await product(db, ctx, "Synthetic roll", { tracking_mode_default: "serialized" });
    await refuses(inward(db, ctx, "R-1", [line(ctx, roll, 3, { unit: "m" })]), "serialized_requires_piece_unit", "serialized metres");
    const batch = await product(db, ctx, "Synthetic batch", { tracking_mode_default: "batch" });
    await refuses(inward(db, ctx, "B-1", [line(ctx, batch, 3)]), "batch_tracking_not_enabled", "batch");
    pass("serialized requires a piece unit; batch is a contract mode refused at receipt until lot tracking is approved");

    for (const role of ["anon", "authenticated"]) {
      await db.query(`set role ${role}`);
      await refuses(db.query(`select * from product_variants`), "permission denied", `${role} table`);
      await refuses(db.query(`select receipt_tracking_mode($1,$2,null,false)`, [ctx.g, cap]), "permission denied", `${role} function`);
      await db.query("reset role");
    }
    pass("client roles cannot read product_variants or call receipt_tracking_mode");

    // V3 Purchase receive (transition_purchase_invoice) end to end: variantId flows to stock; duplicate detection is
    // keyed on supplier + bill number, so the same invoice photographed after a PDF upload is refused at confirmation.
    const business = (await db.query(`select auth_business_id b from business_groups where id=$1`, [ctx.g])).rows[0].b;
    const supplier = randomUUID();
    await db.query(`insert into external_parties(id,name,business_group_id) values($1,'Fictional Headwear Co.',$2)`, [supplier, ctx.g]);
    const receive = (bill: string, lines: object[]) => db.query(`select transition_purchase_invoice($1,$2,$3,$4,'receive',$5,$6,true) r`, [business, ctx.g, ctx.actor, randomUUID(),
      JSON.stringify({ h: { company_entity_id: ctx.e, party: supplier, godown: ctx.l1, bill_no: bill, date: "2026-11-20", item_identity_version: "3" }, lines }),
      JSON.stringify({ taxable: 0, tax: 0, net: 0, lines: lines.map(() => ({ amount: 0 })) })]).then(r => r.rows[0].r);
    const v3cap = await product(db, ctx, "Synthetic V3 cap");
    const navyS = await variant(db, ctx, v3cap, "quantity", { size: "S" });
    await receive("FH-88213", [{ id: "l1", pid: v3cap, variantId: navyS, qty: 300, rate: 145, unit: "pcs", name: "Six-panel cap S", code: "CAP-NVY-S" }]);
    rows = await units(db, v3cap);
    assert.deepEqual(rows.map(r => [r.variant_id, Number(r.quantity), r.metadata.physicalIdentityVersion ?? null]), [[navyS, 300, null]]);
    pass("V3 receive: a quantity variant on an item_identity_version 3 document creates one row of 300, linked to the variant");
    const garment = await product(db, ctx, "Synthetic V3 kurta");
    await refuses(receive(" fh-88213 ", [{ id: "l2", pid: garment, qty: 1, rate: 1, unit: "pcs", name: "Same invoice, photographed" }]), "duplicate_supplier_invoice", "duplicate");
    assert.equal((await units(db, garment)).length, 0);
    pass("same supplier invoice captured again (case/spacing differ) is refused as duplicate_supplier_invoice; no stock created");

    // Later receipt of the remaining quantity (purchase_receive_remaining) keeps quantity mode and the variant.
    const later = await product(db, ctx, "Synthetic later cap");
    const navyM = await variant(db, ctx, later, "quantity", { size: "M" });
    const first = await receive("FH-90001", [{ id: "l3", pid: later, variantId: navyM, qty: 500, receivedQty: 120, rate: 145, unit: "pcs", name: "Cap M", code: "CAP-NVY-M",
      receiptPartitions: JSON.stringify([{ id: "p1", colour: "", size: "M", location: ctx.l1, quantity: 120 }]) }]);
    await db.query(`insert into user_profiles(user_id,business_id,full_name,role) values($1,$2,'Synthetic owner','owner')`, [ctx.actor, business]);
    await db.query(`update purchase_invoice_receipts set stage='posted', document=jsonb_set(document,'{h,purchase_receiving_version}','"1"') where purchase_id=$1`, [first.purchaseId]);
    await db.query(`update purchase_entries set status='confirmed' where id=$1`, [first.purchaseId]);
    const grown = [{ id: "p1", colour: "", size: "M", location: ctx.l1, quantity: 500 }];
    await db.query(`select purchase_receive_remaining($1,$2,$3,$4,$5,0,$6)`, [business, ctx.g, ctx.actor, first.purchaseId, randomUUID(), JSON.stringify([{ id: "l3", receivedQty: 500, partitions: grown }])]);
    rows = await units(db, later);
    assert.deepEqual(rows.map(r => [r.variant_id, Number(r.quantity)]).sort(), [[navyM, 120], [navyM, 380]].sort());
    assert.ok(rows.every(r => r.metadata.physicalIdentityVersion === undefined));
    pass("later receipt of the remaining 380 of 500 caps adds one quantity row of 380 on the same variant (no pieces)");
  } finally { await c.stop(); }
}

async function main() { await legacyCompatibility(); await generalization(); }
void main().catch(e => { console.error(e); process.exitCode = 1; });
