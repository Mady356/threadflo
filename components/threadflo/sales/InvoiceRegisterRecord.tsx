"use client";

import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { invoiceBalance } from "@/lib/threadflo/sales-finance";
import { invoiceLineDisplay, invoicePaymentStatus } from "@/lib/threadflo/sales-invoice-display";
import { issuedReceiptEvents, receiptDateShort } from "@/lib/threadflo/sales-issued-display";
import { groupCartLines } from "@/lib/threadflo/sales-cart";
import { Button, RecordIdentity, money } from "../ui";
import { FullScreenTask } from "../FullScreenTask";

export function InvoiceRegisterRecord({ record, onBack, onCollect, onInvoice, onReceipt }: {
  record: VisitRecord;
  onBack: () => void;
  onCollect: () => void;
  onInvoice: () => void;
  onReceipt: (event: string) => void;
}) {
  const { h, lines } = record.document.document;
  const balance = invoiceBalance(record);
  const events = issuedReceiptEvents(record).sort((a, b) =>
    a.date.slice(0, 10).localeCompare(b.date.slice(0, 10)) ||
    a.rows[0].created_at.localeCompare(b.rows[0].created_at) ||
    a.id.localeCompare(b.id),
  );
  const received = events.reduce((sum, event) => sum + Math.round(event.amount * 100), 0) / 100;
  const status = invoicePaymentStatus(record);
  const valueRow = (label: string, amount: number) => (
    <div className="tf-review-value"><span>{label}</span><span>{money(amount)}</span></div>
  );
  const reference = record.invoice_number || String(h.issued_invoice_number || "Invoice");
  return (
    <FullScreenTask title="Invoice record" context={reference + " · " + (h.customer_name || "Walk-in")}
      className="checkout-native-task" node={balance === 0 ? "2959:31746" : events.length > 1 ? "2959:31495" : "2959:31253"}
      onBack={onBack}
      footer={<>
        <Button variant="primary" onClick={balance > 0 ? onCollect : onInvoice}>{balance > 0 ? "Record payment" : "View invoice"}</Button>
        <Button onClick={onBack}>Done</Button>
      </>}>
      <small className="invoice-register-status">{status === "Paid" ? "Paid in full" : status}</small>
      {valueRow("Invoice total", record.total)}
      {record.receipts ? valueRow("Received", received) : <p role="status">Receipt history unavailable</p>}
      {Number(record.returned) > 0 && valueRow("Returned", record.returned)}
      {Number(record.adjusted) > 0 && valueRow("Adjusted", Number(record.adjusted))}
      {valueRow("Outstanding", balance)}
      <h2>Items</h2>
      {groupCartLines(lines).map(group => {
        const line = group[0], amounts = group.map(row => invoiceLineDisplay(record, row).amount);
        const amount = amounts.some(value => value === undefined) ? "—" : money(amounts.reduce<number>((n,v) => n + Math.round(Number(v) * 100), 0) / 100);
        const quantity = group.reduce((n,row) => n + Number(row.qty), 0);
        return <div key={line.id} className="tf-directory-row">
          <RecordIdentity name={line.name} detail={[line.pieceColour, line.size, quantity + " " + (line.unit || "pcs")].filter(Boolean).join(" · ")} />
          <span className="tf-directory-value">{amount}</span>
        </div>;
      })}
      {Number(h.discount_ch) > 0 && valueRow("Bill discount", -Number(h.discount_ch))}
      <h2>Linked payments</h2>
      {events.map(event => {
        const document = event.document;
        const content = <><RecordIdentity name={document?.reference || "Payment"} detail={[event.rows.map(row => row.mode).join(" + "), receiptDateShort(event.date)].filter(Boolean).join(" · ")} />
          <span className="tf-directory-value">{money(event.amount)}</span></>;
        return document
          ? <button key={event.id} className="tf-directory-row" type="button" onClick={() => onReceipt(document.event_id)}>{content}</button>
          : <div key={event.id} className="tf-directory-row">{content}</div>;
      })}
      <button className="tf-directory-row" type="button" onClick={onInvoice}>
        <RecordIdentity name="Sales invoice" detail="View issued document" /><span aria-hidden="true">›</span>
      </button>
    </FullScreenTask>
  );
}
