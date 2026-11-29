"use client";
import { useId } from "react";
import {
  calculate,
  type VoucherDocument,
} from "@/lib/threadflo/voucher-config";
import {
  invoiceInterstate,
  invoiceTaxSummary,
} from "@/lib/threadflo/purchase-invoice";
import {
  receiptSummary,
  receiptVariantSummary,
} from "@/lib/threadflo/purchase-receiving";
import { money } from "../ui";

export function PurchaseEntrySummary({
  doc,
  location,
  showDocument,
}: {
  doc: VoucherDocument;
  location: string;
  showDocument: () => void;
}) {
  const totalId = useId();
  const totals = calculate(doc, invoiceInterstate(doc));
  const taxRates = [...new Set(invoiceTaxSummary(doc).map((row) => row.rate))];
  const rate = taxRates.length === 1 ? taxRates[0] : undefined;
  const dateValue = String(doc.h.date || "");
  const date = new Date(dateValue + "T00:00:00Z");
  const displayDate = Number.isNaN(date.getTime())
    ? dateValue
    : date.toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      });
  const taxRow = (name: string, amount: number, fraction: number) => (
    <div className="purchase-summary-value">
      <span>
        {name}
        {rate !== undefined
          ? " " + Number((rate * fraction).toFixed(3)) + "%"
          : ""}
      </span>
      <strong>{money(amount)}</strong>
    </div>
  );
  return (
    <div className="purchase-entry-summary">
      <section>
        <h2>Supplier</h2>
        <strong>{doc.h.supplier_name || "Supplier not selected"}</strong>
        <small>
          {[doc.h.bill_no, displayDate].filter(Boolean).join(" · ")}
        </small>
      </section>
      <section>
        <h2>Items</h2>
        {totals.lines.map((line) => (
          <div className="purchase-summary-item" key={line.id}>
            <span>
              <strong>{line.supplierCode || line.name}</strong>
              <small>
                {[
                  line.qty + " " + (line.unit || "pcs"),
                  receiptVariantSummary(line),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </span>
            <strong>{money(line.taxable)}</strong>
          </div>
        ))}
      </section>
      <section>
        <h2>Tax breakdown</h2>
        <div className="purchase-summary-value">
          <span>Taxable amount</span>
          <strong>{money(totals.taxable)}</strong>
        </div>
        {invoiceInterstate(doc) ? (
          taxRow("IGST", totals.igst, 1)
        ) : (
          <>
            {taxRow("CGST", totals.cgst, 0.5)}
            {taxRow("SGST", totals.sgst, 0.5)}
          </>
        )}
        {doc.h.reverse ? <small>Reverse charge</small> : null}
        {(
          [
            ["TCS", totals.tcs],
            ["TDS", -totals.tds],
            ["Rounding", totals.round],
          ] as const
        ).map(([title, amount]) =>
          Math.abs(amount) >= 0.005 ? (
            <div className="purchase-summary-value" key={title}>
              <span>{title}</span>
              <strong>{money(amount)}</strong>
            </div>
          ) : null,
        )}
      </section>
      <button type="button" className="purchase-summary-total" aria-label="View purchase document" title="View purchase document" aria-describedby={totalId} onClick={showDocument}>
        <span>Total</span>
        <strong id={totalId}>{money(totals.net)}</strong>
      </button>
      <p>
        {receiptSummary(doc)
          .replaceAll(" pcs received", " pieces")
          .replaceAll(" received", "")}{" "}
        · {location}
      </p>
    </div>
  );
}
