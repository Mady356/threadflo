"use client";
import {businessNamingParts} from '@/lib/threadflo/item-naming';

import Link from "next/link";
import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, ArrowRightLeft, Barcode, Camera, CheckCircle2, Clock3, Factory, PackageCheck, Search, Send, Tags, Upload } from "lucide-react";
import { BulkActionBar, PassportSelectionToolbar, PassportSelectButton } from "@/components/os/BulkActionBar";
import { EmptyState } from "@/components/os/EmptyState";
import { FilterDropdown } from "@/components/os/FilterDropdown";
import { ProductCodeScannerDialog } from "@/components/os/ProductCodeScannerDialog";
import { CreateIssueSlipDrawer as SharedCreateIssueSlipDrawer } from "@/components/production/CreateIssueSlipDrawer";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { StatusBadge } from "@/components/os/StatusBadge";
import { TextileVisual } from "@/components/TextileVisual";
import {
  generateBusinessProductCode,
  getCategoryMasterCode,
  getDesignerMasterCode,
  getNextPieceSerial,
  getProductDisplayCode,
  getSupplierMasterCode,
} from "@/lib/business-product-codes";
import { formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import { searchProductPassports, type ProductPassportSearchData } from "@/lib/product-search";
import { getBulkActionsForSelectedPassports } from "@/lib/bulk-actions";
import type * as T from "@/lib/os-types";

type OSStore = ReturnType<typeof useOSStore>;
type ProductionFilter = "all" | "ready_issue" | "in_work" | "ready_receive" | "qc" | "ready_finish" | "overdue" | "karigar" | "tailor" | "dyer" | "finisher";
type ProductionAction = "issue" | "receive" | "finish" | "transfer" | "correction";
type WorkflowMediaDraft = { media_url: string; media_type: T.ProductMedia["media_type"]; file_name?: string | null; notes?: string | null };

type ProductionSnapshot = {
  product: T.Product;
  versions: T.ProductVersion[];
  currentVersion: T.ProductVersion | null;
  unit: T.InventoryUnit | null;
  activeJob: T.ProductionJob | null;
  activeSlip: T.JobIssueSlip | null;
  latestReceive: T.JobReceiveRecord | null;
  openQc: T.QCRecord | null;
  movements: T.InventoryMovement[];
  assignedParty: T.ExternalParty | null;
  locationName: string;
  supplierName: string;
  invoiceStatus: string;
  isOverdue: boolean;
  daysInStage: number;
};

type ProductionCheckpoint = {
  label: string;
  question: string;
  tone: "success" | "warning" | "danger" | "active" | "neutral";
  primaryAction: ProductionAction | "catalogue" | null;
  secondaryActions: ProductionAction[];
  allowedForms: Array<"create_issue_slip" | "receive_work" | "qc_correction" | "rate_approval" | "finished_goods_tagging" | "transfer" | "issue_slip_view" | "open_sales">;
  missingRequirements: string[];
};

const filterLabels: Record<ProductionFilter, string> = {
  all: "All Production Items",
  ready_issue: "Ready to Issue",
  in_work: "In Work",
  ready_receive: "Ready to Receive",
  qc: "QC / Correction",
  ready_finish: "Ready to Finish",
  overdue: "Overdue",
  karigar: "With Karigar",
  tailor: "With Tailor",
  dyer: "With Dyer",
  finisher: "With Finisher",
};

const productionFilterOptions = (Object.keys(filterLabels) as ProductionFilter[]).map((value) => ({
  value,
  label: filterLabels[value],
}));

const fieldClass = "mt-1 min-h-12 w-full rounded-2xl border border-border bg-white px-4 text-sm font-bold text-ink outline-none focus:border-sage";
const stageOptions: T.ProductVersionStage[] = ["dyed_fabric", "embroidered_fabric", "stitched_garment", "finished_good", "correction"];
const jobStageOptions: T.JobStage[] = ["dyer", "karigar", "tailor", "finishing", "qc"];
const productionStages = new Set<T.ProductVersionStage>(["raw_fabric", "dyed_fabric", "embroidered_fabric", "stitched_garment", "finished_good", "returned", "correction"]);

const fileToDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

const mediaTypeFor = (file: File): T.ProductMedia["media_type"] => {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("audio/")) return "voice";
  if (file.type === "application/pdf") return "pdf";
  return "document";
};

const textileColor = (product: T.Product) => {
  const text = `${product.title} ${product.color_note} ${product.category}`.toLowerCase();
  if (text.includes("blue")) return "Peacock teal";
  if (text.includes("rani") || text.includes("pink")) return "Rani pink";
  if (text.includes("green")) return "Mehendi green";
  if (text.includes("red")) return "Sindoor red";
  return "Ivory gold";
};

const dayCount = (value?: string | null) => {
  if (!value) return 0;
  return Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 86400000));
};

const partyStageLabel = (stage?: string | null) => {
  if (stage === "finishing") return "With Finisher";
  if (stage === "dyer") return "With Dyer";
  if (stage === "tailor") return "With Tailor";
  if (stage === "karigar") return "With Karigar";
  return "In Work";
};

const nextStageForUi = (stage: T.JobStage): T.ProductVersionStage => {
  if (stage === "dyer") return "dyed_fabric";
  if (stage === "karigar") return "embroidered_fabric";
  if (stage === "tailor") return "stitched_garment";
  if (stage === "finishing") return "finished_good";
  return "correction";
};

function getProductionSnapshots(s: OSStore): ProductionSnapshot[] {
  return s.products.map((product) => {
    const versions = s.getProductVersions(product.id);
    const currentVersion = versions.at(-1) || null;
    const unit = s.inventoryUnits.find((item) => item.product_id === product.id) || null;
    const productJobs = s.jobs.filter((job) => job.product_id === product.id);
    const activeJob = productJobs.find((job) => !["completed", "cancelled"].includes(job.status) && !s.jobReceiveRecords.some((record) => record.job_id === job.id)) || productJobs.find((job) => !["completed", "cancelled"].includes(job.status)) || null;
    const activeSlip = activeJob ? s.jobIssueSlips.find((slip) => slip.job_id === activeJob.id) || null : null;
    const latestReceive = activeJob ? s.jobReceiveRecords.find((record) => record.job_id === activeJob.id) || null : s.jobReceiveRecords.find((record) => record.output_product_id === product.id) || null;
    const openQc = s.qcRecords.find((record) => record.product_id === product.id && record.resolution_status === "open") || null;
    const movements = s.movements.filter((movement) => movement.product_id === product.id);
    const assignedParty = activeJob ? s.parties.find((party) => party.id === activeJob.assigned_party_id) || null : null;
    const locationId = currentVersion?.location || product.current_location_id || unit?.location_id || null;
    const docs = currentVersion ? s.getSupplierDocumentsForVersion(currentVersion.id) : null;
    const invoice = docs?.invoices[0]?.purchase;
    return {
      product,
      versions,
      currentVersion,
      unit,
      activeJob,
      activeSlip,
      latestReceive,
      openQc,
      movements,
      assignedParty,
      locationName: s.locations.find((location) => location.id === locationId)?.name || "Location pending",
      supplierName: s.parties.find((party) => party.id === product.supplier_id)?.name || "Supplier pending",
      invoiceStatus: invoice ? invoice.status === "pending_review" ? "Needs Review" : invoice.status === "confirmed" ? "Confirmed" : "Invoice Linked" : "Invoice Pending",
      isOverdue: Boolean(activeJob?.due_date && activeJob.due_date < new Date().toISOString().slice(0, 10)),
      daysInStage: dayCount(activeJob?.created_at || currentVersion?.created_at || product.updated_at),
    };
  });
}

