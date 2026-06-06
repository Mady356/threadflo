export type Role = "admin" | "owner" | "designer" | "merchandiser" | "production_manager" | "qc_user" | "sales_user" | "manufacturer" | "viewer" | "stock" | "salesperson";
export type ProductStatus = "discover" | "saved" | "sample_requested" | "ordered" | "in_production" | "in_stock" | "sold" | "dead_stock";
export type DesignStatus = "draft" | "under_review" | "approved_for_sampling" | "rejected" | "archived";
export type SampleStatus = "sample_requested" | "in_progress" | "received" | "revision_requested" | "approved" | "rejected";
export type JobStage = "design" | "sampling" | "material_sourcing" | "dyer" | "karigar" | "tailor" | "finishing" | "qc_pending" | "completed";
export type JobStatus = "pending" | "acknowledged" | "in_progress" | "returned" | "correction_needed" | "completed";
export type OrderStatus = "draft" | "sent" | "accepted" | "partial" | "rejected" | "alternative_suggested" | "received" | "cancelled";
export type InteractionType = "shown" | "liked" | "rejected" | "asked_similar" | "wishlisted" | "sold" | "returned" | "requested_variation";
export type VerificationStatus = "ai_suggested" | "human_confirmed" | "needs_review" | "unknown";
export type LegacyEnrichmentStatus = "not_started" | "partially_enriched" | "enriched" | "ignored";

export type Company = { id: string; name: string; type: string };
export type User = { id: string; company_id: string; name: string; role: Role };
export type RoleDefinition = {
  id: string;
  role: Role;
  label: string;
  permissions: string[];
};
export type Partner = {
  id: string;
  name: string;
  contact_name: string;
  phone: string;
  whatsapp: string;
  location: string;
  notes: string;
  avg_lead_time: number;
  reliability_score: number;
  type?: "supplier" | "manufacturer" | "vendor";
};

export type Karigar = {
  id: string;
  name: string;
  craft: string;
  phone: string;
  location: string;
  reliability_score: number;
  notes: string;
};

export type Design = {
  id: string;
  design_code: string;
  name: string;
  category: string;
  garment_type: string;
  collection: string;
  status: DesignStatus;
  source_of_idea: string;
  vendor_id?: string | null;
  karigar_id?: string | null;
  main_color: string;
  secondary_colors: string[];
  motif_family: string;
  motif_name: string;
  border_type: string;
  pallu_type: string;
  body_design: string;
  fabric: string;
  weave: string;
  technique: string;
  density: string;
  occasion: string;
  region_style: string;
  price_band: string;
  target_customer: string;
  notes: string;
  verification_status: VerificationStatus;
  created_at: string;
  approved_at?: string | null;
};

export type Product = {
  id: string;
  design_id: string;
  sku: string;
  title: string;
  category: string;
  status: ProductStatus;
  origin_entity: string;
  current_entity: string;
  current_location: string;
  manufacturer_id?: string;
  supplier_id?: string;
  parent_product_id?: string | null;
  created_at: string;
  image_url: string;
  price: number;
  stock: number;
  occasion: string;
  fabric: string;
  color: string;
};

export type ProductComponent = {
  id: string;
  product_id: string;
  design_id?: string | null;
  component_type: string;
  motif: string;
  color_palette: string[];
  fabric: string;
  weave: string;
  technique: string;
  density: string;
  notes: string;
  source: "ai" | "human" | "vendor" | "legacy" | "imported";
  confidence_score: number;
  human_verified: boolean;
};

export type DesignAttribute = {
  id: string;
  product_id: string;
  component_id?: string | null;
  attribute_type: string;
  attribute_value: string;
  source_method: "ai" | "human" | "manufacturer" | "imported";
  confidence_score: number;
  human_verified: boolean;
  verified_by?: string | null;
  verified_at?: string | null;
};

export type TechnicalFingerprint = {
  id: string;
  product_id: string;
  image_id: string;
  component_bounding_boxes: Record<string, unknown>;
  motif_coordinates: { x: number; y: number; size: number }[];
  density_vectors: number[];
  color_vectors: string[];
  harmony_scores: Record<string, number>;
  embedding_ref?: string | null;
  generated_at: string;
};

export type HarmonyMatrix = {
  id: string;
  product_id: string;
  component_a: string;
  component_b: string;
  color_delta: number;
  motif_family_match_score: number;
  technique_consistency_score: number;
  density_ratio: number;
  contrast_score: number;
  coherence_score: number;
};

export type BusinessEvent = {
  id: string;
  product_id?: string | null;
  user_id: string;
  event_type: string;
  event_data: Record<string, unknown>;
  created_at: string;
  entity_type?: string;
  entity_id?: string | null;
  actor_user_id?: string;
  source?: string;
  raw_payload?: Record<string, unknown>;
  normalized_payload?: Record<string, unknown>;
  notes?: string;
};

export type RawDataEvent = {
  id: string;
  entity_type: string;
  entity_id?: string | null;
  event_type: string;
  actor_user_id: string;
  source: string;
  raw_payload: Record<string, unknown>;
  normalized_payload: Record<string, unknown>;
  notes?: string;
  created_at: string;
  active_phase?: string | null;
};

