import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { answerFromRecords, emptyLedger, type BusinessLedger } from "../lib/intelligence/ask";
import { imageCorrectionOutcome, resolveKnowledge } from "../lib/intelligence/knowledge";
import { createKnowledgeStore } from "../lib/intelligence/knowledge-store";
import { matchPurchaseLine } from "../lib/intelligence/match";
import { financialHolds, invoiceToPurchaseFields, scoreInvoiceExtraction, summarizeEval } from "../lib/intelligence/ocr-contract";
import { measureGarmentExample, measureInvoiceExample, reliabilityReport } from "../lib/intelligence/evaluation";
import { experimentalIntelligenceDecision } from "../lib/intelligence/flags";
import { purchaseSuggestionsFromSemantic, semanticClaimDrafts, validateSemanticPayload } from "../lib/intelligence/semantic";
import { attributeAccuracy, canPromoteCheckpoint, exportVerifiedCorrections, freezeDataset, trainingExampleFromClaim } from "../lib/intelligence/training";
import { reviewInvoice, type Invoice } from "../lib/vision/contracts";

const business = "business-a";
const other = "business-b";

function invoice(patch: Partial<Invoice> = {}): Invoice {
  return {
    document_type: "purchase_invoice",
    supplier: { name: "Mehta Textiles", gstin: "27AAAAA0000A1Z5", phone: null, address: null, state: "Maharashtra" },
    invoice: { invoice_number: "MB/26-27/000711", invoice_date: "2026-04-02", due_date: null, currency: "INR" },
    items: [{ description: "Green kurta", supplier_item_code: "SS125", hsn_sac: "6204", quantity: 10, unit: "pcs", rate: 180, discount_percent: 0, discount_amount: 0, gst_percent: 5, cgst_percent: null, sgst_percent: null, igst_percent: 5, tax_amount: 90, line_amount: 1890, page_number: 1, confidence: 0.95 }],
    totals: { subtotal: 1800, discount: 0, tax: 90, rounding: 0, grand_total: 1890 },
    payment_terms: null,
    confidence: { overall: 0.95, supplier: 0.95, invoice_number: 0.95, invoice_date: 0.95, items: 0.95, totals: 0.95 },
    quality_issues: [],
    ...patch,
  };
}