export function getProductionCheckpoint(item: ProductionSnapshot): ProductionCheckpoint {
  const stage = item.currentVersion?.stage;
  const status = item.product.status;
  const missing: string[] = [];
  if (!getProductDisplayCode(item.product)) missing.push("Item code");
  if (item.invoiceStatus === "Invoice Pending") missing.push("Purchase invoice");
  if (item.openQc || stage === "correction" || /qc|correction/.test(status)) {
    return {
      label: "QC / Correction",
      question: "What is wrong, who fixes it, and is it resolved?",
      tone: "danger",
      primaryAction: "correction",
      secondaryActions: ["issue", "transfer"],
      allowedForms: ["qc_correction", "create_issue_slip", "transfer"],
      missingRequirements: item.openQc ? [] : ["Issue details"],
    };
  }
  if (item.activeJob && !item.latestReceive) {
    return {
      label: item.isOverdue ? "Overdue" : "In Work",
      question: "Who has this, what are they doing, and when should it come back?",
      tone: item.isOverdue ? "danger" : "active",
      primaryAction: "receive",
      secondaryActions: ["correction", "transfer"],
      allowedForms: ["receive_work", "qc_correction", "transfer", "issue_slip_view"],
      missingRequirements: item.activeSlip ? [] : ["Issue slip"],
    };
  }
  if (stage === "stitched_garment" || stage === "finished_good" || status === "wip_received") {
    return {
      label: "Ready to Finish",
      question: "Is this ready to become sellable stock?",
      tone: "warning",
      primaryAction: "finish",
      secondaryActions: ["transfer", "correction"],
      allowedForms: ["finished_goods_tagging", "transfer", "qc_correction"],
      missingRequirements: item.currentVersion?.photo_url ? [] : ["Final photo"],
    };
  }
  if (stage === "ready_for_sale" || ["ready", "active"].includes(status)) {
    return {
      label: "Ready for Sale",
      question: "This item has left production. Where should it be sold from?",
      tone: "success",
      primaryAction: "catalogue",
      secondaryActions: ["transfer"],
      allowedForms: ["open_sales", "transfer"],
      missingRequirements: [],
    };
  }
  if (!stage || productionStages.has(stage) || ["in_stock", "draft"].includes(status)) {
    return {
      label: "Ready to Issue",
      question: "Is this item documented and ready to move into work?",
      tone: missing.length ? "warning" : "success",
      primaryAction: "issue",
      secondaryActions: ["transfer"],
      allowedForms: ["create_issue_slip", "transfer"],
      missingRequirements: missing,
    };
  }
  return {
    label: "Production Review",
    question: "What is the next production action for this item?",
    tone: "neutral",
    primaryAction: "issue",
    secondaryActions: ["transfer"],
    allowedForms: ["create_issue_slip", "transfer"],
    missingRequirements: [],
  };
}

function matchesFilter(item: ProductionSnapshot, filter: ProductionFilter) {
  const checkpoint = getProductionCheckpoint(item);
  const jobStage = item.activeJob?.stage;
  if (filter === "all") return checkpoint.label !== "Ready for Sale";
  if (filter === "ready_issue") return checkpoint.label === "Ready to Issue";
  if (filter === "in_work") return checkpoint.label === "In Work";
  if (filter === "ready_receive") return Boolean(item.activeJob && !item.latestReceive && (item.isOverdue || item.activeJob.status === "returned"));
  if (filter === "qc") return checkpoint.label === "QC / Correction";
  if (filter === "ready_finish") return checkpoint.label === "Ready to Finish";
  if (filter === "overdue") return item.isOverdue;
  if (filter === "finisher") return jobStage === "finishing";
  return jobStage === filter;
}

function isProductionRelevant(item: ProductionSnapshot) {
  const stage = item.currentVersion?.stage;
  if (item.product.status === "sold" || stage === "sold") return false;
  if (item.activeJob || item.openQc) return true;
  if (stage && productionStages.has(stage)) return true;
  if (["in_stock", "in_production", "wip_received", "qc_pending", "returned", "draft"].includes(item.product.status)) return true;
  return false;
}

function isIssueableForSlip(item: ProductionSnapshot, checkpoint = getProductionCheckpoint(item)) {
  const stage = item.currentVersion?.stage;
  if (item.product.status === "sold" || stage === "sold") return false;
  if (item.activeJob && !item.latestReceive) return false;
  return checkpoint.allowedForms.includes("create_issue_slip");
}

export function ProductionWorkQueue() {
  const s = useOSStore();
  const [filter, setFilter] = useState<ProductionFilter>("all");
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectionMode, setSelectionMode] = useState(false);
  const [issueDrawerItems, setIssueDrawerItems] = useState<ProductionSnapshot[] | null>(null);
  const [bulkTransferOpen, setBulkTransferOpen] = useState(false);
  const [bulkCorrectionOpen, setBulkCorrectionOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const snapshots = useMemo(() => getProductionSnapshots(s).filter(isProductionRelevant), [s]);
  const searchData = useMemo<ProductPassportSearchData>(() => ({
    productVersions: s.productVersions,
    parties: s.parties,
    locations: s.locations,
    purchases: s.purchases,
    purchaseLines: s.purchaseLines,
    purchaseLineAllocations: s.purchaseLineAllocations,
    supplierDocuments: s.supplierDocuments,
    inventoryUnits: s.inventoryUnits,
    movements: s.movements,
    jobs: s.jobs,
    qcRecords: s.qcRecords,
    jobIssueSlips: s.jobIssueSlips,
    jobIssueLineItems: s.jobIssueLineItems,
    saleEntries: s.saleEntries,
    saleLines: s.saleLines,
    interactions: s.interactions,
    customerPassports: s.customerPassports,
    customerPreferences: s.customerPreferences,
    visualFingerprints: s.visualFingerprints,
    visualAttributes: s.visualAttributes,
    visualComponents: s.visualComponents,
    media: s.media,
  }), [s]);
  const indexedSearchIds = useMemo(() => new Set(searchProductPassports(s.products, query, {}, "production", searchData).map((result) => result.product.id)), [query, s.products, searchData]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return snapshots
      .filter((item) => matchesFilter(item, filter))
      .filter((item) => !q || indexedSearchIds.has(item.product.id))
      .sort((a, b) => {
        const aCheckpoint = getProductionCheckpoint(a);
        const bCheckpoint = getProductionCheckpoint(b);
        const rank = (label: string) => label === "Overdue" ? 0 : label === "QC / Correction" ? 1 : label === "In Work" ? 2 : label === "Ready to Finish" ? 3 : label === "Ready to Issue" ? 4 : 5;
        return rank(aCheckpoint.label) - rank(bCheckpoint.label) || new Date(b.currentVersion?.created_at || b.product.updated_at).getTime() - new Date(a.currentVersion?.created_at || a.product.updated_at).getTime();
      });
  }, [filter, indexedSearchIds, query, snapshots]);
  const selectedItems = useMemo(() => selectedIds.map((id) => snapshots.find((item) => item.product.id === id)).filter(Boolean) as ProductionSnapshot[], [selectedIds, snapshots]);
  const selectedIssueableItems = useMemo(() => selectedItems.filter((item) => isIssueableForSlip(item)), [selectedItems]);
  const productionBulkContext = useMemo(() => getBulkActionsForSelectedPassports({
    moduleContext: "production",
    userRole: s.activeUser.role,
    selectedPassports: selectedItems.map((item) => ({
      product: item.product,
      currentVersion: item.currentVersion,
      inventoryUnit: item.unit,
      activeJob: item.activeJob,
      openQc: Boolean(item.openQc),
    })),
  }), [s.activeUser.role, selectedItems]);
  const createIssueBulkAction = productionBulkContext.primaryActions.find((action) => action.id === "create_job_issue");
  const bulkActions = useMemo(() => {
    const actions: Array<{ label: string; onClick: () => void; tone?: "primary" | "light" | "healthy" | "urgent"; disabled?: boolean; disabledReason?: string }> = [];
    if (selectedItems.length > 0 && createIssueBulkAction) {
      actions.push({
        label: "Create Issue Slip",
        onClick: () => setIssueDrawerItems(selectedIssueableItems),
        disabled: createIssueBulkAction.disabled,
        disabledReason: createIssueBulkAction.disabledReason,
      });
    }
    if (selectedItems.length > 0) {
      actions.push({ label: "Transfer", onClick: () => setBulkTransferOpen(true), tone: "light" });
      actions.push({ label: "Create Correction", onClick: () => setBulkCorrectionOpen(true), tone: "light" });
    }
    return actions;
  }, [createIssueBulkAction, selectedIssueableItems, selectedItems]);
  const toggleSelected = (productId: string) => {
    setSelectionMode(true);
    setSelectedIds((current) => current.includes(productId) ? current.filter((id) => id !== productId) : [...current, productId]);
  };
  const clearSelection = () => {
    setSelectedIds([]);
    setSelectionMode(false);
  };
  const toggleSelectionMode = () => {
    setSelectionMode((current) => {
      if (current) setSelectedIds([]);
      return !current;
    });
  };
  const selectAllVisible = () => {
    setSelectionMode(true);
    setSelectedIds(visible.map((item) => item.product.id));
  };

  return (
    <div className="space-y-5">
      <section className="rounded-2xl bg-white p-3 shadow-canopy ring-1 ring-border/70">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <label className="flex min-h-11 flex-1 items-center gap-3 rounded-xl bg-sageSoft px-3.5">
            <Search size={18} className="text-ink/40" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search passport, stage, worker, barcode..." className="w-full bg-transparent text-sm font-medium outline-none placeholder:text-ink/35" />
          </label>
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white px-4 text-sm font-medium text-ink ring-1 ring-border/80 transition hover:bg-surface/30 focus:outline-none focus:ring-2 focus:ring-sage/20"
            aria-label="Scan barcode or QR code"
          >
            <Camera size={17} className="text-sageDark" />
            <span className="hidden md:inline">Scan</span>
          </button>
          <Link href="/inventory" className="inline-flex min-h-11 items-center justify-center rounded-xl bg-sage px-4 text-sm font-medium text-white">
            Open Inventory
          </Link>
        </div>
        <div className="mt-4 max-w-sm">
          <FilterDropdown
            label="View"
            value={filter}
            options={productionFilterOptions}
            onChange={setFilter}
          />
        </div>
      </section>

      <PassportSelectionToolbar
        active={selectionMode}
        selectedCount={selectedIds.length}
        totalCount={visible.length}
        onToggle={toggleSelectionMode}
        onClear={clearSelection}
        onSelectAll={selectAllVisible}
        label="Select production passports"
      />

      <BulkActionBar
        count={selectedItems.length}
        actions={bulkActions}
        onClear={clearSelection}
      />

      {visible.length ? (
        <section className="grid gap-4">
          {visible.map((item) => (
            <ProductionPassportCard
              key={item.product.id}
              item={item}
              checkpoint={getProductionCheckpoint(item)}
              selectionMode={selectionMode}
              selected={selectedIds.includes(item.product.id)}
              onToggle={() => toggleSelected(item.product.id)}
              onCreateIssue={() => setIssueDrawerItems([item])}
            />
          ))}
        </section>
      ) : (
        <EmptyState title={snapshots.length ? "No items in this view" : "No items in production yet"} action={<Link href="/purchase" className="inline-flex min-h-11 items-center rounded-full bg-sage px-5 text-sm font-semibold text-white">Add item</Link>} />
      )}

      {issueDrawerItems?.length ? (
        <SharedCreateIssueSlipDrawer
          initialProductPassportIds={issueDrawerItems.map((item) => item.product.id)}
          initialProductVersionIds={issueDrawerItems.map((item) => item.currentVersion?.id || "")}
          sourceContext="production"
          onClose={() => setIssueDrawerItems(null)}
          onSuccess={() => {
            clearSelection();
          }}
        />
      ) : null}
      {bulkCorrectionOpen && selectedItems[0] && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-sage/40 p-4">
          <div className="mx-auto max-w-3xl">
            <BulkCorrectionAction items={selectedItems} onClose={() => setBulkCorrectionOpen(false)} onDone={() => { setBulkCorrectionOpen(false); clearSelection(); }} />
          </div>
        </div>
      )}
      {bulkTransferOpen && selectedItems[0] && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-sage/40 p-4">
          <div className="mx-auto max-w-3xl">
            <BulkTransferAction items={selectedItems} onClose={() => setBulkTransferOpen(false)} onDone={() => { setBulkTransferOpen(false); clearSelection(); }} />
          </div>
        </div>
      )}
      <ProductCodeScannerDialog
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        title="Scan product QR or barcode"
      />
    </div>
  );
}

