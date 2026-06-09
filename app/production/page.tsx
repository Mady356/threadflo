"use client";

import Link from "next/link";
import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRightLeft, Factory, FileText, PackageCheck, Plus, Upload } from "lucide-react";
import { EmptyState } from "@/components/os/EmptyState";
import { ProductJourneyTimeline } from "@/components/os/ProductJourneyTimeline";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { StatusBadge } from "@/components/os/StatusBadge";
import { WorkflowStageColumn } from "@/components/os/WorkflowStageColumn";
import { WorkspaceHeader } from "@/components/os/WorkspaceHeader";
import { daysSince, formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";

const tabs = ["timeline", "issue", "receive", "transfer", "finished", "analysis"] as const;
const stages = ["design", "dyer", "karigar", "tailor", "finishing", "qc", "completed"] as const;
type ProductionTab = typeof tabs[number];
type IssueLineDraft = { itemCode: string; quantity: number; unit: string; rate: number };
type MediaDraft = { media_url: string; media_type: "image" | "video" | "voice" | "pdf" | "document"; file_name?: string | null; notes?: string | null };

const fileToDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

const mediaTypeFor = (file: File): MediaDraft["media_type"] => {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("audio/")) return "voice";
  if (file.type === "application/pdf") return "pdf";
  return "document";
};

