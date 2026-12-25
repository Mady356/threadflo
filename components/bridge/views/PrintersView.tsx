"use client";

import Link from "next/link";
import { useState } from "react";
import { Barcode, Copy, FileText, Info, Pencil, Plus, Printer, Receipt, Tag, Trash2, Truck } from "lucide-react";
import { PRODUCT_LABEL_PAPERS, sampleFields } from "@/lib/bridge/labels";
import type { BridgeContext, BridgeSettings, DeviceView, JobView, LocationRow, PrinterPurpose, PrinterView, PrintRequestView, TemplateView } from "@/lib/bridge/types";
import { JobDrawer, PrintRequestCard } from "../jobs";
import { LabelPreview } from "../LabelPreview";
import { AutoRefresh, Confirm, Dot, Empty, Menu, Modal, PageHeader, Section, useAction } from "../ui";

export const PURPOSE_OPTIONS: { value: PrinterPurpose; label: string; icon: React.ReactNode }[] = [
  { value: "labels", label: "Barcode / product labels", icon: <Barcode /> },
  { value: "documents", label: "Invoice / document", icon: <FileText /> },
  { value: "receipts", label: "Receipt", icon: <Receipt /> },
  { value: "shipping", label: "Shipping", icon: <Truck /> },
  { value: "other", label: "Other", icon: <Printer /> },
];

export function PrinterIcon({ purpose }: { purpose: PrinterPurpose }) {
  return purpose === "labels" ? <Tag /> : purpose === "receipts" ? <Receipt /> : purpose === "documents" ? <FileText /> : purpose === "shipping" ? <Truck /> : <Printer />;
}