function ProductionPassportCard({
  item,
  checkpoint,
  selectionMode = false,
  selected = false,
  onToggle,
  onCreateIssue,
}: {
  item: ProductionSnapshot;
  checkpoint: ProductionCheckpoint;
  selectionMode?: boolean;
  selected?: boolean;
  onToggle?: () => void;
  onCreateIssue?: () => void;
}) {
  const router = useRouter();
  const product = item.product;
  const quantity = item.currentVersion?.available_quantity ?? item.currentVersion?.quantity ?? item.unit?.quantity ?? 0;
  const unit = item.currentVersion?.unit || "pcs";
  const issueable = isIssueableForSlip(item, checkpoint);
  const passportHref = `/products/${product.id}?tab=production`;
  const primaryHref = checkpoint.primaryAction === "catalogue"
    ? "/sales/catalogue"
    : checkpoint.primaryAction
      ? `/production/passport/${product.id}?action=${checkpoint.primaryAction}`
      : passportHref;
  const primaryLabel = checkpoint.primaryAction === "catalogue" ? "Open in Catalogue" : checkpoint.primaryAction ? actionLabel(checkpoint.primaryAction) : "";

  return (
    <article
      role="link"
      tabIndex={0}
      onClick={() => {
        if (!selectionMode) router.push(passportHref);
      }}
      onKeyDown={(event) => {
        if (selectionMode) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          router.push(passportHref);
        }
      }}
      className="cursor-pointer overflow-hidden rounded-[24px] bg-white shadow-canopy ring-1 ring-border transition hover:bg-surface/20"
      aria-label={`Open ${product.title} passport`}
    >
      <div className="grid gap-4 p-4 md:grid-cols-[120px_1fr_auto]">
        <Link href={passportHref} className="overflow-hidden rounded-2xl bg-sageSoft">
          <div className="relative aspect-[4/5] w-full">
            <TextileVisual title={product.title} color={textileColor(product)} category={checkpoint.label} />
          </div>
        </Link>

        <div className="min-w-0">
          <div className="flex flex-wrap gap-2">
            <StatusBadge value={checkpoint.label} />
            {item.isOverdue && <StatusBadge value="overdue" />}
            <StatusBadge value={formatStatusLabel(item.currentVersion?.stage || product.status)} />
            <StatusBadge value={item.activeJob ? partyStageLabel(item.activeJob.stage) : item.unit?.status || product.status} />
          </div>
          <h3 className="mt-2 text-xl font-semibold text-ink">{product.title}</h3>
          <p className="mt-1 text-sm font-semibold text-ink/50">
            {formatStatusLabel(item.currentVersion?.stage || product.status)} · {item.activeJob ? item.assignedParty?.name || "Assigned person pending" : checkpoint.question}
          </p>
          <div className="mt-3 grid gap-1 text-sm font-bold text-ink/55 sm:grid-cols-2">
            <p>{quantity} {unit}</p>
            <p>{item.locationName}</p>
            <p className="font-mono text-xs">Code {product.id}</p>
            <p className="font-mono text-xs">Code {getProductDisplayCode(product)}</p>
            {item.activeJob && <p className="sm:col-span-2">{partyStageLabel(item.activeJob.stage)} · Due {item.activeJob.due_date || "not set"} · {item.daysInStage} days</p>}
          </div>
          {checkpoint.missingRequirements.length > 0 && (
            <p className="mt-3 rounded-2xl bg-sageSoft px-3 py-2 text-xs font-semibold text-ink/55">
              Needs: {checkpoint.missingRequirements.join(", ")}
            </p>
          )}
        </div>

        <div className="flex flex-row flex-wrap gap-2 md:flex-col md:items-stretch" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
          {selectionMode && onToggle ? (
            <PassportSelectButton selected={selected} onToggle={onToggle} />
          ) : issueable && onCreateIssue ? (
            <button onClick={onCreateIssue} className="inline-flex min-h-11 items-center justify-center rounded-full bg-sage px-4 text-sm font-semibold text-white">Add to Issue Slip</button>
          ) : checkpoint.primaryAction ? (
            <Link href={primaryHref} className="inline-flex min-h-11 items-center justify-center rounded-full bg-sage px-4 text-sm font-semibold text-white">{primaryLabel}</Link>
          ) : (
            null
          )}
          <Link href={`/production/passport/${product.id}?action=transfer`} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-white px-4 text-sm font-semibold text-ink ring-1 ring-border">
            <ArrowRightLeft size={15} /> Transfer
          </Link>
          <Link href={`/print/barcode/${product.id}`} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-white px-4 text-sm font-semibold text-ink ring-1 ring-border">
            <Barcode size={15} /> Print Barcode
          </Link>
        </div>
      </div>
    </article>
  );
}

