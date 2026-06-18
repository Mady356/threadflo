export type EntityType = "production" | "retail" | "supplier" | "customer" | "other";
export type PartyType = "supplier" | "manufacturer" | "karigar" | "tailor" | "dyer" | "finisher" | "customer" | "other";
export type MediaPurpose = "invoice" | "inward_photo" | "product_photo" | "khaka" | "job_issue" | "job_receive" | "alteration" | "customer_fitting" | "catalog" | "reference" | "other";
export type MovementType = "inward" | "transfer" | "inter_entity_sale" | "job_issue" | "job_receive" | "sale" | "return" | "alteration_send" | "alteration_receive" | "adjustment" | "write_off";
export type JobStage = "design" | "dyer" | "karigar" | "tailor" | "finishing" | "qc";
export type JobStatus = "draft" | "sent" | "acknowledged" | "in_progress" | "returned" | "correction_needed" | "completed" | "cancelled";
export type InteractionType = "shown" | "liked" | "rejected" | "asked_similar" | "wishlisted" | "shortlisted" | "removed" | "note" | "sold" | "returned";
export type ProductVersionStage = "raw_fabric" | "dyed_fabric" | "embroidered_fabric" | "stitched_garment" | "finished_good" | "ready_for_sale" | "sold" | "returned" | "correction";
export type CustomerStatus = "active" | "walk_in" | "otp_verified" | "inactive";
export type CustomerPreferenceSource = "salesperson" | "customer" | "inferred";
export type DiscountRequestStatus = "pending" | "approved" | "rejected";

