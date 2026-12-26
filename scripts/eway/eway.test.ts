import assert from "node:assert/strict";
import { test } from "node:test";
import { ewayFile, ewayFileName, ewayProblems, validVehicle, type EwayAnswers } from "../../lib/eway/file";
import { pinFits, pinIn } from "../../lib/eway/pins";
import { ewaySource, type EwaySource } from "../../lib/eway/source";
import { BUYER, CARRIER, SHOP, cloth, issued, saree, stitching } from "./made-up";

const today = "2026-12-26";
const read = (...o: Parameters<typeof issued>) => { const s = ewaySource(issued(...o)); assert(!("stop" in s), "stop" in s ? s.stop : ""); return s as EwaySource; };
const a: EwayAnswers = { fromPin: "395002", fromPlace: "Surat", toPin: "400028", toPlace: "Mumbai", by: "vehicle", vehicle: "gj 05 ab 1234", transporterId: "", transporterName: "", mode: "", receipt: "", receiptDate: "", distance: "" };
const bill = (s: EwaySource, more: Partial<EwayAnswers> = {}) => { assert.deepEqual(ewayProblems(s, { ...a, ...more }, today), []); return ewayFile(s, { ...a, ...more }).billLists[0]; };
const wrong = (s: EwaySource, more: Partial<EwayAnswers>) => ewayProblems(s, { ...a, ...more }, today).map((p) => p.field ?? p.say);
const cents = (n: number) => Math.round(n * 100);

test("the file says exactly what the invoice says", () => {
  const doc = issued({ gstin: BUYER }), tax = doc.taxSnapshot!, b = bill(read({ gstin: BUYER }));
  assert.equal(cents(b.totInvValue), tax.totals.payable); assert.equal(cents(b.totalValue), tax.totals.taxable); assert.equal(cents(b.igstValue), tax.totals.igst); assert.equal(b.cgstValue + b.sgstValue, 0); assert.equal(cents(b.OthValue), tax.totals.roundOff);
  assert.deepEqual([b.docNo, b.docDate, b.docType, b.supplyType, b.subSupplyType, b.transType], ["TF/2627/0000012", "20/12/2026", "INV", "O", 1, 1]);
  assert.deepEqual([b.fromGstin, b.fromStateCode, b.fromPincode, b.toGstin, b.toStateCode, b.toPincode], [SHOP, 24, 395002, BUYER, 27, 400028]);
  assert.deepEqual(b.itemList.map((i) => [i.itemNo, i.hsnCode, i.quantity, i.qtyUnit, i.igstRate, i.cgstRate]), [[1, 500720, 12, "PCS", 5, 0], [2, 520852, 40.25, "MTR", 5, 0]]);
  assert.equal(b.mainHsnCode, 500720); assert.deepEqual([b.transMode, b.vehicleNo, b.vehicleType, b.transporterId, b.transDistance], ["1", "GJ05AB1234", "R", "", 0]);
});

test("the values always add up to the invoice total, to the paisa", () => {
  for (const inclusive of [true, false]) for (const to of ["24", "27"]) for (let i = 1; i < 60; i++) {
    const b = bill(read({ inclusive, to, lines: [{ ...saree, unitPrice: 97.13 * i, quantity: i }, { ...cloth, unitPrice: 13.37 * i }, stitching] }), to === "24" ? { toPin: "380001" } : {});
    assert.equal(cents(b.totalValue) + cents(b.cgstValue) + cents(b.sgstValue) + cents(b.igstValue) + cents(b.OthValue), cents(b.totInvValue)); assert.equal(b.itemList.reduce((n, l) => n + cents(l.taxableAmount), 0), cents(b.totalValue));
  }
});

test("inside one state the tax is halved, and a union territory's share goes in the state's box", () => {
  const b = bill(read({ to: "24" }), { toPin: "380001" }); assert.equal(b.igstValue, 0); assert(b.cgstValue > 0 && b.sgstValue > 0); assert.deepEqual([b.itemList[0].cgstRate, b.itemList[0].sgstRate, b.itemList[0].igstRate], [2.5, 2.5, 0]);
  const doc = issued({ from: "04AAAAA0000A1Z5", to: "04" }), s = ewaySource(doc) as EwaySource; assert(doc.taxSnapshot!.totals.utgst > 0); assert.equal(cents(bill(s, { fromPin: "160017", toPin: "160022" }).sgstValue), doc.taxSnapshot!.totals.utgst);
});

test("a customer without a GST number is URP, and a service stays off the list but in the total", () => {
  const doc = issued({ lines: [saree, stitching] }), b = bill(ewaySource(doc) as EwaySource), service = doc.taxSnapshot!.lines[1];
  assert.equal(b.toGstin, "URP"); assert.equal(b.itemList.length, 1); assert.equal(cents(b.totInvValue), doc.taxSnapshot!.totals.payable); assert.equal(cents(b.OthValue), service.amount + doc.taxSnapshot!.totals.roundOff);
});

test("when a transporter adds the vehicle, the portal's three boxes stay blank", () => {
  const b = bill(read({}), { by: "transporter", transporterId: CARRIER.toLowerCase(), transporterName: "Made Up Roadlines", vehicle: "GJ05AB1234" });
  assert.deepEqual([b.transMode, b.vehicleNo, b.transDocNo, b.vehicleType, b.transporterId], ["", "", "", "", CARRIER]);
  const rail = bill(read({}), { by: "other", mode: "rail", receipt: "RR-778", receiptDate: "2026-12-21", vehicle: "GJ05AB1234", transporterId: CARRIER });
  assert.deepEqual([rail.transMode, rail.transDocNo, rail.transDocDate, rail.vehicleNo, rail.transporterId], ["2", "RR-778", "21/12/2026", "", ""]);
});

