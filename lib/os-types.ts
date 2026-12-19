export type EntityType = "production" | "retail" | "supplier" | "customer" | "other";
export type PartyType = "supplier" | "manufacturer" | "karigar" | "tailor" | "dyer" | "finisher" | "embroiderer" | "jobber" | "external_workshop" | "customer" | "other";
export type MediaPurpose = "invoice" | "inward_photo" | "product_photo" | "khaka" | "job_issue" | "job_receive" | "alteration" | "customer_fitting" | "catalog" | "reference" | "other";
export type MovementType = "inward" | "transfer" | "inter_entity_sale" | "job_issue" | "job_receive" | "sale" | "return" | "alteration_send" | "alteration_receive" | "adjustment" | "write_off";
export type JobStage = "design" | "dyer" | "karigar" | "tailor" | "finishing" | "qc";
export type JobStatus = "draft" | "sent" | "acknowledged" | "in_progress" | "returned" | "correction_needed" | "completed" | "cancelled";
export type InteractionType = "shown" | "liked" | "rejected" | "asked_similar" | "wishlisted" | "shortlisted" | "carted" | "removed_from_cart" | "removed" | "note" | "sold" | "returned";
export type ProductVersionStage = "raw_fabric" | "dyed_fabric" | "embroidered_fabric" | "stitched_garment" | "finished_good" | "ready_for_sale" | "sold" | "returned" | "correction";
export type CustomerStatus = "active" | "walk_in" | "otp_verified" | "inactive";
export type CustomerPreferenceSource = "salesperson" | "customer" | "customer_app" | "inferred";
export type DiscountRequestStatus = "pending" | "approved" | "rejected";