export type CompanyEntity = { id: string; name: string; legal_name: string; entity_type: EntityType; gstin?: string | null; owner_user_id: string; parent_group_id?: string | null; created_at: string };
export type BusinessGroup = { id: string; name: string; business_type: string; created_at: string };
export type User = { id: string; name: string; phone: string; email: string; role: string; default_company_entity_id: string; created_at: string; external_party_id?: string | null };
export type EntityAccess = { id: string; user_id: string; company_entity_id: string; permissions: Record<string, boolean> };
export type ExternalParty = { id: string; name: string; party_type: PartyType; phone?: string | null; gstin?: string | null; location?: string | null; notes: string; created_at: string };
export type InventoryLocation = { id: string; company_entity_id: string; name: string; location_type: "godown" | "shop_floor" | "display" | "external_party" | "transit" | "other" };
export type Product = { id: string; title: string; product_type: string; category: string; status: string; origin_entity_id: string; current_entity_id: string; current_location_id?: string | null; parent_product_id?: string | null; advayam_design_id?: string | null; palki_sku?: string | null; barcode?: string | null; supplier_id?: string | null; created_at: string; updated_at: string; color_note: string; price_band: string };
export type ProductVersion = { id: string; product_passport_id: string; version_number: number; stage: ProductVersionStage; name: string; photo_url?: string | null; location?: string | null; quantity: number; unit: string; original_quantity?: number | null; available_quantity?: number | null; issued_quantity?: number | null; consumed_quantity?: number | null; created_at: string; created_by: string; source_version_id?: string | null; linked_job_issue_id?: string | null; linked_job_receive_id?: string | null; notes?: string | null };
export type ProductComponent = { id: string; product_id: string; component_type: "body" | "border" | "pallu" | "blouse" | "dupatta" | "lehenga" | "chunni" | "patta" | "fall" | "sleeve" | "other"; status: string; notes: string; created_at: string };
export type ProductMedia = { id: string; product_id?: string | null; component_id?: string | null; entity_type?: string | null; entity_id?: string | null; media_type: "image" | "video" | "voice" | "pdf" | "document"; media_url: string; purpose: MediaPurpose; uploaded_by: string; uploaded_at: string; notes: string };
export type PurchaseEntry = { id: string; company_entity_id: string; supplier_id: string; invoice_number?: string | null; invoice_date?: string | null; gstin_supplier?: string | null; gstin_buyer?: string | null; hsn_summary: Record<string, unknown>; subtotal: number; tax_total: number; total: number; status: "draft" | "pending_review" | "confirmed" | "cancelled"; source_media_id?: string | null; raw_ocr_payload?: Record<string, unknown> | null; created_by: string; created_at: string };
export type PurchaseLineItem = { id: string; purchase_entry_id: string; product_id?: string | null; product_version_id?: string | null; raw_description: string; normalized_description?: string | null; supplier_code?: string | null; internal_code?: string | null; quantity: number; unit: string; rate: number; hsn_code?: string | null; gst_rate?: number | null; line_total: number; is_new_product: boolean; linked_previous_product_id?: string | null; location_id?: string | null };
export type InventoryUnit = { id: string; product_id: string; component_id?: string | null; company_entity_id: string; location_id: string; sku: string; barcode?: string | null; quantity: number; status: "in_stock" | "reserved" | "in_production" | "transferred" | "sold" | "returned" | "damaged" | "written_off"; cost_price?: number | null; selling_price?: number | null; received_date?: string | null; created_at: string };
export type InventoryMovement = { id: string; product_id: string; component_id?: string | null; from_entity_id?: string | null; to_entity_id?: string | null; from_location_id?: string | null; to_location_id?: string | null; movement_type: MovementType; quantity: number; reason?: string | null; authorized_by?: string | null; related_document_id?: string | null; created_at: string };
export type DesignRecord = { id: string; product_id?: string | null; title: string; design_status: "draft" | "khaka" | "sampling" | "approved" | "rejected" | "archived"; notes: string; created_by: string; created_at: string };
export type KhakaRecord = { id: string; design_id: string; product_id?: string | null; media_id: string; description: string; created_by: string; created_at: string };
export type ProductionJob = { id: string; product_id: string; component_id?: string | null; stage: JobStage; assigned_party_id: string; instructions_text?: string | null; voice_note_media_id?: string | null; reference_media_id?: string | null; due_date?: string | null; status: JobStatus; quoted_rate?: number | null; agreed_rate?: number | null; quality_status?: string | null; created_by: string; created_at: string; completed_at?: string | null; payment_ready?: boolean };
export type QCRecord = { id: string; product_id: string; component_id?: string | null; production_job_id?: string | null; issue_type: string; severity: "low" | "medium" | "high" | "critical"; description: string; media_id?: string | null; detected_by: string; resolution_status: "open" | "resolved" | "accepted_with_discount" | "rejected" | "sent_back"; resolution_notes?: string | null; created_at: string };
export type SaleEntry = { id: string; company_entity_id: string; customer_id?: string | null; customer_passport_id?: string | null; salesperson_id: string; invoice_number?: string | null; sale_date: string; subtotal: number; discount_total: number; tax_total: number; total: number; status: "draft" | "confirmed" | "returned" | "cancelled"; discount_approval_status?: "not_required" | "requested" | "approved" | "rejected"; discount_approved_by?: string | null; discount_approved_at?: string | null; created_at: string; sale_channel?: "retail" | "wholesale"; customer_name?: string | null; customer_phone?: string | null; occasion?: string | null; age_range?: string | null; looking_for?: string | null; notes?: string | null; source_media_id?: string | null; payment_amount?: number | null; payment_mode?: string | null; e_invoice_required?: boolean; e_way_bill_required?: boolean; accounting_id?: string | null; board_message_id?: string | null };
export type SaleLineItem = { id: string; sale_entry_id: string; product_id: string; component_id?: string | null; quantity: number; selling_price: number; discount: number; hsn_code?: string | null; gst_rate?: number | null; line_total: number; item_code?: string | null; unit?: string | null };
export type CustomerPassport = { id: string; customer_id: string; business_group_id: string; display_name: string; primary_phone?: string | null; status: CustomerStatus; otp_verified_at?: string | null; preferred_budget_min?: number | null; preferred_budget_max?: number | null; preferred_categories: string[]; preferred_colours: string[]; preferred_fabrics: string[]; preferred_occasions: string[]; fit_notes?: string | null; style_notes?: string | null; internal_notes?: string | null; created_at: string; updated_at: string };
export type CustomerPreference = { id: string; customer_passport_id: string; preference_type: string; preference_value: string; source: CustomerPreferenceSource; confidence?: number | null; created_at: string };
export type CustomerAuthIdentity = { id: string; customer_id: string; phone: string; otp_verified_at?: string | null; auth_provider_user_id?: string | null; created_at: string };
export type CustomerInteraction = { id: string; customer_id?: string | null; customer_passport_id?: string | null; product_id: string; product_version_id?: string | null; salesperson_id: string; interaction_type: InteractionType; reason?: string | null; occasion?: string | null; notes?: string | null; created_at: string };
export type DiscountRequest = { id: string; product_id: string; product_version_id?: string | null; customer_id?: string | null; customer_passport_id?: string | null; salesperson_id?: string | null; original_price: number; requested_price: number; discount_percent: number; reason: string; status: DiscountRequestStatus; approved_by?: string | null; created_at: string; updated_at: string };
export type OrderRequest = { id: string; company_entity_id: string; external_party_id: string; status: "draft" | "sent" | "accepted" | "partial" | "rejected" | "alternative_suggested" | "received" | "cancelled"; created_by: string; created_at: string };
export type OrderItem = { id: string; order_request_id: string; product_id?: string | null; description: string; quantity_requested: number; quantity_confirmed?: number | null; expected_price?: number | null; confirmed_price?: number | null; notes?: string | null };
export type MessageBoard = { id: string; company_entity_id: string; external_party_id: string; board_name: string; board_type: "internal" | "shared"; visibility: "private_internal" | "shared_opt_in"; created_by: string; created_at: string };
export type BoardMember = { id: string; board_id: string; user_id: string; permissions: Record<string, boolean> };
export type BoardMessage = { id: string; board_id: string; sender_user_id: string; message_type: "text" | "image" | "voice" | "document" | "system"; text?: string | null; media_id?: string | null; linked_product_id?: string | null; linked_order_id?: string | null; linked_job_id?: string | null; created_at: string };
export type AccountingTransaction = { id: string; company_entity_id: string; transaction_type: "purchase" | "sale" | "payment" | "cost_entry" | "inter_entity_sale" | "alteration_charge" | "return" | "debit_note" | "credit_note" | "write_off"; related_entity_type: string; related_entity_id: string; transaction_date: string; debit_account?: string | null; credit_account?: string | null; amount: number; gst_fields?: Record<string, unknown> | null; export_status: "not_exported" | "exported" | "reviewed"; created_at: string };
export type LegacyERPRecord = { id: string; legacy_system_name: string; company_entity_id: string; legacy_record_id?: string | null; raw_payload: Record<string, unknown>; imported_at: string; linked_product_id?: string | null; linked_design_id?: string | null; enrichment_status: "not_started" | "partially_enriched" | "enriched" | "ignored"; notes?: string | null };
export type RawDataEvent = { id: string; entity_type: string; entity_id?: string | null; event_type: string; actor_user_id?: string | null; source: string; raw_payload: Record<string, unknown>; normalized_payload?: Record<string, unknown> | null; notes?: string | null; created_at: string; active_phase?: string | null };
export type ActivityLog = { id: string; entity_type: string; entity_id?: string | null; action: string; actor_user_id?: string | null; summary: string; created_at: string; active_phase?: string | null };
export type PrintQueueItem = { id: string; document_type: "sale_invoice" | "sales_return" | "alteration_request" | "job_issue_slip" | "job_receive_record" | "godown_transfer" | "purchase_return" | "debit_note" | "credit_note" | "barcode_label"; document_id: string; printable_url: string; status: "queued" | "printed" | "cancelled"; requested_by: string; requested_at: string; copies: number; notes?: string | null };
export type FinishedGoodsTag = { id: string; source_product_id: string; finished_product_id: string; stock_unit_id: string; location_id: string; fabric_cost: number; karigar_cost: number; dyeing_cost: number; finishing_cost: number; overhead_cost: number; total_cost: number; markup_amount: number; final_rate: number; photo_media_id?: string | null; accounting_id?: string | null; print_queue_id?: string | null; approved_by: string; created_at: string; notes?: string | null };

