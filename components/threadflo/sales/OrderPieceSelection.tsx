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
  isHeldFulfilmentSelection,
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
      className={`sales-v2-fulfilment sales-v2-piece-task${hold ? " sales-v3-reserve" : ""}`}
      data-figma-node={
        hold
          ? review
            ? "2957:29073"
            : "2957:29013"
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
        context={context}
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
        {hold ? (
          <SearchInput
            value={query}
            onChange={setQuery}
            autoFocus={Boolean(initialSearch?.query)}
            placeholder="Search or scan piece"
            scanLabel="Scan piece label"
            onScan={() => setScanning(true)}
          />
        ) : (
          <div className="sales-v2-piece-context">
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
        )}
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
          {v.pieceOnly ? (hold ? "" : later ? " open pieces" : " pieces") : ""}{" "}
          selected
        </h2>
        {!hold && (
          <p className="sales-v2-piece-caption">
            {later
              ? `${v.invoiced} already invoiced · ${v.handed === null ? "handover not verified" : `${v.handed} handed over`}`
              : heldInvoice
                ? `The ${quantityWord(count)} exact held pieces remain reserved until invoice issue.`
                : state.preference === "together"
                  ? "All ready and matched · no earlier invoices."
                  : "Customer allows separate delivery."}
          </p>
        )}
        <div className="sales-v2-piece-list">
          {hold
            ? visibleRows.map((p) => (
                <div key={p.id}>
                  <ExactPieceSelectionRow
                    key={p.id}
                    selected={Boolean(selected[p.id])}
                    disabled={locked}
                    title={p.barcode || "Original lot"}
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
                    description={sourceDescription(p)}
                    status=""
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
        {!hold && (
          <small>
            {later
              ? "Never allocate the same advance twice."
              : heldInvoice
                ? `The ${quantityWord(v.remaining - count)} custom pieces are not invoiced yet.`
                : "Recheck exact stock, HSN/GST and price at issue."}
          </small>
        )}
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