export type CompanyEntity = { default_godown_id?: string | null; reporting_timezone?: string | null; id: string; name: string; legal_name: string; entity_type: EntityType; gstin?: string | null; owner_user_id: string; parent_group_id?: string | null; created_at: string };
export type BusinessGroup = { id: string; name: string; business_type: string; created_at: string; is_demo?: boolean; description?: string | null };
export type User = { id: string; name: string; phone: string; email: string; role: string; default_company_entity_id: string; created_at: string; external_party_id?: string | null };
export type EntityAccess = { id: string; user_id: string; company_entity_id: string; permissions: Record<string, boolean> };
export type ExternalParty = { id: string; name: string; party_type: PartyType; phone?: string | null; gstin?: string | null; location?: string | null; notes: string; created_at: string; supplier_code?: string | null; designer_code?: string | null; known_supplier_prefixes?: string[] | null; default_payment_terms?: string | null; metadata?: Record<string, unknown> };
export type InventoryLocation = { id: string; company_entity_id: string; name: string; location_note?: string; detail_revision?: number; location_type: "godown" | "shop_floor" | "display" | "external_party" | "transit" | "other" };
export type ItemMasterStatus = "active" | "inactive" | "discontinued";
export type ItemMaster = { id: string; business_id: string; item_name: string; business_item_code?: string | null; barcode?: string | null; barcode_generated?: boolean; label_printed?: boolean; item_type: string; inventory_class?: "raw" | "semi_finished" | "finished" | "service" | null; item_group?: string | null; category: string; category_code?: string | null; supplier_id?: string | null; supplier_name?: string | null; supplier_item_code?: string | null; supplier_item_description?: string | null; hsn_sac?: string | null; default_unit?: string | null; default_rate?: number | null; last_purchase_rate?: number | null; last_purchase_date?: string | null; average_purchase_rate?: number | null; total_purchased_quantity?: number | null; current_stock_quantity?: number | null; reorderable: boolean; reorder_level?: number | null; preferred_location_id?: string | null; lot_item?: boolean; batch_barcode?: boolean; service_item?: boolean; fabric?: string | null; colour?: string | null; size?: string | null; style?: string | null; work_style?: string | null; party_item_name?: string | null; catalogue?: string | null; neck?: string | null; sleeve?: string | null; brand?: string | null; performance?: string | null; embroidery?: string | null; occasion?: string | null; print_design_type?: string | null; cost_rate?: number | null; sale_rate?: number | null; retail_rate?: number | null; gst_inclusive_retail_rate?: number | null; notes?: string | null; status: ItemMasterStatus; created_at: string; updated_at: string };
export type Product = { canonical_product_id?: string; identity_version?: number; colour?: string; id: string; title: string; product_type: string; category: string; status: string; origin_entity_id: string; current_entity_id: string; current_location_id?: string | null; item_master_id?: string | null; parent_product_id?: string | null; advayam_design_id?: string | null; palki_sku?: string | null; barcode?: string | null; barcode_generated?: boolean; label_printed?: boolean; business_product_code?: string | null; supplier_item_code?: string | null; supplier_item_description?: string | null; supplier_id?: string | null; supplier_code?: string | null; designer_id?: string | null; designer_code?: string | null; category_code?: string | null; design_number?: string | null; piece_serial?: string | null; barcode_value?: string | null; qr_payload?: string | null; code_generation_status?: "incomplete" | "draft" | "generated" | "manually_overridden"; created_at: string; updated_at: string; color_note: string; price_band: string };
export type ProductVersion = { id: string; product_passport_id: string; version_number: number; version_label?: string | null; stage: ProductVersionStage; name: string; photo_url?: string | null; location?: string | null; quantity: number; unit: string; original_quantity?: number | null; available_quantity?: number | null; reserved_quantity?: number | null; issued_quantity?: number | null; consumed_quantity?: number | null; received_quantity?: number | null; rejected_quantity?: number | null; sold_quantity?: number | null; created_at: string; created_by: string; source_version_id?: string | null; linked_job_issue_id?: string | null; linked_job_receive_id?: string | null; created_from_event_id?: string | null; notes?: string | null };
export type ProductComponent = { id: string; product_id: string; component_type: "body" | "border" | "pallu" | "blouse" | "dupatta" | "lehenga" | "chunni" | "patta" | "fall" | "sleeve" | "other"; status: string; notes: string; created_at: string };
export type ProductMediaType = "operational_photo" | "intake_photo" | "invoice_photo" | "purchase_return_document" | "khaka_photo" | "job_issue_reference" | "job_receive_photo" | "qc_photo" | "alteration_photo" | "final_catalogue_photo" | "catalogue_candidate" | "ai_preview" | "border_detail" | "pallu_detail" | "embroidery_detail" | "texture_detail" | "blouse_detail" | "dupatta_detail" | "component_crop" | "full_unfolded_photo" | "full_set_photo" | "skirt_front" | "blouse_front" | "blouse_back" | "repeat_pattern" | "colour_reference";
export type VisualApprovalStatus = "draft" | "needs_review" | "approved" | "rejected";
export type ProductMedia = { id: string; product_id?: string | null; component_id?: string | null; product_version_id?: string | null; related_record_type?: string | null; related_record_id?: string | null; entity_type?: string | null; entity_id?: string | null; media_type: "image" | "video" | "voice" | "pdf" | "document"; media_url: string; purpose: MediaPurpose; typed_media_type?: ProductMediaType | null; evidence_role?: string | null; approval_status?: VisualApprovalStatus; caption?: string | null; customer_facing?: boolean; catalogue_approved?: boolean; source_stage?: ProductVersionStage | null; uploaded_by: string; uploaded_at: string; notes: string; updated_at?: string };
export type VisualFingerprintStatus = "not_started" | "draft" | "reviewed" | "approved";
export type VisualComponentStatus = "not_started" | "in_progress" | "approved";
export type VisualEmbeddingStatus = "not_started" | "generated" | "stale" | "failed";
export type AIPreviewStatus = "not_generated" | "generated" | "needs_review" | "approved" | "rejected";
export type CataloguePhotoStatus = "not_needed" | "photo_needed" | "pending_review" | "approved" | "rejected";
export type DesignCompletionStatus = "empty" | "draft" | "partial" | "mostly_complete" | "approved";
export type VisualAttributeSource = "manual" | "ai_suggested" | "ai_extracted" | "inferred" | "imported" | "missing" | "unknown";
export type ProductVisualFingerprint = { id: string; product_passport_id: string; product_version_id?: string | null; product_type?: string | null; primary_category?: string | null; fabric?: string | null; colour_family?: string | null; colour_notes?: string | null; occasion?: string | null; style_tags: string[]; work_type?: string | null; embroidery_type?: string | null; print_type?: string | null; weave_type?: string | null; texture_notes?: string | null; drape_notes?: string | null; density_score?: number | null; contrast_score?: number | null; harmony_score?: number | null; extraction_status: VisualFingerprintStatus; component_status: VisualComponentStatus; embedding_status: VisualEmbeddingStatus; ai_preview_status: AIPreviewStatus; catalogue_photo_status: CataloguePhotoStatus; design_completion_status: DesignCompletionStatus; created_at: string; updated_at: string };
export type ProductVisualAttribute = { id: string; product_passport_id: string; product_version_id?: string | null; visual_fingerprint_id?: string | null; attribute_group: string; attribute_key: string; attribute_value: string; source: VisualAttributeSource; confidence?: number | null; approved: boolean; approved_by?: string | null; evidence_media_ids?: string[] | null; notes?: string | null; created_at: string; updated_at: string };
export type ProductVisualComponent = { id: string; product_passport_id: string; product_version_id?: string | null; visual_fingerprint_id?: string | null; component_type: string; component_name: string; description?: string | null; colour_family?: string | null; fabric?: string | null; work_type?: string | null; embroidery_type?: string | null; pattern_type?: string | null; motif_type?: string | null; placement_notes?: string | null; density_score?: number | null; media_id?: string | null; source?: VisualAttributeSource; confidence?: number | null; approved?: boolean; approved_by?: string | null; evidence_media_ids?: string[] | null; approval_status?: VisualApprovalStatus; notes?: string | null; sort_order: number; created_at: string; updated_at: string };
export type ProductVisualEmbedding = { id: string; product_passport_id: string; product_version_id?: string | null; visual_fingerprint_id?: string | null; component_id?: string | null; embedding_type: "whole_product" | "body" | "border" | "pallu" | "blouse" | "dupatta" | "skirt" | "motif" | "texture" | "colour_palette" | "layout"; embedding_model?: string | null; vector?: number[] | null; status: VisualEmbeddingStatus; confidence?: number | null; created_at: string; updated_at: string };
export type ProductVisualSuggestion = { id: string; product_passport_id: string; product_version_id?: string | null; suggestion_type: "attribute" | "component" | "missing_evidence" | "quality_warning"; attribute_group?: string | null; attribute_key?: string | null; attribute_value?: string | null; component_type?: string | null; component_name?: string | null; description?: string | null; evidence_media_ids?: string[] | null; confidence?: number | null; notes?: string | null; status: "pending" | "accepted" | "rejected"; created_at: string; updated_at: string };
export type PurchaseEntry = { id: string; company_entity_id: string; supplier_id: string; invoice_number?: string | null; invoice_date?: string | null; gstin_supplier?: string | null; gstin_buyer?: string | null; hsn_summary: Record<string, unknown>; subtotal: number; tax_total: number; total: number; status: "draft" | "pending_review" | "confirmed" | "cancelled"; source_media_id?: string | null; raw_ocr_payload?: Record<string, unknown> | null; created_by: string; created_at: string };
export type PurchaseLineMappingStatus = "unmapped" | "mapped" | "split" | "needs_review" | "ignored";
export type PurchaseLineItem = { id: string; purchase_entry_id: string; product_id?: string | null; product_version_id?: string | null; item_master_id?: string | null; raw_description: string; normalized_description?: string | null; supplier_code?: string | null; supplier_item_code?: string | null; supplier_item_description?: string | null; internal_code?: string | null; mapped_product_passport_id?: string | null; mapped_business_product_code?: string | null; quantity: number; unit: string; rate: number; hsn_code?: string | null; gst_rate?: number | null; line_total: number; is_new_product: boolean; linked_previous_product_id?: string | null; location_id?: string | null; mapping_status?: PurchaseLineMappingStatus };
export type PurchaseLineItemAllocation = { id: string; purchase_line_item_id: string; product_passport_id: string; product_version_id: string; allocated_quantity: number; allocated_unit: string; allocated_amount?: number | null; allocation_type: "created_new" | "linked_existing" | "split"; created_at: string };
export type SupplierDocument = { id: string; document_type: "purchase_invoice" | "purchase_return" | "debit_note" | "credit_note" | "supplier_credit" | "other"; purchase_entry_id?: string | null; purchase_line_item_id?: string | null; product_passport_id?: string | null; product_version_id?: string | null; media_id?: string | null; status: string; created_at: string };
export type InventoryUnit = { id: string; product_id: string; component_id?: string | null; company_entity_id: string; location_id: string; sku: string; barcode?: string | null; quantity: number; status: "in_stock" | "reserved" | "in_production" | "transferred" | "sold" | "returned" | "damaged" | "written_off"; cost_price?: number | null; selling_price?: number | null; received_date?: string | null; created_at: string };
export type InventoryMovement = { id: string; product_id: string; item_master_id?: string | null; component_id?: string | null; from_entity_id?: string | null; to_entity_id?: string | null; from_location_id?: string | null; to_location_id?: string | null; movement_type: MovementType; quantity: number; unit?: string | null; reason?: string | null; authorized_by?: string | null; related_document_id?: string | null; created_at: string };
export type DesignRecord = { id: string; product_id?: string | null; title: string; design_status: "draft" | "khaka" | "sampling" | "approved" | "rejected" | "archived"; notes: string; created_by: string; created_at: string };
export type KhakaRecord = { id: string; design_id: string; product_id?: string | null; media_id: string; description: string; created_by: string; created_at: string };
export type ProductionJob = { id: string; product_id: string; component_id?: string | null; stage: JobStage; assigned_party_id: string; instructions_text?: string | null; voice_note_media_id?: string | null; reference_media_id?: string | null; due_date?: string | null; status: JobStatus; quoted_rate?: number | null; agreed_rate?: number | null; quality_status?: string | null; created_by: string; created_at: string; completed_at?: string | null; payment_ready?: boolean };
export type QCRecord = { id: string; product_id: string; component_id?: string | null; production_job_id?: string | null; issue_type: string; severity: "low" | "medium" | "high" | "critical"; description: string; media_id?: string | null; detected_by: string; resolution_status: "open" | "resolved" | "accepted_with_discount" | "rejected" | "sent_back"; resolution_notes?: string | null; created_at: string };
export type SaleEntry = { id: string; sales_visit_id?: string | null; company_entity_id: string; customer_id?: string | null; customer_passport_id?: string | null; salesperson_id: string; invoice_number?: string | null; sale_date: string; subtotal: number; discount_total: number; tax_total: number; total: number; status: "draft" | "confirmed" | "returned" | "cancelled"; discount_approval_status?: "not_required" | "requested" | "approved" | "rejected"; discount_approved_by?: string | null; discount_approved_at?: string | null; created_at: string; sale_channel?: "retail" | "wholesale"; customer_name?: string | null; customer_phone?: string | null; occasion?: string | null; age_range?: string | null; looking_for?: string | null; notes?: string | null; source_media_id?: string | null; payment_amount?: number | null; payment_mode?: string | null; e_invoice_required?: boolean; e_way_bill_required?: boolean; accounting_id?: string | null; board_message_id?: string | null };
export type SaleLineItem = { id: string; sale_entry_id: string; product_id: string; component_id?: string | null; quantity: number; selling_price: number; discount: number; hsn_code?: string | null; gst_rate?: number | null; line_total: number; item_code?: string | null; unit?: string | null };
export type CustomerPassport = { id: string; customer_id: string; business_group_id: string; display_name: string; primary_phone?: string | null; status: CustomerStatus; otp_verified_at?: string | null; preferred_budget_min?: number | null; preferred_budget_max?: number | null; preferred_categories: string[]; preferred_colours: string[]; preferred_fabrics: string[]; preferred_occasions: string[]; fit_notes?: string | null; style_notes?: string | null; internal_notes?: string | null; created_at: string; updated_at: string };
export type CustomerPreference = { id: string; customer_passport_id: string; preference_type: string; preference_value: string; source: CustomerPreferenceSource; confidence?: number | null; created_at: string };
export type CustomerAuthIdentity = { id: string; customer_id: string; phone: string; otp_verified_at?: string | null; auth_provider_user_id?: string | null; created_at: string };
export type CustomerInteraction = { id: string; customer_id?: string | null; customer_passport_id?: string | null; product_id: string; product_version_id?: string | null; salesperson_id: string; interaction_type: InteractionType; reason?: string | null; occasion?: string | null; notes?: string | null; linked_cart_id?: string | null; linked_sale_id?: string | null; created_at: string };
export type CustomerCart = { id: string; customer_passport_id: string; status: "active" | "abandoned" | "converted" | "archived"; created_at: string; updated_at: string };
export type CustomerCartItem = { id: string; customer_cart_id: string; product_passport_id: string; product_version_id?: string | null; status: "active" | "removed" | "converted"; added_by: "customer" | "salesperson" | "system"; created_at: string };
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
export type GeneratedReport = {
  id: string;
  business_id: string;
  report_type: string;
  report_label: string;
  source_form_key: string;
  source_record_type: string;
  source_record_id: string;
  product_passport_id?: string | null;
  item_master_id?: string | null;
  supplier_id?: string | null;
  customer_id?: string | null;
  module: "purchase" | "production" | "sales";
  file_path?: string | null;
  file_format: "pdf" | "xlsx" | "csv" | "metadata";
  version: number;
  generation_status: "pending" | "generated" | "failed" | "superseded";
  generation_error?: string | null;
  visibility: "internal" | "owner_accounts" | "private";
  created_by_user_id: string;
  created_at: string;
  checksum?: string | null;
  summary?: Record<string, unknown> | null;
};
export type FinishedGoodsTag = { id: string; source_product_id: string; finished_product_id: string; stock_unit_id: string; location_id: string; fabric_cost: number; karigar_cost: number; dyeing_cost: number; finishing_cost: number; overhead_cost: number; total_cost: number; markup_amount: number; final_rate: number; photo_media_id?: string | null; accounting_id?: string | null; print_queue_id?: string | null; approved_by: string; created_at: string; notes?: string | null };

