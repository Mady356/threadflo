"use client";

import Link from "next/link";
import { ActionLink, Button, TaskHeader } from "../ui";
import type { ProductionOrder } from "@/lib/production/orders";
import { createdDemandGroups } from "@/lib/production/demand-presentation";
import { quantityUnit } from "@/lib/threadflo/quantity-unit";
import { ProductionSourceEvidence } from "../sales/ProductionSourceEvidence";
import { ProductionFlow } from "./ProductionFlow";
import type { PlanJobHistory } from "@/lib/production/plan-history";
import "./production-plan-record.css";
const amount = (quantity: number, unit: string) => {
  const normalized = quantityUnit(unit);
  return `${quantity} ${normalized === "pcs" ? (quantity === 1 ? "piece" : "pieces") : unit}`;
};

/** O38/F33 use the saved PRD and its immutable source, not today's SO/catalogue.
 * The protected amendment contract now exists. Its newer C01 entry differs
 * from this approved Sales detail; retain this frame until that entry conflict
 * is resolved rather than silently introducing a new Edit control here. */
export function ProductionPlanRecord({
  order,
  entity,
  history,
  verified,
  loading,
  error,
  next,
  busy,
  canIssue,
  onClose,
  onIssue,
  onMore,
  onRetry,
}: {
  order: ProductionOrder;
  entity: string;
  history: PlanJobHistory[];
  verified: boolean;
  loading: boolean;
  error: string;
  next: number | null;
  busy: boolean;
  canIssue: boolean;
  onClose: () => void;
  onIssue: () => void;
  onMore: () => void;
  onRetry: () => void;
}) {
  const groups = createdDemandGroups(order.items);
  const sources = [
    ...new Map(
      [
        ...(order.sourceOrderId
          ? [
              {
                id: order.sourceOrderId,
                reference: order.sourceReference || "Sales Order",
              },
            ]
          : []),
        ...(order.sourceAllocations || []).map((row) => ({
          id: row.orderId,
          reference: row.reference,
        })),
      ].map((source) => [source.id, source]),
    ).values(),
  ];
  const actualWork = history.length > 0;
  const knownEmpty =
    verified && !actualWork && !loading && !error && next === null;
  return (
    <ProductionFlow
      consolidated
      className="production-plan-record"
      label="Production Order"
      locked={busy}
      onClose={onClose}
    >
      <TaskHeader
        title="Production Order"
        backIcon="people"
        onBack={onClose}
        disabled={busy}
      />
      <div
        className="production-plan-record-scroll"
        data-figma-node="2464:15759"
      >
        <section className="production-plan-record-source">
          <div>
            <span>{order.name || order.items[0]?.description}</span>
            <small>{order.reference}</small>
          </div>
          <p>
            {sources.map((source) => source.reference).join(" / ") ||
              "Sales Order"}{" "}
            · {order.workType}
          </p>
        </section>
        {groups.map((group) => {
          const item = group.items[0];
          const code = item.instructions.sourceSnapshot?.code;
          return (
            <section className="production-plan-record-item" key={item.id}>
              <h2>{item.description}</h2>
              <div>
                {amount(group.quantity, item.unit)}
                {typeof code === "string" && code ? ` · ${code}` : ""}
              </div>
              <p>
                {item.instructions.text || "No additional instructions"} · v
                {item.instructions.version}
              </p>
              <details>
                <summary>Photos &amp; instructions ›</summary>
                <p>{item.instructions.text || "No instructions recorded"}</p>
                {group.items.map((sourceItem) => (
                  <ProductionSourceEvidence
                    key={sourceItem.id}
                    entity={entity}
                    plan={order.id}
                    item={sourceItem}
                  />
                ))}
                {item.instructions.attachmentIds.map((id) => (
                  <a
                    key={id}
                    target="_blank"
                    rel="noreferrer"
                    href={`/api/production/orders/media?${new URLSearchParams({ entity, order: order.id, id })}`}
                  >
                    Open private instruction
                  </a>
                ))}
              </details>
            </section>
          );
        })}
        <section className="production-plan-record-work">
          {(loading || !verified) && !error && !actualWork ? (
            <div role="status">Loading linked work…</div>
          ) : null}
          {knownEmpty ? (
            <>
              <div>No Job Issue yet</div>
              <p>
                {order.items
                  .map((item) => amount(item.quantity, item.unit))
                  .join(" / ")}{" "}
                planned · work not started
              </p>
            </>
          ) : null}
          {history.map((job) => (
            <Link
              key={job.id}
              href={`/production?${new URLSearchParams({ entity, job: job.id })}`}
            >
              {job.reference} · {job.status} ›
            </Link>
          ))}
          {error ? (
            <p role="alert">
              {error}
              <Button variant="navigation" disabled={loading} onClick={onRetry}>
                Retry linked work
              </Button>
            </p>
          ) : null}
          {next !== null ? (
            <Button variant="navigation" disabled={loading} onClick={onMore}>
              {loading ? "Loading linked work…" : "Earlier linked work"}
            </Button>
          ) : null}
        </section>
        <p className="production-plan-record-note">
          {knownEmpty
            ? "Plan created; no stock moved. Issue source materials to start work."
            : actualWork
              ? "Actual Job Issue and Receipt history is retained. Viewing this plan does not move stock."
              : "Linked work has not been verified. No work status or stock movement is inferred."}
        </p>
      </div>
      <footer className="production-plan-record-dock">
        {history.length === 1 ? (
          <ActionLink
            variant="primary"
            href={`/production?${new URLSearchParams({ entity, job: history[0].id })}`}
          >
            View Job Issue / Receipt
          </ActionLink>
        ) : (
          <Button
            variant="primary"
            disabled={
              busy || !canIssue || !knownEmpty || order.status !== "planned"
            }
            onClick={onIssue}
          >
            Create Job Issue
          </Button>
        )}
        {sources.map((source) => (
          <Link key={source.id} href={`/sales/orders?id=${source.id}`}>
            Back to {source.reference}
          </Link>
        ))}
      </footer>
    </ProductionFlow>
  );
}
