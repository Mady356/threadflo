"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { AlignCenter, AlignLeft, AlignRight, Barcode, Minus, QrCode, Trash2, Type } from "lucide-react";
import {
  elementId,
  FIELD_LABEL,
  LABEL_FIELDS,
  LABEL_SIZE_PRESETS,
  sampleFields,
  type LabelElement,
  type LabelFieldKey,
} from "@/lib/bridge/labels";
import type { PrinterView, TemplateView } from "@/lib/bridge/types";
import { DesktopNote } from "../Shell";
import { LabelPreview } from "../LabelPreview";
import { PageHeader, Toggle, useAction } from "../ui";

type Kind = TemplateView["kind"];
const KINDS: { value: Kind; label: string }[] = [
  { value: "product", label: "Product label" },
  { value: "carton", label: "Carton label" },
  { value: "price", label: "Price tag" },
  { value: "custom", label: "Custom" },
];

const TEXT_FIELDS: LabelFieldKey[] = ["sku", "item_name", "size", "colour", "mrp", "supplier", "product_id", "business_name", "carton_no", "quantity", "text"];
const CODE_FIELDS: LabelFieldKey[] = ["barcode", "sku", "product_id", "carton_no"];

const round = (n: number) => Math.round(n * 2) / 2;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

function NumberField({ label, value, onChange, step = 0.5, min = 0 }: { label: string; value: number; onChange: (v: number) => void; step?: number; min?: number }) {
  return (
    <label className="br-field"><span>{label}</span>
      <input className="br-input sm" type="number" step={step} min={min} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

function elementLabel(el: LabelElement) {
  if (el.type === "line") return "Line";
  if (el.type === "barcode") return `Barcode · ${FIELD_LABEL[el.field]}`;
  if (el.type === "qr") return `QR · ${FIELD_LABEL[el.field]}`;
  return el.field === "text" ? `Text · “${el.text || "…"}”` : FIELD_LABEL[el.field];
}

export function TemplateEditorView({ template, labelPrinters, businessName }: { template: TemplateView | null; labelPrinters: PrinterView[]; businessName: string }) {
  const router = useRouter();
  const { run, pending } = useAction();
  const [name, setName] = useState(template?.name ?? "New template");
  const [kind, setKind] = useState<Kind>(template?.kind ?? "custom");
  const [widthMm, setWidth] = useState(template?.widthMm ?? 50);
  const [heightMm, setHeight] = useState(template?.heightMm ?? 30);
  const [elements, setElements] = useState<LabelElement[]>(template?.elements ?? []);
  const [selectedId, setSelected] = useState<string | null>(template?.elements[0]?.id ?? null);
  const [dirty, setDirty] = useState(!template);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; startX: number; startY: number; elX: number; elY: number } | null>(null);
  const fields = sampleFields(businessName);
  const selected = elements.find((e) => e.id === selectedId) ?? null;
  const preset = LABEL_SIZE_PRESETS.find((p) => p.widthMm === widthMm && p.heightMm === heightMm)?.label ?? "custom";

  const patch = useCallback((id: string, change: Partial<LabelElement>) => {
    setElements((list) => list.map((e) => (e.id === id ? ({ ...e, ...change } as LabelElement) : e)));
    setDirty(true);
  }, []);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      const svg = svgRef.current;
      if (!d || !svg) return;
      const scale = svg.getBoundingClientRect().width / widthMm;
      const el = elements.find((x) => x.id === d.id);
      if (!el) return;
      const w = el.type === "qr" ? el.size : el.w;
      const h = el.type === "qr" ? el.size : el.type === "text" ? el.fontSize * 1.45 : el.h;
      patch(d.id, {
        x: round(clamp(d.elX + (e.clientX - d.startX) / scale, 0, Math.max(0, widthMm - w))),
        y: round(clamp(d.elY + (e.clientY - d.startY) / scale, 0, Math.max(0, heightMm - h))),
      });
    };
    const up = () => { drag.current = null; };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, [elements, heightMm, patch, widthMm]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const onPointerDown = (id: string, e: ReactPointerEvent<SVGGElement>) => {
    const el = elements.find((x) => x.id === id);
    if (!el) return;
    e.preventDefault();
    setSelected(id);
    drag.current = { id, startX: e.clientX, startY: e.clientY, elX: el.x, elY: el.y };
  };

  const add = (type: LabelElement["type"], field: LabelFieldKey = "text") => {
    const id = elementId();
    const x = 2, y = Math.min(heightMm - 6, 2 + elements.length * 3);
    const el: LabelElement = type === "barcode"
      ? { id, type, x, y: Math.min(y, heightMm - 12), w: Math.min(40, widthMm - 4), h: 10, field: field === "text" ? "barcode" : field, symbology: "code128", showText: true }
      : type === "qr"
        ? { id, type, x, y: Math.min(y, heightMm - 14), size: Math.min(14, heightMm - 4), field: field === "text" ? "product_id" : field }
        : type === "line"
          ? { id, type, x, y, w: widthMm - 4, h: 0.3 }
          : { id, type: "text", x, y, w: widthMm - 4, fontSize: 2.4, bold: false, align: "left", field, text: field === "text" ? "Your text" : field === "mrp" ? "MRP " : "" };
    setElements((list) => [...list, el]);
    setSelected(id);
    setDirty(true);
  };

  const remove = (id: string) => {
    setElements((list) => list.filter((e) => e.id !== id));
    setSelected(null);
    setDirty(true);
  };

  const layout = { widthMm, heightMm, gapMm: template?.gapMm ?? 3, elements };

  const save = async () => {
    const body = { name, kind, layout };
    const res = template
      ? await run<{ template: TemplateView }>(`/api/bridge/templates/${template.id}`, { action: "save", ...body }, { success: "Template saved" })
      : await run<{ template: TemplateView }>("/api/bridge/templates", body, { success: "Template created" });
    if (res) {
      setDirty(false);
      if (!template) router.replace(`/printers/templates/${res.template.id}`);
    }
    return res;
  };

  const testPrint = async () => {
    const target = labelPrinters.find((p) => p.online) ?? labelPrinters[0];
    if (!target) return;
    const saved = dirty ? await save() : { template };
    const id = saved?.template?.id;
    if (id) await run(`/api/bridge/templates/${id}`, { action: "test", printerId: target.id }, { success: `Test label sent to ${target.name}` });
  };

  return (
    <>
      <PageHeader
        title={template ? "Edit template" : "New template"}
        back={{ href: "/printers", label: "Printers & Barcodes" }}
        subtitle="Choose what goes where. The values themselves come from Threadflo when a label is printed."
        actions={<>
          <button type="button" className="br-btn" disabled={!labelPrinters.length || !!pending} onClick={testPrint} title={labelPrinters.length ? undefined : "Add a label printer first"}>Test print</button>
          <button type="button" className="br-btn primary" disabled={!!pending || !name.trim()} onClick={save}>{dirty ? "Save template" : "Saved"}</button>
        </>}
      />
      <DesktopNote>The template editor works best on a computer.</DesktopNote>

      <div className="br-editor">
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="br-canvas-wrap" onPointerDown={(e) => { if (e.target === e.currentTarget) setSelected(null); }}>
            <LabelPreview svgRef={svgRef} widthMm={widthMm} heightMm={heightMm} elements={elements} fields={fields} maxWidth={620} maxHeight={380} selectedId={selectedId} onPointerDownElement={onPointerDown} />
            <span className="br-subtle">{widthMm} × {heightMm} mm · drag to move · preview uses sample values</span>
          </div>
        </div>

        <div className="br-inspector">
          <div className="br-card">
            <label className="br-field"><span>Name</span><input className="br-input sm" value={name} maxLength={60} onChange={(e) => { setName(e.target.value); setDirty(true); }} /></label>
            <div className="br-form-row" style={{ gap: 10 }}>
              <label className="br-field"><span>Type</span>
                <select className="br-select sm" value={kind} onChange={(e) => { setKind(e.target.value as Kind); setDirty(true); }}>
                  {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                </select>
              </label>
              <label className="br-field"><span>Label size</span>
                <select className="br-select sm" value={preset} onChange={(e) => {
                  const p = LABEL_SIZE_PRESETS.find((x) => x.label === e.target.value);
                  if (p) { setWidth(p.widthMm); setHeight(p.heightMm); setDirty(true); }
                }}>
                  {LABEL_SIZE_PRESETS.map((p) => <option key={p.label} value={p.label}>{p.label}</option>)}
                  <option value="custom">Custom…</option>
                </select>
              </label>
            </div>
            {preset === "custom" ? (
              <div className="br-form-row" style={{ gap: 10 }}>
                <NumberField label="Width (mm)" value={widthMm} step={1} min={10} onChange={(v) => { setWidth(clamp(v, 10, 220)); setDirty(true); }} />
                <NumberField label="Height (mm)" value={heightMm} step={1} min={10} onChange={(v) => { setHeight(clamp(v, 10, 300)); setDirty(true); }} />
              </div>
            ) : null}
          </div>

          <div className="br-card">
            <span className="br-label">Add to label</span>
            <div className="br-add-grid">
              <button type="button" onClick={() => add("barcode", "barcode")}><Barcode />Barcode</button>
              <button type="button" onClick={() => add("qr", "product_id")}><QrCode />QR code</button>
              {(["sku", "item_name", "size", "colour", "mrp", "supplier", "product_id", "business_name"] as LabelFieldKey[]).map((f) => (
                <button type="button" key={f} onClick={() => add("text", f)}><Type />{FIELD_LABEL[f].replace("Threadflo product ID", "Product ID")}</button>
              ))}
              <button type="button" onClick={() => add("text", "text")}><Type />Your text</button>
              <button type="button" onClick={() => add("line")}><Minus />Line</button>
            </div>
          </div>

          <div className="br-card">
            <span className="br-label">On this label</span>
            <div className="br-el-list">
              {elements.length ? elements.map((el) => (
                <button type="button" key={el.id} aria-pressed={el.id === selectedId} onClick={() => setSelected(el.id)}>
                  {el.type === "barcode" ? <Barcode /> : el.type === "qr" ? <QrCode /> : el.type === "line" ? <Minus /> : <Type />}
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{elementLabel(el)}</span>
                </button>
              )) : <span className="br-subtle">Nothing yet. Add a barcode or a field above.</span>}
            </div>
          </div>

          {selected ? (
            <div className="br-card">
              <div className="br-section-head"><span className="br-label">{elementLabel(selected)}</span>
                <button type="button" className="br-icon-btn" aria-label="Remove from label" onClick={() => remove(selected.id)}><Trash2 /></button>
              </div>
              {selected.type !== "line" ? (
                <label className="br-field"><span>{selected.type === "text" ? "Shows" : "Encodes"}</span>
                  <select className="br-select sm" value={selected.field} onChange={(e) => patch(selected.id, { field: e.target.value as LabelFieldKey })}>
                    {(selected.type === "text" ? TEXT_FIELDS : CODE_FIELDS).map((f) => <option key={f} value={f}>{FIELD_LABEL[f]}</option>)}
                  </select>
                </label>
              ) : null}
              {selected.type === "text" ? (
                <label className="br-field"><span>{selected.field === "text" ? "Text" : "Before the value"}</span>
                  <input className="br-input sm" value={selected.text} maxLength={80} placeholder={selected.field === "mrp" ? "MRP " : "Optional"} onChange={(e) => patch(selected.id, { text: e.target.value })} />
                </label>
              ) : null}
              <div className="br-mini-grid">
                <NumberField label="X" value={selected.x} onChange={(v) => patch(selected.id, { x: clamp(v, 0, widthMm - 1) })} />
                <NumberField label="Y" value={selected.y} onChange={(v) => patch(selected.id, { y: clamp(v, 0, heightMm - 1) })} />
                {selected.type === "qr"
                  ? <NumberField label="Size" value={selected.size} min={6} onChange={(v) => patch(selected.id, { size: clamp(v, 6, Math.min(widthMm, heightMm)) })} />
                  : <NumberField label="Width" value={selected.w} min={4} onChange={(v) => patch(selected.id, { w: clamp(v, 1, widthMm - selected.x) })} />}
                {selected.type === "text"
                  ? <NumberField label="Text size" value={selected.fontSize} step={0.2} min={1.2} onChange={(v) => patch(selected.id, { fontSize: clamp(v, 1.2, 20) })} />
                  : selected.type === "qr" ? null
                  : <NumberField label="Height" value={selected.h} step={selected.type === "line" ? 0.1 : 0.5} onChange={(v) => patch(selected.id, { h: clamp(v, 0.2, heightMm - selected.y) })} />}
              </div>
              {selected.type === "text" ? (
                <div className="br-section-head">
                  <div className="br-segments" role="group" aria-label="Alignment">
                    {([["left", AlignLeft], ["center", AlignCenter], ["right", AlignRight]] as const).map(([a, Icon]) => (
                      <button type="button" key={a} aria-pressed={selected.align === a} aria-label={`Align ${a}`} onClick={() => patch(selected.id, { align: a })}><Icon width={15} height={15} /></button>
                    ))}
                  </div>
                  <span className="br-title-row" style={{ gap: 8 }}><span className="br-subtle">Bold</span><Toggle label="Bold" checked={selected.bold} onChange={(v) => patch(selected.id, { bold: v })} /></span>
                </div>
              ) : null}
              {selected.type === "barcode" ? (
                <div className="br-section-head">
                  <div className="br-segments" role="group" aria-label="Barcode type">
                    <button type="button" aria-pressed={selected.symbology === "code128"} onClick={() => patch(selected.id, { symbology: "code128" })}>Code 128</button>
                    <button type="button" aria-pressed={selected.symbology === "ean13"} onClick={() => patch(selected.id, { symbology: "ean13" })}>EAN-13</button>
                  </div>
                  <span className="br-title-row" style={{ gap: 8 }}><span className="br-subtle">Show number</span><Toggle label="Show number" checked={selected.showText} onChange={(v) => patch(selected.id, { showText: v })} /></span>
                </div>
              ) : null}
            </div>
          ) : null}

          <p className="br-subtle">Fields available from Threadflo: {LABEL_FIELDS.filter((f) => f.key !== "text").map((f) => f.label).join(", ")}.</p>
        </div>
      </div>
    </>
  );
}
