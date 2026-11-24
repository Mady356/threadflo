"use client";

import Link from "next/link";
import type {
  CollectionDocument,
  Receipt,
  VisitRecord,
} from "@/lib/threadflo/sales-visit";
import { invoiceBalance } from "@/lib/threadflo/sales-finance";
import {
  invoiceDate,
  invoiceLineDisplay,
  invoicePaymentStatus,
  invoiceReceipts,
  receiptEvents,
  receiptLabel,
} from "@/lib/threadflo/sales-invoice-display";
import { Button, money } from "../ui";
import { groupCartLines } from "@/lib/threadflo/sales-cart";

export function InvoiceReceiptEvents({
  receipts,
  history,
  collections = [],
  onReceipt,
}: {
  receipts: Receipt[];
  history?: () => void;
  collections?: CollectionDocument[];
  onReceipt?: (id: string) => void;
}) {
  return (
    <div className="sales-v2-receipt-events">
      {receiptEvents(receipts).map((event) => {
        const document = collections.find((c) => c.event_id === event.id);
        const title = event.rows
          .map((row) => `${row.mode} ${money(Number(row.amount))}`)
          .join(" + ");
        const contents = (
          <>
            <span>
              <strong>
                {document ? `${document.reference} · ${title}` : title}
              </strong>
              <b>{money(event.amount)}</b>
            </span>
            <small>
              {invoiceDate(
                document?.accounting_date || event.rows[0].created_at,
              )}{" "}
              · recorded by staff
            </small>
            <small>
              {document && onReceipt
                ? "View payment receipt ›"
                : history
                  ? "Tap to view full payment history ›"
                  : event.rows
                      .map((row) => row.status.replaceAll("_", " "))
                      .filter(
                        (value, index, all) => all.indexOf(value) === index,
                      )
                      .join(" · ")}
            </small>
          </>
        );
        return history || (document && onReceipt) ? (
          <button
            type="button"
            key={event.id}
            onClick={
              document && onReceipt
                ? () => onReceipt(document.event_id)
                : history
            }
            className="sales-v2-receipt-event"
          >
            {contents}
          </button>
        ) : (
          <div key={event.id} className="sales-v2-receipt-event">
            {contents}
          </div>
        );
      })}
    </div>
  );
}

/** Immutable source projection: no current-master repricing, no synthesized RC
 * number, no fake payment, and no physical handover on opening this screen. */
