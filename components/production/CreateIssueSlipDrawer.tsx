"use client";

import { businessDaysFromToday, businessToday } from "@/lib/threadflo/business-calendar";
import { useMemo, useRef, useState, ChangeEvent } from "react";
import Link from "next/link";
import { Camera, X } from "lucide-react";
import { formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import type * as T from "@/lib/os-types";
import { getProductDisplayCode } from "@/lib/business-product-codes";

type WorkflowMediaDraft = { media_url: string; media_type: T.ProductMedia["media_type"]; file_name?: string | null; notes?: string | null };
type SourceContext = "purchase" | "production" | "inventory";

const jobStageOptions: T.JobStage[] = ["dyer", "karigar", "tailor", "finishing", "qc"];
const productStageOptions: T.ProductVersionStage[] = ["dyed_fabric", "embroidered_fabric", "stitched_garment", "finished_good", "correction"];
const fieldClass = "mt-1 min-h-10 w-full rounded-xl border border-border bg-white px-3 text-sm font-medium text-ink outline-none focus:border-sage";

const nextStageForUi = (stage: T.JobStage): T.ProductVersionStage => {
  if (stage === "dyer") return "dyed_fabric";
  if (stage === "karigar") return "embroidered_fabric";
  if (stage === "tailor") return "stitched_garment";
  if (stage === "finishing") return "finished_good";
  return "correction";
};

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

export function CreateIssueSlipDrawer({
  initialProductPassportIds,
  initialProductVersionIds,
  sourceContext,
  onClose,
  onSuccess,
  defaultJobStage = "karigar",
  defaultInstructions = "",
}: {
  initialProductPassportIds: string[];
  initialProductVersionIds?: string[];
  sourceContext: SourceContext;
  onClose: () => void;
  onSuccess?: (result: { slipId: string; jobId: string; slipNumber: string; printQueueId: string } | null) => void;
  defaultJobStage?: T.JobStage;
  defaultInstructions?: string;
}) {
  const s = useOSStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const defaultParty = s.parties.find((party) => ["karigar", "tailor", "dyer", "finisher"].includes(party.party_type)) || s.parties[0];
  const initialRows = useMemo(() => initialProductPassportIds
    .map((productId, index) => {
      const product = s.products.find((item) => item.id === productId);
      if (!product) return null;
      const explicitVersionId = initialProductVersionIds?.[index];
      const currentVersion = explicitVersionId
        ? s.productVersions.find((version) => version.id === explicitVersionId) || s.getCurrentProductVersion(product.id)
        : s.getCurrentProductVersion(product.id);
      const unit = s.inventoryUnits.find((item) => item.product_id === product.id);
      const location = s.locations.find((item) => item.id === (currentVersion?.location || product.current_location_id || unit?.location_id));
      const media = s.media.find((item) => item.product_id === product.id && item.media_type === "image" && item.media_url);
      return { product, currentVersion, unit, location, media };
    })
    .filter(Boolean), [initialProductPassportIds, initialProductVersionIds, s]);

  const defaultNextStage = nextStageForUi(defaultJobStage);
  const [lineForms, setLineForms] = useState(() => initialRows.map((row) => {
    const quantity = row!.currentVersion?.available_quantity ?? row!.currentVersion?.quantity ?? row!.unit?.quantity ?? 1;
    return {
      productId: row!.product.id,
      sourceVersionId: row!.currentVersion?.id || "",
      itemName: row!.product.title,
      code: getProductDisplayCode(row!.product),
      stage: row!.currentVersion?.stage || "raw_fabric" as T.ProductVersionStage,
      locationName: row!.location?.name || "Location pending",
      availableQuantity: quantity,
      quantity: String(quantity),
      unit: row!.currentVersion?.unit || row!.unit?.sku?.split("-").at(-1) || "pcs",
      expectedNextStage: defaultNextStage,
      notes: "",
      imageUrl: row!.media?.media_url || row!.currentVersion?.photo_url || null,
    };
  }));
  const [form, setForm] = useState({
    partyId: defaultParty?.id || "",
    stage: defaultJobStage,
    issuedDate: businessToday(),
    expectedReturn: businessDaysFromToday(7),
    instructions: defaultInstructions,
  });
  const [media, setMedia] = useState<WorkflowMediaDraft | null>(null);
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof s.createJobIssueEntry>> | null>(null);

  const updateLine = (productId: string, patch: Partial<(typeof lineForms)[number]>) => {
    setLineForms((current) => current.map((line) => line.productId === productId ? { ...line, ...patch } : line));
  };
  const removeLine = (productId: string) => setLineForms((current) => current.filter((line) => line.productId !== productId));
  const updateWorkType = (stage: T.JobStage) => {
    setForm((current) => ({ ...current, stage }));
    setLineForms((current) => current.map((line) => ({ ...line, expectedNextStage: nextStageForUi(stage) })));
  };
  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setMedia({ media_url: await fileToDataUrl(file), media_type: mediaTypeFor(file), file_name: file.name, notes: "Issue slip reference" });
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
    try {
      const submission = await s.submitOperationalForm<Awaited<ReturnType<typeof s.createJobIssueEntry>>>("job_issue", {
      party_id: form.partyId,
      stage: form.stage,
      source_version_id: lineForms[0]?.sourceVersionId || null,
      expected_next_stage: lineForms[0]?.expectedNextStage || nextStageForUi(form.stage),
      work_type: form.stage,
      expected_return_date: form.expectedReturn,
      instructions: form.instructions || `Issued from ${sourceContext}.`,
      lines: lineForms.map((line) => ({
        item_code: line.productId,
        source_version_id: line.sourceVersionId,
        expected_next_stage: line.expectedNextStage,
        line_notes: line.notes,
        quantity: Number(line.quantity),
        unit: line.unit,
        rate: s.inventoryUnits.find((unit) => unit.product_id === line.productId)?.cost_price || 0,
      })),
      media: media ? [media] : [],
      } as unknown as Record<string, unknown>);
      const created = submission.primaryRecord;
      setResult(created);
      setStatus(created ? `Issue slip created: ${created.slipNumber}.` : "Could not create issue slip.");
      if (created) onSuccess?.(created);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not create issue slip.");
    }
  };

  if (!initialRows.length) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-sage/40 p-4">
      <div className="mx-auto max-w-3xl rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border/70">
        <input ref={fileRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={handleFile} />
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase text-ink/40">Production</p>
            <h2 className="text-2xl font-semibold text-ink">Create Issue Slip</h2>
            <p className="mt-1 text-sm font-medium text-ink/55">{sourceContext === "purchase" ? "Sending purchased items to production." : "Create a multi-item production work slip."}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full bg-sageSoft p-2 text-ink" aria-label="Close"><X size={18} /></button>
        </div>

        <div className="mt-4 space-y-4">
          <section className="rounded-2xl bg-sageSoft p-3">
            <p className="text-xs font-semibold uppercase text-ink/35">Step 1 · Items</p>
            <div className="mt-3 space-y-3">
              {lineForms.map((line) => (
                <article key={line.productId} className="rounded-2xl bg-white p-3 ring-1 ring-border/70">
                  <div className="grid gap-3 sm:grid-cols-[56px_minmax(0,1fr)_auto] sm:items-start">
                    <div className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-xl bg-sageSoft text-xs text-ink/40 ring-1 ring-border/70">
                      {line.imageUrl ? <img src={line.imageUrl} alt={line.itemName} className="h-full w-full object-cover" /> : <Camera size={16} />}
                    </div>
                    <div className="min-w-0">
                      <p className="font-semibold text-ink">{line.itemName}</p>
                      <p className="mt-0.5 text-xs font-medium text-ink/45">{line.code} · {formatStatusLabel(line.stage)} · {line.locationName}</p>
                      <p className="mt-0.5 text-xs font-medium text-ink/45">Available {line.availableQuantity} {line.unit}</p>
                    </div>
                    {lineForms.length > 1 && <button type="button" onClick={() => removeLine(line.productId)} className="rounded-full bg-sageSoft px-3 py-1 text-xs font-semibold text-ink/55">Remove</button>}
                  </div>
                  <div className="mt-3 grid gap-2 sm:grid-cols-4">
                    <label className="text-xs font-semibold uppercase text-ink/40">Quantity<input className={fieldClass} type="number" value={line.quantity} onChange={(event) => updateLine(line.productId, { quantity: event.target.value })} /></label>
                    <label className="text-xs font-semibold uppercase text-ink/40">Unit<input className={fieldClass} value={line.unit} onChange={(event) => updateLine(line.productId, { unit: event.target.value })} /></label>
                    <label className="text-xs font-semibold uppercase text-ink/40 sm:col-span-2">Expected next stage<select className={fieldClass} value={line.expectedNextStage} onChange={(event) => updateLine(line.productId, { expectedNextStage: event.target.value as T.ProductVersionStage })}>{productStageOptions.map((stage) => <option key={stage} value={stage}>{formatStatusLabel(stage)}</option>)}</select></label>
                    <label className="text-xs font-semibold uppercase text-ink/40 sm:col-span-4">Line notes<input className={fieldClass} value={line.notes} onChange={(event) => updateLine(line.productId, { notes: event.target.value })} /></label>
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section className="rounded-2xl bg-sageSoft p-3">
            <p className="text-xs font-semibold uppercase text-ink/35">Step 2 · Assignment</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold uppercase text-ink/40">Assigned person<select className={fieldClass} value={form.partyId} onChange={(event) => setForm({ ...form, partyId: event.target.value })}>{s.parties.filter((party) => ["karigar", "tailor", "dyer", "finisher"].includes(party.party_type)).map((party) => <option key={party.id} value={party.id}>{party.name} · {formatStatusLabel(party.party_type)}</option>)}</select></label>
              <label className="text-xs font-semibold uppercase text-ink/40">Work type<select className={fieldClass} value={form.stage} onChange={(event) => updateWorkType(event.target.value as T.JobStage)}>{jobStageOptions.map((stage) => <option key={stage} value={stage}>{formatStatusLabel(stage)}</option>)}</select></label>
              <label className="text-xs font-semibold uppercase text-ink/40">Issued date<input className={fieldClass} type="date" value={form.issuedDate} onChange={(event) => setForm({ ...form, issuedDate: event.target.value })} /></label>
              <label className="text-xs font-semibold uppercase text-ink/40">Expected return<input className={fieldClass} type="date" value={form.expectedReturn} onChange={(event) => setForm({ ...form, expectedReturn: event.target.value })} /></label>
              <label className="text-xs font-semibold uppercase text-ink/40 sm:col-span-2">Reference / khaka<button type="button" onClick={() => fileRef.current?.click()} className={`${fieldClass} text-left`}>{media?.file_name || "Attach optional reference"}</button></label>
              <label className="text-xs font-semibold uppercase text-ink/40 sm:col-span-2">General instructions<textarea className={`${fieldClass} min-h-20 py-2`} value={form.instructions} onChange={(event) => setForm({ ...form, instructions: event.target.value })} /></label>
            </div>
          </section>

          <section className="rounded-2xl bg-sageSoft p-3">
            <p className="text-xs font-semibold uppercase text-ink/35">Step 3 · Review</p>
            <p className="mt-2 text-sm font-semibold text-ink">{lineForms.length} line item{lineForms.length === 1 ? "" : "s"} · {s.parties.find((party) => party.id === form.partyId)?.name || "Worker"} · {formatStatusLabel(form.stage)} · due {form.expectedReturn}</p>
            {result && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Link href={`/print/job-issue/${result.slipId}`} className="inline-flex min-h-10 items-center rounded-full bg-white px-4 text-sm font-semibold text-ink ring-1 ring-border/70">Print Issue Slip</Link>
                <button type="button" onClick={onClose} className="inline-flex min-h-10 items-center rounded-full bg-sage px-4 text-sm font-semibold text-white">Done</button>
              </div>
            )}
          </section>

          {status && <p className="rounded-2xl bg-sageSoft px-3 py-2 text-sm font-medium text-ink/70">{status}</p>}
          {!result && <button type="button" onClick={submit} className="flex min-h-11 w-full items-center justify-center rounded-full bg-sage px-4 text-sm font-semibold text-white">Create Issue Slip</button>}
        </div>
      </div>
    </div>
  );
}
