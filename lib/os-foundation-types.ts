/** Connective OS foundation types — aligned with future DB schema. */

export type OperationalEventType =
  | "product_created"
  | "invoice_uploaded"
  | "invoice_confirmed"
  | "invoice_line_linked"
  | "invoice_charge_recorded"
  | "product_created_from_invoice"
  | "supplier_item_code_mapped"
  | "business_code_generated"
  | "barcode_printed"
  | "label_printed"
  | "sent_to_production"
  | "job_issue_created"
  | "job_received"
  | "qc_passed"
  | "qc_failed"
  | "rate_quoted"
  | "rate_approved"
  | "correction_created"
  | "location_moved"
  | "marked_ready_for_sale"
  | "catalogue_photo_added"
  | "catalogue_photo_approved"
  | "added_to_cart"
  | "customer_shown"
  | "customer_liked"
  | "customer_rejected"
  | "checkout_started"
  | "sold"
  | "returned"
  | "alteration_requested"
  | "payment_due"
  | "payment_made"
  | "task_assigned"
  | "task_completed"
  | "owner_note_added"
  | string;

export type OperationalLinkedRecords = {
  linked_item_master_id?: string | null;
  linked_product_passport_id?: string | null;
  linked_product_version_id?: string | null;
  linked_person_profile_id?: string | null;
  linked_customer_passport_id?: string | null;
  linked_supplier_id?: string | null;
  linked_invoice_id?: string | null;
  linked_invoice_line_id?: string | null;
  linked_job_issue_id?: string | null;
  linked_job_issue_line_id?: string | null;
  linked_inventory_movement_id?: string | null;
  linked_cart_id?: string | null;
  linked_sale_id?: string | null;
  linked_task_id?: string | null;
};

export type OperationalEvent = {
  id: string;
  business_id: string;
  event_type: OperationalEventType;
  linked_item_master_id?: string | null;
  title: string;
  description?: string | null;
  linked_product_passport_id?: string | null;
  linked_product_version_id?: string | null;
  linked_person_profile_id?: string | null;
  linked_customer_passport_id?: string | null;
  linked_supplier_id?: string | null;
  linked_invoice_id?: string | null;
  linked_invoice_line_id?: string | null;
  linked_job_issue_id?: string | null;
  linked_job_issue_line_id?: string | null;
  linked_inventory_movement_id?: string | null;
  linked_cart_id?: string | null;
  linked_sale_id?: string | null;
  linked_task_id?: string | null;
  created_by_user_id?: string | null;
  assigned_user_id?: string | null;
  assigned_role?: string | null;
  before_state?: Record<string, unknown> | null;
  after_state?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
  created_at: string;
  source?: string | null;
};

export type ResponsibilityConfidence = "definite" | "inferred" | "unknown";

export type ProductCurrentResponsibility = {
  current_holder_profile_id?: string | null;
  current_holder_name?: string | null;
  current_owner_role?: string | null;
  current_responsibility_label: string;
  responsibility_reason: string;
  linked_record_type?: string | null;
  linked_record_id?: string | null;
  since_date?: string | null;
  due_date?: string | null;
  is_overdue: boolean;
  confidence: ResponsibilityConfidence;
};

export type ProductNextActionType =
  | "complete_code"
  | "print_label"
  | "send_production"
  | "receive_work"
  | "approve_rate"
  | "add_catalogue_photo"
  | "move_display"
  | "add_to_cart"
  | "checkout"
  | "process_return"
  | "resolve_qc"
  | "map_supplier_code"
  | "assign_location"
  | "review_invoice"
  | "review_sale"
  | "other";

export type ProductNextAction = {
  next_action_label: string;
  next_action_type: ProductNextActionType;
  next_action_owner_user_id?: string | null;
  next_action_owner_role?: string | null;
  next_action_due_date?: string | null;
  next_action_href: string;
  next_action_tab?: string | null;
  next_action_milestone?: string | null;
  disabled_reason?: string | null;
};

export type OwnerAttentionSeverity = "low" | "normal" | "high" | "urgent";
export type OwnerAttentionStatus = "open" | "resolved" | "dismissed";

export type OwnerAttentionReason =
  | "business_code_incomplete"
  | "barcode_not_printed"
  | "label_missing"
  | "location_missing"
  | "invoice_line_unmapped"
  | "supplier_item_code_unmapped"
  | "production_overdue"
  | "qc_pending"
  | "qc_failed"
  | "rate_pending_approval"
  | "payment_due"
  | "catalogue_photo_missing"
  | "visual_fingerprint_incomplete"
  | "discount_approval_requested"
  | "in_cart_too_long"
  | "return_pending"
  | "alteration_pending"
  | "missing_documents"
  | "blocked_task";