export type JobIssueLine = { id: string; product_id: string; item_code: string; description: string; quantity: number; unit: string; rate: number; from_location_id?: string | null; movement_id?: string | null; source_version_id?: string | null; expected_next_stage?: ProductVersionStage | null };
export type JobIssueLineStatus = "issued" | "partially_received" | "received" | "rejected" | "cancelled";
export type JobIssueLineItem = { id: string; job_issue_id: string; product_passport_id: string; source_product_version_id: string; item_name: string; source_stage: ProductVersionStage; quantity_issued: number; unit: string; expected_next_stage: ProductVersionStage; line_notes?: string | null; status: JobIssueLineStatus; created_at: string; updated_at: string };
export type JobIssueSlip = { id: string; job_id: string; slip_number: string; issued_to_party_id: string; product_id: string; component_id?: string | null; quantity: number; instructions: string; expected_return_date?: string | null; issued_by: string; issue_date: string; printable_url?: string | null; created_at: string; lines?: JobIssueLine[]; line_items?: JobIssueLineItem[]; design_intent?: string | null; design_media_ids?: string[]; board_message_id?: string | null; source_version_id?: string | null; expected_next_stage?: ProductVersionStage | null; work_type?: string | null };
export type JobReceive = { id: string; job_issue_id: string; received_by_person_id?: string | null; received_date: string; status: "draft" | "partially_received" | "received"; created_at: string };
export type JobReceiveLine = { id: string; job_receive_id: string; job_issue_line_item_id: string; product_passport_id: string; source_product_version_id: string; returned_product_version_id: string; quantity_received: number; quantity_rejected: number; unit: string; qc_status: string; quoted_rate: number; agreed_rate?: number | null; notes?: string | null; returned_photo_url?: string | null; created_at: string };
export type ProductionOutput = { id: string; job_receive_id: string; output_product_passport_id: string; output_product_version_id: string; output_name: string; output_stage: ProductVersionStage; quantity: number; unit: string };
export type ProductionOutputInput = { id: string; production_output_id: string; source_product_passport_id: string; source_product_version_id: string; quantity_consumed: number; unit: string };
export type JobReceiveRecord = { id: string; job_id: string; received_by: string; received_date: string; quantity_received: number; quantity_rejected: number; returned_slip_media_id?: string | null; returned_product_media_id?: string | null; quality_status: string; karigar_quoted_rate: number; owner_agreed_rate: number; rate_difference: number; rate_cut_reason?: string | null; approved_by?: string | null; notes?: string | null; created_at: string; issue_slip_id?: string | null; output_product_id?: string | null; output_internal_code?: string | null; output_barcode?: string | null; output_title?: string | null; output_category?: string | null; received_location_id?: string | null; accounting_id?: string | null; board_message_id?: string | null; source_version_id?: string | null; output_version_id?: string | null; output_stage?: ProductVersionStage | null };
export type AlterationRequest = { id: string; sale_id?: string | null; product_id: string; customer_id?: string | null; customer_passport_id?: string | null; request_type: string; instructions: string; media_id?: string | null; charging_decision: "customer_pays" | "store_absorbs" | "production_fault_free"; status: string; linked_production_job_id?: string | null; created_at: string; party_grn_number?: string | null; party_out_number?: string | null; assigned_party_id?: string | null };
export type SalesReturn = { id: string; sale_id: string; product_id: string; customer_id?: string | null; customer_passport_id?: string | null; reason: string; condition: string; refund_amount: number; quantity?: number | null; status: "draft" | "posted" | "cancelled"; source_media_id?: string | null; accounting_id?: string | null; created_at: string };
export type PurchaseReturn = { id: string; purchase_entry_id: string; supplier_id: string; reason: string; status: string; total_amount: number; created_at: string; product_id?: string | null; product_version_id?: string | null; purchase_line_id?: string | null; supplier_code?: string | null; internal_code?: string | null; quantity?: number | null; unit?: string | null; rate?: number | null; hsn_code?: string | null; gst_rate?: number | null; source_media_id?: string | null; accounting_id?: string | null };
export type DebitCreditNote = { id: string; note_type: "debit" | "credit"; related_entity_type: string; related_entity_id: string; party_id: string; amount: number; reason: string; gst_fields: Record<string, unknown>; status: string; created_at: string; product_id?: string | null; purchase_entry_id?: string | null; purchase_return_id?: string | null; supplier_code?: string | null; internal_code?: string | null; quantity?: number | null; unit?: string | null; rate?: number | null; source_media_id?: string | null; accounting_id?: string | null };

