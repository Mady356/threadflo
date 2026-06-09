"use client";

import React, { createContext, useContext, useMemo, useState } from "react";
import {
  activityLog as seedActivity,
  attachments,
  businessEvents as seedEvents,
  components as seedComponents,
  customerFeedback as seedFeedback,
  customerInteractions as seedInteractions,
  customers,
  designAttributes as seedAttributes,
  designs as seedDesigns,
  fingerprints,
  harmonyMatrices,
  inventoryMovements as seedMovements,
  inventoryUnits as seedUnits,
  karigars,
  legacyERPRecords as seedLegacy,
  orderItems as seedOrderItems,
  orders as seedOrders,
  partners,
  productionBatches as seedBatches,
  productionJobs as seedJobs,
  qcIssues as seedQcIssues,
  rawDataEvents as seedRawEvents,
  roles,
  salesEvents as seedSalesEvents,
  samples as seedSamples,
  synonymMap,
  products as seedProducts,
  users,
  vocabularyTerms as seedVocabulary
} from "@/lib/mock-data";
import { createEvent } from "@/lib/events";
import { getClientActivePhase } from "@/lib/phase-utils";
import { createProductId, productCodesFromId } from "@/lib/product-ids";
import type {
  ActivityLog,
  BusinessEvent,
  CorrectionLog,
  CustomerFeedback,
  CustomerInteraction,
  Design,
  DesignAttribute,
  InteractionType,
  InventoryMovement,
  InventoryUnit,
  JobStage,
  Order,
  OrderItem,
  OrderStatus,
  Product,
  ProductComponent,
  ProductionBatch,
  ProductionJob,
  QCIssue,
  RawDataEvent,
  SalesEvent,
  Sample,
  VocabularyTerm,
  LegacyERPRecord
} from "@/lib/types";

type LogEventInput = {
  entity_type: string;
  entity_id?: string | null;
  product_id?: string | null;
  actor_user_id?: string;
  user_id?: string;
  event_type: string;
  source: string;
  raw_payload?: Record<string, unknown>;
  normalized_payload?: Record<string, unknown>;
  event_data?: Record<string, unknown>;
  notes?: string;
};

export type DesignDraft = {
  name: string;
  category: string;
  garment_type: string;
  collection: string;
  vendor_id?: string;
  karigar_id?: string;
  source_of_idea: string;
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
  components: Array<Pick<ProductComponent, "component_type" | "motif" | "color_palette" | "fabric" | "weave" | "technique" | "density" | "notes">>;
};

type AppStore = {
  products: Product[];
  designs: Design[];
  partners: typeof partners;
  karigars: typeof karigars;
  roles: typeof roles;
  users: typeof users;
  components: ProductComponent[];
  designAttributes: DesignAttribute[];
  fingerprints: typeof fingerprints;
  harmonyMatrices: typeof harmonyMatrices;
  samples: Sample[];
  productionBatches: ProductionBatch[];
  productionJobs: ProductionJob[];
  inventoryUnits: InventoryUnit[];
  inventoryMovements: InventoryMovement[];
  qcIssues: QCIssue[];
  orders: Order[];
  orderItems: OrderItem[];
  customers: typeof customers;
  customerInteractions: CustomerInteraction[];
  salesEvents: SalesEvent[];
  customerFeedback: CustomerFeedback[];
  vocabularyTerms: VocabularyTerm[];
  synonymMap: typeof synonymMap;
  legacyERPRecords: LegacyERPRecord[];
  attachments: typeof attachments;
  businessEvents: BusinessEvent[];
  rawDataEvents: RawDataEvent[];
  activityLog: ActivityLog[];
  corrections: CorrectionLog[];
  logEvent: (input: LogEventInput) => BusinessEvent;
  createDesignProduct: (draft: DesignDraft) => string;
  approveDesignForSampling: (designId: string) => void;
  requestSample: (designId: string) => void;
  updateSample: (sampleId: string, patch: Partial<Sample>) => void;
  discoverAction: (productId: string, action: "ignore" | "save" | "sample" | "order") => void;
  verifyAttribute: (attributeId: string) => void;
  correctAttribute: (attributeId: string, value: string, reason: string) => void;
  verifyComponent: (componentId: string) => void;
  moveProduction: (productId: string, stage: JobStage) => void;
  updateJob: (jobId: string, patch: Partial<ProductionJob>) => void;
  createInventoryUnit: (productId: string) => void;
  addQCIssue: (input: Pick<QCIssue, "product_id" | "inventory_unit_id" | "production_batch_id" | "issue_type" | "severity" | "affected_component" | "description">) => void;
  resolveQCIssue: (issueId: string, notes: string) => void;
  addInteraction: (productId: string, interaction_type: InteractionType, reason?: string) => void;
  reorderProduct: (productId: string, quantity?: number) => void;
  updateOrder: (orderId: string, status: OrderStatus, patch?: Partial<OrderItem>) => void;
  addVocabularyTerm: (term: Pick<VocabularyTerm, "canonical_name" | "category" | "description"> & { synonyms?: string[] }) => void;
  importLegacyRows: (rows: Record<string, unknown>[], sourceFile: string) => void;
  linkLegacyRecord: (recordId: string, link: { productId?: string; designId?: string; enrichment_status?: LegacyERPRecord["enrichment_status"] }) => void;
};

