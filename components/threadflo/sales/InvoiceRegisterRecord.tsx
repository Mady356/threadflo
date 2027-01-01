"use client";
import { variantLabel } from "@/lib/threadflo/sales-variant";

import Link from "next/link";
import { useState } from "react";
import { IssuedReturnHistory } from "./IssuedReturnHistory";
import { InvoiceShare } from "./InvoiceShare";
import { PrimaryActionBar } from "../foundation";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { mixedInvoiceServiceCredit } from "@/lib/threadflo/sales-service-correction";
import { invoiceBalance } from "@/lib/threadflo/sales-finance";
import {
  invoiceDate,
  invoiceLineDisplay,
  invoicePaymentStatus,
  invoiceReceipts,
} from "@/lib/threadflo/sales-invoice-display";
import {
  issuedReceiptEvents,
  originalCollection,
  originalIssueCredit,
  receiptDateShort,
  receiptMethodLabel,
} from "@/lib/threadflo/sales-issued-display";
import { groupCartLines } from "@/lib/threadflo/sales-cart";
import { Button, RecordIdentity, TaskHeader, money } from "../ui";
import { FullScreenTask } from "../FullScreenTask";
import { PaymentReminder } from "../checks/PaymentReminder";
import { InvoiceLines } from "../agents/slots";