export function IssuedInvoiceRecord({
  record,
  issuer,
  location,
  history,
  showHistory,
  details,
  share,
  onReceipt,
  postIssue = false,
}: {
  record: VisitRecord;
  issuer: string;
  location: string;
  history: boolean;
  showHistory: () => void;
  details: () => void;
  share: () => void;
  onReceipt?: (id: string) => void;
  postIssue?: boolean;
}) {
  const visit = record.document,
    h = visit.document.h,
    reference =
      record.invoice_number || String(h.issued_invoice_number || "Invoice"),
    due = invoiceBalance(record),
    wholesale = String(h.sale_type).toLowerCase() === "wholesale",
    accountView = wholesale && !postIssue,
    receipts = invoiceReceipts(record),
    received = receipts.received.reduce(
      (sum, row) => sum + Number(row.amount),
      0,
    ),
    events = receiptEvents(receipts.received),
    status = invoicePaymentStatus(record),
    quantity = visit.document.lines.reduce(
      (sum, line) => sum + Number(line.qty),
      0,
    ),
    date = invoiceDate(h.date),
    separateBillDiscount =
      wholesale &&
      visit.document.lines.every(
        (line) => invoiceLineDisplay(record, line).beforeBillDiscount,
      );
  if (history)
    return (
      <section
        className="sales-v2-invoice-history"
        aria-label="Invoice payment history"
        data-figma-node="2475:9286"
      >
        <header>
          <h2>
            {reference} · {String(h.customer_name || "Walk-in")}
          </h2>
          <p>
            Issued {date} · total {money(record.total)}
          </p>
        </header>
        <div className="sales-v2-history-balance">
          <div>
            <span>Received</span>
            <strong>{money(received)}</strong>
          </div>
          <div>
            <span>Outstanding</span>
            <strong>{money(due)}</strong>
          </div>
          <small>
            {status} · {events.length} receipt{" "}
            {events.length === 1 ? "event" : "events"}
          </small>
        </div>
        <h3>Payment history</h3>
        {events.length ? (
          <InvoiceReceiptEvents
            receipts={receipts.received}
            collections={record.collections}
            onReceipt={onReceipt}
          />
        ) : (
          <p className="sales-v2-caption">
            No money received against this invoice.
          </p>
        )}
        <p className="sales-v2-history-note">
          Each receipt is retained against the same immutable {reference}.
          Payment recording does not change stock, taxes or earlier receipts.
        </p>
        <InvoiceApplications record={record} />
      </section>
    );
  return (
    <section
      className={`sales-v2-invoice-record ${accountView ? "sales-v2-wholesale-record" : ""}`}
      aria-label="Issued invoice"
      data-figma-node={
        accountView ? "2475:9210" : wholesale ? "2455:7988" : "2455:7609"
      }
    >
      <header className="sales-v2-service-record-heading">
        <div>
          <h2>{reference}</h2>
          <small>{status}</small>
        </div>
        <p>
          {String(h.customer_name || "Walk-in")}
          {h.mobile ? ` · •••• ${String(h.mobile).slice(-4)}` : ""}
        </p>
        <small>
          {accountView
            ? [date, "Wholesale", location].filter(Boolean).join(" · ")
            : `Issued ${date}`}
        </small>
        {accountView ? (
          <small className="sales-v2-invoice-issued-note">
            Invoice issued
            {record.customer_id || h.party ? " · customer linked" : ""}
          </small>
        ) : null}
      </header>
      {accountView ? (
        <div className="sales-v2-invoice-balance" aria-label="Invoice balance">
          <div>
            <strong>{money(record.total)}</strong>
            <small>Invoice</small>
          </div>
          <div>
            <strong>{money(received)}</strong>
            <small>Received</small>
          </div>
          <div>
            <strong>{money(due)}</strong>
            <small>Outstanding</small>
          </div>
        </div>
      ) : null}
      <div className="sales-v2-service-record-items">
        <h3>{accountView ? "Invoice items" : "Items"}</h3>
        {accountView ? (
          <button
            type="button"
            className="sales-v2-inline-action"
            onClick={details}
          >
            Details ›
          </button>
        ) : (
          <span>
            {quantity} {quantity === 1 ? "piece" : "pieces"}
          </span>
        )}
      </div>
      {groupCartLines(visit.document.lines).map((group) => {
        const line = group[0],
          qty = group.reduce((sum, l) => sum + Number(l.qty), 0),
          rate =
            line.rate !== undefined &&
            line.rate !== "" &&
            Number.isFinite(Number(line.rate))
              ? money(Number(line.rate))
              : "Rate not recorded",
          amounts = group.map((l) => invoiceLineDisplay(record, l).amount),
          amount = amounts.some((a) => a === undefined)
            ? undefined
            : amounts.reduce<number>(
                (n, a) => n + Math.round(Number(a) * 100),
                0,
              ) / 100;
        return (
          <div key={line.id} className="sales-v2-service-record-line">
            <strong>
              {line.name}
              {accountView ? ` ×${qty}` : ""}
            </strong>
            <b>{amount === undefined ? "—" : money(amount)}</b>
            <small>
              {String(line.variant || line.code || "")}
              {accountView ? "" : ` · ${qty} × ${rate}`}
            </small>
          </div>
        );
      })}
      {accountView ? (
        <>
          <p className="sales-v2-invoice-discount">
            {Number(h.discount_ch) > 0
              ? separateBillDiscount
                ? `−${money(Number(h.discount_ch))} bill discount`
                : `Bill discount included in total: ${money(Number(h.discount_ch))}`
              : "No bill discount"}
          </p>
          <div className="sales-v2-invoice-payments-heading">
            <h3>Payment records</h3>
            <button
              type="button"
              className="sales-v2-inline-action"
              onClick={share}
            >
              Share ›
            </button>
          </div>
          {events.length ? (
            <InvoiceReceiptEvents
              receipts={receipts.received}
              history={showHistory}
            />
          ) : (
            <p className="sales-v2-caption">No payment received yet.</p>
          )}
          <Button
            variant="navigation"
            className="sales-v2-invoice-history-link"
            data-figma-node="2475:10906"
            onClick={showHistory}
          >
            View payment history ›
          </Button>
        </>
      ) : (
        <>
          {Number(h.discount_ch) > 0 ? (
            <div className="sales-v2-service-record-line">
              <strong>Bill discount</strong>
              <b>−{money(Number(h.discount_ch))}</b>
              <small>
                {separateBillDiscount
                  ? "Applied once to this invoice"
                  : "Included in the saved invoice total"}
              </small>
            </div>
          ) : null}
          <div className="sales-v2-service-record-row">
            <span>Invoice total</span>
            <strong>{money(record.total)}</strong>
          </div>
          {receipts.received.length ? (
            receipts.received.map((receipt) => (
              <div className="sales-v2-service-record-row" key={receipt.id}>
                <span>{receiptLabel(receipt)}</span>
                <strong>{money(Number(receipt.amount))}</strong>
              </div>
            ))
          ) : (
            <div className="sales-v2-service-record-row">
              <span>Received</span>
              <strong>{money(0)}</strong>
            </div>
          )}
        </>
      )}
      <InvoiceApplications record={record} />
      {!accountView ? (
        <>
          <div className="sales-v2-service-record-row">
            <span>Outstanding</span>
            <strong>{money(due)}</strong>
          </div>
          <div className="sales-v2-service-record-source">
            <button type="button" onClick={details}>
              {wholesale && h.due_date
                ? `Due ${invoiceDate(h.due_date)}`
                : `Retail sale · ${new Set(visit.document.lines.map((line) => JSON.stringify([line.pid || line.id, line.requestedColour || line.pieceColour || line.variant, line.requestedSize || line.pieceSize]))).size} products`}
            </button>
            <span>{[issuer, location].filter(Boolean).join(" · ")}</span>
          </div>
        </>
      ) : null}
    </section>
  );
}