export type ActivityLog = {
  id: string;
  entity_type: string;
  entity_id?: string | null;
  actor_user_id: string;
  message: string;
  event_type: string;
  created_at: string;
  active_phase?: string | null;
};

export type CorrectionLog = {
  id: string;
  product_id: string;
  component_id?: string | null;
  attribute_type: string;
  ai_prediction: string;
  human_correction: string;
  corrected_by: string;
  correction_reason: string;
  corrected_at: string;
};

export type ProductionJob = {
  id: string;
  product_id: string;
  stage: JobStage;
  assigned_to: string;
  instructions_text: string;
  voice_note_url?: string | null;
  reference_image_url?: string | null;
  due_date?: string | null;
  status: JobStatus;
  quoted_rate?: number | null;
  agreed_rate?: number | null;
  quality_status?: string | null;
  created_at: string;
  completed_at?: string | null;
  sample_id?: string | null;
  production_batch_id?: string | null;
};

export type Sample = {
  id: string;
  design_id: string;
  product_id?: string | null;
  status: SampleStatus;
  assigned_vendor_id?: string | null;
  assigned_karigar_id?: string | null;
  sample_cost?: number | null;
  due_date?: string | null;
  images: string[];
  review_notes: string;
  revision_history: { at: string; note: string; by: string }[];
  created_at: string;
};

export type ProductionBatch = {
  id: string;
  design_id: string;
  product_id: string;
  vendor_id?: string | null;
  karigar_id?: string | null;
  status: string;
  planned_quantity: number;
  completed_quantity: number;
  stage: JobStage;
  started_at: string;
  completed_at?: string | null;
  cost_estimate?: number | null;
};

export type InventoryUnit = {
  id: string;
  product_id: string;
  sku: string;
  barcode_qr: string;
  location: string;
  status: "available" | "reserved" | "sold" | "returned" | "qc_hold" | "alteration" | "lost";
  cost_price: number;
  selling_price: number;
  received_date: string;
  production_batch_id?: string | null;
};

export type InventoryMovement = {
  id: string;
  product_id: string;
  from_location: string;
  to_location: string;
  movement_type: string;
  quantity: number;
  reason?: string | null;
  authorized_by?: string | null;
  created_at: string;
};

export type Order = {
  id: string;
  supplier_id: string;
  manufacturer_id?: string | null;
  status: OrderStatus;
  created_by: string;
  created_at: string;
  delivery_date?: string | null;
};

export type OrderItem = {
  id: string;
  order_id: string;
  product_id: string;
  quantity_requested: number;
  quantity_confirmed?: number | null;
  expected_price?: number | null;
  confirmed_price?: number | null;
  notes?: string | null;
};

export type Customer = {
  id: string;
  name: string;
  phone: string;
  occasion?: string | null;
  budget_range?: string | null;
  preferences: Record<string, unknown>;
};

export type CustomerInteraction = {
  id: string;
  customer_id?: string | null;
  product_id: string;
  salesperson_id: string;
  interaction_type: InteractionType;
  reason?: string | null;
  created_at: string;
};

export type SalesEvent = {
  id: string;
  product_id: string;
  inventory_unit_id?: string | null;
  customer_id?: string | null;
  salesperson_id: string;
  event_type: InteractionType;
  amount?: number | null;
  reason?: string | null;
  created_at: string;
};

export type CustomerFeedback = {
  id: string;
  product_id: string;
  customer_id?: string | null;
  feedback_tag: string;
  sentiment: "positive" | "negative" | "neutral";
  notes: string;
  created_at: string;
};

export type QCIssue = {
  id: string;
  product_id?: string | null;
  inventory_unit_id?: string | null;
  production_batch_id?: string | null;
  issue_type: string;
  severity: "low" | "medium" | "high" | "critical";
  affected_component: string;
  description: string;
  images: string[];
  detected_by: string;
  resolution_status: "open" | "in_progress" | "resolved" | "ignored";
  resolution_notes?: string | null;
  created_at: string;
  resolved_at?: string | null;
};

export type VocabularyTerm = {
  id: string;
  canonical_name: string;
  category: string;
  synonyms: string[];
  description: string;
  examples: string[];
  active: boolean;
  review_status: "pending_review" | "canonical" | "rejected";
};

export type SynonymMap = {
  id: string;
  raw_term: string;
  canonical_term_id: string;
  category: string;
};

export type LegacyERPRecord = {
  id: string;
  source_file: string;
  raw_row: Record<string, unknown>;
  raw_text: string;
  linked_product_id?: string | null;
  linked_design_id?: string | null;
  enrichment_status: LegacyEnrichmentStatus;
  imported_at: string;
};

export type Attachment = {
  id: string;
  entity_type: string;
  entity_id: string;
  file_url: string;
  file_type: "image" | "voice_note" | "document" | "csv" | "xlsx";
  notes?: string | null;
  created_at: string;
};
