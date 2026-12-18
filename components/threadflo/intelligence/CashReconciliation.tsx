"use client";

import { CashImports } from "./CashImports";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { CodAllocation, CodObservation } from "@/lib/intelligence/cash-reconciliation/cod-payout";
import { formatPaise, type Credit } from "@/lib/intelligence/cash-reconciliation/settlement";
import type { listSettlementBatches, settlementDetail } from "@/lib/server/cash-reconciliation";

type Batches = Awaited<ReturnType<typeof listSettlementBatches>>;
type Detail = Awaited<ReturnType<typeof settlementDetail>>;

const formatDate = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });
const sourceStatus = {
  matched: "Verified credits match the expected amount",
  discrepancy: "Bank credit differs from the expected amount",
  reference_review: "Bank reference needs review",
  awaiting_bank_evidence: "Awaiting bank evidence",
  awaiting_courier_payout: "Awaiting courier payout",
  expected_payout_unknown: "Expected payout unavailable",
};
const excludedReason = {
  unrelated: "This bank record carries a different settlement reference.",
  ambiguous: "More than one settlement has this reference for the same accounts.",
  reference_conflict: "The source records disagree about which settlement owns this credit.",
};
const lineLabels = { capture: "Captured payment", fee: "Documented fee", refund: "Refund included in batch" };
const amount = (paise: string | null) => paise === null ? "Unknown" : formatPaise(paise);
const cashLink = (query = "") => `/intelligence?view=cash${query}`;

