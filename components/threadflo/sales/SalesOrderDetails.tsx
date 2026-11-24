"use client";
import Link from "next/link";
import type { SalesOrder } from "@/lib/threadflo/sales-order";
import { ActionLink, Button, Photo, money } from "../ui";
import { orderReferenceUrl } from "./OrderReferencePhotos";
export type OrderOverview = {
  version: 1;
  plans: { lineId: string; quantity: number }[];
  reserved: number;
  advanceReceived: number;
  custodyId?: string;
  impacts: {
    id: string;
    productionOrderId: string;
    lineId: string;
    revision: number;
    status: string;
  }[];
};
/** Native O07/O08 details: one primary next action. Quantities and progress are
 * read from immutable allocations, never inferred from a fulfilment label. */
export function SalesOrderDetails({
  order,
  overview,
}: {
  order: SalesOrder;
  overview: OrderOverview | null;
}) {
  const ready = order.lines.filter((l) => l.kind === "ready"),
    custom = order.lines.filter((l) => l.kind === "custom"),
    qty = (lines: SalesOrder["lines"]) =>
      lines.reduce((n, l) => n + l.quantity, 0),
    readyQuantity = qty(ready),
    customMake = custom.filter((l) => l.fulfilment === "Make"),
    makeQuantity = qty(customMake);
  const planned = overview
    ? customMake.reduce(
        (n, l) =>
          n +
          Math.min(
            l.quantity,
            overview.plans.find((p) => p.lineId === l.id)?.quantity || 0,
          ),
        0,
      )
    : null;
  const unplanned =
      planned === null
        ? null
        : Math.max(
            0,
            makeQuantity -
              planned -
              customMake.reduce((n, l) => n + l.cancelled, 0),
          ),
    remaining = order.lines.reduce(
      (n, l) => n + Math.max(0, l.quantity - l.invoiced - l.cancelled),
      0,
    ),
    total = order.lines.reduce((n, l) => n + l.quantity * l.estimatedRate, 0),
    canPlan = order.status === "open" && Boolean(unplanned);
  const base = `/sales/orders/fulfilment?id=${order.id}&entity=${order.entity}`,
    production = `/production?section=orders&sourceOrder=${order.id}&entity=${order.entity}`;
  const source = custom.find(
    (l) => l.fulfilment === "Source" && l.quantity > l.invoiced + l.cancelled,
  );
  const destination = overview?.custodyId
    ? `/sales/services?id=${overview.custodyId}`
    : canPlan
      ? production
      : source
        ? `${base}&view=source&line=${source.id}`
        : base;
  const primary = overview?.custodyId
    ? "Open garment custody"
    : canPlan
      ? "Plan production"
      : source
        ? "Match received item"
        : "Order fulfillment";
  return (
    <>
      <div className="sales-v2-order-details">
        <div className="sales-v2-order-reference">
          <h2>{order.reference}</h2>
          <span>
            {order.status === "open"
              ? "Open"
              : order.status === "completed"
                ? "Completed"
                : "Cancelled"}
          </span>
          <small>
            {order.customer.name}
            {order.customer.phone
              ? ` · •••• ${order.customer.phone.slice(-4)}`
              : ""}
          </small>
          {order.neededBy ? (
            <small>
              Needed by{" "}
              {new Date(`${order.neededBy}T12:00:00`).toLocaleDateString(
                "en-IN",
                { day: "numeric", month: "short", year: "numeric" },
              )}
            </small>
          ) : null}
        </div>
        <div className="sales-v2-order-items-title">
          <h3>Items</h3>
          <small>{qty(order.lines)} pieces</small>
        </div>
        {ready.length ? (
          <div className="sales-v2-order-detail-line">
            <span className="so-neutral-preview">{readyQuantity}</span>
            <div>
              <strong>Ready-made</strong>
              <small>
                {new Set(ready.map((l) => l.productId)).size}{" "}
                {new Set(ready.map((l) => l.productId)).size === 1
                  ? "design"
                  : "designs"}{" "}
                · {readyQuantity} pieces
              </small>
            </div>
            <b>
              {money(
                ready.reduce((n, l) => n + l.quantity * l.estimatedRate, 0),
              )}
            </b>
          </div>
        ) : null}
        {custom.map((l) => (
          <div key={l.id} className="sales-v2-order-detail-line custom">
            {l.referenceAssets?.[0] ? (
              <Photo
                src={orderReferenceUrl(
                  order.entity,
                  order.id,
                  l.id,
                  l.referenceAssets[0],
                )}
              />
            ) : (
              <span className="so-neutral-preview">REF</span>
            )}
            <div>
              <strong>{l.name}</strong>
              <small>
                {[l.colour, l.size, `${l.quantity} ${l.unit}`]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
              <span>
                {l.fulfilment === "Make"
                  ? "Needs Production"
                  : l.fulfilment === "Source"
                    ? "Source finished goods"
                    : "Plan later"}
              </span>
            </div>
            <b>{money(l.quantity * l.estimatedRate)}</b>
          </div>
        ))}
        <Link className="sales-v2-order-invoice-state" href={base}>
          <small>INVOICING</small>
          <span>
            {readyQuantity
              ? `${readyQuantity} ready-made pieces`
              : `${remaining} pieces remaining`}
          </span>
          <b>
            {overview
              ? overview.reserved
                ? `${overview.reserved} reserved`
                : "Not reserved"
              : "Check availability"}{" "}
            ›
          </b>
        </Link>
        <div className="sales-v2-order-quote">
          <span>Quote</span>
          <b>{money(total)}</b>
          <Link href={`${base}&view=advance`}>
            {overview
              ? `Advance · ${money(overview.advanceReceived)}`
              : "View advance receipts"}{" "}
            ›
          </Link>
        </div>
        {makeQuantity ? (
          <div className="sales-v2-order-progress">
            <span>Production planning</span>
            <small>
              {planned === null
                ? "Not verified"
                : `${planned} / ${makeQuantity} planned`}
            </small>
            <p>
              {customMake.map((l) => l.name).join(", ")} ·{" "}
              {unplanned === null
                ? "check original plans"
                : `${unplanned} ${unplanned === 1 ? "piece" : "pieces"} not planned`}
              .
            </p>
            <em>Planning creates no stock movement.</em>
            {planned ? (
              <Link href={production}>View original plans ›</Link>
            ) : null}
          </div>
        ) : null}
        {overview?.impacts.length ? (
          <Link className="sales-v2-warning" href={production}>
            Revised request · Production review required. Original issued
            instructions are unchanged. ›
          </Link>
        ) : null}
        {!overview ? (
          <p role="status">
            Linked planning needs its reviewed database update. No readiness is
            assumed.
          </p>
        ) : null}
      </div>
      <footer className="sales-v2-order-details-footer">
        <strong>
          {order.reference} ·{" "}
          {unplanned
            ? `${unplanned} ${unplanned === 1 ? "piece needs" : "pieces need"} work`
            : `${remaining} remaining`}
        </strong>
        <ActionLink variant="primary" href={destination}>
          {primary}
        </ActionLink>
        <small>Sales Order saved · no stock moved</small>
      </footer>
    </>
  );
}
/** O29 is an approved destination. Do not invent an overflow/entry on O07:
 * the owner explicitly reserved redesigning that entry point. */
export function SalesOrderActions({
  order,
  overview,
  onEdit,
  onCancel,
}: {
  order: SalesOrder;
  overview: OrderOverview | null;
  onEdit: () => void;
  onCancel: () => void;
}) {
  const ordered = order.lines.reduce((n, l) => n + l.quantity, 0),
    invoiced = order.lines.reduce((n, l) => n + l.invoiced, 0),
    remaining = order.lines.reduce(
      (n, l) => n + Math.max(0, l.quantity - l.invoiced - l.cancelled),
      0,
    );
  return (
    <>
      <div
        className="sales-v2-order-details sales-v2-order-actions-view"
        data-figma-node="2464:15066"
      >
        <div className="sales-v2-source-context">
          <strong>
            {order.reference} · {order.customer.name}
          </strong>
          <small>
            {overview?.plans.length
              ? "Production planned"
              : "Customer demand saved"}
          </small>
        </div>
        <div className="sales-v2-order-actions-summary">
          <h2>{order.reference}</h2>
          <small>
            {ordered} ordered · {invoiced} invoiced · {remaining} open
          </small>
        </div>
        {order.lines.map((l) => (
          <div className="sales-v2-order-actions-line" key={l.id}>
            <strong>{l.name}</strong>
            <small>
              {Math.max(0, l.quantity - l.invoiced - l.cancelled)} still
              unbilled
              {overview?.plans.find((p) => p.lineId === l.id)
                ? ` · ${overview.plans.find((p) => p.lineId === l.id)!.quantity} planned`
                : ""}
            </small>
            <span>
              {l.fulfilment === "Make"
                ? "Cannot silently stop work"
                : "Can cancel remaining only"}
            </span>
          </div>
        ))}
        <div className="sales-v2-source-note">
          <strong>Existing invoices stay unchanged</strong>
          <p>Change or cancellation affects only eligible open quantities.</p>
        </div>
      </div>
      <footer className="sales-v2-order-details-footer actions">
        <Button
          variant="primary"
          disabled={order.status !== "open" || Boolean(overview?.custodyId)}
          onClick={onEdit}
        >
          Change instructions
        </Button>
        <Button
          disabled={order.status !== "open" || Boolean(overview?.custodyId)}
          onClick={onCancel}
        >
          Cancel remaining
        </Button>
      </footer>
    </>
  );
}
