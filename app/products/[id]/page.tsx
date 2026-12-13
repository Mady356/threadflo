"use client";

import { businessDateOf, businessToday } from "@/lib/threadflo/business-calendar";
import { ChangeEvent, use, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, Camera, Check, Circle, FileText, Link2, LockKeyhole, RotateCcw, Save } from "lucide-react";
import { StatusBadge } from "@/components/os/StatusBadge";
import { VisualFingerprintTab } from "@/components/product-passport/VisualFingerprintTab";
import { getProductBarcodeValue, getProductDisplayCode } from "@/lib/business-product-codes";
import { getCustomerFacingProductImage } from "@/lib/customerFacingImages";
import { formatHumanLabel, formatStatusLabel } from "@/lib/os-format";
import { canPerformAction, canViewField, getDefaultRouteForRole, isMakerRole } from "@/lib/persona";
import { getPassportTabContext } from "@/lib/passport-tab";
import {
  getMajorLifecycleTabs,
  getMilestoneContent,
  getMilestonesForTab,
  getProductPassportLifecycleState,
  type ProductPassportMajorTab,
} from "@/lib/product-passport-lifecycle";
import { buildProductTrackingRelatedRecords, getProductTrackingState } from "@/lib/product-tracking";
import { mapPersonaRoleToAppRole } from "@/lib/work-items";
import { useOSStore } from "@/lib/os-store";
import type * as T from "@/lib/os-types";

const tabs = [
  "Purchase",
  "Production",
  "Inventory",
  "Sales",
  "Visual Fingerprint",
] as const;

type PassportTab = (typeof tabs)[number];
const tabQueryValues: Record<PassportTab, string> = {
  Purchase: "purchase",
  Production: "production",
  Inventory: "inventory",
  Sales: "sales",
  "Visual Fingerprint": "visual-fingerprint",
};

const normalizePassportTab = (value?: string | null): PassportTab | null => {
  const normalized = String(value || "").trim().toLowerCase().replaceAll("_", "-");
  if (normalized === "purchase") return "Purchase";
  if (normalized === "production") return "Production";
  if (normalized === "inventory") return "Inventory";
  if (normalized === "sales") return "Sales";
  if (["visual-fingerprint", "visual", "fingerprint", "design", "design-dna"].includes(normalized)) return "Visual Fingerprint";
  return null;
};

type SupplierPanel = "invoice" | "link" | "return" | null;
type DocumentDraft = { file: File; dataUrl: string; name: string; mediaType: T.ProductMedia["media_type"] };

const fileToDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

const mediaTypeFor = (file: File): T.ProductMedia["media_type"] => {
  if (file.type.startsWith("image/")) return "image";
  if (file.type === "application/pdf") return "pdf";
  return "document";
};

type PassportTabContext = {
  product?: T.Product;
  currentVersion: T.ProductVersion | null;
  supplierDocs: ReturnType<ReturnType<typeof useOSStore>["getSupplierDocumentsForVersion"]> | null;
  jobs: T.ProductionJob[];
  movements: T.InventoryMovement[];
  qcRecords: T.QCRecord[];
  saleRows: Array<{ line: T.SaleLineItem; sale: T.SaleEntry | null }>;
  interactions: T.CustomerInteraction[];
  alterations: T.AlterationRequest[];
  returns: T.SalesReturn[];
  media: T.ProductMedia[];
  inventoryUnits: T.InventoryUnit[];
  role: string;
};

type CustomerFacingReadiness = {
  status: "ready" | "not_ready" | "needs_review";
  label: string;
  missing: string[];
};

const hasApprovedCataloguePhoto = (media: T.ProductMedia[]) => media.some((item) =>
  item.catalogue_approved ||
  item.typed_media_type === "final_catalogue_photo" ||
  (item.purpose === "catalog" && !/reject/i.test(item.notes || ""))
);

const getCustomerFacingReadiness = (
  product: T.Product,
  currentVersion: T.ProductVersion | null,
  media: T.ProductMedia[],
  inventoryUnits: T.InventoryUnit[],
  qcRecords: T.QCRecord[],
): CustomerFacingReadiness => {
  const missing: string[] = [];
  const salePrice = inventoryUnits.find((unit) => unit.product_id === product.id)?.selling_price;
  const hasStock = inventoryUnits.some((unit) => unit.product_id === product.id && unit.quantity > 0 && unit.status !== "sold");
  if (!["ready", "active", "ready_for_sale"].includes(product.status) && currentVersion?.stage !== "ready_for_sale") missing.push("Ready for sale status");
  if (!salePrice || salePrice <= 0) missing.push("Selling price");
  if (!hasStock) missing.push("Available stock");
  if (!hasApprovedCataloguePhoto(media)) missing.push("Approved catalogue photo");
  if (qcRecords.some((record) => record.product_id === product.id && record.resolution_status === "open")) missing.push("QC resolution");
  if (product.status === "sold" || currentVersion?.stage === "sold") missing.push("Available item");
  if (!missing.length) return { status: "ready", label: "Customer Ready", missing };
  if (missing.some((item) => item.includes("QC"))) return { status: "needs_review", label: `Needs: ${missing[0]}`, missing };
  return { status: "not_ready", label: `Needs: ${missing[0]}`, missing };
};

const getDefaultProductPassportTab = (context: PassportTabContext): PassportTab => {
  const product = context.product;
  const stage = context.currentVersion?.stage || product?.status || "";
  const status = product?.status || "";
  const productionRelevant = Boolean(
    context.jobs.length ||
    context.qcRecords.some((record) => record.product_id === product?.id) ||
    context.movements.some((movement) => ["job_issue", "job_receive"].includes(movement.movement_type)) ||
    ["dyed_fabric", "embroidered_fabric", "stitched_garment", "finished_good", "returned", "correction"].includes(stage) ||
    /production|work|qc|karigar|tailor|dyer|finisher/i.test(status),
  );
  if (productionRelevant) return "Production";
  const hasSalesPrice = context.inventoryUnits.some((unit) => unit.product_id === product?.id && Number(unit.selling_price || 0) > 0);
  const hasCatalogueMedia = context.media.some((item) => ["final_catalogue_photo", "catalogue_candidate", "ai_preview"].includes(item.typed_media_type || ""));
  const salesRelevant = Boolean(
    ["ready_for_sale", "sold", "returned"].includes(status) ||
    ["ready_for_sale", "sold", "returned"].includes(stage) ||
    hasSalesPrice ||
    hasCatalogueMedia ||
    context.saleRows.length ||
    context.interactions.length ||
    context.alterations.length ||
    context.returns.length,
  );
  if (salesRelevant) return "Sales";
  const purchaseRelevant = Boolean(
    product?.supplier_id ||
    context.supplierDocs?.invoices.length ||
    context.supplierDocs?.returns.length ||
    context.supplierDocs?.documents.length ||
    context.currentVersion?.stage === "raw_fabric",
  );
  if (purchaseRelevant) return "Purchase";
  return "Inventory";
};

const movementBusinessLabel = (movementType: T.MovementType) => ({
  inward: "Inward",
  transfer: "Transfer",
  inter_entity_sale: "Transfer",
  job_issue: "Job Issue",
  job_receive: "Job Receive",
  sale: "Sale",
  return: "Return",
  alteration_send: "Alteration Send",
  alteration_receive: "Alteration Receive",
  adjustment: "Adjustment",
  write_off: "Write-off",
})[movementType] || formatStatusLabel(movementType);

