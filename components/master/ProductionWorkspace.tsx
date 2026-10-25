"use client";
import {businessNamingParts} from '@/lib/threadflo/item-naming';

import Link from "next/link";
import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRightLeft, Factory, FileText, PackageCheck, Plus, Upload } from "lucide-react";
import { EmptyState } from "@/components/os/EmptyState";
import { IndustrySheet, SheetBlock, SheetField, SheetTabs, sheetInputClass, sheetSelectClass } from "@/components/os/IndustrySheet";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { StatusBadge } from "@/components/os/StatusBadge";
import { generateBusinessProductCode, getCategoryMasterCode, getDesignerMasterCode, getNextPieceSerial, getProductDisplayCode, getSupplierMasterCode } from "@/lib/business-product-codes";
import { formatStatusLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";
import { filterTabs } from "@/lib/role-access";

const tabs = ["issue", "wip", "receive", "finished", "transfer", "qc", "analysis"] as const;
type ProductionTab = typeof tabs[number];
type IssueLineDraft = { itemCode: string; quantity: number; unit: string; rate: number };
type MediaDraft = { media_url: string; media_type: "image" | "video" | "voice" | "pdf" | "document"; file_name?: string | null; notes?: string | null };
const productionBillingTabs = ["Billing Terms [Ctrl+1]", "Adj Details [Ctrl+2]", "LR / Courier [Ctrl+3]", "Other Details [Ctrl+4]", "Attachment [Ctrl+5]"];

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

const productionRoutes: Record<ProductionTab, string> = {
  issue: "/production/job-issue",
  receive: "/production/job-receive",
  transfer: "/production/godown-transfer",
  finished: "/production/finished-goods-tagging",
  wip: "/production/wip",
  qc: "/production/qc-correction",
  analysis: "/production/analysis",
};

export function ProductionWorkspace({ initialTab = "issue" }: { initialTab?: ProductionTab }) {
  const s = useOSStore();
  const [tab, setTab] = useState<ProductionTab>(initialTab);
  const visibleTabs = filterTabs(s.activeUser.role, "production", tabs) as ProductionTab[];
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
    series: "Main",
    slipPrefix: "SW",
    slipNo: "",
    entryYear: "26-27",
    issueDate: new Date().toISOString().slice(0, 10),
    partyId: firstKarigar?.id || "",
    godownId: firstLocation?.id || "",
    inventoryAccount: "Jobber Stock / WIP",
    openingEntry: false,
    stage: "karigar" as const,
    expectedNextStage: "embroidered_fabric" as const,
    expectedReturnDate: "",
    instructions: "Embroidery as per khaka. Return with signed slip and product photo.",
    designIntent: "Use medium weight work. Keep border clean for owner review.",
    saleOrder: "",
    givenBy: s.activeUser.name,
    packedBy: "",
    checkedBy: "",
  });
  const [issueLines, setIssueLines] = useState<IssueLineDraft[]>([{ itemCode: firstProduct?.id || "", quantity: 1, unit: "pcs", rate: 0 }]);
  const [issueMedia, setIssueMedia] = useState<MediaDraft[]>([]);
  const [savedIssue, setSavedIssue] = useState<Awaited<ReturnType<typeof s.createJobIssueEntry>> | null>(null);
  const [issueStatus, setIssueStatus] = useState("");
  const [receiveForm, setReceiveForm] = useState({
    series: "Main",
    receivePrefix: "SWR",
    receiveNo: "",
    entryYear: "26-27",
    accountingDate: new Date().toISOString().slice(0, 10),
    alternativeDate: new Date().toISOString().slice(0, 10),
    issueSlipId: firstIssueSlip?.id || "",
    godownId: firstLocation?.id || "",
    jobAccount: "Tailoring Charges",
    adjustmentNo: "",
    reverseCharge: false,
    outputTitle: "",
    outputCategory: "",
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
  const [receiveStatus, setReceiveStatus] = useState("");
  const [transferForm, setTransferForm] = useState({
    series: "Main",
    transferPrefix: "GWT",
    transferNo: "",
    entryYear: "26-27",
    transferDate: new Date().toISOString().slice(0, 10),
    itemCode: firstProduct?.id || "",
    fromLocationId: firstProduct?.current_location_id || "",
    toLocationId: firstLocation?.id || "",
    quantity: 1,
    reason: "Godown transfer",
    sender: s.activeUser.name,
    receiver: "",
    gstMode: "GST",
  });
  const [savedTransfer, setSavedTransfer] = useState<Awaited<ReturnType<typeof s.createGodownTransferEntry>> | null>(null);
  const [transferStatus, setTransferStatus] = useState("");
  const firstWip = s.products.find((p) => ["wip_received", "in_production", "qc_pending"].includes(p.status)) || firstProduct;
  const supplierOptions = s.parties.filter((party) => ["supplier", "manufacturer"].includes(party.party_type));
  const designerOptions = s.users.filter((user) => ["designer", "owner", "admin"].includes(user.role));
  const [finishedForm, setFinishedForm] = useState({
    sourceProductId: firstWip?.id || "",
    finishedTitle: firstWip?.title || "",
    category: firstWip?.category || "",
    supplierId: firstWip?.supplier_id || "",
    designerId: "",
    designNumber: firstWip?.design_number || "",
    pieceSerial: firstWip?.piece_serial || "",
    overrideCode: "",
    locationId: firstLocation?.id || "",
    fabricCost: 0,
    karigarCost: 0,
    dyeingCost: 0,
    finishingCost: 0,
    overheadCost: 0,
    finalRate: 0,
    notes: "",
  });
  const [finishedPhoto, setFinishedPhoto] = useState<MediaDraft | null>(null);
  const [savedFinished, setSavedFinished] = useState<Awaited<ReturnType<typeof s.createFinishedGoodsTagging>> | null>(null);
  const [qcJobId, setQcJobId] = useState(openJobs[0]?.id || "");
  const [savedQcId, setSavedQcId] = useState<string | null>(null);
  const [finishedStatus, setFinishedStatus] = useState("");
  const [qcStatus, setQcStatus] = useState("");
  const finishedSource = s.products.find((product) => product.id === finishedForm.sourceProductId) || firstWip || null;
  const finishedSupplier = supplierOptions.find((supplier) => supplier.id === finishedForm.supplierId) || null;
  const finishedDesigner = designerOptions.find((designer) => designer.id === finishedForm.designerId) || null;
  const finishedSupplierCode = finishedSource?.supplier_code || getSupplierMasterCode(finishedSupplier);
  const finishedDesignerCode = finishedSource?.designer_code || getDesignerMasterCode(finishedDesigner);
  const finishedCategoryCode = finishedSource?.category_code || getCategoryMasterCode(finishedForm.category, finishedSource?.product_type);
  const finishedPieceSerial = finishedForm.pieceSerial || getNextPieceSerial({
    supplierCode: finishedSupplierCode,
    designerCode: finishedDesignerCode,
    categoryCode: finishedCategoryCode,
    designNumber: finishedForm.designNumber,
    existingProductCodes: s.products.map((product) => product.business_product_code || product.barcode_value || product.barcode),
  });
  const finishedCodePreview = generateBusinessProductCode({
    namingRule: s.businessNamingRule,
    namingParts: s.businessNamingRule ? businessNamingParts(s.businessNamingRule,{whoId:finishedDesigner?.id || finishedSupplier?.id,who:finishedDesigner?.name || finishedSupplier?.name || s.businessGroup.name,product:finishedForm.category,design:finishedForm.designNumber}) : undefined,
    supplierCode: finishedSupplierCode,
    designerCode: finishedDesignerCode,
    categoryCode: finishedCategoryCode,
    designNumber: finishedForm.designNumber,
    pieceSerial: finishedPieceSerial,
    manualOverride: finishedForm.overrideCode,
    existingProductCodes: s.products.map((product) => product.business_product_code || product.barcode_value || product.barcode),
  });

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("tab") as ProductionTab | null;
    if (value && visibleTabs.includes(value)) setTab(value);
    else if (initialTab && visibleTabs.includes(initialTab)) setTab(initialTab);
    else if (!visibleTabs.includes(tab)) setTab(visibleTabs[0] || "issue");
  }, [s.activeUser.role, initialTab]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const productId = params.get("product") || params.get("product_passport_id");
    const versionId = params.get("version") || params.get("product_version_id");
    if (!productId) return;
    const product = s.products.find((item) => item.id === productId);
    const version = versionId
      ? s.getProductVersions(productId).find((item) => item.id === versionId)
      : s.getCurrentProductVersion(productId);
    if (initialTab === "issue" || tab === "issue") {
      setIssueLines([{
        itemCode: productId,
        quantity: version?.quantity || 1,
        unit: version?.unit || "pcs",
        rate: 0,
      }]);
      if (product?.current_location_id) {
        setIssueForm((current) => ({ ...current, godownId: product.current_location_id || current.godownId }));
      }
    }
    if (initialTab === "transfer" || tab === "transfer") {
      setTransferForm((current) => ({
        ...current,
        itemCode: productId,
        fromLocationId: version?.location || product?.current_location_id || current.fromLocationId,
        quantity: version?.quantity || current.quantity,
      }));
    }
  }, [initialTab, tab, s.products, s.productVersions]);

  useEffect(() => {
    if (initialTab !== "issue") return;
    const params = new URLSearchParams(window.location.search);
    const productId = params.get("product");
    const versionId = params.get("version");
    const product = productId ? s.products.find((item) => item.id === productId) : null;
    const version = versionId ? s.productVersions.find((item) => item.id === versionId) : product ? s.getCurrentProductVersion(product.id) : null;
    if (product) setIssueLines([{ itemCode: product.id, quantity: version?.available_quantity || version?.quantity || 1, unit: version?.unit || "pcs", rate: s.inventoryUnits.find((unit) => unit.product_id === product.id)?.cost_price || 0 }]);
    if (version) setIssueForm((current) => ({ ...current, expectedNextStage: current.expectedNextStage, godownId: version.location || current.godownId }));
  }, [initialTab, s.productVersions, s.products, s.inventoryUnits]);

  useEffect(() => {
    if (initialTab !== "transfer") return;
    const params = new URLSearchParams(window.location.search);
    const productId = params.get("product");
    const product = productId ? s.products.find((item) => item.id === productId) : null;
    if (product) setTransferForm((current) => ({ ...current, itemCode: product.id, fromLocationId: product.current_location_id || current.fromLocationId }));
  }, [initialTab, s.products]);

  useEffect(() => {
    if (initialTab !== "receive") return;
    const params = new URLSearchParams(window.location.search);
    const slipId = params.get("slip");
    if (slipId && s.jobIssueSlips.some((slip) => slip.id === slipId || slip.slip_number === slipId)) {
      setReceiveForm((current) => ({ ...current, issueSlipId: slipId }));
    }
  }, [initialTab, s.jobIssueSlips]);

  useEffect(() => {
    if (!receiveForm.issueSlipId && s.jobIssueSlips[0]) setReceiveForm((current) => ({ ...current, issueSlipId: s.jobIssueSlips[0].id }));
  }, [receiveForm.issueSlipId, s.jobIssueSlips]);

  useEffect(() => {
    if (!qcJobId && openJobs[0]) setQcJobId(openJobs[0].id);
  }, [qcJobId, openJobs]);

  const changeTab = (next: ProductionTab) => {
    setTab(next);
    window.history.pushState(null, "", productionRoutes[next]);
  };

  const productForCode = (code: string) => {
    const value = code.trim().toLowerCase();
    return s.products.find((p) => [p.id, p.barcode, p.palki_sku, p.business_product_code, p.barcode_value, p.supplier_item_code, getProductDisplayCode(p)].some((x) => String(x || "").toLowerCase() === value));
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

  const postIssue = async () => {
    const firstProduct = productForCode(issueLines[0]?.itemCode || "");
    if (!firstProduct) {
      setIssueStatus("Select an existing stored item/version before creating an issue slip.");
      return;
    }
    if (!issueForm.partyId || !issueForm.stage || !issueForm.expectedReturnDate || !issueForm.expectedNextStage || !issueForm.instructions.trim()) {
      setIssueStatus("Party, stage, expected return, next stage, and instructions are required.");
      return;
    }
    if (issueLines.some((line) => !productForCode(line.itemCode) || !Number.isFinite(line.quantity) || line.quantity <= 0 || !line.unit.trim())) {
      setIssueStatus("Every issue row needs an existing item, quantity, and unit.");
      return;
    }
    const sourceVersion = firstProduct ? s.getCurrentProductVersion(firstProduct.id) : null;
    const submission = await s.submitOperationalForm<Awaited<ReturnType<typeof s.createJobIssueEntry>>>("job_issue", { party_id: issueForm.partyId, stage: issueForm.stage, source_version_id: sourceVersion?.id || null, expected_next_stage: issueForm.expectedNextStage, work_type: issueForm.stage, expected_return_date: issueForm.expectedReturnDate || null, instructions: issueForm.instructions, design_intent: issueForm.designIntent, lines: issueLines.map((line) => ({ item_code: line.itemCode, quantity: line.quantity, unit: line.unit, rate: line.rate })), media: issueMedia });
    const result = submission.primaryRecord;
    setSavedIssue(result);
    if (result) {
      setIssueStatus(`Issue slip created: ${result.slipNumber}.`);
      setReceiveForm((current) => ({ ...current, issueSlipId: result.slipId }));
    } else {
      setIssueStatus("Could not create issue slip. Check item codes and try again.");
    }
  };
  const postReceive = async () => {
    if (!receiveForm.issueSlipId || !selectedIssueSlip) {
      setReceiveStatus("Select an existing issue slip before receiving.");
      return;
    }
    if (!Number.isFinite(receiveForm.quantityReceived) || receiveForm.quantityReceived <= 0 || !receiveForm.qualityStatus || !Number.isFinite(receiveForm.quotedRate)) {
      setReceiveStatus("Quantity received, QC status, and quoted rate are required.");
      return;
    }
    const submission = await s.submitOperationalForm<Awaited<ReturnType<typeof s.createJobReceiveEntry>>>("job_receive", { issue_slip_id: receiveForm.issueSlipId, output_title: receiveForm.outputTitle, output_category: receiveForm.outputCategory, received_location_id: receiveForm.receivedLocationId, quantity_received: receiveForm.quantityReceived, quantity_rejected: receiveForm.quantityRejected, karigar_quoted_rate: receiveForm.quotedRate, owner_agreed_rate: receiveForm.agreedRate, rate_cut_reason: receiveForm.rateCutReason, quality_status: receiveForm.qualityStatus, notes: receiveForm.notes, returned_slip_media: receiveSlipMedia, returned_product_media: receiveProductMedia });
    const result = submission.primaryRecord;
    setSavedReceive(result);
    setReceiveStatus(result ? `Receive posted: ${result.receiveId}.` : "Could not post receive. Check issue slip and returned quantity.");
  };
  const postTransfer = async () => {
    if (!productForCode(transferForm.itemCode) || !transferForm.toLocationId || !Number.isFinite(transferForm.quantity) || transferForm.quantity <= 0 || !transferForm.reason.trim()) {
      setTransferStatus("Product, destination, quantity, and reason are required.");
      return;
    }
    const submission = await s.submitOperationalForm<Awaited<ReturnType<typeof s.createGodownTransferEntry>>>("godown_transfer", { item_code: transferForm.itemCode, from_location_id: transferForm.fromLocationId || null, to_location_id: transferForm.toLocationId, quantity: transferForm.quantity, reason: transferForm.reason });
    const result = submission.primaryRecord;
    setSavedTransfer(result);
    setTransferStatus(result ? `Transfer saved: ${result.movementId}.` : "Could not save transfer.");
  };
  const postFinished = () => {
    if (!finishedForm.sourceProductId || !finishedForm.finishedTitle.trim() || !finishedForm.locationId || !Number.isFinite(finishedForm.finalRate) || finishedForm.finalRate <= 0 || !finishedCodePreview.code || finishedCodePreview.duplicate) {
      setFinishedStatus(finishedCodePreview.errors[0] || "Source item, finished name, location, selling price, and a unique business code are required.");
      return;
    }
    const result = s.createFinishedGoodsTagging({
      source_product_id: finishedForm.sourceProductId,
      finished_title: finishedForm.finishedTitle,
      category: finishedForm.category,
      location_id: finishedForm.locationId,
      fabric_cost: finishedForm.fabricCost,
      karigar_cost: finishedForm.karigarCost,
      dyeing_cost: finishedForm.dyeingCost,
      finishing_cost: finishedForm.finishingCost,
      overhead_cost: finishedForm.overheadCost,
      final_rate: finishedForm.finalRate,
      supplier_id: finishedForm.supplierId,
      supplier_code: finishedSupplierCode,
      designer_id: finishedForm.designerId,
      designer_code: finishedDesignerCode,
      category_code: finishedCategoryCode,
      design_number: finishedForm.designNumber,
      piece_serial: finishedPieceSerial,
      business_product_code_override: finishedForm.overrideCode || null,
      notes: finishedForm.notes,
      photo: finishedPhoto,
    });
    setSavedFinished(result);
    setFinishedStatus(result ? `Finished good tagged: ${result.businessProductCode}.` : "Could not tag finished good.");
  };
  const postCorrection = async () => {
    const job = s.jobs.find((item) => item.id === qcJobId) || openJobs[0];
    const product = job ? s.products.find((item) => item.id === job.product_id) : s.products[0];
    if (!product) {
      setQcStatus("Select a product/job before creating correction.");
      return;
    }
    const submission = await s.submitOperationalForm<ReturnType<typeof s.logQC>>("qc_check", { product_id: product.id, job_id: job?.id || "unassigned", issue_type: "correction", description: "Correction created from QC form." });
    const record = submission.primaryRecord;
    if (record) {
      setSavedQcId(record.id);
      setQcStatus(`Correction saved: ${record.id}.`);
    }
  };
  const finishedTotalCost = finishedForm.fabricCost + finishedForm.karigarCost + finishedForm.dyeingCost + finishedForm.finishingCost + finishedForm.overheadCost;
  const tabTitle = tab === "issue" ? "Job Issue" : tab === "receive" ? "Job Receive" : tab === "transfer" ? "Godown Transfer" : tab === "finished" ? "Finished Goods Tagging" : tab === "wip" ? "WIP" : tab === "qc" ? "QC / Correction" : "Analysis";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-4xl text-ink">{tabTitle}</h1>
        <Link href="/production" className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-ink shadow-sm ring-1 ring-border">Production</Link>
      </div>

      {tab === "issue" && <section className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <IndustrySheet title="Job Issue" actions={<QuickActionButton icon={Upload} onClick={() => issueFileRef.current?.click()}>Photo</QuickActionButton>}>
          <input ref={issueFileRef} type="file" multiple accept="image/*,video/*,audio/*,.pdf" className="hidden" onChange={handleIssueFiles} />
          <SheetBlock>
            <div className="grid gap-3 md:grid-cols-4 xl:grid-cols-6">
              <SheetField label="Series"><input className={sheetInputClass} value={issueForm.series} onChange={(e) => setIssueForm({ ...issueForm, series: e.target.value })} /></SheetField>
              <SheetField label="No"><div className="grid grid-cols-[0.8fr_1fr_0.8fr] gap-1"><input className={sheetInputClass} value={issueForm.slipPrefix} onChange={(e) => setIssueForm({ ...issueForm, slipPrefix: e.target.value })} /><input className={sheetInputClass} value={issueForm.slipNo} onChange={(e) => setIssueForm({ ...issueForm, slipNo: e.target.value })} /><input className={sheetInputClass} value={issueForm.entryYear} onChange={(e) => setIssueForm({ ...issueForm, entryYear: e.target.value })} /></div></SheetField>
              <SheetField label="Date"><input type="date" value={issueForm.issueDate} onChange={(e) => setIssueForm({ ...issueForm, issueDate: e.target.value })} className={sheetInputClass} /></SheetField>
              <SheetField label="Jobber"><select value={issueForm.partyId} onChange={(e) => setIssueForm({ ...issueForm, partyId: e.target.value })} className={sheetSelectClass}>{s.parties.filter((p) => ["karigar", "tailor", "dyer", "finisher"].includes(p.party_type)).map((p) => <option key={p.id} value={p.id}>{p.name} · {formatStatusLabel(p.party_type)}</option>)}</select></SheetField>
              <SheetField label="Godown"><select value={issueForm.godownId} onChange={(e) => setIssueForm({ ...issueForm, godownId: e.target.value })} className={sheetSelectClass}>{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></SheetField>
              <SheetField label="Inventory A/c"><input value={issueForm.inventoryAccount} onChange={(e) => setIssueForm({ ...issueForm, inventoryAccount: e.target.value })} className={sheetInputClass} /></SheetField>
              <SheetField label="Stage"><select value={issueForm.stage} onChange={(e) => setIssueForm({ ...issueForm, stage: e.target.value as typeof issueForm.stage })} className={sheetSelectClass}>{["karigar", "tailor", "dyer", "finishing", "qc"].map((x) => <option key={x} value={x}>{formatStatusLabel(x)}</option>)}</select></SheetField>
              <SheetField label="Next Stage"><select value={issueForm.expectedNextStage} onChange={(e) => setIssueForm({ ...issueForm, expectedNextStage: e.target.value as typeof issueForm.expectedNextStage })} className={sheetSelectClass}>{["dyed_fabric", "embroidered_fabric", "stitched_garment", "finished_good", "correction"].map((x) => <option key={x} value={x}>{formatStatusLabel(x)}</option>)}</select></SheetField>
              <SheetField label="Expected Return"><input type="date" value={issueForm.expectedReturnDate} onChange={(e) => setIssueForm({ ...issueForm, expectedReturnDate: e.target.value })} className={sheetInputClass} /></SheetField>
              <SheetField label="Opening Entry"><select value={issueForm.openingEntry ? "yes" : "no"} onChange={(e) => setIssueForm({ ...issueForm, openingEntry: e.target.value === "yes" })} className={sheetSelectClass}><option value="no">No stock effect</option><option value="yes">Opening entry</option></select></SheetField>
              <SheetField label="Evidence"><input readOnly value={`${issueMedia.length} file(s)`} className={`${sheetInputClass} bg-sageSoft`} /></SheetField>
            </div>
          </SheetBlock>
          <div className="mt-4 overflow-x-auto rounded-xl border border-ink/10"><table className="w-full min-w-[1180px] text-left text-sm"><thead className="bg-sageSoft text-xs uppercase text-ink/50"><tr>{["Type", "Mtrl", "Barcode", "Item", "Category", "Design / Job", "Qty", "Unit", "Job Rate", "Cost Rate", "Dlv Days", "Note"].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>{issueLines.map((line, index) => { const product = productForCode(line.itemCode); return <tr key={index} className="border-t border-ink/10"><td className="p-2 font-bold">New</td><td className="p-2 font-bold">S</td><td className="p-2"><input value={line.itemCode} onChange={(e) => setIssueLines((rows) => rows.map((row, i) => i === index ? { ...row, itemCode: e.target.value } : row))} className="w-36 rounded-md border border-ink/10 px-2 py-2 font-bold" /></td><td className="p-2 font-semibold">{product?.title || "Scan/enter code"}</td><td className="p-2">{product?.category || "-"}</td><td className="p-2">{issueForm.stage}</td><td className="p-2"><input type="number" value={line.quantity} onChange={(e) => setIssueLines((rows) => rows.map((row, i) => i === index ? { ...row, quantity: Number(e.target.value) } : row))} className="w-20 rounded-md border border-ink/10 px-2 py-2" /></td><td className="p-2"><input value={line.unit} onChange={(e) => setIssueLines((rows) => rows.map((row, i) => i === index ? { ...row, unit: e.target.value } : row))} className="w-20 rounded-md border border-ink/10 px-2 py-2" /></td><td className="p-2"><input type="number" value={line.rate} onChange={(e) => setIssueLines((rows) => rows.map((row, i) => i === index ? { ...row, rate: Number(e.target.value) } : row))} className="w-28 rounded-md border border-ink/10 px-2 py-2" /></td><td className="p-2">{s.inventoryUnits.find((u) => u.product_id === product?.id)?.cost_price || 0}</td><td className="p-2">{issueForm.expectedReturnDate ? Math.max(0, Math.ceil((new Date(issueForm.expectedReturnDate).getTime() - new Date(issueForm.issueDate).getTime()) / 86400000)) : 0}</td><td className="p-2 text-ink/60">{s.locations.find((l) => l.id === product?.current_location_id)?.name || "Current"}</td></tr>; })}</tbody></table></div>
          <div className="mt-3 flex flex-wrap gap-2"><QuickActionButton icon={Plus} onClick={() => setIssueLines((rows) => [...rows, { itemCode: "", quantity: 1, unit: "pcs", rate: 0 }])}>Add row</QuickActionButton><QuickActionButton icon={FileText} tone="success" onClick={postIssue}>Post issue slip</QuickActionButton></div>
          <div className="mt-4 grid gap-3 md:grid-cols-2"><label className="text-xs font-semibold uppercase text-ink/45">Design intent log<textarea value={issueForm.designIntent} onChange={(e) => setIssueForm({ ...issueForm, designIntent: e.target.value })} className="mt-1 min-h-24 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-semibold uppercase text-ink/45">Instructions on slip<textarea value={issueForm.instructions} onChange={(e) => setIssueForm({ ...issueForm, instructions: e.target.value })} className="mt-1 min-h-24 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label></div>
          <SheetBlock className="mt-3">
            <div className="grid gap-3 md:grid-cols-4">
              <SheetField label="Sale Order"><input className={sheetInputClass} value={issueForm.saleOrder} onChange={(e) => setIssueForm({ ...issueForm, saleOrder: e.target.value })} /></SheetField>
              <SheetField label="Given By / Sales Person"><input className={sheetInputClass} value={issueForm.givenBy} onChange={(e) => setIssueForm({ ...issueForm, givenBy: e.target.value })} /></SheetField>
              <SheetField label="Packed By"><input className={sheetInputClass} value={issueForm.packedBy} onChange={(e) => setIssueForm({ ...issueForm, packedBy: e.target.value })} /></SheetField>
              <SheetField label="Checked By"><input className={sheetInputClass} value={issueForm.checkedBy} onChange={(e) => setIssueForm({ ...issueForm, checkedBy: e.target.value })} /></SheetField>
            </div>
          </SheetBlock>
          <div className="mt-3"><SheetTabs tabs={productionBillingTabs} /></div>
          {issueStatus && <p className="mt-3 rounded-2xl bg-sageSoft p-3 text-sm font-semibold text-ink/60">{issueStatus}</p>}
          {savedIssue && <div className="mt-4 flex flex-wrap gap-2 rounded-2xl bg-sageSoft p-3"><Link href={`/print/job-issue/${savedIssue.slipId}`} className="rounded-md bg-sage px-3 py-2 text-sm font-semibold text-white">Print issue slip</Link></div>}
        </IndustrySheet>
        <aside className="space-y-3 rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border"><h3 className="font-semibold">Issue slips</h3>{s.jobIssueSlips.length ? s.jobIssueSlips.map((slip) => <div key={slip.id} className="rounded-xl bg-sageSoft p-3 text-sm"><p className="font-semibold">{slip.slip_number}</p><p className="text-ink/55">{s.parties.find((p) => p.id === slip.issued_to_party_id)?.name} · {slip.lines?.length || 1} item(s)</p><Link href={`/print/job-issue/${slip.id}`} className="mt-2 inline-block font-semibold text-ink">Print</Link></div>) : <EmptyState title="No issue slips" body="Post the sheet to create the first slip." />}</aside>
      </section>}

      {tab === "receive" && <section className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <IndustrySheet title="Jobber Receive" actions={<><QuickActionButton icon={Upload} onClick={() => receiveSlipRef.current?.click()}>Slip photo</QuickActionButton><QuickActionButton icon={Upload} onClick={() => receiveProductRef.current?.click()}>Goods photo</QuickActionButton></>}>
          <input ref={receiveSlipRef} type="file" accept="image/*,.pdf" className="hidden" onChange={(e) => handleReceiveFile(e, "slip")} /><input ref={receiveProductRef} type="file" accept="image/*,video/*" className="hidden" onChange={(e) => handleReceiveFile(e, "product")} />
          <SheetBlock>
            <div className="grid gap-3 md:grid-cols-4 xl:grid-cols-6">
              <SheetField label="Series"><input className={sheetInputClass} value={receiveForm.series} onChange={(e) => setReceiveForm({ ...receiveForm, series: e.target.value })} /></SheetField>
              <SheetField label="No"><div className="grid grid-cols-[0.8fr_1fr_0.8fr] gap-1"><input className={sheetInputClass} value={receiveForm.receivePrefix} onChange={(e) => setReceiveForm({ ...receiveForm, receivePrefix: e.target.value })} /><input className={sheetInputClass} value={receiveForm.receiveNo} onChange={(e) => setReceiveForm({ ...receiveForm, receiveNo: e.target.value })} /><input className={sheetInputClass} value={receiveForm.entryYear} onChange={(e) => setReceiveForm({ ...receiveForm, entryYear: e.target.value })} /></div></SheetField>
              <SheetField label="Accounting Dt"><input type="date" value={receiveForm.accountingDate} onChange={(e) => setReceiveForm({ ...receiveForm, accountingDate: e.target.value })} className={sheetInputClass} /></SheetField>
              <SheetField label="Alternative Dt"><input type="date" value={receiveForm.alternativeDate} onChange={(e) => setReceiveForm({ ...receiveForm, alternativeDate: e.target.value })} className={sheetInputClass} /></SheetField>
              <SheetField label="Issue Slip"><select value={receiveForm.issueSlipId} onChange={(e) => setReceiveForm({ ...receiveForm, issueSlipId: e.target.value })} className={sheetSelectClass}>{s.jobIssueSlips.map((slip) => <option key={slip.id} value={slip.id}>{slip.slip_number}</option>)}</select></SheetField>
              <SheetField label="Jobber"><input readOnly className={`${sheetInputClass} bg-sageSoft`} value={s.parties.find((party) => party.id === s.jobs.find((job) => job.id === selectedIssueSlip?.job_id)?.assigned_party_id)?.name || "Jobber"} /></SheetField>
              <SheetField label="Godown"><select value={receiveForm.godownId} onChange={(e) => setReceiveForm({ ...receiveForm, godownId: e.target.value, receivedLocationId: e.target.value })} className={sheetSelectClass}>{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></SheetField>
              <SheetField label="Job A/c"><input value={receiveForm.jobAccount} onChange={(e) => setReceiveForm({ ...receiveForm, jobAccount: e.target.value })} className={sheetInputClass} /></SheetField>
              <SheetField label="Adj No."><input value={receiveForm.adjustmentNo} onChange={(e) => setReceiveForm({ ...receiveForm, adjustmentNo: e.target.value })} className={sheetInputClass} /></SheetField>
              <SheetField label="Output Category"><input value={receiveForm.outputCategory} onChange={(e) => setReceiveForm({ ...receiveForm, outputCategory: e.target.value })} className={sheetInputClass} /></SheetField>
              <SheetField label="Output Item"><input value={receiveForm.outputTitle} onChange={(e) => setReceiveForm({ ...receiveForm, outputTitle: e.target.value })} className={sheetInputClass} /></SheetField>
              <SheetField label="Reverse Charge"><select value={receiveForm.reverseCharge ? "yes" : "no"} onChange={(e) => setReceiveForm({ ...receiveForm, reverseCharge: e.target.value === "yes" })} className={sheetSelectClass}><option value="no">Not applicable</option><option value="yes">Applicable</option></select></SheetField>
            </div>
          </SheetBlock>
          <div className="mt-4 overflow-x-auto rounded-xl border border-ink/10"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-sageSoft text-xs uppercase text-ink/50"><tr>{["Issued item code", "Input material", "Issued qty", "Output entry", "Quoted rate", "Agreed rate", "Rate cut"].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>{(selectedIssueSlip?.lines || []).map((line) => <tr key={line.id} className="border-t border-ink/10"><td className="p-3 font-bold">{line.item_code}</td><td className="p-3">{line.description}</td><td className="p-3">{line.quantity} {line.unit}</td><td className="p-3 font-semibold">{receiveForm.outputTitle}</td><td className="p-3">Rs {receiveForm.quotedRate.toLocaleString("en-IN")}</td><td className="p-3">Rs {receiveForm.agreedRate.toLocaleString("en-IN")}</td><td className="p-3">Rs {(receiveForm.quotedRate - receiveForm.agreedRate).toLocaleString("en-IN")}</td></tr>)}{!selectedIssueSlip?.lines?.length && <tr><td colSpan={7} className="p-4 text-sm text-ink/55">Post/select a job issue slip to autofill input materials.</td></tr>}</tbody></table></div>
          <div className="mt-4 grid gap-3 md:grid-cols-5"><label className="text-xs font-semibold uppercase text-ink/45">Qty received<input type="number" value={receiveForm.quantityReceived} onChange={(e) => setReceiveForm({ ...receiveForm, quantityReceived: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-semibold uppercase text-ink/45">Qty rejected<input type="number" value={receiveForm.quantityRejected} onChange={(e) => setReceiveForm({ ...receiveForm, quantityRejected: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-semibold uppercase text-ink/45">Quoted rate<input type="number" value={receiveForm.quotedRate} onChange={(e) => setReceiveForm({ ...receiveForm, quotedRate: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-semibold uppercase text-ink/45">Agreed rate<input type="number" value={receiveForm.agreedRate} onChange={(e) => setReceiveForm({ ...receiveForm, agreedRate: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-semibold uppercase text-ink/45">Quality<input value={receiveForm.qualityStatus} onChange={(e) => setReceiveForm({ ...receiveForm, qualityStatus: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label></div>
          <div className="mt-4 grid gap-3 md:grid-cols-2"><label className="text-xs font-semibold uppercase text-ink/45">Rate cut record<textarea value={receiveForm.rateCutReason} onChange={(e) => setReceiveForm({ ...receiveForm, rateCutReason: e.target.value })} className="mt-1 min-h-20 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-semibold uppercase text-ink/45">Receive notes<textarea value={receiveForm.notes} onChange={(e) => setReceiveForm({ ...receiveForm, notes: e.target.value })} className="mt-1 min-h-20 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label></div>
          <div className="mt-3"><SheetTabs tabs={productionBillingTabs} /></div>
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            <div className="rounded-xl bg-sageSoft p-3"><p className="text-xs font-semibold uppercase text-ink/45">Taxable Amount</p><p className="font-semibold">Rs {receiveForm.agreedRate.toLocaleString("en-IN")}</p></div>
            <div className="rounded-xl bg-sageSoft p-3"><p className="text-xs font-semibold uppercase text-ink/45">E-Waybill Valuation</p><p className="font-semibold">Rs {(receiveForm.agreedRate * receiveForm.quantityReceived).toLocaleString("en-IN")}</p></div>
            <div className="rounded-xl bg-sage p-3 text-white"><p className="text-xs font-semibold uppercase text-white/55">Net Amt</p><p className="font-semibold">Rs {receiveForm.agreedRate.toLocaleString("en-IN")}</p></div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2"><QuickActionButton icon={PackageCheck} tone="success" onClick={postReceive}>Post receive record</QuickActionButton>{receiveSlipMedia && <span className="rounded-md bg-sageSoft px-3 py-2 text-sm font-semibold">Slip proof attached</span>}{receiveProductMedia && <span className="rounded-md bg-sageSoft px-3 py-2 text-sm font-semibold">Goods proof attached</span>}</div>
          {receiveStatus && <p className="mt-3 rounded-2xl bg-sageSoft p-3 text-sm font-semibold text-ink/60">{receiveStatus}</p>}
          {savedReceive && <div className="mt-4 flex flex-wrap gap-2 rounded-2xl bg-sageSoft p-3"><Link href={`/print/job-receive/${savedReceive.receiveId}`} className="rounded-md bg-sage px-3 py-2 text-sm font-semibold text-white">Print receive record</Link><Link href={`/print/barcode/${savedReceive.outputProductId}`} className="rounded-md bg-white px-3 py-2 text-sm font-semibold text-ink shadow-sm ring-1 ring-border">Print WIP barcode</Link></div>}
        </IndustrySheet>
        <aside className="space-y-3 rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border"><h3 className="font-semibold">Receive records</h3>{s.jobReceiveRecords.map((r) => <div key={r.id} className="rounded-xl bg-sageSoft p-3 text-sm"><p className="font-semibold">{r.output_internal_code || r.id}</p><p className="text-ink/55">Quoted Rs {r.karigar_quoted_rate} · Agreed Rs {r.owner_agreed_rate} · Difference Rs {r.rate_difference}</p><Link href={`/print/job-receive/${r.id}`} className="mt-2 inline-block font-semibold text-ink">Print</Link></div>)}</aside>
      </section>}

      {tab === "transfer" && <section className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <IndustrySheet title="Godown Transfer">
          <SheetBlock>
            <div className="grid gap-3 md:grid-cols-4 xl:grid-cols-6">
              <SheetField label="Series"><input value={transferForm.series} onChange={(e) => setTransferForm({ ...transferForm, series: e.target.value })} className={sheetInputClass} /></SheetField>
              <SheetField label="No"><div className="grid grid-cols-[0.8fr_1fr_0.8fr] gap-1"><input value={transferForm.transferPrefix} onChange={(e) => setTransferForm({ ...transferForm, transferPrefix: e.target.value })} className={sheetInputClass} /><input value={transferForm.transferNo} onChange={(e) => setTransferForm({ ...transferForm, transferNo: e.target.value })} className={sheetInputClass} /><input value={transferForm.entryYear} onChange={(e) => setTransferForm({ ...transferForm, entryYear: e.target.value })} className={sheetInputClass} /></div></SheetField>
              <SheetField label="Date"><input type="date" value={transferForm.transferDate} onChange={(e) => setTransferForm({ ...transferForm, transferDate: e.target.value })} className={sheetInputClass} /></SheetField>
              <SheetField label="Source Godown"><select value={transferForm.fromLocationId} onChange={(e) => setTransferForm({ ...transferForm, fromLocationId: e.target.value })} className={sheetSelectClass}>{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></SheetField>
              <SheetField label="Destination Godown"><select value={transferForm.toLocationId} onChange={(e) => setTransferForm({ ...transferForm, toLocationId: e.target.value })} className={sheetSelectClass}>{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></SheetField>
              <SheetField label="Stock In Hand"><input readOnly value={`${s.inventoryUnits.find((unit) => unit.product_id === selectedTransferProduct?.id)?.quantity || 0} ${s.inventoryUnits.find((unit) => unit.product_id === selectedTransferProduct?.id)?.status || ""}`} className={`${sheetInputClass} bg-sageSoft`} /></SheetField>
              <SheetField label="Auto Ord Adjustment"><select className={sheetSelectClass}><option>Order</option><option>Adjustment</option></select></SheetField>
              <SheetField label="Barcode [F4]" className="md:col-span-2"><input value={transferForm.itemCode} onChange={(e) => setTransferForm({ ...transferForm, itemCode: e.target.value })} className={`${sheetInputClass} font-mono`} /></SheetField>
              <SheetField label="Reason" className="md:col-span-2"><input value={transferForm.reason} onChange={(e) => setTransferForm({ ...transferForm, reason: e.target.value })} className={sheetInputClass} /></SheetField>
              <SheetField label="GST Mode"><select value={transferForm.gstMode} onChange={(e) => setTransferForm({ ...transferForm, gstMode: e.target.value })} className={sheetSelectClass}><option>GST</option><option>Non-GST</option></select></SheetField>
            </div>
          </SheetBlock>
          <div className="mt-4 overflow-x-auto rounded-xl border border-ink/10"><table className="w-full min-w-[900px] text-left text-sm"><thead className="bg-sageSoft text-xs uppercase text-ink/50"><tr>{["Barcode", "Ord No.", "Item", "Qty", "Unit", "Rate", "Amt"].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody><tr className="border-t border-ink/10"><td className="p-2 font-mono">{transferForm.itemCode}</td><td className="p-2">-</td><td className="p-2 font-semibold">{selectedTransferProduct?.title || "Scan code"}</td><td className="p-2"><input type="number" value={transferForm.quantity} onChange={(e) => setTransferForm({ ...transferForm, quantity: Number(e.target.value) })} className="w-24 rounded-md border border-ink/10 px-2 py-2" /></td><td className="p-2">PCS</td><td className="p-2">{s.inventoryUnits.find((unit) => unit.product_id === selectedTransferProduct?.id)?.cost_price || 0}</td><td className="p-2 font-semibold">Rs {((s.inventoryUnits.find((unit) => unit.product_id === selectedTransferProduct?.id)?.cost_price || 0) * transferForm.quantity).toLocaleString("en-IN")}</td></tr></tbody></table></div>
          <SheetBlock className="mt-3">
            <div className="grid gap-3 md:grid-cols-4">
              <SheetField label="Remarks"><input value={transferForm.reason} onChange={(e) => setTransferForm({ ...transferForm, reason: e.target.value })} className={sheetInputClass} /></SheetField>
              <SheetField label="Sender"><input value={transferForm.sender} onChange={(e) => setTransferForm({ ...transferForm, sender: e.target.value })} className={sheetInputClass} /></SheetField>
              <SheetField label="Receiver"><input value={transferForm.receiver} onChange={(e) => setTransferForm({ ...transferForm, receiver: e.target.value })} className={sheetInputClass} /></SheetField>
              <SheetField label="Total Qty"><input readOnly value={`${transferForm.quantity} PCS`} className={`${sheetInputClass} bg-sageSoft`} /></SheetField>
            </div>
          </SheetBlock>
          <div className="mt-3 flex flex-wrap gap-2"><QuickActionButton icon={ArrowRightLeft} tone="success" onClick={postTransfer}>Post transfer</QuickActionButton>{savedTransfer && <Link href={`/print/godown-transfer/${savedTransfer.movementId}`} className="rounded-md bg-sage px-3 py-2 text-sm font-semibold text-white">Print transfer</Link>}</div>
          {transferStatus && <p className="mt-3 rounded-2xl bg-sageSoft p-3 text-sm font-semibold text-ink/60">{transferStatus}</p>}
        </IndustrySheet>
        <aside className="space-y-3 rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border"><h3 className="font-semibold">Transfers</h3>{s.movements.filter((m) => ["transfer","inter_entity_sale"].includes(m.movement_type)).map((m) => <div key={m.id} className="rounded-xl bg-sageSoft p-3 text-sm"><StatusBadge value={m.movement_type} /><p className="mt-2 font-semibold">{s.products.find((p) => p.id === m.product_id)?.title}</p><p className="text-ink/55">{s.locations.find((l) => l.id === m.from_location_id)?.name || "Source"} to {s.locations.find((l) => l.id === m.to_location_id)?.name || "Destination"}</p><Link href={`/print/godown-transfer/${m.id}`} className="mt-2 inline-block font-semibold text-ink">Print</Link></div>)}</aside>
      </section>}
      {tab === "finished" && <section className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-xl font-semibold">Finished Goods Tagging Sheet</h3><p className="mt-1 text-sm text-ink/55">Create final stock entry with cost sheet, owner price, photo, unique code, and barcode label.</p></div><QuickActionButton icon={Upload} onClick={() => finishedPhotoRef.current?.click()}>Photo</QuickActionButton></div>
          <input ref={finishedPhotoRef} type="file" accept="image/*,video/*" className="hidden" onChange={handleFinishedPhoto} />
          <div className="mt-4 grid gap-3 md:grid-cols-4"><label className="text-xs font-semibold uppercase text-ink/45">Source WIP / product<select value={finishedForm.sourceProductId} onChange={(e) => { const source = s.products.find((p) => p.id === e.target.value); setFinishedForm({ ...finishedForm, sourceProductId: e.target.value, finishedTitle: source?.title || finishedForm.finishedTitle, category: source?.category || finishedForm.category, supplierId: source?.supplier_id || finishedForm.supplierId, designNumber: source?.design_number || finishedForm.designNumber, pieceSerial: source?.piece_serial || finishedForm.pieceSerial }); }} className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink">{s.products.filter((p) => ["wip_received","in_production","qc_pending","completed","in_stock"].includes(p.status)).map((p) => <option key={p.id} value={p.id}>{p.title} · {getProductDisplayCode(p)}</option>)}</select></label><label className="text-xs font-semibold uppercase text-ink/45">Finished name<input value={finishedForm.finishedTitle} onChange={(e) => setFinishedForm({ ...finishedForm, finishedTitle: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-semibold uppercase text-ink/45">Category<input value={finishedForm.category} onChange={(e) => setFinishedForm({ ...finishedForm, category: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-semibold uppercase text-ink/45">Received location<select value={finishedForm.locationId} onChange={(e) => setFinishedForm({ ...finishedForm, locationId: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink">{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label></div>
          <div className="mt-4 rounded-xl bg-sageSoft p-3 ring-1 ring-border/70">
            <p className="text-sm font-semibold text-ink">Business product code</p>
            <div className="mt-3 grid gap-3 md:grid-cols-5">
              <label className="text-xs font-semibold uppercase text-ink/45">Supplier<select value={finishedForm.supplierId} onChange={(e) => setFinishedForm({ ...finishedForm, supplierId: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink">{supplierOptions.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name} → {getSupplierMasterCode(supplier)}</option>)}</select></label>
              <label className="text-xs font-semibold uppercase text-ink/45">Designer<select value={finishedForm.designerId} onChange={(e) => setFinishedForm({ ...finishedForm, designerId: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink">{designerOptions.map((designer) => <option key={designer.id} value={designer.id}>{designer.name} → {getDesignerMasterCode(designer)}</option>)}</select></label>
              <label className="text-xs font-semibold uppercase text-ink/45">Design No<input value={finishedForm.designNumber} onChange={(e) => setFinishedForm({ ...finishedForm, designNumber: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink" placeholder="1042" /></label>
              <label className="text-xs font-semibold uppercase text-ink/45">Piece<input value={finishedForm.pieceSerial} onChange={(e) => setFinishedForm({ ...finishedForm, pieceSerial: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink" placeholder={finishedPieceSerial} /></label>
              <label className="text-xs font-semibold uppercase text-ink/45">Override<input value={finishedForm.overrideCode} onChange={(e) => setFinishedForm({ ...finishedForm, overrideCode: e.target.value })} className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink" placeholder="Optional" /></label>
            </div>
            <p className="mt-3 rounded-lg bg-white px-3 py-2 font-mono text-sm font-semibold text-ink ring-1 ring-border">{finishedCodePreview.code || "Code incomplete"}</p>
          </div>
          <div className="mt-4 overflow-x-auto rounded-xl border border-ink/10"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-sageSoft text-xs uppercase text-ink/50"><tr>{["Cost head", "Amount", "Notes"].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead><tbody>{[
            ["Fabric cost", "fabricCost", "Material consumed into this finished product"],
            ["Karigar cost", "karigarCost", "Agreed jobwork amount"],
            ["Dyeing cost", "dyeingCost", "Dyeing / washing / color work"],
            ["Finishing cost", "finishingCost", "Fall, finishing, packing, QC"],
            ["Overhead cost", "overheadCost", "Other allocated costs"],
          ].map(([label, key, note]) => <tr key={key} className="border-t border-ink/10"><td className="p-3 font-semibold">{label}</td><td className="p-3"><input type="number" value={Number(finishedForm[key as keyof typeof finishedForm])} onChange={(e) => setFinishedForm({ ...finishedForm, [key]: Number(e.target.value) })} className="w-36 rounded-md border border-ink/10 px-3 py-2 font-bold" /></td><td className="p-3 text-ink/55">{note}</td></tr>)}</tbody></table></div>
          <div className="mt-4 grid gap-3 md:grid-cols-4"><label className="text-xs font-semibold uppercase text-ink/45">Total cost<input readOnly value={`Rs ${finishedTotalCost.toLocaleString("en-IN")}`} className="mt-1 w-full rounded-md border border-ink/10 bg-sageSoft px-3 py-2 text-sm font-semibold" /></label><label className="text-xs font-semibold uppercase text-ink/45">Final rate<input type="number" value={finishedForm.finalRate} onChange={(e) => setFinishedForm({ ...finishedForm, finalRate: Number(e.target.value) })} className="mt-1 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label><label className="text-xs font-semibold uppercase text-ink/45">Markup<input readOnly value={`Rs ${(finishedForm.finalRate - finishedTotalCost).toLocaleString("en-IN")}`} className="mt-1 w-full rounded-md border border-ink/10 bg-sageSoft px-3 py-2 text-sm font-semibold" /></label><label className="text-xs font-semibold uppercase text-ink/45">Photo<input readOnly value={finishedPhoto?.file_name || "Not attached"} className="mt-1 w-full rounded-md border border-ink/10 bg-sageSoft px-3 py-2 text-sm font-semibold" /></label></div>
          <label className="mt-4 block text-xs font-semibold uppercase text-ink/45">Owner pricing notes<textarea value={finishedForm.notes} onChange={(e) => setFinishedForm({ ...finishedForm, notes: e.target.value })} className="mt-1 min-h-20 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" /></label>
          <div className="mt-3 flex flex-wrap gap-2"><QuickActionButton icon={PackageCheck} tone="success" onClick={postFinished}>Create stock entry</QuickActionButton>{savedFinished && <><Link href={`/print/barcode/${savedFinished.productId}`} className="rounded-md bg-sage px-3 py-2 text-sm font-semibold text-white">Print barcode</Link><Link href={`/products/${savedFinished.productId}?tab=production&source=production`} className="rounded-md bg-white px-3 py-2 text-sm font-semibold text-ink ring-1 ring-border">Open product</Link></>}</div>
          {finishedStatus && <p className="mt-3 rounded-2xl bg-sageSoft p-3 text-sm font-semibold text-ink/60">{finishedStatus}</p>}
          {savedFinished && <div className="mt-4 rounded-2xl bg-sageSoft p-3 text-sm"><p className="font-semibold">{savedFinished.businessProductCode}</p><p className="text-ink/60">Barcode {savedFinished.barcode} · stock unit {savedFinished.stockUnitId} · accounting {savedFinished.accountingId}</p></div>}
        </div>
        <aside className="space-y-3 rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border"><h3 className="font-semibold">Tagged finished goods</h3>{s.finishedGoodsTags.length ? s.finishedGoodsTags.map((tag) => { const product = s.products.find((p) => p.id === tag.finished_product_id); return <div key={tag.id} className="rounded-xl bg-sageSoft p-3 text-sm"><p className="font-semibold">{product?.title || tag.finished_product_id}</p><p className="text-ink/55">Cost Rs {tag.total_cost.toLocaleString("en-IN")} · Rate Rs {tag.final_rate.toLocaleString("en-IN")}</p><Link href={`/print/barcode/${tag.finished_product_id}`} className="mt-2 inline-block font-semibold text-ink">Print barcode</Link></div>; }) : <EmptyState title="No tagged goods" body="Create a stock entry to assign the final barcode." />}</aside>
      </section>}
      {tab === "wip" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{openJobs.map((job) => {
        const product = s.products.find((item) => item.id === job.product_id);
        const party = s.parties.find((item) => item.id === job.assigned_party_id);
        const slip = s.jobIssueSlips.find((item) => item.job_id === job.id);
        return <article key={job.id} className="rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border"><div className="flex items-start justify-between gap-3"><div><p className="font-semibold">{product?.title || "WIP item"}</p><p className="mt-1 text-sm text-ink/55">{party?.name || "Party"} · Due {job.due_date || "not set"}</p></div><StatusBadge value={job.status} /></div><div className="mt-3 flex flex-wrap gap-2"><StatusBadge value={job.stage} /><StatusBadge value={`${Math.max(0, Math.floor((Date.now() - new Date(job.created_at).getTime()) / 86400000))} days`} /></div><div className="mt-4 flex flex-wrap gap-2"><Link href={`/products/${job.product_id}?tab=production&source=production`} className="rounded-md bg-sageSoft px-3 py-2 text-sm font-semibold text-ink">Open</Link>{slip && <Link href={`/production/job-receive?slip=${slip.id}`} className="rounded-md bg-sage px-3 py-2 text-sm font-semibold text-white">Receive</Link>}</div></article>;
      })}{!openJobs.length && <EmptyState title="No WIP" body="Production work is clear." />}</section>}
      {tab === "qc" && <section className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border">
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-xs font-semibold uppercase text-ink/45">Product / Job<select value={qcJobId} onChange={(event) => setQcJobId(event.target.value)} className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink">{openJobs.map((job) => <option key={job.id} value={job.id}>{s.products.find((product) => product.id === job.product_id)?.title || job.id} · {formatStatusLabel(job.stage)}</option>)}</select></label>
            <label className="text-xs font-semibold uppercase text-ink/45">Issue type<select className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink">{["Stitching issue", "Embroidery issue", "Dye issue", "Damage", "Missing component", "Wrong measurement", "Other"].map((item) => <option key={item}>{item}</option>)}</select></label>
            <label className="text-xs font-semibold uppercase text-ink/45">Responsible person<select className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink">{s.parties.filter((party) => ["karigar", "tailor", "dyer", "finisher"].includes(party.party_type)).map((party) => <option key={party.id}>{party.name}</option>)}</select></label>
            <label className="text-xs font-semibold uppercase text-ink/45">Priority<select className="mt-1 w-full rounded-md border border-ink/10 bg-white px-3 py-2 text-sm font-bold text-ink"><option>Needs review</option><option>Urgent</option><option>Normal</option></select></label>
          </div>
          <label className="mt-3 block text-xs font-semibold uppercase text-ink/45">Correction needed<textarea className="mt-1 min-h-24 w-full rounded-md border border-ink/10 px-3 py-2 text-sm font-bold" defaultValue="Check returned work and create correction issue if needed." /></label>
          <div className="mt-3 flex flex-wrap gap-2"><QuickActionButton icon={AlertTriangle} tone="warning" onClick={postCorrection}>Create correction</QuickActionButton><Link href="/production/job-issue" className="rounded-md bg-white px-3 py-2 text-sm font-semibold text-ink ring-1 ring-border">Create Job Issue</Link></div>
          {qcStatus && <p className="mt-3 rounded-2xl bg-sageSoft p-3 text-sm font-semibold text-ink/60">{qcStatus}</p>}
        </div>
        <aside className="space-y-3 rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border"><h3 className="font-semibold">Open issues</h3>{s.qcRecords.filter((record) => record.resolution_status === "open").map((record) => <div key={record.id} className="rounded-xl bg-sageSoft p-3 text-sm"><p className="font-semibold">{record.issue_type}</p><p className="text-ink/55">{s.products.find((product) => product.id === record.product_id)?.title} · {formatStatusLabel(record.severity)}</p></div>)}</aside>
      </section>}
      {tab === "analysis" && <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{["Cost per unit", "Cost by stage", "Karigar quoted vs agreed", "Karigar turnaround time", "Gross margin by product", "Karigar x product map", "Designer x product map", "Fabric x product map"].map((x) => <div key={x} className="rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border"><p className="font-semibold">{x}</p><p className="mt-2 text-sm text-ink/55">Built from job issue, receive, QC, WIP, and cost events.</p></div>)}</section>}
    </div>
  );
}
