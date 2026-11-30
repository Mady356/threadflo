import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  REPORT_KINDS, reportFields, interpretLogisticsReport, logisticsReportPreview, logisticsReportEvidenceRows,
  reportSheetFromJson, deriveDelhiveryReportCohort, partitionDelhiveryReportCohort,
  type ReportAuthorizationEvidence, type ReportMapping,
} from "../../lib/research/adapters/logistics-reports";
import { parseCsv, parseXlsx } from "../../lib/research/files/tabular";
import { parseLossless, sha256 } from "../../lib/research/json";
import { maskPayload } from "../../lib/research/sensitive";
import { makeZip } from "./fixtures";
import { loadSyntheticLogisticsReport } from "./logistics-report-fixtures";

const reportAuth = (): ReportAuthorizationEvidence => {
  const p = loadSyntheticLogisticsReport("shipment_history").provenance;
  return { tenantId: p.tenantId, accountId: p.accountId, clientName: p.clientName!, reportDocumentId: p.documentId, reportSha256: p.sha256, authorizationRef: "synthetic-consent-a" };
};
export async function runLogisticsReportTests() {
  const results: Array<{ id: string; name: string; status: "PASS" }> = [];
  const test = async (id: string, name: string, fn: () => unknown) => { await fn(); results.push({ id, name, status: "PASS" }); };

  await test("R01", "Seven mapped report kinds for both providers preserve source and unverified compatibility", () => {
    assert.equal(REPORT_KINDS.length, 7);
    for (const provider of ["shiprocket", "delhivery"] as const) for (const kind of REPORT_KINDS) {
      const input = loadSyntheticLogisticsReport(kind, provider);
      const before = structuredClone(input.sheet);
      const report = interpretLogisticsReport(input);
      assert(report.rows.every(row => row.usable));
      assert.equal(report.rows.length, input.sheet.rows.length);
      assert.equal(report.compatibility, "unverified_explicit_mapping");
      assert.equal(report.classification, "synthetic_verified");
      assert.deepEqual(report.originalHeaders, input.sheet.headers);
      assert.deepEqual(report.rows.map(r => r.sourceRow), input.sheet.rows);
      assert.deepEqual(input.sheet, before);
      assert.equal(new Set(reportFields(kind)).size, reportFields(kind).length);
      assert(report.unmappedFields.length > 0);
    }
  });
  await test("R02", "Malformed/truncated CSV is refused for interpretation while original remains available", () => {
    const input = loadSyntheticLogisticsReport("freight");
    for (const content of ['AWB,Amount\n900000000001,"unfinished', 'AWB,Amount\n900000000001,80.00,extra']) {
      assert.throws(() => interpretLogisticsReport({ ...input, sheet: parseCsv(content), mapping: { awb: { header: "AWB" } } }), /Malformed|without original headers/);
    }
  });
  await test("R03", "Exact column bindings reject missing/ambiguous/reclassified columns", () => {
    const input = loadSyntheticLogisticsReport("freight");
    const sheet = parseCsv("Amount,Amount,AWB\n10.00,20.00,900000000001");
    assert.throws(() => interpretLogisticsReport({ ...input, sheet, mapping: { adjustment_amount: { header: "Amount" } } }), /ambiguous/);
    const explicit = interpretLogisticsReport({ ...input, sheet, mapping: { adjustment_amount: { header: "Amount", col: 1 } } });
    assert.equal(explicit.rows[0].values.adjustment_amount, "20.00");
    assert.throws(() => interpretLogisticsReport({ ...input, mapping: { tax: { header: "not present" } } }), /missing/);
    assert.throws(() => interpretLogisticsReport({ ...input, mapping: { tax: { header: "Tax" }, surcharge: { header: "Tax" } } }), /multiple financial facts/);
    assert.throws(() => interpretLogisticsReport({ ...input, mapping: { unknown: { header: "Tax" } } as ReportMapping }), /Unsupported field/);
  });
  await test("R04", "Estimated freight, source charges and document totals stay distinct facts", () => {
    const freight = interpretLogisticsReport(loadSyntheticLogisticsReport("freight", "shiprocket"));
    assert.equal(freight.rows[0].values.estimated_freight, "80.00");
    assert.equal(freight.rows[0].values.billed_forward_freight, "90.00");
    assert.equal(freight.rows[0].financialEvidence.find(e => e.field === "estimated_freight")?.meaning, "estimate_not_billed");
    assert(freight.rows.flatMap(r => r.financialEvidence).every(e => e.createsAccountingRecord === false));
    const invoice = interpretLogisticsReport(loadSyntheticLogisticsReport("billing_invoice"));
    assert.equal(invoice.rows[0].financialEvidence.find(e => e.field === "invoice_amount")?.meaning, "document_or_liability_evidence_not_additive_to_charge_lines");
  });
  await test("R05", "Multiple adjustments share an AWB without collapse; exact duplicates and conflicts remain visible", () => {
    const input = loadSyntheticLogisticsReport("freight");
    const report = interpretLogisticsReport(input);
    assert.equal(new Set(report.rows.map(r => r.values.awb)).size, 1);
    assert.equal(new Set(report.rows.map(r => r.values.record_id)).size, 3);
    assert.deepEqual(report.rows[3].duplicateOf, report.rows[1].rowReference);
    const changed = structuredClone(input.sheet);
    changed.rows[3].cells.find(c => c.header === "Adjustment")!.raw = "26.00";
    const conflict = interpretLogisticsReport({ ...input, sheet: changed });
    assert.equal(conflict.rows[1].usable, false);
    assert.equal(conflict.rows[3].usable, false);
    assert.equal(conflict.rows[1].conflictingIdentityRows?.length, 2);
    assert.equal(report.rows.filter(r => r.usable && !r.duplicateOf).length, 3);
  });
  await test("R06", "Wallet funding is not expense; multiple weight deductions remain separate", () => {
    const report = interpretLogisticsReport(loadSyntheticLogisticsReport("wallet_transactions"));
    const recharge = report.rows[0];
    assert.equal(recharge.values.wallet_recharge_amount, "1000.00");
    assert.equal(recharge.financialEvidence[0].meaning, "wallet_funding_not_shipping_expense");
    assert.equal(report.rows.filter(r => r.values.description === "Weight mismatch deduction").length, 2);
    assert(report.rows.flatMap(r => r.financialEvidence).every(e => !e.createsAccountingRecord));
  });
  await test("R07", "Partial remittances retain batch, bank reference, status, deductions and missing settlement date", () => {
    const report = interpretLogisticsReport(loadSyntheticLogisticsReport("cod_remittance"));
    assert.equal(report.rows[0].values.remittance_amount, "980.00");
    assert.equal(report.rows[0].values.deduction_amount, "20.00");
    assert.equal(report.rows[1].values.remittance_status, "Pending");
    assert(report.rows[1].missingFields.includes("settlement_date"));
    assert.equal(report.rows[0].financialEvidence.find(e => e.field === "collected_amount")?.meaning, "reported_cod_fact_not_verified_bank_receipt");
    assert.equal(report.rows[0].values.collected_amount, report.rows[1].values.collected_amount);
    assert(!("verifiedBankReceipt" in report.rows[0].values));
  });
  await test("R08", "Missing assessed weights/documents remain absent and measurements require explicit units", () => {
    const input = loadSyntheticLogisticsReport("weight_discrepancy");
    const report = interpretLogisticsReport(input);
    assert(report.rows[1].missingFields.includes("assessed_weight"));
    assert(report.rows[1].missingFields.includes("dispute_evidence_reference"));
    assert.equal(report.rows[0].values.adjustment_amount, "25.00");
    assert.equal(report.rows[0].values.credit_amount, "10.00");
    assert.throws(() => interpretLogisticsReport({ ...input, provenance: { ...input.provenance, units: undefined } }), /Explicit source units/);
  });
  await test("R09", "Preview masks PII and bank references while restricted original rows are preserved", () => {
    const shipment = interpretLogisticsReport(loadSyntheticLogisticsReport("shipment_history"));
    assert(JSON.stringify(shipment).includes("recipient@example.test"));
    const preview = JSON.stringify(logisticsReportPreview(shipment));
    assert(!preview.includes("recipient@example.test"));
    assert(!preview.includes("Synthetic Recipient"));
    const cod = interpretLogisticsReport(loadSyntheticLogisticsReport("cod_remittance"));
    assert(!JSON.stringify(logisticsReportPreview(cod)).includes("SYN-UTR-01"));
    assert.equal(cod.rows[0].values.bank_utr, "SYN-UTR-01");
  });
  await test("R10", "Lossless JSON bridge preserves large IDs/raw decimals and refuses dropped fields", () => {
    const values = parseLossless('[{"AWB":9007199254740993123,"Amount":10.50,"Unknown":{"keep":true}}]');
    const sheet = reportSheetFromJson(values, ["AWB", "Amount", "Unknown"]);
    const input = loadSyntheticLogisticsReport("freight");
    const report = interpretLogisticsReport({ ...input, sheet, mapping: { awb: { header: "AWB" }, adjustment_amount: { header: "Amount" } } });
    assert.equal(report.rows[0].values.awb, "9007199254740993123");
    assert.equal(report.rows[0].values.adjustment_amount, "10.50");
    assert.deepEqual(report.rows[0].unmappedColumns, [2]);
    assert.equal(report.rows[0].sourceRow.cells[2].raw, '{"keep":true}');
    assert.throws(() => reportSheetFromJson(values, ["AWB"]), /preserve every original field/);
    assert.throws(() => reportSheetFromJson(parseLossless('[1]'), ["AWB"]), /must be an object/);
  });
  await test("R11", "Shared XLSX parsing retains exact original/checksum and refuses formula-derived money", () => {
    const bytes = makeZip([
      { name: "xl/workbook.xml", data: '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Ledger" sheetId="1" r:id="rId1"/></sheets></workbook>' },
      { name: "xl/_rels/workbook.xml.rels", data: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>' },
      { name: "xl/worksheets/sheet1.xml", data: '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>AWB</t></is></c><c r="B1" t="inlineStr"><is><t>Amount</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>900000000001</t></is></c><c r="B2"><f>40+40</f><v>80.00</v></c></row></sheetData></worksheet>' },
    ]);
    const before = Buffer.from(bytes);
    const sheet = parseXlsx(bytes).sheets[0];
    const input = loadSyntheticLogisticsReport("freight");
    const report = interpretLogisticsReport({ ...input, sheet, provenance: { ...input.provenance, sha256: sha256(bytes), filename: "synthetic.xlsx" }, mapping: { awb: { header: "AWB" }, billed_forward_freight: { header: "Amount" } } });
    assert.equal(report.rows[0].usable, false);
    assert.match(report.rows[0].invalidFields[0].reason, /Formula/);
    assert.equal(sha256(bytes), sha256(before));
    assert.deepEqual(bytes, before);
  });
  await test("R12", "Cohort requires matching shared report consent/document/account/client evidence", () => {
    const report = interpretLogisticsReport(loadSyntheticLogisticsReport("shipment_history"));
    const auth = reportAuth();
    for (const changed of [{ tenantId: "merchant-b" }, { accountId: "dl-b" }, { clientName: "Other Client" }, { reportDocumentId: "other-report" }, { reportSha256: "0".repeat(64) }, { authorizationRef: "" }]) {
      assert.throws(() => deriveDelhiveryReportCohort(report, { ...auth, ...changed }), /authorization evidence/);
    }
    assert.throws(() => deriveDelhiveryReportCohort(interpretLogisticsReport(loadSyntheticLogisticsReport("shipment_history", "shiprocket")), auth), /Only a Delhivery shipment/);
  });
  await test("R13", "Authorized report cohort retains row provenance, split parcels and reported directions", () => {
    const report = interpretLogisticsReport(loadSyntheticLogisticsReport("shipment_history"));
    const cohort = deriveDelhiveryReportCohort(report, reportAuth());
    assert.equal(cohort.shipments.length, 4);
    assert.equal(cohort.shipments[0].rowReferences.length, 2);
    assert.equal(cohort.shipments.filter(s => s.orderReference === "SYN-ORDER-01").length, 2);
    assert.equal(cohort.shipments.find(s => s.awb === "900000000003")?.direction, "Reverse");
    assert.equal(cohort.coverage, "authorized_report_rows_only");
    assert.equal(cohort.report.sha256, report.provenance.sha256);
    assert(!JSON.stringify(cohort).includes("recipient@example.test"));
  });
  await test("R14", "Bounded partitions retain the full report denominator without expanding AWB authorization", () => {
    const input = loadSyntheticLogisticsReport("shipment_history");
    const sheet = parseCsv(`AWB Number,Client\n${Array.from({ length: 120 }, (_, i) => `${900000000000 + i},Synthetic Client A`).join("\n")}`);
    const report = interpretLogisticsReport({ ...input, sheet, mapping: { awb: { header: "AWB Number" }, client_name: { header: "Client" } } });
    const partitions = partitionDelhiveryReportCohort(report, reportAuth(), { maxSerializedBytes: 4096, maxAwbs: 50 });
    assert(partitions.length > 1);
    assert(partitions.every(p => p.shipments.length <= 50 && Buffer.byteLength(JSON.stringify(p)) <= 4096));
    assert(partitions.every(p => p.coverage === "selected_report_partition" && p.fullReport.distinctAwbs === 120 && p.partition.total === partitions.length));
    assert.equal(new Set(partitions.flatMap(p => p.shipments.map(s => s.awb))).size, 120);
    assert.equal(partitions.flatMap(p => p.shipments).length, 120);
    const oversizedSheet = parseCsv(`AWB Number,Client\n${Array.from({ length: 400 }, () => "900000000001,Synthetic Client A").join("\n")}`);
    const oversized = interpretLogisticsReport({ ...input, sheet: oversizedSheet, mapping: { awb: { header: "AWB Number" }, client_name: { header: "Client" } } });
    assert.throws(() => partitionDelhiveryReportCohort(oversized, reportAuth()), /required source provenance exceeds/);
  });
  await test("R15", "Foreign-client rows and invalid AWBs are not authorized cohort members", () => {
    const input = loadSyntheticLogisticsReport("shipment_history");
    const sheet = parseCsv("AWB Number,Client\n900000000001,Other Client\nSYN-UNKNOWN-AWB,Synthetic Client A\n900000000002,Synthetic Client A");
    const report = interpretLogisticsReport({ ...input, sheet, mapping: { awb: { header: "AWB Number" }, client_name: { header: "Client" } } });
    const cohort = deriveDelhiveryReportCohort(report, reportAuth());
    assert.deepEqual(cohort.shipments.map(s => s.awb), ["900000000002"]);
    assert.equal(report.rows[0].usable, false);
  });
  await test("R16", "Explicit report period, generation time, timezone, currency and checksum are required", () => {
    const input = loadSyntheticLogisticsReport("freight");
    for (const changed of [{ currency: "" }, { timezone: "Bogus/Timezone" }, { sha256: "invalid" }, { period: { from: "2026-11-31", to: "2026-12-01" } }, { period: { from: "2026-11-20", to: "2026-11-01" } }, { generatedAt: "2026-11-01T10:00:00" }]) {
      assert.throws(() => interpretLogisticsReport({ ...input, provenance: { ...input.provenance, ...changed } }));
    }
    assert(interpretLogisticsReport(input).limitations.some(l => /Generation timestamp absent|generation timestamp absent/.test(l)));
  });
  await test("R17", "Monetary/date conventions are never guessed or silently repaired", () => {
    const input = loadSyntheticLogisticsReport("freight");
    for (const raw of ["1,000.00", "₹80.00", "8e1", " 80.00", "80.001", "=80+10"]) {
      const sheet = reportSheetFromJson([{ AWB: "900000000001", Amount: raw }], ["AWB", "Amount"]);
      const report = interpretLogisticsReport({ ...input, sheet, mapping: { awb: { header: "AWB" }, billed_forward_freight: { header: "Amount" } } });
      assert.equal(report.rows[0].usable, false);
      assert.equal(report.rows[0].sourceRow.cells[1].raw, raw);
    }
  });
  await test("R18", "Invoices, credits and outstanding liabilities retain signs and document references without posting", () => {
    const invoice = interpretLogisticsReport(loadSyntheticLogisticsReport("billing_invoice"));
    const credit = interpretLogisticsReport(loadSyntheticLogisticsReport("credit_note"));
    assert.equal(invoice.rows[0].values.outstanding_amount, "259.80");
    assert.equal(credit.rows[0].values.note_amount, "-10.00");
    assert.equal(credit.rows[0].values.document_reference, "SYN-CN-PDF-01");
    assert.equal(invoice.rows[0].sourceRow.cells.find(c => c.header === "Invoice Amount")?.raw, "359.80");
  });
  await test("R19", "Empty report is incomplete evidence and supplies no arbitrary historical cohort", () => {
    const input = loadSyntheticLogisticsReport("shipment_history");
    const report = interpretLogisticsReport({ ...input, sheet: parseCsv("AWB Number,Client"), mapping: { awb: { header: "AWB Number" }, client_name: { header: "Client" } } });
    assert.equal(report.rows.length, 0);
    assert.throws(() => deriveDelhiveryReportCohort(report, reportAuth()), /No usable authorized shipment rows/);
    assert(report.limitations.some(l => /not complete merchant history/.test(l)));
  });
  await test("R20", "Duplicate positional rows are malformed instead of silently overwritten", () => {
    const input = loadSyntheticLogisticsReport("freight");
    const sheet = structuredClone(input.sheet); sheet.rows[1].row = sheet.rows[0].row;
    assert.throws(() => interpretLogisticsReport({ ...input, sheet }), /Duplicate source row positions/);
  });
  await test("R21", "Persisted file-upload envelopes mask unknown source PII and UTR without adapter paths", () => {
    const input = loadSyntheticLogisticsReport("cod_remittance");
    const sheet = parseCsv("AWB,Receiver,Bank Reference,Amount\n900000000001,Unrecognized Recipient Name,SYN-SECRET-UTR,980.00");
    // Deliberately relabel unknown personal text as a supported text annotation:
    // even a reviewed mapping is not a reason to publish arbitrary raw strings.
    const report = interpretLogisticsReport({ ...input, sheet, mapping: { awb: { header: "AWB" }, order_reference: { header: "Receiver" }, bank_utr: { header: "Bank Reference" }, remittance_amount: { header: "Amount" } } });
    const envelopes = logisticsReportEvidenceRows(report);
    const unmasked = JSON.stringify(envelopes);
    assert(unmasked.includes("Unrecognized Recipient Name"));
    assert(unmasked.includes("SYN-SECRET-UTR"));
    assert.equal(envelopes[0].billing.sourceValues.bank_utr, "SYN-SECRET-UTR");
    assert.equal(envelopes[0].billing.sourceValues.order_reference, "Unrecognized Recipient Name");
    assert.equal(envelopes[0].values.remittance_amount, "980.00");
    assert.equal(envelopes[0].values.bank_utr, undefined);
    assert.equal(envelopes[0].values.order_reference, undefined);
    for (const representation of [envelopes, envelopes[0], parseLossless(JSON.stringify(envelopes))]) {
      const masked = JSON.stringify(maskPayload(representation)); // same no-path default as file.upload
      assert(!masked.includes("Unrecognized Recipient Name"));
      assert(!masked.includes("SYN-SECRET-UTR"));
      assert(masked.includes("980.00"));
    }
    const preview = JSON.stringify(logisticsReportPreview(report));
    assert(!preview.includes("Unrecognized Recipient Name"));
    assert(!preview.includes("SYN-SECRET-UTR"));
    assert.equal(report.rows[0].sourceRow.cells[1].raw, "Unrecognized Recipient Name");
  });
  await test("R22", "Source header/raw sensitivity prevents numeric normalization from publishing PII", () => {
    const cases = [
      { kind: "freight" as const, field: "estimated_freight" as const, header: "Customer Phone", raw: "9999900001", normalized: "9999900001.00" },
      { kind: "freight" as const, field: "billed_forward_freight" as const, header: "Bank Account", raw: "1234567", normalized: "1234567.00" },
      { kind: "freight" as const, field: "adjustment_amount" as const, header: "Unknown Value", raw: "4444333322221111", normalized: "4444333322221111.00" },
      { kind: "freight" as const, field: "adjustment_amount" as const, header: "Unlabelled Amount", raw: "9999900001", normalized: "9999900001.00" },
      { kind: "weight_discrepancy" as const, field: "declared_weight" as const, header: "CustomerPhone", raw: "9999900001", normalized: "9999900001" },
      { kind: "shipment_history" as const, field: "quantity" as const, header: "BankAccount", raw: "1234567", normalized: "1234567" },
      { kind: "shipment_history" as const, field: "shipment_date" as const, header: "DateOfBirth", raw: "1998-11-01", normalized: "1998-11-01" },
    ];
    for (const example of cases) {
      const input = loadSyntheticLogisticsReport(example.kind);
      const report = interpretLogisticsReport({ ...input, sheet: parseCsv(`${example.header}\n${example.raw}`), mapping: { [example.field]: { header: example.header } } });
      assert.equal(report.rows[0].values[example.field], example.normalized);
      const envelopes = logisticsReportEvidenceRows(report);
      assert.equal(envelopes[0].values[example.field], undefined);
      assert.equal(envelopes[0].billing.sourceValues[example.field], example.normalized);
      assert.equal(envelopes[0].billing.sourceRow.cells[0].raw, example.raw);
      for (const representation of [envelopes, envelopes[0], parseLossless(JSON.stringify(envelopes))]) {
        const masked = JSON.stringify(maskPayload(representation));
        assert(!masked.includes(example.raw), `${example.header} raw exposed after default masking`);
        assert(!masked.includes(example.normalized), `${example.header} normalized exposed after default masking`);
      }
      const preview = JSON.stringify(logisticsReportPreview(report));
      assert(!preview.includes(example.raw), `${example.header} raw exposed in parser preview`);
      assert(!preview.includes(example.normalized), `${example.header} normalized exposed in parser preview`);
    }
  });
  return { classification: "synthetic_verified", nativeFormatCompatibility: "unverified_explicit_mapping", liveMerchantEvidence: false, providerCalls: 0, operationalWrites: 0, results };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void runLogisticsReportTests().then(report => {
  const index = process.argv.indexOf("--output");
  if (index !== -1) {
    if (!process.argv[index + 1]) throw new Error("--output needs a filename");
    const filename = resolve(process.argv[index + 1]); mkdirSync(dirname(filename), { recursive: true });
    writeFileSync(filename, `${JSON.stringify(report, null, 2)}\n`);
  }
  console.log(JSON.stringify({ ...report, passed: report.results.length }, null, 2));
  }).catch(error => { console.error(error); process.exitCode = 1; });
}
