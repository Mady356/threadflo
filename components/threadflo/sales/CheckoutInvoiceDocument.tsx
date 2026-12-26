"use client";
import { variantLabel } from "@/lib/threadflo/sales-variant";

import { groupCartLines } from "@/lib/threadflo/sales-cart";
import {
  invoiceDate,
  invoiceLineDisplay,
  invoiceReceipts,
} from "@/lib/threadflo/sales-invoice-display";
import {
  issuedReceiptEvents,
  originalCollection,
  originalIssueCredit,
  originalIssuePayment,
  receiptMethodLabel,
} from "@/lib/threadflo/sales-issued-display";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { money } from "../ui";
import { SalesInvoicePaper } from "./SalesInvoicePaper";

export function isStandardIssuedInvoice(record: VisitRecord) {
  const visit = record.document;
  const receipts = invoiceReceipts(record);
  return (
    !visit.exchange &&
    !visit.advanceAllocations?.length &&
    !visit.document.h.apply_return_credit &&
    !Number(record.returned) &&
    !Number(record.adjusted) &&
    !record.exchangeLinks?.length &&
    !receipts.applied.length &&
    !receipts.refunds.length &&
    !receipts.other.length &&
    visit.document.lines.length > 0 &&
    visit.document.lines.every(
      (line) =>
        !line.serviceOnly &&
        !line.sourceSalesOrderId &&
        !line.sourceCustodyId &&
        !Number(line.serviceCharge),
    ) &&
    originalIssueCredit(record) !== null
  );
}

export function CheckoutInvoiceDocument({
  record,
  issuer,
  location,
  onBack,
  onPreview,
}: {
  record: VisitRecord;
  issuer: string;
  location: string;
  onBack: () => void;
  onPreview: () => void;
}) {
  const { h, lines } = record.document.document;
  const reference =
    record.invoice_number || String(h.issued_invoice_number || "Invoice");
  const wholesale = h.sale_type === "Wholesale";
  const received = originalIssuePayment(record);
  const due = originalIssueCredit(record);
  const issues = issuedReceiptEvents(record).filter((event) =>
    originalCollection(event.document),
  );
  const snapshot = issues[0]?.document?.snapshot;
  const methods = issues.length
    ? issues.flatMap((event) => event.rows)
    : record.document.payments;
  const discount = Number(h.discount_ch || 0);
  const itemValues = lines.map((line) => invoiceLineDisplay(record, line));
  const separate =
    discount > 0 && itemValues.every((value) => value.beforeBillDiscount);
  const methodText = methods
    .filter((p) => p.amount > 0)
    .map((p) => receiptMethodLabel(p.mode) + " " + money(p.amount))
    .join(" + ");
  const wholesaleInfo = [
    due && h.due_date ? "Due " + invoiceDate(h.due_date) : "",
    methodText || (received === 0 ? "no receipt yet" : ""),
  ]
    .filter(Boolean)
    .join(" · ");
  const info = wholesale
    ? wholesaleInfo && wholesaleInfo + "."
    : h.tax_inclusive
      ? "GST is included in the item price."
      : received
        ? ""
        : "No payment receipt is created until money is received.";
  const row = (label: string, value: string, total = false) => (
    <div key={label} className={total ? "invoice-receipt-total" : undefined}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  return (
    <SalesInvoicePaper
      record={record}
      issuer={snapshot?.issuer || issuer || "Issuer not recorded"}
      reference={reference}
      node={!wholesale ? "2956:28861" : received ? "2956:28924" : "2956:29006"}
      onBack={onBack}
      onPreview={onPreview}
    >
      <dl>
        {row("Customer", String(h.customer_name || "Walk-in"))}
        {row("Issued", invoiceDate(h.date))}
        {row(
          "Selling from",
          snapshot?.location || location || "Location not recorded",
        )}
      </dl>
      <h2>Items</h2>
      {groupCartLines(lines).map((group) => {
        const line = group[0];
        const amounts = group.map((l) => invoiceLineDisplay(record, l).amount);
        const quantity = group.reduce((n, l) => n + Number(l.qty), 0);
        const detail =
          [line.pieceColour, line.pieceSize || line.size]
            .filter(Boolean)
            .join(" / ") || variantLabel(line.variant);
        const rate =
          line.rate !== "" &&
          line.rate != null &&
          Number.isFinite(Number(line.rate))
            ? money(Number(line.rate))
            : "Rate not recorded";
        return (
          <div className="checkout-invoice-line" key={line.id}>
            <span>
              {line.name || line.code || "Item"}
              <small>
                {[detail, quantity + " × " + rate].filter(Boolean).join(" · ")}
              </small>
            </span>
            <span>
              {amounts.some((value) => value === undefined)
                ? "—"
                : money(
                    amounts.reduce<number>(
                      (n, v) => n + Math.round(Number(v) * 100),
                      0,
                    ) / 100,
                  )}
            </span>
          </div>
        );
      })}
      <dl>
        {separate &&
          row(
            "Items",
            money(
              itemValues.reduce(
                (n, v) => n + Math.round(Number(v.amount) * 100),
                0,
              ) / 100,
            ),
          )}
        {discount > 0 &&
          row(
            separate ? "Bill discount" : "Bill discount included",
            (separate ? "−" : "") + money(discount),
          )}
        {row("Invoice total", money(record.total), true)}
        {row(
          !wholesale && methods.length === 1
            ? "Received · " + receiptMethodLabel(methods[0].mode)
            : "Received",
          received === null ? "Unavailable" : money(received),
        )}
        {row("Outstanding", due === null ? "Unavailable" : money(due), true)}
      </dl>
      {info && <small>{info}</small>}
    </SalesInvoicePaper>
  );
}