export type JobIssueLine = { id: string; product_id: string; item_code: string; description: string; quantity: number; unit: string; rate: number; from_location_id?: string | null; movement_id?: string | null; source_version_id?: string | null; expected_next_stage?: ProductVersionStage | null };
export type JobIssueSlip = { id: string; job_id: string; slip_number: string; issued_to_party_id: string; product_id: string; component_id?: string | null; quantity: number; instructions: string; expected_return_date?: string | null; issued_by: string; issue_date: string; printable_url?: string | null; created_at: string; lines?: JobIssueLine[]; design_intent?: string | null; design_media_ids?: string[]; board_message_id?: string | null; source_version_id?: string | null; expected_next_stage?: ProductVersionStage | null; work_type?: string | null };
export type JobReceiveRecord = { id: string; job_id: string; received_by: string; received_date: string; quantity_received: number; quantity_rejected: number; returned_slip_media_id?: string | null; returned_product_media_id?: string | null; quality_status: string; karigar_quoted_rate: number; owner_agreed_rate: number; rate_difference: number; rate_cut_reason?: string | null; approved_by?: string | null; notes?: string | null; created_at: string; issue_slip_id?: string | null; output_product_id?: string | null; output_internal_code?: string | null; output_barcode?: string | null; output_title?: string | null; output_category?: string | null; received_location_id?: string | null; accounting_id?: string | null; board_message_id?: string | null; source_version_id?: string | null; output_version_id?: string | null; output_stage?: ProductVersionStage | null };
export type AlterationRequest = { id: string; sale_id?: string | null; product_id: string; customer_id?: string | null; customer_passport_id?: string | null; request_type: string; instructions: string; media_id?: string | null; charging_decision: "customer_pays" | "store_absorbs" | "production_fault_free"; status: string; linked_production_job_id?: string | null; created_at: string; party_grn_number?: string | null; party_out_number?: string | null; assigned_party_id?: string | null };
export type SalesReturn = { id: string; sale_id: string; product_id: string; customer_id?: string | null; customer_passport_id?: string | null; reason: string; condition: string; refund_amount: number; status: "draft" | "posted" | "cancelled"; source_media_id?: string | null; accounting_id?: string | null; created_at: string };
export type PurchaseReturn = { id: string; purchase_entry_id: string; supplier_id: string; reason: string; status: string; total_amount: number; created_at: string; product_id?: string | null; product_version_id?: string | null; purchase_line_id?: string | null; supplier_code?: string | null; internal_code?: string | null; quantity?: number | null; unit?: string | null; rate?: number | null; hsn_code?: string | null; gst_rate?: number | null; source_media_id?: string | null; accounting_id?: string | null };
export type DebitCreditNote = { id: string; note_type: "debit" | "credit"; related_entity_type: string; related_entity_id: string; party_id: string; amount: number; reason: string; gst_fields: Record<string, unknown>; status: string; created_at: string; product_id?: string | null; purchase_entry_id?: string | null; purchase_return_id?: string | null; supplier_code?: string | null; internal_code?: string | null; quantity?: number | null; unit?: string | null; rate?: number | null; source_media_id?: string | null; accounting_id?: string | null };

