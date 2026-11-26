"use client";
import type { SalesOrder, SalesOrderLine } from "@/lib/threadflo/sales-order";
import type { SalesOrderFulfilmentState } from "@/lib/threadflo/sales-fulfilment";
import type { SalesSourceMatch } from "@/lib/threadflo/sales-source-match";
import { ActionLink, Button, TaskHeader } from "../ui";
import "./source-order.css";
export function SourceOrderOverview({
  order,
  line,
  matches,
  pieces,
  locations,
  locked,
  choose,
  invoice,
  back,
}: {
  order: SalesOrder;
  line: SalesOrderLine;
  matches: SalesSourceMatch[];
  pieces: SalesOrderFulfilmentState["pieces"];
  locations: { id: string; name: string }[];
  locked: boolean;
  choose: () => void;
  invoice: () => void;
  back: () => void;
}) {
  const linked = matches.filter((match) => match.lineId === line.id),
    available = pieces.filter(
      (piece) =>
        linked.some((match) => match.stockId === piece.id) &&
        piece.allocated_line === line.id,
    ),
    actual = available[0],
    quantity = Math.min(
      Math.max(0, line.quantity - line.invoiced - line.cancelled),
      available.reduce((sum, piece) => sum + piece.quantity, 0),
    ),
    source = linked[0]?.source,
    ready = quantity > 0,
    place =
      actual &&
      locations.find((location) => location.id === actual.location_id)?.name;
  return (
    <section
      className="sales-v2-source-match source-order-native"
      data-figma-node={ready ? "2464:14456" : "2464:14356"}
    >
      <TaskHeader
        title="Order details"
        backIcon="invoice"
        onBack={back}
        disabled={locked}
      />
      <div className="source-order-scroll">
        <div className="source-order-context">
          <strong>
            {order.reference} · {ready ? "Customer request" : line.name}
          </strong>
          <small>
            {ready
              ? "Ready to invoice"
              : linked.length
                ? "Matched item unavailable"
                : "Awaiting item"}
          </small>
        </div>
        <div className="source-order-summary">
          <h2>
            {ready
              ? `${quantity} of ${Math.max(0, line.quantity - line.invoiced - line.cancelled)} ${line.unit === "pcs" ? (quantity === 1 ? "piece" : "pieces") : line.unit} ready`
              : "Custom request"}
          </h2>
          <small>
            {ready
              ? `Actual article ${actual.code}${place ? ` · ${place}` : ""}`
              : `${line.quantity} ${line.unit === "pcs" ? (line.quantity === 1 ? "piece" : "pieces") : line.unit}${line.code ? ` · reference ${line.code}` : ""}`}
          </small>
        </div>
        {ready ? (
          <>
            <div className="source-order-detail">
              <strong>Reference preserved</strong>
              <small>
                {[source?.code, source?.name].filter(Boolean).join(" · ")}
              </small>
              <span>Linked to SO line</span>
            </div>
            <div className="source-order-detail">
              <strong>Source receipt</strong>
              <small>Independent Purchase receipt</small>
              <span>No Purchase-to-SO link</span>
            </div>
            <aside>
              <strong>Matching doesn&apos;t reserve stock</strong>
              <p>
                Invoice confirmation rechecks and deducts the actual variant
                only once.
              </p>
            </aside>
          </>
        ) : (
          <>
            <div className="source-order-detail">
              <strong>Customer requested</strong>
              <small>
                {line.instructions || "No additional instructions recorded"}
              </small>
              <span>
                {line.referenceAssets?.length
                  ? "Reference photo saved"
                  : "No reference photo attached"}
              </span>
            </div>
            <div className="source-order-detail">
              <strong>Sourcing progress</strong>
              <small>
                {linked.length
                  ? "Previously matched stock is not currently available"
                  : "No received item matched yet"}
              </small>
              <span>No stock created from SO</span>
            </div>
            <aside>
              <strong>Purchase happens separately</strong>
              <p>
                Once the finished piece is received into Item Master, select its
                actual code here.
              </p>
            </aside>
          </>
        )}
      </div>
      <footer className="source-order-footer">
        <Button
          variant="primary"
          disabled={locked}
          onClick={ready ? invoice : choose}
        >
          {ready ? "Select invoice quantities" : "Choose received item"}
        </Button>
        <ActionLink
          variant="secondary"
          href={
            ready
              ? `/more/products/${actual.product_id}`
              : `/sales/orders?id=${order.id}`
          }
        >
          {ready ? "View article details" : "View original request"}
        </ActionLink>
      </footer>
    </section>
  );
}
