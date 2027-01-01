"use client";
import { variantLabel } from "@/lib/threadflo/sales-variant";

import { shortRefs } from "@/lib/threadflo/short-reference";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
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
import { PaymentReminder } from "../checks/PaymentReminder";
import { InvoiceLines } from "../agents/slots";
import { groupCartLines } from "@/lib/threadflo/sales-cart";
import {
  correctionSettlementText,
  validCorrectionRefundState,
  type CorrectionLink,
} from "@/lib/threadflo/sales-correction-display";
import type { RefundState } from "@/lib/threadflo/sales-refunds";
import { IssuedReturnHistory } from "./IssuedReturnHistory";
import { validSalesReturnDocument } from "@/lib/threadflo/sales-return-documents";
import {
  validExchangePage,
  exchangeRecordSettlement,
  replacementExchangeFor,
} from "@/lib/threadflo/sales-exchange-display";
import { ExchangeRecordHistory } from "./ExchangeRecordDetails";
import { verifiedStoreCreditSettlement } from "@/lib/threadflo/sales-store-credit";
import {
  StoreCreditAppliedLinks,
  type useStoreCreditSource,
} from "./StoreCreditSource";
import "./amount-correction.css";
import {
  issuedInvoiceNote,
  issuedReceiptEvents,
  originalCollection,
  originalIssuePayment,
  receiptDateShort,
  receiptMethodLabel,
  verifiedOrderFunding,
  issuedQuantityText,
  issuedProductCount,
  issuedOrderDelivery,
  fullCreditFollowup,
  originalIssueCredit,
  issuedCorrection,
} from "@/lib/threadflo/sales-issued-display";
import type { useIssuedOrderInvoice } from "./IssuedOrderInvoice";
import "./issued-invoice.css";