export type PersonRoleCategory = "owner" | "warehouse" | "production_partner" | "salesperson" | "accounts" | "supplier_manufacturer" | "viewer";
export type PersonStatus = "active" | "invited" | "inactive" | "blocked";
export type PersonDocumentType = "pan" | "aadhaar" | "gstin" | "contract" | "id_card" | "other";
export type PersonProfileType = "internal_user" | "external_worker" | "supplier" | "customer" | "other";
export type PersonDashboardType =
  | "owner_admin_dashboard"
  | "operations_manager_dashboard"
  | "purchase_dashboard"
  | "warehouse_dashboard"
  | "production_manager_dashboard"
  | "sales_dashboard"
  | "catalogue_designer_dashboard"
  | "accounts_dashboard_later"
  | "external_worker_profile_layout";
export type PersonRateHistory = { work_type?: string | null; rate: number; effective_date: string; notes?: string | null };

export type PersonProfile = {
  id: string;
  linked_user_id?: string | null;
  linked_external_party_id?: string | null;
  business_group_id: string;
  name: string;
  photo_url?: string | null;
  phone?: string | null;
  email?: string | null;
  profile_type?: PersonProfileType;
  role_label: string;
  role_preset?: string | null;
  role_category: PersonRoleCategory;
  department?: string | null;
  entity_id?: string | null;
  assigned_location_id?: string | null;
  access_level: string;
  function_access?: string[];
  allowed_forms?: string[];
  allowed_actions?: string[];
  allowed_modules?: string[];
  field_visibility?: Record<string, boolean>;
  record_scope?: Record<string, unknown>;
  dashboard_type?: PersonDashboardType;
  default_landing_page?: string | null;
  visible_sections?: string[];
  quick_actions?: string[];
  search_enabled?: boolean;
  scan_enabled?: boolean;
  status: PersonStatus;
  joined_or_added_date: string;
  notes?: string | null;
  payment_terms?: string | null;
  supplier_code?: string | null;
  designer_code?: string | null;
  work_types?: string[];
  default_rate?: number | null;
  rate_history?: PersonRateHistory[];
  payment_pending?: number | null;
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
