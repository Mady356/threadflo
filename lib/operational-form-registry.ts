import type { AppRole } from "@/lib/auth-types";
import type { FunctionKey } from "@/lib/function-access";
import type { WorkModule } from "@/lib/work-items";

export type OperationalFormKey =
  | "invoice_upload"
  | "purchase_entry"
  | "supplier_invoice_upload"
  | "invoice_review"
  | "supplier_item_mapping"
  | "product_intake"
  | "purchase_return"
  | "barcode_printing"
  | "inward_stock"
  | "godown_transfer"
  | "branch_transfer"
  | "physical_stock_verification"
  | "opening_stock"
  | "closing_stock"
  | "stock_adjustment"
  | "job_issue"
  | "assign_external_worker"
  | "print_issue_slip"
  | "job_receive"
  | "qc_check"
  | "correction_rework"
  | "consume_material"
  | "upload_job_photo"
  | "finished_good_creation"
  | "add_to_cart"
  | "checkout"
  | "sales_invoice"
  | "sales_return"
  | "tax_return"
  | "alteration_entry"
  | "item_master_edit"
  | "item_reorder";

export type OperationalFormDefinition = {
  form_key: OperationalFormKey;
  label: string;
  description: string;
  module: WorkModule;
  href: string;
  allowed_functions: FunctionKey[];
  allowed_roles: AppRole[];
  primary_record_type: string;
  linked_record_types: string[];
  submit_handler: string;
  creates_operational_event_type: string;
  analytics_mapping: string[];
  next_workflow_rule?: string | null;
  required_payload_fields?: string[];
};

