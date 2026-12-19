"use client";
import { useState, useEffect, useRef } from "react";
import {
  type VoucherDocument,
  calculate,
} from "@/lib/threadflo/voucher-config";
import { invoiceInterstate } from "@/lib/threadflo/purchase-invoice";
import {
  receivingLocationIds,
  receiptSummary,
  receiptInvoicedSummary,
  receiptProgressSummary,
} from "@/lib/threadflo/purchase-receiving";
import { PurchaseInvoiceDocument } from "../PurchaseInvoiceDocument";
import { PurchaseInvoiceActions } from "./PurchaseDocumentActions";
import { PurchaseEntrySummary } from "./PurchaseEntrySummary";
import { Button, TaskHeader, money } from "../ui";
import { PrimaryActionBar } from "../foundation";
import { ProductionFlow } from "../production/ProductionFlow";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";

/** A pure projection of the reviewed draft. Only the final button can post. */
export function PurchaseEntryPreview({
  doc,
  location,
  busy,
  errors,
  back,
  confirm,
  invoice,
  readOnly = false,
  notice,
}: {
  doc: VoucherDocument;
  location: string;
  busy: boolean;
  errors: string[];
  back: () => void;
  /** Outcome of the last Confirm purchase attempt, shown where staff pressed it. */
  notice?: string;
} & ({ readOnly?: false; confirm: () => void; invoice?: never } | { readOnly: true; invoice?: File; confirm?: never })) {
  const [showPaper, setShowPaper] = useState(readOnly),
    [expanded, setExpanded] = useState(false),
    [singlePage, setSinglePage] = useState(false),
    totals = calculate(doc, invoiceInterstate(doc));
  const bootstrap = useWorkspaceBootstrap(),
    buyer = bootstrap.data?.entities.find(
      (entity) => entity.id === doc.h.company_entity_id,
    );
  const receivingPlaces = receivingLocationIds(doc).length;
  const partial = doc.lines.some(
    (line) => Number(line.receivedQty ?? line.qty) < Number(line.qty),
  );
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = content.current,
      paper = element?.querySelector<HTMLElement>(".pi-preview-paper");
    if (!element || !paper) return;
    const resize = () => {
      const style = getComputedStyle(element),
        available = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        scale = Math.min(1, Math.max(0, available) / 595);
      element.style.setProperty("--wf-document-scale", String(scale));
      // The fit frame follows the complete live document, including long
      // descriptions/remarks. It never clips content into a pretend A4 page.
      element.style.setProperty("--wf-document-height", `${Math.max(842, paper.offsetHeight) * scale}px`);
      setSinglePage(paper.offsetHeight <= 842);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    observer.observe(paper);
    return () => observer.disconnect();
  }, [showPaper]);
  function goBack() {
    if (expanded) setExpanded(false);
    else if (showPaper && !readOnly) setShowPaper(false);
    else back();
  }
  return (
    <ProductionFlow label="Purchase entry preview" locked={busy} onClose={goBack}>
      <TaskHeader
        title={readOnly ? "Purchase invoice" : "Purchase entry"}
        context={
          expanded ? "Full document" : showPaper && !readOnly ? "Document preview" : undefined
        }
        onBack={goBack}
        backLabel={
          expanded ? "Back to preview" : readOnly ? "Back to recorded purchase" : showPaper ? "Return to purchase summary" : "Return to purchase items"
        }
        backDisabled={busy}
      />
      {!showPaper ? <PurchaseEntrySummary doc={doc} location={receivingPlaces > 1 ? receivingPlaces + " locations" : location} showDocument={() => setShowPaper(true)} /> :
      <div className="wf-document-preview purchase-entry-document-preview" ref={content}>
        {partial || receivingPlaces > 1 ? (
          <p className="purchase-preview-receiving-summary">
            {partial ? receiptProgressSummary(doc) : receiptSummary(doc)} ·{" "}
            {partial
              ? "invoice unchanged"
              : `${receivingPlaces} receiving locations`}
          </p>
        ) : null}
        <div className={expanded ? "wf-document-full" : "wf-document-fit"}>
          <PurchaseInvoiceDocument
            doc={doc}
            buyer={{
              name: buyer?.name || bootstrap.data?.business.name,
              gstin: buyer?.gstin,
            }}
            location={
              receivingPlaces > 1
                ? `${receivingPlaces} locations · see Received items`
                : partial
                  ? `${location} · ${receiptSummary(doc)}`
                  : location
            }
            preview
            compactPreview
            recordedInvoice={readOnly}
            singlePagePreview={singlePage}
          />
          {!expanded && <button type="button" className="purchase-paper-zoom"
            aria-label="Full document · open to read all details" title="Open full document"
            aria-expanded={false} onClick={() => setExpanded(true)} />}
        </div>
      </div>}
      {errors.length ? (
        <p className="wf-preview-error" role="alert">
          {errors.join(" ")}
        </p>
      ) : null}
      {notice && !readOnly ? <p className="wf-preview-error" role="alert">{notice}</p> : null}
      {readOnly && !expanded ? <PurchaseInvoiceActions doc={doc} invoice={invoice} onDone={back} /> : <PrimaryActionBar flow>
        {expanded ? <Button onClick={() => setExpanded(false)}>Close preview</Button> : showPaper ? <Button onClick={() => setShowPaper(false)}>Back to summary</Button> : <>
          <div className="purchase-summary-footer"><small>{doc.lines.length} {doc.lines.length === 1 ? "item" : "items"} · {receiptInvoicedSummary(doc)}</small><strong>{money(totals.net)}</strong></div>
        <Button
          variant="primary"
          disabled={busy || errors.length > 0 || !Number.isFinite(totals.net)}
          onClick={confirm}
        >
          {busy
              ? "Recording…"
              : "Confirm purchase"}
        </Button>
          <Button variant="navigation" className="purchase-summary-back" disabled={busy} onClick={back}>
            Back to items
          </Button>
        </>}
      </PrimaryActionBar>}
    </ProductionFlow>
  );
}
