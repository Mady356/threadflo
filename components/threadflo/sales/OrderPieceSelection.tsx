"use client";
import { useEffect, useRef, useState } from "react";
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
} from "@/lib/threadflo/sales-fulfilment-selection";
import type { SalesOrderFulfilmentState } from "@/lib/threadflo/sales-fulfilment";
import { Button, SearchInput, TaskHeader, money } from "../ui";
import { ExactPieceSelectionRow } from "./ExactPieceSelectionRow";
import { OrderInvoiceQuantities } from "./OrderInvoiceQuantities";
import dynamic from "next/dynamic";
import { FullScreenTask } from "../FullScreenTask";

const ProductCodeScannerDialog = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then(
    (module) => module.ProductCodeScannerDialog,
  ),
);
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
  initialSearch,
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
  initialSearch?: { query?: string; scan?: boolean };
}) {
  const [query, setQuery] = useState(initialSearch?.query || "");
  const [scanning, setScanning] = useState(Boolean(initialSearch?.scan));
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
    context = order.reference + " · " + order.customer.name;
  const sourceDescription = (piece: (typeof holdRows)[number]) =>
    [
      piece.name,
      [piece.colour, piece.size].filter(Boolean).join(" "),
      locations.find((location) => location.id === piece.location_id)?.name ||
        "Original recorded godown",
    ]
      .filter(Boolean)
      .join(" · ");
  const term = query.trim().toLocaleLowerCase();
  const visibleRows = holdRows.filter(
    (piece) =>
      !term ||
      [piece.barcode, sourceDescription(piece)]
        .join(" ")
        .toLocaleLowerCase()
        .includes(term),
  );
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
      className={`sales-v2-fulfilment sales-v2-piece-task sales-v3-exact${hold ? " sales-v3-reserve" : ""}`}
      data-figma-node={
        hold
          ? review
            ? "2957:29073"
            : "2957:29013"
          : later
            ? "2960:32523"
            : heldInvoice
              ? "2472:9040"
              : state.preference === "together"
                ? "2957:29254"
                : "2960:32251"
      }
    >
      <TaskHeader
        title={hold ? "Select pieces to hold" : "Select pieces to invoice"}
        context={hold ? context : order.reference}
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
        {hold && (
          <SearchInput
            value={query}
            onChange={setQuery}
            autoFocus={Boolean(initialSearch?.query)}
            placeholder="Search or scan piece"
            scanLabel="Scan piece label"
            onScan={() => setScanning(true)}
          />
        )}
        <h2>
          {hold
            ? `${quantityLabel} of ${v.pieceOnly ? v.ready : v.cumulativeReadyLabel} selected`
            : v.pieceOnly
              ? `${v.ready} eligible ${v.ready === 1 ? "piece" : "pieces"}`
              : "Eligible items"}
        </h2>
        <div className="sales-v2-piece-list">
          {visibleRows.map((p) => (
            <div key={p.id}>
              <ExactPieceSelectionRow
                key={p.id}
                selected={Boolean(selected[p.id])}
                disabled={locked}
                title={p.barcode || "Original lot"}
                amount={(() => {
                  const choice = selected[p.id] || candidates[p.id];
                  const rate = hold
                    ? p.retailPreset
                    : order.lines.find((l) => l.id === choice?.lineId)
                        ?.estimatedRate;
                  return rate == null
                    ? "Price pending"
                    : money(rate * (choice?.quantity ?? p.quantity));
                })()}
                description={sourceDescription(p)}
                status=""
                onClick={() => toggle([p.id], candidates)}
              />
              {p.quantity > 1 && selected[p.id] ? (
                <label className="sales-v2-piece-lot">
                  Quantity from original lot
                  <input
                    aria-label={`Quantity to ${hold ? "hold" : "invoice"} from ${p.barcode || p.id}`}
                    type="number"
                    min={fulfilmentQuantityStep(
                      order.lines.find((l) => l.id === selected[p.id].lineId)!
                        .unit,
                    )}
                    step={fulfilmentQuantityStep(
                      order.lines.find((l) => l.id === selected[p.id].lineId)!
                        .unit,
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
          ))}
        </div>
        {hold && term && !visibleRows.length && (
          <p role="status">No matching pieces in the loaded stock.</p>
        )}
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
            ? "Reservation holds availability for this order. No invoice or physical handover is created."
            : later
              ? `${references} stays immutable. This invoice links only remaining open quantities.`
              : heldInvoice
                ? `Only these ${quantityWord(count)} held, eligible pieces enter the first invoice. Their reservations convert consistently on sale; do not release/re-reserve them.`
                : state.preference === "together"
                  ? "Select only eligible pieces linked to this order."
                  : v.pieceOnly && v.awaiting
                    ? `${v.awaiting} unfinished pieces remain unbilled.`
                    : "Unselected quantities stay open on the original order."}
        </aside>
      </div>
      <footer className="sales-v2-fulfilment-footer">
        <strong>
          {quantityLabel}
          {hold ? " selected" : v.pieceOnly ? " pcs" : ""} · {money(quote)}
        </strong>
        <Button
          variant="primary"
          disabled={locked || !valid}
          onClick={() => (hold ? setReview(true) : confirm())}
        >
          {hold ? "Review reservation" : "Continue to checkout"}
        </Button>
      </footer>
      {scanning && (
        <ProductCodeScannerDialog
          open
          title="Scan piece label"
          onClose={() => setScanning(false)}
          onScanValue={async (value) => {
            setQuery(value);
            setScanning(false);
            return true;
          }}
        />
      )}
      {hold && review && (
        <FullScreenTask
          title="Review reservation"
          context={context}
          node="2957:29073"
          onBack={() => setReview(false)}
          locked={busy}
          className="sales-v3-reserve-review"
          footer={
            <>
              <Button
                variant="primary"
                loading={busy}
                disabled={locked || !valid}
                onClick={confirm}
              >
                Confirm reservation
              </Button>
              <Button disabled={busy} onClick={() => setReview(false)}>
                Back
              </Button>
            </>
          }
        >
          <h2>Pieces to hold</h2>
          {holdRows
            .filter((piece) => selected[piece.id])
            .map((piece) => {
              const choice = selected[piece.id];
              const line = order.lines.find(
                (item) => item.id === choice.lineId,
              );
              return (
                <div className="sales-v3-held-source" key={piece.id}>
                  <strong>{piece.barcode || "Original lot"}</strong>
                  <span>
                    {line?.estimatedRate == null
                      ? "Price pending"
                      : money(choice.quantity * line.estimatedRate)}
                  </span>
                  <small>
                    {sourceDescription(piece)}
                    {piece.quantity > 1 && line
                      ? " · " + choice.quantity + " " + line.unit
                      : ""}
                  </small>
                </div>
              );
            })}
          <div className="sales-edit-summary">
            <span>Total</span>
            <span>
              {quantityLabel}
              {v.pieceOnly ? " pcs" : ""} · {money(quote)}
            </span>
          </div>
          <p className="sales-edit-note">
            Reserved pieces become unavailable to other customers. No invoice is
            created.
          </p>
          {error && <p role="alert">{error}</p>}
        </FullScreenTask>
      )}
    </div>
  );
}
