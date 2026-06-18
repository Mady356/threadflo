"use client";

import Link from "next/link";
import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, ArrowRight, ArrowRightLeft, Barcode, CheckCircle2, Clock3, Factory, PackageCheck, Search, Send, Tags, Upload } from "lucide-react";
import { EmptyState } from "@/components/os/EmptyState";
import { FilterDropdown } from "@/components/os/FilterDropdown";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { StatusBadge } from "@/components/os/StatusBadge";
import { TextileVisual } from "@/components/TextileVisual";
import { formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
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

const fieldClass = "mt-1 min-h-12 w-full rounded-2xl border border-ink/10 bg-white px-4 text-sm font-bold text-ink outline-none focus:border-seekr";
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
  if (!item.product.barcode && !item.product.palki_sku) missing.push("Item code");
  if (item.invoiceStatus === "Invoice Pending") missing.push("Purchase invoice");
  if (item.openQc || stage === "correction" || /qc|correction/.test(status)) {
    return {
      label: "QC / Correction",
      question: "What is wrong, who fixes it, and is it resolved?",
      tone: "danger",
      primaryAction: "correction",
      secondaryActions: ["issue", "transfer"],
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
      missingRequirements: missing,
    };
  }
  return {
    label: "Production Review",
    question: "What is the next production action for this item?",
    tone: "neutral",
    primaryAction: "issue",
    secondaryActions: ["transfer"],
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

export function ProductionWorkQueue() {
  const s = useOSStore();
  const [filter, setFilter] = useState<ProductionFilter>("all");
  const [query, setQuery] = useState("");
  const snapshots = useMemo(() => getProductionSnapshots(s).filter(isProductionRelevant), [s]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return snapshots
      .filter((item) => matchesFilter(item, filter))
      .filter((item) => !q || [
        item.product.title,
        item.product.id,
        item.product.barcode,
        item.product.palki_sku,
        item.currentVersion?.stage,
        item.locationName,
        item.assignedParty?.name,
        item.supplierName,
      ].some((value) => String(value || "").toLowerCase().includes(q)))
      .sort((a, b) => {
        const aCheckpoint = getProductionCheckpoint(a);
        const bCheckpoint = getProductionCheckpoint(b);
        const rank = (label: string) => label === "Overdue" ? 0 : label === "QC / Correction" ? 1 : label === "In Work" ? 2 : label === "Ready to Finish" ? 3 : label === "Ready to Issue" ? 4 : 5;
        return rank(aCheckpoint.label) - rank(bCheckpoint.label) || new Date(b.currentVersion?.created_at || b.product.updated_at).getTime() - new Date(a.currentVersion?.created_at || a.product.updated_at).getTime();
      });
  }, [filter, query, snapshots]);

  return (
    <div className="space-y-5">
      <section className="rounded-[28px] bg-white p-4 shadow-satva ring-1 ring-ink/8 md:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <label className="flex min-h-14 flex-1 items-center gap-3 rounded-2xl bg-mist px-4">
            <Search size={18} className="text-ink/40" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search passport, stage, worker, barcode..." className="w-full bg-transparent text-sm font-bold outline-none placeholder:text-ink/35" />
          </label>
          <Link href="/inventory" className="inline-flex min-h-14 items-center justify-center rounded-2xl bg-ink px-5 text-sm font-black text-white">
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

      {visible.length ? (
        <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((item) => <ProductionPassportCard key={item.product.id} item={item} checkpoint={getProductionCheckpoint(item)} />)}
        </section>
      ) : (
        <EmptyState title={snapshots.length ? "No items in this view" : "No items in production yet"} action={<Link href="/purchase" className="inline-flex min-h-11 items-center rounded-full bg-ink px-5 text-sm font-black text-white">Add item</Link>} />
      )}
    </div>
  );
}

