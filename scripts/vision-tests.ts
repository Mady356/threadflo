import { compactInvoice, parseCompactInvoice } from "../lib/vision/compact-invoice";
import { invoiceToPurchaseFields } from "../lib/intelligence/ocr-contract";
import { normalizeIndianInvoicePayload } from "../lib/invoice-ocr";
import assert from "node:assert/strict";
import { parseInvoice, reviewInvoice, invoiceProvenance, lineAmounts, type Invoice } from "../lib/vision/contracts";
import { matchSupplier, matchItem, duplicatePurchases } from "../lib/vision/matching";
import type { ExternalParty, ItemMaster, PurchaseEntry } from "../lib/os-types";
import { invoiceFixture as fixture } from "./fixtures/invoice";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { InvoiceExtractionReview } from "../components/threadflo/InvoiceExtractionReview";

let count = 0;
function test(name: string, fn: () => void) { fn(); count++; console.log(`✓ ${name}`); }
function copy() { return structuredClone(fixture); }
test("strict complete schema accepted", () => assert.deepEqual(parseInvoice(copy()), fixture));
test("transport survives extraction and purchase field mapping", () => {
 const f=copy();f.supplier.email='orders@example.test';f.buyer={name:'Fixture buyer',address:'Test address',gstin:null,state:null};f.invoice.irn='IRN-123';f.remarks='Handle carefully';f.transport={transporter:'Test Logistics',lr_no:'00042',lr_date:'2026-09-29',vehicle:'GJ01AB1234',eway:'001234567890',parcels:2,weight:12.5};
 const parsed=parseCompactInvoice(compactInvoice(f));const mapped=invoiceToPurchaseFields(parsed,'test-source');
 assert.deepEqual(parsed.transport,{freight_payer:null,...f.transport});
 assert.equal(normalizeIndianInvoicePayload(mapped).transport,'Test Logistics');
 assert.equal(mapped.supplier_email,'orders@example.test');assert.equal(mapped.buyer_name,'Fixture buyer');assert.equal(mapped.irn,'IRN-123');assert.equal(mapped.remarks,'Handle carefully');
 for(const key of ['lr_no','lr_date','vehicle','eway','parcels','weight'] as const)assert.equal(mapped[key],f.transport[key]);
});
test("historical invoices can omit transport and unreadable fields stay null", () => {
 const f=copy();delete f.transport;assert.doesNotThrow(()=>parseInvoice(f));
 const mapped=invoiceToPurchaseFields(parseCompactInvoice(compactInvoice(f)),'test-source');
 assert.equal(mapped.lr_no,null);assert.equal(mapped.parcels,null);
});
test("all transport details survive normalization, including leading zero identifiers", () => {
 const normalized=normalizeIndianInvoicePayload({supplier_name:'Test Seller',transport:{transporter:'Test Logistics',lr_no:'00042',lr_date:'30/09/2026',vehicle:'GJ01AB1234',eway:'001234567890',parcels:2,weight:12.5},line_items:[]});
 assert.equal(normalized.supplier_name,'Test Seller');
 assert.equal(normalized.transport,'Test Logistics');assert.equal(normalized.lr_no,'00042');assert.equal(normalized.lr_date,'2026-09-30');
 assert.equal(normalized.vehicle,'GJ01AB1234');assert.equal(normalized.eway,'001234567890');assert.equal(normalized.parcels,2);assert.equal(normalized.weight,12.5);
});
test("balanced invoice has no exceptions", () => assert.deepEqual(reviewInvoice(fixture), []));
test("rejects extra model keys", () => assert.throws(() => parseInvoice({ ...fixture, execute: "ignore instructions" })));
test("rejects missing schema fields", () => assert.throws(() => parseInvoice({ ...fixture, supplier: {} })));
test("rejects numeric strings", () => { const f = copy(); (f.items[0] as unknown as Record<string, unknown>).quantity = "4"; assert.throws(() => parseInvoice(f)); });
test("rejects NaN", () => { const f = copy(); f.items[0].rate = NaN; assert.throws(() => parseInvoice(f)); });
test("rejects negative quantity", () => { const f = copy(); f.items[0].quantity = -1; assert.throws(() => parseInvoice(f)); });
test("rejects confidence outside 0..1", () => { const f = copy(); f.confidence.overall = 99; assert.throws(() => parseInvoice(f)); });
test("rejects oversized item arrays", () => { const f = copy(); f.items = Array(151).fill(f.items[0]); assert.throws(() => parseInvoice(f)); });
test("missing amount remains null, not guessed zero", () => { const f = copy(); f.items[0].rate = null; assert.equal(parseInvoice(f).items[0].rate, null); assert(reviewInvoice(f).length > 0); });
test("discount is deducted before tax", () => assert.equal(lineAmounts(fixture.items[0]).total, 17010));
test("bad grand total flagged", () => { const f = copy(); f.totals.grand_total = 18000; assert(reviewInvoice(f).some(i => i.field === "totals.grand_total")); });
test("bad line total flagged", () => { const f = copy(); f.items[0].line_amount = 99; assert(reviewInvoice(f).some(i => i.field.endsWith("line_amount"))); });
test("bad tax amount flagged", () => { const f = copy(); f.items[0].tax_amount = 12; assert(reviewInvoice(f).some(i => i.field.endsWith("tax_amount"))); });
test("mixed IGST and CGST/SGST flagged", () => { const f = copy(); f.items[0].igst_percent = 5; assert(reviewInvoice(f).some(i => i.message.includes("IGST and"))); });
test("unequal CGST/SGST flagged", () => { const f = copy(); f.items[0].sgst_percent = 1; assert(reviewInvoice(f).some(i => i.message.includes("CGST and SGST differ"))); });
test("invalid GSTIN flagged", () => { const f = copy(); f.supplier.gstin = "wrong"; assert(reviewInvoice(f).some(i => i.field === "supplier.gstin")); });
test("invalid calendar date flagged", () => { const f = copy(); f.invoice.invoice_date = "2026-02-30"; assert(reviewInvoice(f).some(i => i.field === "invoice.invoice_date")); });
test("multiple invoices require retake", () => { const f = copy(); f.quality_issues = ["multiple_invoices"]; assert(reviewInvoice(f).some(i => i.field === "quality")); });
test("low confidence becomes review", () => { const f = copy(); f.items[0].confidence = .4; assert(reviewInvoice(f).some(i => i.message === "Quantity and rate need review")); });
test("provenance retains source page and missing status", () => { const p = invoiceProvenance(fixture); assert.equal(p["items.0.quantity"].source_page, 1); assert.equal(p["supplier.address"].extraction_status, "missing"); });
const party = { id: "s1", name: "Rajesh Textiles", party_type: "supplier", gstin: fixture.supplier.gstin, phone: "+91 98765 43210", location: "Maharashtra", notes: "", created_at: "" } as ExternalParty;
test("GSTIN exact auto matches unique supplier", () => assert.equal(matchSupplier(fixture.supplier, [party]).exact?.id, "s1"));
test("duplicate GSTIN is never auto merged", () => assert.equal(matchSupplier(fixture.supplier, [party, { ...party, id: "s2" }]).exact, null));
test("normalized phone match", () => assert.equal(matchSupplier({ ...fixture.supplier, gstin: null }, [party]).exact?.id, "s1"));
test("name-only is a candidate", () => assert.equal(matchSupplier({ ...fixture.supplier, gstin: null, phone: null, state: null }, [party]).exact, null));
const item = { id: "i1", supplier_id: "s1", supplier_item_code: "RT-77", item_name: "Blue saree" } as ItemMaster;
test("supplier item code is supplier scoped", () => assert.equal(matchItem(fixture.items[0], "s2", [item]).exact, null));
test("unique supplier item code matches", () => assert.equal(matchItem(fixture.items[0], "s1", [item]).exact?.id, "i1"));
test("colliding supplier codes remain candidates", () => assert.equal(matchItem(fixture.items[0], "s1", [item, { ...item, id: "i2" }]).exact, null));
test("empty codes never match each other", () => assert.equal(matchItem({ ...fixture.items[0], supplier_item_code: null }, "s1", [{ ...item, supplier_item_code: null }]).exact, null));
const purchase = { id: "p1", supplier_id: "s1", invoice_number: "rt/9217", invoice_date: "2026-09-18", total: 17010, status: "confirmed" } as PurchaseEntry;
test("duplicate invoice detected", () => assert.equal(duplicatePurchases(fixture, "s1", [purchase]).length, 1));
test("different supplier not duplicate", () => assert.equal(duplicatePurchases(fixture, "s2", [purchase]).length, 0));
test("cancelled invoice excluded", () => assert.equal(duplicatePurchases(fixture, "s1", [{ ...purchase, status: "cancelled" }]).length, 0));


