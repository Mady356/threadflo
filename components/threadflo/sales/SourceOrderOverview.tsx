"use client";
import { shortRefs } from "@/lib/threadflo/short-reference";
import {
  readyOrderGroupLabel,
  type SalesOrder,
  type SalesOrderLine,
} from "@/lib/threadflo/sales-order";
import type { SalesOrderFulfilmentState } from "@/lib/threadflo/sales-fulfilment";
import type { SalesSourceMatch } from "@/lib/threadflo/sales-source-match";
import { FullScreenTask } from "../FullScreenTask";
import { Button, DirectoryRecord, RecordIdentity, money } from "../ui";
import "./source-order.css";
/** The Sales Order page while a bought-in item is awaited, and once it has been matched. */
export function SourceOrderOverview({
  order,
  line,
  matches,
  advances,
  pieces,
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
    open = Math.max(0, line.quantity - line.invoiced - line.cancelled),
    quantity = Math.min(
      open,
      available.reduce((sum, piece) => sum + piece.quantity, 0),
    ),
    source = linked[0]?.source,
    ready = quantity > 0;
  const readyLines = order.lines.filter((row) => row.kind === "ready"),
    readyPieces = readyLines.reduce((sum, row) => sum + row.quantity, 0),
    readyTotal = readyLines.reduce(
      (sum, row) => sum + row.quantity * row.estimatedRate,
      0,
    ),
    orderTotal = order.lines.reduce(
      (sum, row) => sum + row.quantity * row.estimatedRate,
      0,
    ),
    // The colour is often already part of the instructions; do not say it twice.
    request = [
      line.code,
      line.instructions?.toLowerCase().includes((line.colour || "").toLowerCase())
        ? ""
        : line.colour,
      line.instructions,
    ]
      .filter(Boolean)
      .join(" · "),
    // The full order page: hold ready pieces, change or cancel, advance.
    orderPage = `/sales/orders/fulfilment?id=${order.id}&entity=${order.entity}&view=order`,
    received = advances.reduce((sum, advance) => sum + advance.amount, 0),
    pieceUnit = ["pc", "pcs"].includes(line.unit),
    amount = (n: number) =>
      pieceUnit ? `${n} ${n === 1 ? "pc" : "pcs"}` : `${n} ${line.unit}`;
  return (
    <FullScreenTask
      title="Sales Order"
      context={shortRefs(order.reference) + " · " + order.customer.name}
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
            {ready ? "Invoice ready pieces" : "Choose received item"}
          </Button>
          <Button disabled={locked} onClick={back}>
            Done
          </Button>
        </>
      }
    >
      <p className="source-mixed-status">
        {ready
          ? quantity < open
            ? `${quantity} of ${open} received and matched`
            : "Item received and matched"
          : linked.length
            ? "The matched item is no longer available"
            : "Waiting for the supplier"}
      </p>
      {ready ? (
        <>
          <h2>Items</h2>
          <DirectoryRecord
            name={line.name}
            detail={[source?.code, "received as " + actual.code]
              .filter(Boolean)
              .join(" · ")}
            value={money(line.estimatedRate * line.quantity)}
            href={`/more/products/${actual.product_id}`}
          />
        </>
      ) : (
        <a className="tf-directory-row" href={orderPage}>
          <RecordIdentity
            name={line.name}
            detail={request || "No instructions recorded"}
          />
          <span className="tf-directory-value">{amount(line.quantity)}</span>
        </a>
      )}
      {readyLines.length > 0 && (
        <DirectoryRecord
          name={ready ? "Ready-made items" : "Ready-made"}
          detail={
            ready ? readyPieces + " pieces" : readyOrderGroupLabel(readyLines)
          }
          value={money(readyTotal)}
          href={orderPage}
        />
      )}
      {!ready && (
        <>
          <DirectoryRecord
            name="Purchase"
            detail="See the purchase"
            href="/purchase"
          />
          <h2>Item received</h2>
          <p className="source-mixed-note">When it arrives, choose it here.</p>
        </>
      )}
      <div className="tf-review-value source-mixed-value">
        <span>Order total</span>
        <span>{money(orderTotal)}</span>
      </div>
      {ready && received > 0 && (
        <DirectoryRecord
          name="Advance"
          detail={money(received) + " collected"}
          href={`/sales/orders/fulfilment?id=${order.id}&entity=${order.entity}&view=advance`}
        />
      )}
    </FullScreenTask>
  );
}
