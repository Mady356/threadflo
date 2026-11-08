import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { addRetailSalesFixture, id, retailPurchaseFixture } from "./retail-test-fixture";
import { calculateGst, type GstInput } from "../lib/tax/gst";
import { classificationHint, classificationIssue, profileAt, type TaxProfile } from "../lib/tax/classification";
import { eInvoiceEligibility, eWayEligibility, type GstRegistrationReview } from "../lib/tax/compliance";
import { purchaseTaxWarning } from "../lib/tax/purchase";
import { saleTax } from "../lib/tax/sales";
import { buildVoucherXml } from "../lib/bridge/erp/tally";
import { returnVoucher } from "../lib/bridge/financial-vouchers";
import { saleVoucher } from "../lib/bridge/sale-voucher";
import { salesInvoicePdf, salesInvoicePageImages } from "../lib/server/share/sales-invoice";
import { productPhotoLabels, type ProductShareRow } from "../lib/share/product-photos";
import { canShareSellingPrice, canShareWholesalePrice } from "../lib/share/policy";
import { visitTotals, type SalesVisit, type VisitRecord } from "../lib/threadflo/sales-visit";

const sellerGstin = "27AAACF1234A1Z3";
const apparel: TaxProfile = {
  id: randomUUID(), effectiveFrom: "2017-07-01", status: "approved", hsn: "620442", description: "Woven cotton dress",
  category: "dress", form: "finished garment", construction: "woven", fibre: "cotton", rule: "apparel",
  treatment: "standard", source: "manual", reference: "Gazette GSR 641(E), Schedule I/II", evidence: "Fictional reviewed fixture.",
};
const fabric: TaxProfile = { ...apparel, id: randomUUID(), hsn: "520812", description: "Woven cotton fabric", form: "fabric", category: "fabric", rule: "fixed", rate: 5 };
const base = (unitPrice: number, options: Partial<GstInput> = {}): GstInput => ({
  transaction: "sale", date: "2026-10-01", sellerGstin, placeOfSupply: "27", inclusive: false,
  lines: [{ id: "a", name: "Reviewed dress", unit: "pcs", quantity: 1, unitPrice, profile: apparel }],
  ...options,
});
const calculate = (input: GstInput) => {
  const result = calculateGst(input);
  assert.deepEqual(result.issues, []);
  assert.ok(result.snapshot);
  return result.snapshot;
};