export const OPERATIONAL_FORM_REGISTRY: Record<OperationalFormKey, OperationalFormDefinition> = {
  invoice_upload: {
    form_key: "invoice_upload", label: "Supplier Invoice Upload", description: "Upload a supplier invoice, extract lines, and prepare purchase review.", module: "purchase", href: "/my-work?form=invoice_upload",
    allowed_functions: ["purchase_entry"], allowed_roles: ["owner", "admin", "manager", "purchase"], primary_record_type: "purchase_entry",
    linked_record_types: ["purchase_line_item", "supplier_document", "item_master", "product_passport", "generated_report"], submit_handler: "createPurchaseEntryFromInvoice",
    creates_operational_event_type: "supplier_invoice_uploaded", analytics_mapping: ["purchase_ledger", "item_master", "product_ledger"], next_workflow_rule: "review_invoice_mapping", required_payload_fields: ["supplier_id"],
  },
  purchase_entry: {
    form_key: "purchase_entry", label: "Purchase Entry", description: "Attach a supplier invoice or fill purchase lines manually against existing Master products.", module: "purchase", href: "/purchase?tab=purchases",
    allowed_functions: ["purchase_entry"], allowed_roles: ["owner", "admin", "manager", "purchase"], primary_record_type: "purchase_entry",
    linked_record_types: ["purchase_line_item", "item_master", "product_passport", "inventory_movement"], submit_handler: "createPurchaseEntryFromInvoice",
    creates_operational_event_type: "purchase_entry_submitted", analytics_mapping: ["purchase_ledger", "item_master", "product_ledger"], next_workflow_rule: "assign_barcode_inward", required_payload_fields: ["supplier_id", "lines"],
  },
  invoice_review: {
    form_key: "invoice_review", label: "Invoice Review", description: "Review and confirm supplier invoice mapping.", module: "purchase", href: "/purchase?tab=purchases",
    allowed_functions: ["invoice_review"], allowed_roles: ["owner", "admin", "manager", "purchase"], primary_record_type: "purchase_entry",
    linked_record_types: ["purchase_line_item", "item_master", "product_passport"], submit_handler: "confirmPurchase",
    creates_operational_event_type: "invoice_reviewed", analytics_mapping: ["purchase_ledger", "item_master"], next_workflow_rule: "assign_unmapped_lines", required_payload_fields: ["purchase_id"],
  },
  supplier_invoice_upload: {
    form_key: "supplier_invoice_upload", label: "Supplier Invoice Upload", description: "Upload an invoice and begin review/mapping.", module: "purchase", href: "/purchase?invoice=upload",
    allowed_functions: ["purchase_entry"], allowed_roles: ["owner", "admin", "manager", "purchase"], primary_record_type: "purchase_entry",
    linked_record_types: ["purchase_line_item", "supplier_document", "product_passport"], submit_handler: "createPurchaseEntryFromInvoice",
    creates_operational_event_type: "supplier_invoice_uploaded", analytics_mapping: ["purchase_ledger", "item_master", "product_ledger"], next_workflow_rule: "review_invoice_mapping", required_payload_fields: ["supplier_id"],
  },
  supplier_item_mapping: {
    form_key: "supplier_item_mapping", label: "Supplier Item Mapping", description: "Map supplier item codes to Item Master records and traceable item details.", module: "purchase", href: "/master?tab=items",
    allowed_functions: ["invoice_review"], allowed_roles: ["owner", "admin", "manager", "purchase"], primary_record_type: "purchase_line_item",
    linked_record_types: ["item_master", "product_passport", "supplier_document"], submit_handler: "confirmPurchase",
    creates_operational_event_type: "supplier_item_mapped", analytics_mapping: ["purchase_ledger", "item_master", "product_ledger"], next_workflow_rule: "print_label_after_mapping", required_payload_fields: ["purchase_line_item_id"],
  },
  product_intake: {
    form_key: "product_intake", label: "Product Intake", description: "Create an inward traceable item from an Item Master record or intake photo.", module: "purchase", href: "/master?tab=items",
    allowed_functions: ["item_master_create"], allowed_roles: ["owner", "admin", "manager", "purchase", "inventory"], primary_record_type: "product_passport",
    linked_record_types: ["item_master", "product_version", "inventory_movement"], submit_handler: "createInwardProduct",
    creates_operational_event_type: "product_intake_created", analytics_mapping: ["item_master", "inventory_ledger", "product_ledger"], next_workflow_rule: "print_label_after_intake", required_payload_fields: ["title", "quantity", "location_id"],
  },
  purchase_return: {
    form_key: "purchase_return", label: "Purchase Return", description: "Return purchase stock to supplier with linked stock movement.", module: "purchase", href: "/purchase?tab=returns",
    allowed_functions: ["purchase_entry"], allowed_roles: ["owner", "admin", "manager", "purchase"], primary_record_type: "purchase_return",
    linked_record_types: ["product_passport", "purchase_entry", "inventory_movement"], submit_handler: "createPurchaseReturnEntry",
    creates_operational_event_type: "purchase_return_created", analytics_mapping: ["purchase_ledger", "inventory_ledger", "product_ledger"], next_workflow_rule: null, required_payload_fields: ["purchase_id", "quantity"],
  },
  barcode_printing: {
    form_key: "barcode_printing", label: "Barcode Printing", description: "Print a traceable label for a physical product.", module: "inventory", href: "/inventory",
    allowed_functions: ["barcode_printing"], allowed_roles: ["owner", "admin", "manager", "purchase", "production", "inventory"], primary_record_type: "barcode_label",
    linked_record_types: ["product_passport", "item_master"], submit_handler: "recordBarcodePrinted",
    creates_operational_event_type: "barcode_printed", analytics_mapping: ["product_ledger", "inventory_ledger"], next_workflow_rule: "compute_after_label", required_payload_fields: ["product_id"],
  },
  inward_stock: {
    form_key: "inward_stock", label: "Inward Stock", description: "Record stock received into a controlled location.", module: "inventory", href: "/inventory?view=item-master",
    allowed_functions: ["inward_stock"], allowed_roles: ["owner", "admin", "manager", "purchase", "inventory"], primary_record_type: "inventory_movement",
    linked_record_types: ["product_passport", "item_master", "inventory_unit"], submit_handler: "createInwardProduct",
    creates_operational_event_type: "stock_inward_created", analytics_mapping: ["inventory_ledger", "product_ledger"], next_workflow_rule: "verify_location", required_payload_fields: ["item_code", "quantity", "location_id"],
  },
  godown_transfer: {
    form_key: "godown_transfer", label: "Godown Transfer", description: "Move stock between controlled locations.", module: "inventory", href: "/production/godown-transfer",
    allowed_functions: ["godown_transfer"], allowed_roles: ["owner", "admin", "manager", "purchase", "production", "inventory"], primary_record_type: "inventory_movement",
    linked_record_types: ["product_passport", "item_master"], submit_handler: "createGodownTransferEntry",
    creates_operational_event_type: "godown_transfer_created", analytics_mapping: ["inventory_ledger", "product_ledger"], next_workflow_rule: null, required_payload_fields: ["item_code", "to_location_id", "quantity"],
  },
  branch_transfer: {
    form_key: "branch_transfer", label: "Branch Transfer", description: "Move stock between business entities or branches.", module: "inventory", href: "/inventory?view=movements",
    allowed_functions: ["godown_transfer"], allowed_roles: ["owner", "admin", "manager", "inventory"], primary_record_type: "inventory_movement",
    linked_record_types: ["product_passport", "inventory_unit"], submit_handler: "createGodownTransferEntry",
    creates_operational_event_type: "branch_transfer_created", analytics_mapping: ["inventory_ledger", "product_ledger"], next_workflow_rule: null, required_payload_fields: ["item_code", "to_location_id", "quantity"],
  },
  physical_stock_verification: {
    form_key: "physical_stock_verification", label: "Physical Stock Verification", description: "Verify counted stock against system stock.", module: "inventory", href: "/inventory?view=movements",
    allowed_functions: ["stock_verification"], allowed_roles: ["owner", "admin", "manager", "inventory"], primary_record_type: "inventory_movement",
    linked_record_types: ["product_passport", "inventory_unit"], submit_handler: "createGodownTransferEntry",
    creates_operational_event_type: "stock_verified", analytics_mapping: ["inventory_ledger"], next_workflow_rule: null, required_payload_fields: ["item_code", "quantity"],
  },
  opening_stock: {
    form_key: "opening_stock", label: "Opening Stock", description: "Create opening stock for an existing item.", module: "inventory", href: "/inventory?view=item-master",
    allowed_functions: ["inward_stock"], allowed_roles: ["owner", "admin", "manager", "inventory"], primary_record_type: "inventory_movement",
    linked_record_types: ["item_master", "product_passport"], submit_handler: "createInwardProduct",
    creates_operational_event_type: "opening_stock_created", analytics_mapping: ["inventory_ledger", "item_master"], next_workflow_rule: "print_label_after_intake", required_payload_fields: ["item_master_id", "quantity", "location_id"],
  },
  closing_stock: {
    form_key: "closing_stock", label: "Closing Stock", description: "Review and adjust end-of-period stock.", module: "inventory", href: "/inventory?view=movements",
    allowed_functions: ["stock_verification"], allowed_roles: ["owner", "admin", "manager", "inventory"], primary_record_type: "inventory_movement",
    linked_record_types: ["inventory_unit", "product_passport"], submit_handler: "createGodownTransferEntry",
    creates_operational_event_type: "closing_stock_reviewed", analytics_mapping: ["inventory_ledger"], next_workflow_rule: null, required_payload_fields: ["item_code"],
  },
  stock_adjustment: {
    form_key: "stock_adjustment", label: "Stock Adjustment", description: "Record a controlled quantity correction.", module: "inventory", href: "/inventory?view=movements",
    allowed_functions: ["stock_verification"], allowed_roles: ["owner", "admin", "manager", "inventory"], primary_record_type: "inventory_movement",
    linked_record_types: ["inventory_unit", "product_passport"], submit_handler: "createGodownTransferEntry",
    creates_operational_event_type: "stock_adjustment_created", analytics_mapping: ["inventory_ledger", "product_ledger"], next_workflow_rule: null, required_payload_fields: ["item_code", "quantity", "reason"],
  },
  job_issue: {
    form_key: "job_issue", label: "Job Issue", description: "Issue one or more products to production work.", module: "production", href: "/production/job-issue",
    allowed_functions: ["job_issue"], allowed_roles: ["owner", "admin", "manager", "purchase", "production"], primary_record_type: "job_issue",
    linked_record_types: ["job_issue_line", "product_passport", "person_profile", "inventory_movement"], submit_handler: "createJobIssueEntry",
    creates_operational_event_type: "job_issue_created", analytics_mapping: ["production_ledger", "product_ledger", "person_passport"], next_workflow_rule: "assign_receive_work", required_payload_fields: ["party_id", "lines"],
  },
  assign_external_worker: {
    form_key: "assign_external_worker", label: "Assign External Worker", description: "Choose the karigar, tailor, dyer, finisher, or jobber for work.", module: "production", href: "/production/job-issue",
    allowed_functions: ["job_issue"], allowed_roles: ["owner", "admin", "manager", "production"], primary_record_type: "job_issue",
    linked_record_types: ["person_profile", "external_party", "product_passport"], submit_handler: "createJobIssueEntry",
    creates_operational_event_type: "external_worker_assigned", analytics_mapping: ["production_ledger", "person_passport"], next_workflow_rule: "issue_slip_created", required_payload_fields: ["party_id"],
  },
  print_issue_slip: {
    form_key: "print_issue_slip", label: "Print / Share Issue Slip", description: "Open a real issue slip for printing or sharing.", module: "production", href: "/production/job-issue",
    allowed_functions: ["job_issue"], allowed_roles: ["owner", "admin", "manager", "production"], primary_record_type: "job_issue",
    linked_record_types: ["job_issue_line", "product_passport"], submit_handler: "createJobIssueEntry",
    creates_operational_event_type: "issue_slip_printed", analytics_mapping: ["production_ledger"], next_workflow_rule: null, required_payload_fields: ["job_issue_id"],
  },
  job_receive: {
    form_key: "job_receive", label: "Job Receive", description: "Receive issued work and record the resulting product version.", module: "production", href: "/production/job-receive",
    allowed_functions: ["job_receive"], allowed_roles: ["owner", "admin", "manager", "production"], primary_record_type: "job_receive",
    linked_record_types: ["job_issue", "product_passport", "product_version", "inventory_movement"], submit_handler: "createJobReceiveEntry",
    creates_operational_event_type: "job_received", analytics_mapping: ["production_ledger", "product_ledger", "person_passport"], next_workflow_rule: "assign_qc", required_payload_fields: ["issue_slip_id"],
  },
  qc_check: {
    form_key: "qc_check", label: "QC Check", description: "Record a production quality decision.", module: "production", href: "/production/qc-correction",
    allowed_functions: ["qc_check"], allowed_roles: ["owner", "admin", "manager", "production"], primary_record_type: "qc_record",
    linked_record_types: ["product_passport", "job_issue", "product_media"], submit_handler: "logQC",
    creates_operational_event_type: "qc_checked", analytics_mapping: ["production_ledger", "product_ledger", "person_passport"], next_workflow_rule: "route_qc_result", required_payload_fields: ["job_id"],
  },
  correction_rework: {
    form_key: "correction_rework", label: "Correction / Rework", description: "Create correction work from a QC issue.", module: "production", href: "/production/qc-correction",
    allowed_functions: ["qc_check"], allowed_roles: ["owner", "admin", "manager", "production"], primary_record_type: "qc_record",
    linked_record_types: ["product_passport", "job_issue"], submit_handler: "logQC",
    creates_operational_event_type: "correction_created", analytics_mapping: ["production_ledger", "product_ledger"], next_workflow_rule: "issue_correction_work", required_payload_fields: ["product_id", "issue_type"],
  },
  consume_material: {
    form_key: "consume_material", label: "Consume Material", description: "Record material consumption for production work.", module: "production", href: "/production/job-receive",
    allowed_functions: ["job_receive"], allowed_roles: ["owner", "admin", "manager", "production"], primary_record_type: "production_output_input",
    linked_record_types: ["job_receive", "product_passport", "inventory_movement"], submit_handler: "createJobReceiveEntry",
    creates_operational_event_type: "material_consumed", analytics_mapping: ["production_ledger", "inventory_ledger"], next_workflow_rule: "qc_after_receive", required_payload_fields: ["issue_slip_id", "consumed_items"],
  },
  upload_job_photo: {
    form_key: "upload_job_photo", label: "Upload Job Photo", description: "Attach job issue, receive, or QC evidence photo.", module: "production", href: "/production/job-receive",
    allowed_functions: ["upload_work_photo"], allowed_roles: ["owner", "admin", "manager", "production"], primary_record_type: "product_media",
    linked_record_types: ["product_passport", "job_issue", "job_receive"], submit_handler: "createJobReceiveEntry",
    creates_operational_event_type: "job_photo_uploaded", analytics_mapping: ["production_ledger", "product_ledger"], next_workflow_rule: null, required_payload_fields: ["product_id", "media"],
  },
  finished_good_creation: {
    form_key: "finished_good_creation", label: "Finished Good Creation", description: "Tag a finished item and make it available for Sales.", module: "production", href: "/production/finished-goods-tagging",
    allowed_functions: ["job_receive"], allowed_roles: ["owner", "admin", "manager", "production"], primary_record_type: "finished_goods_tag",
    linked_record_types: ["product_passport", "product_version", "inventory_unit"], submit_handler: "createFinishedGoodsTagging",
    creates_operational_event_type: "finished_good_created", analytics_mapping: ["production_ledger", "product_ledger", "sales_ledger"], next_workflow_rule: "catalogue_photo_after_finish", required_payload_fields: ["product_id", "selling_price"],
  },
  add_to_cart: {
    form_key: "add_to_cart", label: "Add to Cart", description: "Add a sellable product to an active customer cart.", module: "sales", href: "/sales?view=browse",
    allowed_functions: ["add_to_cart"], allowed_roles: ["owner", "admin", "manager", "sales"], primary_record_type: "customer_cart_item",
    linked_record_types: ["product_passport", "customer_passport", "customer_interaction"], submit_handler: "addProductToCustomerCart",
    creates_operational_event_type: "added_to_cart", analytics_mapping: ["sales_ledger", "product_ledger", "customer_passport"], next_workflow_rule: null, required_payload_fields: ["customer_passport_id", "product_id"],
  },
  checkout: {
    form_key: "checkout", label: "Sales Invoice / Checkout", description: "Complete a sale from the active cart.", module: "sales", href: "/sales?view=cart",
    allowed_functions: ["checkout"], allowed_roles: ["owner", "admin", "manager", "sales"], primary_record_type: "sale_entry",
    linked_record_types: ["sale_line", "product_passport", "customer_passport", "inventory_movement"], submit_handler: "createSaleEntry",
    creates_operational_event_type: "checkout_completed", analytics_mapping: ["sales_ledger", "product_ledger", "customer_passport"], next_workflow_rule: "assign_after_sales", required_payload_fields: ["lines"],
  },
  sales_invoice: {
    form_key: "sales_invoice", label: "Sales Invoice", description: "Create a real sales invoice and stock-out transaction.", module: "sales", href: "/my-work?form=sales_invoice",
    allowed_functions: ["checkout"], allowed_roles: ["owner", "admin", "manager", "sales"], primary_record_type: "sale_entry",
    linked_record_types: ["sale_line", "product_passport", "customer_passport", "inventory_movement", "generated_report"], submit_handler: "createSaleEntry",
    creates_operational_event_type: "checkout_completed", analytics_mapping: ["sales_ledger", "product_ledger", "customer_passport"], next_workflow_rule: "sales_return_if_returned", required_payload_fields: ["lines"],
  },
  sales_return: {
    form_key: "sales_return", label: "Sales Return", description: "Record a returned sold product and restore inventory status.", module: "sales", href: "/sales/sales-returns",
    allowed_functions: ["return_request"], allowed_roles: ["owner", "admin", "manager", "sales"], primary_record_type: "sales_return",
    linked_record_types: ["sale_entry", "product_passport", "inventory_movement"], submit_handler: "createSalesReturnEntry",
    creates_operational_event_type: "sales_return_posted", analytics_mapping: ["sales_ledger", "inventory_ledger", "product_ledger"], next_workflow_rule: null, required_payload_fields: ["sale_id", "product_id", "reason"],
  },
  tax_return: {
    form_key: "tax_return", label: "Tax Return", description: "Prepare an internal tax-return summary from structured purchase and sales transactions.", module: "sales", href: "/my-work?form=tax_return",
    allowed_functions: ["view_analytics"], allowed_roles: ["owner", "admin", "manager"], primary_record_type: "tax_return_preparation",
    linked_record_types: ["purchase_entry", "purchase_return", "sale_entry", "sales_return", "generated_report"], submit_handler: "prepareTaxReturn",
    creates_operational_event_type: "tax_return_prepared", analytics_mapping: ["tax_summary", "purchase_ledger", "sales_ledger"], next_workflow_rule: null, required_payload_fields: ["period_start", "period_end"],
  },
  alteration_entry: {
    form_key: "alteration_entry", label: "Alteration Entry", description: "Create an alteration request linked to a sale or product.", module: "sales", href: "/sales/alterations",
    allowed_functions: ["alteration_request"], allowed_roles: ["owner", "admin", "manager", "sales"], primary_record_type: "alteration_request",
    linked_record_types: ["sale_entry", "product_passport", "customer_passport"], submit_handler: "createAlterationEntry",
    creates_operational_event_type: "alteration_created", analytics_mapping: ["sales_ledger", "product_ledger", "customer_passport"], next_workflow_rule: "assign_after_sales", required_payload_fields: ["product_id", "instructions"],
  },
  item_master_edit: {
    form_key: "item_master_edit", label: "Item Master", description: "Maintain a repeatable supplier or business item.", module: "inventory", href: "/inventory",
    allowed_functions: ["item_master_edit"], allowed_roles: ["owner", "admin", "manager", "purchase", "inventory"], primary_record_type: "item_master",
    linked_record_types: ["supplier", "product_passport"], submit_handler: "updateItemMaster",
    creates_operational_event_type: "item_master_updated", analytics_mapping: ["item_master", "inventory_ledger"], next_workflow_rule: null, required_payload_fields: ["item_master_id", "patch"],
  },
  item_reorder: {
    form_key: "item_reorder", label: "Create Reorder Task", description: "Assign a real purchase task for a known item.", module: "inventory", href: "/inventory",
    allowed_functions: ["assign_task"], allowed_roles: ["owner", "admin", "manager", "purchase"], primary_record_type: "work_item",
    linked_record_types: ["item_master", "supplier"], submit_handler: "createItemReorderRequest",
    creates_operational_event_type: "item_reorder_requested", analytics_mapping: ["item_master", "person_passport"], next_workflow_rule: null, required_payload_fields: ["item_master_id"],
  },
};

export const operationalForms = Object.values(OPERATIONAL_FORM_REGISTRY);
export const getOperationalForm = (formKey: OperationalFormKey) => OPERATIONAL_FORM_REGISTRY[formKey];
