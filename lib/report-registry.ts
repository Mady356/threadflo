import type { WorkerOperationalFormKey } from "@/lib/operational-workflows";

export type ReportFormat = "pdf" | "xlsx" | "csv" | "metadata";
export type ReportLinkTarget = "product_passport" | "item_master" | "supplier" | "customer" | "purchase" | "production" | "sales";

export type ReportDefinition = {
  reportType: string;
  label: string;
  sourceFormKey: WorkerOperationalFormKey;
  sourceRecordType: string;
  outputFormats: ReportFormat[];
  linkTargets: ReportLinkTarget[];
  module: "purchase" | "production" | "sales";
};

export const REPORT_REGISTRY: Record<WorkerOperationalFormKey, ReportDefinition[]> = {
  invoice_upload: [
    { reportType: "original_invoice_file", label: "Original invoice file", sourceFormKey: "invoice_upload", sourceRecordType: "purchase_entry", outputFormats: ["metadata"], linkTargets: ["purchase", "supplier", "product_passport", "item_master"], module: "purchase" },
    { reportType: "invoice_review_summary", label: "Invoice review summary", sourceFormKey: "invoice_upload", sourceRecordType: "purchase_entry", outputFormats: ["pdf", "metadata"], linkTargets: ["purchase", "supplier"], module: "purchase" },
    { reportType: "line_classification_report", label: "Line classification report", sourceFormKey: "invoice_upload", sourceRecordType: "purchase_entry", outputFormats: ["csv", "metadata"], linkTargets: ["purchase", "item_master", "product_passport"], module: "purchase" },
    { reportType: "tax_and_charge_summary", label: "Tax and charge summary", sourceFormKey: "invoice_upload", sourceRecordType: "purchase_entry", outputFormats: ["pdf", "csv", "metadata"], linkTargets: ["purchase", "supplier"], module: "purchase" },
    { reportType: "unresolved_line_report", label: "Unresolved line report", sourceFormKey: "invoice_upload", sourceRecordType: "purchase_entry", outputFormats: ["csv", "metadata"], linkTargets: ["purchase", "item_master"], module: "purchase" },
  ],
  purchase_entry: [
    { reportType: "purchase_entry_report", label: "Purchase entry report", sourceFormKey: "purchase_entry", sourceRecordType: "purchase_entry", outputFormats: ["pdf", "metadata"], linkTargets: ["purchase", "supplier"], module: "purchase" },
    { reportType: "purchase_register_entry", label: "Purchase register entry", sourceFormKey: "purchase_entry", sourceRecordType: "purchase_entry", outputFormats: ["csv", "xlsx", "metadata"], linkTargets: ["purchase"], module: "purchase" },
    { reportType: "purchase_tax_summary", label: "Tax summary", sourceFormKey: "purchase_entry", sourceRecordType: "purchase_entry", outputFormats: ["pdf", "csv", "metadata"], linkTargets: ["purchase", "supplier"], module: "purchase" },
    { reportType: "stock_inward_summary", label: "Stock inward summary", sourceFormKey: "purchase_entry", sourceRecordType: "purchase_entry", outputFormats: ["pdf", "metadata"], linkTargets: ["purchase", "item_master", "product_passport"], module: "purchase" },
  ],
  purchase_return: [
    { reportType: "purchase_return_note", label: "Purchase return note", sourceFormKey: "purchase_return", sourceRecordType: "purchase_return", outputFormats: ["pdf", "metadata"], linkTargets: ["purchase", "supplier", "product_passport"], module: "purchase" },
    { reportType: "purchase_return_stock_adjustment", label: "Stock adjustment summary", sourceFormKey: "purchase_return", sourceRecordType: "purchase_return", outputFormats: ["csv", "metadata"], linkTargets: ["purchase", "item_master", "product_passport"], module: "purchase" },
    { reportType: "purchase_return_tax_adjustment", label: "Tax adjustment summary", sourceFormKey: "purchase_return", sourceRecordType: "purchase_return", outputFormats: ["pdf", "csv", "metadata"], linkTargets: ["purchase", "supplier"], module: "purchase" },
  ],
  job_issue: [
    { reportType: "job_issue_slip", label: "Job Issue slip", sourceFormKey: "job_issue", sourceRecordType: "job_issue", outputFormats: ["pdf", "metadata"], linkTargets: ["production", "product_passport"], module: "production" },
    { reportType: "material_issue_report", label: "Material issue report", sourceFormKey: "job_issue", sourceRecordType: "job_issue", outputFormats: ["csv", "metadata"], linkTargets: ["production", "item_master", "product_passport"], module: "production" },
    { reportType: "external_worker_assignment", label: "External-worker assignment details", sourceFormKey: "job_issue", sourceRecordType: "job_issue", outputFormats: ["pdf", "metadata"], linkTargets: ["production"], module: "production" },
  ],
  job_receive: [
    { reportType: "job_receive_note", label: "Job Receive note", sourceFormKey: "job_receive", sourceRecordType: "job_receive", outputFormats: ["pdf", "metadata"], linkTargets: ["production", "product_passport"], module: "production" },
    { reportType: "material_consumption_reconciliation", label: "Material consumption reconciliation", sourceFormKey: "job_receive", sourceRecordType: "job_receive", outputFormats: ["csv", "xlsx", "metadata"], linkTargets: ["production", "item_master", "product_passport"], module: "production" },
    { reportType: "worker_rate_record", label: "External-worker rate record", sourceFormKey: "job_receive", sourceRecordType: "job_receive", outputFormats: ["pdf", "metadata"], linkTargets: ["production"], module: "production" },
    { reportType: "further_work_summary", label: "Further-work summary", sourceFormKey: "job_receive", sourceRecordType: "job_receive", outputFormats: ["metadata"], linkTargets: ["production", "product_passport"], module: "production" },
  ],
  godown_transfer: [
    { reportType: "godown_transfer_note", label: "Godown Transfer note", sourceFormKey: "godown_transfer", sourceRecordType: "inventory_movement", outputFormats: ["pdf", "metadata"], linkTargets: ["production", "item_master", "product_passport"], module: "production" },
    { reportType: "quantity_transfer_report", label: "Quantity transfer report", sourceFormKey: "godown_transfer", sourceRecordType: "inventory_movement", outputFormats: ["csv", "metadata"], linkTargets: ["production", "item_master", "product_passport"], module: "production" },
  ],
  sales_invoice: [
    { reportType: "sales_invoice", label: "Sales invoice", sourceFormKey: "sales_invoice", sourceRecordType: "sale_entry", outputFormats: ["pdf", "metadata"], linkTargets: ["sales", "customer", "product_passport"], module: "sales" },
    { reportType: "sales_register_entry", label: "Sales register entry", sourceFormKey: "sales_invoice", sourceRecordType: "sale_entry", outputFormats: ["csv", "xlsx", "metadata"], linkTargets: ["sales"], module: "sales" },
    { reportType: "sales_stock_out_summary", label: "Stock-out summary", sourceFormKey: "sales_invoice", sourceRecordType: "sale_entry", outputFormats: ["csv", "metadata"], linkTargets: ["sales", "product_passport"], module: "sales" },
  ],
  sales_return: [
    { reportType: "sales_return_note", label: "Sales-return note", sourceFormKey: "sales_return", sourceRecordType: "sales_return", outputFormats: ["pdf", "metadata"], linkTargets: ["sales", "customer", "product_passport"], module: "sales" },
    { reportType: "sales_return_stock_summary", label: "Stock-return summary", sourceFormKey: "sales_return", sourceRecordType: "sales_return", outputFormats: ["csv", "metadata"], linkTargets: ["sales", "product_passport"], module: "sales" },
    { reportType: "sales_return_tax_adjustment", label: "Tax adjustment summary", sourceFormKey: "sales_return", sourceRecordType: "sales_return", outputFormats: ["pdf", "csv", "metadata"], linkTargets: ["sales", "customer"], module: "sales" },
  ],
  tax_return: [
    { reportType: "tax_return_summary", label: "Tax-return summary", sourceFormKey: "tax_return", sourceRecordType: "tax_return_preparation", outputFormats: ["pdf", "metadata"], linkTargets: ["sales", "purchase"], module: "sales" },
    { reportType: "reporting_period_transaction_summary", label: "Reporting-period transaction summary", sourceFormKey: "tax_return", sourceRecordType: "tax_return_preparation", outputFormats: ["csv", "xlsx", "metadata"], linkTargets: ["sales", "purchase"], module: "sales" },
    { reportType: "purchase_tax_report", label: "Purchase-tax report", sourceFormKey: "tax_return", sourceRecordType: "tax_return_preparation", outputFormats: ["csv", "metadata"], linkTargets: ["purchase"], module: "sales" },
    { reportType: "sales_tax_report", label: "Sales-tax report", sourceFormKey: "tax_return", sourceRecordType: "tax_return_preparation", outputFormats: ["csv", "metadata"], linkTargets: ["sales"], module: "sales" },
    { reportType: "input_output_tax_reconciliation", label: "Input/output tax reconciliation foundation", sourceFormKey: "tax_return", sourceRecordType: "tax_return_preparation", outputFormats: ["xlsx", "metadata"], linkTargets: ["sales", "purchase"], module: "sales" },
  ],
};

export const reportDefinitions = Object.values(REPORT_REGISTRY).flat();

export function getReportDefinitionsForForm(formKey: WorkerOperationalFormKey) {
  return REPORT_REGISTRY[formKey] || [];
}
