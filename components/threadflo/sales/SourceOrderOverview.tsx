"use client";
import {
  isMixedSourceOrder,
  type SalesOrder,
  type SalesOrderLine,
} from "@/lib/threadflo/sales-order";
import type { SalesOrderFulfilmentState } from "@/lib/threadflo/sales-fulfilment";
import type { SalesSourceMatch } from "@/lib/threadflo/sales-source-match";
import { FullScreenTask } from "../FullScreenTask";
import {
  ActionLink,
  Button,
  DirectoryRecord,
  RecordIdentity,
  TaskHeader,
  money,
} from "../ui";
import "./source-order.css";
export function SourceOrderOverview({
  order,
  line,
  matches,
  advances,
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
  advances: SalesOrderFulfilmentState["advances"];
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
  if (
    isMixedSourceOrder(order, line) &&
    (!linked.length || (available.length === 1 && quantity === 1))
  ) {
    const readyLines = order.lines.filter((row) => row.kind === "ready");
    const designs = new Set(readyLines.map((row) => row.productId)).size;
    const readyPieces = readyLines.reduce((sum, row) => sum + row.quantity, 0);
    const readyTotal = readyLines.reduce(
      (sum, row) => sum + row.quantity * row.estimatedRate,
      0,
    );
    const request = [line.code, line.colour, line.instructions]
      .filter(Boolean)
      .join(" · ");
    const original = `/sales/orders?id=${order.id}&entity=${order.entity}`;
    const received = advances.reduce((sum, advance) => sum + advance.amount, 0);
    return (
      <FullScreenTask
        title="Order details"
        context={order.reference + " · " + order.customer.name}
        onBack={back}
        locked={locked}
        node={ready ? "2957:28633" : "2957:28492"}
        className="checkout-native-task source-mixed-task"
        footer={
          <>
            <Button
              variant="primary"
              disabled={locked}
              onClick={ready ? invoice : choose}
            >
              {ready ? "Select eligible pieces" : "Choose received item"}
            </Button>
            <Button disabled={locked} onClick={back}>
              Done
            </Button>
          </>
        }
      >
        <p className="source-mixed-status">
          {ready ? "Actual sourced item matched" : "Awaiting supplier receipt"}
        </p>
        {ready ? (
          <>
            <h2>Items</h2>
            <DirectoryRecord
              name={line.name}
              detail={
                source?.code + " → " + actual.code + " · verified actual piece"
              }
              value={money(line.estimatedRate * line.quantity)}
              href={`/more/products/${actual.product_id}`}
            />
          </>
        ) : (
          <a className="tf-directory-row" href={original}>
            <RecordIdentity name={line.name} detail={request} />
            <span className="tf-directory-value">1 pc</span>
          </a>
        )}
        <DirectoryRecord
          name={ready ? "Ready-made items" : "Ready-made"}
          detail={
            ready
              ? readyPieces + " pieces · original order"
              : designs +
                (designs === 1 ? " design" : " designs") +
                " · " +
                readyPieces +
                (readyPieces === 1 ? " piece" : " pieces")
          }
          value={money(readyTotal)}
          href={original}
        />
        {!ready && (
          <>
            <DirectoryRecord
              name="Purchase"
              detail="Open related Purchase records"
              href="/purchase"
            />
            <h2>Actual item</h2>
            <p className="source-mixed-note">
              Match a received item to the order only after receipt.
            </p>
          </>
        )}
        <div className="tf-review-value source-mixed-value">
          <span>Quote</span>
          <span>{money(readyTotal + line.quantity * line.estimatedRate)}</span>
        </div>
        {ready && (
          <DirectoryRecord
            name="Advance"
            detail={money(received) + " collected"}
            href={`/sales/orders/fulfilment?id=${order.id}&entity=${order.entity}&view=advance`}
          />
        )}
      </FullScreenTask>
    );
  }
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
