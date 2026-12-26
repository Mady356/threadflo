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
import { documentDate, PurchaseDocumentSummary, PurchaseInvoiceActions } from "./PurchaseDocumentActions";
import { Button, TaskHeader, money } from "../ui";
import { PrimaryActionBar } from "../foundation";
import { ProductionFlow } from "../production/ProductionFlow";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";

/** The recorded purchase invoice: the facts at phone size, then the document itself. */
export function PurchaseEntryPreview({
  doc,
  location,
  back,
  invoice,
}: {
  doc: VoucherDocument;
  location: string;
  back: () => void;
  invoice?: File;
}) {
  const [expanded, setExpanded] = useState(false),
    [singlePage, setSinglePage] = useState(false),
    [pdf, setPdf] = useState<string | null>("");
  useEffect(() => () => { if (pdf) URL.revokeObjectURL(pdf); }, [pdf]);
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
  }, []);
  function goBack() {
    if (expanded) setExpanded(false);
    else back();
  }
  return (
    <ProductionFlow label="Purchase invoice" onClose={goBack}>
      <TaskHeader
        title="Purchase invoice"
        context={expanded ? "Full document" : undefined}
        onBack={goBack}
        backLabel={expanded ? "Back to purchase invoice" : "Back to recorded purchase"}
      />
      <div className="wf-document-preview purchase-entry-document-preview" ref={content}>
        {!expanded && <PurchaseDocumentSummary
          title={String(doc.h.supplier_name || "Supplier")}
          detail={[doc.h.vchr || doc.h.bill_no, documentDate(doc.h.date), `${doc.lines.length} ${doc.lines.length === 1 ? "item" : "items"}`, receiptInvoicedSummary(doc)].filter(Boolean).join(" · ")}
          amount={calculate(doc, invoiceInterstate(doc)).net}
          url={pdf || undefined}
          failed={pdf === null}
        />}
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
            recordedInvoice
            singlePagePreview={singlePage}
          />
          {!expanded && <button type="button" className="purchase-paper-zoom"
            aria-label="Full document · open to read all details" title="Open full document"
            aria-expanded={false} onClick={() => setExpanded(true)} />}
        </div>
      </div>
      {expanded ? <PrimaryActionBar flow><Button onClick={() => setExpanded(false)}>Close preview</Button></PrimaryActionBar>
        : <PurchaseInvoiceActions doc={doc} invoice={invoice} onDone={back} onPrepared={file => setPdf(file && URL.createObjectURL(file))} />}
    </ProductionFlow>
  );
}