export function InvoiceRegisterRecord({
  record,
  onBack,
  onCollect,
  onInvoice,
  onReceipt,
  accountReturn,
  onActions,
  originalDocument = false,
  correctionEntry = false,
}: {
  originalDocument?: boolean;
  correctionEntry?: boolean;
  accountReturn?: string;
  onActions?: () => void;
  record: VisitRecord;
  onBack: () => void;
  onCollect: () => void;
  onInvoice: () => void;
  onReceipt: (event: string) => void;
}) {
  const [sharing, setSharing] = useState(false);
  const [shareMessage, setShareMessage] = useState("");
  const { h, lines } = record.document.document;
  const balance = invoiceBalance(record);
  const credit = accountReturn && mixedInvoiceServiceCredit(record);
  const services = lines.filter(line => line.serviceOnly && Number(line.qty) === 1);
  const correctionQuery = new URLSearchParams({ visit: record.id });
  if (accountReturn && services.length === 1) {
    correctionQuery.set("accountReturn", accountReturn);
    correctionQuery.set("service", services[0].id);
  }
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
  const groups = groupCartLines(lines).map((group) => {
    const line = group[0],
      amounts = group.map((row) => invoiceLineDisplay(record, row).amount);
    const amount = amounts.some((value) => value === undefined)
      ? "—"
      : money(
          amounts.reduce<number>((n, v) => n + Math.round(Number(v) * 100), 0) /
            100,
        );
    const quantity = group.reduce((n, row) => n + Number(row.qty), 0);
    return { line, amount, quantity };
  });
  if (accountReturn && originalDocument) {
    const issues = events.filter((event) => originalCollection(event.document));
    const issue = issues[0]?.document?.snapshot;
    const outstanding = originalIssueCredit(record);
    return (
      <section
        className="sales-v2-collection-task invoice-receipt-summary sales-return-document"
        data-figma-node="2967:39216"
      >
        <TaskHeader
          title="Sales invoice"
          context={reference}
          onBack={onBack}
          backIcon="invoice-wholesale"
        />
        <div className="invoice-receipt-body">
          <article>
            <p>
              {issue?.issuer || String(h.seller_name || "Issuer not recorded")}
            </p>
            <h2>Sales invoice · {reference}</h2>
            <dl>
              <div>
                <dt>Customer</dt>
                <dd>{String(h.customer_name || "Walk-in")}</dd>
              </div>
              <div>
                <dt>Issued</dt>
                <dd>{invoiceDate(h.date)}</dd>
              </div>
              <div>
                <dt>Selling from</dt>
                <dd>{issue?.location || "Location not recorded"}</dd>
              </div>
              {groups.map(({ line, quantity, amount }) => (
                <div key={line.id}>
                  <dt>
                    {line.name}
                    {!line.serviceOnly &&
                      " · " + quantity + " " + (quantity === 1 && (line.unit || "pcs") === "pcs" ? "pc" : line.unit || "pcs")}
                  </dt>
                  <dd>{amount}</dd>
                </div>
              ))}
              <div>
                <dt>Invoice total</dt>
                <dd>{money(record.total)}</dd>
              </div>
              {issues.map((event) => (
                <div key={event.id}>
                  <dt>
                    Received ·{" "}
                    {event.rows
                      .map((row) => receiptMethodLabel(row.mode))
                      .join(" + ")}
                  </dt>
                  <dd>{money(event.amount)}</dd>
                </div>
              ))}
              {!issues.length && (
                <div>
                  <dt>Payment at issue</dt>
                  <dd>Details unavailable</dd>
                </div>
              )}
              <div>
                <dt>Outstanding</dt>
                <dd>
                  {outstanding === null ? "Unavailable" : money(outstanding)}
                </dd>
              </div>
            </dl>
            <small>
              {h.tax_inclusive ? "GST included." : "GST as invoiced."} Returns
              and corrections do not change this invoice.
            </small>
            <a
              className="tf-inline-add-action"
              href={`/print/sales-visit/${record.id}`}
              target="_blank"
              rel="noreferrer"
            >
              Open or print PDF ›
            </a>
          </article>
          {shareMessage && <p role="status">{shareMessage}</p>}
        </div>
        <PrimaryActionBar>
          <Button variant="primary" onClick={() => setSharing(true)}>
            Share invoice
          </Button>
          <Button onClick={onBack}>Done</Button>
        </PrimaryActionBar>
        <InvoiceShare
          record={record}
          accountContext
          hideFooter
          open={sharing}
          onOpenChange={setSharing}
          onDone={setShareMessage}
        />
      </section>
    );
  }
  const items = groups.map(({ line, amount, quantity }) => {
    return (
      <div key={line.id} className="tf-directory-row">
        <RecordIdentity
          name={line.name}
          detail={[
            line.serviceOnly
              ? ""
              : [line.pieceColour, line.pieceSize || line.size]
                  .filter(Boolean)
                  .join(" / ") || variantLabel(line.variant),
            line.serviceOnly && accountReturn
              ? quantity + (quantity === 1 ? " service" : " services")
              : retailPaid || accountReturn
                ? quantity + " × " + money(Number(line.rate))
                : quantity + " " + (quantity === 1 && (line.unit || "pcs") === "pcs" ? "pc" : line.unit || "pcs"),
          ]
            .filter(Boolean)
            .join(" · ")}
        />
        <span className="tf-directory-value">{amount}</span>
      </div>
    );
  });
  if (correctionEntry) {
    return <FullScreenTask title="Invoice record"
      context={reference + " · " + (h.customer_name || "Walk-in")}
      className="checkout-native-task retail-invoice-record" node="2960:33174" onBack={onBack}
      footer={<Button variant="primary" onClick={onBack}>Done</Button>}>
      <small className="invoice-register-status">{status}</small>
      {items}
      <button type="button" className="tf-review-value" onClick={onInvoice}
        aria-label={"Open original invoice, total " + money(record.total)}>
        <span>Invoice total</span><span>{money(record.total)}</span>
      </button>
      <Link className="tf-directory-row" href={"/sales/corrections?" + correctionQuery}>
        <RecordIdentity name="Correct amount" detail="Fix a price entered wrongly" />
        <span aria-hidden="true">›</span>
      </Link>
    </FullScreenTask>;
  }
  if (retailPaid || accountReturn) {
    const returnHref =
      "/sales/sales-returns?" +
      new URLSearchParams({
        visit: record.id,
        ...(accountReturn ? { accountReturn } : {}),
      });
    const canReturn = record.lines?.some(
      (line) => !line.snapshot.serviceOnly && line.handed > line.returned,
    );
    return (
      <FullScreenTask
        title="Invoice record"
        context={reference + " · " + (h.customer_name || "Walk-in")}
        className={
          "checkout-native-task retail-invoice-record" +
          (accountReturn ? " more-account-task" : "")
        }
        node={credit ? "2967:39126" : accountReturn ? "2967:38849" : "2960:33102"}
        onBack={onBack}
        footer={
          !accountReturn && (
            <Button variant="primary" onClick={onBack}>
              Done
            </Button>
          )
        }
      >
        <small className="invoice-register-status">
          {[status, invoiceDate(h.date)].filter(Boolean).join(" · ")}
        </small>
        {accountReturn && <h2>Items</h2>}
        {items}
        {valueRow("Invoice total", record.total)}
        {(accountReturn
          ? events.filter((event) => originalCollection(event.document))
          : events
        ).map((event) => {
          const label =
            "Received · " +
            event.rows.map((row) => receiptMethodLabel(row.mode)).join(" + ");
          return event.document ? (
            <button
              key={event.id}
              type="button"
              className={accountReturn ? "tf-review-value" : "tf-directory-row"}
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
        {accountReturn && Number(record.returned) > 0 && (
          <>
            <h2>Return</h2>
            <IssuedReturnHistory
              record={record}
              accountReturn={accountReturn}
            />
            {record.lines && (
              <div className="tf-review-value">
                <span>Can still be returned</span>
                <span>
                  {record.lines
                    .filter((l) => !l.snapshot.serviceOnly)
                    .reduce(
                      (n, l) =>
                        n +
                        Math.max(
                          0,
                          Math.min(l.quantity, l.handed) - l.returned,
                        ),
                      0,
                    )}{" "}
                  pcs
                </span>
              </div>
            )}
          </>
        )}
        {credit && <Link className="tf-directory-row"
          href={"/sales/corrections?" + correctionQuery + "&adjustment=" + credit.entry.id}>
          <RecordIdentity name={credit.entry.reference} detail={credit.line.name + " · customer credit"} />
          <span className="tf-directory-value">{money(credit.entry.amount)}</span>
          <span aria-hidden="true">›</span>
        </Link>}
        <h2>Actions</h2>
        <button type="button" className="tf-directory-row" onClick={onInvoice}>
          <RecordIdentity
            name="View invoice"
            detail={
              "Open the invoice"
            }
          />
          <span aria-hidden="true">›</span>
        </button>
        {canReturn && (
          <Link className="tf-directory-row" href={returnHref}>
            <RecordIdentity
              name="Return goods"
              detail={
                accountReturn
                  ? "Choose the pieces coming back"
                  : "Choose the pieces coming back"
              }
            />
            <span aria-hidden="true">›</span>
          </Link>
        )}
        {accountReturn && (
          <Link
            className="tf-directory-row"
            href={"/sales/corrections?" + correctionQuery}
          >
            <RecordIdentity
              name="Correct amount"
              detail="Fix a price entered wrongly"
            />
            <span aria-hidden="true">›</span>
          </Link>
        )}
        {accountReturn && onActions && (
          <button
            type="button"
            className="tf-directory-row"
            onClick={onActions}
          >
            <RecordIdentity
              name="Invoice history and actions"
              detail="Receipts, exchange and other actions"
            />
            <span aria-hidden="true">›</span>
          </button>
        )}
        {!accountReturn && canReturn && record.customer_id && (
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
      <InvoiceLines entity={String(record.document.document.h.company_entity_id || "")} invoice={record.id}><PaymentReminder record={record} /></InvoiceLines>
      <h2>Items</h2>
      {items}
      {Number(h.discount_ch) > 0 &&
        valueRow("Bill discount", -Number(h.discount_ch))}
      <h2>Payments</h2>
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
        <RecordIdentity name="Sales invoice" detail="Open the invoice" />
        <span aria-hidden="true">›</span>
      </button>
    </FullScreenTask>
  );
}