function ProductionPassportCard({ item, checkpoint }: { item: ProductionSnapshot; checkpoint: ProductionCheckpoint }) {
  const product = item.product;
  const quantity = item.currentVersion?.available_quantity ?? item.currentVersion?.quantity ?? item.unit?.quantity ?? 0;
  const unit = item.currentVersion?.unit || "pcs";
  const primaryHref = checkpoint.primaryAction === "catalogue"
    ? "/sales/catalogue"
    : checkpoint.primaryAction
      ? `/production/passport/${product.id}?action=${checkpoint.primaryAction}`
      : `/production/passport/${product.id}`;
  const primaryLabel = checkpoint.primaryAction === "catalogue" ? "Open in Catalogue" : checkpoint.primaryAction ? actionLabel(checkpoint.primaryAction) : "Open Passport";

  return (
    <article className="overflow-hidden rounded-[28px] bg-white shadow-satva ring-1 ring-ink/8">
      <Link href={`/production/passport/${product.id}`} className="group block">
        <div className="relative aspect-[4/3] overflow-hidden bg-mist">
          <TextileVisual title={product.title} color={textileColor(product)} category={checkpoint.label} />
          <div className="absolute left-3 top-3 flex flex-wrap gap-2">
            <StatusBadge value={checkpoint.label} />
            {item.isOverdue && <StatusBadge value="overdue" />}
          </div>
        </div>
      </Link>
      <div className="space-y-4 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-xl font-black text-ink">{product.title}</h2>
            <p className="mt-1 text-sm font-bold text-ink/45">{product.barcode || product.palki_sku || product.id}</p>
          </div>
          <ArrowRight className="mt-1 shrink-0 text-ink/25" size={20} />
        </div>
        <div className="grid grid-cols-2 gap-2 text-sm font-black text-ink/60">
          <span className="rounded-2xl bg-mist px-3 py-2">{formatStatusLabel(item.currentVersion?.stage || product.status)}</span>
          <span className="rounded-2xl bg-mist px-3 py-2">{item.locationName}</span>
          <span className="rounded-2xl bg-mist px-3 py-2">{quantity} {unit}</span>
          <span className="rounded-2xl bg-mist px-3 py-2">{item.assignedParty?.name || item.supplierName}</span>
        </div>
        {item.activeJob && (
          <div className="rounded-2xl bg-mist p-3 text-sm font-bold text-ink/60">
            {partyStageLabel(item.activeJob.stage)} · Due {item.activeJob.due_date || "not set"} · {item.daysInStage} days
          </div>
        )}
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <Link href={primaryHref} className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-ink px-4 text-sm font-black text-white">{primaryLabel}</Link>
          <Link href={`/production/passport/${product.id}`} className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-mist px-4 text-sm font-black text-ink">Open</Link>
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
  const [action, setAction] = useState<ProductionAction | null>(actionParam);

  useEffect(() => setAction(actionParam), [actionParam]);

  if (!item) {
    return <EmptyState title="Product passport not found" action={<Link href="/production" className="inline-flex min-h-11 items-center rounded-full bg-ink px-5 text-sm font-black text-white">Back to Production</Link>} />;
  }

  const checkpoint = getProductionCheckpoint(item);
  const quantity = item.currentVersion?.available_quantity ?? item.currentVersion?.quantity ?? item.unit?.quantity ?? 0;
  const unit = item.currentVersion?.unit || "pcs";
  const setActionRoute = (next: ProductionAction | null) => {
    setAction(next);
    router.replace(next ? `/production/passport/${item.product.id}?action=${next}` : `/production/passport/${item.product.id}`, { scroll: false });
  };

  return (
    <div className="space-y-5">
      <Link href="/production" className="inline-flex min-h-10 items-center rounded-full bg-white px-4 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Back to Production</Link>

      <section className="grid gap-5 lg:grid-cols-[380px_1fr]">
        <div className="overflow-hidden rounded-[28px] bg-white shadow-satva ring-1 ring-ink/8">
          <div className="relative aspect-[4/5] bg-mist">
            <TextileVisual title={item.product.title} color={textileColor(item.product)} category={formatStatusLabel(item.currentVersion?.stage || item.product.status)} />
          </div>
        </div>
        <div className="rounded-[28px] bg-ink p-5 text-white shadow-satva">
          <StatusBadge value={checkpoint.label} />
          <h1 className="mt-4 text-3xl font-black">{item.product.title}</h1>
          <p className="mt-2 text-sm font-bold text-white/60">{item.product.barcode || item.product.palki_sku || item.product.id}</p>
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
          <JourneyPanel item={item} />
          <ActivityPanel item={item} />
        </div>
        <div className="space-y-5">
          {action ? <ActionPanel item={item} action={action} onClose={() => setActionRoute(null)} /> : <NextActionPrompt productId={item.product.id} checkpoint={checkpoint} />}
        </div>
      </section>
    </div>
  );
}

function IdentityMetric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-2xl bg-white/10 p-3"><p className="text-xs font-black uppercase text-white/45">{label}</p><p className="mt-1 font-black text-white">{value}</p></div>;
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
    <section className="rounded-[28px] bg-white p-5 shadow-satva ring-1 ring-ink/8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <StatusBadge value={checkpoint.label} />
          <h2 className="mt-3 text-2xl font-black text-ink">{checkpoint.question}</h2>
        </div>
        {item.isOverdue && <StatusBadge value="overdue" />}
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {highlights.map(([label, value]) => <div key={label} className="rounded-2xl bg-mist p-3"><p className="text-xs font-black uppercase text-ink/35">{label}</p><p className="mt-1 text-sm font-black text-ink">{value}</p></div>)}
      </div>
      {checkpoint.missingRequirements.length > 0 && <div className="mt-4 rounded-2xl bg-watch/20 p-3 text-sm font-black text-ink">Needs: {checkpoint.missingRequirements.join(", ")}</div>}
    </section>
  );
}

