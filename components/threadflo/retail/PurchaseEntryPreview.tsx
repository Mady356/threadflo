"use client";
import { useState, useEffect, useRef } from "react";
import {
  type VoucherDocument,
  calculate,
} from "@/lib/threadflo/voucher-config";
import { invoiceInterstate } from "@/lib/threadflo/purchase-invoice";
import {
  receivingAllocations,
  receiptSummary,
} from "@/lib/threadflo/purchase-receiving";
import { PurchaseInvoiceDocument } from "../PurchaseInvoiceDocument";
import { Button, TaskHeader } from "../ui";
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
  readOnly = false,
}: {
  doc: VoucherDocument;
  location: string;
  busy: boolean;
  errors: string[];
  back: () => void;
  confirm: () => void;
  readOnly?: boolean;
}) {
  const [expanded, setExpanded] = useState(false),
    totals = calculate(doc, invoiceInterstate(doc));
  const bootstrap = useWorkspaceBootstrap(),
    buyer = bootstrap.data?.entities.find(
      (entity) => entity.id === doc.h.company_entity_id,
    );
  const receivingPlaces = new Set(
    doc.lines.flatMap((line) =>
      receivingAllocations(line, String(doc.h.godown || ""))
        .filter((part) => part.quantity > 0)
        .map((part) => part.location),
    ),
  ).size;
  const partial = doc.lines.some(
    (line) => Number(line.receivedQty ?? line.qty) < Number(line.qty),
  );
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = content.current;
    if (!element) return;
    const resize = () =>
      element.style.setProperty(
        "--wf-document-scale",
        String(Math.min(1, (element.clientWidth - 40) / 595)),
      );
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <ProductionFlow label="Purchase entry preview" locked={busy} onClose={back}>
      <TaskHeader
        title="Purchase entry"
        context={
          readOnly ? String(doc.h.bill_no || "") : "Preview before confirming"
        }
        onBack={back}
        backLabel={
          readOnly ? "Back to recorded purchase" : "Back to edit purchase"
        }
        backDisabled={busy}
      />
      <div className="wf-document-preview" ref={content}>
        {partial || receivingPlaces > 1 ? (
          <p className="purchase-preview-receiving-summary">
            {receiptSummary(doc)} ·{" "}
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
          />
        </div>
        <button
          className="wf-text-action"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded
            ? "Fit document"
            : "Full document · open to read all details"}
        </button>
      </div>
      {errors.length ? (
        <p className="wf-preview-error" role="alert">
          {errors.join(" ")}
        </p>
      ) : null}
      <PrimaryActionBar flow>
        <Button
          variant="primary"
          disabled={busy || errors.length > 0 || !Number.isFinite(totals.net)}
          onClick={confirm}
        >
          {readOnly
            ? "Share purchase files"
            : busy
              ? "Recording…"
              : "Confirm purchase"}
        </Button>
        {!readOnly ? (
          <Button disabled={busy} onClick={back}>
            Back to edit
          </Button>
        ) : null}
      </PrimaryActionBar>
    </ProductionFlow>
  );
}