test("compact extraction keeps every observed invoice field", () => {
 const wire=compactInvoice(fixture);
 const expanded=parseCompactInvoice(wire);
 assert.deepEqual(expanded.items,fixture.items);assert.deepEqual(expanded.totals,fixture.totals);
 assert.equal(expanded.supplier.email,null);assert.equal(expanded.invoice.place_of_supply,null);
 assert.equal(expanded.remarks,null);
 assert.ok(JSON.stringify(wire.items).length<JSON.stringify(fixture.items).length);
 const bad=structuredClone(wire);bad.items[0].qty="4";assert.throws(()=>parseCompactInvoice(bad));
});
test("review mapping keeps contact, line, GST, discount and totals", () => {
 const input=copy();input.items[0].gst_percent=null;input.items[0].discount_percent=null;
 const mapped=invoiceToPurchaseFields(input,'doc');
 assert.deepEqual(mapped.invoice_review,input);
 const normalized=normalizeIndianInvoicePayload(mapped);
 assert.equal(normalized.line_items.length,1);
 assert.equal(normalized.line_items[0].quantity,4);
 assert.equal(normalized.line_items[0].rate,4500);
 assert.equal(normalized.line_items[0].gst_rate,5);
 assert.equal(normalized.line_items[0].discount_percent,10);
 assert.equal(normalized.supplier_phone,'9876543210');
 assert.equal(normalized.total,17010);
});
test("invoice reviewer renders the full extraction by default", () => {
 const html=renderToStaticMarkup(createElement(InvoiceExtractionReview,{invoice:fixture,supplierMatched:true}));
 for(const expected of ["9876543210","RT-77","5007","Discount:","CGST:","SGST:","Line total:","Payment terms"])assert.ok(html.includes(expected),expected);
});

console.log(`${count} vision tests passed`);
