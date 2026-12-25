"use client";
import { useState } from "react";
import type {
  CollectionDocument,
  VisitRecord,
} from "@/lib/threadflo/sales-visit";
import { invoiceDate } from "@/lib/threadflo/sales-invoice-display";
import {
  orderedReceiptMethods,
  receiptDisplay,
  receiptNavigation,
} from "@/lib/threadflo/sales-receipt-display";
import { fileSafe } from "@/lib/share/filename";
import { handOff } from "@/lib/share/native";
import { PrintDocumentButton } from "@/components/bridge/PrintDocumentButton";
import { Button, TaskHeader, Sheet, money } from "../ui";
import { PrimaryActionBar } from "../foundation";

export function PaymentReceipt({
  collection: c,
  visitId,
  source,
  completed = false,
  onHistory,
  onBack,
  onInvoice,
}: {
  collection: CollectionDocument;
  visitId: string;
  source?: VisitRecord;
  completed?: boolean;
  onHistory?: () => void;
  onBack: () => void;
  onInvoice: () => void;
}) {
  const [details, setDetails] = useState(false),
    [preview, setPreview] = useState(false),
    [share, setShare] = useState(false),
    [message, setMessage] = useState(""),
    [prepared, setPrepared] = useState<File | null>(null),
    [preparing, setPreparing] = useState(false);
  const endpoint = `/api/sales/visits/${visitId}/receipts/${c.event_id}`;
  async function prepare() {
    setPreparing(true);
    setMessage("");
    try {
      const r = await fetch(endpoint, { cache: "no-store" });
      if (!r.ok) throw Error((await r.json()).error);
      setPrepared(
        new File([await r.blob()], `Receipt-${fileSafe(c.reference)}.pdf`, {
          type: "application/pdf",
        }),
      );
    } catch (e) {
      setMessage(
        e instanceof Error
          ? e.message
          : "Receipt unavailable. Retry without recording again.",
      );
    } finally {
      setPreparing(false);
    }
  }
  function openShare() {
    setShare(true);
    if (!prepared) void prepare();
  }
  function nativeShare() {
    if (!prepared) return;
    void handOff(
      { title: c.reference, files: [prepared] },
      { withText: false },
    ).then((result) =>
      setMessage(
        result.status === "shared"
          ? "Share options opened. Sending isn't verified by threadflo."
          : result.status === "cancelled"
            ? "Share cancelled."
            : result.reason,
      ),
    );
  }
  let display: ReturnType<typeof receiptDisplay>;
  try {
    display = receiptDisplay(c);
  } catch {
    return (
      <section className="sales-v2-collection-task">
        <TaskHeader
          title="Payment receipt"
          onBack={onBack}
          backLabel="Back"
          backIcon="invoice-wholesale"
        />
        <div className="sales-v2-collection-scroll">
          <p role="alert">
            The original receipt could not be verified. Its saved record is
            unchanged; do not record the payment again.
          </p>
          <Button onClick={onInvoice}>View invoice</Button>
        </div>
      </section>
    );
  }
  const modes = c.snapshot.methods
    .map((p) => (p.mode === "Bank transfer" ? "Bank" : p.mode))
    .join(" + ");
  const navigation = receiptNavigation(
    c,
    source?.id === visitId ? source : undefined,
  );
  const originalSplit = c.snapshot.origin === "invoice_issue" && display.split;
  const summary = (completed || originalSplit) && !details && !preview;
  return (
    <section
      className={`sales-v2-collection-task${summary ? " invoice-receipt-summary" : ""}${summary && originalSplit ? " invoice-original-split" : ""}`}
      data-figma-node={
        summary && originalSplit
          ? "2967:41471"
          : summary
            ? Number(c.due_after) === 0
              ? "2959:31695"
              : "2959:31444"
            : preview
              ? "2475:9704"
              : "2475:9628"
      }
    >
      <TaskHeader
        title={preview ? "Receipt preview" : "Payment receipt"}
        context={summary ? c.reference : undefined}
        onBack={
          preview
            ? () => setPreview(false)
            : (completed || originalSplit) && details
              ? () => setDetails(false)
              : onBack
        }
        backLabel="Back"
        backIcon="invoice-wholesale"
      />
      {summary ? (
        <div className="invoice-receipt-body">
          <article>
            <p>{c.snapshot.issuer || "Business name not recorded"}</p>
            <h2>
              <button
                type="button"
                aria-label={`View payment receipt details · ${c.reference}`}
                onClick={() => setDetails(true)}
              >
                Payment receipt · {c.reference}
              </button>
            </h2>
            <dl>
              <div>
                <dt>Customer</dt>
                <dd>{c.snapshot.customer || "Walk-in"}</dd>
              </div>
              <div>
                <dt>Sales invoice</dt>
                <dd>
                  <button type="button" onClick={onInvoice}>
                    {c.snapshot.invoice || "Linked invoice"}
                  </button>
                </dd>
              </div>
              <div>
                <dt>Received on</dt>
                <dd>{invoiceDate(c.accounting_date)}</dd>
              </div>
              {originalSplit ? (
                orderedReceiptMethods(c).map((method, index) => (
                  <div key={index}>
                    <dt>
                      {method.mode === "Bank transfer" ? "Bank" : method.mode}
                    </dt>
                    <dd>{money(method.amount)}</dd>
                  </div>
                ))
              ) : (
                <div>
                  <dt>Payment method</dt>
                  <dd>
                    {c.snapshot.methods
                      .map((p) =>
                        [
                          p.mode === "Bank transfer" ? "Bank" : p.mode,
                          display.split ? money(p.amount) : "",
                          p.reference ||
                            (p.mode === "Cash" ? c.snapshot.location : ""),
                        ]
                          .filter(Boolean)
                          .join(" · "),
                      )
                      .join(" + ")}
                  </dd>
                </div>
              )}
              <div className="invoice-receipt-total">
                <dt>{originalSplit ? "Total received" : "Amount received"}</dt>
                <dd>{money(c.amount)}</dd>
              </div>
              <div>
                <dt>Outstanding after receipt</dt>
                <dd>{money(c.due_after)}</dd>
              </div>
              {originalSplit && c.snapshot.recordedBy && (
                <div>
                  <dt>Recorded by</dt>
                  <dd>{c.snapshot.recordedBy}</dd>
                </div>
              )}
            </dl>
            <small>
              {originalSplit
                ? display.footer
                : "Issued sales invoice remains unchanged."}
            </small>
          </article>
        </div>
      ) : preview ? (
        <div className="sales-v2-collection-scroll sales-v2-receipt-preview">
          <article>
            <h2>{c.snapshot.issuer || "Business name not recorded"}</h2>
            <small>PAYMENT RECEIPT</small>
            <hr />
            <h3>{c.reference}</h3>
            <small>{invoiceDate(c.accounting_date)}</small>
            <p>Received from · {c.snapshot.customer || "Walk-in"}</p>
            <hr />
            <div className="sales-v2-receipt-table-head">
              <span>DESCRIPTION</span>
              <span>AMOUNT</span>
            </div>
            <div>
              <span>Payment method</span>
              <strong>{modes}</strong>
            </div>
            <div>
              <span>Amount received</span>
              <strong>{money(c.amount)}</strong>
            </div>
            <div>
              <span>Applied to {c.snapshot.invoice || "linked invoice"}</span>
              <strong>{money(c.amount)}</strong>
            </div>
            <hr />
            <div className="sales-v2-receipt-total">
              <span>Total</span>
              <strong>{money(c.amount)}</strong>
            </div>
            <p>Balance after receipt · {money(c.due_after)} due</p>
            <small>Acknowledges funds received; not a tax sales invoice.</small>
          </article>
        </div>
      ) : (
        <div className="sales-v2-collection-scroll sales-v2-receipt-detail">
          <header>
            <h2>{c.reference}</h2>
            <span>Recorded</span>
          </header>
          <p>
            {c.snapshot.customer || "Walk-in"}
            {c.snapshot.customerPhone
              ? ` · •••• ${c.snapshot.customerPhone.slice(-4)}`
              : ""}
          </p>
          <h3>Received {money(c.amount)}</h3>
          <dl>
            {[
              ["Receipt number", c.reference],
              ["Sales invoice", c.snapshot.invoice || "Linked invoice"],
              ["Received date", invoiceDate(c.accounting_date)],
              ["Payment method", display.method],
              ["Method details", display.details],
              ["Recorded by", c.snapshot.recordedBy || "Staff-recorded"],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <aside>
            <small>Outstanding after payment</small>
            <strong>{money(c.due_after)}</strong>
          </aside>
          <button
            type="button"
            className="sales-v2-record-option"
            onClick={onInvoice}
          >
            <span>
              View linked sales invoice · {c.snapshot.invoice || "Invoice"}
            </span>
            <span aria-hidden="true">›</span>
          </button>
          {onHistory ? (
            <button
              type="button"
              className="sales-v2-record-option"
              onClick={onHistory}
            >
              View all payments on {c.snapshot.invoice || "linked invoice"}
            </button>
          ) : null}
        </div>
      )}
      {summary ? <a className="tf-inline-add-action" href={endpoint} target="_blank" rel="noreferrer">Open or print PDF ›</a> : null}
      {summary ? (
        <PrimaryActionBar flow>
          <Button variant="primary" onClick={openShare}>
            Share receipt
          </Button>
          <Button variant="secondary" onClick={onBack}>
            Done
          </Button>
        </PrimaryActionBar>
      ) : (
        <footer className="sales-v2-service-record-footer sales-v2-record-task-footer">
          <strong>
            {c.reference} · {preview ? "read-only receipt" : money(c.amount)}
          </strong>
          <Button
            variant="primary"
            onClick={
              !preview && navigation.linkedInvoice ? onInvoice : openShare
            }
          >
            {preview
              ? "Share / print receipt"
              : navigation.linkedInvoice
                ? "View linked invoice"
                : "Share payment receipt"}
          </Button>
          <small>
            {preview
              ? "Preview only · no customer communication or printing occurs here"
              : navigation.footer}
          </small>
        </footer>
      )}
      {share ? (
        <div className="sales-v2-receipt-share">
          <Sheet
            title="Share receipt"
            closeIconSrc="/approved/icons/collection-close.svg"
            onClose={() => setShare(false)}
          >
            <p>
              {c.reference} · {c.snapshot.customer || "Walk-in"}
            </p>
            <aside>
              <strong>Receipt {c.reference}</strong>
              <small>
                {modes} {money(c.amount)} received · {c.snapshot.invoice}
              </small>
            </aside>
            <button
              type="button"
              className="sales-v2-record-option"
              onClick={() => {
                setShare(false);
                setPreview(true);
              }}
            >
              <span>Preview receipt</span>
              <span aria-hidden="true">›</span>
            </button>
            <PrintDocumentButton
              source="sales_receipt"
              id={visitId}
              receiptId={c.event_id}
              className="sales-v2-record-option"
              label="Print via Bridge"
            />
            <a
              className="sales-v2-record-option"
              href={`${endpoint}?download=1`}
              download
            >
              <span>Save receipt PDF</span>
              <span aria-hidden="true">›</span>
            </a>
            <button
              type="button"
              className="sales-v2-record-option"
              disabled={!prepared}
              onClick={nativeShare}
            >
              <span>
                {preparing ? "Preparing receipt…" : "Share with customer"}
              </span>
              <span aria-hidden="true">›</span>
            </button>
            {message ? (
              <p role="status">
                {message}
                {!prepared ? (
                  <Button onClick={() => void prepare()}>
                    Retry preparing receipt
                  </Button>
                ) : null}
              </p>
            ) : null}
            <p>
              Choose an option explicitly. Nothing is sent to the customer
              automatically. Native share and print depend on device
              integration.
            </p>
          </Sheet>
        </div>
      ) : null}
    </section>
  );
}
