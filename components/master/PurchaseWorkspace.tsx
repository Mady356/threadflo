"use client";

import Link from "next/link";
import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { Barcode, Camera, FileText, FileUp, Plus, RotateCcw, Save, Search, Send, Trash2 } from "lucide-react";
import { EmptyState } from "@/components/os/EmptyState";
import { EvidenceMediaCard } from "@/components/os/EvidenceMediaCard";
import { IndustrySheet, SheetBlock, SheetField, SheetTabs, sheetInputClass, sheetSelectClass } from "@/components/os/IndustrySheet";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { StatusBadge } from "@/components/os/StatusBadge";
import { formatHumanLabel } from "@/lib/os-format";
import { extractInvoiceFields, extractProductPhotoFields, getOCRStatus, type InvoiceOCRResult, type OCRStatusResult } from "@/lib/os-ai";
import { useOSStore } from "@/lib/os-store";
import { createProductId, productCodesFromId } from "@/lib/product-ids";
import { filterTabs } from "@/lib/role-access";
import type { MediaPurpose, ProductMedia } from "@/lib/os-types";

const tabs = ["inventory_master", "purchases", "returns", "debit", "credit", "analysis"] as const;
type PurchaseTab = typeof tabs[number];
type PurchaseAttachmentDraft = { file: File; dataUrl: string; name: string; mediaType: ProductMedia["media_type"]; purpose: MediaPurpose };
type PurchaseDraftLine = { id: string; supplierCode: string; description: string; note: string; category: string; productId: string; internalCode: string; quantity: string; unit: string; rate: string; discount: string; hsnCode: string; gstRate: string; locationId: string };

const purchasePartyTypes = ["supplier", "manufacturer"] as const;
const operationalPartyTypes = ["supplier", "manufacturer", "karigar", "tailor", "dyer", "finisher"] as const;
const billingTermTabs = ["Billing Terms [Ctrl+1]", "Adj Details [Ctrl+2]", "LR / Courier [Ctrl+3]", "Other Details [Ctrl+4]", "Attachment [Ctrl+5]"];
const isPurchaseParty = (partyType: string) => purchasePartyTypes.includes(partyType as (typeof purchasePartyTypes)[number]);
const isOperationalParty = (partyType: string) => operationalPartyTypes.includes(partyType as (typeof operationalPartyTypes)[number]);
const MAX_OCR_BYTES = 10 * 1024 * 1024;
const OCR_INVOICE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);

const fileToDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

const mediaTypeFor = (file: File): ProductMedia["media_type"] => {
  if (file.type.startsWith("image/")) return "image";
  if (file.type === "application/pdf") return "pdf";
  return "document";
};

const draftLine = (locationId: string, index = 1): PurchaseDraftLine => ({
  id: `line-${Date.now()}-${index}`,
  supplierCode: "",
  description: "",
  note: "",
  category: "saree",
  productId: "",
  internalCode: "",
  quantity: "1",
  unit: "pcs",
  rate: "0",
  discount: "0",
  hsnCode: "",
  gstRate: "12",
  locationId,
});