function InvoiceApplications({ record }: { record: VisitRecord }) {
  const receipts = invoiceReceipts(record);
  return (
    <>
      {receipts.applied.concat(receipts.other).map((receipt) => (
        <div key={receipt.id} className="sales-v2-service-record-row">
          <span>{receiptLabel(receipt)}</span>
          <strong>{money(Number(receipt.amount))}</strong>
        </div>
      ))}
      {record.returned > 0 ? (
        <div className="sales-v2-service-record-row">
          <span>Returned value</span>
          <strong>{money(record.returned)}</strong>
        </div>
      ) : null}
      {record.adjusted ? (
        <div className="sales-v2-service-record-row">
          <span>Amount corrections</span>
          <strong>{money(record.adjusted)}</strong>
        </div>
      ) : null}
      {record.amountCorrections?.map((adjustment) => (
        <Link
          className="sales-v2-caption"
          key={adjustment.id}
          href={`/sales/corrections?visit=${record.id}&adjustment=${adjustment.id}`}
        >
          {adjustment.reference} · {money(adjustment.amount)} ·{" "}
          {adjustment.settlement} ›
        </Link>
      ))}
    </>
  );
}

export function InvoiceCollectionFooter({
  record,
  history,
  collect,
  share,
  busy,
}: {
  record: VisitRecord;
  history: boolean;
  collect: () => void;
  share: () => void;
  busy: boolean;
}) {
  const due = invoiceBalance(record),
    reference =
      record.invoice_number ||
      String(record.document.document.h.issued_invoice_number || "Invoice"),
    date = invoiceDate(record.document.document.h.due_date);
  return (
    <footer className="sales-v2-service-record-footer sales-v2-record-task-footer sales-v2-invoice-collection-footer">
      <strong>
        {history
          ? `${reference} · ${money(due)} outstanding`
          : `${money(due)} due${date ? ` · ${date}` : ""}`}
      </strong>
      <Button
        variant="primary"
        disabled={busy}
        onClick={due > 0 ? collect : share}
      >
        {due > 0 ? "Record payment" : "Share"}
      </Button>
      <small>
        {history
          ? "Only confirmed receipts reduce outstanding balances"
          : "Invoice remains issued; collections do not reissue it."}
      </small>
    </footer>
  );
}