async function main() {
  const dir = await mkdtemp(path.join(tmpdir(), "threadflo-knowledge-"));
  const store = createKnowledgeStore(dir);
  const prediction = await store.add({ businessId: business, productId: "kurta-1", attribute: "neckline", value: "Stand collar", sourceKind: "model_prediction", modelId: "Qwen/Qwen2-VL-2B-Instruct", modelVersion: "qwen2-vl-2b-instruct", sourceImageId: "img-1", verificationStatus: "unreviewed" });
  const correction = await store.correct({ businessId: business, productId: "kurta-1", attribute: "neckline", value: "V-neck", originalPrediction: prediction.value, sourceImageId: "img-1", modelId: prediction.modelId, modelVersion: prediction.modelVersion, verifiedBy: "owner" });
  await store.add({ businessId: business, productId: "kurta-1", attribute: "neckline", value: "Round neck", sourceKind: "model_prediction", modelId: prediction.modelId, modelVersion: prediction.modelVersion, verificationStatus: "unreviewed", createdAt: "2099-01-01T00:00:00.000Z" });
  const resolved = await store.resolve(business, "kurta-1");
  assert.equal(resolved.facts.neckline.value, "V-neck");
  assert.equal(resolved.facts.neckline.status, "verified");
  assert.equal(resolved.predictions.length, 2);
  assert.equal(correction.originalPrediction, "Stand collar");

  await store.add({ businessId: business, productId: "kurta-2", attribute: "neckline", value: "V-neck", sourceKind: "verified_fact", verificationStatus: "human_verified" });
  const otherProduct = await store.resolve(business, "kurta-2");
  assert.equal(otherProduct.facts.neckline.value, "V-neck");
  const untouched = await store.resolve(business, "patchwork");
  assert.equal(untouched.facts.neckline, undefined);

  await store.correct({ businessId: business, productId: "kurta-1", variantId: "size-m", scope: "variant", attribute: "sleeve_length", value: "Full", verifiedBy: "owner" });
  assert.equal((await store.resolve(business, "kurta-1", "size-m")).facts.sleeve_length.value, "Full");
  assert.equal((await store.resolve(business, "kurta-1", "size-l")).facts.sleeve_length, undefined);

  await store.correct({ businessId: business, productId: "kurta-1", attribute: "fabric_composition", value: "Cotton", scope: "supplier_spec", scopeKey: "supplier-1", verifiedBy: "owner" });
  assert.equal((await store.resolve(business, "kurta-1")).facts.fabric_composition.value, "Cotton");
  await store.correct({ businessId: business, productId: "kurta-1", attribute: "fabric_composition", value: "Silk", scope: "supplier_spec", scopeKey: "supplier-2", verifiedBy: "owner" });
  assert.equal((await store.resolve(business, "kurta-1")).facts.fabric_composition.status, "conflict");

  await store.add({ businessId: other, productId: "kurta-1", attribute: "neckline", value: "Boat neck", sourceKind: "verified_fact", verificationStatus: "human_verified" });
  assert.equal((await store.resolve(business, "kurta-1")).facts.neckline.value, "V-neck");
  assert.throws(() => resolveKnowledge([{ ...prediction, businessId: other }], business, "kurta-1"));

  const restarted = createKnowledgeStore(dir);
  assert.equal((await restarted.resolve(business, "kurta-1")).facts.neckline.value, "V-neck");

  const products = [
    { id: "p1", title: "Green kurta", supplier_item_code: "SS125", business_product_code: null, barcode: null },
    { id: "p2", title: "Red kurta", supplier_item_code: "SS200", business_product_code: null, barcode: null },
  ];
  assert.equal(matchPurchaseLine({ supplierCode: "SS125", description: "Green kurta" }, products).status, "exact");
  assert.equal(matchPurchaseLine({ supplierCode: "SS125", description: "Blue lehenga" }, products).status, "confirm");
  assert.equal(matchPurchaseLine({ supplierCode: "", description: "Green kurta" }, products).product, null);
  assert.equal(matchPurchaseLine({ supplierCode: "SS125", description: "Green kurta" }, products).product?.id, "p1");

  const clean = invoice();
  assert.equal(reviewInvoice(clean).length, 0);
  const broken = invoice();
  broken.items[0].quantity = null;
  broken.totals.grand_total = 1;
  const holds = financialHolds(reviewInvoice(broken));
  assert.ok(holds.length > 0);
  const fields = invoiceToPurchaseFields(broken, "doc-1");
  assert.equal(fields.posting_blocked, true);
  assert.equal(fields.line_items[0].quantity, null);

  const scored = scoreInvoiceExtraction({
    supplier_name: "Mehta Textiles", gstin_supplier: "27AAAAA0000A1Z5", invoice_number: "MB/26-27/000711", invoice_date: "2026-04-02", tax_total: 90, total: 1890,
    line_items: [{ supplier_code: "SS125", raw_description: "Green kurta", quantity: 10, rate: 180 }],
  }, { id: "synthetic-1", kind: "synthetic", supplier: "Mehta Textiles", gstin: "27AAAAA0000A1Z5", invoiceNumber: "MB/26-27/000711", invoiceDate: "2026-04-02", tax: 90, total: 1890, lines: [{ supplierCode: "SS125", description: "Green kurta", quantity: 10, rate: 180 }] });
  const summary = summarizeEval([scored], 0);
  assert.equal(summary.benchmarkComplete, false);
  assert.equal(summary.realLabeledInvoices, 0);
  assert.equal(summary.lineAccuracy, 1);

  const reading = validateSemanticPayload({ status: "ready", proposals: [{ attribute: "neckline", value: "Not a collar", confidence: 0.9 }, { attribute: "fabric", value: "Silk", confidence: 0.9 }, { attribute: "dominant_color", value: "Olive green", confidence: 0.4 }] });
  assert.deepEqual(reading.proposals.map((item) => item.attribute), ["dominant_color"]);
  const invalid = validateSemanticPayload({ status: "ready", proposals: [{ attribute: "mood", value: "festive" }] });
  assert.equal(invalid.status, "invalid");
  assert.equal(invalid.proposals.length, 0);

  const ledger: BusinessLedger = {
    ...emptyLedger(business),
    loaded: { stock: true, purchases: true, sales: true, jobs: true, movements: true },
    products: [{ id: "kurta-1", title: "Green kurta", code: "SS125", quantity: 6, location: "Main Store Floor" }],
    purchases: [{ id: "pur-1", productId: "kurta-1", invoiceNumber: "MB/26-27/000711", quantity: 10, rate: 180, date: "2026-04-02" }],
    sales: [{ id: "sale-1", productId: "kurta-1", quantity: 2, amount: 900, date: "2026-05-01" }],
    jobs: [{ id: "job-1", productId: "kurta-1", status: "in_progress", quantityWithKarigar: 3, partyName: "Rafi" }],
    movements: [{ id: "mov-1", productId: "kurta-1", type: "inward", quantity: 10 }],
  };
  const neck = answerFromRecords({ question: "What is the neckline of this product?", role: "owner", actorBusinessId: business, ledger, knowledge: resolved, previousProductId: "kurta-1" });
  assert.match(neck.text, /V-neck/);
  assert.doesNotMatch(neck.text, /Stand collar/);
  assert.equal(neck.references[0]?.id, "kurta-1");
  const follow = answerFromRecords({ question: "How many are in stock?", role: "owner", actorBusinessId: business, ledger, knowledge: resolved, previousProductId: neck.productId });
  assert.match(follow.text, /6/);
  const fabric = answerFromRecords({ question: "What is the fabric?", role: "owner", actorBusinessId: business, ledger: emptyLedger(business), knowledge: await store.resolve(business, "patchwork"), previousProductId: "patchwork" });
  assert.match(fabric.text, /unknown/i);
  assert.equal(answerFromRecords({ question: "How many were sold?", role: "inventory", actorBusinessId: business, ledger, knowledge: resolved, previousProductId: "kurta-1" }).text.includes("cannot see sales"), true);
  assert.match(answerFromRecords({ question: "What is the neckline?", role: "owner", actorBusinessId: business, requestedBusinessId: other, ledger, knowledge: resolved }).text, /another business/);

  assert.equal(trainingExampleFromClaim(correction),null,'A business correction is not automatically a visual label');
  const visualCorrection={...correction,validVisualRegionIds:['visible-neck'],visualLabel:{attribute:correction.attribute,state:'KNOWN' as const,labelValue:correction.value,labelSource:'human_visual_review' as const,visualEvidenceAssetId:correction.sourceImageId,visualEvidenceRegionId:'visible-neck',visibilityState:'KNOWN' as const,reviewStatus:'human_verified' as const,reviewer:'owner',reviewedAt:'2026-10-07T00:00:00Z'}};
  const example = trainingExampleFromClaim(visualCorrection);
  assert.equal(trainingExampleFromClaim({...visualCorrection,visualLabel:{...visualCorrection.visualLabel,visibilityState:'NOT_VISIBLE'}}),null);
  assert.ok(example);
  assert.equal(trainingExampleFromClaim(prediction), null);
  assert.equal(trainingExampleFromClaim(correction, "withheld"), null);
  const frozen = freezeDataset([example!], "dataset-v1");
  assert.equal(frozen[0].datasetVersion, "dataset-v1");
  const sameSplit = freezeDataset([
    { ...example!, productId: "shared", split: "train" },
    { ...example!, id: "second", productId: "shared", split: "holdout" },
  ], "dataset-v1");
  assert.equal(sameSplit[0].split, sameSplit[1].split);
  const baseline = attributeAccuracy(frozen, [{ productId: "kurta-1", attribute: "neckline", value: "Stand collar" }], frozen[0].split);
  const better = attributeAccuracy(frozen, [{ productId: "kurta-1", attribute: "neckline", value: "V-neck" }], frozen[0].split);
  assert.equal(canPromoteCheckpoint(baseline, better).promote, better != null && baseline != null && better > baseline);
  assert.equal(canPromoteCheckpoint(0.8, 0.8).promote, false);
  assert.equal(canPromoteCheckpoint(null, 1).promote, false);

  const contradictory = validateSemanticPayload({ status: "ready", modelOutput: "{\"sleeve_type\":\"Sleeveless\",\"sleeve_length\":\"Half\"}", proposals: [{ attribute: "sleeve_type", value: "Sleeveless" }, { attribute: "sleeve_length", value: "Half" }, { attribute: "category", value: "Kurta" }] });
  assert.equal(contradictory.proposals.find((item) => item.attribute === "sleeve_type")?.value, null);
  assert.equal(contradictory.proposals.find((item) => item.attribute === "sleeve_length")?.value, null);
  assert.equal(contradictory.proposals.find((item) => item.attribute === "category")?.value, "Kurta");
  assert.equal(contradictory.originalProposals.find((item) => item.attribute === "sleeve_length")?.value, "Half");
  assert.match(contradictory.rejections[0]?.reason || "", /left unknown/);
  assert.equal(purchaseSuggestionsFromSemantic(contradictory).visualType, "Kurta");
  const drafts = semanticClaimDrafts(contradictory);
  assert.ok(drafts.some((draft) => draft.attribute === "sleeve_length" && draft.verificationStatus === "rejected" && draft.originalPrediction === "Half" && draft.value === null));
  const consistent = validateSemanticPayload({ status: "ready", proposals: [{ attribute: "sleeve_type", value: "Sleeveless" }, { attribute: "sleeve_length", value: "Sleeveless" }] });
  assert.equal(consistent.rejections.length, 0);
  assert.equal(consistent.proposals.every((item) => item.value === "Sleeveless"), true);
  const saree = validateSemanticPayload({ status: "ready", proposals: [{ attribute: "category", value: "Saree" }, { attribute: "neckline", value: "V-neck" }] });
  assert.equal(saree.proposals.find((item) => item.attribute === "neckline")?.value, null);
  assert.match(saree.rejections[0]?.reason || "", /does not have a neckline/);

  const unlabeled = measureInvoiceExample(null, {});
  assert.equal(unlabeled.scored, false);
  assert.equal(unlabeled.fieldAccuracy, null);
  const labeledMiss = measureInvoiceExample({ supplier_name: "Other", total: 10 }, { supplier: "Mehta Textiles", total: 1890 });
  assert.equal(labeledMiss.scored, true);
  assert.equal(labeledMiss.fieldAccuracy, 0);
  assert.equal(labeledMiss.failures.length, 2);
  const garmentMiss = measureGarmentExample({ proposals: [{ attribute: "neckline", value: null }], rejections: [{ attribute: "neckline", originalValue: "Round neck", reason: "left unknown" }] }, { attributes: { neckline: "V-neck" } });
  assert.equal(garmentMiss.accuracy, 0);
  assert.equal(garmentMiss.failures[0]?.reason, "left unknown");
  assert.equal(measureGarmentExample(null, { attributes: {} }).accuracy, null);
  const report = reliabilityReport([
    { id: "s", kind: "invoice", title: "Synthetic", sourceKind: "synthetic", label: { supplier: "Mehta Textiles" }, prediction: { supplier_name: "Mehta Textiles" } },
    { id: "u", kind: "invoice", title: "Waiting", sourceKind: "photographed", label: {}, prediction: null },
  ]);
  assert.equal(report.invoice.realLabeled, 0);
  assert.equal(report.invoice.fieldAccuracy, null);
  assert.equal(report.invoice.syntheticLabeled, 1);
  assert.equal(report.invoice.benchmarkComplete, false);
  assert.equal(report.garment.accuracy, null);

  const exported = exportVerifiedCorrections([visualCorrection, correction, prediction], "business_improvement", "2026-09-27.1");
  assert.equal(exported.exported, true);
  assert.equal(exported.train.length + exported.eval.length + exported.holdout.length, 1);
  const held = exportVerifiedCorrections([correction], "withheld", "2026-09-27.1");
  assert.equal(held.exported, false);
  assert.equal(held.train.length, 0);
  const reserved = exportVerifiedCorrections([visualCorrection], "business_improvement", "2026-09-27.2", ["kurta-1"]);
  assert.equal(reserved.train.length, 0);
  assert.equal(reserved.eval.length, 0);
  assert.equal(reserved.holdout.length, 1);
  const missingImage = imageCorrectionOutcome(true, false);
  assert.equal(missingImage.status, 409);
  assert.equal(missingImage.imageLinked, false);
  assert.match(missingImage.error || "", /original suggestion/);
  assert.equal(imageCorrectionOutcome(true, true).imageLinked, true);
  const unknownOnly = measureGarmentExample({ proposals: [{ attribute: "neckline", value: null }] }, { attributes: { neckline: "Unknown" } });
  assert.equal(unknownOnly.accuracy, null);
  assert.equal(unknownOnly.abstained, 1);
  assert.equal(unknownOnly.valueLabeled, 0);

  assert.equal(experimentalIntelligenceDecision(undefined, "production"), false);
  assert.equal(experimentalIntelligenceDecision("0", "staging"), false);
  assert.equal(experimentalIntelligenceDecision(undefined, "staging"), true);
  assert.equal(experimentalIntelligenceDecision("1", "production"), true);

  await rm(dir, { recursive: true, force: true });
  console.log("PASS intelligence: verified facts stay distinct, OCR holds block posting, Ask uses the correction, training refuses unverified labels.");
}

main().catch((error) => { console.error(error); process.exit(1); });
