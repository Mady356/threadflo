export type Json = Record<string, unknown> | Array<unknown> | string | number | boolean | null;

export type Id = string;

export type BusinessGroup = { id: Id; name: string; created_at: string; updated_at: string };
export type CompanyEntity = { id: Id; business_group_id: Id; name: string; legal_name?: string | null; entity_type: "production" | "retail" | "supplier" | "customer" | "other"; gstin?: string | null; address?: string | null; phone?: string | null; email?: string | null; is_active: boolean; created_at: string; updated_at: string };
export type AppUser = { id: Id; name: string; phone?: string | null; email?: string | null; role: "owner" | "admin" | "warehouse" | "designer" | "salesperson" | "accounts" | "production_manager" | "viewer"; default_company_entity_id?: Id | null; created_at: string; updated_at: string };
export type EntityAccess = { id: Id; user_id: Id; company_entity_id: Id; access_role?: string | null; permissions: Json; created_at: string };
export type ExternalParty = { id: Id; business_group_id: Id; name: string; party_type: "supplier" | "manufacturer" | "karigar" | "tailor" | "dyer" | "finisher" | "customer" | "other"; phone?: string | null; whatsapp?: string | null; gstin?: string | null; location?: string | null; supplier_code?: string | null; designer_code?: string | null; known_supplier_prefixes?: string[] | null; default_payment_terms?: string | null; notes?: string | null; metadata: Json; created_at: string; updated_at: string };
export type Product = { id: Id; business_group_id: Id; title: string; product_type: string; category?: string | null; status: "draft" | "active" | "in_work" | "ready" | "sold" | "returned" | "archived"; origin_entity_id?: Id | null; current_entity_id?: Id | null; current_location_id?: Id | null; parent_product_id?: Id | null; source_type: "new" | "reorder" | "legacy_import" | "external_purchase" | "produced_in_house" | "other"; supplier_id?: Id | null; manufacturer_id?: Id | null; advayam_design_ref?: string | null; palki_sku?: string | null; barcode?: string | null; business_product_code?: string | null; supplier_item_code?: string | null; supplier_item_description?: string | null; supplier_code?: string | null; designer_id?: Id | null; designer_code?: string | null; category_code?: string | null; design_number?: string | null; piece_serial?: string | null; barcode_value?: string | null; qr_payload?: string | null; code_generation_status?: "incomplete" | "draft" | "generated" | "manually_overridden"; internal_code?: string | null; legacy_code?: string | null; notes?: string | null; metadata: Json; created_by?: Id | null; created_at: string; updated_at: string };
export type ProductComponent = { id: Id; product_id: Id; component_type: string; title?: string | null; status: "active" | "in_stock" | "in_work" | "sold" | "damaged" | "missing" | "archived"; notes?: string | null; metadata: Json; created_at: string; updated_at: string };
export type ProductAttribute = { id: Id; product_id: Id; component_id?: Id | null; attribute_type: string; attribute_value: string; source_type: "human" | "imported" | "legacy" | "ai_suggested" | "supplier" | "manufacturer"; confidence_score?: number | null; human_verified: boolean; verified_by?: Id | null; verified_at?: string | null; created_at: string; updated_at: string };
export type MediaAsset = { id: Id; business_group_id: Id; uploaded_by?: Id | null; media_type: "image" | "video" | "voice" | "pdf" | "document"; storage_url: string; thumbnail_url?: string | null; file_name?: string | null; mime_type?: string | null; file_size?: number | null; purpose: string; source: string; metadata: Json; created_at: string };
export type MediaLink = { id: Id; media_id: Id; linked_entity_type: string; linked_entity_id: Id; relationship_type: string; notes?: string | null; created_at: string };
export type PurchaseEntry = { id: Id; business_group_id: Id; company_entity_id: Id; supplier_id: Id; invoice_number?: string | null; invoice_date?: string | null; status: "draft" | "pending_review" | "confirmed" | "cancelled"; raw_ocr_payload?: Json; normalized_payload?: Json; created_by?: Id | null; reviewed_by?: Id | null; reviewed_at?: string | null; created_at: string; updated_at: string };
export type InventoryMovement = { id: Id; business_group_id: Id; product_id: Id; component_id?: Id | null; movement_type: string; quantity: number; reason?: string | null; related_entity_type?: string | null; related_entity_id?: Id | null; created_by?: Id | null; created_at: string };
export type ProductionJob = { id: Id; business_group_id: Id; product_id: Id; component_id?: Id | null; stage: string; assigned_party_id: Id; instructions_text?: string | null; due_date?: string | null; status: string; quoted_rate?: number | null; agreed_rate?: number | null; quality_status?: string | null; payment_status?: string | null; created_by?: Id | null; created_at: string; completed_at?: string | null };
export type SaleEntry = { id: Id; business_group_id: Id; company_entity_id: Id; customer_id?: Id | null; salesperson_id?: Id | null; invoice_number?: string | null; sale_date: string; total?: number | null; status: "draft" | "confirmed" | "returned" | "cancelled"; created_at: string; updated_at: string };
export type AccountingTransaction = { id: Id; business_group_id: Id; company_entity_id: Id; transaction_type: string; related_entity_type: string; related_entity_id: Id; transaction_date: string; amount: number; gst_fields?: Json; export_status: "not_exported" | "exported" | "reviewed" | "blocked"; warning_status: "clear" | "needs_review" | "blocked"; created_at: string; updated_at: string };
export type ContextThread = { id: Id; business_group_id: Id; thread_type: string; title: string; linked_entity_type?: string | null; linked_entity_id?: Id | null; external_party_id?: Id | null; visibility: "private_internal" | "shared_opt_in"; created_by?: Id | null; created_at: string };
export type LegacyERPRecord = { id: Id; business_group_id: Id; company_entity_id: Id; legacy_system_name: string; legacy_record_id?: string | null; record_type?: string | null; raw_payload: Json; imported_at: string; linked_product_id?: Id | null; enrichment_status: "not_started" | "partially_enriched" | "enriched" | "ignored"; notes?: string | null };

export type LogEventInput = {
  business_group_id: Id;
  entity_type: string;
  entity_id?: Id | null;
  event_type: string;
  actor_user_id?: Id | null;
  source: string;
  raw_payload: Record<string, unknown>;
  normalized_payload?: Record<string, unknown> | null;
  active_phase?: string | null;
  notes?: string | null;
};
