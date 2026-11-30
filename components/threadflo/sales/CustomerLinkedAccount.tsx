"use client";
import { OpeningBills } from "@/components/bridge/OpeningBills";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { customerUUID } from "@/lib/threadflo/customer-master";
import {
  appendCustomerAccount,
  customerAccountActivity,
  customerAccountCorrectionView,
  readCustomerAccount,
  type CustomerAccount,
  type CustomerAccountEntry,
} from "@/lib/threadflo/sales-customer-account";
import { Button, ActionLink, DirectoryRecord, TaskHeader, money } from "../ui";
import { readLinkedReturnAccount } from "@/lib/threadflo/sales-settled-return-account";
import { invoiceDate } from "@/lib/threadflo/sales-invoice-display";
import {
  salesAccountInvoiceHref,
  salesAccountCreditHref,
} from "@/lib/threadflo/sales-account-navigation";
import { loadStoreCreditHistory } from "@/lib/threadflo/sales-store-credit";
import { FullScreenTask } from "../FullScreenTask";
import { orderedReceiptMethods } from "@/lib/threadflo/sales-receipt-display";
import { receiptMethodLabel } from "@/lib/threadflo/sales-issued-display";
import { CustomerIdentity } from "../CustomerEditor";
import { PrimaryActionBar } from "../foundation";
import "./customer-linked-account.css";

const shortDate = (value: string) => invoiceDate(value).replace(/ \d{4}$/, "");
const shortMoney = (value: number) =>
  value >= 1000 && Number.isInteger(value / 1000)
    ? `₹${value / 1000}k`
    : money(value);
function activity(row: CustomerAccountEntry) {
  if (
    ["Return credit", "Adjustment credit", "Advance credit"].includes(row.mode)
  )
    return {
      title: `${row.reference} · ${row.mode === "Advance credit" ? "Prior advance applied" : "Customer credit applied"}`,
      amount: row.amount,
      detail: shortDate(row.date),
      footnote: "Existing credit or advance · no new money received",
      href: `/sales?visit=${row.invoice_id}`,
    };
  const rc = row.collectionDocument;
  if (rc) {
    const methods = rc.snapshot.methods,
      split = methods.length > 1,
      method = methods[0];
    const label = (mode: string) => (mode === "Bank transfer" ? "Bank" : mode);
    return {
      title: `${rc.reference} · ${split ? "Split collection" : label(method.mode) + " received"}`,
      amount: rc.amount,
      detail: `${shortDate(rc.accounting_date)} · ${split ? methods.map((p) => `${label(p.mode)} ${shortMoney(p.amount)}`).join(" + ") : [method.mode === "Cash" ? "Cash counter" : method.mode, method.reference].filter(Boolean).join(" · ")}`,
      footnote:
        rc.snapshot.origin === "invoice_issue"
          ? "Received at checkout"
          : rc.due_after === 0
            ? "Final collection · balance settled"
            : "Collection after invoice issue",
      href: `/sales?${new URLSearchParams({ visit: row.invoice_id, receipt: rc.event_id })}`,
    };
  }
  if (row.kind === "invoice")
    return {
      title: `${row.reference} · Sales invoice`,
      amount: row.amount,
      detail: `${shortDate(row.date)}${row.invoiceSource ? ` · ${row.invoiceSource.quantity} ${row.invoiceSource.units.length === 1 ? row.invoiceSource.units[0] : "items"}${row.invoiceSource.saleType ? " " + row.invoiceSource.saleType.toLowerCase() : ""}` : ""}`,
      footnote: "Original issued invoice · unchanged",
      href: `/sales?visit=${row.invoice_id}`,
    };
  if (row.kind === "amount_correction")
    return {
      title: `${row.reference} · Amount correction`,
      amount: row.amount,
      detail: `${shortDate(row.date)} · ${row.mode}`,
      footnote: "Linked adjustment · not money received",
      href: `/sales/corrections?visit=${row.invoice_id}&adjustment=${row.source_id}`,
    };
  const labels: Record<string, string> = {
    receipt: "Receipt recorded",
    return: "Return resolution",
    refund: "Refund recorded",
    credit_applied: "Customer credit applied",
    advance_applied: "Prior advance applied",
    legacy_invoice: "Earlier sales invoice",
  };
  return {
    title: `${row.reference} · ${labels[row.kind] || "Linked transaction"}`,
    amount: row.amount,
    detail: `${shortDate(row.date)}${row.mode ? ` · ${row.mode}` : ""}`,
    footnote:
      row.kind === "legacy_invoice"
        ? "Balance needs reconciliation · not included above"
        : row.kind.includes("applied")
          ? "Existing credit or advance · no new money received"
          : "Original source retained · no new reference inferred",
    href:
      row.kind === "legacy_invoice"
        ? `/r/${row.invoice_id}`
        : `/sales?visit=${row.invoice_id}`,
  };
}