async function readCash<T>(entity: string, query: Record<string, string> = {}, method = "GET", signal?: AbortSignal) {
  const response = await fetch(`/api/intelligence/cash-reconciliation?${new URLSearchParams({ entity, ...query })}`,
    { cache: "no-store", method, signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Cash reconciliation is unavailable.");
  return data as T;
}

function BankCredit({ credit, explanation, bank }: { credit: Credit; explanation: string; bank: string }) {
  return (
    <details className="in-order-source">
      <summary>{credit.statement_record} · {formatPaise(credit.amount_paise)}</summary>
      <dl className="in-order-states">
        <div><dt>Source</dt><dd>Synthetic bank statement</dd></div>
        <div><dt>Bank account</dt><dd>{bank}</dd></div>
        {credit.import_digest && <div><dt>Source file</dt><dd title={credit.import_digest}>{credit.import_name ?? credit.import_digest.slice(0,12)} · row {credit.import_line}</dd></div>}
        <div><dt>Booked</dt><dd>{formatDate.format(new Date(credit.booked_at))}</dd></div>
        <div><dt>Settlement reference</dt><dd>{credit.settlement_reference}</dd></div>
      </dl>
      <p>{explanation}</p>
      {credit.link_reference && <p>Provider confirmation · {credit.link_reference}</p>}
    </details>
  );
}

function ReportSource({ row }: { row: CodObservation }) {
  return <span title={row.import_digest}>{row.import_name ?? row.import_digest.slice(0, 12)} · row {row.import_line}</span>;
}

function CourierObservation({ row }: { row: CodObservation }) {
  return <>
    <div><dt>Original collection reported</dt><dd>{amount(row.collected_paise)}</dd></div>
    <div><dt>Awaiting remittance reported</dt><dd>{amount(row.awaiting_paise)}</dd></div>
    <div><dt>Deduction reported</dt><dd>{amount(row.deduction_paise)}</dd></div>
    <div><dt>{row.payout_status === "completed" ? "Courier-reported paid"
      : row.payout_status === "pending" ? "Planned payout amount" : "Remittance amount reported"}</dt>
      <dd>{amount(row.remittance_amount_paise)}</dd></div>
    <div><dt>Processed date</dt><dd>{row.processed_at ? formatDate.format(new Date(row.processed_at)) : "Unknown"}</dd></div>
    <div><dt>Bank reference reported</dt><dd>{row.bank_reference ?? "Unknown"}</dd></div>
    <div><dt>Source file</dt><dd><ReportSource row={row} /></dd></div>
  </>;
}

function CourierAllocation({ row, batch }: { row: CodAllocation; batch: string }) {
  const status = row.payout_status === "completed" ? "Completed payout"
    : row.payout_status === "pending" ? "Planned payout" : "Payout status unknown";
  return <details className="in-order-source">
    <summary>Installment {row.allocation_id} · {status}</summary>
    <dl className="in-order-states">
      <div><dt>Shipment AWB</dt><dd>{row.shipment_reference}</dd></div>
      <div><dt>Remittance</dt><dd>{row.remittance}</dd></div>
      <CourierObservation row={row} />
    </dl>
    {row.prior_pending && <details className="in-order-source">
      <summary>Earlier courier report · Planned payout</summary>
      <dl className="in-order-states"><CourierObservation row={row.prior_pending} /></dl>
    </details>}
    {row.batch_id !== batch && <Link href={cashLink(`&batch=${row.batch_id}`)}>Open remittance {row.remittance}</Link>}
  </details>;
}

function Settlement({ entity, batch, caseId }: { entity: string; batch: string | null; caseId: string | null }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const query: Record<string, string> = caseId ? { case: caseId } : { batch: batch! };
    void readCash<Detail>(entity, query, "GET", controller.signal)
      .then(setDetail).catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [entity, batch, caseId]);

  async function monitor(id: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setDetail(await readCash<Detail>(entity, { batch: id }, "POST"));
      setNotice("Settlement evidence checked.");
    } catch (error) {
      setError(error instanceof Error ? error.message : "The settlement could not be checked.");
    } finally {
      setBusy(false);
    }
  }

  if (!detail) return error ? <p className="in-alert" role="alert">{error}</p> : <p role="status">Loading settlement…</p>;
  const { batch: record, allocations, payout, check, case: item, events } = detail;
  const isCod = Boolean(record.courier_remittance);
  const difference = check.differencePaise !== null ? BigInt(check.differencePaise) : null;
  const discrepancy = difference ? (difference > 0n ? `${formatPaise(String(difference))} shortfall`
    : `${formatPaise(String(-difference))} excess credit`) : null;

  return <>
    <section className="in-order-case" aria-labelledby="cash-batch">
      <h2 id="cash-batch">{record.settlement_reference ?? record.courier_remittance}</h2>
      <p>{record.provider_account} · {record.currency}{record.reported_at && <> · {formatDate.format(new Date(record.reported_at))}</>}</p>
      <dl className="in-order-states" aria-label="Payout totals">
        <div><dt>{isCod ? "Expected in this bank payout" : "Expected bank credit"}</dt><dd>{amount(check.expectedPaise)}</dd></div>
        <div><dt>Verified bank credits</dt><dd>{amount(check.actualPaise)}</dd></div>
        <div><dt>{isCod ? "Bank difference" : "Remaining difference"}</dt><dd>{amount(check.differencePaise)}</dd></div>
        {isCod && <div><dt>Still with courier</dt><dd>{amount(payout?.awaitingPaise ?? null)}</dd></div>}
      </dl>
      <p role="status">{isCod && check.status === "matched" ? "Payout matched" : sourceStatus[check.status]}</p>
      <div className="in-actions"><button type="button" disabled={busy} onClick={() => void monitor(record.id)}>
        {busy ? "Checking settlement…" : "Check settlement evidence"}
      </button></div>
      {notice && <p role="status">{notice}</p>}
      {error && <p className="in-alert" role="alert">{error}</p>}

      {!payout && <>
        <h3>Expected net calculation</h3>
        <p className="in-cash-equation">{amount(check.capturePaise)} − {amount(check.feePaise)} − {amount(check.refundPaise)} = <strong>{amount(check.expectedPaise)}</strong></p>
      </>}
      {record.courier_remittance && <section aria-label="Courier remittance evidence">
        <h3>Courier remittance {record.courier_remittance}</h3>
        <p>{record.provider_account} · {record.bank_account}</p>
        {payout ? <>
          <p>Expected payout comes from completed installments. The courier balance is reported per shipment.</p>
          <p>Original collections for these shipments · <strong>{amount(payout.collectedPaise)}</strong></p>
          {payout.shipments.map(shipment => <section key={shipment.reference}>
            <h4>Shipment {shipment.reference}</h4>
            <p>Collected {amount(shipment.collectedPaise)} · still with courier {amount(shipment.awaitingPaise)}</p>
            {shipment.awaitingSource && <p><small>Courier balance source · <ReportSource row={shipment.awaitingSource} /></small></p>}
            {shipment.allocations.map(row => <CourierAllocation key={row.allocation_id} row={row} batch={record.id} />)}
          </section>)}
        </> : <ul>{detail.codRows.map(row => <li key={row.order_reference}>
          {row.order_reference} · collected {amount(row.collected_paise)} · deducted {amount(row.deduction_paise)}
          <small title={row.import_digest}> · file {row.import_name ?? row.import_digest.slice(0,12)}, row {row.import_line}</small>
        </li>)}</ul>}
      </section>}
      {!record.courier_remittance && <div className="in-cash-calculation" aria-label="Provider settlement records">
        {allocations.map(line => (
          <details className="in-order-source" key={`${line.kind}:${line.source_reference}`}>
            <summary>{lineLabels[line.kind]} · {formatPaise(line.amount_paise)}</summary>
            <p>Synthetic provider report · {line.source_reference}</p>
            {line.refundCaseId && <>
              <Link href={`/intelligence?view=orders&case=${line.refundCaseId}`}>Open existing Order Operations refund case</Link>
              <p>Shared case and action reference <span className="in-cash-reference">{line.refundCaseId}</span></p>
            </>}
          </details>
        ))}
      </div>}
    </section>

    <section className="in-order-case" aria-labelledby="cash-bank">
      <h2 id="cash-bank">Bank evidence</h2>
      {check.linked.length === 0 && <p>Verified bank credits are unavailable.</p>}
      {check.linked.map(credit => <BankCredit key={credit.statement_record} credit={credit} bank={record.bank_account}
        explanation={credit.verified_batch_id ? "Provider confirmation links this bank record to this batch." : credit.correction_batch_id ? "Bank correction explicitly linked to this settlement batch."
          : "The exact settlement reference identifies one batch for these accounts."} />)}
      {check.excluded.length > 0 && <>
        <h3>Excluded bank credits</h3>
        {check.excluded.map(({ credit, reason }) => <BankCredit key={credit.statement_record} credit={credit}
          bank={record.bank_account} explanation={excludedReason[reason]} />)}
      </>}
    </section>

    <section className="in-order-case" aria-labelledby="cash-case">
      <h2 id="cash-case">Discrepancy case</h2>
      {item ? <>
        <p><strong>{item.status === "open" ? "Open" : check.status === "matched" ? "Verified resolution" : "Prior resolution needs review"}</strong></p>
        {item.status === "resolved" && check.status !== "matched" &&
          <p>The evidence has changed since this case closed. Check settlement evidence to reopen it.</p>}
        {check.status === "reference_review" && <p>Confirm which settlement owns each disputed bank record.</p>}
        {item.status === "open" && check.status !== "reference_review" && (check.status === "matched"
          ? <p>Linked credits cover the gap. Check settlement evidence to verify the resolution.</p>
          : <p>{discrepancy && `${discrepancy}. `}Cause unknown. Review the settlement and linked bank evidence.</p>)}
        <Link href={cashLink(`&case=${item.id}`)}>Open case record</Link>
        <ol className="in-cash-history" aria-label="Case history">
          {events.map(({ event, revision, evidence, recorded_at }) => (
            <li key={revision}>
              <strong>{event === "resolved" ? "Resolved from verified bank credits" : event === "opened" ? "Case opened" : "Case reopened"}</strong>
              <span> · {formatDate.format(new Date(recorded_at))}</span>
              <p>{amount(evidence.expectedPaise)} expected · {amount(evidence.actualPaise)} verified · {amount(evidence.differencePaise)} remaining</p>
              <details className="in-order-source">
                <summary>Supporting bank records</summary>
                {evidence.status && <p>{sourceStatus[evidence.status]}</p>}
                {evidence.excluded?.map(({ credit, reason }) => <BankCredit key={credit.statement_record}
                  credit={credit} bank={record.bank_account} explanation={excludedReason[reason]} />)}
                {evidence.linked.map(credit => <BankCredit key={credit.statement_record} credit={credit} bank={record.bank_account}
                  explanation={credit.verified_batch_id ? "Provider confirmation links this bank record to this batch." : credit.correction_batch_id ? "Explicit correction for this batch." : "Credit matched by settlement reference."} />)}
              </details>
              {evidence.courierAllocations?.length ? <details className="in-order-source">
                <summary>Supporting courier records</summary>
                {evidence.courierAllocations.map(row => <CourierAllocation key={row.allocation_id} row={row} batch={record.id} />)}
              </details> : null}
            </li>
          ))}
        </ol>
      </> : <p>{check.status === "discrepancy" ? "Check settlement evidence to record this discrepancy." : "No discrepancy case recorded."}</p>}
    </section>
  </>;
}