const StoreContext = createContext<AppStore | null>(null);

export function AppStoreProvider({ children }: { children: React.ReactNode }) {
  const [products, setProducts] = useState(seedProducts);
  const [designs, setDesigns] = useState(seedDesigns);
  const [components, setComponents] = useState(seedComponents);
  const [designAttributes, setDesignAttributes] = useState(seedAttributes);
  const [samples, setSamples] = useState(seedSamples);
  const [productionBatches, setProductionBatches] = useState(seedBatches);
  const [productionJobs, setProductionJobs] = useState(seedJobs);
  const [inventoryUnits, setInventoryUnits] = useState(seedUnits);
  const [inventoryMovements, setInventoryMovements] = useState(seedMovements);
  const [qcIssues, setQcIssues] = useState(seedQcIssues);
  const [orders, setOrders] = useState(seedOrders);
  const [orderItems, setOrderItems] = useState(seedOrderItems);
  const [customerInteractions, setCustomerInteractions] = useState(seedInteractions);
  const [salesEvents, setSalesEvents] = useState(seedSalesEvents);
  const [customerFeedback, setCustomerFeedback] = useState(seedFeedback);
  const [vocabularyTerms, setVocabularyTerms] = useState(seedVocabulary);
  const [legacyERPRecords, setLegacyERPRecords] = useState(seedLegacy);
  const [businessEvents, setBusinessEvents] = useState(seedEvents);
  const [rawDataEvents, setRawDataEvents] = useState(seedRawEvents);
  const [activityLog, setActivityLog] = useState(seedActivity);
  const [corrections, setCorrections] = useState<CorrectionLog[]>([]);

  const logEvent = (input: LogEventInput) => {
    const eventData = input.event_data ?? input.normalized_payload ?? input.raw_payload ?? {};
    const event = createEvent({
      product_id: input.product_id ?? (input.entity_type === "product" ? input.entity_id ?? null : null),
      user_id: input.user_id ?? input.actor_user_id ?? "u-owner",
      actor_user_id: input.actor_user_id ?? input.user_id ?? "u-owner",
      entity_type: input.entity_type,
      entity_id: input.entity_id ?? null,
      event_type: input.event_type,
      event_data: eventData,
      source: input.source,
      raw_payload: input.raw_payload ?? eventData,
      normalized_payload: input.normalized_payload ?? eventData,
      notes: input.notes
    });
    const active_phase = getClientActivePhase();
    const raw: RawDataEvent = {
      id: `raw-${event.id}`,
      entity_type: event.entity_type ?? input.entity_type,
      entity_id: event.entity_id,
      event_type: event.event_type,
      actor_user_id: event.actor_user_id ?? event.user_id,
      source: event.source ?? input.source,
      raw_payload: { ...(event.raw_payload ?? event.event_data), active_phase },
      normalized_payload: { ...(event.normalized_payload ?? event.event_data), active_phase },
      notes: event.notes,
      created_at: event.created_at,
      active_phase,
    };
    const activity: ActivityLog = {
      id: `act-${event.id}`,
      entity_type: raw.entity_type,
      entity_id: raw.entity_id,
      actor_user_id: raw.actor_user_id,
      message: input.notes ?? event.event_type.replaceAll("_", " "),
      event_type: event.event_type,
      created_at: event.created_at,
      active_phase,
    };
    setBusinessEvents((current) => [event, ...current]);
    setRawDataEvents((current) => [raw, ...current]);
    setActivityLog((current) => [activity, ...current]);
    return event;
  };

  const createDesignProduct = (draft: DesignDraft) => {
    const stamp = Date.now();
    const designId = `des-${stamp}`;
    const productId = createProductId(products, "ent-advayam", draft.category, draft.garment_type);
    const codes = productCodesFromId(productId);
    const productSku = codes.palkiSku || codes.barcode;
    const design: Design = {
      id: designId,
      design_code: `DSN-${String(designs.length + 1).padStart(4, "0")}`,
      name: draft.name,
      category: draft.category,
      garment_type: draft.garment_type,
      collection: draft.collection,
      status: "draft",
      source_of_idea: draft.source_of_idea,
      vendor_id: draft.vendor_id ?? null,
      karigar_id: draft.karigar_id ?? null,
      main_color: draft.main_color,
      secondary_colors: draft.secondary_colors,
      motif_family: draft.motif_family,
      motif_name: draft.motif_name,
      border_type: draft.border_type,
      pallu_type: draft.pallu_type,
      body_design: draft.body_design,
      fabric: draft.fabric,
      weave: draft.weave,
      technique: draft.technique,
      density: draft.density,
      occasion: draft.occasion,
      region_style: draft.region_style,
      price_band: draft.price_band,
      target_customer: draft.target_customer,
      notes: draft.notes,
      verification_status: "needs_review",
      created_at: new Date().toISOString()
    };
    const product: Product = {
      id: productId,
      design_id: designId,
      sku: productSku,
      title: draft.name,
      category: draft.category,
      status: "saved",
      origin_entity: "guided intake",
      current_entity: "Advayam by Palki",
      current_location: "Design desk",
      manufacturer_id: draft.vendor_id,
      supplier_id: draft.vendor_id,
      parent_product_id: null,
      created_at: design.created_at,
      image_url: "",
      price: draft.price_band === "60k+" ? 68000 : draft.price_band === "30k-60k" ? 42000 : 24000,
      stock: 0,
      occasion: draft.occasion,
      fabric: draft.fabric,
      color: draft.main_color
    };
    const nextComponents: ProductComponent[] = draft.components.map((component, index) => ({
      ...component,
      id: `${productId}-comp-${index + 1}`,
      product_id: productId,
      design_id: designId,
      source: "human",
      confidence_score: 1,
      human_verified: true
    }));
    setDesigns((current) => [design, ...current]);
    setProducts((current) => [product, ...current]);
    setComponents((current) => [...nextComponents, ...current]);
    logEvent({
      entity_type: "design",
      entity_id: designId,
      product_id: productId,
      actor_user_id: "u-designer",
      event_type: "design_product_created",
      source: "guided_create",
      raw_payload: draft,
      normalized_payload: { design_id: designId, product_id: productId, sku: productSku },
      notes: `Created design and product ${productSku}`
    });
    return productId;
  };

  const approveDesignForSampling = (designId: string) => {
    setDesigns((current) => current.map((design) => (design.id === designId ? { ...design, status: "approved_for_sampling", verification_status: "human_confirmed", approved_at: new Date().toISOString() } : design)));
    logEvent({ entity_type: "design", entity_id: designId, actor_user_id: "u-owner", event_type: "design_approved_for_sampling", source: "passport", normalized_payload: { status: "approved_for_sampling" }, notes: "Design approved for sampling" });
  };

  const requestSample = (designId: string) => {
    const product = products.find((item) => item.design_id === designId);
    const design = designs.find((item) => item.id === designId);
    const sample: Sample = {
      id: `sample-${Date.now()}`,
      design_id: designId,
      product_id: product?.id ?? null,
      status: "sample_requested",
      assigned_vendor_id: design?.vendor_id,
      assigned_karigar_id: design?.karigar_id,
      sample_cost: null,
      due_date: null,
      images: [],
      review_notes: "",
      revision_history: [],
      created_at: new Date().toISOString()
    };
    setSamples((current) => [sample, ...current]);
    if (product) setProducts((current) => current.map((item) => (item.id === product.id ? { ...item, status: "sample_requested" } : item)));
    logEvent({ entity_type: "sample", entity_id: sample.id, product_id: product?.id, actor_user_id: "u-designer", event_type: "sample_requested", source: "passport", normalized_payload: sample, notes: "Sample requested from design" });
  };

  const updateSample = (sampleId: string, patch: Partial<Sample>) => {
    const sample = samples.find((item) => item.id === sampleId);
    setSamples((current) => current.map((item) => (item.id === sampleId ? { ...item, ...patch } : item)));
    logEvent({ entity_type: "sample", entity_id: sampleId, product_id: sample?.product_id, actor_user_id: "u-designer", event_type: "sample_updated", source: "sampling", normalized_payload: patch, notes: "Sample workflow updated" });
  };

  const reorderProduct = (productId: string, quantity = 2) => {
    const product = products.find((item) => item.id === productId);
    if (!product) return;
    const order: Order = { id: `ord-${Date.now()}`, supplier_id: product.supplier_id ?? "p-1", manufacturer_id: product.manufacturer_id, status: "draft", created_by: "u-owner", created_at: new Date().toISOString() };
    const item: OrderItem = { id: `item-${order.id}`, order_id: order.id, product_id: productId, quantity_requested: quantity, expected_price: product.price, notes: "Reorder from product passport" };
    setOrders((current) => [order, ...current]);
    setOrderItems((current) => [item, ...current]);
    logEvent({ entity_type: "order", entity_id: order.id, product_id: productId, actor_user_id: "u-owner", event_type: "order_draft_created", source: "reorder", normalized_payload: { order_id: order.id, quantity }, notes: "Reorder draft created" });
  };

  const discoverAction: AppStore["discoverAction"] = (productId, action) => {
    const statusMap = { ignore: "dead_stock", save: "saved", sample: "sample_requested", order: "ordered" } as const;
    const product = products.find((item) => item.id === productId);
    setProducts((current) => current.map((item) => (item.id === productId ? { ...item, status: statusMap[action] } : item)));
    logEvent({ entity_type: "product", entity_id: productId, product_id: productId, actor_user_id: "u-owner", event_type: `discover_${action}`, source: "discover", raw_payload: { action }, normalized_payload: { status: statusMap[action] }, notes: `Discover action: ${action}` });
    if (action === "sample" && product) requestSample(product.design_id);
    if (action === "order") reorderProduct(productId, 3);
  };

  const verifyAttribute = (attributeId: string) => {
    const attribute = designAttributes.find((item) => item.id === attributeId);
    setDesignAttributes((current) => current.map((item) => (item.id === attributeId ? { ...item, human_verified: true, verified_by: "u-designer", verified_at: new Date().toISOString() } : item)));
    if (attribute) logEvent({ entity_type: "design_attribute", entity_id: attributeId, product_id: attribute.product_id, actor_user_id: "u-designer", event_type: "attribute_verified", source: "passport", normalized_payload: { attribute_id: attributeId, human_verified: true }, notes: "Attribute verified" });
  };

  const verifyComponent = (componentId: string) => {
    const component = components.find((item) => item.id === componentId);
    setComponents((current) => current.map((item) => (item.id === componentId ? { ...item, human_verified: true, confidence_score: 1, source: "human" } : item)));
    if (component) logEvent({ entity_type: "product_component", entity_id: componentId, product_id: component.product_id, actor_user_id: "u-designer", event_type: "component_verified", source: "passport", normalized_payload: { human_verified: true }, notes: `${component.component_type} component verified` });
  };

  const correctAttribute = (attributeId: string, value: string, reason: string) => {
    const attribute = designAttributes.find((item) => item.id === attributeId);
    if (!attribute || !value.trim()) return;
    const correction: CorrectionLog = { id: `corr-${Date.now()}`, product_id: attribute.product_id, component_id: attribute.component_id, attribute_type: attribute.attribute_type, ai_prediction: attribute.attribute_value, human_correction: value, corrected_by: "u-designer", correction_reason: reason, corrected_at: new Date().toISOString() };
    setCorrections((current) => [correction, ...current]);
    setDesignAttributes((current) => current.map((item) => (item.id === attributeId ? { ...item, attribute_value: value, source_method: "human", confidence_score: 1, human_verified: true, verified_by: "u-designer", verified_at: correction.corrected_at } : item)));
    logEvent({ entity_type: "correction_log", entity_id: correction.id, product_id: attribute.product_id, actor_user_id: "u-designer", event_type: "attribute_corrected", source: "passport", raw_payload: correction, normalized_payload: { attribute_id: attributeId, value }, notes: "AI attribute corrected by human" });
  };

  const moveProduction = (productId: string, stage: JobStage) => {
    const existing = productionJobs.find((job) => job.product_id === productId);
    const product = products.find((item) => item.id === productId);
    const batch = productionBatches.find((item) => item.product_id === productId);
    if (existing) setProductionJobs((current) => current.map((job) => (job.id === existing.id ? { ...job, stage, production_batch_id: batch?.id ?? job.production_batch_id, status: stage === "completed" ? "completed" : job.status, completed_at: stage === "completed" ? new Date().toISOString() : job.completed_at } : job)));
    else {
      const job: ProductionJob = { id: `job-${Date.now()}`, product_id: productId, stage, assigned_to: "Unassigned", instructions_text: "New movement from product card", status: "pending", created_at: new Date().toISOString(), production_batch_id: batch?.id };
      setProductionJobs((current) => [job, ...current]);
    }
    if (!batch && product) {
      setProductionBatches((current) => [{ id: `batch-${Date.now()}`, design_id: product.design_id, product_id: product.id, vendor_id: product.manufacturer_id, status: "open", planned_quantity: 1, completed_quantity: 0, stage, started_at: new Date().toISOString() }, ...current]);
    } else {
      setProductionBatches((current) => current.map((item) => (item.product_id === productId ? { ...item, stage, status: stage === "completed" ? "closed" : "in_progress", completed_at: stage === "completed" ? new Date().toISOString() : item.completed_at } : item)));
    }
    setProducts((current) => current.map((item) => (item.id === productId ? { ...item, status: stage === "completed" ? "in_stock" : "in_production", current_location: stage } : item)));
    logEvent({ entity_type: "production_job", entity_id: existing?.id ?? productId, product_id: productId, actor_user_id: "u-stock", event_type: "production_stage_moved", source: "production_queue", raw_payload: { stage }, normalized_payload: { stage }, notes: `Moved product to ${stage.replaceAll("_", " ")}` });
  };

  const updateJob = (jobId: string, patch: Partial<ProductionJob>) => {
    const job = productionJobs.find((item) => item.id === jobId);
    setProductionJobs((current) => current.map((item) => (item.id === jobId ? { ...item, ...patch } : item)));
    if (job) logEvent({ entity_type: "production_job", entity_id: jobId, product_id: job.product_id, actor_user_id: "u-stock", event_type: "production_job_updated", source: "production_queue", normalized_payload: patch, notes: "Production job updated" });
  };

  const createInventoryUnit = (productId: string) => {
    const product = products.find((item) => item.id === productId);
    if (!product) return;
    const unit: InventoryUnit = { id: `unit-${Date.now()}`, product_id: productId, sku: `${product.sku}-${inventoryUnits.filter((item) => item.product_id === productId).length + 1}`, barcode_qr: `QR-${Date.now()}`, location: "Stock room", status: "available", cost_price: Math.round(product.price * 0.58), selling_price: product.price, received_date: new Date().toISOString(), production_batch_id: productionBatches.find((item) => item.product_id === productId)?.id };
    setInventoryUnits((current) => [unit, ...current]);
    setProducts((current) => current.map((item) => (item.id === productId ? { ...item, status: "in_stock", stock: item.stock + 1 } : item)));
    setInventoryMovements((current) => [{ id: `move-${Date.now()}`, product_id: productId, from_location: "Production", to_location: unit.location, movement_type: "inward", quantity: 1, authorized_by: "u-stock", created_at: unit.received_date }, ...current]);
    logEvent({ entity_type: "inventory_unit", entity_id: unit.id, product_id: productId, actor_user_id: "u-stock", event_type: "inventory_unit_created", source: "inventory", normalized_payload: unit, notes: "Inventory unit created" });
  };

  const addQCIssue: AppStore["addQCIssue"] = (input) => {
    const issue: QCIssue = { id: `qc-${Date.now()}`, ...input, images: [], detected_by: "u-stock", resolution_status: "open", created_at: new Date().toISOString() };
    setQcIssues((current) => [issue, ...current]);
    logEvent({ entity_type: "qc_issue", entity_id: issue.id, product_id: issue.product_id, actor_user_id: "u-stock", event_type: "qc_issue_logged", source: "qc", raw_payload: input, normalized_payload: issue, notes: `QC issue logged: ${issue.issue_type}` });
  };

  const resolveQCIssue = (issueId: string, notes: string) => {
    const issue = qcIssues.find((item) => item.id === issueId);
    setQcIssues((current) => current.map((item) => (item.id === issueId ? { ...item, resolution_status: "resolved", resolution_notes: notes, resolved_at: new Date().toISOString() } : item)));
    if (issue) logEvent({ entity_type: "qc_issue", entity_id: issueId, product_id: issue.product_id, actor_user_id: "u-stock", event_type: "qc_issue_resolved", source: "qc", normalized_payload: { notes }, notes: "QC issue resolved" });
  };

  const addInteraction = (productId: string, interaction_type: InteractionType, reason?: string) => {
    const product = products.find((item) => item.id === productId);
    const unit = inventoryUnits.find((item) => item.product_id === productId && item.status === "available");
    const interaction: CustomerInteraction = { id: `ci-${Date.now()}`, customer_id: "c-1", product_id: productId, salesperson_id: "u-sales", interaction_type, reason, created_at: new Date().toISOString() };
    const sale: SalesEvent = { id: `sale-${interaction.id}`, product_id: productId, inventory_unit_id: unit?.id ?? null, customer_id: "c-1", salesperson_id: "u-sales", event_type: interaction_type, amount: interaction_type === "sold" ? product?.price ?? null : null, reason, created_at: interaction.created_at };
    const feedback: CustomerFeedback | null = interaction_type === "shown" ? null : { id: `feedback-${interaction.id}`, product_id: productId, customer_id: "c-1", feedback_tag: reason ?? interaction_type, sentiment: interaction_type === "rejected" || interaction_type === "returned" ? "negative" : interaction_type === "liked" || interaction_type === "sold" ? "positive" : "neutral", notes: "Captured from retail quick action", created_at: interaction.created_at };
    setCustomerInteractions((current) => [interaction, ...current]);
    setSalesEvents((current) => [sale, ...current]);
    if (feedback) setCustomerFeedback((current) => [feedback, ...current]);
    if (interaction_type === "sold") {
      setInventoryUnits((current) => current.map((item) => (item.id === unit?.id ? { ...item, status: "sold", location: "Customer" } : item)));
      setProducts((current) => current.map((item) => (item.id === productId ? { ...item, status: "sold", stock: Math.max(0, item.stock - 1) } : item)));
      setInventoryMovements((current) => [{ id: `move-${Date.now()}`, product_id: productId, from_location: unit?.location ?? "Showroom", to_location: "Customer", movement_type: "sale", quantity: 1, authorized_by: "u-sales", created_at: interaction.created_at }, ...current]);
    }
    logEvent({ entity_type: "sales_event", entity_id: sale.id, product_id: productId, actor_user_id: "u-sales", event_type: `customer_${interaction_type}`, source: "retail", raw_payload: { interaction_type, reason }, normalized_payload: sale, notes: `Retail action captured: ${interaction_type}` });
  };

  const updateOrder = (orderId: string, status: OrderStatus, patch?: Partial<OrderItem>) => {
    const order = orders.find((item) => item.id === orderId);
    const item = orderItems.find((entry) => entry.order_id === orderId);
    setOrders((current) => current.map((entry) => (entry.id === orderId ? { ...entry, status } : entry)));
    if (patch) setOrderItems((current) => current.map((entry) => (entry.order_id === orderId ? { ...entry, ...patch } : entry)));
    if (status === "received" && item) createInventoryUnit(item.product_id);
    logEvent({ entity_type: "order", entity_id: orderId, product_id: item?.product_id ?? null, actor_user_id: "u-maker", event_type: `order_${status}`, source: "orders", normalized_payload: { order_id: orderId, supplier_id: order?.supplier_id, patch }, notes: `Order marked ${status}` });
  };

  const addVocabularyTerm: AppStore["addVocabularyTerm"] = (term) => {
    const vocab: VocabularyTerm = { id: `vocab-${Date.now()}`, canonical_name: term.canonical_name, category: term.category, synonyms: term.synonyms ?? [], description: term.description, examples: [], active: true, review_status: "pending_review" };
    setVocabularyTerms((current) => [vocab, ...current]);
    logEvent({ entity_type: "vocabulary_term", entity_id: vocab.id, actor_user_id: "u-designer", event_type: "vocabulary_term_added", source: "vocabulary", raw_payload: term, normalized_payload: vocab, notes: "Vocabulary term added pending review" });
  };

  const importLegacyRows = (rows: Record<string, unknown>[], sourceFile: string) => {
    const imported = rows.map((row, index): LegacyERPRecord => ({ id: `legacy-${Date.now()}-${index}`, source_file: sourceFile, raw_row: row, raw_text: Object.values(row).join(" "), linked_product_id: null, linked_design_id: null, enrichment_status: "not_started", imported_at: new Date().toISOString() }));
    setLegacyERPRecords((current) => [...imported, ...current]);
    logEvent({ entity_type: "legacy_erp_record", entity_id: imported[0]?.id ?? null, actor_user_id: "u-owner", event_type: "legacy_erp_imported", source: "legacy_import", raw_payload: { sourceFile, rows }, normalized_payload: { count: imported.length }, notes: `${imported.length} legacy ERP rows imported as archive` });
  };

  const linkLegacyRecord: AppStore["linkLegacyRecord"] = (recordId, link) => {
    setLegacyERPRecords((current) => current.map((record) => (record.id === recordId ? { ...record, linked_product_id: link.productId ?? record.linked_product_id, linked_design_id: link.designId ?? record.linked_design_id, enrichment_status: link.enrichment_status ?? "partially_enriched" } : record)));
    logEvent({ entity_type: "legacy_erp_record", entity_id: recordId, product_id: link.productId, actor_user_id: "u-owner", event_type: "legacy_erp_linked", source: "legacy_archive", normalized_payload: link, notes: "Legacy ERP record linked for enrichment" });
  };

  const value = useMemo<AppStore>(
    () => ({
      products, designs, partners, karigars, roles, users, components, designAttributes, fingerprints, harmonyMatrices, samples, productionBatches, productionJobs, inventoryUnits, inventoryMovements, qcIssues, orders, orderItems, customers, customerInteractions, salesEvents, customerFeedback, vocabularyTerms, synonymMap, legacyERPRecords, attachments, businessEvents, rawDataEvents, activityLog, corrections,
      logEvent, createDesignProduct, approveDesignForSampling, requestSample, updateSample, discoverAction, verifyAttribute, correctAttribute, verifyComponent, moveProduction, updateJob, createInventoryUnit, addQCIssue, resolveQCIssue, addInteraction, reorderProduct, updateOrder, addVocabularyTerm, importLegacyRows, linkLegacyRecord
    }),
    [products, designs, components, designAttributes, samples, productionBatches, productionJobs, inventoryUnits, inventoryMovements, qcIssues, orders, orderItems, customerInteractions, salesEvents, customerFeedback, vocabularyTerms, legacyERPRecords, businessEvents, rawDataEvents, activityLog, corrections]
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useAppStore() {
  const value = useContext(StoreContext);
  if (!value) throw new Error("useAppStore must be used inside AppStoreProvider");
  return value;
}
