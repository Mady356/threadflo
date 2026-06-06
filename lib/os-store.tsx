"use client";
import React, { createContext, useContext, useMemo, useState } from "react";
import * as seed from "@/lib/os-data";
import type * as T from "@/lib/os-types";
import { extractInvoiceFields } from "@/lib/os-ai";
import { getClientActivePhase } from "@/lib/phase-utils";

type LogInput = { entity_type: string; entity_id?: string | null; event_type: string; actor_user_id?: string | null; source: string; raw_payload: Record<string, unknown>; normalized_payload?: Record<string, unknown> | null; notes?: string | null };
type CreateInwardProductInput = {
  title: string;
  category: string;
  product_type?: string;
  price: number;
  quantity: number;
  supplier_id?: string;
  location_id?: string;
  color_note?: string;
  notes?: string;
  media_url?: string | null;
  ocr_media_url?: string | null;
  media_type?: T.ProductMedia["media_type"];
  media_purpose?: T.MediaPurpose;
  file_name?: string | null;
  mime_type?: string | null;
  run_ocr?: boolean;
};
type Store = ReturnType<typeof useBuildStore>;
const Ctx = createContext<Store | null>(null);
const id = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

function useBuildStore() {
  const [businessGroup] = useState(seed.businessGroup);
  const [companyEntities] = useState(seed.companyEntities);
  const [users] = useState(seed.users);
  const [entityAccess] = useState(seed.entityAccess);
  const [parties] = useState(seed.parties);
  const [locations] = useState(seed.locations);
  const [products, setProducts] = useState(seed.products);
  const [components, setComponents] = useState(seed.components);
  const [media, setMedia] = useState(seed.media);
  const [purchases, setPurchases] = useState(seed.purchases);
  const [purchaseLines, setPurchaseLines] = useState(seed.purchaseLines);
  const [inventoryUnits, setInventoryUnits] = useState(seed.inventoryUnits);
  const [movements, setMovements] = useState(seed.movements);
  const [designs] = useState(seed.designs);
  const [khakas] = useState(seed.khakas);
  const [jobs, setJobs] = useState(seed.jobs);
  const [qcRecords, setQcRecords] = useState(seed.qcRecords);
  const [saleEntries, setSaleEntries] = useState(seed.saleEntries);
  const [saleLines, setSaleLines] = useState(seed.saleLines);
  const [interactions, setInteractions] = useState(seed.interactions);
  const [orders, setOrders] = useState(seed.orders);
  const [orderItems] = useState(seed.orderItems);
  const [boards] = useState(seed.boards);
  const [boardMessages, setBoardMessages] = useState(seed.boardMessages);
  const [accounting, setAccounting] = useState(seed.accounting);
  const [legacy, setLegacy] = useState(seed.legacy);
  const [rawEvents, setRawEvents] = useState(seed.rawEvents);
  const [activity, setActivity] = useState(seed.activity);
  const [jobIssueSlips, setJobIssueSlips] = useState<T.JobIssueSlip[]>([]);
  const [jobReceiveRecords, setJobReceiveRecords] = useState<T.JobReceiveRecord[]>([]);
  const [alterationRequests, setAlterationRequests] = useState<T.AlterationRequest[]>([]);
  const [purchaseReturns, setPurchaseReturns] = useState<T.PurchaseReturn[]>([]);
  const [debitCreditNotes, setDebitCreditNotes] = useState<T.DebitCreditNote[]>([]);
  const [activeUserId] = useState("u-owner");
  const [activeEntityId, setActiveEntityId] = useState(seed.users.find((u) => u.id === activeUserId)?.default_company_entity_id || seed.companyEntities[0]?.id);
  const activeUser = users.find((u) => u.id === activeUserId) || users[0];
  const defaultEntity = companyEntities.find((e) => e.id === activeEntityId) || companyEntities[0];
  const defaultStockLocation = locations.find((l) => l.company_entity_id === defaultEntity?.id && ["godown", "shop_floor", "display"].includes(l.location_type)) || locations[0];
  const retailEntity = companyEntities.find((e) => e.entity_type === "retail") || defaultEntity;
  const retailLocation = locations.find((l) => l.company_entity_id === retailEntity?.id && ["shop_floor", "display"].includes(l.location_type)) || defaultStockLocation;

  const logEvent = (input: LogInput) => {
    const created_at = new Date().toISOString();
    const active_phase = getClientActivePhase();
    const raw: T.RawDataEvent = {
      id: id("raw"),
      created_at,
      active_phase,
      ...input,
      raw_payload: { ...input.raw_payload, active_phase },
      normalized_payload: { ...(input.normalized_payload ?? {}), active_phase },
    };
    const act: T.ActivityLog = {
      id: id("act"),
      entity_type: input.entity_type,
      entity_id: input.entity_id,
      action: input.event_type,
      actor_user_id: input.actor_user_id,
      summary: input.notes || input.event_type.replaceAll("_", " "),
      created_at,
      active_phase,
    };
    setRawEvents((x) => [raw, ...x]);
    setActivity((x) => [act, ...x]);
    return raw;
  };

  const addPhotoEvidence = (input: Partial<T.ProductMedia> & { purpose: T.MediaPurpose }) => {
    const item: T.ProductMedia = { id: id("media"), media_type: "image", media_url: `mock://${input.purpose}/${Date.now()}`, uploaded_by: "u-warehouse", uploaded_at: new Date().toISOString(), notes: "Photo placeholder attached to workflow action", ...input } as T.ProductMedia;
    setMedia((x) => [item, ...x]);
    logEvent({ entity_type: input.product_id ? "product" : input.entity_type || "media", entity_id: input.product_id || input.entity_id || item.id, event_type: "photo_evidence_added", actor_user_id: item.uploaded_by, source: "photo_upload", raw_payload: item, normalized_payload: { media_id: item.id, purpose: item.purpose }, notes: `Photo added: ${item.purpose}` });
    return item.id;
  };

  const createPurchaseDraft = () => {
    const mediaId = addPhotoEvidence({ entity_type: "purchase_entry", entity_id: null, purpose: "invoice", uploaded_by: "u-warehouse", notes: "Invoice photo placeholder" });
    const pur: T.PurchaseEntry = { id: id("pur"), company_entity_id: defaultEntity.id, supplier_id: "party-supplier", invoice_number: "NEW-DRAFT", invoice_date: new Date().toISOString().slice(0, 10), gstin_supplier: "07AAACR1111A1Z5", gstin_buyer: defaultEntity.gstin, hsn_summary: { "5407": 12 }, subtotal: 12000, tax_total: 1440, total: 13440, status: "pending_review", source_media_id: mediaId, raw_ocr_payload: {}, created_by: activeUser.id, created_at: new Date().toISOString() };
    const product: T.Product = { id: id("prod"), title: "Manual inward product", product_type: "saree", category: "saree", status: "pending_inward", origin_entity_id: defaultEntity.id, current_entity_id: defaultEntity.id, current_location_id: defaultStockLocation.id, parent_product_id: null, advayam_design_id: null, palki_sku: null, barcode: null, supplier_id: "party-supplier", created_at: pur.created_at, updated_at: pur.created_at, color_note: "manual note", price_band: "₹8k-₹15k" };
    const line: T.PurchaseLineItem = { id: id("pl"), purchase_entry_id: pur.id, product_id: product.id, raw_description: product.title, normalized_description: product.title, supplier_code: "SUP-NEW", internal_code: "STORE-SUP-NEW", quantity: 1, unit: "pcs", rate: 12000, hsn_code: "5407", gst_rate: 12, line_total: 13440, is_new_product: true };
    setProducts((x) => [product, ...x]); setPurchases((x) => [pur, ...x]); setPurchaseLines((x) => [line, ...x]);
    logEvent({ entity_type: "purchase_entry", entity_id: pur.id, event_type: "purchase_draft_created", actor_user_id: "u-warehouse", source: "inward", raw_payload: { pur, line }, normalized_payload: { status: pur.status }, notes: "Purchase draft created from invoice photo/manual entry" });
  };

  const confirmPurchase = (purchaseId: string) => {
    const pur = purchases.find((p) => p.id === purchaseId); if (!pur) return;
    setPurchases((x) => x.map((p) => p.id === purchaseId ? { ...p, status: "confirmed" } : p));
    purchaseLines.filter((l) => l.purchase_entry_id === purchaseId && l.product_id).forEach((line) => {
      const unit: T.InventoryUnit = { id: id("unit"), product_id: line.product_id!, company_entity_id: pur.company_entity_id, location_id: defaultStockLocation.id, sku: line.internal_code || line.supplier_code || id("SKU"), barcode: line.internal_code || null, quantity: line.quantity, status: "in_stock", cost_price: line.rate, selling_price: Math.round(line.rate * 1.6), received_date: pur.invoice_date, created_at: new Date().toISOString() };
      const mov: T.InventoryMovement = { id: id("mov"), product_id: line.product_id!, from_entity_id: null, to_entity_id: pur.company_entity_id, from_location_id: null, to_location_id: defaultStockLocation.id, movement_type: "inward", quantity: line.quantity, reason: "Purchase confirmed", authorized_by: activeUser.id, related_document_id: pur.id, created_at: unit.created_at };
      setInventoryUnits((x) => [unit, ...x]); setMovements((x) => [mov, ...x]); setProducts((x) => x.map((p) => p.id === line.product_id ? { ...p, status: "in_stock", current_entity_id: pur.company_entity_id, current_location_id: defaultStockLocation.id, updated_at: unit.created_at } : p));
    });
    setAccounting((x) => [{ id: id("acct"), company_entity_id: pur.company_entity_id, transaction_type: "purchase", related_entity_type: "purchase_entry", related_entity_id: pur.id, transaction_date: pur.invoice_date || new Date().toISOString().slice(0, 10), debit_account: "Stock", credit_account: "Supplier", amount: pur.total, gst_fields: { gstin_supplier: pur.gstin_supplier, gstin_buyer: pur.gstin_buyer, hsn_summary: pur.hsn_summary, taxable_value: pur.subtotal, tax_total: pur.tax_total, total: pur.total }, export_status: "not_exported", created_at: new Date().toISOString() }, ...x]);
    logEvent({ entity_type: "purchase_entry", entity_id: pur.id, event_type: "purchase_confirmed", actor_user_id: "u-warehouse", source: "inward", raw_payload: pur, normalized_payload: { status: "confirmed" }, notes: "Purchase confirmed, inventory and accounting created" });
  };

  const applyInvoiceOCR = async (purchaseId: string) => {
    const pur = purchases.find((p) => p.id === purchaseId); if (!pur) return;
    const sourceMedia = media.find((m) => m.id === pur.source_media_id);
    const result = await extractInvoiceFields(sourceMedia?.id || pur.source_media_id || "manual-invoice", sourceMedia?.media_url, sourceMedia?.notes);
    setPurchases((x) => x.map((p) => p.id === purchaseId ? {
      ...p,
      invoice_number: result.invoice_number || p.invoice_number,
      invoice_date: result.invoice_date || p.invoice_date,
      gstin_supplier: result.gstin_supplier || p.gstin_supplier,
      gstin_buyer: result.gstin_buyer || p.gstin_buyer,
      hsn_summary: result.hsn_summary || p.hsn_summary,
      subtotal: typeof result.subtotal === "number" ? result.subtotal : p.subtotal,
      tax_total: typeof result.tax_total === "number" ? result.tax_total : p.tax_total,
      total: typeof result.total === "number" ? result.total : p.total,
      raw_ocr_payload: result as unknown as Record<string, unknown>,
    } : p));
    logEvent({
      entity_type: "purchase_entry",
      entity_id: pur.id,
      event_type: result.status === "extracted" ? "invoice_ocr_extracted" : "invoice_ocr_review_requested",
      actor_user_id: "u-warehouse",
      source: "ocr_vision",
      raw_payload: result as unknown as Record<string, unknown>,
      normalized_payload: { media_id: result.media_id, status: result.status, confidence: result.confidence, review_required: true },
      notes: result.status === "extracted" ? "OCR assist extracted invoice fields for human review" : "OCR assist kept purchase in manual review mode",
    });
  };

  const createInwardProduct = async (input: CreateInwardProductInput) => {
    const created_at = new Date().toISOString();
    const productId = id("prod");
    const purchaseId = id("pur");
    const mediaId = input.media_url ? id("media") : null;
    const supplierId = input.supplier_id || parties.find((p) => p.party_type === "supplier")?.id || parties[0]?.id || "party-unknown";
    const locationId = input.location_id || defaultStockLocation.id;
    const mediaType = input.media_type || (input.mime_type === "application/pdf" ? "pdf" : "image");
    const shouldRunOCR = Boolean(input.run_ocr && (input.ocr_media_url || input.media_url) && mediaType === "image");
    const ocrResult = shouldRunOCR ? await extractInvoiceFields(mediaId || "uploaded-media", input.ocr_media_url || input.media_url, input.notes || input.file_name || null) : null;
    const quantity = Number.isFinite(input.quantity) && input.quantity > 0 ? input.quantity : 1;
    const rate = Number.isFinite(input.price) && input.price >= 0 ? input.price : 0;
    const gstRate = 12;
    const subtotal = Math.round(rate * quantity * 100) / 100;
    const tax_total = Math.round(subtotal * gstRate) / 100;
    const total = Math.round((subtotal + tax_total) * 100) / 100;
    const title = input.title.trim() || String(ocrResult?.line_items?.[0]?.raw_description || "New inward product");
    const category = input.category.trim() || "saree";
    const product: T.Product = {
      id: productId,
      title,
      product_type: input.product_type || category,
      category,
      status: "in_stock",
      origin_entity_id: defaultEntity.id,
      current_entity_id: defaultEntity.id,
      current_location_id: locationId,
      parent_product_id: null,
      advayam_design_id: null,
      palki_sku: null,
      barcode: null,
      supplier_id: supplierId,
      created_at,
      updated_at: created_at,
      color_note: input.color_note || "manual review",
      price_band: rate ? `₹${Math.round(rate).toLocaleString("en-IN")}` : "Price pending",
    };
    const purchase: T.PurchaseEntry = {
      id: purchaseId,
      company_entity_id: defaultEntity.id,
      supplier_id: supplierId,
      invoice_number: ocrResult?.invoice_number || `INW-${Date.now()}`,
      invoice_date: ocrResult?.invoice_date || created_at.slice(0, 10),
      gstin_supplier: ocrResult?.gstin_supplier || parties.find((p) => p.id === supplierId)?.gstin || null,
      gstin_buyer: ocrResult?.gstin_buyer || defaultEntity.gstin,
      hsn_summary: ocrResult?.hsn_summary || { needs_review: true },
      subtotal: typeof ocrResult?.subtotal === "number" ? ocrResult.subtotal : subtotal,
      tax_total: typeof ocrResult?.tax_total === "number" ? ocrResult.tax_total : tax_total,
      total: typeof ocrResult?.total === "number" ? ocrResult.total : total,
      status: "confirmed",
      source_media_id: mediaId,
      raw_ocr_payload: ocrResult ? ocrResult as unknown as Record<string, unknown> : { status: "not_requested", review_required: true },
      created_by: activeUser.id,
      created_at,
    };
    const line: T.PurchaseLineItem = {
      id: id("pl"),
      purchase_entry_id: purchaseId,
      product_id: productId,
      raw_description: title,
      normalized_description: title,
      supplier_code: input.file_name || "MANUAL",
      internal_code: `STORE-${Date.now()}`,
      quantity,
      unit: "pcs",
      rate,
      hsn_code: "needs_review",
      gst_rate: gstRate,
      line_total: purchase.total,
      is_new_product: true,
    };
    const unit: T.InventoryUnit = {
      id: id("unit"),
      product_id: productId,
      company_entity_id: defaultEntity.id,
      location_id: locationId,
      sku: line.internal_code || productId,
      barcode: line.internal_code || null,
      quantity,
      status: "in_stock",
      cost_price: rate,
      selling_price: rate ? Math.round(rate * 1.6) : null,
      received_date: purchase.invoice_date,
      created_at,
    };
    const movement: T.InventoryMovement = {
      id: id("mov"),
      product_id: productId,
      from_entity_id: null,
      to_entity_id: defaultEntity.id,
      from_location_id: null,
      to_location_id: locationId,
      movement_type: "inward",
      quantity,
      reason: "Product added from upload/manual inward",
      authorized_by: activeUser.id,
      related_document_id: purchaseId,
      created_at,
    };
    const accountingRow: T.AccountingTransaction = {
      id: id("acct"),
      company_entity_id: defaultEntity.id,
      transaction_type: "purchase",
      related_entity_type: "purchase_entry",
      related_entity_id: purchaseId,
      transaction_date: purchase.invoice_date || created_at.slice(0, 10),
      debit_account: "Stock",
      credit_account: "Supplier",
      amount: purchase.total,
      gst_fields: { gstin_supplier: purchase.gstin_supplier, gstin_buyer: purchase.gstin_buyer, hsn_summary: purchase.hsn_summary, taxable_value: purchase.subtotal, tax_total: purchase.tax_total, total: purchase.total },
      export_status: "not_exported",
      created_at,
    };
    if (mediaId && input.media_url) {
      const mediaItem: T.ProductMedia = {
        id: mediaId,
        product_id: productId,
        entity_type: "purchase_entry",
        entity_id: purchaseId,
        media_type: mediaType,
        media_url: input.media_url,
        purpose: input.media_purpose || "inward_photo",
        uploaded_by: activeUser.id,
        uploaded_at: created_at,
        notes: input.file_name ? `Uploaded file: ${input.file_name}` : "Uploaded evidence",
      };
      setMedia((x) => [mediaItem, ...x]);
      logEvent({
        entity_type: "product",
        entity_id: productId,
        event_type: "photo_evidence_added",
        actor_user_id: activeUser.id,
        source: "real_upload",
        raw_payload: { media_id: mediaId, file_name: input.file_name, mime_type: input.mime_type, purpose: mediaItem.purpose },
        normalized_payload: { media_id: mediaId, purpose: mediaItem.purpose, media_type: mediaType },
        notes: "Uploaded file attached as product and inward evidence",
      });
    }
    setProducts((x) => [product, ...x]);
    setPurchases((x) => [purchase, ...x]);
    setPurchaseLines((x) => [line, ...x]);
    setInventoryUnits((x) => [unit, ...x]);
    setMovements((x) => [movement, ...x]);
    setAccounting((x) => [accountingRow, ...x]);
    logEvent({
      entity_type: "purchase_entry",
      entity_id: purchaseId,
      event_type: "purchase_confirmed",
      actor_user_id: activeUser.id,
      source: shouldRunOCR ? "upload_ocr_inward" : "upload_manual_inward",
      raw_payload: { product, purchase, line, movement, file_name: input.file_name, ocr_status: ocrResult?.status || "not_requested" },
      normalized_payload: { product_id: productId, status: "confirmed", inventory_created: true, accounting_created: true, ocr_status: ocrResult?.status || "not_requested" },
      notes: "Product added, inward confirmed, stock and accounting created",
    });
    if (ocrResult) {
      logEvent({
        entity_type: "purchase_entry",
        entity_id: purchaseId,
        event_type: ocrResult.status === "extracted" ? "invoice_ocr_extracted" : "invoice_ocr_review_requested",
        actor_user_id: activeUser.id,
        source: "ocr_vision",
        raw_payload: ocrResult as unknown as Record<string, unknown>,
        normalized_payload: { media_id: ocrResult.media_id, status: ocrResult.status, confidence: ocrResult.confidence, review_required: true },
        notes: ocrResult.status === "extracted" ? "OCR assist extracted invoice fields for human review" : "OCR assist kept purchase in manual review mode",
      });
    }
    return { productId, purchaseId, ocrStatus: ocrResult?.status || "not_requested" };
  };

  const moveInventory = (productId: string, movement_type: T.MovementType, toEntity = retailEntity?.id, toLocation = retailLocation?.id) => {
    const product = products.find((p) => p.id === productId); if (!product) return;
    const mov: T.InventoryMovement = { id: id("mov"), product_id: productId, from_entity_id: product.current_entity_id, to_entity_id: toEntity, from_location_id: product.current_location_id, to_location_id: toLocation, movement_type, quantity: 1, reason: movement_type === "inter_entity_sale" ? "Entity transfer, pricing pending" : "Stock moved", authorized_by: activeUser.id, created_at: new Date().toISOString() };
    setMovements((x) => [mov, ...x]);
    setProducts((x) => x.map((p) => p.id === productId ? { ...p, current_entity_id: toEntity, current_location_id: toLocation, status: movement_type === "inter_entity_sale" ? "transferred" : p.status, palki_sku: p.palki_sku || `SKU-${p.id.toUpperCase()}`, updated_at: mov.created_at } : p));
    setInventoryUnits((x) => x.map((u) => u.product_id === productId ? { ...u, company_entity_id: toEntity, location_id: toLocation, status: movement_type === "write_off" ? "written_off" : movement_type === "sale" ? "sold" : "transferred" } : u));
    if (movement_type === "inter_entity_sale") setAccounting((x) => [{ id: id("acct"), company_entity_id: toEntity, transaction_type: "inter_entity_sale", related_entity_type: "inventory_movement", related_entity_id: mov.id, transaction_date: mov.created_at.slice(0, 10), amount: 0, gst_fields: { warning: "Transfer price pending owner confirmation" }, export_status: "not_exported", created_at: mov.created_at }, ...x]);
    logEvent({ entity_type: "inventory_movement", entity_id: mov.id, event_type: "inventory_moved", actor_user_id: "u-owner", source: "inventory", raw_payload: mov, normalized_payload: { movement_type, lineage_retained: true }, notes: `Inventory moved: ${movement_type}` });
  };

  const updateJob = (jobId: string, patch: Partial<T.ProductionJob>) => {
    const job = jobs.find((j) => j.id === jobId); if (!job) return;
    if (patch.payment_ready && !job.quality_status) patch.payment_ready = false;
    setJobs((x) => x.map((j) => j.id === jobId ? { ...j, ...patch } : j));
    logEvent({ entity_type: "production_job", entity_id: jobId, event_type: "job_updated", actor_user_id: "u-warehouse", source: "production", raw_payload: patch, normalized_payload: patch, notes: "Work updated with human workflow evidence" });
  };

  const createJobIssueSlip = (jobId: string) => {
    const job = jobs.find((j) => j.id === jobId) || jobs[0];
    if (!job) return null;
    const created_at = new Date().toISOString();
    const slip: T.JobIssueSlip = {
      id: id("jis"),
      job_id: job.id,
      slip_number: `JIS-${Date.now()}`,
      issued_to_party_id: job.assigned_party_id,
      product_id: job.product_id,
      component_id: job.component_id,
      quantity: 1,
      instructions: job.instructions_text || "Work as instructed. Return with slip and product photo.",
      expected_return_date: job.due_date,
      issued_by: activeUser.id,
      issue_date: created_at.slice(0, 10),
      printable_url: `/print/job-issue/${job.id}`,
      created_at,
    };
    setJobIssueSlips((x) => [slip, ...x]);
    logEvent({ entity_type: "job_issue_slip", entity_id: slip.id, event_type: "job_issue_created", actor_user_id: activeUser.id, source: "production", raw_payload: slip as unknown as Record<string, unknown>, normalized_payload: { job_id: job.id, product_id: job.product_id, printable_url: slip.printable_url }, notes: "Job issue slip created" });
    return slip;
  };

  const receiveJob = (jobId: string, input?: Partial<T.JobReceiveRecord>) => {
    const job = jobs.find((j) => j.id === jobId) || jobs[0];
    if (!job) return null;
    const created_at = new Date().toISOString();
    const quoted = input?.karigar_quoted_rate ?? job.quoted_rate ?? 2500;
    const agreed = input?.owner_agreed_rate ?? job.agreed_rate ?? Math.max(0, quoted - 250);
    const returnedPhotoId = addPhotoEvidence({ product_id: job.product_id, purpose: "job_receive", uploaded_by: activeUser.id });
    const record: T.JobReceiveRecord = {
      id: id("jrr"),
      job_id: job.id,
      received_by: activeUser.id,
      received_date: created_at.slice(0, 10),
      quantity_received: input?.quantity_received ?? 1,
      quantity_rejected: input?.quantity_rejected ?? 0,
      returned_slip_media_id: input?.returned_slip_media_id ?? null,
      returned_product_media_id: returnedPhotoId,
      quality_status: input?.quality_status || "needs_review",
      karigar_quoted_rate: quoted,
      owner_agreed_rate: agreed,
      rate_difference: quoted - agreed,
      rate_cut_reason: input?.rate_cut_reason || (quoted > agreed ? "Owner reviewed finishing and adjusted final rate" : null),
      approved_by: input?.approved_by || activeUser.id,
      notes: input?.notes || "Human receive and quality review captured.",
      created_at,
    };
    setJobReceiveRecords((x) => [record, ...x]);
    setJobs((x) => x.map((j) => j.id === job.id ? { ...j, status: "returned", receive_media_id: returnedPhotoId, quoted_rate: quoted, agreed_rate: agreed, quality_status: record.quality_status } : j));
    setAccounting((x) => [{ id: id("acct"), company_entity_id: defaultEntity.id, transaction_type: "cost_entry", related_entity_type: "production_job", related_entity_id: job.id, transaction_date: record.received_date, debit_account: "Jobwork Cost", credit_account: "Karigar", amount: agreed, gst_fields: { quoted_rate: quoted, agreed_rate: agreed, rate_difference: record.rate_difference }, export_status: "not_exported", created_at }, ...x]);
    logEvent({ entity_type: "job_receive_record", entity_id: record.id, event_type: "job_receive_created", actor_user_id: activeUser.id, source: "production", raw_payload: record as unknown as Record<string, unknown>, normalized_payload: { job_id: job.id, quoted_rate: quoted, agreed_rate: agreed, rate_difference: record.rate_difference }, notes: "Job receive captured with quoted and agreed rates" });
    return record;
  };

  const createPurchaseReturn = (purchaseId?: string) => {
    const purchase = purchases.find((p) => p.id === purchaseId) || purchases[0];
    if (!purchase) return null;
    const created_at = new Date().toISOString();
    const ret: T.PurchaseReturn = { id: id("pret"), purchase_entry_id: purchase.id, supplier_id: purchase.supplier_id, reason: "Quality/quantity mismatch", status: "draft", total_amount: Math.round((purchase.total || 0) * 0.1), created_at };
    setPurchaseReturns((x) => [ret, ...x]);
    logEvent({ entity_type: "purchase_return", entity_id: ret.id, event_type: "purchase_return_created", actor_user_id: activeUser.id, source: "purchase", raw_payload: ret as unknown as Record<string, unknown>, normalized_payload: { purchase_entry_id: purchase.id, status: ret.status }, notes: "Purchase return created against supplier invoice" });
    return ret;
  };

  const createDebitCreditNote = (note_type: "debit" | "credit", related_entity_type = "purchase_entry", related_entity_id?: string) => {
    const purchase = purchases[0];
    const partyId = purchase?.supplier_id || parties[0]?.id || "party-unknown";
    const created_at = new Date().toISOString();
    const note: T.DebitCreditNote = { id: id(note_type === "debit" ? "dn" : "cn"), note_type, related_entity_type, related_entity_id: related_entity_id || purchase?.id || "manual", party_id: partyId, amount: 500, reason: note_type === "debit" ? "Supplier rate/quality adjustment" : "Customer/supplier credit adjustment", gst_fields: { needs_review: true }, status: "draft", created_at };
    setDebitCreditNotes((x) => [note, ...x]);
    logEvent({ entity_type: "debit_credit_note", entity_id: note.id, event_type: note_type === "debit" ? "debit_note_created" : "credit_note_created", actor_user_id: activeUser.id, source: "accounting", raw_payload: note as unknown as Record<string, unknown>, normalized_payload: { note_type, amount: note.amount, status: note.status }, notes: `${note_type === "debit" ? "Debit" : "Credit"} note created` });
    return note;
  };

  const createAlterationRequest = (productId?: string) => {
    const product = products.find((p) => p.id === productId) || products[0];
    if (!product) return null;
    const created_at = new Date().toISOString();
    const mediaId = addPhotoEvidence({ product_id: product.id, purpose: "alteration", uploaded_by: activeUser.id });
    const req: T.AlterationRequest = { id: id("alt"), sale_id: saleEntries[0]?.id || null, product_id: product.id, customer_id: interactions.find((i) => i.product_id === product.id)?.customer_id || null, request_type: "fitting adjustment", instructions: "Customer alteration request. Confirm measurement before sending out.", media_id: mediaId, charging_decision: "customer_pays", status: "open", linked_production_job_id: null, created_at };
    setAlterationRequests((x) => [req, ...x]);
    logEvent({ entity_type: "alteration_request", entity_id: req.id, event_type: "alteration_request_created", actor_user_id: activeUser.id, source: "sales", raw_payload: req as unknown as Record<string, unknown>, normalized_payload: { product_id: product.id, status: req.status, charging_decision: req.charging_decision }, notes: "Alteration request linked to product/customer flow" });
    return req;
  };

  const logQC = (productId: string, jobId?: string) => {
    const rec: T.QCRecord = { id: id("qc"), product_id: productId, production_job_id: jobId, issue_type: "human QC check", severity: "medium", description: "Manual quality check required before payment.", media_id: addPhotoEvidence({ product_id: productId, purpose: "job_receive", uploaded_by: "u-warehouse" }), detected_by: "u-warehouse", resolution_status: "open", created_at: new Date().toISOString() };
    setQcRecords((x) => [rec, ...x]);
    logEvent({ entity_type: "qc_record", entity_id: rec.id, event_type: "qc_logged", actor_user_id: "u-warehouse", source: "qc", raw_payload: rec, normalized_payload: { resolution_status: "open" }, notes: "Human QC logged" });
  };

  const addInteraction = (productId: string, interaction_type: T.InteractionType, reason?: string) => {
    const ci: T.CustomerInteraction = { id: id("ci"), customer_id: "cust-sharma", product_id: productId, salesperson_id: "u-sales", interaction_type, reason, occasion: "wedding", notes: "Phone catalog quick action", created_at: new Date().toISOString() };
    setInteractions((x) => [ci, ...x]);
    if (interaction_type === "sold") {
      const product = products.find((p) => p.id === productId);
      const sale: T.SaleEntry = { id: id("sale"), company_entity_id: product?.current_entity_id || retailEntity.id, customer_id: "cust-sharma", salesperson_id: "u-sales", invoice_number: `SALE-${Date.now()}`, sale_date: ci.created_at.slice(0, 10), subtotal: 18000, discount_total: 0, tax_total: 900, total: 18900, status: "confirmed", created_at: ci.created_at };
      setSaleEntries((x) => [sale, ...x]); setSaleLines((x) => [{ id: id("sl"), sale_entry_id: sale.id, product_id: productId, quantity: 1, selling_price: 18000, discount: 0, hsn_code: "5407", gst_rate: 5, line_total: 18900 }, ...x]);
      moveInventory(productId, "sale", product?.current_entity_id || retailEntity.id, product?.current_location_id || retailLocation.id);
      setAccounting((x) => [{ id: id("acct"), company_entity_id: sale.company_entity_id, transaction_type: "sale", related_entity_type: "sale_entry", related_entity_id: sale.id, transaction_date: sale.sale_date, amount: sale.total, gst_fields: { hsn: "5407", taxable_value: sale.subtotal, tax_total: sale.tax_total, total: sale.total }, export_status: "not_exported", created_at: ci.created_at }, ...x]);
    }
    logEvent({ entity_type: "customer_interaction", entity_id: ci.id, event_type: `customer_${interaction_type}`, actor_user_id: "u-sales", source: "catalog", raw_payload: ci, normalized_payload: { interaction_type, reason }, notes: `Customer ${interaction_type}` });
  };

  const addBoardMessage = (boardId: string, text: string, linked_product_id?: string) => {
    const msg: T.BoardMessage = { id: id("msg"), board_id: boardId, sender_user_id: "u-owner", message_type: "text", text, linked_product_id, created_at: new Date().toISOString() };
    setBoardMessages((x) => [msg, ...x]);
    logEvent({ entity_type: "message_board", entity_id: boardId, event_type: "board_message_added", actor_user_id: "u-owner", source: "message_board", raw_payload: msg, normalized_payload: { linked_product_id }, notes: "Internal board message saved, not sent externally" });
  };

  const updateOrder = (orderId: string, status: T.OrderRequest["status"]) => {
    setOrders((x) => x.map((o) => o.id === orderId ? { ...o, status } : o));
    logEvent({ entity_type: "order_request", entity_id: orderId, event_type: `order_${status}`, actor_user_id: "u-owner", source: "orders", raw_payload: { status }, normalized_payload: { status }, notes: `Order marked ${status}` });
  };

  const linkLegacy = (legacyId: string, productId: string) => {
    setLegacy((x) => x.map((l) => l.id === legacyId ? { ...l, linked_product_id: productId, enrichment_status: "partially_enriched" } : l));
    logEvent({ entity_type: "legacy_erp_record", entity_id: legacyId, event_type: "legacy_linked", actor_user_id: "u-owner", source: "legacy_archive", raw_payload: { legacyId, productId }, normalized_payload: { enrichment_status: "partially_enriched" }, notes: "Legacy row linked but not treated as source of truth" });
  };

  return { businessGroup, activeUser, activeEntityId, setActiveEntityId, companyEntities, users, entityAccess, parties, locations, products, components, media, purchases, purchaseLines, inventoryUnits, movements, designs, khakas, jobs, qcRecords, saleEntries, saleLines, interactions, orders, orderItems, boards, boardMessages, accounting, legacy, rawEvents, activity, jobIssueSlips, jobReceiveRecords, alterationRequests, purchaseReturns, debitCreditNotes, logEvent, addPhotoEvidence, createPurchaseDraft, createInwardProduct, confirmPurchase, applyInvoiceOCR, moveInventory, updateJob, logQC, createJobIssueSlip, receiveJob, createPurchaseReturn, createDebitCreditNote, createAlterationRequest, addInteraction, addBoardMessage, updateOrder, linkLegacy };
}

export function OSStoreProvider({ children }: { children: React.ReactNode }) { return <Ctx.Provider value={useBuildStore()}>{children}</Ctx.Provider>; }
export function useOSStore() { const v = useContext(Ctx); if (!v) throw new Error("useOSStore must be used inside OSStoreProvider"); return v; }
