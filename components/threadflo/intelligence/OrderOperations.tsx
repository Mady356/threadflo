"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { attention, caseDetail } from "@/lib/server/order-operations";
import type { OrderProfile } from "@/lib/intelligence/order-operations/profile";

type Attention = Awaited<ReturnType<typeof attention>>;
type Detail = Awaited<ReturnType<typeof caseDetail>>;

const label = (value: string) => value.replaceAll("_", " ");
const when = (value: string) => new Date(value).toLocaleString();

async function request<T>(entity: string, query: Record<string, string> = {}, body?: Record<string, unknown>): Promise<T> {
  const response = await fetch(`/api/intelligence/order-operations?${new URLSearchParams({ ...query, entity })}`, {
    cache: "no-store",
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, entity }) } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Order Operations is unavailable.");
  return data;
}

function ShipmentEvidence({ shipment }: { shipment: OrderProfile["shipments"][number] }) {
  return <details className="in-order-source">
    <summary>{shipment.courier} {shipment.service} · shipment {shipment.id}</summary>
    <p>Order link {shipment.mapping}. Tracking references {shipment.trackingIds.join(", ") || "unavailable"}.</p>
    {shipment.lines.length > 0 && <ul>{shipment.lines.map(line => <li key={line.id}>{line.quantity} on line {line.id}</li>)}</ul>}
    {shipment.estimate && <p>Provider estimate {when(shipment.estimate.at)}</p>}
    <dl className="in-order-states">
      {Object.entries(shipment.lifecycle).filter(([, state]) => state.evidence.length).map(([dimension, state]) => (
        <div key={dimension}>
          <dt>{label(dimension)}</dt><dd>{state.conflict ? "Conflicting evidence" : state.value ? label(state.value) : state.freshness}</dd>
          {state.evidence.map((row, n) => <dd key={n}>{row.source} · {row.record} · {row.trust} · {row.coverage}.
            Observed {when(row.observedAt)} and retrieved {when(row.retrievedAt)}.
            {row.explanation && <span> Reported reason: {row.explanation}</span>}</dd>)}
        </div>
      ))}
    </dl>
  </details>;
}