export function InvoiceReceiptEvents({
  receipts,
  history,
  collections = [],
  onReceipt,
  record,
  overview = false,
}: {
  receipts: Receipt[];
  history?: () => void;
  collections?: CollectionDocument[];
  onReceipt?: (id: string) => void;
  record?: VisitRecord;
  overview?: boolean;
}) {
  const sourceEvents = record
    ? issuedReceiptEvents(record)
    : receiptEvents(receipts).map((e) => ({
        ...e,
        document: collections.find((c) => c.event_id === e.id),
        date: e.rows[0].created_at,
      }));
  return (
    <div className="sales-v2-receipt-events">
      {(overview ? sourceEvents.slice(0, 1) : sourceEvents).map((event) => {
        const document = event.document;
        const title = event.rows
          .map(
            (row) =>
              `${overview && !(record && originalIssueCredit(record) === record.total) ? receiptMethodLabel(row.mode) : row.mode}${event.rows.length > 1 ? ` ${Number(row.amount) % 1000 === 0 ? `₹${Number(row.amount) / 1000}k` : money(Number(row.amount))}` : ""}`,
          )
          .join(" + ");
        const contents = (
          <>
            <span>
              <strong>
                {document
                  ? `${document.reference} · ${!overview && event.rows.length > 1 ? "Split payment" : title}`
                  : event.rows
                      .map((r) => `${r.mode} ${money(Number(r.amount))}`)
                      .join(" + ")}
              </strong>
              <b>{money(event.amount)}</b>
            </span>
            <small>
              {overview
                ? `${receiptDateShort(event.date)} · ${originalCollection(document) ? "recorded at checkout" : record && originalIssueCredit(record) === record.total ? "later collection" : record?.balance_due === 0 ? "final payment" : "received after issue"}`
                : document?.snapshot.methods.some((p) => p.reference)
                  ? document.snapshot.methods
                      .map((p) =>
                        [p.reference, receiptMethodLabel(p.mode)]
                          .filter(Boolean)
                          .join(" · "),
                      )
                      .join(" + ")
                  : event.rows.length > 1
                    ? event.rows
                        .map(
                          (p) =>
                            `${receiptMethodLabel(p.mode)} ${money(Number(p.amount))}`,
                        )
                        .join(" + ")
                    : [event.rows[0].mode, document?.snapshot.location]
                        .filter(Boolean)
                        .join(" · ")}
            </small>
            <small>
              {overview && history
                ? "Tap to view full payment history ›"
                : document && onReceipt
                  ? `${receiptDateShort(event.date)} · ${originalCollection(document) ? "received at issue" : "staff recorded"}`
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
              !overview && document && onReceipt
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
  stockRecoveryContext = false,
  storeCredit,
  actionContext,
  orderSource,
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
  stockRecoveryContext?: boolean;
  storeCredit: ReturnType<typeof useStoreCreditSource>;
  actionContext?: "return" | "exchange" | "correction";
  orderSource: ReturnType<typeof useIssuedOrderInvoice>;
}) {
  const router = useRouter();
  const visit = record.document,
    h = visit.document.h,
    reference =
      record.invoice_number || String(h.issued_invoice_number || "Invoice"),
    due = invoiceBalance(record),
    wholesale = String(h.sale_type).toLowerCase() === "wholesale",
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
  const accountView = (wholesale && !postIssue) || Boolean(orderSource.data),
    orderRow = orderSource.data?.invoices.find((i) => i.id === record.id),
    funding = verifiedOrderFunding(record, orderSource.data);
  const groups = groupCartLines(visit.document.lines).map((lines) => ({
    lines,
    label: lines[0].name,
  }));
  if (orderSource.data && orderRow?.ready && orderRow.custom) {
    groups.splice(
      0,
      groups.length,
      ...(["ready", "custom"] as const)
        .map((kind) => {
          const lines = visit.document.lines.filter((l) =>
            orderSource.data!.order.lines.some(
              (d) => d.id === l.sourceSalesOrderLineId && d.kind === kind,
            ),
          );
          return {
            lines,
            label:
              kind === "ready"
                ? "Ready-made"
                : [...new Set(lines.map((l) => l.name))].join(" / "),
          };
        })
        .filter((g) => g.lines.length),
    );
  }
  const latestCorrection = issuedCorrection(record);
  const verifiedExchangePage = validExchangePage(
    {
      available: record.exchangeLinksAvailable,
      links: record.exchangeLinks,
      next: record.exchangeLinksNext ?? null,
    },
    record.id,
    0,
  );
  const replacementExchange =
    actionContext === "exchange" ? replacementExchangeFor(record) : undefined;
  const replacementSettlement = replacementExchange
    ? exchangeRecordSettlement(replacementExchange, record.id)
    : null;
  const originalExchanges =
    actionContext === "exchange" && verifiedExchangePage
      ? record.exchangeLinks!.filter(
          (link) => link.originalVisitId === record.id,
        )
      : [];
  const [refunds, setRefunds] = useState<RefundState | null>(null);
  const verifiedCredit = verifiedStoreCreditSettlement(
    record,
    storeCredit.history,
  );
  const correctionId = latestCorrection?.id;
  useEffect(() => {
    setRefunds(null);
    if (!correctionId) return;
    const controller = new AbortController();
    void fetch("/api/sales/refunds?visit=" + encodeURIComponent(record.id), {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok || !validCorrectionRefundState(body, record.id))
          return;
        if (!controller.signal.aborted) setRefunds(body);
      })
      .catch(() => {
        /* A failed supplemental read never becomes an inferred payout. */
      });
    return () => controller.abort();
  }, [record.id, record.revision, correctionId]);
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
            Issued {receiptDateShort(String(h.date))} · total{" "}
            {money(record.total)}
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
            record={record}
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
      className={`sales-v2-invoice-record ${accountView ? "sales-v2-wholesale-record" : ""}${orderSource.data ? " tf-issued-so-record" : ""}${verifiedCredit ? " tf-store-credit-issued" : ""}`}
      aria-label="Issued invoice"
      data-figma-node={
        accountView ? "2475:9210" : wholesale ? "2455:7988" : "2455:7609"
      }
    >
      <header className="sales-v2-service-record-heading">
        <div>
          <h2>{reference}</h2>
          <small>
            {postIssue && wholesale
              ? status === "Partially paid"
                ? "Part paid"
                : status === "Unpaid" && h.due_date
                  ? "On credit"
                  : status
              : status}
          </small>
        </div>
        <p>
          {String(h.customer_name || "Walk-in")}
          {h.mobile ? ` · •••• ${String(h.mobile).slice(-4)}` : ""}
        </p>
        <small>
          {accountView
            ? [date, wholesale ? "Wholesale" : "Retail", location]
                .filter(Boolean)
                .join(" · ")
            : `Issued ${date}`}
        </small>
        {accountView ? (
          <small className="sales-v2-invoice-issued-note">
            {latestCorrection && actionContext === "correction"
              ? latestCorrection.reference +
                " · " +
                money(latestCorrection.amount) +
                " price correction"
              : orderSource.data
                ? `From ${shortRefs(orderSource.data.order.reference)} · ${issuedOrderDelivery(record, orderSource.data)} · ${issuedQuantityText(record)}`
                : issuedInvoiceNote(record)}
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
            <strong>{money(orderRow ? orderRow.paid : received)}</strong>
            <small>Received</small>
          </div>
          <div>
            <strong>{money(due)}</strong>
            <small>Outstanding</small>
          </div>
        </div>
      ) : null}
      {accountView ? <InvoiceLines entity={String(record.document.document.h.company_entity_id || "")} invoice={record.id}><PaymentReminder record={record} /></InvoiceLines> : null}
      <div className="sales-v2-service-record-items">
        <h3>{accountView ? "Invoice items" : "Items"}</h3>
        {accountView && actionContext === "correction" ? (
          <Link
            className="sales-v2-inline-action tf-amount-source-inline"
            href={
              latestCorrection
                ? `/sales/corrections?visit=${record.id}&adjustment=${latestCorrection.id}`
                : `/sales/corrections?visit=${record.id}`
            }
          >
            {latestCorrection ? "Adjustment ›" : "Correct amount ›"}
          </Link>
        ) : accountView &&
          !orderSource.data &&
          originalIssueCredit(record) === record.total ? (
          <span className="tf-issued-quantity">
            {issuedQuantityText(record)}
          </span>
        ) : accountView && !orderSource.data ? (
          <button
            type="button"
            className="sales-v2-inline-action"
            onClick={details}
          >
            Details ›
          </button>
        ) : orderSource.data ? (
          <Link
            className="sales-v2-inline-action tf-issued-order-context"
            href={`/sales/orders/fulfilment?id=${orderSource.orderId}&entity=${orderSource.entity}&view=progress`}
          >
            From Sales Order
          </Link>
        ) : (
          <span>
            {quantity} {quantity === 1 ? "piece" : "pieces"}
          </span>
        )}
      </div>
      {groups.map(({ lines: group, label }) => {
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
              {label}
              {accountView ? ` ×${qty}` : ""}
            </strong>
            <b>{amount === undefined ? "—" : money(amount)}</b>
            <small>
              {orderSource.data
                ? group
                    .map((l) =>
                      String(l.stockBarcode || l.variant || l.code || ""),
                    )
                    .filter(Boolean)
                    .join(" / ")
                : String(
                    variantLabel(line.variant) ||
                      (accountView ? line.priceOrigin : line.code) ||
                      (accountView ? `${qty} × ${rate}` : ""),
                  )}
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
              : "No invoice discount"}
          </p>
          <div className="sales-v2-invoice-payments-heading">
            <h3>Payment records</h3>
            {!orderSource.data &&
            originalIssueCredit(record) !== record.total ? (
              <button
                type="button"
                className="sales-v2-inline-action"
                onClick={share}
              >
                Share ›
              </button>
            ) : null}
          </div>
          {funding ? (
            <button
              type="button"
              className="sales-v2-receipt-event"
              onClick={showHistory}
            >
              <span>
                <strong>
                  {[
                    funding.advance ? `Advance ${money(funding.advance)}` : "",
                    ...funding.methods.map(
                      (m) =>
                        `${receiptMethodLabel(m.method)} ${money(m.amount)}`,
                    ),
                  ]
                    .filter(Boolean)
                    .join(" + ")}
                </strong>
                <b>{money(funding.settled)}</b>
              </span>
              <small>
                {orderSource.advanceRemaining !== undefined
                  ? `${money(orderSource.advanceRemaining)} SO advance remains for the next invoice.`
                  : orderSource.data?.next === null &&
                      orderSource.data.invoices.filter(
                        (i) => i.id !== record.id && i.invoiceAdvance > 0,
                      ).length === 1
                    ? (() => {
                        const prior = orderSource.data!.invoices.find(
                          (i) => i.id !== record.id && i.invoiceAdvance > 0,
                        )!;
                        return `Earlier ${money(prior.invoiceAdvance)} advance on ${prior.reference}`;
                      })()
                    : `Prior advance applied once · ${receiptDateShort(String(h.date))}`}
              </small>
              <small>Tap to view full payment history ›</small>
            </button>
          ) : events.length ? (
            <InvoiceReceiptEvents
              record={record}
              overview
              receipts={receipts.received}
              collections={record.collections}
              history={showHistory}
            />
          ) : (
            <button
              type="button"
              className="sales-v2-receipt-event"
              onClick={showHistory}
            >
              <span>
                <strong>No payment recorded</strong>
                <b>{money(0)}</b>
              </span>
              <small>
                {originalIssuePayment(record) === 0 && h.due_date
                  ? `Credit approved · Due ${invoiceDate(h.due_date)}`
                  : "No money received against this invoice"}
              </small>
              <small>Tap to view full payment history ›</small>
            </button>
          )}
          <Button
            variant="navigation"
            className="sales-v2-invoice-history-link"
            data-figma-node="2475:10906"
            onClick={
              orderSource.data
                ? () =>
                    router.push(
                      `/sales/orders/fulfilment?id=${orderSource.orderId}&entity=${orderSource.entity}&view=advance`,
                    )
                : events.length
                  ? showHistory
                  : share
            }
          >
            {orderSource.data
              ? "View Sales Order and advances ›"
              : events.length
                ? "View payment history ›"
                : "Share or preview issued invoice ›"}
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
          {replacementSettlement ? (
            <div className="sales-v2-service-record-row">
              <span>{replacementSettlement.settlementLabel}</span>
              <strong>{money(replacementSettlement.settledValue)}</strong>
            </div>
          ) : verifiedCredit ? (
            <div className="sales-v2-service-record-row">
              <span>
                Settled · credit
                {verifiedCredit.mode ? ` + ${verifiedCredit.mode}` : ""}
              </span>
              <strong>{money(verifiedCredit.total)}</strong>
            </div>
          ) : postIssue && wholesale && events.length ? (
            events.map((event) => (
              <div className="sales-v2-service-record-row" key={event.id}>
                <span>
                  Received ·{" "}
                  {[
                    ...new Set(
                      event.rows.map((row) => receiptMethodLabel(row.mode)),
                    ),
                  ].join(" + ")}
                </span>
                <strong>{money(event.amount)}</strong>
              </div>
            ))
          ) : receipts.received.length ? (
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
      <InvoiceApplications
        record={record}
        correctionCards={false}
        appliedReturnCredit={!replacementSettlement && !verifiedCredit}
        appliedAdvance={!funding}
        returnRow={
          !originalExchanges.some((link) => link.returnDocument) &&
          (actionContext !== "return" ||
            record.returnDocumentsAvailable !== true ||
            !record.returnDocuments?.length ||
            !record.returnDocuments.every((row) =>
              validSalesReturnDocument(row, record.id),
            ))
        }
      />
      {!accountView ? (
        <>
          <div className="sales-v2-service-record-row">
            <span>Outstanding</span>
            <strong>{money(due)}</strong>
          </div>
          <InvoiceLines entity={String(record.document.document.h.company_entity_id || "")} invoice={record.id}><PaymentReminder record={record} /></InvoiceLines>
          {replacementExchange ? (
            <ExchangeRecordHistory key={record.id} record={record} />
          ) : (
            <div className="sales-v2-service-record-source">
              <button type="button" onClick={details}>
                {verifiedCredit
                  ? `Credit ${money(verifiedCredit.credit)}${verifiedCredit.received > 0 ? ` + ${verifiedCredit.mode} ${money(verifiedCredit.received)}` : ""}`
                  : wholesale && h.due_date
                    ? [
                        postIssue
                          ? receipts.received
                              .map(
                                (row) =>
                                  `${receiptMethodLabel(row.mode)} ${money(Number(row.amount))}`,
                              )
                              .join(" + ")
                          : "",
                        `Due ${invoiceDate(h.due_date)}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : postIssue &&
                        !wholesale &&
                        stockRecoveryContext &&
                        quantity === 1 &&
                        visit.document.lines.length === 1 &&
                        visit.document.lines[0].stockId &&
                        location
                      ? `Retail sale · 1 piece from ${location}`
                      : postIssue &&
                          issuedProductCount(visit.document.lines) > 1
                        ? `${wholesale ? "Wholesale" : "Retail"} sale · ${issuedProductCount(visit.document.lines)} products`
                        : `${wholesale ? "Wholesale" : "Retail"} sale · ${[...new Set(visit.document.lines.map((line) => line.name || line.code).filter(Boolean))].join(" / ") || "Item details unavailable"}`}
              </button>
              <span>
                {verifiedCredit &&
                !wholesale &&
                visit.document.lines.length > 0 &&
                visit.document.lines.every(
                  (line) =>
                    !line.serviceOnly &&
                    typeof line.stockId === "string" &&
                    /^[0-9a-f-]{36}$/i.test(line.stockId),
                )
                  ? `${location || "Recorded location unavailable"} · from verified stock`
                  : [issuer, location].filter(Boolean).join(" · ")}
              </span>
            </div>
          )}
          <StoreCreditAppliedLinks
            history={storeCredit.history}
            visit={record.id}
            entity={storeCredit.entity}
            customer={storeCredit.customer}
          />
          {storeCredit.loading ? (
            <p className="tf-return-source-issue" role="status">
              Opening original applied credit…
            </p>
          ) : null}
          {storeCredit.error ? (
            <p className="tf-return-source-issue" role="status">
              {storeCredit.error}
            </p>
          ) : null}
          {!postIssue &&
          actionContext === "exchange" &&
          !replacementExchange ? (
            <>
              <ExchangeRecordHistory key={record.id} record={record} />
              {!originalExchanges.length ? (
                <div className="tf-exchange-source-entries">
                  <Link
                    className="tf-amount-source-entry"
                    href={`/sales/sales-returns?visit=${record.id}`}
                    data-figma-node="2523:11410"
                  >
                    <strong>Return goods</strong>
                    <span aria-hidden="true">›</span>
                  </Link>
                  <Link
                    className="tf-amount-source-entry"
                    href={`/sales/sales-returns?visit=${record.id}&mode=exchange`}
                    data-figma-node="2523:12503"
                  >
                    <strong>Exchange item</strong>
                    <span aria-hidden="true">›</span>
                  </Link>
                </div>
              ) : null}
            </>
          ) : null}
          {!postIssue && actionContext === "correction" ? (
            latestCorrection ? (
              <CorrectionCards record={record} refunds={refunds} />
            ) : (
              <Link
                className="tf-amount-source-entry"
                href={`/sales/corrections?visit=${record.id}`}
                data-figma-node="2536:12641"
              >
                <strong>Correct amount</strong>
                <span aria-hidden="true">›</span>
              </Link>
            )
          ) : null}
          {!postIssue && actionContext === "return" ? (
            <IssuedReturnHistory record={record} />
          ) : null}
        </>
      ) : null}
      {accountView &&
      actionContext === "correction" &&
      latestCorrection &&
      (record.amountCorrections?.length || 0) > 1 ? (
        <CorrectionCards record={record} refunds={refunds} compact />
      ) : null}
      {accountView && !postIssue && actionContext === "return" ? (
        <IssuedReturnHistory record={record} />
      ) : null}
      {orderSource.loading ? (
        <p role="status" className="sales-v2-caption">
          Opening original Sales Order links…
        </p>
      ) : null}
      {orderSource.error || orderSource.advanceError ? (
        <div role="alert" className="sales-v2-caption">
          {orderSource.error || orderSource.advanceError}
          <Button variant="navigation" onClick={orderSource.retry}>
            Reload source order
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function CorrectionCards({
  record,
  refunds,
  compact = false,
}: {
  record: VisitRecord;
  refunds: RefundState | null;
  compact?: boolean;
}) {
  return (
    <div
      className={
        compact
          ? "tf-amount-source-links tf-amount-source-links-compact"
          : "tf-amount-source-links"
      }
    >
      {record.amountCorrections?.map((entry) => (
        <Link
          className="tf-amount-source-card"
          key={entry.id}
          href={`/sales/corrections?visit=${record.id}&adjustment=${entry.id}`}
        >
          <strong>{entry.reference} · Amount corrected</strong>
          <small>
            {correctionSettlementText(entry as CorrectionLink, refunds)}
          </small>
        </Link>
      ))}
    </div>
  );
}
function InvoiceApplications({
  record,
  correctionCards = true,
  returnRow = true,
  appliedReturnCredit = true,
  appliedAdvance = true,
}: {
  record: VisitRecord;
  correctionCards?: boolean;
  returnRow?: boolean;
  appliedReturnCredit?: boolean;
  appliedAdvance?: boolean;
}) {
  const receipts = invoiceReceipts(record);
  return (
    <>
      {receipts.applied
        .concat(receipts.other)
        .filter(
          (receipt) =>
            (appliedReturnCredit || receipt.mode !== "Return credit") &&
            (appliedAdvance ||
              !["Advance applied", "Sales advance"].includes(receipt.mode)),
        )
        .map((receipt) => (
          <div key={receipt.id} className="sales-v2-service-record-row">
            <span>{receiptLabel(receipt)}</span>
            <strong>{money(Number(receipt.amount))}</strong>
          </div>
        ))}
      {record.returned > 0 && returnRow ? (
        <div className="sales-v2-service-record-row">
          <span>Returned value</span>
          <strong>{money(record.returned)}</strong>
        </div>
      ) : null}
      {record.adjusted && correctionCards ? (
        <div className="sales-v2-service-record-row">
          <span>Amount corrections</span>
          <strong>{money(record.adjusted)}</strong>
        </div>
      ) : null}
      {correctionCards
        ? record.amountCorrections?.map((adjustment) => (
            <Link
              className="sales-v2-caption"
              key={adjustment.id}
              href={`/sales/corrections?visit=${record.id}&adjustment=${adjustment.id}`}
            >
              {adjustment.reference} · {money(adjustment.amount)} ·{" "}
              {adjustment.settlement} ›
            </Link>
          ))
        : null}
    </>
  );
}

export function InvoiceCollectionFooter({
  record,
  history,
  collect,
  share,
  busy,
  invoice,
  receipt,
}: {
  record: VisitRecord;
  history: boolean;
  collect: () => void;
  share: () => void;
  busy: boolean;
  invoice?: () => void;
  receipt?: (id: string) => void;
}) {
  const due = invoiceBalance(record),
    reference =
      record.invoice_number ||
      String(record.document.document.h.issued_invoice_number || "Invoice"),
    fullCredit = originalIssueCredit(record) === record.total,
    date = fullCredit
      ? receiptDateShort(String(record.document.document.h.due_date || ""))
      : invoiceDate(record.document.document.h.due_date),
    events = issuedReceiptEvents(record),
    received = events.reduce((n, e) => n + Math.round(e.amount * 100), 0) / 100,
    later = events.some((e) => e.document && !originalCollection(e.document)),
    followup = !history && receipt ? fullCreditFollowup(record) : null,
    correction = issuedCorrection(record);
  return (
    <footer className="sales-v2-service-record-footer sales-v2-record-task-footer sales-v2-invoice-collection-footer">
      <strong>
        {history
          ? `${reference} · ${due > 0 ? `${money(due)} outstanding` : `${money(received)} received`}`
          : due <= 0
            ? `${reference} · fully paid`
            : `${money(due)} ${fullCredit ? "outstanding" : "due"}${date ? ` · ${date}` : ""}`}
      </strong>
      <Button
        variant="primary"
        disabled={busy}
        onClick={
          followup
            ? () => receipt!(followup.event_id)
            : due > 0
              ? collect
              : history && invoice
                ? invoice
                : share
        }
      >
        {followup
          ? "View payment receipt"
          : due > 0
            ? later
              ? "Record remaining payment"
              : "Record payment"
            : history
              ? "View paid invoice"
              : "Share invoice"}
      </Button>
      <small>
        {followup
          ? "Original full-credit SI remains unchanged."
          : fullCredit && !events.length
            ? "Customer required · credit granted separately."
            : history
              ? "Only confirmed receipts reduce outstanding balances"
              : due <= 0
                ? "Paid in full · handover tracked separately."
                : correction &&
                    events.length &&
                    events.every((event) => event.document)
                  ? events.length === 1
                    ? `Original invoice ${money(record.total)}; linked ${correction.reference}`
                    : `${reference} ${money(record.total)}; ${[...events]
                        .reverse()
                        .map((event) => event.document!.reference)
                        .join(
                          "/",
                        )} ${money(received)}; ${correction.reference} ${money(correction.amount)}`
                  : events.length === 2 && events.every((e) => e.document)
                    ? [...events]
                        .reverse()
                        .map(
                          (e) => `${e.document!.reference} ${money(e.amount)}`,
                        )
                        .join(" and ") + " preserved."
                    : "Invoice remains issued; collections do not reissue it."}
      </small>
    </footer>
  );
}