function PrinterEdit({ printer, locations, onClose }: { printer: PrinterView; locations: LocationRow[]; onClose: () => void }) {
  const [name, setName] = useState(printer.name);
  const [purpose, setPurpose] = useState<PrinterPurpose>(printer.purpose);
  const [location, setLocation] = useState(printer.locationId ?? "");
  const { run, pending } = useAction();
  const save = async () => {
    if (await run(`/api/bridge/printers/${printer.id}`, { action: "update", displayName: name, purpose, locationId: location || null }, { success: "Printer updated" })) onClose();
  };
  return (
    <Modal title="Edit printer" subtitle={`${printer.systemName} on ${printer.deviceName}`} onClose={onClose} footer={<>
      <button type="button" className="br-btn" onClick={onClose}>Cancel</button>
      <button type="button" className="br-btn primary" onClick={save} disabled={!!pending || !name.trim()}>Save</button>
    </>}>
      <div className="br-form">
        <label className="br-field"><span>Name</span><input className="br-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} data-autofocus /></label>
        <label className="br-field"><span>Used for</span>
          <select className="br-select" value={purpose} onChange={(e) => setPurpose(e.target.value as PrinterPurpose)}>
            {PURPOSE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <label className="br-field"><span>Location</span>
          <select className="br-select" value={location} onChange={(e) => setLocation(e.target.value)}>
            <option value="">No location</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
      </div>
    </Modal>
  );
}

function PrinterCard({ printer, ctx, locations }: { printer: PrinterView; ctx: BridgeContext; locations: LocationRow[] }) {
  const { run, pending } = useAction();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  return (
    <div className={`br-card br-item ${printer.online ? "" : "offline"}`}>
      <div className="br-item-top">
        <span className="br-item-icon"><PrinterIcon purpose={printer.purpose} /></span>
        <div className="br-row-main">
          <div className="br-item-name">{printer.name}</div>
          <div className="br-item-meta">{printer.purposeLabel}</div>
          <div className="br-item-meta">{printer.locationName ?? printer.deviceName}</div>
        </div>
        {ctx.canManage ? (
          <Menu items={[
            { label: "Edit", icon: <Pencil />, onSelect: () => setEditing(true) },
            { label: "Remove", icon: <Trash2 />, danger: true, onSelect: () => setRemoving(true) },
          ]} />
        ) : null}
      </div>
      <div className="br-item-status">
        {printer.online ? <Dot tone="healthy" /> : <Dot hollow />}
        {printer.statusLabel}
        {!printer.online && printer.statusDetail ? <span className="br-subtle">· {printer.statusDetail === "printer_not_found" ? "not found on the computer" : printer.statusDetail}</span> : null}
      </div>
      <div className="br-item-foot">
        <button type="button" className="br-btn sm" disabled={!ctx.canOperate || !!pending} onClick={() => run(`/api/bridge/printers/${printer.id}`, { action: "test" }, { success: `Test sent to ${printer.name}` })}>Test print</button>
        <span className="br-subtle" style={{ marginLeft: "auto" }}>{printer.modelLabel}</span>
      </div>
      {editing ? <PrinterEdit printer={printer} locations={locations} onClose={() => setEditing(false)} /> : null}
      {removing ? (
        <Confirm title="Remove printer?" danger confirmLabel="Remove printer" pending={!!pending} onClose={() => setRemoving(false)}
          body={<>Waiting print jobs for {printer.name} will be cancelled. The printer stays installed on {printer.deviceName}; you can add it again later.</>}
          onConfirm={async () => { await run(`/api/bridge/printers/${printer.id}`, { action: "remove" }, { success: "Printer removed" }); setRemoving(false); }} />
      ) : null}
    </div>
  );
}

function TemplateRow({ template, ctx, labelPrinters, businessName }: { template: TemplateView; ctx: BridgeContext; labelPrinters: PrinterView[]; businessName: string }) {
  const { run, pending } = useAction();
  const [archiving, setArchiving] = useState(false);
  const target = labelPrinters.find((p) => p.online) ?? labelPrinters[0];
  return (
    <div className="br-row">
      <span className="br-template-thumb" aria-hidden>
        <LabelPreview widthMm={template.widthMm} heightMm={template.heightMm} elements={template.elements} fields={sampleFields(businessName)} maxWidth={58} maxHeight={34} />
      </span>
      <div className="br-row-main">
        <div className="br-row-title">{template.name}</div>
        <div className="br-row-meta">{template.widthMm} × {template.heightMm} mm · {template.summary}</div>
      </div>
      <div className="br-row-end">
        {ctx.canManage ? <Link className="br-btn sm" href={`/printers/templates/${template.id}`}>Edit</Link> : null}
        <span className="br-desktop-only" style={{ display: "contents" }}>
          {ctx.canManage ? <button type="button" className="br-btn sm" disabled={!!pending} onClick={() => run(`/api/bridge/templates/${template.id}`, { action: "duplicate" }, { success: "Template duplicated" })}><Copy />Duplicate</button> : null}
          <button type="button" className="br-btn sm" disabled={!target || !ctx.canOperate || !!pending} title={target ? `Prints on ${target.name}` : "Add a label printer first"} onClick={() => target && run(`/api/bridge/templates/${template.id}`, { action: "test", printerId: target.id }, { success: `Test label sent to ${target.name}` })}>Test print</button>
        </span>
        {ctx.canManage ? <Menu items={[{ label: "Archive template", icon: <Trash2 />, danger: true, onSelect: () => setArchiving(true) }]} /> : null}
      </div>
      {archiving ? (
        <Confirm title="Archive template?" danger confirmLabel="Archive" pending={!!pending} onClose={() => setArchiving(false)}
          body={<>New print requests won&apos;t use “{template.name}”. Jobs already waiting keep their copy of the layout.</>}
          onConfirm={async () => { await run(`/api/bridge/templates/${template.id}`, { action: "archive" }, { success: "Template archived" }); setArchiving(false); }} />
      ) : null}
    </div>
  );
}

export function PrintersView({ ctx, printers, templates, devices, locations, incoming, jobs, defaultPrinterId, paper }: { ctx: BridgeContext; printers: PrinterView[]; templates: TemplateView[]; devices: DeviceView[]; locations: LocationRow[]; incoming: PrintRequestView[]; jobs: JobView[]; defaultPrinterId: string | null; paper: BridgeSettings["productLabelPaper"] }) {
  const labelPrinters = printers.filter((p) => p.purpose === "labels" || p.purpose === "shipping");
  const { run, pending } = useAction();
  const [openJob, setOpenJob] = useState<JobView | null>(null);
  return (
    <>
      <AutoRefresh ms={15_000} />
      <PageHeader
        title="Printers & Queue"
        subtitle="Pair once. Authorise in Threadflo. The helper sends jobs automatically."
        actions={ctx.canManage ? <Link className="br-btn" href={devices.length ? "/printers/add" : "/devices?pair=1"}><Plus />Add printer</Link> : null}
      />

      {incoming.map((r) => <PrintRequestCard key={r.id} request={r} canOperate={ctx.canOperate} />)}
      <div className="br-card pad"><label className="br-field"><span>Threadflo product label v1 · paper size</span><select className="br-select" disabled={!ctx.canManage || !!pending} value={paper} onChange={e => run("/api/bridge/settings", { productLabelPaper: e.target.value }, { method: "PUT", success: "Paper size saved for new jobs" })}>{PRODUCT_LABEL_PAPERS.map(size => <option key={size} value={size}>{size.replace("x", " × ")} mm</option>)}</select></label><p className="br-subtle">New standard product-label jobs use this paper. The piece code prints as a QR code: scan it with a phone or a 2D scanner. Queued jobs stay unchanged. Use Test print to check alignment.</p></div>

      {labelPrinters.length ? <div className="br-card pad"><label className="br-field"><span>Default product-label printer</span><select className="br-select" disabled={!ctx.canManage || !!pending} value={defaultPrinterId ?? ""} onChange={e => run("/api/bridge/settings", { defaultPrinters: { productLabels: e.target.value || null } }, { method: "PUT", success: "Default printer saved" })}><option value="">Choose a printer</option>{labelPrinters.map(p => <option key={p.id} value={p.id}>{p.name} · {p.deviceName}</option>)}</select></label></div> : null}

      {printers.length ? (
        <div className="br-cards">{printers.map((p) => <PrinterCard key={p.id} printer={p} ctx={ctx} locations={locations} />)}</div>
      ) : (
        <div className="br-card">
          <Empty icon={<Printer />} title="No printers yet" action={ctx.canManage ? <Link className="br-btn primary" href={devices.length ? "/printers/add" : "/devices?pair=1"}>{devices.length ? "Add printer" : "Pair a computer first"}</Link> : null}>
            Bridge finds the printers already installed on your paired computers. Pick one and say what it&apos;s for.
          </Empty>
        </div>
      )}

      <Section title="Print queue" action={<Link className="br-link" href="/activity?tab=printing">Full history</Link>}><div className="br-card br-list">{jobs.length ? jobs.map(job => <button type="button" key={job.id} className="br-row" style={{ width: "100%", textAlign: "left", background: "transparent", border: 0 }} onClick={() => setOpenJob(job)}><span className="br-row-main"><strong>{job.title}</strong><span className="br-row-meta">{job.subtitle}</span></span><span>{job.rawStatus === "completed" ? "Sent to print queue" : job.status}</span></button>) : <Empty title="No jobs yet">Phone-authorised requests will appear here automatically.</Empty>}</div></Section>
      {openJob ? <JobDrawer job={openJob} onClose={() => setOpenJob(null)} /> : null}
      <div className="br-callout"><Info /><div><strong>Sent to print queue is not confirmation of physical printing.</strong><p>Check the printer before reprinting an interrupted batch. A reprint keeps the original barcode identity.</p></div></div>
      <details className="br-card pad"><summary>Advanced label layouts</summary>
      <Section title="Saved label layouts">
        <div className="br-card br-list">
          {templates.length
            ? templates.map((t) => <TemplateRow key={t.id} template={t} ctx={ctx} labelPrinters={labelPrinters} businessName={ctx.businessName} />)
            : <Empty title="No templates">Create a template to choose what goes on your labels.</Empty>}
        </div>
        <div className="br-callout">
          <Info />
          <div>Threadflo decides what goes on each label — SKU, barcode and price come from your items in Threadflo. Templates only set the layout, and Bridge prints exactly what Threadflo sends.</div>
        </div>
      </Section>
      </details>
    </>
  );
}
