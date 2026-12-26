"use client";
import { useState } from "react";
import { Button, TaskHeader } from "../ui";
import { PrimaryActionBar } from "../foundation";
import { ProductionFlow } from "../production/ProductionFlow";
import {
  number,
  type VoucherDocument,
  type VoucherLine,
} from "@/lib/threadflo/voucher-config";
import {
  receivingAllocations,
  receivingErrors,
  setReceivingQuantity,
  receiptInvoicedSummary,
  receiptProgressSummary,
  receiptSummary,
  receiptVariantSummary,
  pendingReceiptSummary,
  receivingVariantPlan,
} from "@/lib/threadflo/purchase-receiving";
import { receiptPartitions, type ReceiptPartition } from "@/lib/threadflo/receipt-partitions";
import type { Place } from "../PlaceSelect";
import "./purchase-receiving.css";
import { ReceiptAllocations } from "./ReceiptAllocations";

export function ReceivedItems({
  doc,
  locations,
  update,
  onClose,
  onContinue,
  busy = false,
  label = "Continue",
  error,
  readOnly = false,
  recovery,
  onSaveDraft, photoFor, onPhoto, tax, total,
}: {
  doc: VoucherDocument;
  locations: Place[];
  update: (fn: (doc: VoucherDocument) => void) => void;
  onClose: () => void;
  onContinue: () => void;
  busy?: boolean;
  label?: string;
  error?: string;
  readOnly?: boolean;
  recovery?: () => void;
  onSaveDraft?: () => void;
  photoFor?: (line: VoucherLine) => string | undefined;
  onPhoto?: (index: number) => void;
  /** Step 2 of a new purchase: what Confirm purchase will record. */
  tax?: string;
  total?: string;
}) {
  const [checked, setChecked] = useState(false),
    defaultLocation = String(doc.h.godown || ""),
    errors = receivingErrors(
      doc.lines,
      defaultLocation,
      locations.map((place) => place.id),
    );
  function patch(id: string, fn: (line: VoucherLine) => VoucherLine) {
    update((value) => {
      value.lines = value.lines.map((line) =>
        line.id === id ? fn(line) : line,
      );
    });
  }
  function allocations(id: string, rows: ReceiptPartition[]) {
    patch(id, (line) => ({
      ...line,
      receiptVariantPlan: receivingVariantPlan(line),
      receiptPartitions: JSON.stringify(rows),
    }));
  }
  return (
    <ProductionFlow label="Received items" onClose={onClose} locked={busy}>
      <TaskHeader
        title="Received items"
        context={onPhoto ? "Step 2 of 2 · Receive" : `${doc.h.supplier_name || "Supplier not selected"} · ${doc.h.bill_no || "Unnumbered invoice"}`}
        onBack={onClose}
        backLabel="Back to purchase"
        backDisabled={busy}
      />
      <div className="purchase-receiving-content" data-article-receiving={Boolean(onPhoto) || undefined} data-figma-node={onPhoto ? "2873:92645" : "2387:4277"}>
        <p className="purchase-receiving-count">
          {doc.lines.length} {doc.lines.length === 1 ? "item" : "items"} ·{" "}
          {receiptInvoicedSummary(doc)} invoiced
        </p>
        {doc.lines.map((line, index) => {
          const picture = photoFor?.(line);
          const plannedVariants = receiptVariantSummary(line);
          const showPlan = onPhoto && plannedVariants &&
            (number(line.receivedQty ?? line.qty) !== number(line.qty) || receiptPartitions(line).some(part => part.colour));

          const receivedParts = receivingAllocations(line, defaultLocation);
          const pending = onPhoto ? pendingReceiptSummary(line, receivedParts) : "";
          const quantities = new Map<string, number>();
          for (const row of receivedParts) {
            const name = [row.colour, row.size].filter(Boolean).join(" / ");
            if (row.quantity > 0) quantities.set(name, (quantities.get(name) || 0) + row.quantity);
          }
          const sizeSummary = [...quantities].map(([name, qty]) => name ? name + " · " + qty
            : quantities.size > 1 ? qty + " " + (line.unit || "pcs") + " size not set" : "Size not set").join(" · ");
          const split = new Set(receivedParts.map(row => row.location)).size > 1;
          const receivedInput = <input
            aria-label={`Received ${line.name}`}
            type="number"
            inputMode="decimal"
            min="0"
            max={number(line.qty)}
            step="any"
            disabled={busy || readOnly}
            value={String(line.receivedQty ?? line.qty)}
            onChange={(event) =>
              patch(line.id, (current) =>
                setReceivingQuantity(
                  current,
                  event.target.value,
                  defaultLocation,
                ),
              )
            }
          />;
          return (
            <article key={line.id} className="purchase-receipt-card">
              {onPhoto ? <button type="button" className="purchase-photo-slot" aria-label={`${picture ? "View" : "Add"} photo for ${line.name}`} onClick={() => onPhoto(index)}>
                {picture ? <img src={picture} alt="" /> : <><img src="/approved/icons/plus.svg" width="18" height="18" alt="" /><small>Add photo</small></>}
              </button> : null}
              <div className="purchase-receipt-top">
                <div>
                  <strong>{line.name}</strong>
                  <small>
                    {onPhoto ? `Invoiced · ${number(line.qty)} ${line.unit || "pcs"}` : receiptVariantSummary(line) ||
                      String(line.supplierCode || line.code || "")}
                  </small>
                </div>
                {split ? <label className="purchase-received-field">
                  <span>Received</span>
                  {receivedInput}
                </label> : null}
              </div>
              {onPhoto ? <div className="purchase-received-sizes">{line.unit === "pcs" || quantities.size > 1 || receivedParts.some(part => part.size || part.colour) ? sizeSummary : null}</div> :
              <div className="purchase-receipt-invoiced">
                <span>Invoiced</span>
                <b>
                  {number(line.qty)} {String(line.unit || "pcs")}
                </b>
              </div>}
              {pending ? <details className="purchase-pending-sizes">
                <summary>{pending}</summary>
                {plannedVariants && <small className="purchase-invoiced-variants">Invoiced sizes · {plannedVariants}</small>}
              </details> : showPlan ? <small className="purchase-invoiced-variants"><span>Invoiced sizes · </span>{plannedVariants}</small> : null}
              <ReceiptAllocations
                line={line}
                defaultLocation={defaultLocation}
                locations={locations}
                disabled={busy || readOnly}
                onChange={(rows) => allocations(line.id, rows)}
                received={split ? undefined : receivedInput}
              />
            </article>
          );
        })}
        {!onSaveDraft ? <p className="purchase-receiving-summary">{receiptProgressSummary(doc)}</p> : null}
        {error ? <p role="alert">{error}</p> : null}
        {error && recovery ? (
          <Button variant="navigation" disabled={busy} onClick={recovery}>
            Check original receipt state
          </Button>
        ) : null}
        {checked && errors.length ? (
          <ul role="alert" className="retail-error">
            {errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        ) : null}
      </div>
      <PrimaryActionBar flow>
        {onSaveDraft ? <div className="purchase-receiving-total">
          <small className="purchase-receiving-summary">{doc.lines.some(line => number(line.receivedQty ?? line.qty) < number(line.qty))
            ? receiptProgressSummary(doc) : receiptSummary(doc)}{tax ? ` · incl. ${tax} GST` : ""}</small>
          {total ? <strong>{total}</strong> : null}
        </div> : null}
        <Button
          variant="primary"
          loading={busy}
          onClick={() => {
            setChecked(true);
            if (errors.length) return;
            update((value) => {
              value.h.physical_receipt_confirmed = true;
              value.h.purchase_receiving_version = 1;
              for (const line of value.lines)
                line.receiptPartitions = JSON.stringify(
                  receivingAllocations(line, String(value.h.godown || "")),
                );
            });
            onContinue();
          }}
        >
          {label}
        </Button>
        {onSaveDraft ? <Button disabled={busy} onClick={onSaveDraft}>Save draft</Button> : null}
      </PrimaryActionBar>
    </ProductionFlow>
  );
}