export function ProductionPassportView({ productId }: { productId: string }) {
  const s = useOSStore();
  const router = useRouter();
  const searchParams = useSearchParams();
  const actionParam = searchParams.get("action") as ProductionAction | null;
  const item = useMemo(() => getProductionSnapshots(s).find((snapshot) => snapshot.product.id === productId) || null, [s, productId]);
  const [action, setAction] = useState<ProductionAction | null>(actionParam === "issue" ? null : actionParam);
  const [issueDrawerOpen, setIssueDrawerOpen] = useState(actionParam === "issue");

  useEffect(() => {
    if (actionParam === "issue") {
      setIssueDrawerOpen(Boolean(item && isIssueableForSlip(item)));
      setAction(null);
      return;
    }
    setAction(actionParam);
  }, [actionParam, item]);

  if (!item) {
    return <EmptyState title="Product passport not found" action={<Link href="/production" className="inline-flex min-h-11 items-center rounded-full bg-sage px-5 text-sm font-semibold text-white">Back to Production</Link>} />;
  }

  const checkpoint = getProductionCheckpoint(item);
  const quantity = item.currentVersion?.available_quantity ?? item.currentVersion?.quantity ?? item.unit?.quantity ?? 0;
  const unit = item.currentVersion?.unit || "pcs";
  const setActionRoute = (next: ProductionAction | null) => {
    if (next === "issue") {
      setIssueDrawerOpen(isIssueableForSlip(item));
      router.replace(`/production/passport/${item.product.id}`, { scroll: false });
      return;
    }
    setAction(next);
    router.replace(next ? `/production/passport/${item.product.id}?action=${next}` : `/production/passport/${item.product.id}`, { scroll: false });
  };

  return (
    <div className="space-y-5">
      <Link href="/production" className="inline-flex min-h-10 items-center rounded-full bg-white px-4 text-sm font-semibold text-ink shadow-sm ring-1 ring-border">Back to Production</Link>

      <section className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <div className="overflow-hidden rounded-2xl bg-white shadow-canopy ring-1 ring-border/70">
          <div className="relative aspect-[4/5] bg-sageSoft">
            <TextileVisual title={item.product.title} color={textileColor(item.product)} category={formatStatusLabel(item.currentVersion?.stage || item.product.status)} />
          </div>
        </div>
        <div className="rounded-2xl bg-sage p-4 text-white shadow-canopy">
          <StatusBadge value={checkpoint.label} />
          <h1 className="mt-4 text-3xl font-semibold">{item.product.title}</h1>
          <p className="mt-2 text-sm font-medium text-white/60">{getProductDisplayCode(item.product)}</p>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <IdentityMetric label="Stage" value={formatStatusLabel(item.currentVersion?.stage || item.product.status)} />
            <IdentityMetric label="Location" value={item.locationName} />
            <IdentityMetric label="Quantity" value={`${quantity} ${unit}`} />
            <IdentityMetric label="Worker" value={item.assignedParty?.name || "Not assigned"} />
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            {checkpoint.primaryAction === "catalogue" ? (
              <QuickActionButton icon={PackageCheck} tone="success" href="/sales/catalogue">Open in Catalogue</QuickActionButton>
            ) : checkpoint.primaryAction ? (
              <QuickActionButton icon={iconForAction(checkpoint.primaryAction)} tone="light" href={`/production/passport/${item.product.id}?action=${checkpoint.primaryAction}`}>{actionLabel(checkpoint.primaryAction as ProductionAction)}</QuickActionButton>
            ) : null}
            {checkpoint.secondaryActions.map((secondary) => (
              <QuickActionButton key={secondary} icon={iconForAction(secondary)} tone="light" href={`/production/passport/${item.product.id}?action=${secondary}`}>{actionLabel(secondary)}</QuickActionButton>
            ))}
          </div>
        </div>
      </section>

      <section className="grid gap-5 xl:grid-cols-[1fr_420px]">
        <div className="space-y-5">
          <CheckpointPanel item={item} checkpoint={checkpoint} />
          <HistoryPanel item={item} />
          <ActivityPanel item={item} />
        </div>
        <div className="space-y-5">
          {action ? <ActionPanel item={item} action={action} onClose={() => setActionRoute(null)} /> : <NextActionPrompt productId={item.product.id} checkpoint={checkpoint} />}
        </div>
      </section>
      {issueDrawerOpen && (
        <SharedCreateIssueSlipDrawer
          initialProductPassportIds={[item.product.id]}
          initialProductVersionIds={[item.currentVersion?.id || ""]}
          sourceContext="production"
          onClose={() => setIssueDrawerOpen(false)}
        />
      )}
    </div>
  );
}

function IdentityMetric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-2xl bg-white/10 p-3"><p className="text-xs font-semibold uppercase text-white/45">{label}</p><p className="mt-1 font-semibold text-white">{value}</p></div>;
}

function CheckpointPanel({ item, checkpoint }: { item: ProductionSnapshot; checkpoint: ProductionCheckpoint }) {
  const highlights = [
    ["Current location", item.locationName],
    ["Available quantity", `${item.currentVersion?.available_quantity ?? item.currentVersion?.quantity ?? item.unit?.quantity ?? 0} ${item.currentVersion?.unit || "pcs"}`],
    ["Assigned person", item.assignedParty?.name || "Not assigned"],
    ["Due date", item.activeJob?.due_date || "Not set"],
    ["Issue slip", item.activeSlip?.slip_number || "Not created"],
    ["Invoice", item.invoiceStatus],
    ["QC", item.openQc ? item.openQc.issue_type : item.latestReceive?.quality_status || "Clear"],
  ];
  return (
    <section className="rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border/70">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <StatusBadge value={checkpoint.label} />
          <h2 className="mt-3 text-2xl font-semibold text-ink">{checkpoint.question}</h2>
        </div>
        {item.isOverdue && <StatusBadge value="overdue" />}
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {highlights.map(([label, value]) => <div key={label} className="rounded-2xl bg-sageSoft p-3"><p className="text-xs font-semibold uppercase text-ink/35">{label}</p><p className="mt-1 text-sm font-semibold text-ink">{value}</p></div>)}
      </div>
      {checkpoint.missingRequirements.length > 0 && <div className="mt-4 rounded-2xl bg-surface p-3 text-sm font-semibold text-ink">Needs: {checkpoint.missingRequirements.join(", ")}</div>}
    </section>
  );
}

