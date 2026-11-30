/** Browser-safe report field metadata. No transport, storage, credential or hashing imports. */
export type LogisticsProvider = "shiprocket" | "delhivery";
export type LogisticsReportKind = "shipment_history" | "freight" | "cod_remittance" | "wallet_transactions" | "weight_discrepancy" | "billing_invoice" | "credit_note";
export type ReportField =
  | "record_id" | "account_id" | "client_name" | "awb" | "lrn" | "shipment_id" | "order_reference" | "shipment_date" | "native_status" | "direction" | "original_awb" | "replacement_awb" | "carrier" | "service_type" | "zone" | "sku" | "quantity"
  | "estimated_freight" | "billed_forward_freight" | "billed_reverse_freight" | "rto_freight" | "cod_fee" | "surcharge" | "tax" | "refund_amount" | "credit_amount" | "adjustment_amount"
  | "declared_weight" | "assessed_weight" | "charged_weight" | "volumetric_weight" | "declared_length" | "declared_width" | "declared_height" | "assessed_length" | "assessed_width" | "assessed_height" | "dispute_status" | "dispute_evidence_reference"
  | "cod_order_value" | "collection_status" | "collected_amount" | "awaiting_remittance" | "remittance_number" | "deduction_amount" | "remittance_amount" | "remittance_status" | "settlement_date" | "bank_utr"
  | "transaction_type" | "description" | "transaction_date" | "wallet_recharge_amount" | "wallet_debit_amount" | "wallet_credit_amount" | "wallet_balance" | "invoice_number" | "invoice_date" | "invoice_amount" | "paid_amount" | "outstanding_amount" | "due_date" | "note_id" | "issued_date" | "note_amount" | "document_reference";
export type ColumnBinding = { header: string; /** zero-based parsed column, required for duplicate headers */ col?: number };
export type ReportMapping = Partial<Record<ReportField, ColumnBinding>>;
const IDs: ReportField[] = ["record_id", "account_id", "client_name", "awb", "lrn", "shipment_id", "order_reference", "shipment_date", "native_status", "direction", "original_awb", "replacement_awb", "carrier", "service_type", "zone", "sku", "quantity"];
const FREIGHT: ReportField[] = ["estimated_freight", "billed_forward_freight", "billed_reverse_freight", "rto_freight", "cod_fee", "surcharge", "tax", "refund_amount", "credit_amount", "adjustment_amount", "document_reference"];
const WEIGHT: ReportField[] = ["declared_weight", "assessed_weight", "charged_weight", "volumetric_weight", "declared_length", "declared_width", "declared_height", "assessed_length", "assessed_width", "assessed_height", "adjustment_amount", "refund_amount", "credit_amount", "dispute_status", "dispute_evidence_reference"];
const COD: ReportField[] = ["cod_order_value", "collection_status", "collected_amount", "awaiting_remittance", "remittance_number", "deduction_amount", "remittance_amount", "remittance_status", "settlement_date", "bank_utr", "document_reference"];
const WALLET: ReportField[] = ["transaction_type", "description", "transaction_date", "wallet_recharge_amount", "wallet_debit_amount", "wallet_credit_amount", "wallet_balance", "bank_utr", "document_reference"];
const BILLING: ReportField[] = ["invoice_number", "invoice_date", "invoice_amount", "paid_amount", "outstanding_amount", "due_date", "note_id", "issued_date", "note_amount", "document_reference"];
const FIELDS: Record<LogisticsReportKind, ReportField[]> = {
  shipment_history: [...IDs, "cod_order_value", ...WEIGHT], freight: [...IDs, ...FREIGHT],
  cod_remittance: [...IDs, ...COD], wallet_transactions: [...IDs, ...WALLET],
  weight_discrepancy: [...IDs, ...WEIGHT], billing_invoice: [...IDs, ...BILLING, ...FREIGHT], credit_note: [...IDs, ...BILLING, "credit_amount", "adjustment_amount"],
};
export const REPORT_KINDS = Object.keys(FIELDS) as LogisticsReportKind[];
export function reportFields(kind: LogisticsReportKind): ReportField[] {
  if (!Object.hasOwn(FIELDS, kind)) throw new Error("Unsupported report kind");
  return [...new Set(FIELDS[kind])];
}
export const REPORT_FIELDS = FIELDS;
export const REPORT_FIELD_GROUPS = { FREIGHT, WEIGHT, COD };

