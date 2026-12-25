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
          ? "2957:29013"
          : heldInvoice
            ? "2472:9040"
            : "2960:32251"
      }
    >
      <TaskHeader
        title={hold ? "Select pieces to hold" : "Choose pieces"}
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
              ? `${v.ready} ready ${v.ready === 1 ? "piece" : "pieces"}`
              : "Ready items"}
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
            Load more pieces
          </Button>
        ) : null}
        {!Object.keys(suggestions).length ? (
          <p role="status">
            No ready pieces found for this order yet.
          </p>
        ) : null}
        <aside className="sales-v2-piece-safety">
          {hold
            ? "Held pieces cannot be sold to anyone else. No invoice is made yet."
            : later
              ? `${references} is not changed. This invoice covers only what is left.`
              : heldInvoice
                ? `These ${quantityWord(count)} held pieces go on the first invoice.`
                : v.pieceOnly && v.awaiting
                  ? `The ${v.awaiting} unfinished ${v.awaiting === 1 ? "piece" : "pieces"} will be invoiced later.`
                  : "All ready pieces are ticked. Untick any that are not going now."}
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
          loading={hold && busy}
          onClick={confirm}
        >
          {hold ? `Hold ${quantityLabel} ${v.pieceOnly ? (count === 1 ? "piece" : "pieces") : "items"}` : "Done"}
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
    </div>
  );
}