export default function ProductPassport({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const s = useOSStore();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const requestedTab = normalizePassportTab(searchParams.get("tab"));
  const requestedMilestone = searchParams.get("milestone");
  const purchaseAction = searchParams.get("purchaseAction");
  const selectedCustomer = s.getCustomerPassport(searchParams.get("customer"));
  const p = s.products.find((product) => product.id === id);
  const versions = s.getProductVersions(id);
  const currentVersion = versions.at(-1) || null;
  const makerPartyId = s.activeUser.external_party_id;
  const [tab, setTab] = useState<PassportTab | null>(null);
  const [supplierPanel, setSupplierPanel] = useState<SupplierPanel>(null);
  const [supplierStatus, setSupplierStatus] = useState("");
  const [salesStatus, setSalesStatus] = useState("");
  const [supplierSearch, setSupplierSearch] = useState("");
  const [selectedPurchaseLineId, setSelectedPurchaseLineId] = useState("");
  const [invoiceFile, setInvoiceFile] = useState<DocumentDraft | null>(null);
  const [returnFile, setReturnFile] = useState<DocumentDraft | null>(null);
  const invoiceInputRef = useRef<HTMLInputElement>(null);
  const returnInputRef = useRef<HTMLInputElement>(null);

  const firstSupplierId = s.parties.find((party) => ["supplier", "manufacturer"].includes(party.party_type))?.id || s.parties[0]?.id || "";
  const [invoiceForm, setInvoiceForm] = useState({
    supplierId: firstSupplierId,
    invoiceNumber: "",
    invoiceDate: businessToday(),
    quantity: "1",
    unit: "pcs",
    rate: "",
    gstRate: "12",
    hsnCode: "",
    notes: "",
  });
  const [returnForm, setReturnForm] = useState({
    quantity: "1",
    unit: "pcs",
    reason: "Quality issue",
    notes: "",
  });

  const assignedJobs = useMemo(() => {
    const productJobs = s.jobs.filter((job) => job.product_id === id);
    if (!isMakerRole(s.activeUser.role)) return productJobs;
    return productJobs.filter((job) => job.assigned_party_id === makerPartyId);
  }, [s.jobs, s.activeUser.role, makerPartyId, id]);
  const makerCanView = !isMakerRole(s.activeUser.role) || assignedJobs.length > 0;
  const showCosts = canViewField(s.activeUser.role, "jobwork_cost");
  const showFinancials = canViewField(s.activeUser.role, "accounting");
  const supplierDocs = currentVersion ? s.getSupplierDocumentsForVersion(currentVersion.id) : null;
  const media = p ? s.media.filter((item) => item.product_id === p.id) : [];
  const jobs = assignedJobs;
  const movements = p ? s.movements.filter((movement) => movement.product_id === p.id) : [];
  const productQcRecords = p ? s.qcRecords.filter((record) => record.product_id === p.id) : [];
  const openQc = p ? s.qcRecords.some((record) => record.product_id === p.id && record.resolution_status === "open") : false;
  const productInteractions = p ? s.interactions.filter((interaction) => interaction.product_id === p.id).sort((a, b) => b.created_at.localeCompare(a.created_at)) : [];
  const productSaleRows = p ? s.saleLines
    .filter((line) => line.product_id === p.id)
    .map((line) => ({ line, sale: s.saleEntries.find((sale) => sale.id === line.sale_entry_id) || null }))
    .filter((row) => row.sale)
    .sort((a, b) => String(b.sale?.created_at).localeCompare(String(a.sale?.created_at))) : [];
  const productAlterations = p ? s.alterationRequests.filter((item) => item.product_id === p.id).sort((a, b) => b.created_at.localeCompare(a.created_at)) : [];
  const productReturns = p ? s.salesReturns.filter((item) => item.product_id === p.id).sort((a, b) => b.created_at.localeCompare(a.created_at)) : [];
  const defaultTab = getDefaultProductPassportTab({
    product: p,
    currentVersion,
    supplierDocs,
    jobs,
    movements,
    qcRecords: productQcRecords,
    saleRows: productSaleRows,
    interactions: productInteractions,
    alterations: productAlterations,
    returns: productReturns,
    media,
    inventoryUnits: p ? s.inventoryUnits.filter((unit) => unit.product_id === p.id) : [],
    role: s.activeUser.role,
  });
  const visibleTabs = tabs.filter(tab => {
    if (tab === "Purchase" && ["salesperson", "karigar", "tailor", "dyer", "finisher", "supplier", "manufacturer"].includes(s.activeUser.role)) return false;
    if (tab === "Production" && ["salesperson", "customer", "supplier", "manufacturer"].includes(s.activeUser.role)) return false;
    if (tab === "Sales" && ["karigar", "tailor", "dyer", "finisher", "supplier", "manufacturer", "warehouse"].includes(s.activeUser.role)) return false;
    if (tab === "Inventory" && ["salesperson", "karigar", "tailor", "dyer", "finisher", "customer"].includes(s.activeUser.role)) return false;
    if (tab === "Visual Fingerprint" && ["customer", "warehouse"].includes(s.activeUser.role)) return false;
    return true;
  });
  const permittedRequestedTab = requestedTab && visibleTabs.includes(requestedTab) ? requestedTab : null;
  const fallbackVisibleTab = visibleTabs.includes(defaultTab) ? defaultTab : visibleTabs[0] || "Inventory";
  const activeTab = tab && visibleTabs.includes(tab) ? tab : permittedRequestedTab || fallbackVisibleTab;
  const versionQuantity = currentVersion?.available_quantity ?? currentVersion?.quantity ?? 1;
  const versionUnit = currentVersion?.unit || "pcs";

  const purchaseLineOptions = useMemo(() => {
    const q = supplierSearch.trim().toLowerCase();
    return s.purchaseLines
      .map((line) => {
        const purchase = s.purchases.find((item) => item.id === line.purchase_entry_id);
        const supplier = s.parties.find((party) => party.id === purchase?.supplier_id);
        return { line, purchase, supplier };
      })
      .filter(({ line, purchase, supplier }) => {
        if (!purchase) return false;
        if ((purchase.raw_ocr_payload as Record<string, unknown> | null | undefined)?.document_role === "inventory_intake") return false;
        if ((purchase.invoice_number || "").startsWith("INW-")) return false;
        if (!q) return true;
        return [
          purchase.invoice_number,
          purchase.invoice_date,
          purchase.total,
          supplier?.name,
          line.raw_description,
          line.internal_code,
          line.supplier_code,
        ].some((value) => String(value || "").toLowerCase().includes(q));
      })
      .slice(0, 20);
  }, [s.purchaseLines, s.purchases, s.parties, supplierSearch]);

  useEffect(() => {
    const nextTab = permittedRequestedTab || fallbackVisibleTab;
    if (!tab || (requestedTab && tab !== requestedTab)) setTab(nextTab);
  }, [permittedRequestedTab, fallbackVisibleTab, requestedTab, tab]);

  useEffect(() => {
    if (requestedTab !== "Purchase") return;
    if (!purchaseAction) return;

    setTab("Purchase");
    setSupplierStatus("");

    if (purchaseAction === "invoice") {
      setSupplierPanel("invoice");
      setInvoiceFile(null);
      setInvoiceForm({
        supplierId: p?.supplier_id || firstSupplierId,
        invoiceNumber: "",
        invoiceDate: businessToday(),
        quantity: String(versionQuantity),
        unit: versionUnit,
        rate: "",
        gstRate: "12",
        hsnCode: "",
        notes: "",
      });
      return;
    }

    if (purchaseAction === "link") {
      setSupplierPanel("link");
      return;
    }

    if (purchaseAction === "return") {
      setSupplierPanel("return");
      setReturnFile(null);
      setReturnForm({ quantity: "1", unit: versionUnit, reason: "Quality issue", notes: "" });
    }
  }, [requestedTab, purchaseAction, p?.supplier_id, firstSupplierId, versionQuantity, versionUnit]);

  const selectTab = (nextTab: PassportTab) => {
    setTab(nextTab);
    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.set("tab", tabQueryValues[nextTab]);
    nextParams.delete("milestone");
    router.replace(`${pathname}?${nextParams.toString()}`, { scroll: false });
  };

  const selectMilestone = (nextTab: ProductPassportMajorTab, milestone: string) => {
    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.set("tab", nextTab);
    nextParams.set("milestone", milestone);
    router.replace(`${pathname}?${nextParams.toString()}`, { scroll: false });
  };

  if (!p) return <p>Product not found</p>;
  if (!makerCanView) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <p className="font-display text-2xl text-ink">Not in your work</p>
        <p className="mt-2 text-sm text-ink/55">This product is not assigned to you.</p>
        <Link href={getDefaultRouteForRole(s.activeUser.role)} className="mt-6 inline-flex min-h-11 items-center rounded-full bg-sage px-5 text-sm font-semibold text-white">
          Back to work
        </Link>
      </div>
    );
  }

  const entity = (entityId?: string | null) => s.companyEntities.find((item) => item.id === entityId)?.name || "None";
  const location = (locationId?: string | null) => s.locations.find((item) => item.id === locationId)?.name || "No Location";
  const linkedCustomerIds = Array.from(new Set([
    ...productInteractions.map((item) => item.customer_passport_id || item.customer_id || ""),
    ...productSaleRows.map((item) => item.sale?.customer_passport_id || item.sale?.customer_id || ""),
    ...productAlterations.map((item) => item.customer_passport_id || item.customer_id || ""),
    ...productReturns.map((item) => item.customer_passport_id || item.customer_id || ""),
  ].filter(Boolean)));
  const linkedCustomers = linkedCustomerIds
    .map((customerId) => s.getCustomerPassport(customerId))
    .filter(Boolean) as T.CustomerPassport[];
  const selectedCustomerCart = selectedCustomer ? s.getActiveCustomerCart(selectedCustomer.id) : null;
  const selectedCustomerInCart = Boolean(selectedCustomerCart && s.customerCartItems.some((item) => item.customer_cart_id === selectedCustomerCart.id && item.product_passport_id === p.id && item.status === "active"));
  const recordSalesLensAction = (interactionType: T.InteractionType, reason?: string | null) => {
    if (!selectedCustomer) {
      setSalesStatus("Open Sales and select a customer first.");
      return;
    }
    const result = s.recordCustomerInteraction({ customer_passport_id: selectedCustomer.id, product_id: p.id, interaction_type: interactionType, reason });
    setSalesStatus(result ? `${formatHumanLabel(interactionType)} saved for ${selectedCustomer.display_name}.` : "Could not save customer action.");
  };
  const toggleSalesLensCart = () => {
    if (!selectedCustomer) {
      setSalesStatus("Open Sales and select a customer first.");
      return;
    }
    const result = selectedCustomerInCart ? s.removeProductFromCustomerCart(selectedCustomer.id, p.id) : s.addProductToCustomerCart(selectedCustomer.id, p.id);
    setSalesStatus(result ? (selectedCustomerInCart ? "Removed from cart / shortlist." : "Added to cart / shortlist.") : "Could not update cart / shortlist.");
  };
  const tabContextData = {
    locationName: location(currentVersion?.location || p.current_location_id),
    quantity: versionQuantity,
    unit: versionUnit,
    invoiceStatus: supplierDocs?.invoices[0]?.purchase.status || "Invoice Pending",
    activeJobLabel: jobs[0] ? `${formatStatusLabel(jobs[0].stage)} with ${s.parties.find((party) => party.id === jobs[0].assigned_party_id)?.name || "worker"}` : undefined,
    hasActiveJob: jobs.some((job) => !["completed", "cancelled"].includes(job.status)),
    hasOpenQc: openQc,
    saleCount: productSaleRows.length,
    selectedCustomerId: selectedCustomer?.id || null,
  };
  const purchaseTabData = getPassportTabContext("purchase", p, currentVersion, tabContextData);
  const productionTabData = getPassportTabContext("production", p, currentVersion, tabContextData);
  const salesTabData = getPassportTabContext("sales", p, currentVersion, tabContextData);
  const inventoryTabData = getPassportTabContext("inventory", p, currentVersion, tabContextData);
  const inventoryUnitsForProduct = s.inventoryUnits.filter((unit) => unit.product_id === p.id);
  const customerFacingImage = getCustomerFacingProductImage(media);
  const customerReadiness = getCustomerFacingReadiness(p, currentVersion, media, inventoryUnitsForProduct, productQcRecords);
  const primaryMedia = media.find((item) =>
    item.catalogue_approved ||
    ["final_catalogue_photo", "catalogue_candidate", "ai_preview", "operational_photo", "intake_photo", "full_unfolded_photo", "full_set_photo"].includes(item.typed_media_type || "") ||
    ["product_photo", "catalog"].includes(item.purpose)
  );
  const activeProductionJob = jobs.find((job) => !["completed", "cancelled"].includes(job.status)) || null;
  const activeIssueSlip = activeProductionJob ? s.jobIssueSlips.find((slip) => slip.job_id === activeProductionJob.id) || null : null;
  const productJobReceiveRecords = s.jobReceiveRecords.filter((record) =>
    jobs.some((job) => job.id === record.job_id) ||
    record.output_product_id === p.id ||
    versions.some((version) => version.id === record.output_version_id || version.id === record.source_version_id),
  );
  const productJobReceiveLines = s.jobReceiveLines.filter((line) =>
    line.product_passport_id === p.id ||
    versions.some((version) => version.id === line.returned_product_version_id || version.id === line.source_product_version_id),
  );
  const productionEvidence = media.filter((item) =>
    ["job_issue", "job_receive", "khaka", "reference"].includes(item.purpose) ||
    ["khaka_photo", "job_issue_reference", "job_receive_photo", "qc_photo"].includes(item.typed_media_type || "")
  );
  const historyItems = [
    ...versions.map((version) => ({
      id: `version-${version.id}`,
      label: `Version ${version.version_number} · ${formatStatusLabel(version.stage)}`,
      meta: businessDateOf(version.created_at),
      created_at: version.created_at,
    })),
    ...movements.map((movement) => ({
      id: `movement-${movement.id}`,
      label: `${movementBusinessLabel(movement.movement_type)} · ${movement.quantity}`,
      meta: businessDateOf(movement.created_at),
      created_at: movement.created_at,
    })),
    ...jobs.map((job) => ({
      id: `job-${job.id}`,
      label: `${formatStatusLabel(job.stage)} · ${s.parties.find((party) => party.id === job.assigned_party_id)?.name || "Worker"}`,
      meta: job.status,
      created_at: job.created_at,
    })),
    ...productInteractions.map((interaction) => ({
      id: `interaction-${interaction.id}`,
      label: formatStatusLabel(interaction.interaction_type),
      meta: interaction.reason || businessDateOf(interaction.created_at),
      created_at: interaction.created_at,
    })),
  ].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 8);
  const openInvoiceForm = () => {
    setSupplierPanel("invoice");
    setSupplierStatus("");
    setInvoiceFile(null);
    setInvoiceForm({
      supplierId: p.supplier_id || firstSupplierId,
      invoiceNumber: "",
      invoiceDate: businessToday(),
      quantity: String(versionQuantity),
      unit: versionUnit,
      rate: "",
      gstRate: "12",
      hsnCode: "",
      notes: "",
    });
  };

  const openReturnForm = () => {
    setSupplierPanel("return");
    setSupplierStatus("");
    setReturnFile(null);
    setReturnForm({ quantity: "1", unit: versionUnit, reason: "Quality issue", notes: "" });
  };

  const handleDocumentFile = async (event: ChangeEvent<HTMLInputElement>, kind: "invoice" | "return") => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/") && file.type !== "application/pdf") {
      setSupplierStatus("Attach an image or PDF.");
      return;
    }
    const draft = { file, dataUrl: await fileToDataUrl(file), name: file.name, mediaType: mediaTypeFor(file) };
    if (kind === "invoice") setInvoiceFile(draft);
    else setReturnFile(draft);
  };

  const uploadDraft = async (draft: DocumentDraft | null, notes: string): Promise<T.ProductMedia | null> => {
    if (!draft) return null;
    const formData = new FormData();
    formData.append("file", draft.file);
    const response = await fetch("/api/uploads", { method: "POST", body: formData });
    const saved = response.ok ? await response.json() as { url?: string } : null;
    return {
      id: "pending",
      media_type: draft.mediaType,
      media_url: saved?.url || draft.dataUrl,
      purpose: "invoice",
      uploaded_by: s.activeUser.id,
      uploaded_at: new Date().toISOString(),
      notes: notes || draft.name,
    };
  };

  const saveInvoice = async () => {
    if (!currentVersion) return;
    if (!invoiceForm.supplierId && !invoiceFile) {
      setSupplierStatus("Add a supplier or invoice file.");
      return;
    }
    if (Number(invoiceForm.quantity) <= 0 || !invoiceForm.unit.trim()) {
      setSupplierStatus("Quantity and unit are required.");
      return;
    }
    setSupplierStatus("Saving invoice...");
    const mediaItem = await uploadDraft(invoiceFile, invoiceForm.notes || "Purchase invoice");
    const result = s.addPurchaseInvoiceToVersion(currentVersion.id, {
      supplier_id: invoiceForm.supplierId,
      invoice_number: invoiceForm.invoiceNumber,
      invoice_date: invoiceForm.invoiceDate,
      quantity: Number(invoiceForm.quantity),
      unit: invoiceForm.unit,
      rate: invoiceForm.rate ? Number(invoiceForm.rate) : null,
      gst_rate: invoiceForm.gstRate ? Number(invoiceForm.gstRate) : null,
      hsn_code: invoiceForm.hsnCode,
      notes: invoiceForm.notes,
      media: mediaItem ? { media_url: mediaItem.media_url, media_type: mediaItem.media_type, file_name: invoiceFile?.name, notes: mediaItem.notes } : null,
    });
    setSupplierStatus(result ? "Invoice saved and linked." : "Could not save invoice.");
    if (result) setSupplierPanel(null);
  };

  const linkInvoice = () => {
    if (!currentVersion || !selectedPurchaseLineId) {
      setSupplierStatus("Select an invoice line to link.");
      return;
    }
    const line = s.purchaseLines.find((item) => item.id === selectedPurchaseLineId);
    if (!line) {
      setSupplierStatus("Could not find that invoice line.");
      return;
    }
    const result = s.linkExistingInvoiceToVersion(currentVersion.id, {
      purchase_entry_id: line.purchase_entry_id,
      purchase_line_item_id: line.id,
    });
    setSupplierStatus(result ? "Existing invoice linked." : "Could not link invoice.");
    if (result) setSupplierPanel(null);
  };

  const saveReturn = async () => {
    if (!currentVersion) return;
    const quantity = Number(returnForm.quantity);
    if (quantity <= 0 || quantity > versionQuantity) {
      setSupplierStatus(`Return quantity must be between 0 and ${versionQuantity} ${versionUnit}.`);
      return;
    }
    if (!returnForm.reason.trim()) {
      setSupplierStatus("Reason is required.");
      return;
    }
    setSupplierStatus("Saving return...");
    const mediaItem = await uploadDraft(returnFile, returnForm.notes || "Purchase return proof");
    const result = s.addPurchaseReturnToVersion(currentVersion.id, {
      quantity,
      unit: returnForm.unit || versionUnit,
      reason: returnForm.reason,
      notes: returnForm.notes,
      media: mediaItem ? { media_url: mediaItem.media_url, media_type: mediaItem.media_type, file_name: returnFile?.name, notes: mediaItem.notes } : null,
    });
    setSupplierStatus(result ? "Return saved and stock updated." : "Could not save return.");
    if (result) setSupplierPanel(null);
  };

  const productionPrimaryHref = productionTabData.primaryActionId === "receive"
    ? `/production/passport/${p.id}?action=receive`
    : productionTabData.primaryActionId === "finish"
      ? `/production/passport/${p.id}?action=finish`
      : productionTabData.primaryActionId === "correction"
        ? `/production/passport/${p.id}?action=correction`
      : `/production/passport/${p.id}?action=issue`;
  const runPurchasePrimaryAction = () => {
    selectTab("Purchase");
    if (purchaseTabData.primaryActionId === "add_purchase_invoice") openInvoiceForm();
    else if (purchaseTabData.primaryActionId === "review_supplier_document") setSupplierPanel("link");
  };

  const sourceModule = searchParams.get("source");
  const backHref = sourceModule ? `/${sourceModule}` : (
    s.activeUser.role === "warehouse" ? "/inventory" :
    s.activeUser.role === "salesperson" ? "/sales" :
    "/inventory"
  );
  const displayCode = getProductDisplayCode(p);
  const barcodeValue = getProductBarcodeValue(p);
  const linkedItemMaster = p.item_master_id ? s.itemMasters.find((item) => item.id === p.item_master_id) || null : null;
  const activeMajorTab = tabQueryValues[activeTab] as ProductPassportMajorTab;
  const productPrintJobs = s.printQueue.filter((item) => item.document_type === "barcode_label" && item.document_id === p.id);
  const productVisualAttributes = s.visualAttributes.filter((item) => item.product_passport_id === p.id);
  const productVisualComponents = s.visualComponents.filter((item) => item.product_passport_id === p.id);
  const productCartItems = s.customerCartItems.filter((item) => item.product_passport_id === p.id && item.status === "active");
  const hasColourPalette = productVisualAttributes.some((item) => item.attribute_group === "colour" && Boolean(item.attribute_value));
  const visualMedia = media.filter((item) => [
    "full_unfolded_photo", "full_set_photo", "border_detail", "pallu_detail", "embroidery_detail", "texture_detail", "blouse_detail", "dupatta_detail", "component_crop",
  ].includes(item.typed_media_type || ""));
  const lifecycleState = getProductPassportLifecycleState(p, {
    hasIntake: Boolean(currentVersion || p.created_at),
    hasInvoice: Boolean(supplierDocs?.invoices.length),
    hasSupplierItemCode: Boolean(p.supplier_item_code),
    hasBusinessCode: Boolean(p.business_product_code),
    hasBarcode: Boolean(barcodeValue),
    labelPrinted: productPrintJobs.some((item) => item.status === "printed"),
    hasJobIssue: Boolean(jobs.length || activeIssueSlip),
    hasActiveJob: Boolean(activeProductionJob),
    hasJobReceive: Boolean(productJobReceiveRecords.length || productJobReceiveLines.length),
    hasQc: Boolean(productQcRecords.length),
    hasOpenQc: openQc,
    hasRateQuote: jobs.some((job) => Number(job.quoted_rate || 0) > 0),
    hasRateApproval: jobs.some((job) => Number(job.agreed_rate || 0) > 0),
    hasCorrection: jobs.some((job) => /correction/i.test(String(job.stage))) || productQcRecords.some((record) => ["sent_back", "resolved"].includes(record.resolution_status)),
    hasLocation: Boolean(currentVersion?.location || p.current_location_id),
    hasStockMovement: Boolean(movements.length),
    hasAvailableStock: inventoryUnitsForProduct.some((unit) => unit.quantity > 0 && unit.status !== "sold"),
    isReadyForSale: currentVersion?.stage === "ready_for_sale" || ["ready", "ready_for_sale"].includes(p.status),
    isSold: currentVersion?.stage === "sold" || p.status === "sold",
    hasSellingPrice: inventoryUnitsForProduct.some((unit) => Number(unit.selling_price || 0) > 0),
    hasApprovedCataloguePhoto: hasApprovedCataloguePhoto(media),
    hasCart: Boolean(productCartItems.length),
    hasCustomerInteraction: Boolean(productInteractions.length),
    hasSale: Boolean(productSaleRows.length),
    hasAlterationOrReturn: Boolean(productAlterations.length || productReturns.length),
    hasVisualPhotos: Boolean(visualMedia.length),
    hasColourPalette,
    hasVisualAttributes: Boolean(productVisualAttributes.length),
    hasVisualComponents: Boolean(productVisualComponents.length),
    hasApprovedEvidence: visualMedia.some((item) => item.approval_status === "approved"),
    hasSimilarProducts: s.products.some((item) => item.id !== p.id && (item.category === p.category || item.product_type === p.product_type || item.color_note === p.color_note)),
    isIssueable: inventoryUnitsForProduct.some((unit) => unit.quantity > 0 && unit.status !== "sold") && !activeProductionJob && p.status !== "sold",
  });
  const trackingState = getProductTrackingState({
    productPassport: p,
    relatedRecords: buildProductTrackingRelatedRecords({
      businessGroup: s.businessGroup,
      productVersions: s.productVersions,
      purchases: s.purchases,
      purchaseLines: s.purchaseLines,
      jobs,
      jobIssueSlips: s.jobIssueSlips.filter((slip) => slip.product_id === p.id),
      jobReceiveRecords: productJobReceiveRecords,
      jobReceiveLines: productJobReceiveLines,
      qcRecords: productQcRecords,
      movements,
      inventoryUnits: inventoryUnitsForProduct,
      saleEntries: s.saleEntries,
      saleLines: s.saleLines,
      customerCarts: s.customerCarts,
      customerCartItems: s.customerCartItems,
      customerPassports: s.customerPassports,
      interactions: productInteractions,
      media,
      printQueue: productPrintJobs,
      visualFingerprints: s.visualFingerprints,
      discountRequests: s.discountRequests,
      alterationRequests: productAlterations,
      salesReturns: productReturns,
      supplierDocuments: s.supplierDocuments.filter((doc) => doc.product_passport_id === p.id),
      parties: s.parties,
      personProfiles: s.personProfiles,
      locations: s.locations,
      operationalEvents: s.operationalEvents,
      rawEvents: s.rawEvents,
      fieldProvenance: s.fieldProvenance,
    }),
    currentUserRole: mapPersonaRoleToAppRole(s.activeUser.role),
  });
  const majorLifecycleTabs = getMajorLifecycleTabs(lifecycleState).filter((item) => visibleTabs.some((visibleTab) => tabQueryValues[visibleTab] === item.id));
  const milestones = getMilestonesForTab(activeMajorTab, lifecycleState);
  const activeMilestone = requestedMilestone && milestones.some((item) => item.id === requestedMilestone) ? requestedMilestone : null;
  const selectedMilestoneState = activeMilestone ? milestones.find((item) => item.id === activeMilestone) : null;
  const selectedMilestoneContent = activeMilestone ? getMilestoneContent(activeMajorTab, activeMilestone) : null;
  const showMilestone = (...ids: string[]) => !activeMilestone || ids.includes(activeMilestone);
  const nextAction = trackingState.next_action;
  const productionMilestoneAction = activeMilestone === "job-issue"
    ? { href: `/production/passport/${p.id}?action=issue`, label: "Create issue slip" }
    : activeMilestone === "job-receive" || activeMilestone === "in-work"
      ? { href: `/production/passport/${p.id}?action=receive`, label: "Receive work" }
      : activeMilestone === "qc" || activeMilestone === "correction"
        ? { href: `/production/passport/${p.id}?action=correction`, label: "Open QC / correction" }
        : { href: productionPrimaryHref, label: productionTabData.primaryAction || "Open Production" };
  const responsiblePerson = trackingState.current_holder_name
    || (activeProductionJob
      ? s.parties.find((party) => party.id === activeProductionJob.assigned_party_id)?.name || "Assigned worker"
      : entity(p.current_entity_id));
  const showWorkerSuggestedAction = !["owner", "admin", "salesperson", "sales"].includes(s.activeUser.role);
  const suggestedReason = trackingState.owner_attention_items[0]?.label
    || nextAction.disabled_reason
    || trackingState.current_responsibility_label
    || "This is the next operational step for the current product state.";
  const otherSuggestedActions = [
    { label: "Open inventory", href: `/products/${p.id}?tab=inventory` },
    { label: "Open production", href: `/products/${p.id}?tab=production` },
    { label: "Print label", href: `/print/barcode/${p.id}` },
  ].filter((action) => action.href !== nextAction.next_action_href).slice(0, 2);

  return (
    <div className={showWorkerSuggestedAction ? "pb-24" : undefined}>
      <Link href={backHref} className="mb-4 inline-block text-sm font-semibold text-ink/55">
        Back
      </Link>

      <section className="mb-3 rounded-2xl bg-card p-3 shadow-canopy ring-1 ring-border/70">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-sageSoft">
            {primaryMedia ? (
              <img src={primaryMedia.media_url} alt={p.title} className="h-full w-full object-cover" />
            ) : (
              <Camera size={20} className="text-ink/30" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-semibold text-ink">{p.title}</h1>
            <p className="mt-0.5 text-xs font-medium text-ink/45">{displayCode} · Barcode {barcodeValue}</p>
            <p className="mt-0.5 text-xs font-medium text-ink/60">
              {formatStatusLabel(currentVersion?.stage || p.status)} · {location(currentVersion?.location || p.current_location_id)} · {versionQuantity} {versionUnit}
            </p>
          </div>
          <div className="min-w-[170px] border-l border-border/70 pl-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink/35">Current holder</p>
            <p className="mt-1 text-sm font-medium text-ink">{responsiblePerson}</p>
          </div>
          <div className="min-w-[210px] rounded-xl bg-sageSoft px-3 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-sageDark/70">Next action</p>
            <Link href={nextAction.next_action_href} className="mt-1 inline-flex items-center gap-2 text-sm font-semibold text-sageDark">
              {nextAction.next_action_label}<span aria-hidden="true">→</span>
            </Link>
            {trackingState.owner_attention_items[0] && <p className="mt-1 text-xs font-medium text-urgent">{trackingState.owner_attention_items[0].label}</p>}
            <p className="mt-1 text-xs font-medium text-ink/45">{trackingState.current_responsibility_label}</p>
          </div>
        </div>
      </section>

      <div className="mb-3 flex gap-1 overflow-x-auto rounded-xl bg-card p-1 shadow-canopy ring-1 ring-border/70">
        {majorLifecycleTabs.map((item) => (
          <button key={item.id} onClick={() => selectTab(tabs.find((tabItem) => tabQueryValues[tabItem] === item.id) || "Inventory")} className={(activeMajorTab === item.id ? "bg-sage text-white" : "bg-transparent text-ink/60 hover:bg-sageSoft") + " min-h-9 shrink-0 rounded-lg px-3.5 text-sm font-medium"}>
            {item.label}
          </button>
        ))}
      </div>

      <nav aria-label={`${activeTab} milestones`} className="mb-3 overflow-x-auto rounded-xl bg-card px-2 py-2 ring-1 ring-border/70">
        <div className="flex min-w-max items-center gap-1.5">
          {milestones.map((milestone) => {
            const selected = activeMilestone === milestone.id;
            const locked = milestone.state === "blocked" || milestone.state === "future";
            return (
              <button
                key={milestone.id}
                onClick={() => selectMilestone(activeMajorTab, milestone.id)}
                aria-current={selected ? "step" : undefined}
                className={`${selected ? "bg-sage text-white" : milestone.state === "completed" ? "bg-sageSoft text-sageDark" : milestone.state === "blocked" ? "bg-brassSoft text-brass" : "bg-transparent text-ink/45"} inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors`}
                title={locked ? milestone.explanation : milestone.label}
              >
                {milestone.state === "completed" ? <Check size={14} /> : milestone.state === "blocked" ? <AlertTriangle size={14} /> : milestone.state === "future" ? <LockKeyhole size={13} /> : <Circle size={12} fill={milestone.state === "current" ? "currentColor" : "none"} />}
                {milestone.label}
              </button>
            );
          })}
        </div>
      </nav>

      <section className="rounded-2xl bg-card p-3 shadow-canopy ring-1 ring-border/70">
        {activeMilestone && selectedMilestoneState && (
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-border/70 pb-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink/35">{activeTab} milestone</p>
              <h2 className="mt-1 text-xl font-semibold text-ink">{selectedMilestoneContent?.title}</h2>
              {selectedMilestoneState.state === "blocked" && <p className="mt-1 text-sm font-medium text-brass">{selectedMilestoneState.explanation}</p>}
              {selectedMilestoneState.state === "future" && <p className="mt-1 text-sm font-medium text-ink/45">This milestone becomes available later in the product lifecycle.</p>}
            </div>
            <button onClick={() => selectTab(activeTab)} className="min-h-9 rounded-lg bg-white px-3 text-xs font-medium text-ink ring-1 ring-border/70">View full stage</button>
          </div>
        )}
        {activeTab === "Purchase" && (
          <div className="space-y-4">
            <input ref={invoiceInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={(event) => handleDocumentFile(event, "invoice")} />
            <input ref={returnInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={(event) => handleDocumentFile(event, "return")} />

            {showMilestone("intake", "supplier-code") && <div className="rounded-2xl bg-sageSoft p-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-lg font-semibold">Supplier / Source</p>
                  <p className="text-sm font-medium text-ink/55">
                    {s.parties.find((party) => party.id === p.supplier_id)?.name || "Supplier pending"} · {currentVersion ? `Version ${currentVersion.version_number} · ${formatStatusLabel(currentVersion.stage)} · ${versionQuantity} ${versionUnit}` : "No version yet"}
                  </p>
                  {p.supplier_item_code && <p className="mt-1 text-xs font-medium text-ink/45">Supplier item code {p.supplier_item_code}</p>}
                  {linkedItemMaster && <p className="mt-1 text-xs font-medium text-ink/45">Item Master <Link href={`/inventory/items/${linkedItemMaster.id}`} className="font-semibold text-sageDark">{linkedItemMaster.item_name}</Link></p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button onClick={openInvoiceForm} className="inline-flex min-h-9 items-center gap-2 rounded-full bg-sage px-3.5 text-sm font-medium text-white"><FileText size={16} />Add Purchase Invoice</button>
                  <button onClick={() => { setSupplierPanel("link"); setSupplierStatus(""); }} className="inline-flex min-h-9 items-center gap-2 rounded-full bg-white px-3.5 text-sm font-medium text-ink ring-1 ring-border/70"><Link2 size={16} />Link Existing Invoice</button>
                  <button onClick={openReturnForm} className="inline-flex min-h-9 items-center gap-2 rounded-full bg-white px-3.5 text-sm font-medium text-ink ring-1 ring-border/70"><RotateCcw size={16} />Add Purchase Return</button>
                </div>
              </div>
            </div>}

            {(showMilestone("business-code") || showMilestone("barcode-label") || showMilestone("send-production")) && (
              <div className="grid gap-3 lg:grid-cols-3">
                {showMilestone("business-code") && <section className="rounded-2xl bg-white p-4 ring-1 ring-border/70">
                  <h3 className="text-base font-semibold text-ink">Business Product Code</h3>
                  <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                    {[["Supplier", p.supplier_code], ["Designer", p.designer_code], ["Category", p.category_code], ["Design no.", p.design_number], ["Piece", p.piece_serial], ["Status", p.code_generation_status]].map(([label, value]) => (
                      <div key={label} className="rounded-xl bg-sageSoft p-2.5"><dt className="text-xs font-medium text-ink/40">{label}</dt><dd className="mt-0.5 font-medium text-ink">{value || "Missing"}</dd></div>
                    ))}
                  </dl>
                  <p className="mt-3 break-all text-sm font-semibold text-sageDark">{p.business_product_code || "Code incomplete"}</p>
                </section>}
                {showMilestone("barcode-label") && <section className="rounded-2xl bg-white p-4 ring-1 ring-border/70">
                  <h3 className="text-base font-semibold text-ink">Barcode / Label</h3>
                  <p className="mt-2 break-all text-sm font-medium text-ink/60">{barcodeValue || "Barcode pending"}</p>
                  <p className="mt-1 text-xs font-medium text-ink/45">{productPrintJobs.some((item) => item.status === "printed") ? "Label printed" : productPrintJobs.length ? "Label queued" : "Label not printed"}</p>
                  {barcodeValue ? <Link href={`/print/barcode/${p.id}`} className="mt-3 inline-flex min-h-9 items-center rounded-lg bg-sage px-3 text-sm font-medium text-white">Print label</Link> : <p className="mt-3 text-sm font-medium text-brass">Complete the business product code first.</p>}
                </section>}
                {showMilestone("send-production") && <section className="rounded-2xl bg-white p-4 ring-1 ring-border/70">
                  <h3 className="text-base font-semibold text-ink">Send to Production</h3>
                  <p className="mt-2 text-sm font-medium text-ink/55">{lifecycleState.facts.isIssueable ? "Available stock can be added to a production issue slip." : "This product is sold, unavailable, or already active in production."}</p>
                  {lifecycleState.facts.isIssueable ? <Link href={`/production/passport/${p.id}?action=issue`} className="mt-3 inline-flex min-h-9 items-center rounded-lg bg-sage px-3 text-sm font-medium text-white">Create job issue</Link> : null}
                </section>}
              </div>
            )}

            {supplierStatus && <p className="rounded-2xl bg-sageSoft px-3 py-2 text-sm font-medium text-ink/65">{supplierStatus}</p>}

            {supplierPanel === "invoice" && (
              <div className="rounded-2xl bg-white p-3 ring-1 ring-border/70">
                <div className="grid gap-3 md:grid-cols-3">
                  <label className="text-sm font-medium text-ink/60">Supplier<select value={invoiceForm.supplierId} onChange={(event) => setInvoiceForm({ ...invoiceForm, supplierId: event.target.value })} className="mt-1 min-h-10 w-full rounded-xl bg-sageSoft px-3 text-ink outline-none">{s.parties.filter((party) => ["supplier", "manufacturer"].includes(party.party_type)).map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}</select></label>
                  <label className="text-sm font-medium text-ink/60">Invoice number<input value={invoiceForm.invoiceNumber} onChange={(event) => setInvoiceForm({ ...invoiceForm, invoiceNumber: event.target.value })} className="mt-1 min-h-10 w-full rounded-xl bg-sageSoft px-3 text-ink outline-none" /></label>
                  <label className="text-sm font-medium text-ink/60">Invoice date<input type="date" value={invoiceForm.invoiceDate} onChange={(event) => setInvoiceForm({ ...invoiceForm, invoiceDate: event.target.value })} className="mt-1 min-h-10 w-full rounded-xl bg-sageSoft px-3 text-ink outline-none" /></label>
                  <label className="text-sm font-medium text-ink/60">Quantity<input value={invoiceForm.quantity} onChange={(event) => setInvoiceForm({ ...invoiceForm, quantity: event.target.value })} inputMode="decimal" className="mt-1 min-h-10 w-full rounded-xl bg-sageSoft px-3 text-ink outline-none" /></label>
                  <label className="text-sm font-medium text-ink/60">Unit<input value={invoiceForm.unit} onChange={(event) => setInvoiceForm({ ...invoiceForm, unit: event.target.value })} className="mt-1 min-h-10 w-full rounded-xl bg-sageSoft px-3 text-ink outline-none" /></label>
                  <label className="text-sm font-medium text-ink/60">Rate<input value={invoiceForm.rate} onChange={(event) => setInvoiceForm({ ...invoiceForm, rate: event.target.value })} inputMode="decimal" className="mt-1 min-h-10 w-full rounded-xl bg-sageSoft px-3 text-ink outline-none" /></label>
                  <label className="text-sm font-medium text-ink/60">GST %<input value={invoiceForm.gstRate} onChange={(event) => setInvoiceForm({ ...invoiceForm, gstRate: event.target.value })} inputMode="decimal" className="mt-1 min-h-10 w-full rounded-xl bg-sageSoft px-3 text-ink outline-none" /></label>
                  <label className="text-sm font-medium text-ink/60">HSN<input value={invoiceForm.hsnCode} onChange={(event) => setInvoiceForm({ ...invoiceForm, hsnCode: event.target.value })} className="mt-1 min-h-10 w-full rounded-xl bg-sageSoft px-3 text-ink outline-none" /></label>
                  <button onClick={() => invoiceInputRef.current?.click()} className="mt-5 inline-flex min-h-10 items-center justify-center rounded-xl bg-sageSoft px-3 text-sm font-medium text-ink">{invoiceFile ? invoiceFile.name : "Attach invoice photo/PDF"}</button>
                  <label className="text-sm font-medium text-ink/60 md:col-span-3">Notes<textarea value={invoiceForm.notes} onChange={(event) => setInvoiceForm({ ...invoiceForm, notes: event.target.value })} className="mt-1 min-h-20 w-full rounded-xl bg-sageSoft px-3 py-2 text-ink outline-none" /></label>
                </div>
                <div className="mt-4 flex justify-end gap-2">
                  <button onClick={() => setSupplierPanel(null)} className="min-h-9 rounded-full bg-sageSoft px-3.5 text-sm font-medium text-ink">Cancel</button>
                  <button onClick={saveInvoice} className="inline-flex min-h-9 items-center gap-2 rounded-full bg-sage px-3.5 text-sm font-medium text-white"><Save size={16} />Save Invoice</button>
                </div>
              </div>
            )}

            {supplierPanel === "link" && (
              <div className="rounded-2xl bg-white p-3 ring-1 ring-border/70">
                <input value={supplierSearch} onChange={(event) => setSupplierSearch(event.target.value)} placeholder="Search supplier, invoice number, date, amount..." className="min-h-10 w-full rounded-xl bg-sageSoft px-3 text-sm font-medium outline-none" />
                <div className="mt-3 grid gap-2">
                  {purchaseLineOptions.map(({ line, purchase, supplier }) => (
                    <label key={line.id} className="flex items-center gap-3 rounded-xl bg-sageSoft p-3 text-sm font-medium text-ink/70">
                      <input type="radio" name="purchase-line" checked={selectedPurchaseLineId === line.id} onChange={() => setSelectedPurchaseLineId(line.id)} />
                      <span>{supplier?.name || "Supplier"} · {purchase?.invoice_number || purchase?.id} · {line.raw_description} · Rs {line.line_total.toLocaleString("en-IN")}</span>
                    </label>
                  ))}
                  {!purchaseLineOptions.length && <p className="rounded-xl bg-sageSoft p-3 text-sm font-medium text-ink/50">No existing invoices found.</p>}
                </div>
                <div className="mt-4 flex justify-end gap-2">
                  <button onClick={() => setSupplierPanel(null)} className="min-h-9 rounded-full bg-sageSoft px-3.5 text-sm font-medium text-ink">Cancel</button>
                  <button onClick={linkInvoice} className="inline-flex min-h-9 items-center gap-2 rounded-full bg-sage px-3.5 text-sm font-medium text-white"><Link2 size={16} />Link Invoice</button>
                </div>
              </div>
            )}

            {supplierPanel === "return" && (
              <div className="rounded-2xl bg-white p-3 ring-1 ring-border/70">
                <div className="grid gap-3 md:grid-cols-3">
                  <label className="text-sm font-medium text-ink/60">Quantity returning<input value={returnForm.quantity} onChange={(event) => setReturnForm({ ...returnForm, quantity: event.target.value })} inputMode="decimal" className="mt-1 min-h-10 w-full rounded-xl bg-sageSoft px-3 text-ink outline-none" /></label>
                  <label className="text-sm font-medium text-ink/60">Unit<input value={returnForm.unit} onChange={(event) => setReturnForm({ ...returnForm, unit: event.target.value })} className="mt-1 min-h-10 w-full rounded-xl bg-sageSoft px-3 text-ink outline-none" /></label>
                  <label className="text-sm font-medium text-ink/60">Reason<select value={returnForm.reason} onChange={(event) => setReturnForm({ ...returnForm, reason: event.target.value })} className="mt-1 min-h-10 w-full rounded-xl bg-sageSoft px-3 text-ink outline-none">{["Damaged", "Wrong item", "Quality issue", "Excess stock", "Price issue", "Other"].map((reason) => <option key={reason} value={reason}>{reason}</option>)}</select></label>
                  <button onClick={() => returnInputRef.current?.click()} className="inline-flex min-h-10 items-center justify-center rounded-xl bg-sageSoft px-3 text-sm font-medium text-ink md:col-span-3">{returnFile ? returnFile.name : "Attach condition/return proof"}</button>
                  <label className="text-sm font-medium text-ink/60 md:col-span-3">Notes<textarea value={returnForm.notes} onChange={(event) => setReturnForm({ ...returnForm, notes: event.target.value })} className="mt-1 min-h-20 w-full rounded-xl bg-sageSoft px-3 py-2 text-ink outline-none" /></label>
                </div>
                <div className="mt-4 flex justify-end gap-2">
                  <button onClick={() => setSupplierPanel(null)} className="min-h-9 rounded-full bg-sageSoft px-3.5 text-sm font-medium text-ink">Cancel</button>
                  <button onClick={saveReturn} className="inline-flex min-h-9 items-center gap-2 rounded-full bg-sage px-3.5 text-sm font-medium text-white"><RotateCcw size={16} />Save Return</button>
                </div>
              </div>
            )}

            {showMilestone("invoice") && <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-2xl bg-white p-4 ring-1 ring-border">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-lg font-semibold">Purchase Invoice</h3>
                  <button onClick={openInvoiceForm} className="text-sm font-semibold text-sageDark">Add</button>
                </div>
                {supplierDocs?.invoices.length ? (
                  <div className="mt-3 space-y-3">
                    {supplierDocs.invoices.map(({ purchase, lines }) => (
                      <article key={purchase.id} className="rounded-2xl bg-sageSoft p-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-semibold">{purchase.invoice_number || "Purchase invoice"}</p>
                            <p className="mt-1 text-sm font-bold text-ink/55">Supplier: {s.parties.find((party) => party.id === purchase.supplier_id)?.name || "Supplier"}</p>
                            <p className="text-sm font-bold text-ink/55">Date: {purchase.invoice_date || "Pending"} · Qty: {lines.reduce((sum, line) => sum + line.quantity, 0)} {lines[0]?.unit || versionUnit}</p>
                            {showFinancials && <p className="text-sm font-bold text-ink/55">Rate: Rs {(lines[0]?.rate || 0).toLocaleString("en-IN")} · GST: {lines[0]?.gst_rate || 0}% · Total: Rs {purchase.total.toLocaleString("en-IN")}</p>}
                            <p className="text-sm font-bold text-ink/55">Mapping: {lines.map((line) => formatStatusLabel(line.mapping_status || "mapped")).join(", ")}</p>
                          </div>
                          <StatusBadge value={purchase.status} />
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <Link href={`/print/purchase-entry/${purchase.id}`} className="inline-flex min-h-9 items-center rounded-full bg-white px-3 text-xs font-semibold text-ink ring-1 ring-border">View</Link>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="mt-3 rounded-2xl bg-sageSoft p-4">
                    <p className="font-semibold text-ink/65">No purchase invoice added.</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button onClick={openInvoiceForm} className="rounded-full bg-sage px-4 py-2 text-sm font-semibold text-white">Add Purchase Invoice</button>
                      <button onClick={() => setSupplierPanel("link")} className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-ink ring-1 ring-border">Link Existing Invoice</button>
                    </div>
                  </div>
                )}
              </div>

              <div className="rounded-2xl bg-white p-4 ring-1 ring-border">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-lg font-semibold">Purchase Returns</h3>
                  <button onClick={openReturnForm} className="text-sm font-semibold text-sageDark">Add</button>
                </div>
                {supplierDocs?.returns.length ? (
                  <div className="mt-3 space-y-3">
                    {supplierDocs.returns.map(({ returnRow }) => (
                      <article key={returnRow.id} className="rounded-2xl bg-sageSoft p-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-semibold">{returnRow.id}</p>
                            <p className="mt-1 text-sm font-bold text-ink/55">Supplier: {s.parties.find((party) => party.id === returnRow.supplier_id)?.name || "Supplier"}</p>
                            <p className="text-sm font-bold text-ink/55">Returned: {returnRow.quantity || 0} {returnRow.unit || versionUnit} · {returnRow.reason}</p>
                            <p className="text-sm font-bold text-ink/55">Debit/Credit: {returnRow.accounting_id ? "Attached" : "Pending"}</p>
                          </div>
                          <StatusBadge value={returnRow.status} />
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <Link href={`/print/purchase-return/${returnRow.id}`} className="inline-flex min-h-9 items-center rounded-full bg-white px-3 text-xs font-semibold text-ink ring-1 ring-border">View</Link>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="mt-3 rounded-2xl bg-sageSoft p-4">
                    <p className="font-semibold text-ink/65">No purchase returns recorded.</p>
                    <button onClick={openReturnForm} className="mt-3 rounded-full bg-sage px-4 py-2 text-sm font-semibold text-white">Add Purchase Return</button>
                  </div>
                )}
              </div>
            </div>}

            <div className="grid gap-4 lg:grid-cols-3">
              {showMilestone("invoice") && <section className="rounded-2xl bg-sageSoft p-4">
                <h3 className="text-lg font-semibold text-ink">Invoice Line Mapping</h3>
                <div className="mt-3 space-y-2">
                  {supplierDocs?.invoices.flatMap(({ lines }) => lines).length ? supplierDocs.invoices.flatMap(({ purchase, lines }) => lines.map((line) => (
                    <article key={line.id} className="rounded-2xl bg-white p-3 ring-1 ring-border">
                      <p className="font-semibold text-ink">{line.raw_description}</p>
                      <p className="mt-1 text-xs font-bold text-ink/45">{purchase.invoice_number || purchase.id} · {line.quantity} {line.unit} · {formatStatusLabel(line.mapping_status || "mapped")}</p>
                    </article>
                  ))) : <p className="rounded-2xl bg-white p-3 text-sm font-bold text-ink/45 ring-1 ring-border">No mapped invoice lines yet.</p>}
                </div>
              </section>}
              {showMilestone("intake") && <section className="rounded-2xl bg-sageSoft p-4">
                <h3 className="text-lg font-semibold text-ink">Intake Evidence</h3>
                <div className="mt-3 space-y-2">
                  {media.filter((item) => item.purpose === "inward_photo" || item.purpose === "invoice").slice(0, 4).map((item) => (
                    <article key={item.id} className="rounded-2xl bg-white p-3 ring-1 ring-border">
                      <p className="font-semibold text-ink">{formatStatusLabel(item.typed_media_type || item.purpose)}</p>
                      <p className="text-xs font-bold text-ink/45">{item.notes || businessDateOf(item.uploaded_at)}</p>
                    </article>
                  ))}
                  {!media.some((item) => item.purpose === "inward_photo" || item.purpose === "invoice") && <p className="rounded-2xl bg-white p-3 text-sm font-bold text-ink/45 ring-1 ring-border">No intake evidence attached.</p>}
                </div>
              </section>}
              {!activeMilestone && <section className="rounded-2xl bg-sageSoft p-4">
                <h3 className="text-lg font-semibold text-ink">Purchase Notes</h3>
                <p className="mt-3 rounded-2xl bg-white p-3 text-sm font-bold text-ink/55 ring-1 ring-border">
                  {supplierDocs?.documents[0]?.status ? `Document status: ${formatStatusLabel(supplierDocs.documents[0].status)}` : "No purchase notes recorded."}
                </p>
              </section>}
            </div>
          </div>
        )}

        {activeTab === "Visual Fingerprint" && <VisualFingerprintTab product={p} currentVersion={currentVersion} milestone={activeMilestone} />}
        {activeTab === "Production" && (
          <div className="space-y-5">
            {showMilestone("in-work") && <section className="rounded-2xl bg-sageSoft p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-ink/35">Current Checkpoint</p>
                  <h3 className="mt-2 text-2xl font-semibold text-ink">{productionTabData.status}</h3>
                  <p className="mt-1 text-sm font-bold text-ink/55">{productionTabData.question}</p>
                </div>
                <Link href={productionMilestoneAction.href} className="inline-flex min-h-10 items-center rounded-lg bg-sage px-4 text-sm font-semibold text-white">{productionMilestoneAction.label}</Link>
              </div>
              <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                {[
                  ["Assigned worker", activeProductionJob ? s.parties.find((party) => party.id === activeProductionJob.assigned_party_id)?.name || "Assigned" : "Not assigned"],
                  ["Work type", activeProductionJob ? formatStatusLabel(activeProductionJob.stage) : "No active work"],
                  ["Expected return", activeProductionJob?.due_date || "Not set"],
                  ["Issue slip", activeIssueSlip?.slip_number || "Not created"],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-2xl bg-white p-3 ring-1 ring-border">
                    <p className="text-xs font-semibold uppercase text-ink/35">{label}</p>
                    <p className="mt-1 text-sm font-semibold text-ink">{value}</p>
                  </div>
                ))}
              </div>
            </section>}

            {activeMilestone && ["job-issue", "job-receive", "qc", "correction"].includes(activeMilestone) && (
              <div className="flex justify-end">
                <Link href={productionMilestoneAction.href} className="inline-flex min-h-10 items-center rounded-lg bg-sage px-4 text-sm font-semibold text-white">{productionMilestoneAction.label}</Link>
              </div>
            )}

            <div className="grid gap-4 xl:grid-cols-3">
              {showMilestone("job-issue", "in-work", "rate-approval") && <section className="rounded-2xl bg-white p-4 ring-1 ring-border">
                <h3 className="text-lg font-semibold text-ink">{activeMilestone === "rate-approval" ? "Rate Approval" : activeMilestone === "job-issue" ? "Job Issue" : "Work History"}</h3>
                {activeMilestone === "rate-approval" && !showCosts && <p className="mt-2 rounded-xl bg-surface p-3 text-sm font-medium text-ink/55">Rate information is restricted for your role.</p>}
                <div className="mt-3 space-y-3">
                  {jobs.length ? jobs.map((job) => {
                    const slip = s.jobIssueSlips.find((item) => item.job_id === job.id);
                    return (
                      <article key={job.id} className="rounded-2xl bg-sageSoft p-4">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-semibold text-ink">{formatStatusLabel(job.stage)}</p>
                            <p className="text-sm font-bold text-ink/55">{s.parties.find((party) => party.id === job.assigned_party_id)?.name || "Worker"} · Due {job.due_date || "not set"}</p>
                            {showCosts && <p className="text-sm font-bold text-ink/55">Quoted Rs {job.quoted_rate || 0} · Agreed Rs {job.agreed_rate || 0}</p>}
                          </div>
                          <StatusBadge value={job.status} />
                        </div>
                        {slip && <Link href={`/print/job-issue/${slip.id}`} className="mt-3 inline-flex min-h-9 items-center rounded-full bg-white px-3 text-xs font-semibold text-ink ring-1 ring-border">Print Issue Slip</Link>}
                      </article>
                    );
                  }) : <p className="rounded-2xl bg-sageSoft p-4 text-sm font-bold text-ink/50">No production work recorded.</p>}
                </div>
              </section>}

              {showMilestone("job-receive") && <section className="rounded-2xl bg-white p-4 ring-1 ring-border">
                <h3 className="text-lg font-semibold text-ink">Receive Records</h3>
                <div className="mt-3 space-y-3">
                  {productJobReceiveRecords.length ? productJobReceiveRecords.map((record) => (
                    <article key={record.id} className="rounded-2xl bg-sageSoft p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="font-semibold text-ink">{record.output_title || "Work received"}</p>
                          <p className="text-sm font-bold text-ink/55">{record.quantity_received} received · {record.quantity_rejected} rejected</p>
                          <p className="text-sm font-bold text-ink/55">QC: {formatStatusLabel(record.quality_status)}</p>
                          {showCosts && <p className="text-sm font-bold text-ink/55">Quoted Rs {record.karigar_quoted_rate.toLocaleString("en-IN")} · Agreed Rs {record.owner_agreed_rate.toLocaleString("en-IN")}</p>}
                        </div>
                        <StatusBadge value={record.output_stage || record.quality_status} />
                      </div>
                    </article>
                  )) : productJobReceiveLines.length ? productJobReceiveLines.map((line) => (
                    <article key={line.id} className="rounded-2xl bg-sageSoft p-4">
                      <p className="font-semibold text-ink">Line received</p>
                      <p className="text-sm font-bold text-ink/55">{line.quantity_received} {line.unit} received · {line.quantity_rejected} rejected</p>
                      <p className="text-sm font-bold text-ink/55">QC: {formatStatusLabel(line.qc_status)}</p>
                    </article>
                  )) : <p className="rounded-2xl bg-sageSoft p-4 text-sm font-bold text-ink/50">No receive records yet.</p>}
                </div>
              </section>}

              {showMilestone("qc", "correction") && <section className="rounded-2xl bg-white p-4 ring-1 ring-border">
                <h3 className="text-lg font-semibold text-ink">QC / Correction</h3>
                <div className="mt-3 space-y-3">
                  {productQcRecords.length ? productQcRecords.map((record) => (
                    <article key={record.id} className="rounded-2xl bg-sageSoft p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="font-semibold text-ink">{record.issue_type}</p>
                          <p className="mt-1 text-sm font-bold text-ink/55">{record.description}</p>
                        </div>
                        <StatusBadge value={record.resolution_status} />
                      </div>
                    </article>
                  )) : <p className="rounded-2xl bg-sageSoft p-4 text-sm font-bold text-ink/50">No correction issues.</p>}
                </div>
              </section>}
            </div>

            {showMilestone("in-work") && <section className="rounded-2xl bg-white p-4 ring-1 ring-border">
              <h3 className="text-lg font-semibold text-ink">Production Evidence</h3>
              <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                {productionEvidence.slice(0, 8).map((item) => (
                  <article key={item.id} className="rounded-2xl bg-sageSoft p-3">
                    <p className="font-semibold text-ink">{formatStatusLabel(item.typed_media_type || item.purpose)}</p>
                    <p className="mt-1 text-xs font-bold text-ink/45">{item.notes || businessDateOf(item.uploaded_at)}</p>
                  </article>
                ))}
                {!productionEvidence.length && <p className="rounded-2xl bg-sageSoft p-4 text-sm font-bold text-ink/50">No production evidence attached.</p>}
              </div>
            </section>}
          </div>
        )}
        {activeTab === "Inventory" && (
          <div className="space-y-5">
            {showMilestone("location", "barcode-label", "ready-stock", "ready-sale") && <section className="rounded-2xl bg-sageSoft p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-ink/35">{selectedMilestoneContent?.title || "Stock / Location"}</p>
                  <h3 className="mt-2 text-2xl font-semibold text-ink">{inventoryTabData.status}</h3>
                  <p className="mt-1 text-sm font-bold text-ink/55">{location(currentVersion?.location || p.current_location_id)} · {versionQuantity} {versionUnit}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {showMilestone("location", "ready-stock") && <Link href={`/production/passport/${p.id}?action=transfer`} className="inline-flex min-h-10 items-center rounded-lg bg-sage px-4 text-sm font-semibold text-white">Transfer</Link>}
                  {showMilestone("barcode-label") && <Link href={`/print/barcode/${p.id}`} className="inline-flex min-h-10 items-center rounded-lg bg-white px-4 text-sm font-semibold text-ink ring-1 ring-border">Print Barcode</Link>}
                </div>
              </div>
              <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                {[
                  ["Barcode", barcodeValue || inventoryUnitsForProduct[0]?.barcode || "Barcode pending"],
                  ["Item code", displayCode],
                  ["Item Master", linkedItemMaster?.supplier_item_code || linkedItemMaster?.item_name || "Not linked"],
                  ["Stock status", formatStatusLabel(inventoryUnitsForProduct[0]?.status || p.status)],
                  ["Movements", String(movements.length)],
                  ["Selling price", inventoryUnitsForProduct.find((unit) => unit.selling_price)?.selling_price ? `Rs ${Number(inventoryUnitsForProduct.find((unit) => unit.selling_price)?.selling_price).toLocaleString("en-IN")}` : "Price pending"],
                ].filter(([label]) => !activeMilestone || (
                  activeMilestone === "location" ? ["Stock status", "Item Master"].includes(label) :
                  activeMilestone === "barcode-label" ? ["Barcode", "Item code"].includes(label) :
                  activeMilestone === "ready-stock" ? label === "Stock status" :
                  activeMilestone === "ready-sale" ? ["Stock status", "Selling price"].includes(label) : true
                )).map(([label, value]) => (
                  <div key={label} className="rounded-2xl bg-white p-3 ring-1 ring-border">
                    <p className="text-xs font-semibold uppercase text-ink/35">{label}</p>
                    <p className="mt-1 text-sm font-semibold text-ink">{value}</p>
                  </div>
                ))}
              </div>
            </section>}

            <div className="grid gap-4 xl:grid-cols-2">
              {showMilestone("ready-stock", "ready-sale") && <section className="rounded-2xl bg-white p-4 ring-1 ring-border">
                <h3 className="text-lg font-semibold text-ink">Stock Records</h3>
                <div className="mt-3 space-y-3">
                  {inventoryUnitsForProduct.length ? inventoryUnitsForProduct.map((unit) => (
                    <article key={unit.id} className="rounded-2xl bg-sageSoft p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="font-semibold text-ink">{unit.sku}</p>
                          <p className="text-sm font-bold text-ink/55">{entity(unit.company_entity_id)} · {location(unit.location_id)} · {unit.quantity} {versionUnit}</p>
                        </div>
                        <StatusBadge value={unit.status} />
                      </div>
                    </article>
                  )) : <p className="rounded-2xl bg-sageSoft p-4 text-sm font-bold text-ink/50">No stock records yet.</p>}
                </div>
              </section>}

              {showMilestone("movements") && <section className="rounded-2xl bg-white p-4 ring-1 ring-border">
                <h3 className="text-lg font-semibold text-ink">Movements</h3>
                <div className="mt-3 space-y-3">
                  {movements.length ? movements.map((movement) => (
                    <article key={movement.id} className="rounded-2xl bg-sageSoft p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="font-semibold text-ink">{movementBusinessLabel(movement.movement_type)}</p>
                          <p className="text-sm font-bold text-ink/55">{location(movement.from_location_id)} to {location(movement.to_location_id)} · {movement.quantity}</p>
                          {movement.reason && <p className="text-xs font-bold text-ink/45">{movement.reason}</p>}
                        </div>
                        <StatusBadge value={businessDateOf(movement.created_at)} />
                      </div>
                    </article>
                  )) : <p className="rounded-2xl bg-sageSoft p-4 text-sm font-bold text-ink/50">No inventory movements yet.</p>}
                </div>
              </section>}
            </div>
          </div>
        )}
        {activeTab === "Sales" && (
          <div className="space-y-5">
            {showMilestone("catalogue") && <section className="rounded-2xl bg-sageSoft p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-ink/35">Sales Readiness</p>
                  <h3 className="mt-2 text-2xl font-semibold text-ink">{customerReadiness.label}</h3>
                  <p className="mt-1 text-sm font-bold text-ink/55">{salesTabData.question}</p>
                </div>
                <Link href="/sales" className="inline-flex min-h-11 items-center rounded-full bg-sage px-4 text-sm font-semibold text-white">Open Sales</Link>
              </div>
              <div className="mt-4 grid gap-4 lg:grid-cols-[180px_1fr]">
                <div className="flex min-h-[180px] items-center justify-center overflow-hidden rounded-2xl bg-white ring-1 ring-border">
                  {customerFacingImage.imageUrl ? (
                    <img src={customerFacingImage.imageUrl} alt={p.title} className="h-full w-full object-cover" />
                  ) : (
                    <div className="px-4 text-center">
                      <Camera size={28} className="mx-auto text-ink/25" />
                      <p className="mt-2 text-sm font-semibold text-ink/45">Catalogue photo needed</p>
                    </div>
                  )}
                </div>
                <div className="rounded-2xl bg-white p-4 ring-1 ring-border">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-ink/35">Customer-facing Photo</p>
                  <p className="mt-2 text-lg font-semibold text-ink">
                    {customerFacingImage.status === "available" ? "Approved for customer display" : "Customer-facing image missing"}
                  </p>
                  <p className="mt-1 text-sm font-bold text-ink/50">{customerFacingImage.reason}</p>
                </div>
              </div>
              <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                {[
                  ["Selling price", inventoryUnitsForProduct.find((unit) => unit.selling_price)?.selling_price ? `Rs ${Number(inventoryUnitsForProduct.find((unit) => unit.selling_price)?.selling_price).toLocaleString("en-IN")}` : "Price pending"],
                  ["Customer-facing image", customerFacingImage.status === "available" ? "Approved" : "Missing"],
                  ["Availability", inventoryUnitsForProduct.some((unit) => unit.quantity > 0 && unit.status !== "sold") ? "Available" : "Not available"],
                  ["Customer context", selectedCustomer ? selectedCustomer.display_name : "Needs customer context"],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-2xl bg-white p-3 ring-1 ring-border">
                    <p className="text-xs font-semibold uppercase text-ink/35">{label}</p>
                    <p className="mt-1 text-sm font-semibold text-ink">{value}</p>
                  </div>
                ))}
              </div>
              {customerReadiness.missing.length > 0 && (
                <p className="mt-3 rounded-2xl bg-surface p-3 text-sm font-semibold text-ink/65">Needs: {customerReadiness.missing.join(", ")}</p>
              )}
              {customerFacingImage.status !== "available" && (
                <p className="mt-3 rounded-2xl bg-surface p-3 text-sm font-semibold text-ink/65">Customer-facing image missing.</p>
              )}
              {selectedCustomer ? (
                <div className="mt-4 flex flex-wrap gap-2">
                  <button onClick={() => recordSalesLensAction("shown")} className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-ink ring-1 ring-border">Mark Shown</button>
                  <button onClick={() => recordSalesLensAction("liked")} className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-ink ring-1 ring-border">Like</button>
                  <button onClick={toggleSalesLensCart} className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-ink ring-1 ring-border">{selectedCustomerInCart ? "Remove Shortlist" : "Add to Shortlist"}</button>
                  <Link href="/sales" className="rounded-full bg-sage px-4 py-2 text-sm font-semibold text-white">Sell</Link>
                </div>
              ) : (
                <p className="mt-4 rounded-2xl bg-white p-3 text-sm font-bold text-ink/55 ring-1 ring-border">Needs: Customer context for liked, rejected, shortlist, and customer-specific actions.</p>
              )}
            </section>}

            {showMilestone("cart", "checkout") && <section className="rounded-2xl bg-white p-4 ring-1 ring-border/70">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-semibold text-ink">{activeMilestone === "checkout" ? "Checkout" : "Active Cart"}</h3>
                  <p className="mt-1 text-sm font-medium text-ink/50">{productCartItems.length ? `${productCartItems.length} active cart link${productCartItems.length === 1 ? "" : "s"} contain this product.` : "This product is not in an active cart."}</p>
                </div>
                <Link href="/sales?view=cart" className="inline-flex min-h-10 items-center rounded-lg bg-sage px-4 text-sm font-semibold text-white">Open Sales Cart</Link>
              </div>
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                {productCartItems.map((item) => {
                  const cart = s.customerCarts.find((candidate) => candidate.id === item.customer_cart_id);
                  const customer = cart ? s.getCustomerPassport(cart.customer_passport_id) : null;
                  return <article key={item.id} className="rounded-xl bg-sageSoft p-3"><p className="font-medium text-ink">{customer?.display_name || "Walk-in cart"}</p><p className="mt-1 text-xs font-medium text-ink/45">Added {businessDateOf(item.created_at)} · {formatStatusLabel(item.status)}</p></article>;
                })}
              </div>
            </section>}

            {showMilestone("interaction") && <div className="grid gap-4 xl:grid-cols-2">
              <div className="rounded-2xl bg-sageSoft p-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-lg font-semibold text-ink">Linked Customers</h3>
                </div>
                <div className="mt-3 space-y-2">
                  {linkedCustomers.length ? linkedCustomers.map((customer) => (
                    <Link key={customer.id} href={`/sales/customers/${customer.id}`} className="flex items-center justify-between rounded-2xl bg-white p-3 ring-1 ring-border">
                      <div>
                        <p className="font-semibold text-ink">{customer.display_name}</p>
                        <p className="text-xs font-bold text-ink/45">{customer.primary_phone || "Phone pending"}</p>
                      </div>
                      <StatusBadge value={customer.status} />
                    </Link>
                  )) : <p className="rounded-2xl bg-white p-3 text-sm font-bold text-ink/45 ring-1 ring-border">No customer links yet.</p>}
                </div>
              </div>

              <div className="rounded-2xl bg-sageSoft p-4">
                <h3 className="text-lg font-semibold text-ink">Recent Customer Actions</h3>
                <div className="mt-3 space-y-2">
                  {productInteractions.length ? productInteractions.slice(0, 6).map((interaction) => {
                    const customer = interaction.customer_passport_id ? s.getCustomerPassport(interaction.customer_passport_id) : null;
                    return (
                      <article key={interaction.id} className="rounded-2xl bg-white p-3 ring-1 ring-border">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-semibold text-ink">{formatStatusLabel(interaction.interaction_type)}</p>
                            <p className="text-xs font-bold text-ink/45">{customer?.display_name || "Walk-in"}{interaction.reason ? ` · ${interaction.reason}` : ""}</p>
                          </div>
                          <StatusBadge value={new Date(interaction.created_at).toLocaleDateString("en-IN")} />
                        </div>
                      </article>
                    );
                  }) : <p className="rounded-2xl bg-white p-3 text-sm font-bold text-ink/45 ring-1 ring-border">No sales interactions yet.</p>}
                </div>
              </div>
            </div>}

            {(showMilestone("sold", "checkout") || showMilestone("alteration-return")) && <div className="grid gap-4 xl:grid-cols-3">
              {showMilestone("sold", "checkout") && <div className="rounded-2xl bg-sageSoft p-4">
                <h3 className="text-lg font-semibold text-ink">Sale History</h3>
                <div className="mt-3 space-y-2">
                  {productSaleRows.length ? productSaleRows.map(({ line, sale }) => (
                    <Link key={line.id} href={`/print/sale-invoice/${sale?.id}`} className="block rounded-2xl bg-white p-3 ring-1 ring-border">
                      <p className="font-semibold text-ink">Rs {line.line_total.toLocaleString("en-IN")}</p>
                      <p className="text-xs font-bold text-ink/45">{sale?.customer_name || "Customer"} · {sale?.sale_date}</p>
                    </Link>
                  )) : <p className="rounded-2xl bg-white p-3 text-sm font-bold text-ink/45 ring-1 ring-border">No sales yet.</p>}
                </div>
              </div>}
              {showMilestone("alteration-return") && <div className="rounded-2xl bg-sageSoft p-4">
                <h3 className="text-lg font-semibold text-ink">Alterations</h3>
                <div className="mt-3 space-y-2">
                  {productAlterations.length ? productAlterations.map((item) => <article key={item.id} className="rounded-2xl bg-white p-3 ring-1 ring-border"><p className="font-semibold text-ink">{formatStatusLabel(item.status)}</p><p className="text-xs font-bold text-ink/45">{item.instructions}</p></article>) : <p className="rounded-2xl bg-white p-3 text-sm font-bold text-ink/45 ring-1 ring-border">No alterations yet.</p>}
                </div>
              </div>}
              {showMilestone("alteration-return") && <div className="rounded-2xl bg-sageSoft p-4">
                <h3 className="text-lg font-semibold text-ink">Returns</h3>
                <div className="mt-3 space-y-2">
                  {productReturns.length ? productReturns.map((item) => <Link key={item.id} href={`/print/sales-return/${item.id}`} className="block rounded-2xl bg-white p-3 ring-1 ring-border"><p className="font-semibold text-ink">{item.reason}</p><p className="text-xs font-bold text-ink/45">{item.condition} · Rs {item.refund_amount.toLocaleString("en-IN")}</p></Link>) : <p className="rounded-2xl bg-white p-3 text-sm font-bold text-ink/45 ring-1 ring-border">No returns yet.</p>}
                </div>
              </div>}
            </div>}
          </div>
        )}
        {!activeMilestone && <details className="mt-5 rounded-2xl bg-sageSoft p-4">
          <summary className="cursor-pointer text-sm font-semibold text-ink">History</summary>
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {historyItems.length ? historyItems.map((item) => (
              <article key={item.id} className="rounded-2xl bg-white p-3 ring-1 ring-border">
                <p className="text-sm font-semibold text-ink">{item.label}</p>
                <p className="mt-1 text-xs font-bold text-ink/45">{formatStatusLabel(item.meta)}</p>
              </article>
            )) : <p className="rounded-2xl bg-white p-3 text-sm font-bold text-ink/45 ring-1 ring-border">No history recorded yet.</p>}
          </div>
        </details>}
      </section>
      {showWorkerSuggestedAction && (
        <div className="fixed bottom-3 left-3 right-3 z-40 rounded-2xl bg-card p-3 shadow-soft ring-1 ring-border/80 md:left-[calc(var(--satvaseekr-sidebar-width)+1rem)] md:right-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Suggested next action</p>
              <p className="mt-0.5 text-sm font-semibold text-ink">{nextAction.next_action_label}</p>
              <p className="mt-0.5 max-w-2xl truncate text-xs font-medium text-muted">{suggestedReason}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link href={nextAction.next_action_href} className="inline-flex min-h-10 items-center rounded-xl bg-sage px-4 text-sm font-semibold text-white hover:bg-sageDark">
                {nextAction.next_action_label}
              </Link>
              {otherSuggestedActions.map((action) => (
                <Link key={action.href} href={action.href} className="inline-flex min-h-10 items-center rounded-xl bg-card px-3 text-sm font-semibold text-ink ring-1 ring-border/80 hover:bg-surface">
                  {action.label}
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