export default function ProductionPage() {
  const s = useOSStore();
  const [tab, setTab] = useState<ProductionTab>("timeline");
  const openJobs = s.jobs.filter((j) => !["completed", "cancelled"].includes(j.status));
  const issueFileRef = useRef<HTMLInputElement>(null);
  const receiveSlipRef = useRef<HTMLInputElement>(null);
  const receiveProductRef = useRef<HTMLInputElement>(null);
  const finishedPhotoRef = useRef<HTMLInputElement>(null);
  const firstProduct = s.products[0];
  const firstKarigar = s.parties.find((p) => ["karigar", "tailor", "dyer", "finisher"].includes(p.party_type)) || s.parties[0];
  const firstIssueSlip = s.jobIssueSlips[0];
  const firstLocation = s.locations.find((l) => ["godown", "shop_floor", "display"].includes(l.location_type)) || s.locations[0];
  const [issueForm, setIssueForm] = useState({
    partyId: firstKarigar?.id || "",
    stage: "karigar" as const,
    expectedReturnDate: "",
    instructions: "Embroidery as per khaka. Return with signed slip and product photo.",
    designIntent: "Use medium weight work. Keep border clean for owner review.",
  });
  const [issueLines, setIssueLines] = useState<IssueLineDraft[]>([{ itemCode: firstProduct?.id || "", quantity: 1, unit: "pcs", rate: 0 }]);
  const [issueMedia, setIssueMedia] = useState<MediaDraft[]>([]);
  const [savedIssue, setSavedIssue] = useState<Awaited<ReturnType<typeof s.createJobIssueEntry>> | null>(null);
  const [receiveForm, setReceiveForm] = useState({
    issueSlipId: firstIssueSlip?.id || "",
    outputTitle: "Saree new",
    outputCategory: "saree",
    receivedLocationId: firstLocation?.id || "",
    quantityReceived: 1,
    quantityRejected: 0,
    quotedRate: 4200,
    agreedRate: 3900,
    rateCutReason: "Owner finalized after checking returned slip.",
    qualityStatus: "needs_review",
    notes: "Input material consumed into WIP output. Materials return quantity can be adjusted separately.",
  });
  const [receiveSlipMedia, setReceiveSlipMedia] = useState<MediaDraft | null>(null);
  const [receiveProductMedia, setReceiveProductMedia] = useState<MediaDraft | null>(null);
  const [savedReceive, setSavedReceive] = useState<Awaited<ReturnType<typeof s.createJobReceiveEntry>> | null>(null);
  const [transferForm, setTransferForm] = useState({
    itemCode: firstProduct?.id || "",
    fromLocationId: firstProduct?.current_location_id || "",
    toLocationId: firstLocation?.id || "",
    quantity: 1,
    reason: "Godown transfer",
  });
  const [savedTransfer, setSavedTransfer] = useState<Awaited<ReturnType<typeof s.createGodownTransferEntry>> | null>(null);
  const firstWip = s.products.find((p) => ["wip_received", "in_production", "qc_pending"].includes(p.status)) || firstProduct;
  const [finishedForm, setFinishedForm] = useState({
    sourceProductId: firstWip?.id || "",
    finishedTitle: firstWip?.title || "Finished saree",
    category: firstWip?.category || "saree",
    locationId: firstLocation?.id || "",
    fabricCost: 12000,
    karigarCost: 3900,
    dyeingCost: 0,
    finishingCost: 750,
    overheadCost: 350,
    finalRate: 24500,
    notes: "Owner approved final pricing after cost slip review.",
  });
  const [finishedPhoto, setFinishedPhoto] = useState<MediaDraft | null>(null);
  const [savedFinished, setSavedFinished] = useState<Awaited<ReturnType<typeof s.createFinishedGoodsTagging>> | null>(null);

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("tab") as ProductionTab | null;
    if (value && tabs.includes(value)) setTab(value);
  }, []);

  useEffect(() => {
    if (!receiveForm.issueSlipId && s.jobIssueSlips[0]) setReceiveForm((current) => ({ ...current, issueSlipId: s.jobIssueSlips[0].id }));
  }, [receiveForm.issueSlipId, s.jobIssueSlips]);

  const changeTab = (next: ProductionTab) => {
    setTab(next);
    window.history.replaceState(null, "", `/production?tab=${next}`);
  };

  const productForCode = (code: string) => {
    const value = code.trim().toLowerCase();
    return s.products.find((p) => [p.id, p.barcode, p.palki_sku].some((x) => String(x || "").toLowerCase() === value));
  };
  const selectedIssueSlip = useMemo(() => s.jobIssueSlips.find((slip) => slip.id === receiveForm.issueSlipId || slip.slip_number === receiveForm.issueSlipId), [receiveForm.issueSlipId, s.jobIssueSlips]);
  const selectedTransferProduct = productForCode(transferForm.itemCode);

  const handleIssueFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    const uploads = await Promise.all(files.map(async (file) => ({ media_url: await fileToDataUrl(file), media_type: mediaTypeFor(file), file_name: file.name, notes: `Design intent upload: ${file.name}` })));
    setIssueMedia((current) => [...uploads, ...current]);
    event.target.value = "";
  };
  const handleReceiveFile = async (event: ChangeEvent<HTMLInputElement>, target: "slip" | "product") => {
    const file = event.target.files?.[0];
    if (!file) return;
    const upload = { media_url: await fileToDataUrl(file), media_type: mediaTypeFor(file), file_name: file.name, notes: target === "slip" ? `Returned issue slip: ${file.name}` : `Returned goods photo: ${file.name}` };
    if (target === "slip") setReceiveSlipMedia(upload); else setReceiveProductMedia(upload);
    event.target.value = "";
  };
  const handleFinishedPhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setFinishedPhoto({ media_url: await fileToDataUrl(file), media_type: mediaTypeFor(file), file_name: file.name, notes: `Finished goods photo: ${file.name}` });
    event.target.value = "";
  };

  const postIssue = () => {
    const result = s.createJobIssueEntry({ party_id: issueForm.partyId, stage: issueForm.stage, expected_return_date: issueForm.expectedReturnDate || null, instructions: issueForm.instructions, design_intent: issueForm.designIntent, lines: issueLines.map((line) => ({ item_code: line.itemCode, quantity: line.quantity, unit: line.unit, rate: line.rate })), media: issueMedia });
    setSavedIssue(result);
    if (result) setReceiveForm((current) => ({ ...current, issueSlipId: result.slipId }));
  };
  const postReceive = () => {
    const result = s.createJobReceiveEntry({ issue_slip_id: receiveForm.issueSlipId, output_title: receiveForm.outputTitle, output_category: receiveForm.outputCategory, received_location_id: receiveForm.receivedLocationId, quantity_received: receiveForm.quantityReceived, quantity_rejected: receiveForm.quantityRejected, karigar_quoted_rate: receiveForm.quotedRate, owner_agreed_rate: receiveForm.agreedRate, rate_cut_reason: receiveForm.rateCutReason, quality_status: receiveForm.qualityStatus, notes: receiveForm.notes, returned_slip_media: receiveSlipMedia, returned_product_media: receiveProductMedia });
    setSavedReceive(result);
  };
  const postTransfer = () => setSavedTransfer(s.createGodownTransferEntry({ item_code: transferForm.itemCode, from_location_id: transferForm.fromLocationId || null, to_location_id: transferForm.toLocationId, quantity: transferForm.quantity, reason: transferForm.reason }));
  const postFinished = () => setSavedFinished(s.createFinishedGoodsTagging({ source_product_id: finishedForm.sourceProductId, finished_title: finishedForm.finishedTitle, category: finishedForm.category, location_id: finishedForm.locationId, fabric_cost: finishedForm.fabricCost, karigar_cost: finishedForm.karigarCost, dyeing_cost: finishedForm.dyeingCost, finishing_cost: finishedForm.finishingCost, overhead_cost: finishedForm.overheadCost, final_rate: finishedForm.finalRate, notes: finishedForm.notes, photo: finishedPhoto }));
  const finishedTotalCost = finishedForm.fabricCost + finishedForm.karigarCost + finishedForm.dyeingCost + finishedForm.finishingCost + finishedForm.overheadCost;

  return (
    <div>
      <WorkspaceHeader title="Production" purpose="Making, moving, issuing, receiving, and costing work-in-progress." icon={Factory} metrics={[
        { label: "WIP", value: openJobs.length, tone: "active" },
        { label: "Issue Slips", value: s.jobIssueSlips.length, tone: "warning" },
        { label: "Receives", value: s.jobReceiveRecords.length, tone: "success" },
        { label: "QC Pending", value: s.jobs.filter((j) => j.status === "returned" && !j.quality_status).length, tone: "danger" },
        { label: "Cost Pending", value: s.jobs.filter((j) => j.quoted_rate && !j.agreed_rate).length, tone: "warning" },
      ]} />
      <div className="mb-4 flex flex-wrap gap-2">{tabs.map((x) => <button key={x} onClick={() => changeTab(x)} className={(tab === x ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-ink/10") + " min-h-10 rounded-full px-4 text-sm font-black"}>{x === "timeline" ? "Timeline" : x === "issue" ? "Job Issue" : x === "receive" ? "Job Receive" : x === "transfer" ? "Godown Transfer" : x === "finished" ? "Finished Goods Tagging" : "Analysis"}</button>)}</div>

      {tab === "timeline" && <section className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
        <ProductJourneyTimeline items={["Raw fabric", "Dyer", "Karigar", "Tailor", "Finishing", "QC", "Finished goods", "Retail transfer"].map((label, i) => ({ label, status: i < 2 ? "done" : i === 3 ? "active" : "pending" }))} />
        <div className="mt-5 grid gap-4 xl:grid-cols-3">{stages.map((stage) => { const jobs = s.jobs.filter((j) => stage === "completed" ? j.status === "completed" : j.stage === stage && j.status !== "completed"); return <WorkflowStageColumn key={stage} title={formatStatusLabel(stage === "design" ? "Design/Khaka" : stage)} count={jobs.length}>{jobs.length ? jobs.map((j) => <div key={j.id} className="rounded-xl bg-mist p-3"><StatusBadge value={j.status} /><p className="mt-2 font-black">{s.products.find((p) => p.id === j.product_id)?.title}</p><p className="text-xs text-ink/55">{s.parties.find((p) => p.id === j.assigned_party_id)?.name} · {daysSince(j.created_at)} days</p></div>) : <EmptyState title={`No ${formatStatusLabel(stage)}`} body="This stage is clear." />}</WorkflowStageColumn>; })}</div>
      </section>}

      {tab === "issue" && <section className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-xl font-black">Job Issue Accounting Sheet</h3><p className="mt-1 text-sm text-ink/55">Issue item codes to a worker with rate, design intent, proof, print slip, and board notification.</p></div><QuickActionButton icon={Upload} onClick={() => issueFileRef.current?.click()}>Intent proof</QuickActionButton></div>
          <input ref={issueFileRef} type="file" multiple accept="image/*,video/*,audio/*,.pdf" className="hidden" onChange={handleIssueFiles} />
          <div className="mt-4 grid gap-3 md:grid-cols-4">
            <label className="text-xs font-black uppercase text-ink/45">Worker<select value={issueForm.partyId} onChange={(e) => setIssueForm({ ...issueForm, partyId: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink">{s.parties.filter((p) => ["karigar", "tailor", "dyer", "finisher"].includes(p.party_type)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label className="text-xs font-black uppercase text-ink/45">Work stage<select value={issueForm.stage} onChange={(e) => setIssueForm({ ...issueForm, stage: e.target.value as typeof issueForm.stage })} className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink">{["karigar", "tailor", "dyer", "finishing", "qc"].map((x) => <option key={x} value={x}>{formatStatusLabel(x)}</option>)}</select></label>
            <label className="text-xs font-black uppercase text-ink/45">Expected return<input type="date" value={issueForm.expectedReturnDate} onChange={(e) => setIssueForm({ ...issueForm, expectedReturnDate: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label>
            <label className="text-xs font-black uppercase text-ink/45">Evidence<input readOnly value={`${issueMedia.length} file(s)`} className="mt-1 w-full rounded-md border border-ink/10 bg-mist px-3 py-2 text-sm font-bold" /></label>
          </div>
          <div className="mt-4 overflow-x-auto rounded-xl border border-ink/10"><table className="w-full min-w-[780px] text-left text-sm"><thead className="bg-mist text-xs uppercase text-ink/50"><tr>{["Item code / barcode", "Item", "Qty", "UOM", "Rate", "Location"].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>{issueLines.map((line, index) => { const product = productForCode(line.itemCode); return <tr key={index} className="border-t border-ink/10"><td className="p-2"><input value={line.itemCode} onChange={(e) => setIssueLines((rows) => rows.map((row, i) => i === index ? { ...row, itemCode: e.target.value } : row))} className="w-full rounded-md border border-ink/10 px-2 py-2 font-bold" /></td><td className="p-2 font-black">{product?.title || "Scan/enter code"}</td><td className="p-2"><input type="number" value={line.quantity} onChange={(e) => setIssueLines((rows) => rows.map((row, i) => i === index ? { ...row, quantity: Number(e.target.value) } : row))} className="w-20 rounded-md border border-ink/10 px-2 py-2" /></td><td className="p-2"><input value={line.unit} onChange={(e) => setIssueLines((rows) => rows.map((row, i) => i === index ? { ...row, unit: e.target.value } : row))} className="w-20 rounded-md border border-ink/10 px-2 py-2" /></td><td className="p-2"><input type="number" value={line.rate} onChange={(e) => setIssueLines((rows) => rows.map((row, i) => i === index ? { ...row, rate: Number(e.target.value) } : row))} className="w-28 rounded-md border border-ink/10 px-2 py-2" /></td><td className="p-2 text-ink/60">{s.locations.find((l) => l.id === product?.current_location_id)?.name || "Current"}</td></tr>; })}</tbody></table></div>
          <div className="mt-3 flex flex-wrap gap-2"><QuickActionButton icon={Plus} onClick={() => setIssueLines((rows) => [...rows, { itemCode: "", quantity: 1, unit: "pcs", rate: 0 }])}>Add row</QuickActionButton><QuickActionButton icon={FileText} tone="success" onClick={postIssue}>Post issue slip</QuickActionButton></div>
          <div className="mt-4 grid gap-3 md:grid-cols-2"><label className="text-xs font-black uppercase text-ink/45">Design intent log<textarea value={issueForm.designIntent} onChange={(e) => setIssueForm({ ...issueForm, designIntent: e.target.value })} className="mt-1 min-h-24 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-black uppercase text-ink/45">Instructions on slip<textarea value={issueForm.instructions} onChange={(e) => setIssueForm({ ...issueForm, instructions: e.target.value })} className="mt-1 min-h-24 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label></div>
          {savedIssue && <div className="mt-4 flex flex-wrap gap-2 rounded-2xl bg-mist p-3"><Link href={`/print/job-issue/${savedIssue.slipId}`} className="rounded-md bg-ink px-3 py-2 text-sm font-black text-white">Print issue slip</Link><Link href="/messages" className="rounded-md bg-white px-3 py-2 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Open board</Link></div>}
        </div>
        <aside className="space-y-3 rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><h3 className="font-black">Issue slips</h3>{s.jobIssueSlips.length ? s.jobIssueSlips.map((slip) => <div key={slip.id} className="rounded-xl bg-mist p-3 text-sm"><p className="font-black">{slip.slip_number}</p><p className="text-ink/55">{s.parties.find((p) => p.id === slip.issued_to_party_id)?.name} · {slip.lines?.length || 1} item(s)</p><Link href={`/print/job-issue/${slip.id}`} className="mt-2 inline-block font-black text-ink">Print</Link></div>) : <EmptyState title="No issue slips" body="Post the sheet to create the first slip." />}</aside>
      </section>}

      {tab === "receive" && <section className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-xl font-black">Job Receive Accounting Sheet</h3><p className="mt-1 text-sm text-ink/55">Receive against an issue slip, create WIP identity, capture quoted/agreed rates, and post jobwork cost.</p></div><div className="flex gap-2"><QuickActionButton icon={Upload} onClick={() => receiveSlipRef.current?.click()}>Slip photo</QuickActionButton><QuickActionButton icon={Upload} onClick={() => receiveProductRef.current?.click()}>Goods photo</QuickActionButton></div></div>
          <input ref={receiveSlipRef} type="file" accept="image/*,.pdf" className="hidden" onChange={(e) => handleReceiveFile(e, "slip")} /><input ref={receiveProductRef} type="file" accept="image/*,video/*" className="hidden" onChange={(e) => handleReceiveFile(e, "product")} />
          <div className="mt-4 grid gap-3 md:grid-cols-4"><label className="text-xs font-black uppercase text-ink/45">Issue slip<select value={receiveForm.issueSlipId} onChange={(e) => setReceiveForm({ ...receiveForm, issueSlipId: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink">{s.jobIssueSlips.map((slip) => <option key={slip.id} value={slip.id}>{slip.slip_number}</option>)}</select></label><label className="text-xs font-black uppercase text-ink/45">Received where<select value={receiveForm.receivedLocationId} onChange={(e) => setReceiveForm({ ...receiveForm, receivedLocationId: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink">{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label><label className="text-xs font-black uppercase text-ink/45">Output category<input value={receiveForm.outputCategory} onChange={(e) => setReceiveForm({ ...receiveForm, outputCategory: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-black uppercase text-ink/45">Output name<input value={receiveForm.outputTitle} onChange={(e) => setReceiveForm({ ...receiveForm, outputTitle: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label></div>
          <div className="mt-4 overflow-x-auto rounded-xl border border-ink/10"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-mist text-xs uppercase text-ink/50"><tr>{["Issued item code", "Input material", "Issued qty", "Output entry", "Quoted rate", "Agreed rate", "Rate cut"].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>{(selectedIssueSlip?.lines || []).map((line) => <tr key={line.id} className="border-t border-ink/10"><td className="p-3 font-bold">{line.item_code}</td><td className="p-3">{line.description}</td><td className="p-3">{line.quantity} {line.unit}</td><td className="p-3 font-black">{receiveForm.outputTitle}</td><td className="p-3">Rs {receiveForm.quotedRate.toLocaleString("en-IN")}</td><td className="p-3">Rs {receiveForm.agreedRate.toLocaleString("en-IN")}</td><td className="p-3">Rs {(receiveForm.quotedRate - receiveForm.agreedRate).toLocaleString("en-IN")}</td></tr>)}{!selectedIssueSlip?.lines?.length && <tr><td colSpan={7} className="p-4 text-sm text-ink/55">Post/select a job issue slip to autofill input materials.</td></tr>}</tbody></table></div>
          <div className="mt-4 grid gap-3 md:grid-cols-5"><label className="text-xs font-black uppercase text-ink/45">Qty received<input type="number" value={receiveForm.quantityReceived} onChange={(e) => setReceiveForm({ ...receiveForm, quantityReceived: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-black uppercase text-ink/45">Qty rejected<input type="number" value={receiveForm.quantityRejected} onChange={(e) => setReceiveForm({ ...receiveForm, quantityRejected: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-black uppercase text-ink/45">Quoted rate<input type="number" value={receiveForm.quotedRate} onChange={(e) => setReceiveForm({ ...receiveForm, quotedRate: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-black uppercase text-ink/45">Agreed rate<input type="number" value={receiveForm.agreedRate} onChange={(e) => setReceiveForm({ ...receiveForm, agreedRate: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-black uppercase text-ink/45">Quality<input value={receiveForm.qualityStatus} onChange={(e) => setReceiveForm({ ...receiveForm, qualityStatus: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label></div>
          <div className="mt-4 grid gap-3 md:grid-cols-2"><label className="text-xs font-black uppercase text-ink/45">Rate cut record<textarea value={receiveForm.rateCutReason} onChange={(e) => setReceiveForm({ ...receiveForm, rateCutReason: e.target.value })} className="mt-1 min-h-20 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-black uppercase text-ink/45">Receive notes<textarea value={receiveForm.notes} onChange={(e) => setReceiveForm({ ...receiveForm, notes: e.target.value })} className="mt-1 min-h-20 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label></div>
          <div className="mt-3 flex flex-wrap gap-2"><QuickActionButton icon={PackageCheck} tone="success" onClick={postReceive}>Post receive record</QuickActionButton>{receiveSlipMedia && <span className="rounded-md bg-mist px-3 py-2 text-sm font-black">Slip proof attached</span>}{receiveProductMedia && <span className="rounded-md bg-mist px-3 py-2 text-sm font-black">Goods proof attached</span>}</div>
          {savedReceive && <div className="mt-4 flex flex-wrap gap-2 rounded-2xl bg-mist p-3"><Link href={`/print/job-receive/${savedReceive.receiveId}`} className="rounded-md bg-ink px-3 py-2 text-sm font-black text-white">Print receive record</Link><Link href={`/print/barcode-labels/${savedReceive.outputProductId}`} className="rounded-md bg-white px-3 py-2 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Print WIP barcode</Link><Link href="/messages" className="rounded-md bg-white px-3 py-2 text-sm font-black text-ink shadow-sm ring-1 ring-ink/10">Open board</Link></div>}
        </div>
        <aside className="space-y-3 rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><h3 className="font-black">Receive records</h3>{s.jobReceiveRecords.map((r) => <div key={r.id} className="rounded-xl bg-mist p-3 text-sm"><p className="font-black">{r.output_internal_code || r.id}</p><p className="text-ink/55">Quoted Rs {r.karigar_quoted_rate} · Agreed Rs {r.owner_agreed_rate} · Difference Rs {r.rate_difference}</p><Link href={`/print/job-receive/${r.id}`} className="mt-2 inline-block font-black text-ink">Print</Link></div>)}</aside>
      </section>}

      {tab === "transfer" && <section className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><h3 className="text-xl font-black">Godown Transfer Sheet</h3><p className="mt-1 text-sm text-ink/55">Record item code, current location, destination, quantity, and notify the board.</p><div className="mt-4 grid gap-3 md:grid-cols-5"><label className="text-xs font-black uppercase text-ink/45">Item code<input value={transferForm.itemCode} onChange={(e) => setTransferForm({ ...transferForm, itemCode: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-black uppercase text-ink/45">Current<select value={transferForm.fromLocationId} onChange={(e) => setTransferForm({ ...transferForm, fromLocationId: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink">{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label><label className="text-xs font-black uppercase text-ink/45">Transfer to<select value={transferForm.toLocationId} onChange={(e) => setTransferForm({ ...transferForm, toLocationId: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink">{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label><label className="text-xs font-black uppercase text-ink/45">Qty<input type="number" value={transferForm.quantity} onChange={(e) => setTransferForm({ ...transferForm, quantity: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-black uppercase text-ink/45">Item<input readOnly value={selectedTransferProduct?.title || "Scan code"} className="mt-1 w-full rounded-md border border-ink/10 bg-mist px-3 py-2 text-sm font-bold" /></label></div><label className="mt-4 block text-xs font-black uppercase text-ink/45">Reason<input value={transferForm.reason} onChange={(e) => setTransferForm({ ...transferForm, reason: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><div className="mt-3 flex flex-wrap gap-2"><QuickActionButton icon={ArrowRightLeft} tone="success" onClick={postTransfer}>Post transfer</QuickActionButton>{savedTransfer && <><Link href={`/print/godown-transfer/${savedTransfer.movementId}`} className="rounded-md bg-ink px-3 py-2 text-sm font-black text-white">Print transfer</Link><Link href="/messages" className="rounded-md bg-white px-3 py-2 text-sm font-black text-ink ring-1 ring-ink/10">Open board</Link></>}</div></div>
        <aside className="space-y-3 rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><h3 className="font-black">Transfers</h3>{s.movements.filter((m) => ["transfer","inter_entity_sale"].includes(m.movement_type)).map((m) => <div key={m.id} className="rounded-xl bg-mist p-3 text-sm"><StatusBadge value={m.movement_type} /><p className="mt-2 font-black">{s.products.find((p) => p.id === m.product_id)?.title}</p><p className="text-ink/55">{s.locations.find((l) => l.id === m.from_location_id)?.name || "Source"} to {s.locations.find((l) => l.id === m.to_location_id)?.name || "Destination"}</p><Link href={`/print/godown-transfer/${m.id}`} className="mt-2 inline-block font-black text-ink">Print</Link></div>)}</aside>
      </section>}
      {tab === "finished" && <section className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-xl font-black">Finished Goods Tagging Sheet</h3><p className="mt-1 text-sm text-ink/55">Create final stock entry with cost sheet, owner price, photo, unique code, and barcode label.</p></div><QuickActionButton icon={Upload} onClick={() => finishedPhotoRef.current?.click()}>Photo</QuickActionButton></div>
          <input ref={finishedPhotoRef} type="file" accept="image/*,video/*" className="hidden" onChange={handleFinishedPhoto} />
          <div className="mt-4 grid gap-3 md:grid-cols-4"><label className="text-xs font-black uppercase text-ink/45">Source WIP / product<select value={finishedForm.sourceProductId} onChange={(e) => { const source = s.products.find((p) => p.id === e.target.value); setFinishedForm({ ...finishedForm, sourceProductId: e.target.value, finishedTitle: source?.title || finishedForm.finishedTitle, category: source?.category || finishedForm.category }); }} className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink">{s.products.filter((p) => ["wip_received","in_production","qc_pending","completed","in_stock"].includes(p.status)).map((p) => <option key={p.id} value={p.id}>{p.title} · {p.id}</option>)}</select></label><label className="text-xs font-black uppercase text-ink/45">Finished name<input value={finishedForm.finishedTitle} onChange={(e) => setFinishedForm({ ...finishedForm, finishedTitle: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-black uppercase text-ink/45">Category<input value={finishedForm.category} onChange={(e) => setFinishedForm({ ...finishedForm, category: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-black uppercase text-ink/45">Received location<select value={finishedForm.locationId} onChange={(e) => setFinishedForm({ ...finishedForm, locationId: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink">{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label></div>
          <div className="mt-4 overflow-x-auto rounded-xl border border-ink/10"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-mist text-xs uppercase text-ink/50"><tr>{["Cost head", "Amount", "Notes"].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>{[
            ["Fabric cost", "fabricCost", "Material consumed into this finished product"],
            ["Karigar cost", "karigarCost", "Agreed jobwork amount"],
            ["Dyeing cost", "dyeingCost", "Dyeing / washing / color work"],
            ["Finishing cost", "finishingCost", "Fall, finishing, packing, QC"],
            ["Overhead cost", "overheadCost", "Other allocated costs"],
          ].map(([label, key, note]) => <tr key={key} className="border-t border-ink/10"><td className="p-3 font-black">{label}</td><td className="p-3"><input type="number" value={Number(finishedForm[key as keyof typeof finishedForm])} onChange={(e) => setFinishedForm({ ...finishedForm, [key]: Number(e.target.value) })} className="w-36 rounded-md border border-ink/10 px-3 py-2 font-bold" /></td><td className="p-3 text-ink/55">{note}</td></tr>)}</tbody></table></div>
          <div className="mt-4 grid gap-3 md:grid-cols-4"><label className="text-xs font-black uppercase text-ink/45">Total cost<input readOnly value={`Rs ${finishedTotalCost.toLocaleString("en-IN")}`} className="mt-1 w-full rounded-md border border-ink/10 bg-mist px-3 py-2 text-sm font-black" /></label><label className="text-xs font-black uppercase text-ink/45">Final rate<input type="number" value={finishedForm.finalRate} onChange={(e) => setFinishedForm({ ...finishedForm, finalRate: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-black uppercase text-ink/45">Markup<input readOnly value={`Rs ${(finishedForm.finalRate - finishedTotalCost).toLocaleString("en-IN")}`} className="mt-1 w-full rounded-md border border-ink/10 bg-mist px-3 py-2 text-sm font-black" /></label><label className="text-xs font-black uppercase text-ink/45">Photo<input readOnly value={finishedPhoto?.file_name || "Not attached"} className="mt-1 w-full rounded-md border border-ink/10 bg-mist px-3 py-2 text-sm font-black" /></label></div>
          <label className="mt-4 block text-xs font-black uppercase text-ink/45">Owner pricing notes<textarea value={finishedForm.notes} onChange={(e) => setFinishedForm({ ...finishedForm, notes: e.target.value })} className="mt-1 min-h-20 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label>
          <div className="mt-3 flex flex-wrap gap-2"><QuickActionButton icon={PackageCheck} tone="success" onClick={postFinished}>Create stock entry</QuickActionButton>{savedFinished && <><Link href={`/print/barcode-labels/${savedFinished.productId}`} className="rounded-md bg-ink px-3 py-2 text-sm font-black text-white">Print barcode</Link><Link href={`/products/${savedFinished.productId}`} className="rounded-md bg-white px-3 py-2 text-sm font-black text-ink ring-1 ring-ink/10">Open product</Link></>}</div>
          {savedFinished && <div className="mt-4 rounded-2xl bg-mist p-3 text-sm"><p className="font-black">{savedFinished.internalCode}</p><p className="text-ink/60">Barcode {savedFinished.barcode} · stock unit {savedFinished.stockUnitId} · accounting {savedFinished.accountingId}</p></div>}
        </div>
        <aside className="space-y-3 rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><h3 className="font-black">Tagged finished goods</h3>{s.finishedGoodsTags.length ? s.finishedGoodsTags.map((tag) => { const product = s.products.find((p) => p.id === tag.finished_product_id); return <div key={tag.id} className="rounded-xl bg-mist p-3 text-sm"><p className="font-black">{product?.title || tag.finished_product_id}</p><p className="text-ink/55">Cost Rs {tag.total_cost.toLocaleString("en-IN")} · Rate Rs {tag.final_rate.toLocaleString("en-IN")}</p><Link href={`/print/barcode-labels/${tag.finished_product_id}`} className="mt-2 inline-block font-black text-ink">Print barcode</Link></div>; }) : <EmptyState title="No tagged goods" body="Create a stock entry to assign the final barcode." />}</aside>
      </section>}
      {tab === "analysis" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{["Cost per unit", "Cost by stage", "Karigar quoted vs agreed", "Karigar turnaround time", "Gross margin by product", "Karigar x product map", "Designer x product map", "Fabric x product map"].map((x) => <div key={x} className="rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5"><p className="font-black">{x}</p><p className="mt-2 text-sm text-ink/55">Built from job issue, receive, QC, WIP, and cost events.</p></div>)}</section>}
    </div>
  );
}
