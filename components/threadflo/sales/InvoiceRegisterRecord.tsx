"use client";

import Link from "next/link";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { invoiceBalance } from "@/lib/threadflo/sales-finance";
import {
  invoiceDate,
  invoiceLineDisplay,
  invoicePaymentStatus,
  invoiceReceipts,
} from "@/lib/threadflo/sales-invoice-display";
import {
  issuedReceiptEvents,
  receiptDateShort,
  receiptMethodLabel,
} from "@/lib/threadflo/sales-issued-display";
import { groupCartLines } from "@/lib/threadflo/sales-cart";
import { Button, RecordIdentity, money } from "../ui";
import { FullScreenTask } from "../FullScreenTask";

export function InvoiceRegisterRecord({
  record,
  onBack,
  onCollect,
  onInvoice,
  onReceipt,
}: {
  record: VisitRecord;
  onBack: () => void;
  onCollect: () => void;
  onInvoice: () => void;
  onReceipt: (event: string) => void;
}) {
  const { h, lines } = record.document.document;
  const balance = invoiceBalance(record);
  const events = issuedReceiptEvents(record).sort(
    (a, b) =>
      a.date.slice(0, 10).localeCompare(b.date.slice(0, 10)) ||
      a.rows[0].created_at.localeCompare(b.rows[0].created_at) ||
      a.id.localeCompare(b.id),
  );
  const received =
    events.reduce((sum, event) => sum + Math.round(event.amount * 100), 0) /
    100;
  const status = invoicePaymentStatus(record);
  const valueRow = (label: string, amount: number) => (
    <div className="tf-review-value">
      <span>{label}</span>
      <span>{money(amount)}</span>
    </div>
  );
  const reference =
    record.invoice_number || String(h.issued_invoice_number || "Invoice");
  const receipts = invoiceReceipts(record);
  const retailPaid =
    !receipts.applied.length &&
    !receipts.refunds.length &&
    !receipts.other.length &&
    h.sale_type === "Retail" &&
    status === "Paid" &&
    !record.returned &&
    !record.adjusted &&
    !Number(h.discount_ch);
  const items = groupCartLines(lines).map((group) => {
    const line = group[0],
      amounts = group.map((row) => invoiceLineDisplay(record, row).amount);
    const amount = amounts.some((value) => value === undefined)
      ? "—"
      : money(
          amounts.reduce<number>((n, v) => n + Math.round(Number(v) * 100), 0) /
            100,
        );
    const quantity = group.reduce((n, row) => n + Number(row.qty), 0);
    return (
      <div key={line.id} className="tf-directory-row">
        <RecordIdentity
          name={line.name}
          detail={[
            [line.pieceColour, line.pieceSize || line.size]
              .filter(Boolean)
              .join(" / "),
            retailPaid
              ? quantity + " × " + money(Number(line.rate))
              : quantity + " " + (line.unit || "pcs"),
          ]
            .filter(Boolean)
            .join(" · ")}
        />
        <span className="tf-directory-value">{amount}</span>
      </div>
    );
  });
  if (retailPaid) {
    const returnHref =
      "/sales/sales-returns?visit=" + encodeURIComponent(record.id);
    const canReturn = record.lines?.some((line) => line.handed > line.returned);
    return (
      <FullScreenTask
        title="Invoice record"
        context={reference + " · " + (h.customer_name || "Walk-in")}
        className="checkout-native-task retail-invoice-record"
        node="2960:33102"
        onBack={onBack}
        footer={
          <Button variant="primary" onClick={onBack}>
            Done
          </Button>
        }
      >
        <small className="invoice-register-status">
          {[status, invoiceDate(h.date)].filter(Boolean).join(" · ")}
        </small>
        {items}
        {valueRow("Invoice total", record.total)}
        {events.map((event) => {
          const label =
            "Received · " +
            event.rows.map((row) => receiptMethodLabel(row.mode)).join(" + ");
          return event.document ? (
            <button
              key={event.id}
              type="button"
              className="tf-directory-row"
              onClick={() => onReceipt(event.id)}
            >
              <span>{label}</span>
              <span className="tf-directory-value">{money(event.amount)}</span>
            </button>
          ) : (
            <div key={event.id}>{valueRow(label, event.amount)}</div>
          );
        })}
        {!record.receipts && <p role="status">Receipt history unavailable</p>}
        {valueRow("Outstanding", balance)}
        <h2>Actions</h2>
        <button type="button" className="tf-directory-row" onClick={onInvoice}>
          <RecordIdentity name="View invoice" detail="Issued document" />
          <span aria-hidden="true">›</span>
        </button>
        {canReturn && (
          <Link className="tf-directory-row" href={returnHref}>
            <RecordIdentity
              name="Return goods"
              detail="Select original sold pieces"
            />
            <span aria-hidden="true">›</span>
          </Link>
        )}
        {canReturn && record.customer_id && (
          <Link
            className="tf-directory-row"
            href={returnHref + "&mode=exchange"}
          >
            <RecordIdentity
              name="Exchange item"
              detail="Return and choose replacement"
            />
            <span aria-hidden="true">›</span>
          </Link>
        )}
      </FullScreenTask>
    );
  }
  return (
    <FullScreenTask
      title="Invoice record"
      context={reference + " · " + (h.customer_name || "Walk-in")}
      className="checkout-native-task"
      node={
        balance === 0
          ? "2959:31746"
          : events.length > 1
            ? "2959:31495"
            : "2959:31253"
      }
      onBack={onBack}
      footer={
        <>
          <Button
            variant="primary"
            onClick={balance > 0 ? onCollect : onInvoice}
          >
            {balance > 0 ? "Record payment" : "View invoice"}
          </Button>
          <Button onClick={onBack}>Done</Button>
        </>
      }
    >
      <small className="invoice-register-status">
        {status === "Paid" ? "Paid in full" : status}
      </small>
      {valueRow("Invoice total", record.total)}
      {record.receipts ? (
        valueRow("Received", received)
      ) : (
        <p role="status">Receipt history unavailable</p>
      )}
      {Number(record.returned) > 0 && valueRow("Returned", record.returned)}
      {Number(record.adjusted) > 0 &&
        valueRow("Adjusted", Number(record.adjusted))}
      {valueRow("Outstanding", balance)}
      <h2>Items</h2>
      {items}
      {Number(h.discount_ch) > 0 &&
        valueRow("Bill discount", -Number(h.discount_ch))}
      <h2>Linked payments</h2>
      {events.map((event) => {
        const document = event.document;
        const content = (
          <>
            <RecordIdentity
              name={document?.reference || "Payment"}
              detail={[
                event.rows.map((row) => row.mode).join(" + "),
                receiptDateShort(event.date),
              ]
                .filter(Boolean)
                .join(" · ")}
            />
            <span className="tf-directory-value">{money(event.amount)}</span>
          </>
        );
        return document ? (
          <button
            key={event.id}
            className="tf-directory-row"
            type="button"
            onClick={() => onReceipt(document.event_id)}
          >
            {content}
          </button>
        ) : (
          <div key={event.id} className="tf-directory-row">
            {content}
          </div>
        );
      })}
      <button className="tf-directory-row" type="button" onClick={onInvoice}>
        <RecordIdentity name="Sales invoice" detail="View issued document" />
        <span aria-hidden="true">›</span>
      </button>
    </FullScreenTask>
  );
}
