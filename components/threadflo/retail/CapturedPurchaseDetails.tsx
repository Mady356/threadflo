"use client";

import { useState } from "react";
import type { InvoiceOCRLineItem } from "@/lib/invoice-ocr";
import type {
  VoucherDocument,
  VoucherLine,
} from "@/lib/threadflo/voucher-config";
import {
  Button,
  EditableField,
  Sheet,
  TaskHeader,
  money,
} from "../ui";
import { PrimaryActionBar } from "../foundation";
import { ProductionFlow } from "../production/ProductionFlow";

type DetailKey = "qty" | "rate" | "hsn" | "gst" | "disc";
type Edits = Record<DetailKey, string>;

function editableValues(line: VoucherLine): Edits {
  return {
    qty: String(line.qty ?? ""),
    rate: String(line.rate ?? ""),
    hsn: String(line.hsn ?? ""),
    gst: String(line.gst ?? ""),
    disc: String(line.disc ?? ""),
  };
}

export function CapturedPurchaseDetails({
  line,
  source,
  update,
  close,
}: {
  line: VoucherLine;
  source: InvoiceOCRLineItem;
  update: (change: (document: VoucherDocument) => void) => void;
  close: () => void;
}) {
  const [edits, setEdits] = useState<Edits | null>(null);
  const [error, setError] = useState("");
  const unit = line.unit || "pcs";
  const shortUnit = (value: string) => (value === "pcs" ? "pc" : value);
  const fields: [DetailKey, string][] = [
    ["qty", "Quantity · " + unit],
    ["rate", "Purchase rate · ₹ / " + shortUnit(String(unit))],
    ["hsn", "HSN"],
    ["gst", "GST rate"],
    ["disc", "Item discount"],
  ];
  const rows = [
    [
      "Quantity",
      source.quantity == null
        ? "—"
        : [source.quantity, source.unit]
            .filter((v) => v != null && v !== "")
            .join(" "),
    ],
    [
      "Purchase rate",
      source.rate == null
        ? "—"
        : money(source.rate) +
          (source.unit ? " / " + shortUnit(source.unit) : ""),
    ],
    [
      "Discount",
      source.discount_percent == null ? "—" : source.discount_percent + "%",
    ],
    ["HSN", source.hsn_code || "—"],
    ["GST", source.gst_rate == null ? "—" : source.gst_rate + "%"],
  ];

  function save() {
    if (!edits) return;
    const qty = Number(edits.qty),
      rate = Number(edits.rate);
    if (
      !edits.qty.trim() ||
      !Number.isFinite(qty) ||
      qty <= 0 ||
      !edits.rate.trim() ||
      !Number.isFinite(rate) ||
      rate < 0
    ) {
      setError(
        "Enter a positive quantity and a purchase rate of zero or more.",
      );
      return;
    }
    if (edits.hsn && !/^\d{4}(?:\d{2})?(?:\d{2})?$/.test(edits.hsn)) {
      setError("Use a 4, 6 or 8 digit HSN, or leave it blank for review.");
      return;
    }
    if (
      [edits.gst, edits.disc].some(
        (value) =>
          !Number.isFinite(Number(value)) ||
          Number(value) < 0 ||
          Number(value) > 100,
      )
    ) {
      setError("Enter percentages between 0 and 100.");
      return;
    }
    update((doc) => {
      const current = doc.lines.find((row) => row.id === line.id);
      if (!current) return;
      if (qty !== Number(current.qty)) doc.h.physical_receipt_confirmed = false;
      Object.assign(current, {
        qty,
        rate,
        hsn: edits.hsn,
        gst: edits.gst === "" ? "" : Number(edits.gst),
        disc: Number(edits.disc),
      });
      delete current.ocrUnresolved;
    });
    setEdits(null);
    close();
  }

  return (
    <ProductionFlow
      label="Captured details"
      onClose={close}
      className="purchase-captured-details"
    >
      <TaskHeader title="Captured details" onBack={close} />
      <div className="purchase-captured-content" data-figma-node="2877:32469">
        <section>
          <h2>{source.raw_description || line.name}</h2>
          {source.supplier_code && (
            <small>Supplier article · {source.supplier_code}</small>
          )}
        </section>
        <h3>From invoice</h3>
        <dl>
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <PrimaryActionBar flow>
        <small>Captured from this invoice</small>
        <Button variant="primary" onClick={close}>
          Done
        </Button>
        <Button variant="navigation"
          onClick={() => {
            setError("");
            setEdits(editableValues(line));
          }}
        >
          Edit purchase details
        </Button>
      </PrimaryActionBar>
      {edits && (
        <Sheet
          title={"Invoice item · " + (source.supplier_code || line.name)}
          compact
          initialFocus="container"
          headerAction={<></>}
          className="purchase-captured-editor"
          onClose={() => setEdits(null)}
        >
          <form
            data-figma-node="2877:59078"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            {fields.map(([key, label]) => (
              <EditableField key={key} label={label}>
                <div className="purchase-captured-input">
                  <input
                    aria-label={label}
                    inputMode={key === "hsn" ? "numeric" : "decimal"}
                    placeholder="—"
                    value={edits[key]}
                    onChange={(event) => {
                      setError("");
                      setEdits({ ...edits, [key]: event.target.value });
                    }}
                  />
                  {(key === "gst" || key === "disc") && edits[key] && (
                    <span aria-hidden="true">%</span>
                  )}
                </div>
              </EditableField>
            ))}
            {error && <p role="alert">{error}</p>}
            <Button type="submit" variant="primary">
              Save changes
            </Button>
            <Button type="button" onClick={() => setEdits(null)}>
              Cancel
            </Button>
          </form>
        </Sheet>
      )}
    </ProductionFlow>
  );
}
