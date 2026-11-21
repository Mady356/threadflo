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
  receiptQuantity,
  receivingAllocations,
  receivingErrors,
  setReceivingQuantity,
  receiptSummary,
  receivingVariantPlan,
} from "@/lib/threadflo/purchase-receiving";
import type { ReceiptPartition } from "@/lib/threadflo/receipt-partitions";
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
        context={`${doc.h.supplier_name || "Supplier not selected"} · ${doc.h.bill_no || "Unnumbered invoice"}`}
        onBack={onClose}
        backLabel="Back to purchase"
        backDisabled={busy}
      />
      <div className="purchase-receiving-content" data-figma-node="2387:4277">
        <p className="purchase-receiving-count">
          {doc.lines.length} items ·{" "}
          {doc.lines
            .map((line) => `${number(line.qty)} ${line.unit || "pcs"}`)
            .join(" + ")}{" "}
          invoiced
        </p>
        {doc.lines.map((line) => {
          const rows = receivingAllocations(line, defaultLocation),
            received = receiptQuantity(line),
            pending = Math.max(
              0,
              Math.round((number(line.qty) - received) * 1000) / 1000,
            ),
            variants = [
              ...new Set(
                rows
                  .map((row) =>
                    [row.colour, row.size].filter(Boolean).join(" · "),
                  )
                  .filter(Boolean),
              ),
            ];
          return (
            <article key={line.id} className="purchase-receipt-card">
              <div className="purchase-receipt-top">
                <div>
                  <strong>{line.name}</strong>
                  <small>
                    {variants.join(" / ") ||
                      String(line.supplierCode || line.code || "")}
                  </small>
                </div>
                <label className="purchase-received-field">
                  <span>Received</span>
                  <input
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
                  />
                </label>
              </div>
              <div className="purchase-receipt-invoiced">
                <span>Invoiced</span>
                <b>
                  {number(line.qty)} {String(line.unit || "pcs")}
                </b>
                {pending > 0 ? <small>{pending} pending</small> : null}
              </div>
              <ReceiptAllocations
                line={line}
                defaultLocation={defaultLocation}
                locations={locations}
                disabled={busy || readOnly}
                onChange={(rows) => allocations(line.id, rows)}
              />
            </article>
          );
        })}
        <p>{receiptSummary(doc)}</p>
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
      </PrimaryActionBar>
    </ProductionFlow>
  );
}
