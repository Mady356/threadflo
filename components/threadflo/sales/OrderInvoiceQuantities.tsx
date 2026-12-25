"use client";
import { shortRefs } from "@/lib/threadflo/short-reference";
import type { RefObject } from "react";
import type { SalesOrderFulfilmentState } from "@/lib/threadflo/sales-fulfilment";
import {
  suggestFulfilmentSelection,
  validFulfilmentSelection,
  type FulfilmentSelection,
  fulfilmentQuantityStep,
} from "@/lib/threadflo/sales-fulfilment-selection";
import { fulfilmentQuantityText } from "@/lib/threadflo/sales-fulfilment-overview";
import { Button, TaskHeader, money } from "../ui";
import { ExactPieceSelectionRow } from "./ExactPieceSelectionRow";
import "./order-invoice-quantities.css";
/** Native O44 entry from Order details. Display grouping never changes the
 * exact stock/variant/source identities sent through the existing invoice path. */
export function OrderInvoiceQuantities({
  state,
  selected,
  setSelected,
  back,
  confirm,
  busy,
  locked,
  error,
  locations,
  loading,
  more,
  loadMore,
  retryPieces,
  errorRef,
}: {
  state: SalesOrderFulfilmentState;
  selected: FulfilmentSelection;
  setSelected: (value: FulfilmentSelection) => void;
  back: () => void;
  confirm: () => void;
  busy: boolean;
  locked: boolean;
  error: string;
  locations: { id: string; name: string }[];
  loading: boolean;
  more: boolean;
  loadMore?: () => void;
  retryPieces?: () => void;
  errorRef: RefObject<HTMLParagraphElement>;
}) {
  const order = state.order,
    suggestions = suggestFulfilmentSelection(state, "invoice"),
    entries = Object.entries(selected),
    all = Object.entries(suggestions);
  const selectedCount = entries.reduce((n, [, value]) => n + value.quantity, 0),
    available = all.reduce((n, [, value]) => n + value.quantity, 0);
  const quote = entries.reduce(
    (n, [, value]) =>
      n +
      value.quantity *
        (order.lines.find((line) => line.id === value.lineId)?.estimatedRate ||
          0),
    0,
  );
  const selectedLocations = [
    ...new Set(
      entries
        .map(
          ([id]) => state.pieces.find((piece) => piece.id === id)?.location_id,
        )
        .filter(Boolean),
    ),
  ];
  const eligibleLocations = [
    ...new Set(
      all
        .map(
          ([id]) => state.pieces.find((piece) => piece.id === id)?.location_id,
        )
        .filter(Boolean),
    ),
  ];
  const locationIds = selectedLocations.length
    ? selectedLocations
    : eligibleLocations;
  const place =
    locationIds.length === 1
      ? locations.find((location) => location.id === locationIds[0])?.name ||
        "Recorded selling location"
      : locationIds.length > 1
        ? "Multiple godowns"
        : "No eligible stock loaded";
  const valid =
    validFulfilmentSelection(state, selected, "invoice") &&
    selectedLocations.length === 1;
  const quantity = (values: FulfilmentSelection) =>
    fulfilmentQuantityText(order.lines, (line) =>
      Object.values(values)
        .filter((value) => value.lineId === line.id)
        .reduce((n, value) => n + value.quantity, 0),
    );
  const pcs = order.lines.every((line) =>
    ["pc", "pcs", "piece", "pieces"].includes(line.unit.toLowerCase()),
  );
  const remaining =
    order.lines.reduce(
      (n, line) =>
        n + Math.max(0, line.quantity - line.invoiced - line.cancelled),
      0,
    ) - selectedCount;
  const rows = order.lines
    .filter((line) => line.quantity > line.invoiced + line.cancelled)
    .flatMap((line) => {
      const choices = all.filter(([, value]) => value.lineId === line.id),
        places = [
          ...new Set(
            choices.map(
              ([id]) =>
                state.pieces.find((piece) => piece.id === id)!.location_id,
            ),
          ),
        ];
      return (places.length ? places : [""]).map((location) => ({
        line,
        location,
        choices: choices.filter(
          ([id]) =>
            state.pieces.find((piece) => piece.id === id)!.location_id ===
            location,
        ),
        multiple: places.length > 1,
      }));
    });
  function toggle(choices: typeof all) {
    const ids = choices.map(([id]) => id),
      next = { ...selected };
    if (ids.some((id) => Boolean(selected[id])))
      for (const id of ids) delete next[id];
    else for (const [id, value] of choices) next[id] = value;
    setSelected(next);
  }
  return (
    <div
      className="sales-v2-fulfilment sales-v2-piece-task order-invoice-quantities"
      data-figma-node="2464:16103"
    >
      <TaskHeader
        title="Invoice from order"
        backIcon="invoice"
        disabled={busy}
        onBack={back}
      />
      <div className="order-invoice-quantities-scroll">
        {error ? (
          <p
            ref={errorRef}
            tabIndex={-1}
            role="alert"
            className="sales-v2-warning"
          >
            {error}
            {retryPieces ? (
              <Button disabled={loading || busy} onClick={retryPieces}>
                Reload original stock
              </Button>
            ) : null}
          </p>
        ) : null}
        <header className="order-invoice-quantities-source">
          <strong>From {shortRefs(order.reference)}</strong>
          <small>{order.customer.name} · select quantities to bill</small>
          <p>Selling from · {place}</p>
        </header>
        <div className="order-invoice-quantities-title">
          <h2>Select items</h2>
          <span>
            {pcs ? available : quantity(suggestions)}{" "}
            {more ? "loaded" : "available"}
          </span>
        </div>
        <div className="order-invoice-quantities-rows">
          {rows.map(({ line, location, choices, multiple }) => {
            const eligible = choices.reduce(
              (n, [, value]) => n + value.quantity,
              0,
            );
            const ids = new Set(choices.map(([id]) => id)),
              selectedChoices = entries.filter(([id]) => ids.has(id)),
              count = selectedChoices.reduce(
                (n, [, value]) => n + value.quantity,
                0,
              );
            const details = count
              ? [
                  line.kind === "custom"
                    ? line.code
                    : [line.colour, line.size].filter(Boolean).join(" / "),
                  `${count} of ${eligible}`,
                ]
                  .filter(Boolean)
                  .join(" · ")
              : eligible
                ? `${eligible} eligible · not selected`
                : "Not physically available";
            const locationNote = multiple
              ? locations.find((value) => value.id === location)?.name ||
                "Recorded godown"
              : "";
            return (
              <div key={`${line.id}:${location}`}>
                <ExactPieceSelectionRow
                  selected={count > 0}
                  disabled={locked || !choices.length}
                  unavailable={!choices.length}
                  title={line.name}
                  amount={
                    eligible
                      ? money(line.estimatedRate * (count || eligible))
                      : `Quoted ${money(
                          line.estimatedRate *
                            Math.max(
                              0,
                              line.quantity - line.invoiced - line.cancelled,
                            ),
                        )}`
                  }
                  description={[details, locationNote]
                    .filter(Boolean)
                    .join(" · ")}
                  status={`${count} ${line.unit === "pcs" && count === 1 ? "pc" : line.unit}`}
                  onClick={() => toggle(choices)}
                />
                {selectedChoices
                  .filter(
                    ([id]) =>
                      state.pieces.find((piece) => piece.id === id)!.quantity >
                      1,
                  )
                  .map(([id, value]) => (
                    <label className="sales-v2-piece-lot" key={id}>
                      Quantity from original lot
                      <input
                        aria-label={`Invoice quantity for ${line.name}`}
                        type="number"
                        min={fulfilmentQuantityStep(line.unit)}
                        step={fulfilmentQuantityStep(line.unit)}
                        max={suggestions[id].quantity}
                        value={value.quantity}
                        disabled={locked}
                        onChange={(event) =>
                          setSelected({
                            ...selected,
                            [id]: {
                              ...value,
                              quantity: Number(event.target.value),
                            },
                          })
                        }
                      />
                    </label>
                  ))}
              </div>
            );
          })}
        </div>
        {loading ? <p role="status">Checking stock…</p> : null}
        {more && loadMore ? (
          <Button disabled={loading || busy} onClick={loadMore}>
            Load more eligible pieces
          </Button>
        ) : null}
        {!loading && !available ? (
          <p role="status">No ready pieces found for this order yet.</p>
        ) : null}
        {selectedLocations.length > 1 ? (
          <p className="sales-v2-warning" role="alert">
            Choose items from one selling godown for each invoice.
          </p>
        ) : null}
        <aside className="order-invoice-quantities-note">
          <span>Order total is the starting price; review final rates</span>
          <span>and tax in checkout.</span>
        </aside>
      </div>
      <footer className="sales-v2-fulfilment-footer">
        <strong>
          {pcs ? selectedCount : quantity(selected)} selected · quoted{" "}
          {money(quote)}
        </strong>
        <Button variant="primary" disabled={locked || !valid} onClick={confirm}>
          Continue to checkout
        </Button>
        <small>
          {remaining < 0
            ? "Selected quantity exceeds this order; review quantities"
            : pcs
              ? `${remaining} pieces remain on ${order.reference} after this invoice`
              : `Unselected quantities remain on ${order.reference}`}
        </small>
      </footer>
    </div>
  );
}