function calculationCases() {
  for (const [price, rate] of [[2499.99, 5], [2500, 5], [2500.01, 18]])
    assert.equal(calculate(base(price)).lines[0].rate, rate);
  assert.equal(calculate(base(1000, { date: "2025-09-21" })).lines[0].rate, 5);
  assert.equal(calculate(base(1000.01, { date: "2025-09-21" })).lines[0].rate, 12);
  assert.equal(calculate(base(1000.01, { date: "2025-09-22" })).lines[0].rate, 5);
  assert.equal(calculate(base(2625, { inclusive: true })).totals.taxable, 250_000);
  assert.equal(calculate(base(2950.01, { inclusive: true })).lines[0].rate, 18);
  for (const gross of [2625.01, 2950]) assert.match(calculateGst(base(gross, { inclusive: true })).issues[0], /between/);
  assert.equal(calculate(base(2800, { inclusive: true, discount: 175 })).totals.taxable, 250_000);
  assert.equal(calculate(base(3000, { inclusive: true, discount: 375, incidentalCharges: 0 })).totals.payable, 262_500);
  assert.equal(calculate(base(2500.01, { discount: 0.01 })).lines[0].rate, 5);
  const mixed = base(2000, { discount: 100, incidentalCharges: 200 });
  mixed.lines.push({ ...mixed.lines[0], id: "b", quantity: 2, unitPrice: 4000 });
  const tax = calculate(mixed);
  assert.deepEqual(tax.lines.map(line => [line.rate, line.discount, line.charges, line.taxable, line.cgst, line.sgst]), [
    [5, 2000, 4000, 202000, 5050, 5050],
    [18, 8000, 16000, 808000, 72720, 72720],
  ]);
  assert.equal(tax.totals.payable, 1_165_500);
  assert.equal(tax.totals.roundOff, -40);
  assert.deepEqual(calculate({ ...mixed, placeOfSupply: "24" }).lines.map(line => line.igst), [10100, 145440]);
  assert.equal(calculate({ ...mixed, sellerGstin: "04AAACF1234A1Z3", placeOfSupply: "04" }).totals.utgst, 77770);
  assert.match(calculateGst(base(100, { placeOfSupply: "" })).issues[0], /place of supply/);
  assert.match(calculateGst(base(100, { placeOfSupply: "99" })).issues[0], /place of supply/);
  assert.match(calculateGst(base(100, { date: "2026-02-30" })).issues[0], /date/);
  assert.match(calculateGst({ ...mixed, lines: [{ ...mixed.lines[0], profile: undefined }] }).issues[0], /classification/);
  const special = base(1000, { transaction: "purchase" });
  special.lines[0].profile = { ...fabric, treatment: "reverse charge", rate: 5 };
  assert.equal(calculate(special).totals.reverseCharge, 5000);
  assert.equal(calculate(special).totals.payable, 100000);
  special.lines[0].profile = { ...fabric, treatment: "exempt", rate: 0 };
  assert.equal(calculate(special).lines[0].treatment, "exempt");
  special.lines[0].profile = { ...fabric, treatment: "nil", rate: 0 };
  assert.equal(calculate(special).lines[0].treatment, "nil");
  special.lines[0].profile = { ...fabric, treatment: "zero rated", rate: 0 };
  assert.match(calculateGst(special).issues[0], /export or SEZ/);
  assert.equal(calculate({ ...special, specialInterstate: true }).lines[0].treatment, "zero rated");

  assert.equal(classificationIssue(fabric), null);
  assert.equal(classificationIssue({ ...fabric, form: "unstitched set" }), null);
  assert.match(classificationHint("semi-stitched", "woven"), /degree of stitching/);
  assert.equal(classificationIssue({ ...apparel, hsn: "610442", construction: "knitted" }), null);
  assert.match(classificationIssue({ ...apparel, form: "unstitched set" }) || "", /reviewed Chapter/);
  assert.match(classificationIssue({ ...apparel, hsn: "" }) || "", /HSN/);
  assert.match(classificationIssue({ ...apparel, construction: "knitted" }) || "", /construction/);
  const comparison = { profile: apparel, date: "2026-10-01", supplierGstin: sellerGstin,
    placeOfSupply: "27", supplierHsn: "520812", supplierRate: 5, unit: "pcs", quantity: 1, unitPrice: 4000 };
  assert.match(purchaseTaxWarning(comparison) || "", /differs from reviewed HSN 620442/);
  assert.match(purchaseTaxWarning({ ...comparison, supplierHsn: "6204" }) || "", /5% differs from the reviewed 18%/);
  assert.equal(purchaseTaxWarning({ ...comparison, supplierHsn: "6204", supplierRate: 18 }), null);
  assert.equal(profileAt([fabric, { ...apparel, effectiveFrom: "2026-10-01" }], "2026-09-30")?.hsn, "520812");

  const review: GstRegistrationReview = {
    gstin: sellerGstin, kind: "regular", reviewedOn: "2026-09-01", reportingAatoCrore: 10,
    turnoverByYear: Object.fromEntries(Array.from({ length: 9 }, (_, index) => [2017 + index, 5])),
  };
  const irp = { date: "2026-10-01", today: "2026-10-30", gstin: sellerGstin, transaction: "B2B" as const, review };
  assert.equal(eInvoiceEligibility(irp).status, "not_required");
  review.turnoverByYear[2019] = 5.01;
  assert.equal(eInvoiceEligibility(irp).status, "pending");
  assert.equal(eInvoiceEligibility({ ...irp, today: "2026-10-31" }).status, "needs_attention");
  assert.equal(eInvoiceEligibility({ ...irp, review: undefined }).status, "review");
  assert.equal(eInvoiceEligibility({ ...irp, transaction: "B2C" }).status, "not_required");
  assert.equal(eWayEligibility({ moving: true, interstate: true, consignmentPaise: 5_000_000 }), "not_required");
  assert.equal(eWayEligibility({ moving: true, interstate: true, consignmentPaise: 5_000_001 }), "required");
  assert.equal(eWayEligibility({ moving: true, interstate: false, consignmentPaise: 6_000_000 }), "review_state_rules");
}

