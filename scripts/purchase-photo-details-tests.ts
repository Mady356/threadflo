// Made-up items in a throwaway database: what staff tapped on a new item is kept with it, and item search finds it.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { hashPayload } from "../lib/server/operational/authz";
import { savedDetailWords, savedDetails } from "../lib/threadflo/item-details";
import { receivingAllocations } from "../lib/threadflo/purchase-receiving";
import { purchaseIntent } from "../lib/threadflo/retail-workflow";
import { calculate, type VoucherDocument, type VoucherLine } from "../lib/threadflo/voucher-config";
import { id, retailPurchaseFixture } from "./retail-test-fixture";

const NEW = "20261226120000_purchase_other_colours_and_detail_search";
async function main() {
  const db = await retailPurchaseFixture();
  try {
    const apply = async (file: string) => db.exec(await readFile(`supabase/migrations/${file}.sql`, "utf8"));
    for (const file of ["084_purchase_receipt_partitions", "100_receipt_size_allocations", "20261120221005_purchase_supplier_design_grouping", "20261120233720_purchase_item_details_and_colours", "20261128113500_item_design_directory", "20261213020000_keyset_read_models"]) await apply(file);
    const buy = async (n: number, details: Partial<VoucherLine>) => {
      const doc = { id: id(n), form: "pe", h: { item_identity_version: 3, party: id(4), supplier_name: "Kalpana", company_entity_id: id(3), godown: id(5), bill_no: `DETAIL-${n}`, date: "2026-12-26", physical_receipt_confirmed: true, reverse: false }, conf: {}, history: [],
        lines: [{ id: id(n + 1), pid: "", code: "Test", supplierCode: `DT-${n}`, category: "saree", name: "Silk saree", qty: 2, rate: 100, unit: "pcs", gst: 0, hsn: "500790", ...details }] } as unknown as VoucherDocument;
      // The Received items step does this before a purchase can be recorded.
      for (const line of doc.lines) line.receiptPartitions = JSON.stringify(receivingAllocations(line, id(5)));
      doc.h.retailRequestHash = hashPayload(purchaseIntent(doc));
      const t = calculate(doc, false), { rows } = await db.query<any>("select share_post_purchase($1,$2,$3,$4,$5,false) r", [id(1), id(2), id(9), doc, { ...t, tax: t.igst + t.cgst + t.sgst }]);
      const product = rows[0].r.document.lines[0].pid as string;
      return { product, purchase: rows[0].r.purchaseId as string, metadata: (await db.query<any>("select metadata from products where id=$1", [product])).rows[0].metadata };
    };
    const search = async (words: string) => {
      const ask = async (call: string, more: unknown[]) => ((await db.query<any>(`select ${call} r`, [id(2), id(3), words, "", ...more])).rows[0].r.rows as { id: string }[]).map((row) => row.id).sort();
      const found = [await ask("item_master_directory($1,$2,$3,$4,$5)", [0]), await ask("item_design_directory($1,$2,$3,$4,$5)", [0]), await ask("item_design_directory_after($1,$2,$3,$4,$5,$6)", [null, null])];
      assert.deepEqual(found[1], found[0]); assert.deepEqual(found[2], found[0], "every item list finds the same items");
      return found[0];
    };

    const before = await buy(800, { work: "Hand block print", otherColours: "Gold" });
    assert.deepEqual(before.metadata.purchase_attributes, { work: "Hand block print" }, "without the update other colours are not kept");
    assert.deepEqual(await search("block"), []);
    const allowed = async () => (await db.query<any>("select p.oid::regprocedure::text f, has_function_privilege('service_role',p.oid,'execute') server, has_function_privilege('authenticated',p.oid,'execute') browser from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('item_master_directory','item_design_directory','item_design_directory_after','share_post_purchase_legacy') order by 1")).rows;
    const rights = await allowed(), listed = await search("");

    await apply(NEW);
    assert.deepEqual(await allowed(), rights, "who may run these is unchanged"); assert.deepEqual(await search(""), listed);
    const item = await buy(810, { colour: "Maroon", work: "Embroidery, Zari look", otherColours: " Gold, Green ", fabric: "Tissue" }), plain = await buy(820, {});
    assert.deepEqual(item.metadata.purchase_attributes, { work: "Embroidery, Zari look", otherColours: "Gold, Green", fabric: "Tissue" });
    assert.deepEqual(plain.metadata.purchase_attributes, {}, "nothing is saved that staff did not choose");
    const pieces = (await db.query<any>("select distinct metadata->>'pieceColour' colour from inventory_units where metadata->>'purchaseId'=$1", [item.purchase])).rows;
    assert.deepEqual(pieces, [{ colour: "Maroon" }], "the main colour goes on the pieces, never the other colours");
    for (const words of ["zari", "EMBROID", "gold", "green", "tissue"]) assert.deepEqual(await search(words), [item.product], words);
    assert.deepEqual(await search("block"), [before.product], "details saved before the update are found too");
    assert.deepEqual(await search("DT-820"), [plain.product], "codes still work"); assert.deepEqual(await search("otherColours"), [], "the names of the details are not searched"); assert.deepEqual(await search("mirror"), []);
    const again = await buy(830, { supplierCode: "DT-810", work: "Print", otherColours: "Blue" });
    assert.equal(again.product, item.product); assert.deepEqual(again.metadata.purchase_attributes, item.metadata.purchase_attributes, "buying it again never changes what was saved");
    await assert.rejects(apply(NEW), /Review/, "running it twice is refused, not doubled"); await db.exec("rollback");

    assert.deepEqual(savedDetails(item.metadata), [{ label: "Work", value: "Embroidery, Zari look" }, { label: "Other colours", value: "Gold, Green" }, { label: "Fabric", value: "Tissue" }]);
    assert.match(savedDetailWords(item.metadata), /Zari look.*Gold/);
    for (const nothing of [null, undefined, {}, { purchase_attributes: null }, { purchase_attributes: { work: "  ", fabric: 4 } }]) assert.deepEqual(savedDetails(nothing), []);
    console.log("PASS work and other colours: kept only when chosen, searched in every item list, never on stock, never overwritten, same permissions.");
  } finally { await db.close(); }
}
void main().catch((error) => { console.error(error); process.exitCode = 1; });