export type PersonRoleCategory = "owner" | "warehouse" | "production_partner" | "salesperson" | "accounts" | "supplier_manufacturer" | "viewer";
export type PersonStatus = "active" | "invited" | "inactive" | "blocked";
export type PersonDocumentType = "pan" | "aadhaar" | "gstin" | "contract" | "id_card" | "other";

export type PersonProfile = {
  id: string;
  linked_user_id?: string | null;
  linked_external_party_id?: string | null;
  business_group_id: string;
  name: string;
  photo_url?: string | null;
  phone?: string | null;
  role_label: string;
  role_category: PersonRoleCategory;
  entity_id?: string | null;
  access_level: string;
  status: PersonStatus;
  joined_or_added_date: string;
  notes?: string | null;
  payment_terms?: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

export type PersonDocument = {
  id: string;
  person_profile_id: string;
  document_type: PersonDocumentType;
  document_number?: string | null;
  media_id?: string | null;
  verified: boolean;
  created_at: string;
};

export type PersonCapability = {
  id: string;
  person_profile_id: string;
  capability_type: string;
  capability_name: string;
  notes?: string | null;
  created_at: string;
};

export type PersonAssignment = {
  id: string;
  person_profile_id: string;
  linked_entity_type: string;
  linked_entity_id: string;
  assignment_type: string;
  status: string;
  start_date?: string | null;
  due_date?: string | null;
  completed_at?: string | null;
  created_at: string;
};

export type PersonPerformanceSnapshot = {
  id: string;
  person_profile_id: string;
  period_start: string;
  period_end: string;
  metrics: Record<string, number | string | boolean | null>;
  created_at: string;
};
