"use client";
import type { OpeningAccount } from "@/lib/threadflo/sales-customer-account";
import { OpeningBills } from "@/components/bridge/OpeningBills";
import { useEffect, useState } from "react";
import Link from "next/link";
import { formatAccountingDate as dateLabel } from "@/lib/format";
import { useSearchParams } from "next/navigation";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { useAuth } from "@/lib/auth";
import type { CustomerContact } from "@/lib/threadflo/customer-master";
import { CustomerIdentity } from "./CustomerEditor";
import { PeopleDatum } from "./Customers";
import { ProductionFlow } from "./production/ProductionFlow";
import { Button, money } from "./ui";
import type { RefundPayable } from "@/lib/threadflo/sales-refunds";
import { CustomerLinkedAccount } from "./sales/CustomerLinkedAccount";
type Entry = {
  key: string;
  kind: string;
  source_id: string;
  invoice_id: string;
  reference: string;
  date: string;
  amount: number;
  mode: string;
  balance: number | null;
  credit_remaining?: number;
  due_date: string | null;
  status: string;
};
type Account = OpeningAccount & {
  contact: CustomerContact;
  summary: Record<string, number>;
  entries: Entry[];
  next: number | null;
  refundPayables?: RefundPayable[];
  refundNext?: number | null;
  adjustmentNext?: number | null;
  advanceNext?: number | null;
  amountCorrections?: Entry[];
  advances?: {
    id: string;
    order_id: string;
    reference: string;
    amount: number;
    method: string;
    payment_reference: string;
    accounting_date: string;
    remaining: number;
  }[];
};
const labels: Record<string, string> = {
  invoice: "Original invoice",
  receipt: "Receipt recorded",
  refund: "Refund recorded",
  credit_applied: "Customer credit used",
  return: "Return credit",
  purchase: "Purchase invoice",
  supplier_payment: "Payment recorded",
  purchase_return: "Supplier adjustment",
  legacy_invoice: "Earlier sales invoice",
  amount_correction: "Amount correction",
  advance_applied: "Prior advance applied · no new money",
};
export function PartyAccount({
  id,
  kind,
}: {
  id: string;
  kind: "customer" | "supplier";
}) {
  const boot = useWorkspaceBootstrap(),
    auth = useAuth(),
    entity = boot.data?.activeEntityId || "";
  return kind === "customer" ? (
    <CustomerLinkedAccount
      key={`${auth.user?.id}:${auth.user?.businessId}:${entity}:${id}`}
      entity={entity}
      customer={id}
    />
  ) : (
    <ScopedPartyAccount
      key={`${auth.user?.id}:${auth.user?.businessId}:${entity}:${kind}:${id}`}
      entity={entity}
      id={id}
      kind={kind}
    />
  );
}
function ScopedPartyAccount({
  entity,
  id,
  kind,
}: {
  entity: string;
  id: string;
  kind: "customer" | "supplier";
}) {
  const params = useSearchParams(),
    returnPath = params.get("return") || "",
    safeReturn = /^\/more\/customers(?:\?[^#]*)?$/.test(returnPath)
      ? returnPath
      : "/more/customers",
    back =
      kind === "customer"
        ? `/more/customers/${id}?return=${encodeURIComponent(safeReturn)}`
        : `/more/parties/${id}`,
    title = kind === "customer" ? "Customer account" : "Supplier account";
  const [account, setAccount] = useState<Account | null>(null),
    [offset, setOffset] = useState(0),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [attempt, setAttempt] = useState(0),
    [detail, setDetail] = useState<Entry | null>(null);
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void fetch(
      `/api/workspace/party-account?${new URLSearchParams({ entity, party: id, kind, offset: String(offset) })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "Account unavailable.");
        if (!controller.signal.aborted)
          setAccount((old) =>
            offset && old
              ? {
                  ...body,
                  entries: [
                    ...old.entries,
                    ...body.entries.filter(
                      (entry: Entry) =>
                        !old.entries.some((row) => row.key === entry.key),
                    ),
                  ],
                  originalBills:[...(old.originalBills||[]),...(body.originalBills||[]).filter((bill:{line_id:string})=>!old.originalBills?.some(b=>b.line_id===bill.line_id))],
                  refundPayables: [
                    ...(old.refundPayables || []),
                    ...(body.refundPayables || []).filter(
                      (payable: RefundPayable) =>
                        !old.refundPayables?.some(
                          (row) => row.id === payable.id,
                        ),
                    ),
                  ],
                  amountCorrections: [
                    ...(old.amountCorrections || []),
                    ...(body.amountCorrections || []).filter(
                      (entry: Entry) =>
                        !old.amountCorrections?.some(
                          (row) => row.key === entry.key,
                        ),
                    ),
                  ],
                  advances: [
                    ...(old.advances || []),
                    ...(body.advances || []).filter(
                      (entry: { id: string }) =>
                        !old.advances?.some((row) => row.id === entry.id),
                    ),
                  ],
                }
              : body,
          );
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [entity, id, kind, offset, attempt]);
  const summary = account?.summary,
    knownMoney = (value:number|undefined) => typeof value==="number"&&Number.isFinite(value)?money(value):"Not confirmed",
    dueDates=account?.entries.filter(entry=>entry.kind==="purchase"&&entry.balance!==null&&entry.balance>0&&entry.due_date).map(entry=>entry.due_date!).sort()||[],
    showDue = kind === "supplier" || Boolean(summary?.balanceDue),
    source = (entry: Entry) =>
      entry.kind === "legacy_invoice"
        ? `/r/${entry.invoice_id}`
        : kind === "customer"
          ? `/sales?visit=${entry.invoice_id}`
          : `/r/${entry.invoice_id}?${new URLSearchParams({ return: "/more/parties/" + id + "/account" })}`;
  return (
    <section
      className={`wf-master-screen wf-people ${kind==="supplier"?"more-supplier-account":"more-customer-account"}`}
      data-figma-node={kind === "customer" ? "2619:5919" : "2658:6867"}
    >
      <header className="wf-task-header">
        <Link
          className="wf-back"
          href={back}
          aria-label="Back to contact details"
        >
          <img
            src="/approved/icons/people-back.svg"
            width="20"
            height="20"
            alt=""
          />
        </Link>
        <h1>{title}</h1>
      </header>
      <div className="wf-master-body wf-people-account">
        {error ? (
          <div role="alert">
            <p>{error}</p>
            <p>
              Balances are not confirmed. No transactions have been changed.
            </p>
            <Button onClick={() => setAttempt((n) => n + 1)}>
              Retry account
            </Button>
          </div>
        ) : null}
        {loading ? <p role="status">Loading account…</p> : null}
        {account && summary && !error ? (
          <>
            <CustomerIdentity customer={account.contact} reference={kind === "supplier" ? account.contact.code || account.contact.type : undefined} />
            {kind==="supplier"?<>
              <PeopleDatum label="Amount due" value={knownMoney(summary.balanceDue)}/>
              <PeopleDatum label={account.next!==null?"Due date · loaded invoices":"Due date"} value={dateLabel(dueDates[0]||null)}/>
            </>:<div className="wf-people-balance">
              <span>
                {summary.legacyInvoices
                  ? "Sales workspace balance"
                  : showDue
                    ? "Amount due"
                    : "Refund due"}
              </span>
              <strong>
                {money(
                  summary.legacyInvoices || showDue
                    ? summary.balanceDue
                    : summary.refundDue,
                )}
              </strong>
              <small>
                {summary.invoices} recorded{" "}
                {summary.invoices === 1 ? "invoice" : "invoices"} · current
                branch
              </small>
            </div>}
            <OpeningBills account={account}/>
            {summary.legacyInvoices > 0 ? (
              <p role="status">
                {summary.legacyInvoices} earlier sales{" "}
                {summary.legacyInvoices === 1
                  ? "invoice needs"
                  : "invoices need"}{" "}
                balance reconciliation. Open the original records below. Their
                balances are not included in this Sales workspace balance.
              </p>
            ) : null}
            {kind === "customer" ? (
              <>
                {summary.actualCollected !== undefined ? (
                  <PeopleDatum
                    label="Money received"
                    value={money(summary.actualCollected)}
                  />
                ) : null}
                {summary.amountCorrections > 0 ? (
                  <PeopleDatum
                    label="Amount corrections · not money received"
                    value={money(summary.amountCorrections)}
                  />
                ) : null}
                {summary.unappliedAdvance > 0 ? (
                  <PeopleDatum
                    label="Unapplied advance"
                    value={money(summary.unappliedAdvance)}
                  />
                ) : null}
                <PeopleDatum
                  label="Return credit"
                  value={money(summary.returnCredit)}
                />
                <PeopleDatum
                  label="Refund recorded"
                  value={money(summary.refundRecorded)}
                />
                <PeopleDatum
                  label="Spendable customer credit"
                  value={money(summary.spendableCredit)}
                />
                {(showDue || summary.legacyInvoices > 0) &&
                summary.refundDue > 0 ? (
                  <PeopleDatum
                    label="Refund due"
                    value={money(summary.refundDue)}
                  />
                ) : null}
              </>
            ) : (
              <>
                <PeopleDatum
                  label="Payments recorded"
                  value={knownMoney(summary.payments)}
                />
                <PeopleDatum
                  label="Credits applied"
                  value={knownMoney(summary.creditsApplied)}
                />
                {summary.supplierCredit > 0 ? (
                  <PeopleDatum
                    label="Unapplied supplier credit"
                    value={money(summary.supplierCredit)}
                  />
                ) : null}
              </>
            )}
            {account.entries.map((entry) => (
              <button
                key={entry.key}
                className="wf-people-record"
                onClick={() => setDetail(entry)}
              >
                <span>
                  <strong>{labels[entry.kind] || "Linked transaction"}</strong>
                  <small>
                    {entry.reference} · {money(entry.amount)}
                    {entry.mode ? ` · ${entry.mode}` : ""}
                  </small>
                  {entry.kind === "legacy_invoice" ? (
                    <small>Balance needs reconciliation</small>
                  ) : null}
                  {kind !== "supplier" && entry.balance !== null ? (
                    <small>
                      {money(entry.balance)} due
                      {entry.due_date
                        ? ` · due ${dateLabel(entry.due_date)}`
                        : " · due date not recorded"}
                    </small>
                  ) : null}
                </span>
                <img
                  src="/approved/icons/people-chevron.svg"
                  width="20"
                  height="20"
                  alt=""
                />
              </button>
            ))}
            {account.refundPayables?.map((payable) => (
              <Link
                key={payable.id}
                className="wf-people-record"
                href={`/sales/refunds?${new URLSearchParams({ visit: payable.visit_id, payable: payable.id, return: `/more/customers/${id}/account?return=${encodeURIComponent(safeReturn)}` })}`}
              >
                <span>
                  <strong>
                    {payable.remaining > 0
                      ? "Refund payable"
                      : "Refund settled"}
                  </strong>
                  <small>
                    {money(payable.remaining)} remaining · {money(payable.paid)}{" "}
                    recorded
                  </small>
                </span>
                <img
                  src="/approved/icons/people-chevron.svg"
                  width="20"
                  height="20"
                  alt=""
                />
              </Link>
            ))}
            {account.amountCorrections?.map((entry) => (
              <Link
                key={entry.key}
                className="wf-people-record"
                href={`/sales/corrections?visit=${entry.invoice_id}&adjustment=${entry.source_id}`}
              >
                <span>
                  <strong>Amount correction</strong>
                  <small>
                    {entry.reference} · {money(entry.amount)} · {entry.mode}
                  </small>
                </span>
                <span aria-hidden="true">›</span>
              </Link>
            ))}
            {account.advances?.map((advance) => (
              <Link
                key={advance.id}
                className="wf-people-record"
                href={`/sales/orders/fulfilment?id=${advance.order_id}&entity=${entity}`}
              >
                <span>
                  <strong>Advance received · {advance.method}</strong>
                  <small>
                    {advance.reference} · {money(advance.amount)} ·{" "}
                    {money(advance.remaining)} unapplied
                  </small>
                </span>
                <span aria-hidden="true">›</span>
              </Link>
            ))}
            {!account.entries.length ? (
              <p>No recorded transactions in this branch.</p>
            ) : null}
            {account.next !== null ||
            account.refundNext != null ||
            account.adjustmentNext != null ||
            account.advanceNext != null || account.originalBillsNext != null ? (
              <Button
                disabled={loading}
                onClick={() => {
                  const next =
                    account.next ??
                    account.refundNext ??
                    account.adjustmentNext ??
                    account.advanceNext ?? account.originalBillsNext;
                  if (next != null) setOffset(next);
                }}
              >
                Load earlier transactions
              </Button>
            ) : null}
          </>
        ) : null}
      </div>
      {detail ? (
        <ProductionFlow
          label={labels[detail.kind]}
          onClose={() => setDetail(null)}
        >
          <header className="wf-task-header">
            <button
              aria-label="Back to account"
              onClick={() => setDetail(null)}
            >
              <img
                src="/approved/icons/people-back.svg"
                width="20"
                height="20"
                alt=""
              />
            </button>
            <h1>{labels[detail.kind]}</h1>
          </header>
          <div className="wf-master-body">
            <PeopleDatum label="Original invoice" value={detail.reference} />
            <PeopleDatum label="Amount" value={money(detail.amount)} />
            <PeopleDatum
              label="Accounting date"
              value={dateLabel(detail.date)}
            />
            <PeopleDatum
              label="Status"
              value={detail.status.replaceAll("_", " ")}
            />
            {detail.mode ? (
              <PeopleDatum label="Resolution / method" value={detail.mode} />
            ) : null}
            {detail.balance !== null ? (
              <>
                <PeopleDatum
                  label="Current invoice balance"
                  value={money(detail.balance)}
                />
                <PeopleDatum
                  label="Due date"
                  value={dateLabel(detail.due_date)}
                />
              </>
            ) : null}
            {detail.credit_remaining !== undefined &&
            detail.credit_remaining !== null ? (
              <PeopleDatum
                label="Remaining spendable credit"
                value={money(detail.credit_remaining)}
              />
            ) : null}
            <p className="wf-caption">
              Linked to its original invoice. Viewing this record does not post
              a payment or change stock.
            </p>
          </div>
          <footer className="wf-action-bar">
            <Link className="tf-button tf-primary" href={source(detail)}>
              Open original invoice
            </Link>
          </footer>
        </ProductionFlow>
      ) : null}
    </section>
  );
}