function SettlementList({ entity }: { entity: string }) {
  const [batches, setBatches] = useState<Batches | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void readCash<Batches>(entity, {}, "GET", controller.signal)
      .then(setBatches).catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [entity]);

  return <>
    <h2>Settlement batches</h2>
    {error && <p className="in-alert" role="alert">{error}</p>}
    {!batches && !error && <p role="status">Loading settlements…</p>}
    {batches?.length === 0 && <p>No settlement batches available in this store.</p>}
    <ul className="in-order-list">
      {batches?.map(item => <li key={item.id}>
        <Link className="in-order-row" href={cashLink(`&batch=${item.id}`)}>
          <strong>{item.settlement_reference ?? item.courier_remittance}</strong>
          <small>{item.courier_remittance && `COD ${item.courier_remittance} · `}{item.provider_account}
            {item.reported_at && <> · {formatDate.format(new Date(item.reported_at))}</>}
          </small>
        </Link>
      </li>)}
    </ul>
  </>;
}

export function CashReconciliation({ entity, batch, caseId }: { entity: string; batch: string | null; caseId: string | null }) {
  const [revision, setRevision] = useState(0);
  return <section className="in-order-operations" aria-labelledby="cash-heading">
    <h1 id="cash-heading">Cash &amp; Reconciliation</h1>
    <p>Synthetic INR records</p>
    {batch || caseId ? <>
      <p className="in-cash-back"><Link href={cashLink()}>All settlement batches</Link></p>
      <Settlement key={entity + (caseId ?? batch)} entity={entity} batch={batch} caseId={caseId} />
    </> : <>
      <CashImports key={entity} entity={entity} onImported={() => setRevision(value => value + 1)} />
      <SettlementList key={entity + revision} entity={entity} />
    </>}
  </section>;
}
