"use client";
import { variantLabel } from "@/lib/threadflo/sales-variant";
import { useMemo } from "react";
import { Sheet, Button, IconButton, TertiaryAction, Photo, money } from "../ui";
import { visitTotals, type SalesVisit } from "@/lib/threadflo/sales-visit";
import { number, type VoucherLine } from "@/lib/threadflo/voucher-config";
import { groupCartLines } from "@/lib/threadflo/sales-cart";

/** One presentation of the persisted SalesVisit, not an independent cart. */
export function SalesCartSheet({
  visit,
  busy,
  update,
  onClose,
  onCheckout,
  onOrder,
  onCustom,
  onPiece,
}: {
  visit: SalesVisit;
  busy: boolean;
  update: (fn: (v: SalesVisit) => void) => void;
  onClose: () => void;
  onCheckout: () => void;
  onOrder: () => void;
  onCustom: () => void;
  onPiece: (id: string) => void;
}) {
  const totals = visitTotals(visit);
  const groups = useMemo(
    () => groupCartLines(visit.document.lines, false),
    [visit.document.lines],
  );
  const quantity = visit.document.lines.reduce((n, l) => n + number(l.qty), 0);
  function change(lines: VoucherLine[], delta: number) {
    update((v) => {
      const last = v.document.lines.find(
        (l) => l.id === lines[lines.length - 1].id,
      );
      if (!last) return;
      if (delta < 0) {
        if (number(last.qty) <= 1)
          v.document.lines = v.document.lines.filter((l) => l.id !== last.id);
        else last.qty = number(last.qty) - 1;
      } else if (last.pieceSerialized || last.stockId) {
        // Preserve the selected physical piece. Additional quantity needs another
        // deliberate exact-piece selection; it never duplicates that barcode.
        const next: VoucherLine = { ...last, id: crypto.randomUUID(), qty: 1 };
        delete next.stockId;
        delete next.stockBarcode;
        delete next.stockRevision;
        delete next.pieceSerialized;
        v.document.lines.push(next);
      } else last.qty = number(last.qty) + 1;
    });
  }
  return (
    <div
      className={`sales-v2-cart${groups.length > 1 ? " sales-v2-cart-multiple" : ""}`}
    >
      <Sheet
        title="Cart"
        onClose={onClose}
        paused={busy}
        headerAction={
          <>
            <span className="sales-v2-cart-count">
              {quantity} {quantity === 1 ? "piece" : "pieces"}
            </span>
            <IconButton
              icon="return-close"
              label="Close cart"
              onClick={onClose}
              disabled={busy}
            />
          </>
        }
      >
        <div className="sales-v2-cart-lines">
          {!groups.length ? (
            <p>Your cart is empty.</p>
          ) : (
            groups.map((lines) => {
              const line = lines[0],
                qty = lines.reduce((n, l) => n + number(l.qty), 0),
                amount = lines.reduce(
                  (n, l) =>
                    n + (totals.lines.find((t) => t.id === l.id)?.amount || 0),
                  0,
                );
              return (
                <article className="sales-v2-cart-line" key={line.id}>
                  <Photo src={line.photo} />
                  <div>
                    <strong>{line.name}</strong>
                    <small>
                      {[
                        line.pieceColour
                          ? [line.pieceColour, line.pieceSize]
                              .filter(Boolean)
                              .join(" / ")
                          : variantLabel(line.variant),
                        line.code,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                    <div className="sales-v2-cart-quantity">
                      <span>
                        {lines.some((l) => l.priceKnown === false)
                          ? "Price pending"
                          : money(amount)}
                      </span>
                      <IconButton
                        icon="minus"
                        label={`Decrease ${line.name}`}
                        disabled={busy}
                        onClick={() => change(lines, -1)}
                      />
                      <output aria-label={`Cart quantity ${line.name}`}>
                        {qty}
                      </output>
                      <IconButton
                        icon="plus"
                        label={`Increase ${line.name}`}
                        disabled={busy}
                        onClick={() => change(lines, 1)}
                      />
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
        <TertiaryAction
          className="sales-v2-add-custom"
          disabled={busy}
          onClick={onCustom}
        >
          Add custom item
        </TertiaryAction>
        <Button
          variant="navigation"
          className="sales-v2-order-alternate"
          disabled={busy || !quantity}
          onClick={onOrder}
        >
          Not taking it today? Save as Sales Order ›
        </Button>
        <div className="sales-v2-subtotal">
          <span>Subtotal</span>
          <strong>
            {visit.document.lines.some((l) => l.priceKnown === false)
              ? "Price pending"
              : money(totals.net)}
          </strong>
        </div>
        <Button
          variant="primary"
          disabled={busy || !quantity}
          onClick={onCheckout}
        >
          Go to checkout
        </Button>
      </Sheet>
    </div>
  );
}