/** I20/N04/N06/N08/N17/N35. This read-only account never posts an independent
 * balance or recreates receipts. All actions open their existing source. */
export function CustomerLinkedAccount({
  entity,
  customer,
}: {
  entity: string;
  customer: string;
}) {
  const router = useRouter(),
    params = useSearchParams(),
    source = params.get("source") || "",
    sale = params.get("sale") || "",
    entry = params.get("entry") || "master";
  const [creditBusy, setCreditBusy] = useState(false),
    [creditError, setCreditError] = useState("");
  const creditRequest = useRef<AbortController | null>(null);
  const safeSale = customerUUID.test(sale) ? sale : "",
    safeSource = customerUUID.test(source) ? source : "";
  const directoryReturn = params.get("return") || "",
    safeDirectoryReturn = /^\/more\/customers(?:\?[^#]*)?$/.test(
      directoryReturn,
    )
      ? directoryReturn
      : "/more/customers";
  const back = safeSale
    ? `/sales?visit=${safeSale}`
    : safeSource
      ? `/sales?visit=${safeSource}`
      : `/more/customers/${customer}?return=${encodeURIComponent(safeDirectoryReturn)}`;
  const accountOverview = !safeSale && !safeSource && !params.get("view");
  const transactionView = !safeSale && !safeSource && params.get("view") === "transactions";
  const [linkedReturn, setLinkedReturn] = useState<Awaited<ReturnType<typeof readLinkedReturnAccount>>>(null);
  const [account, setAccount] = useState<CustomerAccount | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [olderBusy, setOlderBusy] = useState(false),
    [olderError, setOlderError] = useState("");
  const request = useRef<AbortController | null>(null),
    olderRequest = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    creditRequest.current?.abort();
    creditRequest.current = null;
    setCreditBusy(false);
    setCreditError("");
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    setAccount(null);
    setLinkedReturn(null);
    setOlderError("");
    if (!customerUUID.test(entity) || !customerUUID.test(customer)) {
      setError(
        "Choose the customer and store before opening their account. No balance is inferred.",
      );
      setLoading(false);
      return;
    }
    try {
      const response = await fetch(
          `/api/workspace/party-account?${new URLSearchParams({ entity, party: customer, kind: "customer", offset: "0", ...(safeSource ? { source: safeSource } : {}) })}`,
          { cache: "no-store", signal: controller.signal },
        ),
        body = await response.json();
      if (!response.ok)
        throw Error(body.error || "Customer account unavailable.");
      const value = readCustomerAccount(body, customer, 0);
      // Source enrichment is optional. The complete linked ledger remains usable
      // if the original invoice or refund receipt cannot be verified.
      const settlement = (accountOverview || transactionView)
        ? await readLinkedReturnAccount(value, entity, controller.signal).catch(() => null)
        : null;
      if (!controller.signal.aborted) {
        setAccount(value);
        setLinkedReturn(settlement);
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError((reason as Error).message);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [entity, customer, safeSource, accountOverview, transactionView]);
  useEffect(() => {
    void load();
    return () => {
      request.current?.abort();
      olderRequest.current?.abort();
      creditRequest.current?.abort();
    };
  }, [load]);
  async function older() {
    if (!account || olderBusy) return;
    const next =
      account.next ??
      account.refundNext ??
      account.adjustmentNext ??
      account.advanceNext ?? account.originalBillsNext;
    if (next == null) return;
    olderRequest.current?.abort();
    const controller = new AbortController();
    olderRequest.current = controller;
    setOlderBusy(true);
    setOlderError("");
    try {
      const response = await fetch(
          `/api/workspace/party-account?${new URLSearchParams({ entity, party: customer, kind: "customer", offset: String(next), ...(safeSource ? { source: safeSource } : {}) })}`,
          { cache: "no-store", signal: controller.signal },
        ),
        body = await response.json();
      if (!response.ok)
        throw Error(body.error || "Earlier customer activity unavailable.");
      const value = readCustomerAccount(body, customer, next);
      if (!controller.signal.aborted)
        setAccount((old) => (old ? appendCustomerAccount(old, value) : value));
    } catch (reason) {
      if (!controller.signal.aborted) setOlderError((reason as Error).message);
    } finally {
      if (!controller.signal.aborted) setOlderBusy(false);
    }
  }
  const summary = account?.summary,
    due = summary?.balanceDue,
    rows = account ? customerAccountActivity(account) : [];
  async function viewCreditSources() {
    if (creditRequest.current || !summary) return;
    const controller = new AbortController();
    creditRequest.current = controller;
    setCreditBusy(true);
    setCreditError("");
    try {
      const history = await loadStoreCreditHistory(
        { entity, customer },
        0,
        controller.signal,
      );
      const href = salesAccountCreditHref(
        history,
        summary.spendableCredit,
        customer,
        entity,
      );
      if (!controller.signal.aborted && href) router.push(href);
    } catch (reason) {
      if (!controller.signal.aborted)
        setCreditError(
          reason instanceof Error
            ? reason.message
            : "Original credit sources unavailable. No balance or source is inferred.",
        );
    } finally {
      if (creditRequest.current === controller) creditRequest.current = null;
      if (!controller.signal.aborted) setCreditBusy(false);
    }
  }
  const correctionView = account
    ? customerAccountCorrectionView(account)
    : null;
  const correctedPartial = Boolean(
    correctionView &&
    !correctionView.settled &&
    correctionView.laterReceipts.length,
  );
  const displayRows = correctionView ? correctionView.chronological : rows;
  const focus = safeSource
    ? rows.find(
        (row) => row.kind === "invoice" && row.invoice_id === safeSource,
      )
    : undefined;
  const unique = account?.outstandingInvoice;
  const sourceInvoice = safeSource
    ? account?.focusInvoice?.id === safeSource
      ? account.focusInvoice
      : focus
        ? { id: focus.invoice_id, reference: focus.reference }
        : null
    : focus
      ? { id: focus.invoice_id, reference: focus.reference }
      : unique;
  const saleContext = Boolean(safeSale),
    emptySale = saleContext && entry === "empty-sale",
    unpaid = due !== undefined && due > 0;
  const c = account?.contact,
    footerTitle = c
      ? `${c.name} · ${unpaid ? money(due) + " due" : due === 0 ? (correctionView ? "account settled" : "fully paid") : "Balance not confirmed"}`
      : "Customer account";
  const primaryHref =
    correctionView && !saleContext
      ? salesAccountInvoiceHref(
          correctionView.invoice.invoice_id,
          customer,
          entity,
          { source: correctionView.invoice.invoice_id, payment: unpaid },
        ) || "/sales/history"
      : emptySale || (saleContext && due === 0)
        ? back
        : sourceInvoice
          ? salesAccountInvoiceHref(sourceInvoice.id, customer, entity, {
              ...(safeSale
                ? { sale: safeSale, entry: emptySale ? "empty-sale" : "sale" }
                : {}),
              source: safeSource,
              payment: saleContext && unpaid,
            }) || "/sales/history"
          : `/sales/history`;
  const primaryLabel =
    correctionView && !saleContext
      ? correctionView.settled
        ? "View issued invoice"
        : "Record payment"
      : emptySale
        ? "Continue selling"
        : saleContext && due === 0
          ? "Continue current sale"
          : saleContext && unpaid && sourceInvoice
            ? summary?.actualCollected &&
              summary.actualCollected > 0 &&
              rows.some(
                (r) =>
                  r.collectionDocument?.snapshot.origin !== "invoice_issue" &&
                  r.collectionDocument,
              )
              ? "Record remaining payment"
              : "Record payment"
            : safeSource && sourceInvoice
              ? `View ${sourceInvoice.reference}`
              : unpaid && unique
                ? "Open outstanding invoice"
                : "View invoices";
  const node =
    correctionView && !saleContext
      ? correctionView.settled
        ? "2553:13901"
        : correctedPartial
          ? "2551:14239"
          : "2548:13324"
      : safeSource
        ? "2475:9818"
        : emptySale
          ? "2490:10318"
          : !saleContext
            ? "2488:15620"
            : due === 0
              ? "2487:10169"
              : rows.some(
                    (r) =>
                      r.collectionDocument &&
                      r.collectionDocument.snapshot.origin !== "invoice_issue",
                  )
                ? "2487:10032"
                : "2487:9895";
  const pagination = account && (
    <>
      <OpeningBills account={account} />
      {account.next !== null ||
      account.refundNext != null ||
      account.adjustmentNext != null ||
      account.advanceNext != null || account.originalBillsNext != null ? (
        <Button disabled={olderBusy} onClick={() => void older()}>
          {olderBusy
            ? "Loading earlier transactions…"
            : "Load earlier transactions"}
        </Button>
      ) : null}
      {olderError ? (
        <div role="alert">
          <p>{olderError}</p>
          <p>Previously verified records remain visible.</p>
          <Button onClick={() => void older()}>
            Retry earlier transactions
          </Button>
        </div>
      ) : null}
    </>
  );
  const accountPath = `/more/customers/${customer}/account?${new URLSearchParams({ entity })}`;
  if (transactionView) {
    const ledgerRows = account && (
      <div className="tf-directory-list">
        {rows.map((row) => {
          const detail = activity(row);
          const href =
            row.kind === "invoice"
              ? salesAccountInvoiceHref(
                  row.invoice_id,
                  customer,
                  entity,
                ) || detail.href
              : detail.href;
          return (
            <DirectoryRecord
              key={row.key}
              name={row.collectionDocument?.reference || row.reference}
              detail={
                detail.title.slice(detail.title.indexOf(" · ") + 3) +
                " · " +
                money(detail.amount)
              }
              href={href}
            />
          );
        })}
        {account.advances?.map((a) => (
          <DirectoryRecord
            key={a.id}
            name={a.reference}
            detail={"Advance received · " + money(a.amount)}
            href={`/sales/orders/fulfilment?id=${a.order_id}&entity=${entity}`}
          />
        ))}
        {account.refundPayables?.map((p) => (
          <DirectoryRecord
            key={p.id}
            name={p.remaining > 0 ? "Refund payable" : "Refund settled"}
            detail={
              money(p.remaining) +
              " remaining · " +
              money(p.paid) +
              " recorded"
            }
            href={`/sales/refunds?visit=${p.visit_id}&payable=${p.id}`}
          />
        ))}
      </div>
    );
    return (
      <section
        className="wf-master-screen wf-people"
        data-figma-node="2965:35510"
      >
        <TaskHeader
          title="Transactions"
          back={back}
          backLabel="Back to customer details"
        />
        <div className="wf-master-body more-customer-transactions">
          {loading && <p role="status">Loading transactions…</p>}
          {error && (
            <div role="alert">
              <p>{error}</p>
              <Button onClick={() => void load()}>Retry transactions</Button>
            </div>
          )}
          {account && c && (
            <>
              <CustomerIdentity customer={c} reference={c.code} />
              {linkedReturn ? <>
                <div className="tf-directory-list">
                  <DirectoryRecord name={linkedReturn.invoice.reference} detail={"Sales invoice · " + money(linkedReturn.invoice.amount)}
                    href={salesAccountInvoiceHref(linkedReturn.invoice.invoice_id, customer, entity) || activity(linkedReturn.invoice).href} />
                  <DirectoryRecord name={linkedReturn.document.reference}
                    detail={"Sales return · " + money(linkedReturn.document.amount) + (linkedReturn.payment ? " refund recorded" : " refund payable")}
                    href={`/sales/return-documents/${linkedReturn.invoice.invoice_id}/${linkedReturn.document.event_id}?${new URLSearchParams({accountReturn:accountPath})}`} />
                </div>
                <details className="more-customer-extra"><summary>All account entries</summary>{ledgerRows}</details>
              </> : ledgerRows}
              {!rows.length &&
                !account.advances?.length &&
                !account.refundPayables?.length && (
                  <p>No recorded transactions in this branch.</p>
                )}
              {pagination}
            </>
          )}
        </div>
      </section>
    );
  }
  if (accountOverview && !loading && !error && c?.id === customer && summary && linkedReturn) {
    const { invoice, document, payment } = linkedReturn;
    const line = document.snapshot.lines[0];
    if (!payment) {
      const fullHistory = accountPath + "&view=history";
      return <FullScreenTask title="Customer account" context={[c.name, c.phone && "•••• " + c.phone.slice(-4)].filter(Boolean).join(" · ")}
        node="2965:34571" className="checkout-native-task" onBack={() => router.push(back)}>
        <h2>Balances</h2>
        {account && <OpeningBills account={account} />}
        <div className="tf-review-value"><span>Refund payable</span><span>{money(summary.refundDue)}</span></div>
        <div className="customer-account-activity-heading"><h2>Recent activity</h2><Link href={fullHistory}>All</Link></div>
        <DirectoryRecord name={invoice.reference + " · Sales invoice"} detail={linkedReturn.quantityText + " · " + shortDate(invoice.date)} value={money(invoice.amount)}
          href={salesAccountInvoiceHref(invoice.invoice_id, customer, entity) || activity(invoice).href}/>
        <DirectoryRecord name={document.reference + " · Sales return"}
          detail={[line.quantity + " " + (line.name || line.code || line.unit), "refund payable", shortDate(document.accounting_date)].join(" · ")} value={money(document.amount)}
          href={`/sales/return-documents/${invoice.invoice_id}/${document.event_id}?${new URLSearchParams({ accountReturn: accountPath })}`}/>
      </FullScreenTask>;
    }
    return (
      <FullScreenTask title="Customer account" context={[c.name, c.code].filter(Boolean).join(" · ")}
        node="2967:39626" className="checkout-native-task" onBack={() => router.push(back)}>
        <h2>Balances</h2>
        {account && <OpeningBills account={account} />}
        <div className="tf-review-value"><span>Refund due</span><span>{money(summary.refundDue)}</span></div>
        <div className="tf-review-value"><span>Return credit</span><span>{money(summary.returnCredit)}</span></div>
        <div className="tf-review-value"><span>Refund recorded</span><span>{money(summary.refundRecorded)} · {payment.method}</span></div>
        <h2>Activity</h2>
        <DirectoryRecord name={document.reference} value={money(document.amount)}
          detail={["Settled return", [line.quantity, line.name || line.code || line.unit].filter(Boolean).join(" ")].join(" · ")}
          href={`/sales/return-documents/${invoice.invoice_id}/${document.event_id}?${new URLSearchParams({ accountReturn: accountPath })}`} />
        <DirectoryRecord name={invoice.reference} detail="Original invoice · paid" value={money(invoice.amount)}
          href={salesAccountInvoiceHref(invoice.invoice_id, customer, entity) || activity(invoice).href} />
        <Link className="checkout-note" href={accountPath + "&view=history"}>Full account history</Link>
      </FullScreenTask>
    );
  }
  const collectHref =
    unique &&
    salesAccountInvoiceHref(unique.id, customer, entity, { payment: true });
  if (
    !safeSale &&
    !safeSource &&
    !loading &&
    !error &&
    unpaid &&
    collectHref &&
    account &&
    c &&
    summary &&
    Number.isFinite(summary.originalInvoiced) &&
    Number.isFinite(summary.actualCollected) &&
    !summary.amountCorrections &&
    !summary.spendableCredit &&
    !summary.unappliedAdvance &&
    !summary.refundDue &&
    !account.advances?.length &&
    !account.refundPayables?.length &&
    !account.amountCorrections?.length &&
    account.linkedSourcesAvailable !== false &&
    account.collectionDocumentsAvailable !== false &&
    rows.length > 0 &&
    rows.every((row) => row.kind === "invoice" || row.collectionDocument)
  ) {
    return (
      <FullScreenTask
        title="Customer account"
        context={[c.name, c.phone && "•••• " + c.phone.slice(-4)]
          .filter(Boolean)
          .join(" · ")}
        node="2959:31196"
        className="checkout-native-task"
        onBack={() => router.push(back)}
        footer={
          <>
            <ActionLink variant="primary" href={collectHref}>
              Record payment
            </ActionLink>
            <Button onClick={() => router.push(back)}>Done</Button>
          </>
        }
      >
        <h2>Balance</h2>
        {[
          ["Outstanding", summary.balanceDue],
          ["Invoiced", summary.originalInvoiced],
          ["Received", summary.actualCollected],
        ].map(([label, value]) => (
          <div key={label} className="tf-review-value">
            <span>{label}</span>
            <span>{money(Number(value))}</span>
          </div>
        ))}
        <h2>Activity</h2>
        {rows.map((row) => {
          const invoice = salesAccountInvoiceHref(
            row.invoice_id,
            customer,
            entity,
          );
          const receipt = row.collectionDocument,
            source = row.invoiceSource;
          const detail = receipt
            ? orderedReceiptMethods(receipt)
                .map((p) => receiptMethodLabel(p.mode) + " " + money(p.amount))
                .join(" + ")
            : [
                source?.saleType
                  ? source.saleType + " invoice"
                  : "Sales invoice",
                source &&
                  source.quantity +
                    " " +
                    (source.units.length === 1 ? source.units[0] : "items"),
              ]
                .filter(Boolean)
                .join(" · ");
          return (
            <DirectoryRecord
              key={row.key}
              name={receipt?.reference || row.reference}
              detail={detail}
              value={money(receipt?.amount ?? row.amount)}
              href={
                invoice
                  ? invoice +
                    (receipt
                      ? "&receipt=" + encodeURIComponent(receipt.event_id)
                      : "")
                  : activity(row).href
              }
            />
          );
        })}
        {pagination}
        <small>Balances derive from linked records.</small>
      </FullScreenTask>
    );
  }
  return (
    <section
      className={`tf-customer-linked-account${correctionView ? " tf-customer-account-corrected" : ""}${correctedPartial ? " tf-customer-account-corrected-partial" : ""}${correctionView?.settled ? " tf-customer-account-corrected-settled" : ""}`}
      data-figma-node={node}
    >
      <TaskHeader
        title="Customer account"
        back={back}
        backLabel="Back from customer account"
        backIcon="invoice-wholesale"
      />
      <div
        className={`tf-customer-account-scroll${due === 0 ? " tf-customer-account-settled" : ""}`}
      >
        {loading ? <p role="status">Loading customer account…</p> : null}
        {error ? (
          <div role="alert">
            <p>{error}</p>
            <p>Balances are not confirmed. No transactions have changed.</p>
            <Button onClick={() => void load()}>Retry account</Button>
          </div>
        ) : null}
        {account && c && summary ? (
          <>
            <h2>
              {c.name}
              {c.phone ? ` · •••• ${c.phone.slice(-4)}` : ""}
            </h2>
            <p className="tf-customer-account-caption">
              {c.type} customer ·{" "}
              {correctionView?.settled
                ? "Customer Master"
                : "billing details in Customer Master"}
            </p>
            <div className="tf-customer-account-summary">
              <strong>{money(summary.balanceDue)}</strong>
              <p>
                {safeSource && unique?.id === safeSource && !correctionView
                  ? `Outstanding from ${unique.reference}`
                  : summary.outstandingInvoices === 0
                    ? "No outstanding invoices"
                    : summary.outstandingInvoices !== undefined
                      ? `${summary.outstandingInvoices} outstanding ${summary.outstandingInvoices === 1 ? "invoice" : "invoices"}${unique ? ` · ${unique.reference}` : ""}`
                      : "Outstanding from linked sales invoices"}
              </p>
              <small>
                {correctionView?.settled ? (
                  `${money(summary.originalInvoiced)} − ${money(summary.actualCollected)} received − ${money(summary.amountCorrections)} adjusted`
                ) : (
                  <>
                    {summary.originalInvoiced !== undefined
                      ? `${money(summary.originalInvoiced)} invoiced`
                      : "Original invoiced total unavailable"}
                    {summary.actualCollected !== undefined
                      ? ` · ${money(summary.actualCollected)} received`
                      : " · Received total unavailable"}
                    {summary.amountCorrections > 0
                      ? ` · ${money(summary.amountCorrections)} adjusted`
                      : ""}
                  </>
                )}
              </small>
            </div>
            <h3>Account activity</h3>
            <div className="tf-customer-account-events">
              {(correctionView?.settled
                ? [correctionView.invoice]
                : displayRows
              ).map((row) => {
                const view = activity(row);
                const compactCorrection = row.kind === "amount_correction";
                const compactReceipt =
                  correctedPartial &&
                  Boolean(
                    row.collectionDocument &&
                    row.collectionDocument.snapshot.origin !== "invoice_issue",
                  );
                const correctionLines = row.correctionSource?.lines;
                return (
                  <Link
                    className={`tf-customer-account-event${compactCorrection ? " tf-customer-account-correction-event" : ""}${compactReceipt ? " tf-customer-account-compact-receipt" : ""}`}
                    key={row.key}
                    href={
                      row.kind === "invoice"
                        ? salesAccountInvoiceHref(
                            row.invoice_id,
                            customer,
                            entity,
                            {
                              ...(safeSale
                                ? {
                                    sale: safeSale,
                                    entry: emptySale ? "empty-sale" : "sale",
                                  }
                                : {}),
                              source: safeSource,
                            },
                          ) || "/sales/history"
                        : view.href
                    }
                  >
                    <strong>
                      {compactCorrection
                        ? `${row.reference} · ${correctedPartial ? "Correction" : "Price correction"}`
                        : correctionView?.settled
                          ? `${row.reference} · Issued Sales Invoice`
                          : view.title}
                    </strong>
                    <b>
                      {compactCorrection ? "−" : ""}
                      {money(view.amount)}
                    </b>
                    <span>
                      {compactCorrection
                        ? correctionLines?.length && !correctedPartial
                          ? `${correctionLines.map((line) => `${line.quantity} ${line.unit}${line.name ? ` · ${line.name}` : ""}`).join(" / ")} · issued invoice unchanged`
                          : "Original invoice unchanged"
                        : compactReceipt
                          ? "Collected after correction"
                          : correctionView?.settled
                            ? "Original tax invoice unchanged"
                            : view.detail}
                    </span>
                    {!compactCorrection &&
                    !compactReceipt &&
                    !correctionView?.settled ? (
                      <small>{view.footnote}</small>
                    ) : null}
                  </Link>
                );
              })}
              {correctionView?.settled ? (
                <>
                  <div className="tf-customer-account-event tf-customer-account-receipt-group">
                    <strong>
                      {correctionView.receipts.length} payment{" "}
                      {correctionView.receipts.length === 1
                        ? "receipt"
                        : "receipts"}
                    </strong>
                    <b>{money(summary.actualCollected)}</b>
                    <span>
                      {correctionView.receipts.map((row, index) => (
                        <span key={row.key}>
                          {index ? " · " : ""}
                          <Link
                            href={`/sales?${new URLSearchParams({ visit: row.invoice_id, receipt: row.collectionDocument!.event_id })}`}
                          >
                            {row.collectionDocument!.reference}
                          </Link>
                        </span>
                      ))}
                    </span>
                  </div>
                  {correctionView.corrections.map((row) => (
                    <Link
                      className="tf-customer-account-event tf-customer-account-correction-event"
                      key={row.key}
                      href={`/sales/corrections?${new URLSearchParams({ visit: row.invoice_id, adjustment: row.source_id })}`}
                    >
                      <strong>{row.reference} · Price correction</strong>
                      <b>−{money(row.amount)}</b>
                      <span>Recorded separately from original invoice</span>
                    </Link>
                  ))}
                </>
              ) : null}
              {!rows.length ? (
                <p>No recorded transactions in this branch.</p>
              ) : null}
              {account.advances?.map((a) => (
                <Link
                  className="tf-customer-account-event"
                  href={`/sales/orders/fulfilment?id=${a.order_id}&entity=${entity}`}
                  key={a.id}
                >
                  <strong>{a.reference} · Advance received</strong>
                  <b>{money(a.amount)}</b>
                  <span>
                    {shortDate(a.accounting_date)} · {a.method}
                  </span>
                  <small>
                    {money(a.remaining)} unapplied · not an invoice payment
                  </small>
                </Link>
              ))}
              {account.refundPayables?.map((p) => (
                <Link
                  className="tf-customer-account-event"
                  href={`/sales/refunds?visit=${p.visit_id}&payable=${p.id}`}
                  key={p.id}
                >
                  <strong>
                    {p.remaining > 0 ? "Refund payable" : "Refund settled"}
                  </strong>
                  <b>{money(p.remaining)}</b>
                  <span>{money(p.paid)} recorded</span>
                  <small>
                    Actual refund obligation · original invoice retained
                  </small>
                </Link>
              ))}
              {pagination}
            </div>
            {summary.legacyInvoices > 0 ||
            summary.spendableCredit > 0 ||
            summary.unappliedAdvance > 0 ||
            summary.refundDue > 0 ||
            (summary.amountCorrections > 0 && !correctionView) ? (
              <div
                className="tf-customer-account-extra"
                aria-label="Separate account balances"
              >
                {summary.legacyInvoices > 0 ? (
                  <p>
                    {summary.legacyInvoices} earlier invoices need balance
                    reconciliation; their balances are not included above.
                  </p>
                ) : null}
                {summary.spendableCredit > 0 ? (
                  <p>
                    Available store credit · {money(summary.spendableCredit)}{" "}
                    <Link
                      href={`/sales/customer-account?entity=${entity}&customer=${customer}`}
                      aria-busy={creditBusy || undefined}
                      aria-disabled={creditBusy || undefined}
                      onClick={(event) => {
                        if (
                          !event.metaKey &&
                          !event.ctrlKey &&
                          !event.shiftKey &&
                          !event.altKey
                        ) {
                          event.preventDefault();
                          void viewCreditSources();
                        }
                      }}
                    >
                      View sources ›
                    </Link>
                  </p>
                ) : null}
                {creditError ? (
                  <p role="alert">{creditError} Use View sources to retry.</p>
                ) : null}
                {summary.unappliedAdvance > 0 ? (
                  <p>Unapplied advance · {money(summary.unappliedAdvance)}</p>
                ) : null}
                {summary.refundDue > 0 ? (
                  <p>Refund due · {money(summary.refundDue)}</p>
                ) : null}
                {summary.amountCorrections > 0 && !correctionView ? (
                  <p>
                    Amount corrections · {money(summary.amountCorrections)} ·
                    not money received
                  </p>
                ) : null}
              </div>
            ) : null}
            {account.collectionDocumentsAvailable === false ? (
              <p role="status">
                Some historical payments have no numbered receipt document.
                Their actual records remain available; no receipt number is
                inferred.
              </p>
            ) : null}
            {due !== 0 || correctionView?.settled ? (
              <p className="tf-customer-account-explanation">
                {correctionView?.settled
                  ? "Balance is derived from invoices, receipts and adjustments."
                  : "Customer account is a view of linked invoices and receipts; it is not an independent balance ledger."}
              </p>
            ) : null}
          </>
        ) : null}
      </div>
      <PrimaryActionBar className="tf-customer-account-dock">
        <strong>{footerTitle}</strong>
        {account && !error ? (
          <ActionLink variant="primary" href={primaryHref}>
            {primaryLabel}
          </ActionLink>
        ) : (
          <Button variant="primary" disabled>
            Account unavailable
          </Button>
        )}
        <small>
          {correctionView
            ? correctionView.settled
              ? "No outstanding customer balance"
              : correctedPartial
                ? "Balance derived from source-linked records only"
                : `Derived from ${[correctionView.invoice.reference, ...correctionView.receipts.map((row) => row.collectionDocument!.reference), ...correctionView.corrections.map((row) => row.reference)].join(", ")}`
            : safeSource
              ? "All related records retained · no duplicated balances"
              : "All invoices and receipts remain linked to this customer"}
        </small>
      </PrimaryActionBar>
    </section>
  );
}