async function persistenceCases() {
  const db = await retailPurchaseFixture();
  try {
    await addRetailSalesFixture(db);
    const product = id(6), lineId = randomUUID(), visitId = randomUUID();
    const visit = {
      id: visitId, revision: 0, status: "active", document: {
        id: visitId, form: "si", h: { date: "2026-10-01", company_entity_id: id(3), godown: id(5),
          supply_mode: "pickup", seller_gstin: sellerGstin, gst_reviewed: true, tax_inclusive: true },
        lines: [{ id: lineId, pid: product, name: "Supplier called this unstitched", code: "ITEM/1", qty: 3, unit: "pcs",
          rate: 11800, gst: 18, hsn: apparel.hsn, tax_profile: JSON.stringify(apparel), handover: "Take now" }], conf: {}, history: [],
      }, payments: [],
    } as unknown as SalesVisit;
    const run = async (action: string, value: SalesVisit, event: string, extra = {}) => {
      const t = visitTotals(value);
      return (await db.query<{ result: any }>("select sales_visit_command($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true) result", [
        id(1), id(2), id(9), value.id, value.revision, event, action, value,
        { requestHash: event, payments: [{ mode: "Cash", amount: t.net }], ...extra },
        { ...t, lines: t.lines.map(line => ({ ...line, settledAmount: line.amount })) },
      ])).rows[0].result;
    };
    const legacy = structuredClone(visit);
    legacy.id = legacy.document.id = randomUUID();
    legacy.document.lines[0].id = randomUUID();
    delete legacy.document.h.gst_reviewed;
    legacy.document.lines[0].qty = 1;
    await db.query("insert into inventory_units(product_id,company_entity_id,location_id,quantity,status) values($1,$2,$3,5,'in_stock')", [product, id(3), id(5)]);
    const historical = await run("confirm", legacy, randomUUID());
    await db.exec(await readFile("supabase/migrations/087_reviewed_gst.sql", "utf8"));
    assert.equal((await db.query<{ document: unknown }>("select document from sales_visits where id=$1", [legacy.id])).rows[0].document instanceof Object, true);
    assert.equal(historical.total, 11800);
    await assert.rejects(run("confirm", visit, randomUUID()), /reviewed_sales_tax_required/);
    await db.query("select append_item_tax_profile($1,$2,$3,null)", [id(2), product, apparel]);
    await assert.rejects(db.query("select append_item_tax_profile($1,$2,$3,null)", [id(2), product, fabric]), /tax_profile_conflict/);
    visit.document.taxSnapshot = saleTax(visit.document).snapshot!;
    const stale = structuredClone(visit);
    stale.document.taxSnapshot!.lines[0].profileId = fabric.id;
    await assert.rejects(run("confirm", stale, randomUUID()), /item_tax_profile_changed/);
    const event = randomUUID(), posted = await run("confirm", visit, event);
    const replayed = await run("confirm", visit, event);
    assert.equal(replayed.sale_id, posted.sale_id);
    assert.equal(posted.total, 35400);
    assert.equal(posted.document.document.h.issued_invoice_number, "TF/2627/0000001");
    assert.equal((await db.query("select * from sale_entries")).rows.length, 2);
    assert.equal((await db.query("select * from inventory_movements where related_entity_id=$1", [posted.sale_id])).rows.length, 1);
    const changed = { ...fabric, effectiveFrom: "2026-10-01" };
    await db.query("select append_item_tax_profile($1,$2,$3,$4)", [id(2), product, changed, apparel.id]);
    await assert.rejects(db.query("update sales_visits set document='{}' where id=$1", [visit.id]), /immutable/);
    const persisted = (await db.query<{ document: SalesVisit }>("select document from sales_visits where id=$1", [visit.id])).rows[0].document;
    assert.equal(persisted.document.taxSnapshot?.lines[0].rate, 18);
    const approved = [
      { kind: "customer", canonical_id: id(50), decision: "linked", evidence: { name: "Fixture customer" } },
      { kind: "product", canonical_id: product, decision: "linked", evidence: { name: "Fixture dress", unit: "pcs" } },
    ];
    const voucher = saleVoucher({ id: visit.id, document: persisted, total: 35400, customer_id: id(50) }, "TF/2627/0000001", approved);
    assert.deepEqual([voucher.lines[0].hsn, voucher.lines[0].gstPercent, voucher.lines[0].taxable, voucher.cgst, voucher.sgst, voucher.total],
      ["620442", 18, 30000, 2700, 2700, 35400]);
    const xml = buildVoucherXml("Sales", voucher, { company: "Isolated fixture", itemLedger: "Sales", partyLedger: "Fixture customer", taxLedgers: { cgst: "CGST", sgst: "SGST", igst: "IGST" } });
    assert.match(xml, /<GSTHSNNAME>620442<\/GSTHSNNAME>/);
    assert.match(xml, /<GSTRATEDUTYHEAD>Central Tax<\/GSTRATEDUTYHEAD>.*?<GSTRATE>9<\/GSTRATE>/);
    assert.match(xml, /<PLACEOFSUPPLY>Maharashtra<\/PLACEOFSUPPLY>/);

    visit.revision = posted.revision;
    await run("return", visit, randomUUID(), { payments: [], outcome: "Refund", lines: [{ id: lineId, quantity: 1, condition: "Sellable", disposition: "Back to sale", checked: true }] });
    const [credit] = (await db.query<{ tax_snapshot: any }>("select tax_snapshot from sales_return_resolutions where visit_id=$1", [visit.id])).rows;
    assert.deepEqual([credit.tax_snapshot.hsn, credit.tax_snapshot.rate, credit.tax_snapshot.taxable, credit.tax_snapshot.cgst, credit.tax_snapshot.sgst, credit.tax_snapshot.amount],
      ["620442", 18, 1000000, 90000, 90000, 1180000]);
    const note = returnVoucher(voucher, voucher.lines[0], 1, 11800, "credit-fixture", "2026-10-02", true, credit.tax_snapshot);
    assert.deepEqual([note.againstNumber, note.cgst, note.sgst, note.total], ["TF/2627/0000001", 900, 900, 11800]);
    const historicalNow = (await db.query<{ document: unknown }>("select document from sales_visits where id=$1", [legacy.id])).rows[0].document;
    assert.deepEqual(historicalNow, historical.document);
  } finally { await db.close(); }
}

