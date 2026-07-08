import type { OperationalFormKey } from "@/lib/operational-form-registry";

export type WorkflowCategory = "purchase" | "production" | "sales";
export type WorkflowPrerequisite = { key: string; label: string; required: boolean };
export type StateChangeDefinition = { target: "product_passport" | "item_master" | "inventory" | "production" | "sales" | "customer" | "supplier" | "analytics" | "reports"; description: string };
export type NextActionRule = { when: string; targetFormKey?: WorkerOperationalFormKey; label: string; reason: string };

export type OperationalWorkflowDefinition = {
  formKey: WorkerOperationalFormKey;
  label: string;
  category: WorkflowCategory;
  prerequisites: WorkflowPrerequisite[];
  primaryRecordType: string;
  linkedRecordTypes: string[];
  eventTypes: string[];
  resultingStateChanges: StateChangeDefinition[];
  nextActionRules: NextActionRule[];
  reportTypes: string[];
  reversible: boolean;
  correctionFormKey?: WorkerOperationalFormKey;
  analyticsTargets: string[];
};

export const WORKER_OPERATIONAL_FORM_KEYS = [
  "invoice_upload",
  "purchase_entry",
  "purchase_return",
  "job_issue",
  "job_receive",
  "godown_transfer",
  "sales_invoice",
  "sales_return",
  "tax_return",
] as const satisfies readonly OperationalFormKey[];

export type WorkerOperationalFormKey = (typeof WORKER_OPERATIONAL_FORM_KEYS)[number];

