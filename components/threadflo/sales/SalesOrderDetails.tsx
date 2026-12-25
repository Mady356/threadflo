"use client";
import { shortRefs } from "@/lib/threadflo/short-reference";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FullScreenTask } from "../FullScreenTask";
import "./source-order.css";
import {
  isMixedCustomOrder,
  readyOrderGroupLabel,
  type SalesOrder,
} from "@/lib/threadflo/sales-order";
import { ActionLink, Button, DirectoryRecord, Photo, money } from "../ui";
import { orderReferenceUrl } from "./OrderReferencePhotos";
import { orderActionsDisplay } from "@/lib/threadflo/sales-order-actions-display";
export type OrderOverview = {
  version: 1;
  plans: {
    lineId: string;
    quantity: number;
    allocationId?: string;
    productionOrderId?: string;
    productionItemId?: string;
    reference?: string;
    status?: string;
    issued?: boolean;
  }[];
  workState?: import("@/lib/threadflo/sales-order-worklist").OrderWorkState;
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
function plannedLineText(
  line: SalesOrder["lines"][number],
  plans: OrderOverview["plans"],
) {
  const rows = plans.filter((p) => p.lineId === line.id),
    total = rows.reduce((n, p) => n + Number(p.quantity), 0),
    remaining = Math.max(0, line.quantity - line.cancelled - total);
  if (!total) return "Needs Production";
  if (rows.length === 1 && rows[0].reference && !remaining)
    return `${rows[0].reference} · Planned`;
  if (remaining)
    return `${total} planned${
      rows.some((p) => p.reference)
        ? " · " +
          rows
            .map((p) => p.reference)
            .filter(Boolean)
            .join(" · ")
        : ""
    } · ${remaining} to plan`;
  return rows
    .map((p) => `${p.quantity} in ${p.reference || "linked plan"}`)
    .join(" · ");
}
/** Native O07/O08 details: one primary next action. Quantities and progress are
 * read from immutable allocations, never inferred from a fulfilment label. */
export function SalesOrderDetails({
  order,
  overview,
  justSaved = false,
}: {
  order: SalesOrder;
  overview: OrderOverview | null;
  justSaved?: boolean;
}) {
  const router = useRouter();
  const [expanded, setExpanded] = useState<"ready" | "custom" | null>(null);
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
            overview.plans
              .filter((p) => p.lineId === l.id)
              .reduce((sum, p) => sum + Number(p.quantity), 0),
          ),
        0,
      )
    : null;
  const unplanned =
      planned === null
        ? null
        : (overview?.workState?.unplanned ??
          Math.max(
            0,
            makeQuantity -
              customMake.reduce(
                (n, l) =>
                  n +
                  Math.max(
                    l.invoiced,
                    overview?.plans
                      .filter((p) => p.lineId === l.id)
                      .reduce((sum, p) => sum + Number(p.quantity), 0) || 0,
                  ) +
                  l.cancelled,
                0,
              ),
          )),
    remaining = order.lines.reduce(
      (n, l) => n + Math.max(0, l.quantity - l.invoiced - l.cancelled),
      0,
    ),
    total = order.lines.reduce((n, l) => n + l.quantity * l.estimatedRate, 0),
    canPlan = order.status === "open" && Boolean(unplanned);
  const base = `/sales/orders/fulfilment?id=${order.id}&entity=${order.entity}`,
    production = `/production?section=orders&sourceOrder=${order.id}&entity=${order.entity}` + (ready.some(line => line.invoiced > 0) ? "&sourceContext=fulfilment" : "");
  const source = custom.find(
    (l) => l.fulfilment === "Source" && l.quantity > l.invoiced + l.cancelled,
  );
  const sourced = custom.filter((line) => line.fulfilment === "Source"),
    sourceRemaining = sourced.reduce(
      (sum, line) =>
        sum + Math.max(0, line.quantity - line.invoiced - line.cancelled),
      0,
    ),
    sourceMissing = overview?.workState?.needsPurchase;
  const plans = overview?.plans.filter((p) => p.productionOrderId) || [];
  const planIds = [...new Set(plans.map((p) => p.productionOrderId!))];
  const fullyPlanned = Boolean(
    makeQuantity && planned === makeQuantity && unplanned === 0 && plans.length,
  );
  const uniqueReference = planIds.length === 1 ? plans[0]?.reference : "";
  const planDestination =
    planIds.length === 1
      ? `/production?section=orders&entity=${order.entity}&order=${planIds[0]}&returnTo=${encodeURIComponent(`/sales/orders?id=${order.id}`)}` + (ready.some(line => line.invoiced > 0) && plans.some(plan => plan.issued) ? "&salesSummary=" + order.id : "")
      : `/production?section=orders&entity=${order.entity}&sourceOrderFilter=${order.id}&returnTo=${encodeURIComponent(`/sales/orders?id=${order.id}`)}`;
  const destination = overview?.custodyId
    ? `/sales/services?id=${overview.custodyId}`
    : canPlan
      ? production
      : fullyPlanned
        ? planDestination
        : source
          ? `${base}&view=source&line=${source.id}`
          : ready.length === order.lines.length
            ? "/sales/orders"
            : base;
  const primary = overview?.custodyId
    ? "Open garment custody"
    : canPlan
      ? planned
        ? `Plan remaining ${unplanned} pcs`
        : justSaved
          ? "Plan production"
          : "Create Production Order"
      : fullyPlanned
        ? planIds.length === 1
          ? "Open Production Order"
          : "View Production Orders"
        : source
          ? "View sourcing details"
          : ready.length === order.lines.length
            ? "Back to Sales Orders"
            : "Order fulfillment";
  if (
    overview &&
    !justSaved &&
    canPlan &&
    planned === 0 &&
    overview.reserved === 0 &&
    !overview.custodyId &&
    !overview.impacts.length &&
    order.lines.every((row) => !row.invoiced && !row.cancelled) &&
    customMake[0] &&
    isMixedCustomOrder(order, customMake[0])
  ) {
    const line = customMake[0];
    const due =
      order.neededBy &&
      new Date(order.neededBy + "T12:00:00").toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
      });
    return (
      <FullScreenTask
        title="Sales Order"
        context={order.reference + " · " + order.customer.name}
        node="2957:28419"
        className="checkout-native-task source-mixed-task"
        onBack={() => router.push("/sales/orders")}
        footer={
          <>
            <ActionLink
              variant="primary"
              href={destination + "&sourceContext=order"}
            >
              Create Production Order
            </ActionLink>
            <Button onClick={() => router.push("/sales/orders")}>Done</Button>
          </>
        }
      >
        <p className="source-mixed-status">
          {due ? "Open · needed by " + due : "Open"}
        </p>
        <h2>Items</h2>
        <DirectoryRecord
          name="Ready-made"
          detail={readyOrderGroupLabel(ready, true) + " · not held"}
          value={money(
            ready.reduce(
              (sum, row) => sum + row.quantity * row.estimatedRate,
              0,
            ),
          )}
          expanded={expanded === "ready"}
          onClick={() => setExpanded(expanded === "ready" ? null : "ready")}
        />
        {expanded === "ready" && (
          <div>
            {ready.map((row) => (
              <div key={row.id} className="tf-review-value source-mixed-value">
                <span>{row.name}</span>
                <span>
                  {row.quantity} {row.unit}
                </span>
              </div>
            ))}
            <Link href={base}>View fulfilment</Link>
          </div>
        )}
        <DirectoryRecord
          name={line.name}
          detail={[line.colour, line.size, "1 pc", "needs Production"]
            .filter(Boolean)
            .join(" · ")}
          value={money(line.quantity * line.estimatedRate)}
          expanded={expanded === "custom"}
          onClick={() => setExpanded(expanded === "custom" ? null : "custom")}
        />
        {expanded === "custom" && (
          <div>
            <p>{[line.code, line.instructions].filter(Boolean).join(" · ")}</p>
            {line.referenceAssets?.map((asset, i) => (
              <a
                key={asset}
                href={orderReferenceUrl(order.entity, order.id, line.id, asset)}
                target="_blank"
                rel="noreferrer"
              >
                Open reference photo {i + 1}
              </a>
            ))}
          </div>
        )}
        <div className="tf-review-value source-mixed-value">
          <span>Order total</span>
          <span>{money(total)}</span>
        </div>
        <DirectoryRecord
          name="Order advance"
          detail={money(overview.advanceReceived) + " collected"}
          href={base + "&view=advance"}
        />
        <h2>Production planning</h2>
        <div className="tf-review-value source-mixed-value">
          <span>Custom pieces planned</span>
          <span>
            {planned} of {makeQuantity}
          </span>
        </div>
        <p className="source-mixed-note">
          Ready-made items are not sent to Production.
        </p>
        <DirectoryRecord
          name="Order actions"
          detail="Instructions, changes or cancellation"
          href={`/sales/orders?id=${order.id}&actions=1`}
        />
      </FullScreenTask>
    );
  }
  return (
    <>
      <div
        className={`sales-v2-order-details${ready.length === order.lines.length ? " ready-only" : ""}`}
      >
        <div className="sales-v2-order-reference">
          <h2>{shortRefs(order.reference)}</h2>
          <span>
            {order.status === "open"
              ? fullyPlanned && planIds.length === 1
                ? "Planned"
                : "Open"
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
                {[
                  l.colour,
                  l.size,
                  `${l.quantity} ${["pcs", "pc", "piece", "pieces"].includes(l.unit.toLowerCase()) ? (l.quantity === 1 ? "piece" : "pieces") : l.unit}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
              <span>
                {l.fulfilment === "Make"
                  ? plannedLineText(l, overview?.plans || [])
                  : l.fulfilment === "Source"
                    ? l.quantity <= l.invoiced + l.cancelled
                      ? l.cancelled >= l.quantity
                        ? "Cancelled"
                        : "Invoiced"
                      : sourceMissing === sourceRemaining
                        ? "Awaiting purchased item"
                        : "View sourcing details"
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
              ? `${ready.reduce((n, l) => n + Math.max(0, l.quantity - l.invoiced - l.cancelled), 0)} ready-made pieces`
              : `${remaining} pieces remaining`}
          </span>
          <b>
            {overview
              ? overview.reserved
                ? `${overview.reserved} held`
                : "Not held"
              : "Check availability"}{" "}
          </b>
        </Link>
        <div className="sales-v2-order-quote">
          <span>Order total</span>
          <b>{money(total)}</b>
          <Link href={`${base}&view=advance`}>
            {overview
              ? `Advance · ${overview.advanceReceived ? money(overview.advanceReceived) : "None"}`
              : "See what was collected and used"}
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
              {fullyPlanned ? (
                planIds.length === 1 ? (
                  `${customMake.map((l) => l.name).join(", ")} linked to ${uniqueReference || "the original plan"}.`
                ) : (
                  plans
                    .map(
                      (p) => `${p.quantity} in ${p.reference || "linked plan"}`,
                    )
                    .join(" · ") + "."
                )
              ) : (
                <>
                  {planned
                    ? `${unplanned} ${customMake.length === 1 ? customMake[0].name.toLowerCase() : "pieces"} remain unplanned.`
                    : !justSaved && unplanned !== null
                      ? `${unplanned} custom ${unplanned === 1 ? "piece needs a Production Order" : "pieces need a Production Order"}.`
                      : `${customMake.map((l) => l.name).join(", ")} · ${unplanned === null ? "check original plans" : `${unplanned} ${unplanned === 1 ? "piece" : "pieces"} not planned`}.`}
                </>
              )}
            </p>
            <em>
              {fullyPlanned
                ? plans.some((p) => p.issued) || planIds.length > 1
                  ? "Planned does not mean manufactured or received."
                  : "Planned · no Job Issue yet"
                : planned
                  ? `Existing ${
                      plans
                        .map((p) => p.reference)
                        .filter(Boolean)
                        .join(" · ") || "Production"
                    } allocation is preserved.`
                  : justSaved
                    ? "Planning creates no stock movement."
                    : "Only the custom pieces go to Production."}
            </em>
          </div>
        ) : sourced.length && sourceRemaining > 0 ? (
          <div className="sales-v2-order-progress" data-figma-node="2464:15376">
            <span>Supplier sourcing</span>
            <small>
              {sourceMissing === undefined
                ? "Check received items"
                : sourceMissing
                  ? `${sourceMissing} awaiting receipt`
                  : "Review actual item"}
            </small>
            <p>
              {sourced.some((line) => line.code)
                ? `Reference ${sourced
                    .map((line) => line.code)
                    .filter(Boolean)
                    .join(
                      " · ",
                    )} · ${sourceMissing === undefined ? "review the actual article in sourcing details" : sourceMissing ? "final article not known" : "review the matched actual article"}.`
                : "Review the original request and actual received item."}
            </p>
            <em>Purchase receipt creates stock; SO does not.</em>
          </div>
        ) : ready.length === order.lines.length ? (
          <div className="sales-v2-order-progress">
            <span>Ready-made fulfillment</span>
            <small>{remaining} pcs to match</small>
            <p>Exact saleable stock must be checked before invoice.</p>
            <em>Saving the order does not hold or sell any stock.</em>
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
          {shortRefs(order.reference)} ·{" "}
          {unplanned
            ? justSaved && !planned
              ? `${unplanned} ${unplanned === 1 ? "piece needs" : "pieces need"} work`
              : `${unplanned} ${unplanned === 1 ? "piece" : "pieces"} still to plan`
            : fullyPlanned
              ? planIds.length === 1
                ? `${uniqueReference || "Production"} planned`
                : `all ${makeQuantity} pieces planned`
              : source
                ? `${sourceRemaining} ${sourceRemaining === 1 ? "piece" : "pieces"} to source`
                : `${remaining} ${ready.length === order.lines.length ? "pieces ready to match" : "remaining"}`}
        </strong>
        <ActionLink variant="primary" href={destination}>
          {primary}
        </ActionLink>
        <small>
          {fullyPlanned
            ? planIds.length > 1 || plans.some((p) => p.issued)
              ? "Sales Order remains open until fulfilled; planning does not move stock."
              : "Planned · no Job Issue yet"
            : source
              ? "Order saved · no Purchase or stock created"
              : ready.length === order.lines.length
                ? "Order saved · no stock held or sold"
                : justSaved
                  ? "Sales Order saved · no stock moved"
                  : "Planning production does not move stock."}
        </small>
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
  const display = orderActionsDisplay(order, overview?.plans);
  return (
    <>
      <div
        className="sales-v2-order-details sales-v2-order-actions-view"
        data-figma-node="2464:15066"
      >
        <div className="sales-v2-source-context">
          <strong>
            {shortRefs(order.reference)} · {order.customer.name}
          </strong>
          <small>
            {display.workStarted
              ? "Work already started"
              : display.hasPlan
                ? "Production planned"
                : "Customer demand saved"}
          </small>
        </div>
        <div className="sales-v2-order-actions-summary">
          <h2>{shortRefs(order.reference)}</h2>
          <small>
            {display.ordered} ordered · {display.invoiced} invoiced ·{" "}
            {display.remaining} open
          </small>
        </div>
        {display.custom.map((line) => (
          <div className="sales-v2-order-actions-line" key={line.id}>
            <strong>{line.name}</strong>
            <small>
              {line.planText ? `${line.planText} · ` : ""}
              {line.remaining} still unbilled
            </small>
            <span>
              {line.started
                ? "Work is with a karigar"
                : "Can cancel remaining only"}
            </span>
          </div>
        ))}
        {display.ready.map((group) => (
          <div
            className="sales-v2-order-actions-line"
            key={`ready:${group.unit}`}
          >
            <strong>Ready-made items</strong>
            <small>{group.label}</small>
            <span>Can cancel remaining only</span>
          </div>
        ))}
        <div className="sales-v2-source-note">
          <strong>Invoices already issued are not changed</strong>
          <p>Only items not yet invoiced are cancelled.</p>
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