export function OrderOperations({ entity, initialOrder, initialCase }: { entity: string; initialOrder?: string; initialCase?: string }) {
  const [list, setList] = useState<Attention | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [profile, setProfile] = useState<OrderProfile | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const reload = useCallback(async (caseId?: string) => {
    const [attention, next] = await Promise.all([
      request<Attention>(entity), caseId ? request<Detail>(entity, { case: caseId }) : Promise.resolve(null),
    ]);
    setList(attention);
    setDetail(next);
  }, [entity]);
  useEffect(() => {
    let active = true;
    void request<Attention>(entity).then(data => { if (active) setList(data); })
      .catch(err => { if (active) setError(err.message); });
    if (initialCase) void request<Detail>(entity, { case: initialCase }).then(data => {
      if (active) { setDetail(data); setSelected(data.case.id); }
    }).catch(err => { if (active) setError(err.message); });
    if (initialOrder && !initialCase) void request<OrderProfile>(entity, { order: initialOrder }).then(data => { if (active) setProfile(data); })
      .catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [entity, initialOrder, initialCase]);
  const run = async (task: () => Promise<void>) => {
    setBusy(true); setError(""); setNotice("");
    try { await task(); }
    catch (err) { setError(err instanceof Error ? err.message : "Order Operations is unavailable."); }
    finally { setBusy(false); }
  };
  const visible = detail?.profile ?? profile;
  const orderStates = visible ? Object.entries(visible.lifecycle) : [];
  const knownStates = orderStates.filter(([, state]) => state.evidence.length > 0);
  const unknownStates = orderStates.filter(([, state]) => state.evidence.length === 0);
  const review = (decision: string) => {
    if (!detail) return;
    void run(async () => {
      await request(entity, {}, { command: "review", case: detail.case.id, revision: detail.case.revision, decision });
      await reload(detail.case.id);
    });
  };
  return <section className="in-order-operations" aria-labelledby="in-order-heading">
    <h1 id="in-order-heading">Order Operations</h1>
    {error && <p role="alert" className="in-alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {list?.canMonitor && <div className="in-actions">
      <button disabled={busy} onClick={() => void run(async () => {
        const result = await request<{ processed: number; status: string }>(entity, {},
          list.monitoring?.status === "pending" || list.monitoring?.status === "running"
            ? { command: "continue_monitoring" } : { command: "monitor", mode: "incremental" });
        await reload(selected ?? undefined);
        setNotice(`Reviewed ${result.processed} orders. Monitoring ${label(result.status)}.`);
      })}>{["pending", "running"].includes(list.monitoring?.status) ? "Continue order check" : "Check changed orders"}</button>
      <button disabled={busy || ["pending", "running"].includes(list.monitoring?.status)} onClick={() => void run(async () => {
        const result = await request<{ processed: number }>(entity, {}, { command: "monitor", mode: "full" });
        await reload(selected ?? undefined); setNotice(`Reviewed ${result.processed} orders in this batch.`);
      })}>Reconcile all orders</button>
    </div>}
    <h2>Orders needing attention</h2>
    {!list && !error && <p role="status">Loading orders…</p>}
    {list && !list.cases.length && <p>No open cases in this branch.</p>}
    <ul className="in-order-list">{list?.cases.map(item => <li key={item.id}>
      <button className="in-order-row" aria-pressed={selected === item.id} disabled={busy} onClick={() => void run(async () => {
        await reload(item.id); setSelected(item.id);
      })}><strong>{item.orderReference}</strong> <span>{item.message}</span> <small>{label(item.status)} · {item.owner}</small></button>
    </li>)}</ul>
    {detail && <section aria-label="Selected case" className="in-order-case">
      <h2>{detail.case.finding.message}</h2>
      <p>{label(detail.case.status)} · {detail.case.finding.severity} · {detail.case.finding.owner}</p>
      {detail.case.finding.dueAt && <p>Documented deadline {when(detail.case.finding.dueAt)}.</p>}
      {detail.case.status !== "resolved" && <><h3>Recommended next step</h3><p>{detail.case.finding.recommendation}</p></>}
      {detail.case.status !== "resolved" && detail.case.finding.unknown.length > 0 && <><h3>Open questions</h3><ul>
        {detail.case.finding.unknown.map(text => <li key={text}>{text}</li>)}
      </ul></>}
      {detail.case.outcome && <p>Outcome verified by {detail.case.outcome.source}, record {detail.case.outcome.record}.</p>}
      {detail.case.allocation_state?.length > 0 && <>
        <h3>Reservation checks</h3>
        <ul>{detail.case.allocation_state.map(row => <li key={row.reservationId}>
          Lot {row.stockId} · reservation {row.reservationId} · {row.state === "unverified" ? "Needs verification" : label(row.state)}
        </li>)}</ul>
      </>}
      <div className="in-actions">
        {detail.canReview && ["open", "escalated"].includes(detail.case.status) && <button disabled={busy} onClick={() => review("investigate")}>Review recommendation</button>}
        {detail.canReview && detail.case.status === "awaiting_merchant_decision" && <button disabled={busy} onClick={() => review("approve")}>
          {detail.case.finding.proposal === "fixture_reattempt" ? "Approve synthetic reattempt" : "Assign staff follow-up"}
        </button>}
        {detail.canReview && ["open", "awaiting_merchant_decision"].includes(detail.case.status) && <button disabled={busy} onClick={() => review("escalate")}>Escalate case</button>}
        {detail.canReview && ["open", "escalated", "awaiting_merchant_decision"].includes(detail.case.status) &&
          <button disabled={busy} onClick={() => review("dismiss")}>Dismiss recommendation</button>}
      </div>
      {detail.actions.map(action => <div key={action.id}>
        <p>Action {action.id} · {label(action.status)}</p>
        {typeof action.receipt === "object" && action.receipt && "id" in action.receipt && <p>Provider receipt {String(action.receipt.id)}</p>}
        {detail.canExecuteFixture && action.canAdvance && ["approved", "sending", "uncertain"].includes(action.status) &&
          <button disabled={busy} className="tf-button" onClick={() => void run(async () => {
            await request(entity, {}, { command: "fixture_action", case: detail.case.id, action: action.id });
            await reload(detail.case.id);
          })}>{action.status === "approved" ? "Run synthetic reattempt" : "Check provider acknowledgement"}</button>}
      </div>)}
      <details className="in-order-source"><summary>Staff handoff and case history</summary>
        <p>{detail.handoff.staffExplanation}</p>
        <button className="tf-button" disabled={busy} onClick={() => void run(async () => {
          await navigator.clipboard.writeText(detail.handoff.staffExplanation);
          setNotice("Staff update copied.");
        })}>Copy staff update</button>
        <p>Handoff to {label(detail.handoff.target)} · {detail.handoff.actionId}</p>
        <ul>{detail.revisions.map((revision: { revision: number; event: string; created_at: string }) =>
          <li key={revision.revision}>{when(revision.created_at)} · {label(revision.event)}</li>)}</ul>
      </details>
      {detail.learning.map(item => <p key={item.caseId}>{item.note}</p>)}
    </section>}
    {visible && <section aria-label="Order profile" className="in-order-case">
      <h2>{visible.order.reference}</h2>
      <p><Link href={`/sales/orders?id=${encodeURIComponent(visible.order.order)}`}>Open exact Sales order</Link> · revision {visible.order.revision}</p>
      <p>{label(visible.order.commercial)} · created {when(visible.order.createdAt)}. {visible.order.acceptedAt ? `Accepted ${when(visible.order.acceptedAt)}.` : "Acceptance time unverified."}</p>
      <button className="tf-button" disabled={busy} onClick={() => void run(async () => {
        const result = await request<OrderProfile>(entity, {}, { command: "observe", order: visible.order.order });
        setProfile(result); await reload(selected ?? undefined); setNotice("Order evidence rechecked.");
      })}>Recheck order evidence</button>
      <dl className="in-order-states">
        {knownStates.map(([key, state]) => <div key={key}><dt>{label(key)}</dt>
          <dd>{state.conflict ? "Conflicting evidence" : state.value ? label(state.value) : state.freshness}</dd></div>)}
      </dl>
      {unknownStates.length > 0 && <details className="in-order-source">
        <summary>Lifecycle evidence gaps</summary>
        <p>{unknownStates.map(([key]) => label(key)).join(", ")}.</p>
      </details>}
      <h3>Inventory and readiness</h3>
      {visible.inventory.length ? <ul>{visible.inventory.map(item => <li key={item.line.id}>
        {item.line.quantity} {item.line.unit} · {item.line.variant ?? item.line.product ?? "Unmapped item"} · {label(item.state)}
      </li>)}</ul> : <p>No remaining order lines.</p>}
      <h3>Shipments</h3>
      {visible.shipments.length ? visible.shipments.map(shipment => <ShipmentEvidence key={shipment.id} shipment={shipment}/>) : <p>Verified shipment records unavailable.</p>}
    </section>}
  </section>;
}