export interface ProviderReportEvidence {
  mechanism: "documented_export_or_document" | "documented_dashboard_only" | "unverified_file_availability";
  nativeColumnSchema: "unverified"; references: string[]; note: string;
}
/** Source mechanisms differ by provider; none supplies a stable native column contract here. */
export function providerReportEvidence(provider: LogisticsProvider, kind: LogisticsReportKind): ProviderReportEvidence {
  const sr = "https://support.shiprocket.in/support/solutions/articles/";
  const dl = "https://help.delhivery.com/";
  const providers: Record<LogisticsProvider, Record<LogisticsReportKind, Omit<ProviderReportEvidence, "nativeColumnSchema">>> = {
    shiprocket: {
      shipment_history: { mechanism: "documented_export_or_document", references: [`${sr}43000662761-how-to-download-my-orders-report-`], note: "Orders All report is downloadable with optional filters; supplied report period/filter coverage is not complete-history proof." },
      freight: { mechanism: "documented_dashboard_only", references: [`${sr}43000614621-explaining-shiprocket-passbook-charges`], note: "Forward/RTO/COD/excess-weight charge and reversal meanings are documented; exact historical statement export layout is unverified." },
      cod_remittance: { mechanism: "documented_export_or_document", references: [`${sr}152000000844-what-are-reports-and-how-do-i-schedule-a-report-`], note: "Remittance Report for delivered-AWB COD collections is documented; batch/UTR populated columns require an authorized original." },
      wallet_transactions: { mechanism: "documented_dashboard_only", references: [`${sr}43000614621-explaining-shiprocket-passbook-charges`], note: "Passbook debit/credit semantics are documented; a native wallet-history export format is not verified." },
      weight_discrepancy: { mechanism: "documented_export_or_document", references: [`${sr}43000664208-how-do-i-export-the-weight-discrepancy-report-`], note: "Weight Discrepancy report download is documented; measured dimensions, credits and dispute-resolution column coverage is unverified." },
      billing_invoice: { mechanism: "documented_dashboard_only", references: [`${sr}43000664193-please-explain-the-paid-and-unpaid-freight-invoices-`], note: "Paid/unpaid freight invoice detail is documented; this source does not establish an exact downloadable CSV schema." },
      credit_note: { mechanism: "unverified_file_availability", references: [`${sr}43000614621-explaining-shiprocket-passbook-charges`], note: "Source credits/reversals are documented, but a distinct native credit-note export and its columns remain unverified." },
    },
    delhivery: {
      shipment_history: { mechanism: "documented_export_or_document", references: [`${dl}docs/reports`, `${dl}docs/january`], note: "Order reports and filtered All Shipments downloads are documented; exact columns, retention and full enumeration remain unverified." },
      freight: { mechanism: "documented_export_or_document", references: [`${dl}docs/invoices`], note: "Invoice PDF and transaction CSV downloads are documented; original charge-line columns still require explicit mapping." },
      cod_remittance: { mechanism: "documented_export_or_document", references: [`${dl}home/docs/cod-remittance`], note: "Remittance detail/receipt, AWBs, COD amount, processed date, status and bank reference concepts are documented; exact receipt/export layout unverified." },
      wallet_transactions: { mechanism: "documented_export_or_document", references: [`${dl}home/docs/delhivery-miles-wallet`], note: "Excel wallet ledger exports for deductions/refunds/recharges are documented; native headers/service/account scope require an original." },
      weight_discrepancy: { mechanism: "documented_dashboard_only", references: [`${dl}home/docs/delhivery-miles-wallet`], note: "Multiple AWB weight-related deductions and a mismatch-detail link are documented; separate detailed measurement-report export unverified." },
      billing_invoice: { mechanism: "documented_export_or_document", references: [`${dl}docs/invoices`, `${dl}docs/invoices-1`], note: "Invoice PDF/CSV and postpaid outstanding fields are documented; B2B LR scope differs from B2C AWB scope." },
      credit_note: { mechanism: "documented_export_or_document", references: [`${dl}docs/invoices`], note: "Credit/debit note ID, issued date, signed amount and downloadable receipt are documented; exact tabular export layout unverified." },
    },
  };
  const evidence = providers[provider]?.[kind];
  if (!evidence) throw new Error("Unsupported provider/report kind");
  return { ...evidence, references: [...evidence.references], nativeColumnSchema: "unverified" };
}