export function PurchaseWorkspace({ initialTab = "inventory_master" }: { initialTab?: PurchaseTab }) {
  const s = useOSStore();
  const invoiceInputRef = useRef<HTMLInputElement>(null);
  const ewayInputRef = useRef<HTMLInputElement>(null);
  const returnPhotoInputRef = useRef<HTMLInputElement>(null);
  const debitPhotoInputRef = useRef<HTMLInputElement>(null);
  const productPhotoInputRef = useRef<HTMLInputElement>(null);
  const purchaseParties = s.parties.filter((party) => isPurchaseParty(party.party_type));
  const operationalParties = s.parties.filter((party) => isOperationalParty(party.party_type));
  const firstPurchaseParty = purchaseParties[0] || s.parties[0];
  const [tab, setTab] = useState<PurchaseTab>(initialTab);
  const [inventorySearch, setInventorySearch] = useState("");
  const [purchaseForm, setPurchaseForm] = useState({
    series: "Main",
    billPrefix: "PIN",
    billNo: "",
    entryYear: "26-27",
    partyBillNo: "",
    accountingDate: new Date().toISOString().slice(0, 10),
    alternativeDate: new Date().toISOString().slice(0, 10),
    supplierId: firstPurchaseParty?.id || "",
    companyEntityId: s.activeEntityId,
    invoiceNumber: "",
    invoiceDate: new Date().toISOString().slice(0, 10),
    supplierGstin: firstPurchaseParty?.gstin || "",
    buyerGstin: s.companyEntities.find((entity) => entity.id === s.activeEntityId)?.gstin || "",
    godownId: s.locations[0]?.id || "",
    inventoryAccount: "Purchase / Inventory A/c",
    agent: "",
    barcodeScan: "",
    hsn: "",
    notes: "",
  });
  const [purchaseAttachments, setPurchaseAttachments] = useState<PurchaseAttachmentDraft[]>([]);
  const [entryLines, setEntryLines] = useState<PurchaseDraftLine[]>(() => [draftLine(s.locations[0]?.id || "", 1), draftLine(s.locations[0]?.id || "", 2)]);
  const [purchaseStatus, setPurchaseStatus] = useState("");
  const [ocrStatus, setOcrStatus] = useState<OCRStatusResult | null>(null);
  const [invoiceOcrResult, setInvoiceOcrResult] = useState<InvoiceOCRResult | null>(null);
  const [invoiceOcrLoading, setInvoiceOcrLoading] = useState(false);
  const [savingPurchase, setSavingPurchase] = useState(false);
  const [savedPurchase, setSavedPurchase] = useState<Awaited<ReturnType<typeof s.createPurchaseEntryFromInvoice>> | null>(null);
  const [returnForm, setReturnForm] = useState({
    series: "Main",
    billPrefix: "PRN",
    billNo: "",
    entryYear: "26-27",
    accountingDate: new Date().toISOString().slice(0, 10),
    alternativeDate: new Date().toISOString().slice(0, 10),
    purchaseId: s.purchases[0]?.id || "",
    itemCode: s.purchaseLines[0]?.internal_code || s.purchaseLines[0]?.supplier_code || "",
    quantity: "1",
    godownId: s.locations[0]?.id || "",
    inventoryAccount: "Purchase Return A/c",
    agent: "",
    hsn: "",
    reason: "Quality/quantity mismatch",
  });
  const [debitForm, setDebitForm] = useState({
    purchaseId: s.purchases[0]?.id || "",
    itemCode: s.purchaseLines[0]?.internal_code || s.purchaseLines[0]?.supplier_code || "",
    quantity: "1",
    amount: "",
    reason: "Supplier rate/quality adjustment",
  });
  const [returnPhoto, setReturnPhoto] = useState<PurchaseAttachmentDraft | null>(null);
  const [debitPhoto, setDebitPhoto] = useState<PurchaseAttachmentDraft | null>(null);
  const [productPhoto, setProductPhoto] = useState<PurchaseAttachmentDraft | null>(null);
  const [productPhotoStatus, setProductPhotoStatus] = useState("");
  const [savedPhotoProduct, setSavedPhotoProduct] = useState<Awaited<ReturnType<typeof s.createInwardProduct>> | null>(null);
  const [photoProductForm, setPhotoProductForm] = useState({
    title: "New product",
    printName: "",
    itemKind: "Raw",
    category: "saree",
    design: "",
    unit: "PCS",
    group: "",
    material: "",
    supplierCode: "",
    styleWork: "",
    partyItemName: "",
    description: "",
    catalog: "",
    styleCut: "",
    neck: "",
    brand: "",
    sleeve: "",
    performance: "",
    embroidery: "",
    occasion: "",
    printDesignType: "",
    reorderLevel: "",
    color: "Photo review",
    size: "",
    jobCategory: "",
    finishedItem: "",
    alias: "",
    discount: "",
    price: "0",
    saleRate: "",
    saleRateA: "",
    saleRateB: "",
    saleRateC: "",
    retailRate: "",
    quantity: "1",
    supplierId: firstPurchaseParty?.id || "",
    locationId: s.locations[0]?.id || "",
    notes: "",
  });
  const [returnStatus, setReturnStatus] = useState("");
  const [debitStatus, setDebitStatus] = useState("");
  const [savedReturn, setSavedReturn] = useState<Awaited<ReturnType<typeof s.createPurchaseReturnEntry>> | null>(null);
  const [savedDebit, setSavedDebit] = useState<Awaited<ReturnType<typeof s.createDebitNoteEntry>> | null>(null);
  const visibleTabs = filterTabs(s.activeUser.role, "purchase", tabs) as PurchaseTab[];
  const nextProductId = createProductId(s.products, s.activeEntityId, photoProductForm.category, photoProductForm.category);
  const nextCodes = productCodesFromId(nextProductId);
  const inventoryRows = useMemo(() => {
    const query = inventorySearch.trim().toLowerCase();
    return s.products
      .slice()
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .filter((product) => {
        if (!query) return true;
        const supplier = s.parties.find((party) => party.id === product.supplier_id)?.name || "";
        const location = s.locations.find((loc) => loc.id === product.current_location_id)?.name || "";
        return [
          product.id,
          product.barcode,
          product.palki_sku,
          product.title,
          product.category,
          product.color_note,
          product.price_band,
          supplier,
          location,
        ].some((value) => String(value || "").toLowerCase().includes(query));
      });
  }, [inventorySearch, s.locations, s.parties, s.products]);

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("tab") as PurchaseTab | null;
    if (value && visibleTabs.includes(value)) setTab(value);
    else if (initialTab && visibleTabs.includes(initialTab)) setTab(initialTab);
    else if (!visibleTabs.includes(tab)) setTab(visibleTabs[0] || "inventory_master");
  }, [s.activeUser.role, initialTab]);
  useEffect(() => {
    let alive = true;
    getOCRStatus(s.businessGroup.id)
      .then((status) => {
        if (alive) setOcrStatus(status);
      })
      .catch(() => {
        if (alive) setOcrStatus({ configured: false, provider: "none", message: "OCR status unavailable." });
      });
    return () => {
      alive = false;
    };
  }, [s.businessGroup.id]);
  const updatePurchaseForm = (key: keyof typeof purchaseForm, value: string) => setPurchaseForm((current) => {
    if (key === "supplierId") {
      const supplier = s.parties.find((party) => party.id === value);
      return { ...current, supplierId: value, supplierGstin: supplier?.gstin || current.supplierGstin };
    }
    if (key === "companyEntityId") {
      const entity = s.companyEntities.find((item) => item.id === value);
      return { ...current, companyEntityId: value, buyerGstin: entity?.gstin || current.buyerGstin };
    }
    return { ...current, [key]: value };
  });
  const updateLine = (lineId: string, key: keyof PurchaseDraftLine, value: string) => setEntryLines((lines) => lines.map((line) => {
    if (line.id !== lineId) return line;
    if (key === "productId") {
      const product = s.products.find((item) => item.id === value);
      if (!product) return { ...line, productId: "", internalCode: "" };
      return { ...line, productId: value, internalCode: product.id, description: line.description || product.title, category: product.category };
    }
    return { ...line, [key]: value };
  }));
  const addEntryLine = () => setEntryLines((lines) => [...lines, draftLine(s.locations[0]?.id || "", lines.length + 1)]);
  const removeEntryLine = (lineId: string) => setEntryLines((lines) => lines.length > 1 ? lines.filter((line) => line.id !== lineId) : lines);
  const lineGross = (line: PurchaseDraftLine) => Number(line.quantity || 0) * Number(line.rate || 0);
  const lineTaxable = (line: PurchaseDraftLine) => Math.max(0, lineGross(line) * (1 - Number(line.discount || 0) / 100));
  const lineTax = (line: PurchaseDraftLine) => lineTaxable(line) * Number(line.gstRate || 0) / 100;
  const purchaseSubtotal = Math.round(entryLines.reduce((sum, line) => sum + lineTaxable(line), 0) * 100) / 100;
  const purchaseTax = Math.round(entryLines.reduce((sum, line) => sum + lineTax(line), 0) * 100) / 100;
  const purchaseTotal = Math.round((purchaseSubtotal + purchaseTax) * 100) / 100;
  const isAdminForOcr = ["owner", "admin"].includes(s.activeUser.role);
  const latestInvoiceAttachment = purchaseAttachments.filter((attachment) => attachment.purpose === "invoice").at(-1) || null;

  const applyProductPhotoOCRSuggestions = (result: InvoiceOCRResult) => {
    const attrs = result.product_attributes || {};
    setPhotoProductForm((current) => ({
      ...current,
      title: String(attrs.item_type || attrs.category || attrs.suggested_title || current.title),
      printName: String(attrs.suggested_title || attrs.item_type || current.printName),
      category: String(attrs.category || current.category),
      material: String(attrs.fabric || current.material),
      styleWork: String(attrs.work_type || current.styleWork),
      color: String(attrs.color || current.color),
      embroidery: String(attrs.motif || current.embroidery),
      occasion: String(attrs.occasion || current.occasion),
      description: String(attrs.suggested_notes || attrs.visible_text || current.description),
      notes: [current.notes, result.notes].filter(Boolean).join("\n"),
    }));
  };

  const applyInvoiceOCRSuggestions = (result: InvoiceOCRResult) => {
    setPurchaseForm((current) => ({
      ...current,
      invoiceNumber: result.invoice_number || current.invoiceNumber,
      invoiceDate: result.invoice_date || current.invoiceDate,
      supplierGstin: result.gstin_supplier || current.supplierGstin,
      buyerGstin: result.gstin_buyer || current.buyerGstin,
      notes: result.notes || current.notes,
    }));
    if (result.line_items?.length) {
      setEntryLines(result.line_items.map((item, index) => {
        const row = item as Record<string, unknown>;
        return {
          ...draftLine(s.locations[0]?.id || "", index + 1),
          supplierCode: String(row.supplier_code || row.item_code || ""),
          description: String(row.raw_description || row.description || ""),
          quantity: String(row.quantity || "1"),
          unit: String(row.unit || "pcs"),
          rate: String(row.rate || "0"),
          hsnCode: String(row.hsn_code || ""),
          gstRate: String(row.gst_rate || "12"),
        };
      }));
    }
  };

  const runInvoiceOCR = async (attachment: PurchaseAttachmentDraft) => {
    setInvoiceOcrLoading(true);
    setPurchaseStatus("Reading invoice. Review suggestions before posting.");
    try {
      const result = await extractInvoiceFields(`draft-${Date.now()}`, attachment.dataUrl, attachment.name, {
        businessGroupId: s.businessGroup.id,
        actorUserId: s.activeUser.id,
        fileName: attachment.name,
        mimeType: attachment.file.type,
        fileSize: attachment.file.size,
        file: attachment.file,
      });
      setInvoiceOcrResult(result);
      if (result.status === "extracted") {
        applyInvoiceOCRSuggestions(result);
        setPurchaseStatus("OCR suggestions filled. Review and edit before posting.");
      } else if (result.status === "not_configured") {
        setPurchaseStatus(isAdminForOcr ? "OCR not configured. Manual purchase entry remains ready." : "Invoice attached. Review manually.");
      } else {
        setPurchaseStatus(result.error || "OCR could not read this invoice. Manual purchase entry remains ready.");
      }
    } catch (error) {
      setInvoiceOcrResult({
        media_id: `draft-${Date.now()}`,
        status: "failed",
        confidence: 0,
        review_required: true,
        error: error instanceof Error ? error.message : "OCR failed.",
      });
      setPurchaseStatus(error instanceof Error ? error.message : "OCR could not read this invoice.");
    } finally {
      setInvoiceOcrLoading(false);
    }
  };

  const handlePurchaseAttachment = async (event: ChangeEvent<HTMLInputElement>, purpose: MediaPurpose) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (purpose === "invoice" && (!OCR_INVOICE_TYPES.has(file.type || "") || file.size > MAX_OCR_BYTES)) {
      setPurchaseStatus(file.size > MAX_OCR_BYTES ? "Invoice file is too large for OCR. Maximum size is 10 MB." : "Invoice OCR accepts JPG, PNG, WEBP, or PDF files.");
      return;
    }
    setPurchaseStatus("Reading attachment...");
    const dataUrl = await fileToDataUrl(file);
    const mediaType = mediaTypeFor(file);
    const attachment = { file, dataUrl, name: file.name, mediaType, purpose };
    setPurchaseAttachments((items) => [...items, attachment]);
    if (purpose === "invoice") {
      if (ocrStatus?.configured) {
        await runInvoiceOCR(attachment);
      } else {
        setPurchaseStatus(isAdminForOcr ? "Invoice attached. OCR not configured on the server." : "Invoice attached. Review manually.");
      }
    } else {
      setPurchaseStatus("E-way bill attached.");
    }
  };

  const handleProductPhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setProductPhotoStatus("Reading product photo...");
    const dataUrl = await fileToDataUrl(file);
    const attachment = { file, dataUrl, name: file.name, mediaType: mediaTypeFor(file), purpose: "product_photo" as const };
    setProductPhoto(attachment);
    setSavedPhotoProduct(null);
    setPhotoProductForm((current) => ({
      ...current,
      title: current.title === "New product" ? file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ") : current.title,
    }));
    if (ocrStatus?.configured) {
      try {
        const result = await extractProductPhotoFields(`photo-${Date.now()}`, dataUrl, file.name, {
          businessGroupId: s.businessGroup.id,
          actorUserId: s.activeUser.id,
          fileName: file.name,
          mimeType: file.type,
          fileSize: file.size,
          file,
        });
        if (result.status === "extracted") {
          applyProductPhotoOCRSuggestions(result);
          setProductPhotoStatus("Photo read. Review suggestions before saving.");
        } else if (result.status === "not_configured") {
          setProductPhotoStatus("Photo ready. OCR not configured — confirm item details manually.");
        } else {
          setProductPhotoStatus(result.error || "Photo attached. Confirm item details manually.");
        }
      } catch {
        setProductPhotoStatus("Photo ready. Confirm item details below.");
      }
    } else {
      setProductPhotoStatus("Photo ready. Confirm item details below.");
    }
  };

  const saveProductPhotoEntry = async () => {
    const quantity = Number(photoProductForm.quantity);
    if (!photoProductForm.title.trim()) {
      setProductPhotoStatus("Add item name before saving.");
      return;
    }
    if (!photoProductForm.category.trim()) {
      setProductPhotoStatus("Choose category before saving.");
      return;
    }
    if (!photoProductForm.unit.trim()) {
      setProductPhotoStatus("Add unit before saving.");
      return;
    }
    if (!photoProductForm.locationId) {
      setProductPhotoStatus("Choose location before saving.");
      return;
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      setProductPhotoStatus("Quantity must be greater than zero.");
      return;
    }
    setProductPhotoStatus("Saving inventory master record...");
    let storedMediaUrl: string | null = productPhoto?.dataUrl || null;
    if (productPhoto) {
      const formData = new FormData();
      formData.append("file", productPhoto.file);
      const response = await fetch("/api/uploads", { method: "POST", body: formData });
      if (!response.ok) {
        setProductPhotoStatus("Photo upload failed. Try again or save without photo.");
        return;
      }
      const savedUpload = await response.json() as { url?: string };
      storedMediaUrl = savedUpload.url || productPhoto.dataUrl;
    }
    const itemMasterNotes = [
      photoProductForm.notes,
      `Print Name: ${photoProductForm.printName || photoProductForm.title}`,
      `Type: ${photoProductForm.itemKind}`,
      `Design: ${photoProductForm.design || "needs review"}`,
      `Material: ${photoProductForm.material || "needs review"}`,
      `Supplier Code: ${photoProductForm.supplierCode || "needs review"}`,
      `Style of Work: ${photoProductForm.styleWork || "needs review"}`,
      `Party Item Name: ${photoProductForm.partyItemName || "needs review"}`,
      `Style/Cut: ${photoProductForm.styleCut || "needs review"}`,
      `Neck: ${photoProductForm.neck || "needs review"}`,
      `Brand: ${photoProductForm.brand || "needs review"}`,
      `Sleeve: ${photoProductForm.sleeve || "needs review"}`,
      `Performance: ${photoProductForm.performance || "needs review"}`,
      `Embroidery: ${photoProductForm.embroidery || "needs review"}`,
      `Occasion: ${photoProductForm.occasion || "needs review"}`,
      `Print/Dsgn Type: ${photoProductForm.printDesignType || "needs review"}`,
      `Reorder Level: ${photoProductForm.reorderLevel || "needs review"}`,
      `Size: ${photoProductForm.size || "needs review"}`,
      `Job Category: ${photoProductForm.jobCategory || "needs review"}`,
      `Finished Item: ${photoProductForm.finishedItem || "needs review"}`,
      `Alias: ${photoProductForm.alias || "needs review"}`,
      `Disc %: ${photoProductForm.discount || "0"}`,
      `Sale Rate: ${photoProductForm.saleRate || "needs review"}`,
      `Sale Rate A: ${photoProductForm.saleRateA || "needs review"}`,
      `Sale Rate B: ${photoProductForm.saleRateB || "needs review"}`,
      `Sale Rate C: ${photoProductForm.saleRateC || "needs review"}`,
      `Retail Rate: ${photoProductForm.retailRate || "needs review"}`,
    ].filter(Boolean).join("\n");
    const itemType = photoProductForm.itemKind === "Raw" || photoProductForm.category === "fabric" ? "fabric_raw_material" : photoProductForm.itemKind === "Finished" ? "finished_good" : "component";
    const result = await s.createInwardProduct({
      title: photoProductForm.title,
      category: photoProductForm.category,
      product_type: photoProductForm.category,
      item_type: itemType,
      price: Number(photoProductForm.price || photoProductForm.saleRate || photoProductForm.retailRate || 0),
      quantity,
      unit: photoProductForm.unit,
      supplier_id: photoProductForm.supplierId,
      location_id: photoProductForm.locationId,
      color_note: [photoProductForm.color, photoProductForm.material, photoProductForm.styleWork].filter(Boolean).join(" · "),
      notes: itemMasterNotes,
      media_url: storedMediaUrl,
      ocr_media_url: productPhoto?.dataUrl || null,
      media_type: productPhoto?.mediaType,
      media_purpose: "product_photo",
      file_name: productPhoto?.name || null,
      mime_type: productPhoto?.file.type || null,
      run_ocr: Boolean(ocrStatus?.configured && productPhoto),
    });
    if (!result) {
      setProductPhotoStatus("Could not save item. Check required fields.");
      return;
    }
    setSavedPhotoProduct(result);
    setProductPhotoStatus(`Inventory master record saved: ${result.internalCode}.`);
  };

  const savePurchaseEntry = async () => {
    const validLines = entryLines.filter((line) => line.description.trim() || line.supplierCode.trim() || line.productId);
    if (!purchaseForm.supplierId) {
      setPurchaseStatus("Select a supplier before posting.");
      return;
    }
    if (!purchaseForm.invoiceDate) {
      setPurchaseStatus("Add invoice date before posting.");
      return;
    }
    if (!purchaseForm.invoiceNumber.trim() && purchaseAttachments.length === 0) {
      setPurchaseStatus("Add invoice number or attach invoice photo/PDF.");
      return;
    }
    if (!validLines.length) {
      setPurchaseStatus("Add at least one item line.");
      return;
    }
    const invalidLine = validLines.find((line) => !line.category.trim() || !line.unit.trim() || Number(line.quantity) <= 0 || Number(line.rate) < 0);
    if (invalidLine) {
      setPurchaseStatus("Each item line needs category, unit, quantity, and non-negative rate.");
      return;
    }
    setSavingPurchase(true);
    setPurchaseStatus("Posting purchase entry, stock, accounting, attachments, and message board...");
    try {
      const storedAttachments = await Promise.all(purchaseAttachments.map(async (attachment) => {
        const formData = new FormData();
        formData.append("file", attachment.file);
        const response = await fetch("/api/uploads", { method: "POST", body: formData });
        if (!response.ok) throw new Error("Attachment upload failed");
        const saved = await response.json() as { url?: string };
        return { media_url: saved.url || attachment.dataUrl, media_type: attachment.mediaType, purpose: attachment.purpose, file_name: attachment.name };
      }));
      const result = await s.createPurchaseEntryFromInvoice({
        supplier_id: purchaseForm.supplierId,
        company_entity_id: purchaseForm.companyEntityId,
        invoice_number: purchaseForm.invoiceNumber,
        invoice_date: purchaseForm.invoiceDate,
        gstin_supplier: purchaseForm.supplierGstin,
        gstin_buyer: purchaseForm.buyerGstin,
        notes: purchaseForm.notes,
        ocr_payload: invoiceOcrResult ? invoiceOcrResult as unknown as Record<string, unknown> : null,
        attachments: storedAttachments,
        lines: validLines.map((line) => ({
          supplier_code: line.supplierCode,
          raw_description: line.description,
          category: line.category,
          product_id: line.productId || null,
          internal_code: line.internalCode || null,
          quantity: Number(line.quantity),
          unit: line.unit,
          rate: Number(line.rate),
          hsn_code: line.hsnCode,
          gst_rate: Number(line.gstRate),
          location_id: line.locationId,
        })),
      });
      setSavedPurchase(result);
      setPurchaseStatus(`Posted purchase entry ${result.purchaseId}. ${result.lineCount} items, ${result.newProductCount} new item-master records.`);
    } catch (error) {
      setPurchaseStatus(error instanceof Error ? error.message : "Could not post purchase entry.");
    } finally {
      setSavingPurchase(false);
    }
  };
  const lookupPurchaseLine = (purchaseId: string, itemCode: string) => {
    const code = itemCode.trim().toLowerCase();
    return s.purchaseLines.filter((line) => line.purchase_entry_id === purchaseId).find((line) => {
      const product = s.products.find((item) => item.id === line.product_id);
      return [line.product_id, line.internal_code, line.supplier_code, product?.barcode, product?.palki_sku].some((value) => String(value || "").toLowerCase() === code);
    }) || s.purchaseLines.find((line) => line.purchase_entry_id === purchaseId) || null;
  };
  const returnLine = lookupPurchaseLine(returnForm.purchaseId, returnForm.itemCode);
  const debitLine = lookupPurchaseLine(debitForm.purchaseId, debitForm.itemCode);
  const returnPurchase = s.purchases.find((purchase) => purchase.id === returnForm.purchaseId);
  const debitPurchase = s.purchases.find((purchase) => purchase.id === debitForm.purchaseId);

  const handleReturnProof = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const dataUrl = await fileToDataUrl(file);
    setReturnPhoto({ file, dataUrl, name: file.name, mediaType: mediaTypeFor(file), purpose: "other" });
    setReturnStatus("Return proof attached.");
  };
  const handleDebitProof = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const dataUrl = await fileToDataUrl(file);
    setDebitPhoto({ file, dataUrl, name: file.name, mediaType: mediaTypeFor(file), purpose: "other" });
    setDebitStatus("Debit note proof attached.");
  };
  const storeProof = async (proof: PurchaseAttachmentDraft | null) => {
    if (!proof) return null;
    const formData = new FormData();
    formData.append("file", proof.file);
    const response = await fetch("/api/uploads", { method: "POST", body: formData });
    if (!response.ok) throw new Error("Proof upload failed");
    const saved = await response.json() as { url?: string };
    return { media_url: saved.url || proof.dataUrl, media_type: proof.mediaType, file_name: proof.name };
  };
  const postPurchaseReturn = async () => {
    if (!returnForm.purchaseId || !returnForm.itemCode.trim() || Number(returnForm.quantity) <= 0 || !returnForm.reason.trim()) {
      setReturnStatus("Purchase, item code, quantity, and reason are required.");
      return;
    }
    setReturnStatus("Posting purchase return, accounting row, proof, and board notification...");
    try {
      const proof = await storeProof(returnPhoto);
      const result = s.createPurchaseReturnEntry({
        purchase_entry_id: returnForm.purchaseId,
        item_code: returnForm.itemCode,
        reason: returnForm.reason,
        quantity: Number(returnForm.quantity),
        media_url: proof?.media_url,
        media_type: proof?.media_type,
        file_name: proof?.file_name,
      });
      setSavedReturn(result);
      setReturnStatus(result ? `Posted purchase return ${result.returnId}. Accounting ${result.accountingId}.` : "Could not post return. Check purchase invoice and item code.");
    } catch (error) {
      setReturnStatus(error instanceof Error ? error.message : "Could not post return.");
    }
  };
  const postDebitNote = async () => {
    setDebitStatus("Posting debit note, accounting row, proof, and board notification...");
    const proof = await storeProof(debitPhoto);
    const result = s.createDebitNoteEntry({
      purchase_entry_id: debitForm.purchaseId,
      item_code: debitForm.itemCode,
      reason: debitForm.reason,
      quantity: Number(debitForm.quantity),
      amount: debitForm.amount ? Number(debitForm.amount) : null,
      media_url: proof?.media_url,
      media_type: proof?.media_type,
      file_name: proof?.file_name,
    });
    setSavedDebit(result);
    setDebitStatus(result ? `Posted debit note ${result.noteId}. Accounting ${result.accountingId}.` : "Could not post debit note. Check purchase invoice and item code.");
  };

  const tabTitle = tab === "inventory_master" ? "Inventory Master" : tab === "purchases" ? "Purchases" : tab === "returns" ? "Purchase Returns" : tab === "debit" ? "Debit Notes" : tab === "credit" ? "Credit Notes" : "Analysis";

  return (
    <div className="space-y-5">
      <input ref={productPhotoInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handleProductPhoto} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-4xl text-ink">{tabTitle}</h1>
        <Link href="/purchase" className="rounded-full bg-white px-4 py-2 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Purchase</Link>
      </div>

      {tab === "inventory_master" && <section className="grid gap-4 xl:grid-cols-[0.85fr_1.15fr]">
        <div className="space-y-4">
          <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-xl font-black">Inventory Master</h3>
                <p className="mt-1 text-sm text-ink/55">Add product photos, maintain item codes, barcodes, stock records, and locations.</p>
              </div>
              <StatusBadge value="inventory master" />
            </div>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              <button onClick={() => productPhotoInputRef.current?.click()} className="rounded-2xl bg-leaf p-4 text-left font-black text-white"><Camera size={18}/><span className="mt-2 block">Add product photo</span></button>
              <button onClick={() => setProductPhotoStatus("Enter item details below, then save item.")} className="rounded-2xl bg-mist p-4 text-left font-black text-ink"><Save size={18}/><span className="mt-2 block">Enter item manually</span></button>
            </div>
          </div>

          <IndustrySheet title="Item Master" actions={<QuickActionButton icon={Save} tone="success" onClick={saveProductPhotoEntry}>Save item</QuickActionButton>}>
            <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
              <div className="space-y-3">
                <SheetBlock>
                  <div className="grid gap-3 md:grid-cols-2">
                    <SheetField label="Item Name"><input value={photoProductForm.title} onChange={(event) => setPhotoProductForm({ ...photoProductForm, title: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Print Name"><input value={photoProductForm.printName} onChange={(event) => setPhotoProductForm({ ...photoProductForm, printName: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Raw / SF / F Item"><select value={photoProductForm.itemKind} onChange={(event) => setPhotoProductForm({ ...photoProductForm, itemKind: event.target.value })} className={sheetSelectClass}><option>Raw</option><option>Semi-Finished</option><option>Finished</option></select></SheetField>
                    <SheetField label="Design"><input value={photoProductForm.design} onChange={(event) => setPhotoProductForm({ ...photoProductForm, design: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Unit"><input value={photoProductForm.unit} onChange={(event) => setPhotoProductForm({ ...photoProductForm, unit: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Group"><input value={photoProductForm.group} onChange={(event) => setPhotoProductForm({ ...photoProductForm, group: event.target.value })} className={sheetInputClass} /></SheetField>
                  </div>
                </SheetBlock>
                <SheetTabs tabs={["Details [Ctrl+1]", "Costing Evaluation [Ctrl+2]", "TAX [Ctrl+3]", "Attachment [Ctrl+4]", "MISC [Ctrl+7]"]} />
                <SheetBlock>
                  <div className="grid gap-3 md:grid-cols-3">
                    <SheetField label="Category"><select value={photoProductForm.category} onChange={(event) => setPhotoProductForm({ ...photoProductForm, category: event.target.value })} className={sheetSelectClass}><option value="saree">Saree</option><option value="fabric">Fabric</option><option value="lehenga">Lehenga</option><option value="dupatta">Dupatta</option><option value="blouse">Blouse</option><option value="ghagra set">Ghagra set</option></select></SheetField>
                    <SheetField label="Material"><input value={photoProductForm.material} onChange={(event) => setPhotoProductForm({ ...photoProductForm, material: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Supplier Code"><input value={photoProductForm.supplierCode} onChange={(event) => setPhotoProductForm({ ...photoProductForm, supplierCode: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Style of Work"><input value={photoProductForm.styleWork} onChange={(event) => setPhotoProductForm({ ...photoProductForm, styleWork: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Party Item Name"><input value={photoProductForm.partyItemName} onChange={(event) => setPhotoProductForm({ ...photoProductForm, partyItemName: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Description"><input value={photoProductForm.description} onChange={(event) => setPhotoProductForm({ ...photoProductForm, description: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Catalog"><input value={photoProductForm.catalog} onChange={(event) => setPhotoProductForm({ ...photoProductForm, catalog: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Style / Cut"><input value={photoProductForm.styleCut} onChange={(event) => setPhotoProductForm({ ...photoProductForm, styleCut: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Neck"><input value={photoProductForm.neck} onChange={(event) => setPhotoProductForm({ ...photoProductForm, neck: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Brand"><input value={photoProductForm.brand} onChange={(event) => setPhotoProductForm({ ...photoProductForm, brand: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Sleeve"><input value={photoProductForm.sleeve} onChange={(event) => setPhotoProductForm({ ...photoProductForm, sleeve: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Performance"><input value={photoProductForm.performance} onChange={(event) => setPhotoProductForm({ ...photoProductForm, performance: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Embroidery"><input value={photoProductForm.embroidery} onChange={(event) => setPhotoProductForm({ ...photoProductForm, embroidery: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Occasion"><input value={photoProductForm.occasion} onChange={(event) => setPhotoProductForm({ ...photoProductForm, occasion: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Print / Dsgn Type"><input value={photoProductForm.printDesignType} onChange={(event) => setPhotoProductForm({ ...photoProductForm, printDesignType: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Re-Order Level"><input value={photoProductForm.reorderLevel} onChange={(event) => setPhotoProductForm({ ...photoProductForm, reorderLevel: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Barcode"><input readOnly value={nextCodes.barcode} className={`${sheetInputClass} bg-mist`} /></SheetField>
                    <SheetField label="Disc % (POS)"><input value={photoProductForm.discount} onChange={(event) => setPhotoProductForm({ ...photoProductForm, discount: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Size"><input value={photoProductForm.size} onChange={(event) => setPhotoProductForm({ ...photoProductForm, size: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Colour"><input value={photoProductForm.color} onChange={(event) => setPhotoProductForm({ ...photoProductForm, color: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Job Category"><input value={photoProductForm.jobCategory} onChange={(event) => setPhotoProductForm({ ...photoProductForm, jobCategory: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Finished Item"><input value={photoProductForm.finishedItem} onChange={(event) => setPhotoProductForm({ ...photoProductForm, finishedItem: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Alias"><input value={photoProductForm.alias} onChange={(event) => setPhotoProductForm({ ...photoProductForm, alias: event.target.value })} className={sheetInputClass} /></SheetField>
                    <SheetField label="Supplier / Manufacturer"><select value={photoProductForm.supplierId} onChange={(event) => setPhotoProductForm({ ...photoProductForm, supplierId: event.target.value })} className={sheetSelectClass}>{operationalParties.map((party) => <option key={party.id} value={party.id}>{party.name} · {formatHumanLabel(party.party_type)}</option>)}</select></SheetField>
                    <SheetField label="Godown / Location"><select value={photoProductForm.locationId} onChange={(event) => setPhotoProductForm({ ...photoProductForm, locationId: event.target.value })} className={sheetSelectClass}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></SheetField>
                    <SheetField label="Quantity"><input value={photoProductForm.quantity} onChange={(event) => setPhotoProductForm({ ...photoProductForm, quantity: event.target.value })} inputMode="numeric" className={sheetInputClass} /></SheetField>
                  </div>
                </SheetBlock>
                <SheetBlock>
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                    <SheetField label="Cost Rate"><input value={photoProductForm.price} onChange={(event) => setPhotoProductForm({ ...photoProductForm, price: event.target.value })} inputMode="numeric" className={sheetInputClass} /></SheetField>
                    <SheetField label="Sale Rate"><input value={photoProductForm.saleRate} onChange={(event) => setPhotoProductForm({ ...photoProductForm, saleRate: event.target.value })} inputMode="numeric" className={sheetInputClass} /></SheetField>
                    <SheetField label="Sale Rate A"><input value={photoProductForm.saleRateA} onChange={(event) => setPhotoProductForm({ ...photoProductForm, saleRateA: event.target.value })} inputMode="numeric" className={sheetInputClass} /></SheetField>
                    <SheetField label="Retail Rate"><input value={photoProductForm.retailRate} onChange={(event) => setPhotoProductForm({ ...photoProductForm, retailRate: event.target.value })} inputMode="numeric" className={sheetInputClass} /></SheetField>
                    <SheetField label="Sale Rate B"><input value={photoProductForm.saleRateB} onChange={(event) => setPhotoProductForm({ ...photoProductForm, saleRateB: event.target.value })} inputMode="numeric" className={sheetInputClass} /></SheetField>
                    <SheetField label="Sale Rate C"><input value={photoProductForm.saleRateC} onChange={(event) => setPhotoProductForm({ ...photoProductForm, saleRateC: event.target.value })} inputMode="numeric" className={sheetInputClass} /></SheetField>
                    <SheetField label="Remarks" className="md:col-span-2"><input value={photoProductForm.notes} onChange={(event) => setPhotoProductForm({ ...photoProductForm, notes: event.target.value })} className={sheetInputClass} /></SheetField>
                  </div>
                </SheetBlock>
              </div>
              <aside className="space-y-3">
                <div className="overflow-hidden rounded-2xl bg-mist ring-1 ring-ink/10">
                  {productPhoto?.dataUrl.startsWith("data:image/") ? <img src={productPhoto.dataUrl} alt={productPhoto.name} className="aspect-[4/5] h-full w-full object-cover" /> : <button onClick={() => productPhotoInputRef.current?.click()} className="flex aspect-[4/5] w-full flex-col items-center justify-center gap-2 text-ink/45"><Camera size={28}/><span className="text-sm font-black">Add photo</span></button>}
                </div>
                <div className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/60">{productPhoto?.name || "No photo attached"}</div>
                {productPhotoStatus && <p className="rounded-2xl bg-mist px-3 py-2 text-sm font-bold text-ink/65">{productPhotoStatus}</p>}
                {savedPhotoProduct && <div className="flex flex-wrap gap-2 rounded-2xl bg-mist p-3"><Link href={`/products/${savedPhotoProduct.productId}`} className="rounded-md bg-ink px-3 py-2 text-sm font-black text-white">Open product</Link><Link href={`/print/barcode-labels/${savedPhotoProduct.productId}`} className="rounded-md bg-white px-3 py-2 text-sm font-black text-ink ring-1 ring-ink/10">Print barcode</Link><button onClick={() => { setProductPhoto(null); setSavedPhotoProduct(null); setProductPhotoStatus(""); }} className="rounded-md bg-white px-3 py-2 text-sm font-black text-ink ring-1 ring-ink/10">Add another</button></div>}
              </aside>
            </div>
          </IndustrySheet>

        </div>

        <div className="space-y-4">
          <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
            <div className="grid gap-3 md:grid-cols-[1fr_auto]">
              <label className="flex min-h-12 items-center gap-2 rounded-2xl bg-mist px-3 text-sm font-bold text-ink/55"><Search size={17}/><input value={inventorySearch} onChange={(e) => setInventorySearch(e.target.value)} className="min-w-0 flex-1 bg-transparent text-ink outline-none" aria-label="Search item code, barcode, supplier, colour, attribute, recency" /></label>
              <button onClick={() => productPhotoInputRef.current?.click()} className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-ink px-4 text-sm font-black text-white">Add product photo</button>
            </div>
            <div className="mt-4 grid gap-3">
              {inventoryRows.slice(0, 8).map((product) => {
                const unit = s.inventoryUnits.find((u) => u.product_id === product.id);
                const purchaseLine = s.purchaseLines.find((line) => line.product_id === product.id);
                const purchase = purchaseLine ? s.purchases.find((entry) => entry.id === purchaseLine.purchase_entry_id) : null;
                const productMedia = s.media.find((media) => media.product_id === product.id);
                return <article key={product.id} className="grid gap-3 rounded-2xl bg-mist p-3 md:grid-cols-[96px_1fr_auto]">
                  <div className="overflow-hidden rounded-xl bg-white">
                    {productMedia?.media_type === "image" && productMedia.media_url ? <img src={productMedia.media_url} alt={product.title} className="aspect-square h-full w-full object-cover" /> : <div className="flex aspect-square items-center justify-center text-ink/45"><Camera size={28}/></div>}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2"><StatusBadge value={product.status} />{unit && <StatusBadge value="stock unit" />}{productMedia && <StatusBadge value="photo linked" />}</div>
                    <h4 className="mt-2 truncate text-lg font-black">{product.title}</h4>
                    <p className="mt-1 text-sm text-ink/55">{product.category} · {product.color_note} · {s.parties.find((party) => party.id === product.supplier_id)?.name || "Supplier pending"}</p>
                    <div className="mt-2 grid gap-1 text-xs font-bold text-ink/55 sm:grid-cols-2">
                      <p className="font-mono">Item: {product.id}</p>
                      <p className="font-mono">Barcode: {product.barcode || unit?.barcode || "Pending"}</p>
                      <p>Location: {s.locations.find((location) => location.id === product.current_location_id)?.name || "Pending"}</p>
                      <p>Purchase: {purchase?.invoice_number || "Manual / pending invoice"}</p>
                    </div>
                  </div>
                  <div className="flex flex-row gap-2 md:flex-col">
                    <Link href={`/products/${product.id}`} className="inline-flex min-h-10 items-center justify-center rounded-xl bg-white px-3 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Open</Link>
                    <Link href={`/production/job-issue?product=${product.id}&version=${s.getCurrentProductVersion(product.id)?.id || ""}`} className="inline-flex min-h-10 items-center justify-center rounded-xl bg-white px-3 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10"><Send size={16}/></Link>
                    <Link href={`/print/barcode-labels/${product.id}`} className="inline-flex min-h-10 items-center justify-center rounded-xl bg-white px-3 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10"><Barcode size={16}/></Link>
                  </div>
                </article>;
              })}
              {inventoryRows.length === 0 && <EmptyState title="No inventory matched" body="Try item code, barcode, supplier, colour, category, or recent item text." />}
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {s.movements.filter((m) => m.movement_type === "inward").slice(0, 4).map((m) => <div key={m.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value="inventory inward" /><p className="mt-3 font-black">{s.products.find((p) => p.id === m.product_id)?.title}</p><p className="text-sm text-ink/55">To {s.locations.find((l) => l.id === m.to_location_id)?.name} · Qty {m.quantity}</p></div>)}
          </div>
        </div>
      </section>}

      {tab === "purchases" && <section className="space-y-4">
        <input ref={invoiceInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={(event) => handlePurchaseAttachment(event, "invoice")} />
        <input ref={ewayInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={(event) => handlePurchaseAttachment(event, "other")} />

        <IndustrySheet title="Purchase Entry" actions={
            <>
              <QuickActionButton icon={FileUp} tone="light" onClick={() => invoiceInputRef.current?.click()}>Invoice photograph</QuickActionButton>
              <QuickActionButton icon={FileText} tone="light" onClick={() => ewayInputRef.current?.click()}>E-way bill</QuickActionButton>
              <QuickActionButton icon={Save} tone="success" onClick={savePurchaseEntry}>{savingPurchase ? "Posting..." : "Post entry"}</QuickActionButton>
            </>
          }>
          {purchaseStatus && <p className="mt-3 rounded-2xl bg-mist px-3 py-2 text-sm font-bold text-ink/65">{purchaseStatus}</p>}

          <SheetBlock className="mt-4">
            <div className="grid gap-3 md:grid-cols-4 xl:grid-cols-6">
              <SheetField label="Series"><input className={sheetInputClass} value={purchaseForm.series} onChange={(event) => updatePurchaseForm("series", event.target.value)} /></SheetField>
              <SheetField label="No"><div className="grid grid-cols-[0.8fr_1fr_0.8fr] gap-1"><input className={sheetInputClass} value={purchaseForm.billPrefix} onChange={(event) => updatePurchaseForm("billPrefix", event.target.value)} /><input className={sheetInputClass} value={purchaseForm.billNo} onChange={(event) => updatePurchaseForm("billNo", event.target.value)} /><input className={sheetInputClass} value={purchaseForm.entryYear} onChange={(event) => updatePurchaseForm("entryYear", event.target.value)} /></div></SheetField>
              <SheetField label="Date"><input type="date" className={sheetInputClass} value={purchaseForm.invoiceDate} onChange={(event) => updatePurchaseForm("invoiceDate", event.target.value)} /></SheetField>
              <SheetField label="Accounting Dt"><input type="date" className={sheetInputClass} value={purchaseForm.accountingDate} onChange={(event) => updatePurchaseForm("accountingDate", event.target.value)} /></SheetField>
              <SheetField label="Alternative Dt"><input type="date" className={sheetInputClass} value={purchaseForm.alternativeDate} onChange={(event) => updatePurchaseForm("alternativeDate", event.target.value)} /></SheetField>
              <SheetField label="Party Bill No"><input className={sheetInputClass} value={purchaseForm.partyBillNo} onChange={(event) => updatePurchaseForm("partyBillNo", event.target.value)} /></SheetField>
              <SheetField label="Party"><select className={sheetSelectClass} value={purchaseForm.supplierId} onChange={(event) => updatePurchaseForm("supplierId", event.target.value)}>{purchaseParties.map((party) => <option key={party.id} value={party.id}>{party.name} · {formatHumanLabel(party.party_type)}</option>)}</select></SheetField>
              <SheetField label="Receiving Entity"><select className={sheetSelectClass} value={purchaseForm.companyEntityId} onChange={(event) => updatePurchaseForm("companyEntityId", event.target.value)}>{s.companyEntities.map((entity) => <option key={entity.id} value={entity.id}>{entity.name}</option>)}</select></SheetField>
              <SheetField label="Godown"><select className={sheetSelectClass} value={purchaseForm.godownId} onChange={(event) => updatePurchaseForm("godownId", event.target.value)}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></SheetField>
              <SheetField label="Inventory A/c"><input className={sheetInputClass} value={purchaseForm.inventoryAccount} onChange={(event) => updatePurchaseForm("inventoryAccount", event.target.value)} /></SheetField>
              <SheetField label="Agent"><input className={sheetInputClass} value={purchaseForm.agent} onChange={(event) => updatePurchaseForm("agent", event.target.value)} /></SheetField>
              <SheetField label="HSN"><input className={sheetInputClass} value={purchaseForm.hsn} onChange={(event) => updatePurchaseForm("hsn", event.target.value)} /></SheetField>
              <SheetField label="Barcode [F4]" className="md:col-span-2"><input className={`${sheetInputClass} font-mono`} value={purchaseForm.barcodeScan} onChange={(event) => updatePurchaseForm("barcodeScan", event.target.value)} /></SheetField>
              <SheetField label="Supplier GSTIN"><input className={`${sheetInputClass} font-mono`} value={purchaseForm.supplierGstin} onChange={(event) => updatePurchaseForm("supplierGstin", event.target.value)} /></SheetField>
              <SheetField label="Buyer GSTIN"><input className={`${sheetInputClass} font-mono`} value={purchaseForm.buyerGstin} onChange={(event) => updatePurchaseForm("buyerGstin", event.target.value)} /></SheetField>
              <SheetField label="Invoice No"><input className={sheetInputClass} value={purchaseForm.invoiceNumber} onChange={(event) => updatePurchaseForm("invoiceNumber", event.target.value)} /></SheetField>
              <SheetField label="Remarks / Terms" className="md:col-span-2"><input className={sheetInputClass} value={purchaseForm.notes} onChange={(event) => updatePurchaseForm("notes", event.target.value)} /></SheetField>
            </div>
          </SheetBlock>

          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {purchaseAttachments.map((attachment) => <div key={attachment.name + attachment.purpose} className="rounded-2xl bg-mist p-3"><div className="flex items-center justify-between gap-3"><div><p className="text-sm font-black">{formatHumanLabel(attachment.purpose)}</p><p className="text-sm text-ink/55">{attachment.name}</p></div><StatusBadge value={attachment.mediaType} /></div></div>)}
            {purchaseAttachments.length === 0 && <div className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Attach invoice photograph first. OCR will fill whatever it can, then you review the sheet.</div>}
          </div>

          {latestInvoiceAttachment && ocrStatus?.configured && <div className="mt-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-ink/10">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge value={invoiceOcrResult?.status || (invoiceOcrLoading ? "reading" : "ready")} />
                  <StatusBadge value="human review required" />
                </div>
                <p className="mt-2 text-sm font-bold text-ink/60">
                  OCR reads the invoice into this sheet only. Posting the purchase is still your confirmation.
                </p>
                {ocrStatus.monthly_usage_count !== undefined && <p className="mt-1 text-xs font-black text-ink/35">This month: {ocrStatus.monthly_usage_count} OCR request(s)</p>}
              </div>
              <button
                onClick={() => runInvoiceOCR(latestInvoiceAttachment)}
                disabled={invoiceOcrLoading}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-mist px-3 text-sm font-black text-ink disabled:opacity-60"
              >
                <RotateCcw size={15} />
                {invoiceOcrLoading ? "Reading..." : invoiceOcrResult ? "Retry OCR" : "Read invoice"}
              </button>
            </div>

            {invoiceOcrResult && <div className="mt-4 grid gap-3 lg:grid-cols-[0.9fr_1.1fr]">
              <div className="rounded-2xl bg-mist p-3">
                <p className="text-sm font-black text-ink">OCR Review</p>
                <div className="mt-3 grid gap-2 text-sm font-bold text-ink/65">
                  <p>Supplier: <span className="text-ink">{invoiceOcrResult.supplier_name || invoiceOcrResult.supplier_guess || "Needs review"}</span></p>
                  <p>Invoice: <span className="text-ink">{invoiceOcrResult.invoice_number || "Needs review"}</span></p>
                  <p>Date: <span className="text-ink">{invoiceOcrResult.invoice_date || "Needs review"}</span></p>
                  <p>GSTIN: <span className="text-ink">{invoiceOcrResult.gstin_supplier || "Needs review"}</span></p>
                  <p>Total: <span className="text-ink">{invoiceOcrResult.total ?? "Needs review"}</span></p>
                  <p>Confidence: <span className="text-ink">{Math.round((invoiceOcrResult.confidence || 0) * 100)}%</span></p>
                </div>
                {invoiceOcrResult.error && <p className="mt-3 rounded-xl bg-urgent/10 px-3 py-2 text-sm font-bold text-urgent">{invoiceOcrResult.error}</p>}
              </div>
              <div className="rounded-2xl bg-mist p-3">
                <p className="text-sm font-black text-ink">Extracted Lines</p>
                <div className="mt-3 space-y-2">
                  {(invoiceOcrResult.line_items || []).slice(0, 4).map((line, index) => (
                    <div key={index} className="rounded-xl bg-white p-3 text-sm font-bold text-ink/65 ring-1 ring-ink/8">
                      <p className="text-ink">{String(line.raw_description || line.description || "Line item needs review")}</p>
                      <p className="mt-1">Qty {String(line.quantity || "?" )} · Rate {String(line.rate || "?")} · HSN {String(line.hsn_code || "needs review")}</p>
                    </div>
                  ))}
                  {!invoiceOcrResult.line_items?.length && <p className="rounded-xl bg-white p-3 text-sm font-bold text-ink/55 ring-1 ring-ink/8">No line items extracted. Enter lines manually.</p>}
                </div>
              </div>
            </div>}
          </div>}

          {latestInvoiceAttachment && !ocrStatus?.configured && isAdminForOcr && <div className="mt-4 rounded-2xl bg-watch/15 p-3 text-sm font-black text-ink ring-1 ring-watch/30">
            OCR not configured. Add `OPENAI_API_KEY` on the server to enable invoice reading.
          </div>}
          <SheetTabs tabs={billingTermTabs} />
        </IndustrySheet>

        <div className="overflow-hidden rounded-2xl bg-white shadow-satva ring-1 ring-ink/5">
          <div className="flex items-center justify-between gap-3 border-b border-ink/10 p-4">
            <div>
              <h3 className="text-lg font-black">Item Details</h3>
              <p className="text-sm text-ink/55">Supplier code is mapped to business item code. Blank/new item codes create item-master records when posted.</p>
            </div>
            <QuickActionButton icon={Plus} tone="light" onClick={addEntryLine}>Add line</QuickActionButton>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1380px] border-collapse text-sm">
              <thead className="bg-mist text-left text-xs uppercase text-ink/55">
                <tr>
                  <th className="px-3 py-3">Barcode / Supplier Code</th>
                  <th className="px-3 py-3">Item</th>
                  <th className="px-3 py-3">Note</th>
                  <th className="px-3 py-3">Business Item Code</th>
                  <th className="px-3 py-3">Category</th>
                  <th className="px-3 py-3 text-right">Qty</th>
                  <th className="px-3 py-3">Unit</th>
                  <th className="px-3 py-3 text-right">Rate</th>
                  <th className="px-3 py-3 text-right">Disc(%)</th>
                  <th className="px-3 py-3">HSN</th>
                  <th className="px-3 py-3 text-right">GST %</th>
                  <th className="px-3 py-3">Godown</th>
                  <th className="px-3 py-3 text-right">Amt</th>
                  <th className="px-3 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {entryLines.map((line) => {
                  const selectedProduct = s.products.find((product) => product.id === line.productId);
                  const previewCode = line.internalCode || productCodesFromId(createProductId(s.products, purchaseForm.companyEntityId, line.category, line.category)).internalCode;
                  return <tr key={line.id} className="border-t border-ink/10 align-top">
                    <td className="p-2"><input className="min-h-10 w-full rounded-lg bg-mist px-2 font-mono outline-none" value={line.supplierCode} onChange={(event) => updateLine(line.id, "supplierCode", event.target.value)} aria-label="Supplier code or barcode" /></td>
                    <td className="p-2"><input className="min-h-10 w-full rounded-lg bg-mist px-2 outline-none" value={line.description} onChange={(event) => updateLine(line.id, "description", event.target.value)} aria-label="Full item name from invoice" /></td>
                    <td className="p-2"><input className="min-h-10 w-full rounded-lg bg-mist px-2 outline-none" value={line.note} onChange={(event) => updateLine(line.id, "note", event.target.value)} aria-label="Line note" /></td>
                    <td className="p-2">
                      <select className="min-h-10 w-full rounded-lg bg-mist px-2 font-mono outline-none" value={line.productId} onChange={(event) => updateLine(line.id, "productId", event.target.value)}>
                        <option value="">Create new: {previewCode}</option>
                        {s.products.map((product) => <option key={product.id} value={product.id}>{product.id} · {product.title}</option>)}
                      </select>
                      <p className="mt-1 text-[11px] font-bold text-ink/45">{selectedProduct ? "Existing item master" : "Will add to item master"}</p>
                    </td>
                    <td className="p-2"><select className="min-h-10 w-full rounded-lg bg-mist px-2 outline-none" value={line.category} onChange={(event) => updateLine(line.id, "category", event.target.value)}><option value="saree">Saree</option><option value="fabric">Fabric</option><option value="lehenga">Lehenga</option><option value="dupatta">Dupatta</option><option value="blouse">Blouse</option><option value="ghagra set">Ghagra set</option></select></td>
                    <td className="p-2"><input className="min-h-10 w-20 rounded-lg bg-mist px-2 text-right outline-none" inputMode="decimal" value={line.quantity} onChange={(event) => updateLine(line.id, "quantity", event.target.value)} /></td>
                    <td className="p-2"><input className="min-h-10 w-20 rounded-lg bg-mist px-2 outline-none" value={line.unit} onChange={(event) => updateLine(line.id, "unit", event.target.value)} /></td>
                    <td className="p-2"><input className="min-h-10 w-24 rounded-lg bg-mist px-2 text-right outline-none" inputMode="decimal" value={line.rate} onChange={(event) => updateLine(line.id, "rate", event.target.value)} /></td>
                    <td className="p-2"><input className="min-h-10 w-20 rounded-lg bg-mist px-2 text-right outline-none" inputMode="decimal" value={line.discount} onChange={(event) => updateLine(line.id, "discount", event.target.value)} /></td>
                    <td className="p-2"><input className="min-h-10 w-24 rounded-lg bg-mist px-2 outline-none" value={line.hsnCode} onChange={(event) => updateLine(line.id, "hsnCode", event.target.value)} aria-label="HSN code" /></td>
                    <td className="p-2"><input className="min-h-10 w-20 rounded-lg bg-mist px-2 text-right outline-none" inputMode="decimal" value={line.gstRate} onChange={(event) => updateLine(line.id, "gstRate", event.target.value)} /></td>
                    <td className="p-2"><select className="min-h-10 w-full rounded-lg bg-mist px-2 outline-none" value={line.locationId} onChange={(event) => updateLine(line.id, "locationId", event.target.value)}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></td>
                    <td className="p-2 text-right font-black">Rs {(Math.round((lineTaxable(line) + lineTax(line)) * 100) / 100).toLocaleString("en-IN")}</td>
                    <td className="p-2"><button onClick={() => removeEntryLine(line.id)} className="grid h-10 w-10 place-items-center rounded-lg bg-mist text-ink/55"><Trash2 size={16}/></button></td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
          <div className="grid gap-3 border-t border-ink/10 p-4 lg:grid-cols-[1fr_420px]">
            <div className="grid gap-2 sm:grid-cols-4">
              <div className="rounded-xl bg-mist p-3"><p className="text-xs font-black uppercase text-ink/45">Total Qty</p><p className="font-black">{entryLines.reduce((sum, line) => sum + Number(line.quantity || 0), 0).toLocaleString("en-IN")} PCS</p></div>
              <div className="rounded-xl bg-mist p-3"><p className="text-xs font-black uppercase text-ink/45">Gross Total</p><p className="font-black">Rs {entryLines.reduce((sum, line) => sum + lineGross(line), 0).toLocaleString("en-IN")}</p></div>
              <div className="rounded-xl bg-mist p-3"><p className="text-xs font-black uppercase text-ink/45">Taxable Amt</p><p className="font-black">Rs {purchaseSubtotal.toLocaleString("en-IN")}</p></div>
              <div className="rounded-xl bg-mist p-3"><p className="text-xs font-black uppercase text-ink/45">GST</p><p className="font-black">Rs {purchaseTax.toLocaleString("en-IN")}</p></div>
            </div>
            <div className="rounded-2xl bg-ink p-4 text-white">
              <div className="flex justify-between text-sm"><span>Taxable Amount</span><strong>Rs {purchaseSubtotal.toLocaleString("en-IN")}</strong></div>
              <div className="mt-2 flex justify-between text-sm"><span>GST / Input Tax</span><strong>Rs {purchaseTax.toLocaleString("en-IN")}</strong></div>
              <div className="mt-3 flex justify-between border-t border-white/20 pt-3 text-lg"><span>Net Amt</span><strong>Rs {purchaseTotal.toLocaleString("en-IN")}</strong></div>
            </div>
          </div>
        </div>

        {savedPurchase && <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h3 className="text-lg font-black">Purchase entry posted</h3><p className="text-sm text-ink/55">{savedPurchase.lineCount} items · {savedPurchase.newProductCount} new item-master records · Accounting {savedPurchase.accountingId}</p></div>
            <div className="flex flex-wrap gap-2">
              <Link href={`/print/purchase-entry/${savedPurchase.purchaseId}`} className="inline-flex min-h-10 items-center rounded-md bg-ink px-3 text-sm font-black text-white">Print purchase entry</Link>
              {savedPurchase.barcodeProductIds.slice(0, 1).map((productId) => <Link key={productId} href={`/print/barcode-labels/${productId}`} className="inline-flex min-h-10 items-center rounded-md bg-white px-3 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Print barcodes</Link>)}
            </div>
          </div>
        </div>}

        <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
          <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
            <h3 className="mb-3 text-xl font-black">Posted purchase entries</h3>
            <div className="space-y-3">{s.purchases.slice(0, 5).map((purchase) => <div key={purchase.id} className="rounded-2xl bg-mist p-3"><div className="flex items-start justify-between gap-3"><div><p className="font-black">{purchase.invoice_number || "Draft invoice"}</p><p className="text-sm text-ink/55">{s.parties.find((x) => x.id === purchase.supplier_id)?.name} · Rs {purchase.total.toLocaleString("en-IN")}</p></div><StatusBadge value={purchase.status} /></div><div className="mt-3 flex flex-wrap gap-2"><Link href={`/print/purchase-entry/${purchase.id}`} className="rounded-md bg-white px-3 py-2 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Print</Link><Link href={`/print/barcode-labels/${s.purchaseLines.find((line) => line.purchase_entry_id === purchase.id)?.product_id || s.products[0]?.id}`} className="rounded-md bg-white px-3 py-2 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Barcodes</Link></div></div>)}</div>
          </div>
          <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
            <h3 className="mb-3 text-xl font-black">Attachments</h3>
            <div className="grid gap-3 sm:grid-cols-2">{s.media.filter((m) => m.entity_type === "purchase_entry" || m.purpose === "invoice").slice(0, 4).map((m) => <EvidenceMediaCard key={m.id} media={m} />)}</div>
          </div>
        </div>
      </section>}

      {tab === "returns" && <section className="space-y-4">
        <input ref={returnPhotoInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={handleReturnProof} />
        <IndustrySheet title="Purchase Return" actions={<><QuickActionButton icon={Camera} tone="light" onClick={() => returnPhotoInputRef.current?.click()}>Return photo</QuickActionButton><QuickActionButton icon={RotateCcw} tone="success" onClick={postPurchaseReturn}>Post return</QuickActionButton></>}>
          {returnStatus && <p className="mt-3 rounded-2xl bg-mist px-3 py-2 text-sm font-bold text-ink/65">{returnStatus}</p>}
          <SheetBlock className="mt-4">
            <div className="grid gap-3 md:grid-cols-4 xl:grid-cols-6">
              <SheetField label="Series"><input className={sheetInputClass} value={returnForm.series} onChange={(event) => setReturnForm((current) => ({ ...current, series: event.target.value }))} /></SheetField>
              <SheetField label="Bill No"><div className="grid grid-cols-[0.8fr_1fr_0.8fr] gap-1"><input className={sheetInputClass} value={returnForm.billPrefix} onChange={(event) => setReturnForm((current) => ({ ...current, billPrefix: event.target.value }))} /><input className={sheetInputClass} value={returnForm.billNo} onChange={(event) => setReturnForm((current) => ({ ...current, billNo: event.target.value }))} /><input className={sheetInputClass} value={returnForm.entryYear} onChange={(event) => setReturnForm((current) => ({ ...current, entryYear: event.target.value }))} /></div></SheetField>
              <SheetField label="Accounting Dt"><input type="date" className={sheetInputClass} value={returnForm.accountingDate} onChange={(event) => setReturnForm((current) => ({ ...current, accountingDate: event.target.value }))} /></SheetField>
              <SheetField label="Alternative Dt"><input type="date" className={sheetInputClass} value={returnForm.alternativeDate} onChange={(event) => setReturnForm((current) => ({ ...current, alternativeDate: event.target.value }))} /></SheetField>
              <SheetField label="Party"><input readOnly className={`${sheetInputClass} bg-mist`} value={s.parties.find((p) => p.id === returnPurchase?.supplier_id)?.name || "Supplier"} /></SheetField>
              <SheetField label="Godown"><select className={sheetSelectClass} value={returnForm.godownId} onChange={(event) => setReturnForm((current) => ({ ...current, godownId: event.target.value }))}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></SheetField>
              <SheetField label="Original Invoice No"><select className={sheetSelectClass} value={returnForm.purchaseId} onChange={(event) => setReturnForm((current) => ({ ...current, purchaseId: event.target.value, itemCode: s.purchaseLines.find((line) => line.purchase_entry_id === event.target.value)?.internal_code || "" }))}>{s.purchases.map((purchase) => <option key={purchase.id} value={purchase.id}>{purchase.invoice_number || purchase.id}</option>)}</select></SheetField>
              <SheetField label="Inventory A/c"><input className={sheetInputClass} value={returnForm.inventoryAccount} onChange={(event) => setReturnForm((current) => ({ ...current, inventoryAccount: event.target.value }))} /></SheetField>
              <SheetField label="Agent"><input className={sheetInputClass} value={returnForm.agent} onChange={(event) => setReturnForm((current) => ({ ...current, agent: event.target.value }))} /></SheetField>
              <SheetField label="HSN"><input className={sheetInputClass} value={returnForm.hsn} onChange={(event) => setReturnForm((current) => ({ ...current, hsn: event.target.value }))} /></SheetField>
              <SheetField label="Barcode [F4]" className="md:col-span-2"><input className={`${sheetInputClass} font-mono`} value={returnForm.itemCode} onChange={(event) => setReturnForm((current) => ({ ...current, itemCode: event.target.value }))} /></SheetField>
              <SheetField label="Qty"><input className={sheetInputClass} inputMode="decimal" value={returnForm.quantity} onChange={(event) => setReturnForm((current) => ({ ...current, quantity: event.target.value }))} /></SheetField>
              <SheetField label="Reason" className="md:col-span-3"><input className={sheetInputClass} value={returnForm.reason} onChange={(event) => setReturnForm((current) => ({ ...current, reason: event.target.value }))} /></SheetField>
            </div>
          </SheetBlock>
          <div className="mt-4 overflow-x-auto rounded-2xl ring-1 ring-ink/10">
            <table className="w-full min-w-[900px] border-collapse text-sm">
              <thead className="bg-mist text-left text-xs uppercase text-ink/55"><tr><th className="px-3 py-3">Barcode</th><th className="px-3 py-3">Item</th><th className="px-3 py-3">Note</th><th className="px-3 py-3 text-right">Qty</th><th className="px-3 py-3">Unit</th><th className="px-3 py-3 text-right">Rate</th><th className="px-3 py-3 text-right">Disc(%)</th><th className="px-3 py-3 text-right">Amt</th></tr></thead>
              <tbody><tr className="border-t border-ink/10"><td className="p-3 font-mono">{returnLine?.internal_code || returnLine?.supplier_code || returnLine?.product_id || "-"}</td><td className="p-3">{returnLine?.raw_description || "Scan item code"}</td><td className="p-3">{returnForm.reason}</td><td className="p-3 text-right">{returnForm.quantity}</td><td className="p-3">{returnLine?.unit || "-"}</td><td className="p-3 text-right">Rs {(returnLine?.rate || 0).toLocaleString("en-IN")}</td><td className="p-3 text-right">0.00</td><td className="p-3 text-right font-black">Rs {(Math.round((Number(returnForm.quantity || 0) * (returnLine?.rate || 0) * (1 + Number(returnLine?.gst_rate || 0) / 100)) * 100) / 100).toLocaleString("en-IN")}</td></tr></tbody>
            </table>
          </div>
          <div className="mt-3 grid gap-3 md:grid-cols-4">
            <div className="rounded-xl bg-mist p-3"><p className="text-xs font-black uppercase text-ink/45">Total Qty</p><p className="font-black">{returnForm.quantity} {returnLine?.unit || "PCS"}</p></div>
            <div className="rounded-xl bg-mist p-3"><p className="text-xs font-black uppercase text-ink/45">Gross Total</p><p className="font-black">Rs {(Number(returnForm.quantity || 0) * (returnLine?.rate || 0)).toLocaleString("en-IN")}</p></div>
            <div className="rounded-xl bg-mist p-3"><p className="text-xs font-black uppercase text-ink/45">GST</p><p className="font-black">{returnLine?.gst_rate || 0}%</p></div>
            <div className="rounded-xl bg-ink p-3 text-white"><p className="text-xs font-black uppercase text-white/55">Net Amt</p><p className="font-black">Rs {(Math.round((Number(returnForm.quantity || 0) * (returnLine?.rate || 0) * (1 + Number(returnLine?.gst_rate || 0) / 100)) * 100) / 100).toLocaleString("en-IN")}</p></div>
          </div>
          <div className="mt-3"><SheetTabs tabs={billingTermTabs} /></div>
          {returnPhoto && <p className="mt-3 rounded-2xl bg-mist p-3 text-sm font-bold text-ink/60">Proof attached: {returnPhoto.name}</p>}
          {savedReturn && <div className="mt-4 flex flex-wrap gap-2 rounded-2xl bg-mist p-3"><Link href={`/print/purchase-return/${savedReturn.returnId}`} className="rounded-md bg-ink px-3 py-2 text-sm font-black text-white">Print purchase return</Link>{savedReturn.productId && <Link href={`/print/barcode-labels/${savedReturn.productId}`} className="rounded-md bg-white px-3 py-2 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Print barcode</Link>}</div>}
        </IndustrySheet>
        <div className="grid gap-3 md:grid-cols-2">{s.purchaseReturns.map((r) => <div key={r.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={r.status} /><p className="mt-2 font-black">{s.parties.find((p) => p.id === r.supplier_id)?.name}</p><p className="text-sm text-ink/55">{r.internal_code || r.purchase_entry_id} · {r.reason} · Rs {r.total_amount.toLocaleString("en-IN")}</p><div className="mt-3"><Link href={`/print/purchase-return/${r.id}`} className="rounded-md bg-mist px-3 py-2 text-sm font-black text-ink">Print</Link></div></div>)}</div>
      </section>}

      {tab === "debit" && <section className="space-y-4">
        <input ref={debitPhotoInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={handleDebitProof} />
        <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h3 className="text-xl font-black">Debit Note</h3><p className="mt-1 text-sm text-ink/55">Same accounting concept as purchase return, used for supplier debit adjustments. Pull original invoice details by item code/barcode.</p></div>
            <div className="flex flex-wrap gap-2"><QuickActionButton icon={Camera} tone="light" onClick={() => debitPhotoInputRef.current?.click()}>Proof photo</QuickActionButton><QuickActionButton icon={FileText} tone="success" onClick={postDebitNote}>Post debit note</QuickActionButton></div>
          </div>
          {debitStatus && <p className="mt-3 rounded-2xl bg-mist px-3 py-2 text-sm font-bold text-ink/65">{debitStatus}</p>}
          <div className="mt-4 grid gap-3 lg:grid-cols-5">
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Original purchase invoice<select className="mt-2 w-full bg-transparent text-ink outline-none" value={debitForm.purchaseId} onChange={(event) => setDebitForm((current) => ({ ...current, purchaseId: event.target.value, itemCode: s.purchaseLines.find((line) => line.purchase_entry_id === event.target.value)?.internal_code || "" }))}>{s.purchases.map((purchase) => <option key={purchase.id} value={purchase.id}>{purchase.invoice_number || purchase.id}</option>)}</select></label>
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Barcode / item code<input className="mt-2 w-full bg-transparent font-mono text-ink outline-none" value={debitForm.itemCode} onChange={(event) => setDebitForm((current) => ({ ...current, itemCode: event.target.value }))} /></label>
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Quantity<input className="mt-2 w-full bg-transparent text-ink outline-none" inputMode="decimal" value={debitForm.quantity} onChange={(event) => setDebitForm((current) => ({ ...current, quantity: event.target.value }))} /></label>
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Debit amount<input className="mt-2 w-full bg-transparent text-ink outline-none" inputMode="decimal" value={debitForm.amount} onChange={(event) => setDebitForm((current) => ({ ...current, amount: event.target.value }))} aria-label="Debit amount" /></label>
            <label className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/55">Reason<input className="mt-2 w-full bg-transparent text-ink outline-none" value={debitForm.reason} onChange={(event) => setDebitForm((current) => ({ ...current, reason: event.target.value }))} /></label>
          </div>
          <div className="mt-4 overflow-x-auto rounded-2xl ring-1 ring-ink/10">
            <table className="w-full min-w-[900px] border-collapse text-sm">
              <thead className="bg-mist text-left text-xs uppercase text-ink/55"><tr><th className="px-3 py-3">Supplier</th><th className="px-3 py-3">Supplier Code</th><th className="px-3 py-3">Business Item Code</th><th className="px-3 py-3">Item</th><th className="px-3 py-3">UOM</th><th className="px-3 py-3 text-right">Qty</th><th className="px-3 py-3 text-right">Rate</th><th className="px-3 py-3">HSN</th><th className="px-3 py-3 text-right">GST %</th><th className="px-3 py-3 text-right">Debit Value</th></tr></thead>
              <tbody><tr className="border-t border-ink/10"><td className="p-3">{s.parties.find((p) => p.id === debitPurchase?.supplier_id)?.name || "Supplier"}</td><td className="p-3 font-mono">{debitLine?.supplier_code || "-"}</td><td className="p-3 font-mono">{debitLine?.internal_code || debitLine?.product_id || "-"}</td><td className="p-3">{debitLine?.raw_description || "Scan item code"}</td><td className="p-3">{debitLine?.unit || "-"}</td><td className="p-3 text-right">{debitForm.quantity}</td><td className="p-3 text-right">Rs {(debitLine?.rate || 0).toLocaleString("en-IN")}</td><td className="p-3">{debitLine?.hsn_code || "-"}</td><td className="p-3 text-right">{debitLine?.gst_rate || 0}</td><td className="p-3 text-right font-black">Rs {(Number(debitForm.amount || 0) || Math.round((Number(debitForm.quantity || 0) * (debitLine?.rate || 0) * (1 + Number(debitLine?.gst_rate || 0) / 100)) * 100) / 100).toLocaleString("en-IN")}</td></tr></tbody>
            </table>
          </div>
          {debitPhoto && <p className="mt-3 rounded-2xl bg-mist p-3 text-sm font-bold text-ink/60">Proof attached: {debitPhoto.name}</p>}
          {savedDebit && <div className="mt-4 flex flex-wrap gap-2 rounded-2xl bg-mist p-3"><Link href={`/print/debit-note/${savedDebit.noteId}`} className="rounded-md bg-ink px-3 py-2 text-sm font-black text-white">Print debit note</Link>{savedDebit.productId && <Link href={`/print/barcode-labels/${savedDebit.productId}`} className="rounded-md bg-white px-3 py-2 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Print barcode</Link>}</div>}
        </div>
        <div className="grid gap-3 md:grid-cols-2">{s.debitCreditNotes.filter((n) => n.note_type === "debit").map((n) => <div key={n.id} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><StatusBadge value={n.status} /><p className="mt-2 font-black">Debit note · Rs {n.amount.toLocaleString("en-IN")}</p><p className="text-sm text-ink/55">{n.internal_code || n.related_entity_id} · {n.reason}</p><div className="mt-3"><Link href={`/print/debit-note/${n.id}`} className="rounded-md bg-mist px-3 py-2 text-sm font-black text-ink">Print</Link></div></div>)}</div>
      </section>}

      {tab === "credit" && <section className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><div className="flex items-center justify-between"><h3 className="text-xl font-black">Credit Notes</h3><QuickActionButton icon={FileText} onClick={() => s.createDebitCreditNote("credit")}>Create credit note</QuickActionButton></div><div className="mt-4 grid gap-3 md:grid-cols-2">{s.debitCreditNotes.filter((n) => n.note_type === "credit").map((n) => <div key={n.id} className="rounded-2xl bg-mist p-3"><StatusBadge value={n.status} /><p className="mt-2 font-black">Credit note · Rs {n.amount}</p><p className="text-sm text-ink/55">{n.reason}</p></div>)}</div></section>}
      {tab === "analysis" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{["Supplier breakdown", "Spend over time", "Top items by spend", "Dead purchase stock", "Return rate by supplier"].map((x) => <div key={x} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><p className="font-black">{x}</p><p className="mt-2 text-sm text-ink/55">Analysis grows from purchase entries and supplier history.</p></div>)}</section>}
    </div>
  );
}