test("what the portal would refuse is caught first, at the box it belongs to", () => {
  const s = read({ gstin: BUYER });
  assert.deepEqual(wrong(s, { fromPin: "39500", fromPlace: "", toPin: "395007", toPlace: "12", vehicle: "scooter" }), ["fromPin", "fromPlace", "toPin", "toPlace", "vehicle"]);
  assert.deepEqual(wrong(s, { by: "transporter" }), ["transporterId"]); assert.deepEqual(wrong(s, { by: "transporter", transporterId: SHOP }), ["transporterId"]); assert.deepEqual(wrong(s, { by: "transporter", transporterId: BUYER }), ["transporterId"]);
  assert.deepEqual(wrong(s, { by: "other" }), ["mode", "receipt", "receiptDate"]); assert.deepEqual(wrong(s, { by: "other", mode: "air", receipt: "A1", receiptDate: "2026-12-19" }), ["receiptDate"]);
  assert.deepEqual(wrong(s, { distance: "4000" }), ["distance"]); assert.deepEqual(wrong(s, { distance: "0" }), ["distance"]); assert.deepEqual(wrong(s, { distance: "280" }), []);
  const near = read({ to: "24" }); assert.deepEqual(wrong(near, { toPin: "395002" }), ["distance"]); assert.deepEqual(wrong(near, { toPin: "395002", distance: "101" }), ["distance"]); assert.deepEqual(wrong(near, { toPin: "395002", distance: "6" }), []);
  for (const [o, say] of [[{ date: "2026-06-28" }, /180 days/], [{ h: { issued_invoice_number: "INVOICE NUMBER 1" } }, /invoice number/], [{ h: { issued_invoice_number: "TF/2627/00000123" } }, null], [{ h: { issued_invoice_number: "TF/2627/000001234" } }, /invoice number/], [{ h: { customer_name: "आशा स्टोर्स" } }, /English/], [{ h: { supply_address: "दादर" } }, /English/]] as const) {
    const found = ewayProblems(read(o as never), a, today); if (say) assert.match(found[0]?.say ?? "", say); else assert.deepEqual(found, []);
  }
});

test("vehicle numbers and PIN codes", () => {
  for (const v of ["GJ05AB1234", "gj-05-ab-1234", "DL1CAB1234", "MH121234", "22BH1234AA", "TM123456"]) assert(validVehicle(v), v); for (const v of ["", "1234", "GJ05", "GUJARAT1", "GJ05AB12345678"]) assert(!validVehicle(v), v);
  assert(pinFits("400028", "27")); assert(pinFits("403001", "30")); assert(pinFits("201301", "09")); assert(pinFits("248001", "05")); assert(!pinFits("395002", "27")); assert(!pinFits("990001", "27"));
  assert.equal(pinIn("Shop 4, Dadar, Mumbai 400 028", "27"), "400028"); assert.equal(pinIn("Plot 395002 Mumbai-400028", "27"), "400028"); assert.equal(pinIn("Phone 9820400028", "27"), ""); assert.equal(pinIn("Surat 395002", "27"), "");
});

test("odd letters, long addresses and unknown units go in as the portal takes them", () => {
  const b = bill(read({ lines: [{ ...saree, name: "साड़ी" }, { ...cloth, unit: "thaan", name: "Crêpe “silk” <b>" }], h: { supply_address: `${"Long lane name ".repeat(22)}Mumbai`, seller_name: "Café & Sons" } }));
  assert.deepEqual(b.itemList.map((i) => i.productName), ["Item 1", "Crepe silk b"]); assert.equal(b.itemList[1].qtyUnit, "OTH"); assert.equal(b.fromTrdName, "Cafe & Sons");
  assert(b.toAddr1.length <= 120 && b.toAddr2.length <= 120 && b.toAddr1.length > 100 && b.toAddr2.length > 100); assert.equal(ewayFileName("TF/2627/0000012"), "eway-TF-2627-0000012.json");
});

test("no file for goods collected, an old invoice, a service, or goods that all came back", () => {
  const stop = (doc: ReturnType<typeof issued>, back?: { quantity: number; returned: number }[]) => { const s = ewaySource(doc, back); return "stop" in s ? s : null; };
  assert.equal(stop(issued({ h: { supply_mode: "pickup" } }))?.number, false); assert.equal(stop({ ...issued(), taxSnapshot: undefined } as never)?.number, true); assert.equal(stop(issued({ lines: [stitching] }))?.number, false);
  assert.match(stop(issued(), [{ quantity: 12, returned: 12 }, { quantity: 1, returned: 1 }])!.stop, /come back/); assert.equal(stop(issued(), [{ quantity: 12, returned: 1 }]), null); assert.equal((ewaySource(issued(), [{ quantity: 12, returned: 1 }]) as EwaySource).returned, true);
});

test("nothing the shop keeps to itself reaches the file or the screen", () => {
  const doc = issued(); Object.assign(doc.lines[0], { cost: 1234.5, margin: 40, tax_profile: "secret" }); Object.assign(doc.h, { mobile: "9000000001", internal_note: "secret" });
  const s = ewaySource(doc) as EwaySource, all = JSON.stringify([s, ewayFile(s, a)]); assert.doesNotMatch(all, /1234\.5|margin|cost|secret|9000000001|profile/);
});