async function invoiceAndSharingCases() {
  const lines = Array.from({ length: 17 }, (_, index) => ({
    id: String(index), name: `Fixture dress ${index + 1}`, unit: "pcs", quantity: 1, unitPrice: index % 2 ? 2500 : 4000, profile: apparel,
  }));
  const snapshot = calculate(base(4000, { lines }));
  const record = {
    total: 63480, returned: 1000, paid: 3000, document: { document: { taxSnapshot: snapshot,
      h: { seller_name: "Frozen Fixture Seller", seller_address: "1 Fixture Street", date: "2026-10-01", tax_inclusive: false } } },
    lines: lines.map((line, index) => ({ id: line.id, quantity: 1, total: 0, snapshot: { code: `FIX-${index}`, name: line.name, hsn: "620442", gst: index % 2 ? 5 : 18, unit: "pcs", rate: line.unitPrice } })),
  } as unknown as VisitRecord;
  const saved = { invoice_number: "TF/2627/0000001", subtotal: 56000, tax_total: 7480, discount_total: 0 };
  const bytes = await salesInvoicePdf(record, saved, "http://localhost", { name: "Live changed name" });
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: true }).promise;
  assert.ok(doc.numPages >= 3);
  let rendered = "";
  for (let page = 1; page <= doc.numPages; page++)
    rendered += (await (await doc.getPage(page)).getTextContent()).items.map(item => "str" in item ? item.str : "").join(" ");
  assert.match(rendered, /Frozen Fixture Seller/);
  assert.match(rendered, /FIX-16/);
  assert.match(rendered, /Taxable ₹4,000.00 · CGST ₹360.00 · SGST ₹360.00/);
  assert.match(rendered, /Taxable ₹2,500.00 · CGST ₹62.50 · SGST ₹62.50/);
  assert.doesNotMatch(rendered, /Live changed name|Payments and advances/);
  await doc.destroy();
  assert.ok((await salesInvoicePageImages(bytes, saved.invoice_number)).length >= 3);

  const item: ProductShareRow = { id: "item", name: "Test item", code: "KUR-MS-00124", photos: [], retail: 4500, wholesale: 3500, canQuote: true };
  assert.deepEqual(productPhotoLabels(item, { code: true, price: "none", quotes: {} }), ["KUR-MS-00124"]);
  assert.deepEqual(productPhotoLabels(item, { code: true, price: "retail", quotes: {} }), ["KUR-MS-00124", "Retail ₹4,500 · GST inclusive"]);
  assert.deepEqual(productPhotoLabels(item, { code: false, price: "wholesale", quotes: {} }), ["Wholesale ₹3,500 · GST inclusive"]);
  assert.deepEqual(productPhotoLabels(item, { code: true, price: "quote", quotes: { item: "4599.50" } }), ["KUR-MS-00124", "Quote ₹4,599.5 · GST inclusive"]);
  assert.deepEqual(productPhotoLabels({ ...item, code: null }, { code: true, price: "none", quotes: {} }), ["Code unavailable"]);
  assert.throws(() => productPhotoLabels({ ...item, canQuote: false }, { code: true, price: "quote", quotes: { item: "123" } }), /unavailable/);
  assert.equal(item.retail, 4500);
  assert.equal(canShareSellingPrice("inventory"), false);
  assert.equal(canShareWholesalePrice("sales"), false);
  assert.equal(canShareWholesalePrice("manager"), true);
}

async function main() {
  calculationCases();
  console.log("PASS classification, historical and current thresholds, inclusive boundaries, allocations, GST components, Purchase comparison and compliance eligibility");
  await persistenceCases();
  console.log("PASS migration 087 on isolated PostgreSQL WASM, atomic issue and retry, historical return, immutable tax and Bridge payload");
  await invoiceAndSharingCases();
  console.log("PASS multi-page invoice, rasters, label formatting and selling-price permissions");
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