export type OwnerAttentionItem = {
  id: string;
  business_id: string;
  reason: OwnerAttentionReason;
  severity: OwnerAttentionSeverity;
  label: string;
  linked_product_passport_id?: string | null;
  linked_person_profile_id?: string | null;
  linked_customer_passport_id?: string | null;
  linked_invoice_id?: string | null;
  linked_job_issue_id?: string | null;
  linked_cart_id?: string | null;
  assigned_user_id?: string | null;
  assigned_role?: string | null;
  status: OwnerAttentionStatus;
  created_at: string;
  resolved_at?: string | null;
  metadata?: Record<string, unknown> | null;
};

export type FieldProvenanceSourceType =
  | "manual_entry"
  | "invoice_reader"
  | "supplier_invoice"
  | "job_issue"
  | "job_receive"
  | "scan"
  | "barcode_print"
  | "visual_fingerprint"
  | "sales_cart"
  | "checkout"
  | "owner_approval"
  | "import";

export type FieldProvenance = {
  id: string;
  business_id: string;
  entity_type: string;
  entity_id: string;
  field_name: string;
  value_snapshot: string;
  source_type: FieldProvenanceSourceType;
  source_record_id?: string | null;
  created_by_user_id?: string | null;
  approved_by_user_id?: string | null;
  created_at: string;
  approved_at?: string | null;
};

export type EvidenceType =
  | "supplier_invoice"
  | "intake_photo"
  | "job_issue_slip"
  | "job_receive_photo"
  | "qc_photo"
  | "barcode_label"
  | "catalogue_photo"
  | "catalogue_candidate"
  | "return_photo"
  | "alteration_photo"
  | "payment_receipt"
  | "identity_document"
  | "other";

export type EvidenceApprovalStatus = "pending" | "approved" | "rejected";

export type EvidenceFile = {
  id: string;
  business_id: string;
  file_url: string;
  file_name?: string | null;
  file_type?: string | null;
  mime_type?: string | null;
  linked_record_type: string;
  linked_record_id: string;
  linked_product_passport_id?: string | null;
  uploaded_by_user_id?: string | null;
  uploaded_at: string;
  evidence_type: EvidenceType;
  approval_status: EvidenceApprovalStatus;
  approved_by_user_id?: string | null;
  approved_at?: string | null;
  customer_visible: boolean;
  notes?: string | null;
};

export type FinancialRecordType =
  | "supplier_invoice"
  | "worker_rate"
  | "sale"
  | "discount"
  | "refund"
  | "payment";

export type FinancialRecordStatus =
  | "draft"
  | "pending_approval"
  | "approved"
  | "due"
  | "partially_paid"
  | "paid"
  | "cancelled";

export type FinancialRecord = {
  id: string;
  business_id: string;
  record_type: FinancialRecordType;
  linked_product_passport_id?: string | null;
  linked_person_profile_id?: string | null;
  linked_supplier_id?: string | null;
  linked_invoice_id?: string | null;
  linked_job_issue_id?: string | null;
  linked_sale_id?: string | null;
  quoted_amount?: number | null;
  agreed_amount?: number | null;
  approved_amount?: number | null;
  final_amount?: number | null;
  currency: string;
  status: FinancialRecordStatus;
  approved_by_user_id?: string | null;
  created_by_user_id?: string | null;
  due_date?: string | null;
  paid_at?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
};

export type CustomerInteractionReason =
  | "too_expensive"
  | "colour_not_right"
  | "too_heavy"
  | "liked_fabric"
  | "liked_work"
  | "wanted_lighter_colour"
  | "wanted_similar_but_cheaper"
  | "wanted_more_bridal"
  | "wanted_less_work"
  | "budget_match"
  | "occasion_match"
  | string;

export type TrackingRole =
  | "owner"
  | "admin"
  | "manager"
  | "purchase"
  | "production"
  | "warehouse"
  | "sales"
  | "designer"
  | "karigar"
  | "viewer"
  | string;

export type ProductTrackingState = {
  product_passport_id: string;
  business_product_code?: string | null;
  supplier_item_code?: string | null;
  product_name: string;
  current_version?: {
    id: string;
    version_number: number;
    version_label?: string | null;
    stage: string;
    quantity: number;
    unit: string;
    available_quantity?: number | null;
    reserved_quantity?: number | null;
    issued_quantity?: number | null;
    received_quantity?: number | null;
    rejected_quantity?: number | null;
    sold_quantity?: number | null;
  } | null;
  lifecycle_stage: string;
  current_major_tab: string;
  current_milestone: string;
  current_location?: string | null;
  current_holder_profile_id?: string | null;
  current_holder_name?: string | null;
  current_responsibility_label: string;
  responsibility_reason: string;
  linked_record_type?: string | null;
  linked_record_id?: string | null;
  due_date?: string | null;
  age_label?: string | null;
  next_action: ProductNextAction;
  owner_attention_items: OwnerAttentionItem[];
  is_overdue: boolean;
  last_event?: OperationalEvent | null;
  last_updated?: string | null;
  visible_fields_for_role: string[];
};
