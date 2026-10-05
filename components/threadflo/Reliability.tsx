"use client";

import { useEffect, useState } from "react";
import { Alert, Button, Empty, Field, Screen } from "./ui";
import { SEMANTIC_VOCABULARY, type SemanticAttribute } from "@/lib/intelligence/semantic";
import {SpecialistReliability} from './SpecialistReliability';

type Report = {
  invoice: { realLabeled: number; syntheticLabeled: number; benchmarkComplete: boolean; fieldAccuracy: number | null; lineAccuracy: number | null; note: string; failures: Array<{ title: string; field: string; expected: string; predicted: string; reason: string | null }> };
  garment: { realLabeled: number; labeledAttributes: number; accuracy: number | null; abstained?: number; contradictions?: number; unsupported?: number; perAttribute?: Array<{ attribute: string; labeled: number; correct: number; accuracy: number | null }>; note: string; failures: Array<{ title: string; field: string; expected: string; predicted: string; reason: string | null }> };
};

function percent(value: number | null) {
  return value == null ? "Not measured" : `${Math.round(value * 1000) / 10}%`;
}

export function Reliability() {
  const [ready, setReady] = useState<boolean | null>(null);
  const [reason, setReason] = useState("");
  const [dataUse, setDataUse] = useState<"withheld" | "business_improvement">("withheld");
  const [canExport, setCanExport] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [message, setMessage] = useState("");
  const [kind, setKind] = useState("invoice");
  const [sourceKind, setSourceKind] = useState("photographed");
  const [title, setTitle] = useState("");
  const [supplier, setSupplier] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [total, setTotal] = useState("");
  const [code, setCode] = useState("");
  const [quantity, setQuantity] = useState("");
  const [rate, setRate] = useState("");
  const [attribute, setAttribute] = useState<SemanticAttribute>("neckline");
  const [labelValue, setLabelValue] = useState("");
  const [predictedValue, setPredictedValue] = useState("");
  const [predictionJson, setPredictionJson] = useState("");
  const [designId, setDesignId] = useState("");
  const [setting, setSetting] = useState("clean");
  const [gstin, setGstin] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [tax, setTax] = useState("");
  const [datasets, setDatasets] = useState<Array<{ dataset_version: string; split: string; example_count: number }>>([]);
  const [modelNote, setModelNote] = useState("");

  const load = async () => {
    const response = await fetch("/api/intelligence/evaluate");
    const body = await response.json();
    if (!response.ok) { setReady(false); setReason(body.error || "Labeled examples could not be read."); return; }
    setReady(Boolean(body.ready));
    setReason(body.reason || "");
    if (body.ready) {
      setDataUse(body.dataUse);
      setCanExport(Boolean(body.canExport));
      setReport(body.report);
      setDatasets(Array.isArray(body.datasets) ? body.datasets : []);
      setModelNote(body.model?.runtime || "");
    }
  };
  useEffect(() => { void load(); }, []);

  const save = async () => {
    const label = kind === "invoice"
      ? { supplier: supplier || undefined, gstin: gstin || undefined, invoiceNumber: invoiceNumber || undefined, invoiceDate: invoiceDate || undefined, tax: tax === "" ? undefined : Number(tax), total: total === "" ? undefined : Number(total), lines: code || quantity || rate ? [{ supplierCode: code || undefined, quantity: quantity === "" ? undefined : Number(quantity), rate: rate === "" ? undefined : Number(rate) }] : [] }
      : { designId: designId || undefined, setting, attributes: labelValue ? { [attribute]: labelValue } : {} };
    let prediction: Record<string, unknown> | null = null;
    if (predictionJson.trim()) {
      try { prediction = JSON.parse(predictionJson) as Record<string, unknown>; }
      catch { setMessage("The model output is not valid JSON, so the example was not saved."); return; }
    } else if (kind === "garment" && predictedValue) {
      prediction = { proposals: [{ attribute, value: predictedValue }] };
    }
    const response = await fetch("/api/intelligence/evaluate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "label", kind, sourceKind, title, label, prediction }),
    });
    const body = await response.json();
    setMessage(response.ok ? "Example saved." : body.error || "The example could not be saved.");
    if (response.ok) { setTitle(""); await load(); }
  };

  const failures = [...(report?.invoice.failures || []), ...(report?.garment.failures || [])];
  return <Screen title="Measure reliability" back="/intelligence" detail>
    <SpecialistReliability />
    {ready === false ? <Alert title="Evaluation is not on this database yet" tone="watch">{reason}</Alert> : null}
    {ready ? <>
      <Alert title="Measured from labeled examples only" tone="neutral">{report?.invoice.note} {report?.garment.note}</Alert>
      <div className="tf-card tf-stack">
        <div className="tf-name">Real invoices: {report?.invoice.realLabeled ?? 0}</div>
        <p className="tf-meta">Field accuracy {percent(report?.invoice.fieldAccuracy ?? null)} · Line accuracy {percent(report?.invoice.lineAccuracy ?? null)} · Benchmark {report?.invoice.benchmarkComplete ? "started" : "not complete"}</p>
        <div className="tf-name">Photographed garments: {report?.garment.realLabeled ?? 0}</div>
        <p className="tf-meta">Attribute accuracy {percent(report?.garment.accuracy ?? null)} · Labeled values {report?.garment.labeledAttributes ?? 0}</p>
        <p className="tf-meta">Abstentions {report?.garment.abstained ?? 0} · Contradictions {report?.garment.contradictions ?? 0} · Unsupported claims {report?.garment.unsupported ?? 0}</p>
        {report?.garment.perAttribute?.length ? <div className="tf-list">{report.garment.perAttribute.map((row) => <div className="tf-card" key={row.attribute}><div className="tf-name">{row.attribute.replace(/_/g, " ")}</div><p className="tf-meta">{percent(row.accuracy)} · {row.correct} of {row.labeled} labeled values</p></div>)}</div> : null}
        <p className="tf-cap">Synthetic examples are kept for practice and are excluded from these figures. {report?.invoice.syntheticLabeled ? `${report.invoice.syntheticLabeled} synthetic invoice${report.invoice.syntheticLabeled === 1 ? "" : "s"} saved.` : ""} {modelNote}</p>
        <p className="tf-cap">{datasets.length ? `Dataset versions: ${datasets.map((row) => `${row.dataset_version} ${row.split} (${row.example_count})`).join(", ")}.` : "No training export has been versioned yet."} Invoice reading uses purchase_invoice_v1. No second OCR engine is connected.</p>
      </div>
      <h2>Add a labeled example</h2>
      <div className="tf-fields">
        <Field label="Title" value={title} onChange={(value) => setTitle(String(value))} />
        <Field label="Task" value={kind} options={[{ value: "invoice", label: "Invoice" }, { value: "garment", label: "Garment" }]} onChange={(value) => setKind(String(value))} />
        <Field label="Source" value={sourceKind} options={[{ value: "photographed", label: "Photograph" }, { value: "pdf", label: "PDF" }, { value: "synthetic", label: "Synthetic" }]} onChange={(value) => setSourceKind(String(value))} />
        {kind === "invoice" ? <>
          <Field label="Supplier" value={supplier} onChange={(value) => setSupplier(String(value))} />
          <Field label="GSTIN" value={gstin} onChange={(value) => setGstin(String(value))} />
          <Field label="Invoice number" value={invoiceNumber} onChange={(value) => setInvoiceNumber(String(value))} />
          <Field label="Invoice date" value={invoiceDate} onChange={(value) => setInvoiceDate(String(value))} />
          <Field label="Tax" value={tax} type="number" onChange={(value) => setTax(String(value))} />
          <Field label="Total" value={total} type="number" onChange={(value) => setTotal(String(value))} />
          <Field label="Design code" value={code} onChange={(value) => setCode(String(value))} />
          <Field label="Quantity" value={quantity} type="number" onChange={(value) => setQuantity(String(value))} />
          <Field label="Rate" value={rate} type="number" onChange={(value) => setRate(String(value))} />
        </> : <>
          <Field label="Design" value={designId} onChange={(value) => setDesignId(String(value))} />
          <Field label="Photograph" value={setting} options={[{ value: "clean", label: "Clean product photo" }, { value: "hanger", label: "Hanger" }, { value: "mannequin", label: "Mannequin" }, { value: "folded", label: "Folded" }, { value: "shop", label: "Shop background" }]} onChange={(value) => setSetting(String(value))} />
          <Field label="Attribute" value={attribute} options={Object.keys(SEMANTIC_VOCABULARY).map((key) => ({ value: key, label: key.replace(/_/g, " ") }))} onChange={(value) => setAttribute(value as SemanticAttribute)} />
          <Field label="Correct value" value={labelValue} options={[...SEMANTIC_VOCABULARY[attribute].map((value) => ({ value, label: value })), { value: "Unknown", label: "Unknown" }, { value: "Not visible", label: "Not visible" }]} onChange={(value) => setLabelValue(String(value))} />
          <Field label="Model value" value={predictedValue} options={SEMANTIC_VOCABULARY[attribute].map((value) => ({ value, label: value }))} onChange={(value) => setPredictedValue(String(value))} />
        </>}
        <label className="tf-field"><span>Model output JSON</span><textarea aria-label="Model output JSON" value={predictionJson} placeholder="Optional. Leave empty if the model has not been run." onChange={(event) => setPredictionJson(event.target.value)} /></label>
      </div>
      <Button variant="primary" onClick={() => void save()} disabled={!title.trim()}>Save example</Button>
      {message ? <p className="tf-cap">{message}</p> : null}
      <h2>Failures</h2>
      {failures.length ? <div className="tf-list">{failures.map((failure, index) => <div className="tf-card" key={`${failure.title}-${failure.field}-${index}`}><div className="tf-name">{failure.title}</div><p className="tf-meta">{failure.field}: expected {failure.expected || "—"}, model said {failure.predicted || "unknown"}</p>{failure.reason ? <p className="tf-cap">{failure.reason}</p> : null}</div>)}</div> : <Empty title="No scored failures">Save a labeled example with model output to see a miss.</Empty>}
      <h2>Training export</h2>
      <p className="tf-sub">{dataUse === "business_improvement" ? "Verified corrections from this business may be exported." : "Verified corrections from this business are withheld from training exports."}</p>
      {canExport ? <div className="tf-actions">
        <Button onClick={() => void fetch("/api/intelligence/evaluate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "permission", dataUse: dataUse === "withheld" ? "business_improvement" : "withheld" }) }).then(() => load())}>{dataUse === "withheld" ? "Allow export" : "Withhold export"}</Button>
        <Button onClick={() => void fetch("/api/intelligence/evaluate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "export" }) }).then(async (response) => { const body = await response.json(); setMessage(body.reason || body.error || "Export finished."); })}>Export verified corrections</Button>
      </div> : <p className="tf-cap">An owner or admin changes whether this business’s corrections can be exported.</p>}
    </> : null}
  </Screen>;
}
