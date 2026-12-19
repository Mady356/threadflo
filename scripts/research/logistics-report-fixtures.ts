/** Invented, compatibility-unverified mappings; never claimed as native export schemas. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { sha256 } from "../../lib/research/json";
import { parseCsv } from "../../lib/research/files/tabular";
import type { LogisticsReportKind, LogisticsProvider, ReportMapping, ReportProvenance } from "../../lib/research/adapters/logistics-reports";

const mapping = (fields: Record<string, string>): ReportMapping => Object.fromEntries(Object.entries(fields).map(([field, header]) => [field, { header }])) as ReportMapping;
export const syntheticReportDefinitions: Record<LogisticsReportKind, { filename: string; mapping: ReportMapping }> = {
  shipment_history: { filename: "shipment-history.csv", mapping: mapping({ awb: "AWB Number", order_reference: "Order Number", shipment_date: "Order Date", client_name: "Client", direction: "Direction", native_status: "Status" }) },
  freight: { filename: "freight.csv", mapping: mapping({ record_id: "Transaction ID", awb: "AWB Number", estimated_freight: "Estimated Freight", billed_forward_freight: "Forward Freight", billed_reverse_freight: "Reverse Freight", rto_freight: "RTO Freight", cod_fee: "COD Fee", surcharge: "Surcharge", tax: "Tax", credit_amount: "Credit", adjustment_amount: "Adjustment", document_reference: "Invoice Number" }) },
  cod_remittance: { filename: "cod-remittance.csv", mapping: mapping({ record_id: "Allocation ID", awb: "AWB Number", cod_order_value: "COD Amount", collected_amount: "Collected Amount", awaiting_remittance: "Awaiting Remittance", remittance_number: "Remittance Number", deduction_amount: "Deductions", remittance_amount: "Remittance Amount", remittance_status: "Status", settlement_date: "Processed Date", bank_utr: "Bank Transaction ID" }) },
  wallet_transactions: { filename: "wallet.csv", mapping: mapping({ record_id: "Transaction ID", awb: "AWB Number", description: "Description", wallet_credit_amount: "Credit Amount", wallet_debit_amount: "Debit Amount", wallet_recharge_amount: "Recharge Amount", transaction_date: "Transaction Date", bank_utr: "Bank Transaction ID" }) },
  weight_discrepancy: { filename: "weight-discrepancy.csv", mapping: mapping({ record_id: "Dispute ID", awb: "AWB Number", declared_weight: "Entered Weight", charged_weight: "Charged Weight", assessed_weight: "Assessed Weight", volumetric_weight: "Volumetric Weight", declared_length: "Entered Length", declared_width: "Entered Width", declared_height: "Entered Height", assessed_length: "Assessed Length", assessed_width: "Assessed Width", assessed_height: "Assessed Height", adjustment_amount: "Additional Charge", refund_amount: "Refund", credit_amount: "Credit", dispute_status: "Status", dispute_evidence_reference: "Evidence Reference" }) },
  billing_invoice: { filename: "billing-invoice.csv", mapping: mapping({ invoice_number: "Invoice ID", invoice_date: "Invoice Date", invoice_amount: "Invoice Amount", paid_amount: "Paid Amount", outstanding_amount: "Remaining Amount", due_date: "Due Date", service_type: "Service Type", document_reference: "Document Reference" }) },
  credit_note: { filename: "credit-note.csv", mapping: mapping({ note_id: "Note ID", issued_date: "Issued Date", note_amount: "Total Amount", invoice_number: "Invoice Number", document_reference: "Document Reference" }) },
};
export function loadSyntheticLogisticsReport(kind: LogisticsReportKind, provider: LogisticsProvider = "delhivery") {
  const definition = syntheticReportDefinitions[kind];
  const path = resolve(process.cwd(), "scripts/research/fixtures/logistics/reports", definition.filename);
  const bytes = readFileSync(path);
  const provenance: ReportProvenance = {
    tenantId: "merchant-a", accountId: provider === "delhivery" ? "dl-a" : "sr-a", clientName: "Synthetic Client A",
    documentId: `synthetic-report-${kind}`, sha256: sha256(bytes), filename: `synthetic-${provider}-${definition.filename}`,
    period: { from: "2026-11-01", to: "2026-11-27" }, timezone: "Asia/Kolkata", currency: "INR", generatedAt: null,
    units: { weight: "kg", dimensions: "cm" },
  };
  return { provider, kind, provenance, sheet: parseCsv(bytes.toString("utf8"), kind), mapping: structuredClone(definition.mapping), synthetic: true, bytes };
}