export const OPERATIONAL_WORKFLOW_REGISTRY: Record<WorkerOperationalFormKey, OperationalWorkflowDefinition> = {
  invoice_upload: {
    formKey: "invoice_upload", label: "Invoice Upload", category: "purchase",
    prerequisites: [{ key: "supplier", label: "Supplier selected or matched", required: true }, { key: "invoice_document", label: "Supplier invoice document", required: true }],
    primaryRecordType: "purchase_entry", linkedRecordTypes: ["purchase_line_item", "supplier_document", "item_master", "product_passport", "inventory_movement", "generated_report"],
    eventTypes: ["supplier_invoice_uploaded", "purchase_entry_submitted", "generated_reports_created"],
    resultingStateChanges: [
      { target: "supplier", description: "Supplier identity and invoice source are linked." },
      { target: "item_master", description: "Supplier item codes are matched or prepared for review." },
      { target: "inventory", description: "Confirmed invoice lines can inward stock to a location." },
      { target: "product_passport", description: "Traceable pieces or batches are created/linked where required." },
      { target: "reports", description: "Invoice review, line classification, tax and unresolved-line reports are registered." },
      { target: "analytics", description: "Owner purchase analytics reads the same purchase and line records." },
    ],
    nextActionRules: [{ when: "invoice has confirmed stock", targetFormKey: "job_issue", label: "Job Issue", reason: "Purchased product can be sent to production." }],
    reportTypes: ["original_invoice_file", "invoice_review_summary", "line_classification_report", "tax_and_charge_summary", "unresolved_line_report"],
    reversible: true, correctionFormKey: "purchase_return", analyticsTargets: ["purchase_ledger", "item_master", "product_ledger"],
  },
  purchase_entry: {
    formKey: "purchase_entry", label: "Purchase Entry", category: "purchase",
    prerequisites: [{ key: "supplier", label: "Supplier selected", required: true }, { key: "invoice_lines", label: "At least one item line", required: true }],
    primaryRecordType: "purchase_entry", linkedRecordTypes: ["purchase_line_item", "item_master", "product_passport", "inventory_movement", "generated_report"],
    eventTypes: ["purchase_entry_submitted", "stock_inward_created", "generated_reports_created"],
    resultingStateChanges: [
      { target: "item_master", description: "Reusable item identity is created or linked without creating one master per piece." },
      { target: "inventory", description: "Purchased quantities are inwarded by item/product/location." },
      { target: "product_passport", description: "Product Passports are created only at the traceable piece/batch/finished level." },
      { target: "reports", description: "Purchase entry, register, tax and stock inward reports are registered." },
      { target: "analytics", description: "Owner purchase, inventory and product analytics use the saved canonical records." },
    ],
    nextActionRules: [{ when: "product has stock and no active job", targetFormKey: "job_issue", label: "Job Issue", reason: "Stock is available for production." }],
    reportTypes: ["purchase_entry_report", "purchase_register_entry", "purchase_tax_summary", "stock_inward_summary"],
    reversible: true, correctionFormKey: "purchase_return", analyticsTargets: ["purchase_ledger", "inventory_ledger", "product_ledger"],
  },
  purchase_return: {
    formKey: "purchase_return", label: "Purchase Return", category: "purchase",
    prerequisites: [{ key: "purchase_entry", label: "Linked purchase invoice", required: true }, { key: "returned_item", label: "Returned item/product", required: true }],
    primaryRecordType: "purchase_return", linkedRecordTypes: ["purchase_entry", "purchase_line_item", "product_passport", "inventory_movement", "generated_report"],
    eventTypes: ["purchase_return_created", "purchase_return_posted", "generated_reports_created"],
    resultingStateChanges: [
      { target: "inventory", description: "Return movement reduces or marks returned supplier stock." },
      { target: "product_passport", description: "Supplier return is recorded without altering the original purchase." },
      { target: "reports", description: "Purchase return note, stock adjustment and tax adjustment reports are registered." },
    ],
    nextActionRules: [{ when: "replacement stock is needed", targetFormKey: "invoice_upload", label: "Invoice Upload", reason: "Replacement stock can be inwarded from a new supplier document." }],
    reportTypes: ["purchase_return_note", "purchase_return_stock_adjustment", "purchase_return_tax_adjustment"],
    reversible: true, analyticsTargets: ["purchase_ledger", "inventory_ledger", "product_ledger"],
  },
  job_issue: {
    formKey: "job_issue", label: "Job Issue", category: "production",
    prerequisites: [{ key: "product_or_component", label: "Issueable product/component", required: true }, { key: "external_worker", label: "Tracked external worker selected", required: true }],
    primaryRecordType: "job_issue", linkedRecordTypes: ["job_issue_line", "product_passport", "person_profile", "inventory_movement", "generated_report"],
    eventTypes: ["job_issue_created", "job_issue_line_created", "stock_issued_to_work", "generated_reports_created"],
    resultingStateChanges: [
      { target: "production", description: "Issue slip and line items are created." },
      { target: "product_passport", description: "Product holder/status changes to in production/with worker." },
      { target: "inventory", description: "Issued material quantities and source location are recorded." },
      { target: "reports", description: "Issue slip, material issue and worker assignment reports are registered." },
    ],
    nextActionRules: [{ when: "issue slip is active", targetFormKey: "job_receive", label: "Job Receive", reason: "Issued work should be received against the same slip." }],
    reportTypes: ["job_issue_slip", "material_issue_report", "external_worker_assignment"],
    reversible: true, analyticsTargets: ["production_ledger", "product_ledger", "person_passport"],
  },
  job_receive: {
    formKey: "job_receive", label: "Job Receive", category: "production",
    prerequisites: [{ key: "job_issue", label: "Active linked Job Issue", required: true }],
    primaryRecordType: "job_receive", linkedRecordTypes: ["job_issue", "job_receive_line", "product_passport", "product_version", "inventory_movement", "generated_report"],
    eventTypes: ["job_received", "job_receive_line_created", "product_version_created", "generated_reports_created"],
    resultingStateChanges: [
      { target: "production", description: "Partial/full receive, rejected quantity, rates, QC state and further work are recorded." },
      { target: "product_passport", description: "New Product Version is created while preserving prior versions." },
      { target: "inventory", description: "Received output, unused material and wastage are reconciled." },
      { target: "reports", description: "Receive note, material reconciliation, wastage/rate and further-work reports are registered." },
    ],
    nextActionRules: [
      { when: "received work requires transfer", targetFormKey: "godown_transfer", label: "Godown Transfer", reason: "Received goods can move to the right location." },
      { when: "received work is saleable", targetFormKey: "sales_invoice", label: "Sales Invoice", reason: "Finished stock can be sold." },
    ],
    reportTypes: ["job_receive_note", "material_consumption_reconciliation", "worker_rate_record", "further_work_summary"],
    reversible: true, analyticsTargets: ["production_ledger", "product_ledger", "person_passport", "inventory_ledger"],
  },
  godown_transfer: {
    formKey: "godown_transfer", label: "Godown Transfer", category: "production",
    prerequisites: [{ key: "stock", label: "Stock/product to transfer", required: true }, { key: "destination", label: "Destination godown/location", required: true }],
    primaryRecordType: "inventory_movement", linkedRecordTypes: ["product_passport", "item_master", "inventory_unit", "generated_report"],
    eventTypes: ["godown_transfer_created", "generated_reports_created"],
    resultingStateChanges: [
      { target: "inventory", description: "Source and destination movement is recorded without silently overwriting location." },
      { target: "product_passport", description: "Current Product Passport location updates from the movement." },
      { target: "reports", description: "Transfer note and quantity transfer report are registered." },
    ],
    nextActionRules: [{ when: "product is ready for sale", targetFormKey: "sales_invoice", label: "Sales Invoice", reason: "Product can be sold after location is correct." }],
    reportTypes: ["godown_transfer_note", "quantity_transfer_report"],
    reversible: true, analyticsTargets: ["inventory_ledger", "product_ledger"],
  },
  sales_invoice: {
    formKey: "sales_invoice", label: "Sales Invoice", category: "sales",
    prerequisites: [{ key: "sellable_product", label: "Sellable in-stock product", required: true }],
    primaryRecordType: "sale_entry", linkedRecordTypes: ["sale_line", "product_passport", "customer_passport", "inventory_movement", "generated_report"],
    eventTypes: ["checkout_completed", "sale_recorded", "generated_reports_created"],
    resultingStateChanges: [
      { target: "sales", description: "Sales invoice and line items are saved." },
      { target: "inventory", description: "Sold quantities are removed from available stock." },
      { target: "product_passport", description: "Sale is recorded in the product lifecycle." },
      { target: "customer", description: "Customer Passport purchase history is updated when customer exists." },
      { target: "reports", description: "Sales invoice, register and stock-out reports are registered." },
    ],
    nextActionRules: [{ when: "customer returns product", targetFormKey: "sales_return", label: "Sales Return", reason: "Original sale can be reversed through a sales return." }],
    reportTypes: ["sales_invoice", "sales_register_entry", "sales_stock_out_summary"],
    reversible: true, correctionFormKey: "sales_return", analyticsTargets: ["sales_ledger", "product_ledger", "customer_passport"],
  },
  sales_return: {
    formKey: "sales_return", label: "Sales Return", category: "sales",
    prerequisites: [{ key: "sale_entry", label: "Linked sales invoice", required: true }, { key: "product", label: "Returned product", required: true }],
    primaryRecordType: "sales_return", linkedRecordTypes: ["sale_entry", "product_passport", "customer_passport", "inventory_movement", "generated_report"],
    eventTypes: ["sales_return_posted", "generated_reports_created"],
    resultingStateChanges: [
      { target: "sales", description: "Return is recorded without deleting the original sale." },
      { target: "inventory", description: "Returned/damaged stock status is updated." },
      { target: "product_passport", description: "Return appears in Sales lifecycle history." },
      { target: "reports", description: "Return note, stock-return and tax adjustment reports are registered." },
    ],
    nextActionRules: [{ when: "returned product is saleable", targetFormKey: "godown_transfer", label: "Godown Transfer", reason: "Returned stock can be moved to the right location." }],
    reportTypes: ["sales_return_note", "sales_return_stock_summary", "sales_return_tax_adjustment"],
    reversible: true, analyticsTargets: ["sales_ledger", "inventory_ledger", "product_ledger", "customer_passport"],
  },
  tax_return: {
    formKey: "tax_return", label: "Tax Return", category: "sales",
    prerequisites: [{ key: "period", label: "Reporting period", required: true }, { key: "transactions", label: "Structured purchase/sales transactions", required: true }],
    primaryRecordType: "tax_return_preparation", linkedRecordTypes: ["purchase_entry", "purchase_return", "sale_entry", "sales_return", "generated_report"],
    eventTypes: ["tax_return_prepared", "generated_reports_created"],
    resultingStateChanges: [
      { target: "sales", description: "Sales and return tax values are aggregated from saved records." },
      { target: "analytics", description: "Owner tax analytics reads the same purchase/sales accounting records." },
      { target: "reports", description: "Draft/prepared tax summary and transaction reports are registered." },
    ],
    nextActionRules: [],
    reportTypes: ["tax_return_summary", "reporting_period_transaction_summary", "purchase_tax_report", "sales_tax_report", "input_output_tax_reconciliation"],
    reversible: false, analyticsTargets: ["tax_summary", "purchase_ledger", "sales_ledger"],
  },
};

export function isWorkerOperationalFormKey(value: unknown): value is WorkerOperationalFormKey {
  return WORKER_OPERATIONAL_FORM_KEYS.includes(value as WorkerOperationalFormKey);
}

export function getWorkflowDefinition(formKey: OperationalFormKey | string | null | undefined) {
  const normalized = formKey === "supplier_invoice_upload" ? "invoice_upload" : formKey === "checkout" ? "sales_invoice" : formKey;
  if (!isWorkerOperationalFormKey(normalized)) return null;
  return OPERATIONAL_WORKFLOW_REGISTRY[normalized];
}

export function getWorkerWorkflowDefinitions(category?: WorkflowCategory) {
  return WORKER_OPERATIONAL_FORM_KEYS
    .map((key) => OPERATIONAL_WORKFLOW_REGISTRY[key])
    .filter((definition) => !category || definition.category === category);
}
