"use client";
import { useEffect, useState } from "react";
import { TaskHeader, Button, SearchInput, money } from "../ui";
import { ExactPieceSelectionRow } from "./ExactPieceSelectionRow";
import { readFulfilmentSource } from "@/lib/threadflo/sales-fulfilment-source";
import {
  remainingConflictSelection,
  recheckOriginalConflictStock,
  type FulfilmentConflictPiece,
} from "@/lib/threadflo/sales-fulfilment-conflict";
import type { SalesOrderFulfilmentState } from "@/lib/threadflo/sales-fulfilment";
import type { FulfilmentSelection } from "@/lib/threadflo/sales-fulfilment-selection";
export type ConflictRecoveryView = {
  query?: string;
  scan?: boolean;
  review?: boolean;
};
/** F28/F29 are mounted only after the original first attempt is known not
 * applied. Ambiguous commits stay in their original operation recovery UI. */
export function FulfilmentStockConflict({
  entity,
  orderId,
  expectedRevision,
  original,
  mode,
  orderReference,
  back,
  resume,
  hold: holdNow,
}: {
  entity: string;
  orderId: string;
  expectedRevision: number;
  original: FulfilmentConflictPiece[];
  mode: "reserve" | "invoice";
  orderReference?: string;
  back: () => void;
  resume: (
    state: SalesOrderFulfilmentState,
    selection: FulfilmentSelection,
    view?: ConflictRecoveryView,
  ) => void;
  /** Hold the pieces that are still available, without reopening the list. */
  hold?: (
    state: SalesOrderFulfilmentState,
    selection: FulfilmentSelection,
  ) => void;
}) {
  const [state, setState] = useState<SalesOrderFulfilmentState | null>(null),
    [originalStockVerified, setOriginalStockVerified] = useState(false),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0),
    [loading, setLoading] = useState(true);
  const originalKey = JSON.stringify(original);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setState(null);
    setOriginalStockVerified(false);
    setError("");
    void (async () => {
      try {
        const r = await fetch(
            `/api/sales/fulfilment?${new URLSearchParams({ entity, order: orderId })}`,
            { cache: "no-store", signal: abort.signal },
          ),
          b = await r.json();
        if (!r.ok)
          throw Error(b.error || "Original stock could not be rechecked.");
        const fresh = readFulfilmentSource(b, orderId, entity);
        const checked = await recheckOriginalConflictStock(
          fresh,
          JSON.parse(originalKey),
          expectedRevision,
          { signal: abort.signal },
        );
        if (!abort.signal.aborted) {
          setState(checked.state);
          setOriginalStockVerified(checked.originalStockVerified);
        }
      } catch (e) {
        if (!abort.signal.aborted)
          setError(
            e instanceof Error ? e.message : "Stock recheck unavailable.",
          );
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    })();
    return () => abort.abort();
  }, [entity, orderId, attempt, expectedRevision, originalKey]);
  const selection = state
      ? remainingConflictSelection(
          state,
          original,
          expectedRevision,
          originalStockVerified,
        )
      : {},
    verified = Boolean(
      state &&
      (!state.hasMore || originalStockVerified) &&
      !state.reservationReviewRequired &&
      state.order.revision === expectedRevision &&
      state.order.status === "open",
    ),
    valid = Object.values(selection).reduce((n, p) => n + p.quantity, 0),
    quantity = original.reduce((n, p) => n + p.quantity, 0),
    pcs = original.every((p) =>
      ["pc", "pcs", "piece", "pieces"].includes(p.unit.toLowerCase()),
    ),
    label = (n: number) =>
      pcs ? `${n}` : `${n} ${original[0]?.unit || "units"}`,
    unavailable = original.filter((p) => !selection[p.id]),
    hold = mode === "reserve",
    groups = hold
      ? original.map((p) => [p])
      : [...new Set(original.map((p) => p.lineId))].map((id) =>
          original.filter((p) => p.lineId === id),
        ),
    unreceived =
      state?.order.lines.filter(
        (l) =>
          l.kind === "custom" &&
          l.quantity > l.invoiced + l.cancelled &&
          !original.some((p) => p.lineId === l.id),
      ) || [];
  if (hold) {
    const openSelection = (view: ConflictRecoveryView) => {
      if (state && verified && !loading) resume(state, selection, view);
    };
    return (
      <section
        className="sales-v2-fulfilment sales-v2-piece-task sales-v3-exact sales-v2-stock-conflict sales-v3-reserve sales-v3-reservation-conflict"
        data-figma-node="2957:29760"
      >
        <TaskHeader
          title="Select pieces to hold"
          context={state?.order.reference || orderReference}
          onBack={back}
          backIcon="invoice-wholesale"
        />
        <div className="sales-v2-piece-scroll">
          {error && (
            <div role="alert" className="sales-v2-warning">
              {error}
              <Button onClick={() => setAttempt((n) => n + 1)}>
                Retry stock recheck
              </Button>
            </div>
          )}
          {loading ? (
            <p role="status">
              Checking the current eligible stock. No new operation is
              submitted.
            </p>
          ) : !verified ? (
            <h2>Current availability unverified</h2>
          ) : (
            <p className="sales-v3-conflict-status" role="status" data-attention>
              {unavailable.length === 1
                ? "One piece is no longer available"
                : unavailable.length
                  ? `${unavailable.length} selected stock records changed`
                  : "Original selection rechecked"}
            </p>
          )}
          <div className="sales-v2-piece-list">
            {original.map((piece) => {
              const eligible =
                !loading && verified && Boolean(selection[piece.id]);
              return (
                <ExactPieceSelectionRow
                  key={piece.id}
                  disabled
                  selected={eligible}
                  conflict={verified && !eligible}
                  title={piece.barcode || piece.name}
                  amount={
                    eligible && piece.rate !== null
                      ? money(piece.quantity * piece.rate)
                      : ""
                  }
                  description={
                    eligible
                      ? [
                          piece.name,
                          [piece.colour, piece.size].filter(Boolean).join(" "),
                          piece.location,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : verified
                        ? "No longer available · choose another"
                        : "Availability unverified"
                  }
                  status=""
                  onClick={() => {}}
                />
              );
            })}
          </div>
          {verified && (
            <SearchInput
              value=""
              onChange={(query) => openSelection({ query })}
              placeholder="Search available pieces"
              scanLabel="Scan piece label"
              onScan={() => openSelection({ scan: true })}
            />
          )}
          <p className="sales-v2-piece-safety">
            {verified && unavailable.length === 1
              ? "Nothing was held. Choose another piece."
              : "Nothing was held. Choose the pieces again."}
          </p>
        </div>
        <footer className="sales-v2-fulfilment-footer sales-v2-piece-footer">
          <Button
            variant="primary"
            disabled={loading || !verified || valid <= 0}
            onClick={() =>
              holdNow && state && verified && !loading
                ? holdNow(state, selection)
                : openSelection({ review: true })
            }
          >
            {holdNow
              ? pcs && valid > 0 && verified && !loading
                ? `Hold ${valid} ${valid === 1 ? "piece" : "pieces"}`
                : "Hold pieces"
              : "Choose pieces"}
          </Button>
          <Button variant="secondary" onClick={back}>
            Back
          </Button>
        </footer>
      </section>
    );
  }
  return (
    <section
      className="sales-v2-fulfilment sales-v2-piece-task sales-v2-stock-conflict"
      data-figma-node="2470:9591"
    >
      <TaskHeader
        title="Stock changed before issue"
        onBack={back}
        backIcon="invoice-wholesale"
      />
      <div className="sales-v2-piece-scroll">
        <div className="sales-v2-piece-context">
          <strong>
            {state
              ? `${state.order.reference} · ${state.order.customer.name}`
              : "Rechecking original Sales Order…"}
          </strong>
          <small>Invoice blocked · no SI created</small>
        </div>
        <h2>
          {label(quantity)} {pcs ? "pieces were" : "units were"} requested for
          invoice
        </h2>
        <p className="sales-v2-piece-caption">
          Final inventory validation changed.
        </p>
        {error ? (
          <p className="sales-v2-warning" role="alert">
            {error}
            <Button onClick={() => setAttempt((n) => n + 1)}>
              Retry stock recheck
            </Button>
          </p>
        ) : null}
        {loading ? (
          <p role="status">
            Checking the current eligible stock. No new operation is submitted.
          </p>
        ) : null}
        <div className="sales-v2-piece-list">
          {groups.map((group) => {
            const first = group[0],
              q = group.reduce((n, p) => n + p.quantity, 0),
              bad = group.some((p) => !selection[p.id]),
              price = group.every((p) => p.rate !== null)
                ? group.reduce((n, p) => n + p.quantity * p.rate!, 0)
                : null;
            return (
              <ExactPieceSelectionRow
                key={first.id}
                selected={!loading && verified && !bad}
                conflict={!loading && verified && bad}
                disabled
                title={`${first.name} · ${q} ${first.unit}`}
                amount={price === null ? "Price retained" : money(price)}
                description={group
                  .map((p) => p.barcode || "Original lot")
                  .join(" / ")}
                status={
                  loading
                    ? "Rechecking eligible stock"
                    : !verified
                      ? "Availability not verified"
                      : bad
                        ? `${group.filter((p) => !selection[p.id]).length} piece${group.filter((p) => !selection[p.id]).length === 1 ? "" : "s"} failed final check`
                        : "Available"
                }
                onClick={() => undefined}
              />
            );
          })}
          {unreceived.map((l) => (
            <ExactPieceSelectionRow
              key={l.id}
              selected={false}
              unavailable
              disabled
              title={`${l.name} · ${l.quantity - l.invoiced - l.cancelled} ${l.unit}`}
              amount={money(
                l.estimatedRate * (l.quantity - l.invoiced - l.cancelled),
              )}
              description={
                l.fulfilment === "Make"
                  ? "Production not received"
                  : "Purchase not received"
              }
              status="Still ineligible"
              onClick={() => undefined}
            />
          ))}
        </div>
        <aside className="sales-v2-piece-safety">
          The invoice has not been issued. Preserve item selection, advance
          allocation and pricing while the user resolves stock.
        </aside>
        {state?.hasMore && !originalStockVerified ? (
          <p role="status">
            The available stock page is incomplete. Do not infer that an unseen
            piece is unavailable.
          </p>
        ) : null}
      </div>
      <footer className="sales-v2-fulfilment-footer sales-v2-piece-footer">
        <strong>Invoice not issued · no stock deducted</strong>
        <Button
          variant="primary"
          disabled={loading || !state || !verified}
          onClick={() => state && resume(state, selection)}
        >
          Recheck eligible pieces
        </Button>
        <small>Never retry by issuing a duplicate invoice.</small>
      </footer>
    </section>
  );
}
