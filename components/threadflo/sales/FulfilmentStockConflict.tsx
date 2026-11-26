"use client";
import { useEffect, useState } from "react";
import { TaskHeader, Button, money } from "../ui";
import { ExactPieceSelectionRow } from "./ExactPieceSelectionRow";
import { readFulfilmentSource } from "@/lib/threadflo/sales-fulfilment-source";
import {
  remainingConflictSelection,
  recheckOriginalConflictStock,
  type FulfilmentConflictPiece,
} from "@/lib/threadflo/sales-fulfilment-conflict";
import type { SalesOrderFulfilmentState } from "@/lib/threadflo/sales-fulfilment";
import type { FulfilmentSelection } from "@/lib/threadflo/sales-fulfilment-selection";
/** F28/F29 are mounted only after the original first attempt is known not
 * applied. Ambiguous commits stay in their original operation recovery UI. */
export function FulfilmentStockConflict({
  entity,
  orderId,
  expectedRevision,
  original,
  mode,
  back,
  resume,
}: {
  entity: string;
  orderId: string;
  expectedRevision: number;
  original: FulfilmentConflictPiece[];
  mode: "reserve" | "invoice";
  back: () => void;
  resume: (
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
  return (
    <section
      className="sales-v2-fulfilment sales-v2-piece-task sales-v2-stock-conflict"
      data-figma-node={hold ? "2470:9553" : "2470:9591"}
    >
      <TaskHeader
        title={
          hold ? "Piece no longer available" : "Stock changed before issue"
        }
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
          <small>
            {hold
              ? "Reservation conflict · no stock moved"
              : "Invoice blocked · no SI created"}
          </small>
        </div>
        <h2>
          {hold
            ? loading
              ? "Rechecking selected pieces…"
              : verified
                ? `${label(valid)} of ${label(quantity)} eligible ${pcs ? "pieces " : ""}remain`
                : "Current availability unverified"
            : `${label(quantity)} ${pcs ? "pieces were" : "units were"} requested for invoice`}
        </h2>
        <p className="sales-v2-piece-caption">
          {hold
            ? "Another operation changed a selected piece."
            : "Final inventory validation changed."}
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
                title={
                  hold
                    ? `${first.name} · ${first.barcode || "Original lot"}`
                    : `${first.name} · ${q} ${first.unit}`
                }
                amount={price === null ? "Price retained" : money(price)}
                description={
                  hold
                    ? [
                        [first.colour, first.size].filter(Boolean).join(" "),
                        first.location,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : group.map((p) => p.barcode || "Original lot").join(" / ")
                }
                status={
                  loading
                    ? "Rechecking eligible stock"
                    : !verified
                      ? "Availability not verified"
                      : bad
                        ? hold
                          ? "Unavailable · choose replacement"
                          : `${group.filter((p) => !selection[p.id]).length} piece${group.filter((p) => !selection[p.id]).length === 1 ? "" : "s"} failed final check`
                        : "Available"
                }
                onClick={() => undefined}
              />
            );
          })}
          {!hold
            ? unreceived.map((l) => (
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
              ))
            : null}
        </div>
        <aside className="sales-v2-piece-safety">
          {hold
            ? !verified
              ? "No reservation was committed by the failed request. Recheck the original pieces before choosing a replacement."
              : unavailable.length
                ? `${unavailable.map((p) => p.barcode || "Original lot").join(" / ")} cannot be held. No reservation was committed; select an eligible replacement.`
                : "No reservation was committed. Review the current eligible selection before trying again."
            : "The invoice has not been issued. Preserve item selection, advance allocation and pricing while the user resolves stock."}
        </aside>
        {state?.hasMore && !originalStockVerified ? (
          <p role="status">
            The available stock page is incomplete. Do not infer that an unseen
            piece is unavailable.
          </p>
        ) : null}
      </div>
      <footer className="sales-v2-fulfilment-footer sales-v2-piece-footer">
        <strong>
          {hold
            ? loading
              ? "Checking original selection…"
              : verified
                ? `${label(valid)} valid · ${label(quantity - valid)} needs replacement`
                : "Availability not verified"
            : "Invoice not issued · no stock deducted"}
        </strong>
        <Button
          variant="primary"
          disabled={loading || !state || !verified}
          onClick={() => state && resume(state, selection)}
        >
          {hold ? "Choose replacement piece" : "Recheck eligible pieces"}
        </Button>
        <small>
          {hold
            ? `${state?.order.reference || "Original Sales Order"} remains intact; do not double-reserve.`
            : "Never retry by issuing a duplicate invoice."}
        </small>
      </footer>
    </section>
  );
}
