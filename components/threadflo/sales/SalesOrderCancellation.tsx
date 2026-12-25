"use client";
import { shortRefs } from "@/lib/threadflo/short-reference";
import { useEffect, useState } from "react";
import type { SalesOrder } from "@/lib/threadflo/sales-order";
import {
  cancellationBreakdown,
  cancellationQuantity,
} from "@/lib/threadflo/sales-order-cancellation";
import { FullScreenTask } from "../FullScreenTask";
import { ActionLink, Button, DirectoryRecord, RecordIdentity, TaskHeader, money } from "../ui";
import type { OrderOverview } from "./SalesOrderDetails";

type Review = {
  order: SalesOrder;
  overview: OrderOverview;
  advanceRemaining: number;
};

/** O20/O21 retain the approved full-page review/result. Money and linked work
 * are read from the server; cancelling demand never implies a refund. */
export function SalesOrderCancellation({
  order,
  ready,
  pending,
  busy,
  error,
  confirm,
  recover,
  back,
}: {
  order: SalesOrder;
  ready: boolean;
  pending: boolean;
  busy: boolean;
  error: string;
  confirm: () => void;
  recover: () => void;
  back: () => void;
}) {
  const [omitted, setOmitted] = useState<string[]>([]);
  const [review, setReview] = useState<Review | null>(null),
    [readError, setReadError] = useState(""),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!ready) return;
    const abort = new AbortController();
    setReview(null);
    setReadError("");
    void (async () => {
      try {
        const response = await fetch(
          `/api/sales/orders?${new URLSearchParams({ entity: order.entity, id: order.id, review: "cancellation" })}`,
          { signal: abort.signal, cache: "no-store" },
        );
        const body = await response.json();
        if (
          !response.ok ||
          body.version !== 1 ||
          body.order?.id !== order.id ||
          body.order?.entity !== order.entity ||
          !Array.isArray(body.overview?.plans) ||
          !Number.isFinite(body.advanceRemaining) ||
          body.advanceRemaining < 0
        )
          throw Error(
            body.error ||
              "Could not verify linked work and the remaining advance. Nothing cancelled.",
          );
        if (!abort.signal.aborted) setReview(body);
      } catch (e) {
        if (!abort.signal.aborted)
          setReadError(
            e instanceof Error
              ? e.message
              : "Cancellation details unavailable.",
          );
      }
    })();
    return () => abort.abort();
  }, [ready, order.id, order.entity, order.revision, attempt]);
  const recorded = order.status === "cancelled" && !pending,
    current =
      review?.order.revision === order.revision &&
      review.order.status === order.status,
    locked = busy || pending,
    canCancel =
      ready &&
      current &&
      order.status === "open" &&
      !review?.overview.custodyId &&
      order.lines.some((l) => l.quantity > l.invoiced + l.cancelled),
    plans = [
      ...new Map(
        (review?.overview.plans || [])
          .filter((p) => p.productionOrderId)
          .map((p) => [p.productionOrderId, p]),
      ).values(),
    ],
    references = plans.map((p) => p.reference || "Linked plan").join(" · "),
    advance = review ? money(review.advanceRemaining) : "";
  const outstanding = order.lines.filter(line => line.quantity > line.invoiced + line.cancelled);
  const issuedPlan = plans.find(plan => plan.issued);
  if (canCancel && review && issuedPlan && !error && !readError && !pending &&
      outstanding.some(line => line.kind === "ready") && outstanding.some(line => line.kind === "custom") &&
      order.lines.every(line => ["pcs", "pc", "piece", "pieces"].includes(line.unit.toLowerCase())) &&
      order.lines.some(line => line.invoiced > 0)) {
    const allSelected = outstanding.every(line => !omitted.includes(line.id));
    const issuedCount = order.lines.reduce((n, line) => n + line.invoiced, 0);
    const detail = "/production?" + new URLSearchParams({section:"orders", entity:order.entity,
      order:issuedPlan.productionOrderId!, returnTo:"/sales/orders?id=" + order.id});
    return (
      <FullScreenTask title="Cancel order items" context={order.reference + " · " + order.customer.name}
        onBack={back} node="2957:28847" locked={locked} className="checkout-native-task cancel-outstanding-order"
        footer={<>
          <Button variant="primary" onClick={confirm} disabled={locked || !allSelected}>Record cancellation</Button>
          <Button onClick={back} disabled={locked}>Keep order open</Button>
        </>}>
        <div className="tf-review-value"><span>Already invoiced</span><span>{issuedCount} pcs · unaffected</span></div>
        <h2>Cancel remaining</h2>
        {[...outstanding].sort((a,b) => Number(b.kind === "custom") - Number(a.kind === "custom")).map(line => {
          const quantity = line.quantity - line.invoiced - line.cancelled;
          const reference = review.overview.plans.find(plan => plan.lineId === line.id)?.reference;
          const name = line.kind === "custom" ? "Custom item" : "Ready-made item";
          return <button type="button" className="tf-directory-row" key={line.id} disabled={locked}
            aria-pressed={!omitted.includes(line.id)}
            onClick={() => setOmitted(current => current.includes(line.id) ? current.filter(id => id !== line.id) : [...current, line.id])}>
            <span className="cancel-selection-mark" aria-hidden="true"/>
            <RecordIdentity name={outstanding.filter(row => row.kind === line.kind).length === 1 ? name : line.name}
              detail={quantity + (quantity === 1 ? " piece" : " pieces") + (reference ? " · linked " + reference : " · unfulfilled")}/>
            <span className="tf-directory-value">{quantity} {quantity === 1 ? "pc" : "pcs"}</span>
          </button>;
        })}
        {plans.length === 1 ? <DirectoryRecord name="Production" detail="Active work needs review" href={detail}/> :
          plans.map(plan => <DirectoryRecord key={plan.productionOrderId} name={plan.reference || "Linked Production"}
            detail={plan.issued ? "Active work needs review" : "Planned work"} href={"/production?" +
              new URLSearchParams({section:"orders",entity:order.entity,order:plan.productionOrderId!})}/>)}
        {review.advanceRemaining > 0 && <DirectoryRecord name="Advance not yet used" detail={advance + " · choose handling"}
          href={`/sales/orders/fulfilment?id=${order.id}&entity=${order.entity}&view=advance`}/>}
        <p className="source-mixed-note">Only outstanding quantities cancel. Existing sales and work history stay intact.</p>
        {!allSelected && <p role="status">The order cancellation covers all remaining items. Select each item to continue.</p>}
      </FullScreenTask>
    );
  }
  return (
    <section
      className="so-screen sales-v2-order-editor sales-v2-source-match sales-v2-order-cancellation"
      data-figma-node={recorded ? "2464:14630" : "2464:14591"}
    >
      <TaskHeader
        title={recorded ? "Order cancellation" : "Cancel order items"}
        backIcon="invoice"
        disabled={locked}
        onBack={back}
      />
      <div className="sales-v2-source-scroll">
        {error ? <p role="alert">{error}</p> : null}
        {readError ? (
          <div role="alert">
            {readError}
            <Button
              variant="navigation"
              disabled={busy}
              onClick={() => setAttempt((n) => n + 1)}
            >
              Reload cancellation details
            </Button>
          </div>
        ) : null}
        {pending ? (
          <div role="status">
            Cancellation status is uncertain. Check the original request before
            making another change.
            <Button disabled={busy} onClick={recover}>
              Check original cancellation
            </Button>
          </div>
        ) : null}
        <div className="sales-v2-source-context">
          <strong>
            {shortRefs(order.reference)} · {order.customer.name}
          </strong>
          <small>
            {recorded ? "Open quantities canceled" : "Review cancellation"}
          </small>
        </div>
        {!review && !readError ? (
          <p role="status">Checking production work and the advance…</p>
        ) : null}
        {review && !current && !pending ? (
          <p role="alert">
            The order changed. Return to the order and reload before cancelling.
          </p>
        ) : null}
        {review?.overview.custodyId ? (
          <p role="alert">
            This is a customer-owned garment. Manage its cancellation from
            Alteration services; it cannot be cancelled as merchant-stock
            demand.
          </p>
        ) : null}
        {recorded ? (
          <div className="sales-v2-revision-hero">
            <h2>{cancellationQuantity(order, "cancelled", "open")} canceled</h2>
            <small>
              {cancellationQuantity(order, "invoiced", "invoiced")} remain
              intact
            </small>
          </div>
        ) : (
          <>
            <div className="sales-v2-source-detail">
              <strong>Already invoiced</strong>
              <small>
                {cancellationQuantity(order, "invoiced")} · unaffected
              </small>
              <span>Not reversible here</span>
            </div>
            <div className="sales-v2-cancellation-remaining">
              <small>Cancel remaining</small>
              <p>{cancellationBreakdown(order)}</p>
            </div>
          </>
        )}
        <div className="sales-v2-source-detail">
          <strong>{recorded ? "Linked work" : "Linked Production"}</strong>
          <small>
            {review
              ? plans.length
                ? `${references} · ${recorded ? "employee review needed" : plans.some((p) => p.issued) ? "active work needs review" : "planned work needs review"}`
                : "No linked Production plans"
              : "Not yet verified"}
          </small>
          <span>{recorded ? "Do not undo costs" : "No stock rollback"}</span>
        </div>
        {!recorded && !locked && review?.advanceRemaining ? (
          <ActionLink
            className="sales-v2-source-detail sales-v2-cancellation-advance"
            variant="navigation"
            href={`/sales/orders/fulfilment?id=${order.id}&entity=${order.entity}&view=advance`}
          >
            <strong>Advance not yet used</strong>
            <small>{advance} available</small>
            <span>Refund / retain / credit ›</span>
          </ActionLink>
        ) : (
          <div className="sales-v2-source-detail">
            <strong>
              {recorded ? "Advance balance" : "Advance not yet used"}
            </strong>
            <small>
              {review
                ? `${advance} ${recorded ? "unapplied" : "available"}`
                : "Not yet verified"}
            </small>
            <span>
              {recorded
                ? review?.advanceRemaining
                  ? "Refund / retain / credit pending"
                  : "No unapplied advance"
                : "No refund is created by cancellation"}
            </span>
          </div>
        )}
        <aside>
          <strong>
            {recorded
              ? "Audit history retained"
              : "Only outstanding quantities cancel"}
          </strong>
          <p>
            {recorded
              ? "Canceled quantities and the separate Production and customer-ledger actions remain traceable."
              : "Keep original order, earlier payments and work history for audit."}
          </p>
        </aside>
      </div>
      <footer className="sales-v2-source-footer">
        {recorded ? (
          <>
            <ActionLink variant="primary" href="/sales/orders">
              Sales Orders list
            </ActionLink>
            <Button variant="secondary" onClick={back}>
              Back to order
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="primary"
              disabled={locked || !canCancel}
              onClick={confirm}
            >
              {busy ? "Recording cancellation…" : "Record cancellation"}
            </Button>
            <Button variant="secondary" disabled={locked} onClick={back}>
              Keep order open
            </Button>
          </>
        )}
      </footer>
    </section>
  );
}
