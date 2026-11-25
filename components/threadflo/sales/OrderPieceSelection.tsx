"use client";
import { useEffect, useRef } from "react";
import {
  fulfilmentOverview,
  fulfilmentQuantityText,
} from "@/lib/threadflo/sales-fulfilment-overview";
import {
  suggestFulfilmentSelection,
  validFulfilmentSelection,
  type FulfilmentSelection,
  fulfilmentCandidates,
  fulfilmentQuantityStep,
  isHeldFulfilmentSelection,
} from "@/lib/threadflo/sales-fulfilment-selection";
import type { SalesOrderFulfilmentState } from "@/lib/threadflo/sales-fulfilment";
import { Button, Sheet, TaskHeader, money } from "../ui";
import { ExactPieceSelectionRow } from "./ExactPieceSelectionRow";
import { OrderInvoiceQuantities } from "./OrderInvoiceQuantities";
const quantityWord = (quantity: number) =>
  [
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
  ][quantity] || String(quantity);
export function OrderPieceSelection({
  state,
  purpose,
  selected,
  setSelected,
  review,
  setReview,
  back,
  confirm,
  busy,
  locked,
  error,
  locations,
  loading = false,
  more = false,
  loadMore,
  retryPieces,
  invoiceFromOrder = false,
}: {
  state: SalesOrderFulfilmentState;
  purpose: "reserve" | "invoice";
  selected: FulfilmentSelection;
  setSelected: (s: FulfilmentSelection) => void;
  review: boolean;
  setReview: (v: boolean) => void;
  back: () => void;
  confirm: () => void;
  busy: boolean;
  locked: boolean;
  error: string;
  locations: { id: string; name: string }[];
  loading?: boolean;
  more?: boolean;
  loadMore?: () => void;
  retryPieces?: () => void;
  invoiceFromOrder?: boolean;
}) {
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) {
      errorRef.current?.focus();
      errorRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [error]);
  const v = fulfilmentOverview(state),
    order = state.order,
    hold = purpose === "reserve",
    later = !hold && v.invoiced > 0,
    suggestions = suggestFulfilmentSelection(state, purpose),
    candidates = fulfilmentCandidates(state, purpose),
    entries = Object.entries(selected).sort(([a], [b]) => a.localeCompare(b)),
    heldInvoice =
      !hold &&
      !later &&
      state.preference === "partial" &&
      state.reservations.length > 0 &&
      entries.every(([stockId, choice]) =>
        state.reservations.some(
          (row) =>
            row.stock_id === stockId &&
            row.line_id === choice.lineId &&
            row.quantity >= choice.quantity,
        ),
      ),
    count = entries.reduce((n, [, s]) => n + s.quantity, 0),
    quote = entries.reduce(
      (n, [, s]) =>
        n +
        s.quantity *
          (order.lines.find((l) => l.id === s.lineId)?.estimatedRate || 0),
      0,
    ),
    valid = validFulfilmentSelection(state, selected, purpose),
    quantityLabel = v.pieceOnly
      ? String(count)
      : fulfilmentQuantityText(order.lines, (l) =>
          entries
            .filter(([, c]) => c.lineId === l.id)
            .reduce((n, [, c]) => n + c.quantity, 0),
        ),
    references = [...new Set(state.invoices.map((i) => i.reference))].join(
      " · ",
    ),
    holdRows = state.pieces.filter((p) => candidates[p.id] || selected[p.id]),
    allBilledReady = order.lines.filter(
      (l) => l.kind === "ready" && l.invoiced >= l.quantity - l.cancelled,
    ),
    invoiceRows = [
      ...(later && allBilledReady.length
        ? [{ key: "history", lines: allBilledReady }]
        : []),
      ...order.lines
        .filter((l) => !allBilledReady.includes(l) || !later)
        .map((l) => ({ key: l.id, lines: [l] })),
    ],
    grouped = order.lines
      .map((l) => ({
        line: l,
        choices: entries.filter(([, c]) => c.lineId === l.id),
      }))
      .filter((g) => g.choices.length);
  function toggle(ids: string[], value: FulfilmentSelection) {
    const all = ids.every((id) => Boolean(selected[id])),
      next = { ...selected };
    for (const id of ids) {
      if (all) delete next[id];
      else if (value[id]) next[id] = value[id];
    }
    setSelected(next);
  }
  if (invoiceFromOrder && !hold)
    return (
      <OrderInvoiceQuantities
        state={state}
        selected={selected}
        setSelected={setSelected}
        back={back}
        confirm={confirm}
        busy={busy}
        locked={locked}
        error={error}
        locations={locations}
        loading={loading}
        more={more}
        loadMore={loadMore}
        retryPieces={retryPieces}
        errorRef={errorRef}
      />
    );
  return (
    <div
      className="sales-v2-fulfilment sales-v2-piece-task"
      data-figma-node={
        hold
          ? review
            ? "2470:8641"
            : "2470:8603"
          : later
            ? "2470:9325"
            : heldInvoice
              ? "2472:9040"
              : state.preference === "together"
                ? "2470:8793"
                : "2470:9059"
      }
    >
      <TaskHeader
        title={
          hold
            ? "Select pieces to hold"
            : later
              ? "Invoice remaining pieces"
              : "Invoice from Sales Order"
        }
        backIcon="invoice-wholesale"
        disabled={busy}
        onBack={back}
      />
      <div className="sales-v2-piece-scroll">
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
        <div className="sales-v2-piece-context">
          <strong>
            {order.reference} · {order.customer.name}
          </strong>
          <small>
            {hold
              ? "Reserve exact ready pieces"
              : later
                ? `${order.reference} · after ${references}`
                : state.preference === "together"
                  ? "Combined invoice · deliver together"
                  : "Partial delivery · invoice now"}
          </small>
        </div>
        <h2>
          {quantityLabel} of{" "}
          {v.pieceOnly
            ? hold
              ? v.ready
              : later
                ? v.remaining
                : v.ordered
            : hold
              ? v.cumulativeReadyLabel
              : later
                ? v.remainingLabel
                : v.orderedLabel}
          {v.pieceOnly
            ? hold
              ? " ready pieces"
              : later
                ? " open pieces"
                : " pieces"
            : ""}{" "}
          selected
        </h2>
        <p className="sales-v2-piece-caption">
          {hold
            ? "Hold saleable stock for combined delivery."
            : later
              ? `${v.invoiced} already invoiced · ${v.handed === null ? "handover not verified" : `${v.handed} handed over`}`
              : heldInvoice
                ? `The ${quantityWord(count)} exact held pieces remain reserved until invoice issue.`
                : state.preference === "together"
                  ? "All ready and matched · no earlier invoices."
                  : "Customer allows separate delivery."}
        </p>
        <div className="sales-v2-piece-list">
          {hold
            ? holdRows.map((p) => (
                <div key={p.id}>
                  <ExactPieceSelectionRow
                    key={p.id}
                    selected={Boolean(selected[p.id])}
                    disabled={locked}
                    title={`${p.name} · ${p.barcode || "Original lot"}`}
                    amount={
                      p.retailPreset === undefined || p.retailPreset === null
                        ? "Price pending"
                        : money(
                            p.retailPreset *
                              (selected[p.id]?.quantity ||
                                candidates[p.id]?.quantity ||
                                p.quantity),
                          )
                    }
                    description={`${[p.colour, p.size].filter(Boolean).join(" ")} · ${locations.find((l) => l.id === p.location_id)?.name || "Original recorded godown"}`}
                    status="Available · eligible"
                    onClick={() => toggle([p.id], candidates)}
                  />
                  {p.quantity > 1 && selected[p.id] ? (
                    <label className="sales-v2-piece-lot">
                      Quantity from original lot
                      <input
                        aria-label={`Quantity to hold from ${p.barcode || p.id}`}
                        type="number"
                        min={fulfilmentQuantityStep(
                          order.lines.find(
                            (l) => l.id === selected[p.id].lineId,
                          )!.unit,
                        )}
                        step={fulfilmentQuantityStep(
                          order.lines.find(
                            (l) => l.id === selected[p.id].lineId,
                          )!.unit,
                        )}
                        max={candidates[p.id]?.quantity || p.quantity}
                        value={selected[p.id].quantity}
                        disabled={locked}
                        onChange={(e) =>
                          setSelected({
                            ...selected,
                            [p.id]: {
                              ...selected[p.id],
                              quantity: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </label>
                  ) : null}
                </div>
              ))
            : invoiceRows.map((g) => {
                const choices = Object.entries(suggestions).filter(([, s]) =>
                    g.lines.some((l) => l.id === s.lineId),
                  ),
                  ids = choices.map(([id]) => id),
                  available = choices.reduce((n, [, c]) => n + c.quantity, 0),
                  quantity =
                    available ||
                    g.lines.reduce((n, l) => n + l.quantity - l.cancelled, 0),
                  history = g.key === "history",
                  pcs = g.lines.every((l) =>
                    ["pc", "pcs", "piece", "pieces"].includes(
                      l.unit.toLowerCase(),
                    ),
                  ),
                  barcodes = ids
                    .map((id) => state.pieces.find((p) => p.id === id)?.barcode)
                    .filter(Boolean),
                  groupHeld =
                    !hold &&
                    isHeldFulfilmentSelection(
                      state,
                      Object.fromEntries(choices),
                    ),
                  planReferences = [
                    ...new Set(
                      (state.overview?.plans || [])
                        .filter((p) => g.lines.some((l) => l.id === p.lineId))
                        .map((p) => p.reference)
                        .filter(Boolean),
                    ),
                  ].join(" · ");
                return (
                  <div key={g.key}>
                    <ExactPieceSelectionRow
                      selected={
                        ids.length > 0 &&
                        ids.every((id) => Boolean(selected[id]))
                      }
                      disabled={locked || !ids.length}
                      unavailable={!ids.length}
                      title={`${history ? "Ready-made" : g.lines[0].name} · ${quantity} ${pcs ? (quantity === 1 ? "pc" : "pcs") : g.lines[0].unit}`}
                      amount={money(
                        g.lines.reduce(
                          (n, l) =>
                            n +
                            l.estimatedRate *
                              (history
                                ? l.invoiced
                                : available
                                  ? choices
                                      .filter(([, c]) => c.lineId === l.id)
                                      .reduce((a, [, c]) => a + c.quantity, 0)
                                  : l.quantity - l.cancelled - l.invoiced),
                          0,
                        ),
                      )}
                      description={
                        history
                          ? `${references} · previously invoiced`
                          : ids.length
                            ? [
                                planReferences,
                                heldInvoice
                                  ? `Held ${barcodes.join(" / ")}`
                                  : `${barcodes.join(" · ")}${groupHeld ? " · reserved" : ""}`,
                              ]
                                .filter(Boolean)
                                .join(" · ")
                            : [planReferences, "not received"]
                                .filter(Boolean)
                                .join(" · ")
                      }
                      status={
                        history
                          ? "Already invoiced · excluded"
                          : ids.length
                            ? heldInvoice
                              ? `Reserved for ${order.reference} · eligible`
                              : groupHeld
                                ? `${available} exact ${available === 1 ? "piece" : "pieces"} eligible`
                                : `${available} ${g.lines[0].fulfilment === "Make" ? "received and matched" : "available · selected"}`
                            : "Not eligible to invoice"
                      }
                      onClick={() => toggle(ids, suggestions)}
                    />
                    {choices
                      .filter(
                        ([id, c]) =>
                          state.pieces.find((p) => p.id === id)!.quantity > 1 &&
                          selected[id],
                      )
                      .map(([id, c]) => (
                        <label className="sales-v2-piece-lot" key={id}>
                          Quantity from original lot
                          <input
                            type="number"
                            min={fulfilmentQuantityStep(
                              order.lines.find((l) => l.id === c.lineId)!.unit,
                            )}
                            max={c.quantity}
                            step={fulfilmentQuantityStep(
                              order.lines.find((l) => l.id === c.lineId)!.unit,
                            )}
                            disabled={locked}
                            value={selected[id].quantity}
                            onChange={(e) =>
                              setSelected({
                                ...selected,
                                [id]: {
                                  ...selected[id],
                                  quantity: Number(e.target.value),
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
        {loading ? <p role="status">Checking original order stock…</p> : null}
        {more && loadMore ? (
          <Button disabled={loading || busy} onClick={loadMore}>
            Load more eligible pieces
          </Button>
        ) : null}
        {!Object.keys(suggestions).length ? (
          <p role="status">
            No eligible exact pieces loaded for this operation. Ready-stock lots
            can be partially held after review; custom Source and Make lots
            still require a whole-lot selection.
          </p>
        ) : null}
        <aside className="sales-v2-piece-safety">
          {hold
            ? "Reservation keeps pieces unavailable to other customers. No invoice or sale deduction is created."
            : later
              ? `${references} stays immutable. This invoice links only remaining open quantities.`
              : heldInvoice
                ? `Only these ${quantityWord(count)} held, eligible pieces enter the first invoice. Their reservations convert consistently on sale; do not release/re-reserve them.`
                : state.preference === "together"
                  ? "All selected pieces must be physically ready. This creates one invoice, not two."
                  : `Only physically available pieces are eligible. Unselected and unreceived quantities stay open on ${order.reference}.`}
        </aside>
      </div>
      <footer className="sales-v2-fulfilment-footer">
        <strong>
          {quantityLabel} selected · {hold ? "" : "quoted "}
          {money(quote)}
        </strong>
        <Button
          variant="primary"
          disabled={locked || !valid}
          onClick={() => (hold ? setReview(true) : confirm())}
        >
          {hold ? "Review reservation" : "Continue to checkout"}
        </Button>
        <small>
          {hold
            ? "Recheck exact barcodes before confirming."
            : later
              ? "Never allocate the same advance twice."
              : heldInvoice
                ? `The ${quantityWord(v.remaining - count)} custom pieces are not invoiced yet.`
                : "Recheck exact stock, HSN/GST and price at issue."}
        </small>
      </footer>
      {review && hold ? (
        <div className="sales-v2-delivery-sheet sales-v2-reservation-review">
          <Sheet
            title="Confirm reservation"
            paused={busy}
            onClose={() => setReview(false)}
            closeIconSrc="/approved/icons/fulfilment-close.svg"
            initialFocus="container"
          >
            <p className="sales-v2-reservation-caption">
              This holds {quantityLabel} verified pieces specifically for{" "}
              {order.reference}.
            </p>
            <div className="sales-v2-reservation-summary">
              <strong>
                {quantityLabel} pieces · {money(quote)}
              </strong>
              {grouped.map((g, n) => {
                const text = `${g.line.name} ${g.choices.map(([id]) => state.pieces.find((p) => p.id === id)?.barcode || "Original lot").join(", ")}`;
                return n === 0 ? (
                  <p key={g.line.id}>{text}</p>
                ) : (
                  <small key={g.line.id}>
                    {text} ·{" "}
                    {locations.find(
                      (l) =>
                        l.id ===
                        state.pieces.find((p) => p.id === g.choices[0][0])
                          ?.location_id,
                    )?.name || "Recorded godown"}
                  </small>
                );
              })}
            </div>
            <p className="sales-v2-reservation-safety">
              Reservation reduces available stock but does not create a sale,
              invoice or physical handover.
            </p>
            <Button
              variant="primary"
              loading={busy}
              disabled={locked || !valid}
              onClick={confirm}
            >
              Confirm reservation
            </Button>
            <Button
              variant="navigation"
              className="tf-native-outline"
              disabled={busy}
              onClick={() => setReview(false)}
            >
              Review selected barcodes
            </Button>
          </Sheet>
        </div>
      ) : null}
    </div>
  );
}