function JourneyPanel({ item }: { item: ProductionSnapshot }) {
  return (
    <section className="rounded-[28px] bg-white p-5 shadow-satva ring-1 ring-ink/8">
      <h2 className="text-2xl font-black text-ink">Journey</h2>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        {item.versions.map((version) => (
          <article key={version.id} className={`rounded-2xl p-4 ring-1 ${version.id === item.currentVersion?.id ? "bg-ink text-white ring-ink" : "bg-mist text-ink ring-ink/5"}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-black">Version {version.version_number} · {formatStatusLabel(version.stage)}</p>
                <p className={`mt-1 text-sm font-bold ${version.id === item.currentVersion?.id ? "text-white/60" : "text-ink/50"}`}>{version.quantity} {version.unit} · {version.created_at.slice(0, 10)}</p>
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
    <section className="rounded-[28px] bg-white p-5 shadow-satva ring-1 ring-ink/8">
      <h2 className="text-2xl font-black text-ink">Activity</h2>
      <div className="mt-4 space-y-3">
        {activities.map((activity) => <div key={activity.id} className="rounded-2xl bg-mist p-3"><p className="font-black text-ink">{activity.label}</p><p className="mt-1 text-sm font-bold text-ink/50">{activity.meta} · {activity.date.slice(0, 10)}</p></div>)}
      </div>
    </section>
  );
}

function NextActionPrompt({ productId, checkpoint }: { productId: string; checkpoint: ProductionCheckpoint }) {
  if (!checkpoint.primaryAction || checkpoint.primaryAction === "catalogue") return null;
  return (
    <section className="rounded-[28px] bg-white p-5 shadow-satva ring-1 ring-ink/8">
      <p className="text-sm font-black uppercase text-ink/35">Next action</p>
      <h2 className="mt-2 text-2xl font-black text-ink">{actionLabel(checkpoint.primaryAction)}</h2>
      <Link href={`/production/passport/${productId}?action=${checkpoint.primaryAction}`} className="mt-4 inline-flex min-h-12 w-full items-center justify-center rounded-2xl bg-ink px-4 text-sm font-black text-white">
        Start
      </Link>
    </section>
  );
}

function ActionPanel({ item, action, onClose }: { item: ProductionSnapshot; action: ProductionAction; onClose: () => void }) {
  if (action === "issue") return <IssueAction item={item} onClose={onClose} />;
  if (action === "receive") return <ReceiveAction item={item} onClose={onClose} />;
  if (action === "finish") return <FinishAction item={item} onClose={onClose} />;
  if (action === "transfer") return <TransferAction item={item} onClose={onClose} />;
  return <CorrectionAction item={item} onClose={onClose} />;
}

function IssueAction({ item, onClose }: { item: ProductionSnapshot; onClose: () => void }) {
  const s = useOSStore();
  const defaultParty = s.parties.find((party) => ["karigar", "tailor", "dyer", "finisher"].includes(party.party_type)) || s.parties[0];
  const [form, setForm] = useState({
    quantity: String(item.currentVersion?.available_quantity ?? item.currentVersion?.quantity ?? 1),
    unit: item.currentVersion?.unit || "pcs",
    partyId: defaultParty?.id || "",
    stage: "karigar" as T.JobStage,
    nextStage: "embroidered_fabric" as T.ProductVersionStage,
    expectedReturn: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
    instructions: "",
  });
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<ReturnType<typeof s.createJobIssueEntry> | null>(null);
  const submit = () => {
    if (!item.currentVersion || !form.partyId || !form.expectedReturn || !form.instructions.trim() || Number(form.quantity) <= 0) {
      setStatus("Item, quantity, party, expected return, and instructions are required.");
      return;
    }
    const created = s.createJobIssueEntry({
      party_id: form.partyId,
      stage: form.stage,
      source_version_id: item.currentVersion.id,
      expected_next_stage: form.nextStage,
      work_type: form.stage,
      expected_return_date: form.expectedReturn,
      instructions: form.instructions,
      lines: [{ item_code: item.product.id, quantity: Number(form.quantity), unit: form.unit, rate: item.unit?.cost_price || 0 }],
    });
    setResult(created);
    setStatus(created ? `Issue slip created: ${created.slipNumber}.` : "Could not create issue slip.");
  };
  return (
    <FormCard title="Issue to Work" onClose={onClose}>
      <ReadOnlyLine label="Item" value={`${item.product.title} · ${formatStatusLabel(item.currentVersion?.stage)}`} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Quantity"><input className={fieldClass} type="number" value={form.quantity} onChange={(event) => setForm({ ...form, quantity: event.target.value })} /></Field>
        <Field label="Unit"><input className={fieldClass} value={form.unit} onChange={(event) => setForm({ ...form, unit: event.target.value })} /></Field>
        <Field label="Person / party"><select className={fieldClass} value={form.partyId} onChange={(event) => setForm({ ...form, partyId: event.target.value })}>{s.parties.filter((party) => ["karigar", "tailor", "dyer", "finisher"].includes(party.party_type)).map((party) => <option key={party.id} value={party.id}>{party.name} · {formatStatusLabel(party.party_type)}</option>)}</select></Field>
        <Field label="Work type"><select className={fieldClass} value={form.stage} onChange={(event) => setForm({ ...form, stage: event.target.value as T.JobStage })}>{jobStageOptions.map((stage) => <option key={stage} value={stage}>{formatStatusLabel(stage)}</option>)}</select></Field>
        <Field label="Expected next stage"><select className={fieldClass} value={form.nextStage} onChange={(event) => setForm({ ...form, nextStage: event.target.value as T.ProductVersionStage })}>{stageOptions.map((stage) => <option key={stage} value={stage}>{formatStatusLabel(stage)}</option>)}</select></Field>
        <Field label="Expected return"><input className={fieldClass} type="date" value={form.expectedReturn} onChange={(event) => setForm({ ...form, expectedReturn: event.target.value })} /></Field>
      </div>
      <Field label="Instructions"><textarea className={`${fieldClass} min-h-24 py-3`} value={form.instructions} onChange={(event) => setForm({ ...form, instructions: event.target.value })} /></Field>
      <button onClick={submit} className="min-h-12 w-full rounded-2xl bg-ink px-4 text-sm font-black text-white">Create Issue Slip</button>
      {status && <p className="rounded-2xl bg-mist p-3 text-sm font-black text-ink/60">{status}</p>}
      {result && <Link href={`/print/job-issue/${result.slipId}`} className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-white px-4 text-sm font-black text-ink ring-1 ring-ink/10">Print Issue Slip</Link>}
    </FormCard>
  );
}

function ReceiveAction({ item, onClose }: { item: ProductionSnapshot; onClose: () => void }) {
  const s = useOSStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<WorkflowMediaDraft | null>(null);
  const [form, setForm] = useState({
    quantityReceived: String(item.activeSlip?.quantity || 1),
    quantityRejected: "0",
    qcStatus: "needs_review",
    quotedRate: "",
    agreedRate: "",
    nextStage: item.activeSlip?.expected_next_stage || "embroidered_fabric" as T.ProductVersionStage,
    locationId: item.currentVersion?.location || item.product.current_location_id || s.locations[0]?.id || "",
    notes: "",
  });
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<ReturnType<typeof s.createJobReceiveEntry> | null>(null);
  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setPhoto({ media_url: await fileToDataUrl(file), media_type: mediaTypeFor(file), file_name: file.name, notes: "Returned product photo" });
  };
  const submit = () => {
    if (!item.activeSlip) {
      setStatus("No active issue slip found for this passport.");
      return;
    }
    if (Number(form.quantityReceived) <= 0 || !form.qcStatus || !form.quotedRate) {
      setStatus("Quantity received, QC status, and quoted rate are required.");
      return;
    }
    const quoted = Number(form.quotedRate);
    const agreed = form.agreedRate ? Number(form.agreedRate) : quoted;
    const created = s.createJobReceiveEntry({
      issue_slip_id: item.activeSlip.id,
      output_title: item.product.title,
      output_category: item.product.category,
      received_location_id: form.locationId,
      quantity_received: Number(form.quantityReceived),
      quantity_rejected: Number(form.quantityRejected || 0),
      karigar_quoted_rate: quoted,
      owner_agreed_rate: agreed,
      rate_cut_reason: quoted !== agreed ? "Owner finalized rate during receive." : null,
      quality_status: form.qcStatus,
      notes: form.notes || `Returned as ${formatStatusLabel(form.nextStage)}.`,
      returned_product_media: photo,
    });
    setResult(created);
    setStatus(created ? "Work received and new version created." : "Could not receive work.");
  };
  return (
    <FormCard title="Receive Work" onClose={onClose}>
      <input ref={fileRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={handleFile} />
      <ReadOnlyLine label="Issue slip" value={item.activeSlip?.slip_number || "No active slip"} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Quantity received"><input className={fieldClass} type="number" value={form.quantityReceived} onChange={(event) => setForm({ ...form, quantityReceived: event.target.value })} /></Field>
        <Field label="Quantity rejected"><input className={fieldClass} type="number" value={form.quantityRejected} onChange={(event) => setForm({ ...form, quantityRejected: event.target.value })} /></Field>
        <Field label="QC status"><select className={fieldClass} value={form.qcStatus} onChange={(event) => setForm({ ...form, qcStatus: event.target.value })}><option value="passed">Passed</option><option value="needs_review">Needs review</option><option value="correction_needed">Correction needed</option></select></Field>
        <Field label="Returned stage"><select className={fieldClass} value={form.nextStage} onChange={(event) => setForm({ ...form, nextStage: event.target.value as T.ProductVersionStage })}>{stageOptions.map((stage) => <option key={stage} value={stage}>{formatStatusLabel(stage)}</option>)}</select></Field>
        <Field label="Quoted rate"><input className={fieldClass} type="number" value={form.quotedRate} onChange={(event) => setForm({ ...form, quotedRate: event.target.value })} /></Field>
        <Field label="Agreed rate"><input className={fieldClass} type="number" value={form.agreedRate} onChange={(event) => setForm({ ...form, agreedRate: event.target.value })} placeholder="Defaults to quoted" /></Field>
        <Field label="Receive location"><select className={fieldClass} value={form.locationId} onChange={(event) => setForm({ ...form, locationId: event.target.value })}>{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></Field>
        <Field label="Photo"><button type="button" onClick={() => fileRef.current?.click()} className={`${fieldClass} text-left`}>{photo?.file_name || "Attach returned photo"}</button></Field>
      </div>
      <Field label="Notes"><textarea className={`${fieldClass} min-h-20 py-3`} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field>
      <button onClick={submit} className="min-h-12 w-full rounded-2xl bg-ink px-4 text-sm font-black text-white">Confirm Receipt</button>
      {status && <p className="rounded-2xl bg-mist p-3 text-sm font-black text-ink/60">{status}</p>}
      {result && <Link href={`/print/job-receive/${result.receiveId}`} className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-white px-4 text-sm font-black text-ink ring-1 ring-ink/10">Print Receive Record</Link>}
    </FormCard>
  );
}

function FinishAction({ item, onClose }: { item: ProductionSnapshot; onClose: () => void }) {
  const s = useOSStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<WorkflowMediaDraft | null>(null);
  const [form, setForm] = useState({ title: item.product.title, locationId: item.currentVersion?.location || item.product.current_location_id || s.locations[0]?.id || "", finalRate: "", notes: "" });
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<ReturnType<typeof s.tagProductVersionFinished> | null>(null);
  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setPhoto({ media_url: await fileToDataUrl(file), media_type: mediaTypeFor(file), file_name: file.name, notes: "Final product photo" });
  };
  const submit = () => {
    if (!item.currentVersion || !form.title.trim() || !form.locationId || Number(form.finalRate) <= 0 || !photo) {
      setStatus("Final photo, finished name, location, and selling price are required.");
      return;
    }
    const created = s.tagProductVersionFinished(item.product.id, item.currentVersion.id, { finished_title: form.title, location_id: form.locationId, final_rate: Number(form.finalRate), notes: form.notes, photo });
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
      <Field label="Final photo"><button type="button" onClick={() => fileRef.current?.click()} className={`${fieldClass} text-left`}>{photo?.file_name || "Attach final photo"}</button></Field>
      <Field label="Notes"><textarea className={`${fieldClass} min-h-20 py-3`} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field>
      <button onClick={submit} className="min-h-12 w-full rounded-2xl bg-ink px-4 text-sm font-black text-white">Tag Finished Good</button>
      {status && <p className="rounded-2xl bg-mist p-3 text-sm font-black text-ink/60">{status}</p>}
      {result && <div className="flex flex-wrap gap-2"><Link href="/sales/catalogue" className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-healthy px-4 text-sm font-black text-white">Open Catalogue</Link><Link href={`/print/barcode-labels/${result.productId}`} className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-white px-4 text-sm font-black text-ink ring-1 ring-ink/10">Print Barcode</Link></div>}
    </FormCard>
  );
}

function TransferAction({ item, onClose }: { item: ProductionSnapshot; onClose: () => void }) {
  const s = useOSStore();
  const [form, setForm] = useState({ toLocationId: s.locations.find((location) => location.id !== (item.currentVersion?.location || item.product.current_location_id))?.id || s.locations[0]?.id || "", quantity: String(item.currentVersion?.available_quantity ?? item.currentVersion?.quantity ?? 1), reason: "Production movement" });
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<ReturnType<typeof s.createGodownTransferEntry> | null>(null);
  const submit = () => {
    if (!form.toLocationId || Number(form.quantity) <= 0 || !form.reason.trim()) {
      setStatus("Destination, quantity, and reason are required.");
      return;
    }
    const created = s.createGodownTransferEntry({ item_code: item.product.id, from_location_id: item.currentVersion?.location || item.product.current_location_id || null, to_location_id: form.toLocationId, quantity: Number(form.quantity), reason: form.reason });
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
      <button onClick={submit} className="min-h-12 w-full rounded-2xl bg-ink px-4 text-sm font-black text-white">Confirm Transfer</button>
      {status && <p className="rounded-2xl bg-mist p-3 text-sm font-black text-ink/60">{status}</p>}
      {result && <Link href={`/print/godown-transfer/${result.movementId}`} className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-white px-4 text-sm font-black text-ink ring-1 ring-ink/10">Print Transfer Slip</Link>}
    </FormCard>
  );
}

function CorrectionAction({ item, onClose }: { item: ProductionSnapshot; onClose: () => void }) {
  const s = useOSStore();
  const [form, setForm] = useState({ issueType: "Embroidery issue", priority: "medium", correction: "", responsibleId: item.assignedParty?.id || "" });
  const [status, setStatus] = useState("");
  const [qcId, setQcId] = useState("");
  const submit = () => {
    if (!form.issueType || !form.correction.trim()) {
      setStatus("Issue type and correction needed are required.");
      return;
    }
    const record = s.logQC(item.product.id, item.activeJob?.id);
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
      <button onClick={submit} className="min-h-12 w-full rounded-2xl bg-ink px-4 text-sm font-black text-white">Create Correction</button>
      {status && <p className="rounded-2xl bg-mist p-3 text-sm font-black text-ink/60">{status}</p>}
      {qcId && <button onClick={() => onClose()} className="inline-flex min-h-11 items-center justify-center rounded-2xl bg-white px-4 text-sm font-black text-ink ring-1 ring-ink/10">Done</button>}
    </FormCard>
  );
}

function FormCard({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <section className="rounded-[28px] bg-white p-5 shadow-satva ring-1 ring-ink/8">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-2xl font-black text-ink">{title}</h2>
        <button onClick={onClose} className="rounded-full bg-mist px-3 py-2 text-xs font-black text-ink/60">Close</button>
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block text-xs font-black uppercase text-ink/40">{label}{children}</label>;
}

function ReadOnlyLine({ label, value }: { label: string; value: string }) {
  return <div className="rounded-2xl bg-mist p-3"><p className="text-xs font-black uppercase text-ink/35">{label}</p><p className="mt-1 text-sm font-black text-ink">{value}</p></div>;
}

function actionLabel(action: ProductionAction) {
  if (action === "issue") return "Issue to Work";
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