function HistoryPanel({ item }: { item: ProductionSnapshot }) {
  return (
    <section className="rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border/70">
      <h2 className="text-2xl font-semibold text-ink">History</h2>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        {item.versions.map((version) => (
          <article key={version.id} className={`rounded-2xl p-3 ring-1 ${version.id === item.currentVersion?.id ? "bg-sage text-white ring-sage" : "bg-sageSoft text-ink ring-border/70"}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-semibold">Version {version.version_number} · {formatStatusLabel(version.stage)}</p>
                <p className={`mt-1 text-sm font-medium ${version.id === item.currentVersion?.id ? "text-white/60" : "text-ink/50"}`}>{version.quantity} {version.unit} · {version.created_at.slice(0, 10)}</p>
              </div>
              {version.id === item.currentVersion?.id && <StatusBadge value="current" />}
            </div>
            <p className={`mt-3 text-sm ${version.id === item.currentVersion?.id ? "text-white/70" : "text-ink/55"}`}>{version.notes || version.name}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

function ActivityPanel({ item }: { item: ProductionSnapshot }) {
  const activities = [
    ...item.movements.map((movement) => ({ id: movement.id, label: formatStatusLabel(movement.movement_type), meta: movement.reason || "Stock movement", date: movement.created_at })),
    ...(item.activeSlip ? [{ id: item.activeSlip.id, label: "Job issue", meta: item.activeSlip.slip_number, date: item.activeSlip.created_at }] : []),
    ...item.versions.map((version) => ({ id: version.id, label: formatStatusLabel(version.stage), meta: version.notes || "Product version", date: version.created_at })),
  ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()).slice(0, 8);
  return (
    <section className="rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border/70">
      <h2 className="text-2xl font-semibold text-ink">Activity</h2>
      <div className="mt-4 space-y-3">
        {activities.map((activity) => <div key={activity.id} className="rounded-2xl bg-sageSoft p-3"><p className="font-semibold text-ink">{activity.label}</p><p className="mt-1 text-sm font-medium text-ink/50">{activity.meta} · {activity.date.slice(0, 10)}</p></div>)}
      </div>
    </section>
  );
}

function NextActionPrompt({ productId, checkpoint }: { productId: string; checkpoint: ProductionCheckpoint }) {
  if (!checkpoint.primaryAction || checkpoint.primaryAction === "catalogue") return null;
  return (
    <section className="rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border/70">
      <p className="text-sm font-semibold uppercase text-ink/35">Next action</p>
      <h2 className="mt-2 text-2xl font-semibold text-ink">{actionLabel(checkpoint.primaryAction)}</h2>
      <Link href={`/production/passport/${productId}?action=${checkpoint.primaryAction}`} className="mt-4 inline-flex min-h-10 w-full items-center justify-center rounded-full bg-sage px-4 text-sm font-medium text-white">
        Start
      </Link>
    </section>
  );
}

function ActionPanel({ item, action, onClose }: { item: ProductionSnapshot; action: ProductionAction; onClose: () => void }) {
  if (action === "issue") return null;
  if (action === "receive") return <ReceiveAction item={item} onClose={onClose} />;
  if (action === "finish") return <FinishAction item={item} onClose={onClose} />;
  if (action === "transfer") return <TransferAction item={item} onClose={onClose} />;
  return <CorrectionAction item={item} onClose={onClose} />;
}

function CreateIssueSlipDrawer({
  items,
  onClose,
  onCreated,
  defaultJobStage,
  defaultInstructions = "",
}: {
  items: ProductionSnapshot[];
  onClose: () => void;
  onCreated?: () => void;
  defaultJobStage?: T.JobStage;
  defaultInstructions?: string;
}) {
  if (!items[0]) return null;
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-sage/40 p-4">
      <div className="mx-auto max-w-3xl">
        <IssueAction items={items} onClose={onClose} onCreated={onCreated} defaultJobStage={defaultJobStage} defaultInstructions={defaultInstructions} />
      </div>
    </div>
  );
}

function IssueAction({
  items,
  onClose,
  onCreated,
  defaultJobStage = "karigar",
  defaultInstructions = "",
}: {
  items: ProductionSnapshot[];
  onClose: () => void;
  onCreated?: () => void;
  defaultJobStage?: T.JobStage;
  defaultInstructions?: string;
}) {
  const s = useOSStore();
  const issueItems = items;
  const defaultParty = s.parties.find((party) => ["karigar", "tailor", "dyer", "finisher"].includes(party.party_type)) || s.parties[0];
  const defaultNextStage = nextStageForUi(defaultJobStage);
  const [lineForms, setLineForms] = useState(() => issueItems.map((snapshot) => ({
    productId: snapshot.product.id,
    sourceVersionId: snapshot.currentVersion?.id || "",
    itemName: snapshot.product.title,
    stage: snapshot.currentVersion?.stage || "raw_fabric" as T.ProductVersionStage,
    availableQuantity: snapshot.currentVersion?.available_quantity ?? snapshot.currentVersion?.quantity ?? snapshot.unit?.quantity ?? 1,
    quantity: String(snapshot.currentVersion?.available_quantity ?? snapshot.currentVersion?.quantity ?? snapshot.unit?.quantity ?? 1),
    unit: snapshot.currentVersion?.unit || "pcs",
    expectedNextStage: defaultNextStage,
    notes: "",
  })));
  const [form, setForm] = useState({
    partyId: defaultParty?.id || "",
    stage: defaultJobStage,
    expectedReturn: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
    instructions: defaultInstructions,
  });
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof s.createJobIssueEntry>> | null>(null);
  const [createdNotified, setCreatedNotified] = useState(false);
  const updateLine = (productId: string, patch: Partial<(typeof lineForms)[number]>) => setLineForms((current) => current.map((line) => line.productId === productId ? { ...line, ...patch } : line));
  const removeLine = (productId: string) => setLineForms((current) => current.filter((line) => line.productId !== productId));
  const updateWorkType = (stage: T.JobStage) => {
    setForm((current) => ({ ...current, stage }));
    setLineForms((current) => current.map((line) => ({ ...line, expectedNextStage: nextStageForUi(stage) })));
  };
  const submit = async () => {
    if (!lineForms.length || !form.partyId || !form.stage || !form.expectedReturn) {
      setStatus("At least one item, assigned person, work type, and expected return are required.");
      return;
    }
    const invalidLine = lineForms.find((line) => !line.sourceVersionId || Number(line.quantity) <= 0 || Number(line.quantity) > line.availableQuantity || !line.unit || !line.expectedNextStage);
    if (invalidLine) {
      setStatus(`Check quantity and next stage for ${invalidLine.itemName}.`);
      return;
    }
    const created = await s.createJobIssueEntry({
      party_id: form.partyId,
      stage: form.stage,
      source_version_id: lineForms[0]?.sourceVersionId || null,
      expected_next_stage: lineForms[0]?.expectedNextStage || nextStageForUi(form.stage),
      work_type: form.stage,
      expected_return_date: form.expectedReturn,
      instructions: form.instructions,
      lines: lineForms.map((line) => ({
        item_code: line.productId,
        source_version_id: line.sourceVersionId,
        expected_next_stage: line.expectedNextStage,
        line_notes: line.notes,
        quantity: Number(line.quantity),
        unit: line.unit,
        rate: s.inventoryUnits.find((unit) => unit.product_id === line.productId)?.cost_price || 0,
      })),
    });
    setResult(created);
    setStatus(created ? `Issue slip created: ${created.slipNumber}.` : "Could not create issue slip.");
    if (created && !createdNotified) {
      setCreatedNotified(true);
      onCreated?.();
    }
  };
  return (
    <FormCard title="Create Issue Slip" onClose={onClose}>
      <div className="rounded-2xl bg-sageSoft p-3">
        <p className="text-xs font-semibold uppercase text-ink/35">Step 1 · Items</p>
        <div className="mt-3 space-y-3">
          {lineForms.map((line) => (
            <article key={line.productId} className="rounded-2xl bg-white p-3 ring-1 ring-border">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold text-ink">{line.itemName}</p>
                  <p className="text-xs font-bold text-ink/45">{formatStatusLabel(line.stage)} · available {line.availableQuantity} {line.unit}</p>
                </div>
                {lineForms.length > 1 && <button onClick={() => removeLine(line.productId)} className="rounded-full bg-sageSoft px-3 py-1 text-xs font-semibold text-ink/55">Remove</button>}
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-4">
                <input className={fieldClass} type="number" value={line.quantity} onChange={(event) => updateLine(line.productId, { quantity: event.target.value })} aria-label={`${line.itemName} quantity`} />
                <input className={fieldClass} value={line.unit} onChange={(event) => updateLine(line.productId, { unit: event.target.value })} aria-label={`${line.itemName} unit`} />
                <select className={`${fieldClass} sm:col-span-2`} value={line.expectedNextStage} onChange={(event) => updateLine(line.productId, { expectedNextStage: event.target.value as T.ProductVersionStage })}>
                  {stageOptions.map((stage) => <option key={stage} value={stage}>{formatStatusLabel(stage)}</option>)}
                </select>
              </div>
              <input className={fieldClass} value={line.notes} onChange={(event) => updateLine(line.productId, { notes: event.target.value })} placeholder="Line notes" />
            </article>
          ))}
        </div>
      </div>
      <div className="rounded-2xl bg-sageSoft p-3">
        <p className="text-xs font-semibold uppercase text-ink/35">Step 2 · Assignment</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Person / party"><select className={fieldClass} value={form.partyId} onChange={(event) => setForm({ ...form, partyId: event.target.value })}>{s.parties.filter((party) => ["karigar", "tailor", "dyer", "finisher"].includes(party.party_type)).map((party) => <option key={party.id} value={party.id}>{party.name} · {formatStatusLabel(party.party_type)}</option>)}</select></Field>
        <Field label="Work type"><select className={fieldClass} value={form.stage} onChange={(event) => updateWorkType(event.target.value as T.JobStage)}>{jobStageOptions.map((stage) => <option key={stage} value={stage}>{formatStatusLabel(stage)}</option>)}</select></Field>
        <Field label="Expected return"><input className={fieldClass} type="date" value={form.expectedReturn} onChange={(event) => setForm({ ...form, expectedReturn: event.target.value })} /></Field>
        </div>
        <Field label="General instructions"><textarea className={`${fieldClass} min-h-24 py-3`} value={form.instructions} onChange={(event) => setForm({ ...form, instructions: event.target.value })} /></Field>
      </div>
      <div className="rounded-2xl bg-sageSoft p-3">
        <p className="text-xs font-semibold uppercase text-ink/35">Step 3 · Review Slip</p>
        <p className="mt-2 text-sm font-semibold text-ink">{lineForms.length} line item{lineForms.length === 1 ? "" : "s"} · {s.parties.find((party) => party.id === form.partyId)?.name || "Worker"} · due {form.expectedReturn}</p>
      </div>
      <button onClick={submit} className="min-h-12 w-full rounded-2xl bg-sage px-4 text-sm font-semibold text-white">Create Issue Slip</button>
      {status && <p className="rounded-2xl bg-sageSoft p-3 text-sm font-semibold text-ink/60">{status}</p>}
      {result && <Link href={`/print/job-issue/${result.slipId}`} className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-white px-4 text-sm font-semibold text-ink ring-1 ring-border">Print Issue Slip</Link>}
    </FormCard>
  );
}

function ReceiveAction({ item, onClose }: { item: ProductionSnapshot; onClose: () => void }) {
  const s = useOSStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<WorkflowMediaDraft | null>(null);
  const issueLines = (item.activeSlip?.line_items?.length
    ? item.activeSlip.line_items
    : s.jobIssueLineItems.filter((line) => line.job_issue_id === item.activeJob?.id).length
      ? s.jobIssueLineItems.filter((line) => line.job_issue_id === item.activeJob?.id)
      : (item.activeSlip?.lines || []).map((line) => ({
        id: line.id,
        job_issue_id: item.activeJob?.id || "",
        product_passport_id: line.product_id,
        source_product_version_id: line.source_version_id || s.getCurrentProductVersion(line.product_id)?.id || "",
        item_name: line.description,
        source_stage: s.getProductVersions(line.product_id).find((version) => version.id === line.source_version_id)?.stage || "raw_fabric" as T.ProductVersionStage,
        quantity_issued: line.quantity,
        unit: line.unit,
        expected_next_stage: line.expected_next_stage || "embroidered_fabric" as T.ProductVersionStage,
        line_notes: null,
        status: "issued" as const,
        created_at: item.activeSlip?.created_at || new Date().toISOString(),
        updated_at: item.activeSlip?.created_at || new Date().toISOString(),
      })));
  const [form, setForm] = useState({
    locationId: item.currentVersion?.location || item.product.current_location_id || s.locations[0]?.id || "",
    notes: "",
  });
  const [lineForms, setLineForms] = useState(() => issueLines.map((line) => ({
    lineItemId: line.id,
    productId: line.product_passport_id,
    sourceVersionId: line.source_product_version_id,
    itemName: line.item_name,
    sourceStage: line.source_stage,
    quantityIssued: line.quantity_issued,
    quantityReceived: String(line.quantity_issued),
    quantityRejected: "0",
    unit: line.unit,
    qcStatus: "needs_review",
    quotedRate: "",
    agreedRate: "",
    returnedStage: line.expected_next_stage || "embroidered_fabric" as T.ProductVersionStage,
    notes: line.line_notes || "",
  })));
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof s.createJobReceiveEntry>> | null>(null);
  const updateLine = (lineItemId: string, patch: Partial<(typeof lineForms)[number]>) => setLineForms((current) => current.map((line) => line.lineItemId === lineItemId ? { ...line, ...patch } : line));
  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setPhoto({ media_url: await fileToDataUrl(file), media_type: mediaTypeFor(file), file_name: file.name, notes: "Returned product photo" });
  };
  const submit = async () => {
    if (!item.activeSlip) {
      setStatus("No active issue slip found for this passport.");
      return;
    }
    const invalidLine = lineForms.find((line) => {
      const received = Number(line.quantityReceived || 0);
      const rejected = Number(line.quantityRejected || 0);
      return received < 0 || rejected < 0 || received + rejected <= 0 || received + rejected > line.quantityIssued || !line.qcStatus || !line.quotedRate || !line.returnedStage;
    });
    if (!lineForms.length || invalidLine) {
      setStatus(invalidLine ? `Check receive details for ${invalidLine.itemName}.` : "At least one line is required.");
      return;
    }
    const totalReceived = lineForms.reduce((sum, line) => sum + Number(line.quantityReceived || 0), 0);
    const totalRejected = lineForms.reduce((sum, line) => sum + Number(line.quantityRejected || 0), 0);
    const quoted = lineForms.reduce((sum, line) => sum + Number(line.quotedRate || 0), 0);
    const agreed = lineForms.reduce((sum, line) => sum + Number(line.agreedRate || line.quotedRate || 0), 0);
    const created = await s.createJobReceiveEntry({
      issue_slip_id: item.activeSlip.id,
      output_title: item.product.title,
      output_category: item.product.category,
      received_location_id: form.locationId,
      quantity_received: totalReceived,
      quantity_rejected: totalRejected,
      karigar_quoted_rate: quoted,
      owner_agreed_rate: agreed,
      rate_cut_reason: quoted !== agreed ? "Owner finalized rate during receive." : null,
      quality_status: lineForms.some((line) => line.qcStatus === "correction_needed") ? "correction_needed" : lineForms.some((line) => line.qcStatus === "needs_review") ? "needs_review" : "passed",
      notes: form.notes || "Line-based receive captured.",
      returned_product_media: photo,
      line_receives: lineForms.map((line) => ({
        job_issue_line_item_id: line.lineItemId,
        product_passport_id: line.productId,
        source_product_version_id: line.sourceVersionId,
        quantity_received: Number(line.quantityReceived || 0),
        quantity_rejected: Number(line.quantityRejected || 0),
        unit: line.unit,
        qc_status: line.qcStatus,
        quoted_rate: Number(line.quotedRate || 0),
        agreed_rate: line.agreedRate ? Number(line.agreedRate) : null,
        returned_stage: line.returnedStage,
        notes: line.notes,
      })),
    });
    setResult(created);
    setStatus(created ? "Work received and new version created." : "Could not receive work.");
  };
  return (
    <FormCard title="Receive Work" onClose={onClose}>
      <input ref={fileRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={handleFile} />
      <ReadOnlyLine label="Issue slip" value={item.activeSlip?.slip_number || "No active slip"} />
      <div className="rounded-2xl bg-sageSoft p-3">
        <p className="text-xs font-semibold uppercase text-ink/35">Line items</p>
        <div className="mt-3 space-y-3">
          {lineForms.map((line) => (
            <article key={line.lineItemId} className="rounded-2xl bg-white p-3 ring-1 ring-border">
              <div>
                <p className="font-semibold text-ink">{line.itemName}</p>
                <p className="text-xs font-bold text-ink/45">{formatStatusLabel(line.sourceStage)} · issued {line.quantityIssued} {line.unit}</p>
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                <input className={fieldClass} type="number" value={line.quantityReceived} onChange={(event) => updateLine(line.lineItemId, { quantityReceived: event.target.value })} aria-label={`${line.itemName} received`} />
                <input className={fieldClass} type="number" value={line.quantityRejected} onChange={(event) => updateLine(line.lineItemId, { quantityRejected: event.target.value })} aria-label={`${line.itemName} rejected`} />
                <select className={fieldClass} value={line.qcStatus} onChange={(event) => updateLine(line.lineItemId, { qcStatus: event.target.value })}><option value="passed">Passed</option><option value="needs_review">Needs review</option><option value="correction_needed">Correction needed</option></select>
                <input className={fieldClass} type="number" value={line.quotedRate} onChange={(event) => updateLine(line.lineItemId, { quotedRate: event.target.value })} placeholder="Quoted rate" />
                <input className={fieldClass} type="number" value={line.agreedRate} onChange={(event) => updateLine(line.lineItemId, { agreedRate: event.target.value })} placeholder="Agreed rate" />
                <select className={fieldClass} value={line.returnedStage} onChange={(event) => updateLine(line.lineItemId, { returnedStage: event.target.value as T.ProductVersionStage })}>{stageOptions.map((stage) => <option key={stage} value={stage}>{formatStatusLabel(stage)}</option>)}</select>
              </div>
              <input className={fieldClass} value={line.notes} onChange={(event) => updateLine(line.lineItemId, { notes: event.target.value })} placeholder="Line notes" />
            </article>
          ))}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Receive location"><select className={fieldClass} value={form.locationId} onChange={(event) => setForm({ ...form, locationId: event.target.value })}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></Field>
        <Field label="Photo"><button type="button" onClick={() => fileRef.current?.click()} className={`${fieldClass} text-left`}>{photo?.file_name || "Attach returned photo"}</button></Field>
      </div>
      <Field label="Notes"><textarea className={`${fieldClass} min-h-20 py-3`} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field>
      <button onClick={submit} className="min-h-12 w-full rounded-2xl bg-sage px-4 text-sm font-semibold text-white">Confirm Receipt</button>
      {status && <p className="rounded-2xl bg-sageSoft p-3 text-sm font-semibold text-ink/60">{status}</p>}
      {result && <Link href={`/print/job-receive/${result.receiveId}`} className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-white px-4 text-sm font-semibold text-ink ring-1 ring-border">Print Receive Record</Link>}
    </FormCard>
  );
}

function FinishAction({ item, onClose }: { item: ProductionSnapshot; onClose: () => void }) {
  const s = useOSStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<WorkflowMediaDraft | null>(null);
  const supplierOptions = s.parties.filter((party) => ["supplier", "manufacturer"].includes(party.party_type));
  const designerOptions = [
    ...s.users.filter((user) => ["designer", "owner", "admin"].includes(user.role)).map((user) => ({ id: user.id, name: user.name, code: getDesignerMasterCode(user) })),
    ...s.personProfiles.filter((profile) => profile.designer_code || String(profile.metadata?.designer_code || "")).map((profile) => ({ id: profile.id, name: profile.name, code: getDesignerMasterCode(profile) })),
  ];
  const initialSupplierId = item.product.supplier_id || supplierOptions[0]?.id || "";
  const initialDesignerId = item.product.designer_id || designerOptions[0]?.id || "";
  const [form, setForm] = useState({
    title: item.product.title,
    locationId: item.currentVersion?.location || item.product.current_location_id || s.locations[0]?.id || "",
    finalRate: "",
    supplierId: initialSupplierId,
    designerId: initialDesignerId,
    category: item.product.category || item.product.product_type || "saree",
    designNumber: item.product.design_number || "",
    pieceSerial: item.product.piece_serial || "",
    overrideCode: "",
    notes: "",
  });
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<ReturnType<typeof s.tagProductVersionFinished> | null>(null);
  const selectedSupplier = supplierOptions.find((party) => party.id === form.supplierId) || null;
  const selectedDesigner = designerOptions.find((designer) => designer.id === form.designerId) || null;
  const supplierCode = item.product.supplier_code || getSupplierMasterCode(selectedSupplier);
  const designerCode = item.product.designer_code || selectedDesigner?.code || "";
  const categoryCode = item.product.category_code || getCategoryMasterCode(form.category, item.product.product_type);
  const suggestedPieceSerial = getNextPieceSerial({
    supplierCode,
    designerCode,
    categoryCode,
    designNumber: form.designNumber,
    existingProductCodes: s.products.map((product) => product.business_product_code || product.barcode_value || product.barcode),
  });
  const effectivePieceSerial = form.pieceSerial || suggestedPieceSerial;
  const codePreview = generateBusinessProductCode({
    namingRule: s.businessNamingRule,
    namingParts: s.businessNamingRule ? businessNamingParts(s.businessNamingRule,{whoId:form.designerId || selectedSupplier?.id,who:s.users.find(user=>user.id===form.designerId)?.name || s.personProfiles.find(person=>person.id===form.designerId)?.name || selectedSupplier?.name || s.businessGroup.name,product:form.category || item.product.category,design:form.designNumber}) : undefined,
    supplierCode,
    designerCode,
    categoryCode,
    designNumber: form.designNumber,
    pieceSerial: effectivePieceSerial,
    manualOverride: form.overrideCode,
    existingProductCodes: s.products.map((product) => product.business_product_code || product.barcode_value || product.barcode),
    currentCode: item.product.business_product_code,
  });
  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setPhoto({ media_url: await fileToDataUrl(file), media_type: mediaTypeFor(file), file_name: file.name, notes: "Final product photo" });
  };
  const submit = () => {
    if (!item.currentVersion || !form.title.trim() || !form.locationId || Number(form.finalRate) <= 0 || !photo || !codePreview.code || codePreview.duplicate) {
      setStatus(codePreview.errors[0] || "Final photo, finished name, location, selling price, and a unique business product code are required.");
      return;
    }
    const created = s.tagProductVersionFinished(item.product.id, item.currentVersion.id, {
      finished_title: form.title,
      location_id: form.locationId,
      final_rate: Number(form.finalRate),
      supplier_id: form.supplierId || null,
      supplier_code: supplierCode,
      designer_id: form.designerId || null,
      designer_code: designerCode,
      category: form.category,
      category_code: categoryCode,
      design_number: form.designNumber,
      piece_serial: effectivePieceSerial,
      business_product_code_override: form.overrideCode || null,
      notes: form.notes,
      photo,
    });
    setResult(created);
    setStatus(created ? "Finished good tagged and ready for catalogue." : "Could not tag finished good.");
  };
  return (
    <FormCard title="Tag Finished Good" onClose={onClose}>
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleFile} />
      <Field label="Finished name"><input className={fieldClass} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Selling price"><input className={fieldClass} type="number" value={form.finalRate} onChange={(event) => setForm({ ...form, finalRate: event.target.value })} /></Field>
        <Field label="Location"><select className={fieldClass} value={form.locationId} onChange={(event) => setForm({ ...form, locationId: event.target.value })}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></Field>
      </div>
      <div className="rounded-2xl bg-sageSoft p-3 ring-1 ring-border/70">
        <p className="text-sm font-semibold text-ink">Business product code</p>
        <p className="mt-1 text-xs font-medium text-ink/55">Autofilled from supplier, designer, category, design number, and piece serial.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Supplier"><select className={fieldClass} value={form.supplierId} onChange={(event) => setForm({ ...form, supplierId: event.target.value })}>{supplierOptions.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name} → {getSupplierMasterCode(supplier)}</option>)}</select></Field>
          <Field label="Designer"><select className={fieldClass} value={form.designerId} onChange={(event) => setForm({ ...form, designerId: event.target.value })}>{designerOptions.map((designer) => <option key={designer.id} value={designer.id}>{designer.name} → {designer.code || "Code pending"}</option>)}</select></Field>
          <Field label="Category"><input className={fieldClass} value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} /></Field>
          <Field label="Design number"><input className={fieldClass} value={form.designNumber} onChange={(event) => setForm({ ...form, designNumber: event.target.value })} placeholder="1042" /></Field>
          <Field label="Piece serial"><input className={fieldClass} value={form.pieceSerial} onChange={(event) => setForm({ ...form, pieceSerial: event.target.value })} placeholder={suggestedPieceSerial} /></Field>
          <Field label="Manual override"><input className={fieldClass} value={form.overrideCode} onChange={(event) => setForm({ ...form, overrideCode: event.target.value })} placeholder="Optional owner override" /></Field>
        </div>
        <div className="mt-3 rounded-xl bg-white p-3 ring-1 ring-border">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink/40">Generated code</p>
          <p className="mt-1 font-mono text-sm font-semibold text-ink">{codePreview.code || "Code incomplete"}</p>
          <p className="mt-1 text-xs font-medium text-ink/55">
            {codePreview.code ? `${supplierCode || "Supplier"}-${designerCode || "Designer"}-${categoryCode || "Category"}-${form.designNumber || "Design"}-${effectivePieceSerial || "Piece"}` : codePreview.errors[0] || "Designer/design number/piece serial are required for final tagging."}
          </p>
        </div>
      </div>
      <Field label="Final photo"><button type="button" onClick={() => fileRef.current?.click()} className={`${fieldClass} text-left`}>{photo?.file_name || "Attach final photo"}</button></Field>
      <Field label="Notes"><textarea className={`${fieldClass} min-h-20 py-3`} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field>
      <button onClick={submit} className="min-h-12 w-full rounded-2xl bg-sage px-4 text-sm font-semibold text-white">Tag Finished Good</button>
      {status && <p className="rounded-2xl bg-sageSoft p-3 text-sm font-semibold text-ink/60">{status}</p>}
      {result && <div className="flex flex-wrap gap-2"><Link href="/sales/catalogue" className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-sage px-4 text-sm font-semibold text-white">Open Catalogue</Link><Link href={`/print/barcode/${result.productId}`} className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-white px-4 text-sm font-semibold text-ink ring-1 ring-border">Print Barcode</Link></div>}
    </FormCard>
  );
}

function TransferAction({ item, onClose }: { item: ProductionSnapshot; onClose: () => void }) {
  const s = useOSStore();
  const [form, setForm] = useState({ toLocationId: s.locations.find((location) => location.id !== (item.currentVersion?.location || item.product.current_location_id))?.id || s.locations[0]?.id || "", quantity: String(item.currentVersion?.available_quantity ?? item.currentVersion?.quantity ?? 1), reason: "Production movement" });
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof s.createGodownTransferEntry>> | null>(null);
  const submit = async () => {
    if (!form.toLocationId || Number(form.quantity) <= 0 || !form.reason.trim()) {
      setStatus("Destination, quantity, and reason are required.");
      return;
    }
    const created = await s.createGodownTransferEntry({ item_code: item.product.id, from_location_id: item.currentVersion?.location || item.product.current_location_id || null, to_location_id: form.toLocationId, quantity: Number(form.quantity), reason: form.reason });
    setResult(created);
    setStatus(created ? "Transfer saved." : "Could not save transfer.");
  };
  return (
    <FormCard title="Transfer" onClose={onClose}>
      <ReadOnlyLine label="From" value={item.locationName} />
      <Field label="To"><select className={fieldClass} value={form.toLocationId} onChange={(event) => setForm({ ...form, toLocationId: event.target.value })}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Quantity"><input className={fieldClass} type="number" value={form.quantity} onChange={(event) => setForm({ ...form, quantity: event.target.value })} /></Field>
        <Field label="Reason"><input className={fieldClass} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} /></Field>
      </div>
      <button onClick={submit} className="min-h-12 w-full rounded-2xl bg-sage px-4 text-sm font-semibold text-white">Confirm Transfer</button>
      {status && <p className="rounded-2xl bg-sageSoft p-3 text-sm font-semibold text-ink/60">{status}</p>}
      {result && <Link href={`/print/godown-transfer/${result.movementId}`} className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-white px-4 text-sm font-semibold text-ink ring-1 ring-border">Print Transfer Slip</Link>}
    </FormCard>
  );
}

function BulkTransferAction({ items, onClose, onDone }: { items: ProductionSnapshot[]; onClose: () => void; onDone: () => void }) {
  const s = useOSStore();
  const [toLocationId, setToLocationId] = useState(s.locations[0]?.id || "");
  const [reason, setReason] = useState("Production movement");
  const [quantities, setQuantities] = useState<Record<string, string>>(() => Object.fromEntries(items.map((item) => [item.product.id, String(item.currentVersion?.available_quantity ?? item.currentVersion?.quantity ?? 1)])));
  const [status, setStatus] = useState("");
  const submit = async () => {
    if (!toLocationId || !reason.trim()) {
      setStatus("Destination and reason are required.");
      return;
    }
    let saved = 0;
    for (const item of items) {
      const quantity = Number(quantities[item.product.id] || 0);
      if (quantity <= 0) continue;
      const result = await s.createGodownTransferEntry({
        item_code: item.product.id,
        from_location_id: item.currentVersion?.location || item.product.current_location_id || null,
        to_location_id: toLocationId,
        quantity,
        reason,
      });
      if (result) saved += 1;
    }
    if (!saved) {
      setStatus("Add a quantity for at least one selected item.");
      return;
    }
    setStatus(`${saved} transfer${saved === 1 ? "" : "s"} saved.`);
    onDone();
  };
  return (
    <FormCard title="Transfer Selected Items" onClose={onClose}>
      <Field label="To"><select className={fieldClass} value={toLocationId} onChange={(event) => setToLocationId(event.target.value)}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></Field>
      <Field label="Reason"><input className={fieldClass} value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
      <div className="grid gap-2">
        {items.map((item) => (
          <label key={item.product.id} className="rounded-2xl bg-sageSoft p-3 text-sm font-semibold text-ink">
            {item.product.title}
            <input className="mt-2 w-full rounded-xl bg-white px-3 py-2 outline-none" type="number" value={quantities[item.product.id] || ""} onChange={(event) => setQuantities((current) => ({ ...current, [item.product.id]: event.target.value }))} />
            <span className="mt-1 block text-xs text-ink/45">{item.locationName} · {item.currentVersion?.unit || "pcs"}</span>
          </label>
        ))}
      </div>
      <button onClick={submit} className="min-h-12 w-full rounded-2xl bg-sage px-4 text-sm font-semibold text-white">Confirm Transfer</button>
      {status && <p className="rounded-2xl bg-sageSoft p-3 text-sm font-semibold text-ink/60">{status}</p>}
    </FormCard>
  );
}

function BulkCorrectionAction({ items, onClose, onDone }: { items: ProductionSnapshot[]; onClose: () => void; onDone: () => void }) {
  const s = useOSStore();
  const [form, setForm] = useState({ issueType: "Quality issue", priority: "medium", correction: "", responsibleId: "" });
  const [status, setStatus] = useState("");
  const submit = () => {
    if (!items.length || !form.issueType || !form.correction.trim()) {
      setStatus("Select at least one item and add the correction needed.");
      return;
    }
    let saved = 0;
    items.forEach((item) => {
      const record = s.logQC(item.product.id, item.activeJob?.id, {
        issue_type: form.issueType,
        severity: form.priority as T.QCRecord["severity"],
        description: form.correction,
        responsible_person_id: form.responsibleId || null,
      });
      if (record) saved += 1;
    });
    if (!saved) {
      setStatus("Could not create correction records.");
      return;
    }
    setStatus(`${saved} correction${saved === 1 ? "" : "s"} created.`);
    onDone();
  };
  return (
    <FormCard title="Create Correction" onClose={onClose}>
      <div className="rounded-2xl bg-sageSoft p-3">
        <p className="text-xs font-semibold uppercase text-ink/35">Selected items</p>
        <p className="mt-1 text-sm font-semibold text-ink">{items.length} product passport{items.length === 1 ? "" : "s"}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Issue type"><select className={fieldClass} value={form.issueType} onChange={(event) => setForm({ ...form, issueType: event.target.value })}>{["Stitching issue", "Embroidery issue", "Dye issue", "Damage", "Missing component", "Wrong measurement", "Quality issue", "Other"].map((issue) => <option key={issue}>{issue}</option>)}</select></Field>
        <Field label="Priority"><select className={fieldClass} value={form.priority} onChange={(event) => setForm({ ...form, priority: event.target.value })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option></select></Field>
        <Field label="Responsible person"><select className={fieldClass} value={form.responsibleId} onChange={(event) => setForm({ ...form, responsibleId: event.target.value })}><option value="">Not assigned</option>{s.parties.filter((party) => ["karigar", "tailor", "dyer", "finisher"].includes(party.party_type)).map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}</select></Field>
      </div>
      <Field label="Correction needed"><textarea className={`${fieldClass} min-h-24 py-3`} value={form.correction} onChange={(event) => setForm({ ...form, correction: event.target.value })} /></Field>
      <button onClick={submit} className="min-h-12 w-full rounded-2xl bg-sage px-4 text-sm font-semibold text-white">Create Correction</button>
      {status && <p className="rounded-2xl bg-sageSoft p-3 text-sm font-semibold text-ink/60">{status}</p>}
    </FormCard>
  );
}

function CorrectionAction({ item, onClose }: { item: ProductionSnapshot; onClose: () => void }) {
  const s = useOSStore();
  const [form, setForm] = useState({ issueType: "Embroidery issue", priority: "medium", correction: "", responsibleId: item.assignedParty?.id || "" });
  const [status, setStatus] = useState("");
  const [qcId, setQcId] = useState("");
  const [issueCorrectionOpen, setIssueCorrectionOpen] = useState(false);
  const submit = () => {
    if (!form.issueType || !form.correction.trim()) {
      setStatus("Issue type and correction needed are required.");
      return;
    }
    const record = s.logQC(item.product.id, item.activeJob?.id, {
      issue_type: form.issueType,
      severity: form.priority as T.QCRecord["severity"],
      description: form.correction,
      responsible_person_id: form.responsibleId || null,
    });
    setQcId(record?.id || "");
    setStatus(record ? "Correction created." : "Could not create correction.");
  };
  return (
    <FormCard title="QC / Correction" onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Issue type"><select className={fieldClass} value={form.issueType} onChange={(event) => setForm({ ...form, issueType: event.target.value })}>{["Stitching issue", "Embroidery issue", "Dye issue", "Damage", "Missing component", "Wrong measurement", "Other"].map((issue) => <option key={issue}>{issue}</option>)}</select></Field>
        <Field label="Priority"><select className={fieldClass} value={form.priority} onChange={(event) => setForm({ ...form, priority: event.target.value })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option></select></Field>
        <Field label="Responsible person"><select className={fieldClass} value={form.responsibleId} onChange={(event) => setForm({ ...form, responsibleId: event.target.value })}><option value="">Not assigned</option>{s.parties.filter((party) => ["karigar", "tailor", "dyer", "finisher"].includes(party.party_type)).map((party) => <option key={party.id} value={party.id}>{party.name}</option>)}</select></Field>
      </div>
      <Field label="Correction needed"><textarea className={`${fieldClass} min-h-24 py-3`} value={form.correction} onChange={(event) => setForm({ ...form, correction: event.target.value })} /></Field>
      <button onClick={submit} className="min-h-12 w-full rounded-2xl bg-sage px-4 text-sm font-semibold text-white">Create Correction</button>
      <button onClick={() => setIssueCorrectionOpen(true)} className="min-h-12 w-full rounded-2xl bg-white px-4 text-sm font-semibold text-ink ring-1 ring-border">Issue Correction Work</button>
      {status && <p className="rounded-2xl bg-sageSoft p-3 text-sm font-semibold text-ink/60">{status}</p>}
      {qcId && <button onClick={() => onClose()} className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-white px-4 text-sm font-semibold text-ink ring-1 ring-border">Done</button>}
      {issueCorrectionOpen && (
        <SharedCreateIssueSlipDrawer
          initialProductPassportIds={[item.product.id]}
          initialProductVersionIds={[item.currentVersion?.id || ""]}
          sourceContext="production"
          onClose={() => setIssueCorrectionOpen(false)}
          defaultJobStage="qc"
          defaultInstructions={form.correction || "Correction work"}
        />
      )}
    </FormCard>
  );
}

function FormCard({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <section className="rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border/70">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-2xl font-semibold text-ink">{title}</h2>
        <button onClick={onClose} className="rounded-full bg-sageSoft px-3 py-2 text-xs font-semibold text-ink/60">Close</button>
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block text-xs font-semibold uppercase text-ink/40">{label}{children}</label>;
}

function ReadOnlyLine({ label, value }: { label: string; value: string }) {
  return <div className="rounded-2xl bg-sageSoft p-3"><p className="text-xs font-semibold uppercase text-ink/35">{label}</p><p className="mt-1 text-sm font-semibold text-ink">{value}</p></div>;
}

function actionLabel(action: ProductionAction) {
  if (action === "issue") return "Add to Issue Slip";
  if (action === "receive") return "Receive Work";
  if (action === "finish") return "Tag Finished Good";
  if (action === "transfer") return "Transfer";
  return "Create Correction";
}

function iconForAction(action: ProductionAction) {
  if (action === "issue") return Send;
  if (action === "receive") return PackageCheck;
  if (action === "finish") return Tags;
  if (action === "transfer") return ArrowRightLeft;
  return AlertTriangle;
}
