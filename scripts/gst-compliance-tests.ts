import assert from "node:assert/strict";
import {
  assessGovernmentDocuments,
  calculateReviewedGst,
  validateSaleTaxProfile,
  type GovernmentDocumentContext,
  type TaxProfile
} from "../lib/threadflo/gst-compliance";

const date = "2026-11-16";
const apparel = (gstPercent: number, saleValuePerPiece: number): TaxProfile => ({
  hsnSac: "620520", supply: "qualifying_apparel", verified: true,
  verifiedForDate: "2025-09-22", gstPercent, saleValuePerPiece
});
const service: TaxProfile = {
  hsnSac: "998821", supply: "services", verified: true,
  verifiedForDate: "2025-09-22", gstPercent: 18
};
const zero: TaxProfile = {
  hsnSac: "500790", supply: "goods", verified: true,
  verifiedForDate: "2025-09-22", gstPercent: 0, zeroRateBasis: "exempt"
};

assert.deepEqual(validateSaleTaxProfile(apparel(5, 2500), date), []);
assert.deepEqual(validateSaleTaxProfile(apparel(18, 2500.01), date), []);
assert.match(validateSaleTaxProfile(apparel(18, 2500), date).join(" "), /value bracket/);
assert.match(validateSaleTaxProfile(apparel(5, 2500.01), date).join(" "), /value bracket/);
assert.match(validateSaleTaxProfile(apparel(5, 2000), "2024-01-10").join(" "), /Historical/);
assert.match(validateSaleTaxProfile({...apparel(5, 2000), hsnSac: ""}, date).join(" "), /HSN/);
assert.match(validateSaleTaxProfile({...apparel(5, 2000), gstPercent: null}, date).join(" "), /missing is not zero/);
assert.match(validateSaleTaxProfile({...zero, zeroRateBasis: null}, date).join(" "), /Zero GST requires/);
assert.deepEqual(validateSaleTaxProfile(zero, date), []);
assert.match(validateSaleTaxProfile({...service, verified: false}, date).join(" "), /must be reviewed/);

const calc = calculateReviewedGst({
  invoiceDate: date, interstate: true, billDiscountTaxable: 400,
  lines: [
    {id: "kurta", qty: 1, rate: 1000, taxInclusive: false, profile: apparel(5,900)},
    {id: "shirt", qty: 1, rate: 3000, taxInclusive: false, profile: apparel(18,2700)}
  ],
  charges: [{id:"alteration", taxable:500, profile:service}]
});
assert.equal(calc.lines[0].discountTaxable, 100);
assert.equal(calc.lines[1].discountTaxable, 300);
assert.equal(calc.lines[0].igst,45);
assert.equal(calc.lines[1].igst,486);
assert.equal(calc.lines[2].igst,90);
assert.equal(calc.taxable,4100);
assert.equal(calc.igst,621);
assert.equal(calc.cgst,0);
assert.equal(calc.grandTotal,4721);
const local = calculateReviewedGst({
  invoiceDate:date,interstate:false,
  lines:[{id:"inclusive",qty:1,rate:1050,taxInclusive:true,profile:apparel(5,1000)}]
});
assert.equal(local.taxable,1000);
assert.equal(local.cgst,25);
assert.equal(local.sgst,25);
assert.equal(local.grandTotal,1050);
assert.throws(() => calculateReviewedGst({
  invoiceDate:date,interstate:true,billDiscountTaxable:200,
  lines:[{id:"cross-bracket",qty:1,rate:2600,taxInclusive:false,profile:apparel(18,2600)}]
}),/after-discount invoice value|discount changed/);
assert.throws(() => calculateReviewedGst({
  invoiceDate: date,interstate:true,billDiscountTaxable:2000,
  lines:[{id:"one",qty:1,rate:500,taxInclusive:false,profile:apparel(5,500)}]
}),/discount exceeds/);

const pennies = calculateReviewedGst({
  invoiceDate: date, interstate: false, billDiscountTaxable: 0.02,
  lines: Array.from({length:4}, (_, index) => ({id:String(index), qty:1, rate:0.01, taxInclusive:false, profile:service}))
});
assert.equal(pennies.discountTaxable,0.02);
assert.equal(pennies.taxable,0.02);
assert.ok(pennies.lines.every(line=>line.discountTaxable>=0 && line.taxable>=0));
assert.throws(()=>calculateReviewedGst({invoiceDate:date,interstate:false,billDiscountTaxable:NaN,
  lines:[{id:"invalid-discount",qty:1,rate:100,taxInclusive:false,profile:service}]}),/discount/);

const base: GovernmentDocumentContext = {
  document:"tax_invoice",recipient:"registered_business",
  sellerGstRegistered:true,historicalAatoCrore:6,eInvoiceExemption:false,
  invoiceDate:date,asOfDate:date,movement:"sale_goods",
  interstate:true,principalToInterstateJobWorker:false,consignmentValue:60000,
  eWayExemption:false
};
assert.equal(assessGovernmentDocuments(base).irn.decision,"required");
assert.equal(assessGovernmentDocuments(base).eWayBill.decision,"required");
assert.equal(assessGovernmentDocuments({...base,recipient:"consumer"}).irn.decision,"not_required");
assert.equal(assessGovernmentDocuments({...base,eInvoiceExemption:null}).irn.decision,"needs_review");
assert.equal(assessGovernmentDocuments({...base,historicalAatoCrore:4.99}).irn.decision,"not_required");
assert.equal(assessGovernmentDocuments({...base,movement:"none"}).eWayBill.decision,"not_required");
assert.equal(assessGovernmentDocuments({...base,consignmentValue:50000}).eWayBill.decision,"not_required");
assert.equal(assessGovernmentDocuments({...base,consignmentValue:50000,interstate:false}).eWayBill.decision,"needs_review");
assert.equal(assessGovernmentDocuments({...base,consignmentValue:2500,movement:"job_work",principalToInterstateJobWorker:true}).eWayBill.decision,"required");
assert.equal(assessGovernmentDocuments({...base,consignmentValue:2500,movement:"job_work",principalToInterstateJobWorker:true}).deliveryChallan.decision,"required");
assert.equal(assessGovernmentDocuments({...base,movement:"stock_transfer"}).deliveryChallan.decision,"needs_review");
assert.equal(assessGovernmentDocuments({...base,movement:"sale_goods",eWayExemption:null}).eWayBill.decision,"needs_review");
assert.match(assessGovernmentDocuments({...base,historicalAatoCrore:12,invoiceDate:"2026-09-01"}).irnReportingTimeWarning||"",/30-day/);
assert.equal(assessGovernmentDocuments({...base,recipient:"unknown"}).irn.decision,"needs_review");

assert.equal(assessGovernmentDocuments({...base,historicalAatoCrore:5}).irn.decision,"not_required");
assert.equal(assessGovernmentDocuments({...base,historicalAatoCrore:-1}).irn.decision,"needs_review");
assert.equal(assessGovernmentDocuments({...base,historicalAatoCrore:4,invoiceDate:"2022-11-01"}).irn.decision,"needs_review");
assert.equal(assessGovernmentDocuments({...base,invoiceDate:"2026-11-17"}).irn.decision,"needs_review");
assert.match(assessGovernmentDocuments({...base,historicalAatoCrore:10,invoiceDate:"2026-10-17"}).irnReportingTimeWarning||"",/30-day/);
assert.equal(assessGovernmentDocuments({...base,historicalAatoCrore:10,invoiceDate:"2026-10-18"}).irnReportingTimeWarning,null);

console.log("PASS: explicit GST classification, mixed tax rates, charges, discounts, thresholds, IRN and EWB review cases");
