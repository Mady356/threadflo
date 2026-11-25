"use client";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import {
  paymentAllocation,
  visitTotals,
  type SalesVisit,
} from "@/lib/threadflo/sales-visit";
import { groupCartLines, checkoutItemTotals } from "@/lib/threadflo/sales-cart";
import { creditSourceLabel } from "@/lib/threadflo/sales-store-credit";
import { number } from "@/lib/threadflo/voucher-config";
import { Button, Sheet, money } from "../ui";
import {
  creditUsedOn,
  loadCheckoutCredit,
  StoreCreditUnavailable,
  type CreditCheckoutState,
} from "./CheckoutCredit";
import "./store-credit.css";

/** SC13/22 review uses the existing issue command callback. This read-only
 * preflight cannot consume credit or turn a credit into another receipt. */
export function StoreCreditInvoiceReview({
  visit,
  location,
  creditState,
  busy,
  needsTaxReview,
  onClose,
  onConfirm,
}: {
  visit: SalesVisit;
  location: string;
  creditState: CreditCheckoutState;
  busy: boolean;
  needsTaxReview: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const auth = useAuth(),
    [checking, setChecking] = useState(false),
    [error, setError] = useState(""),
    [unavailable, setUnavailable] = useState<{
      available: number;
      usedOn: string;
    } | null>(null);
  const total = visitTotals(visit),
    items = checkoutItemTotals(visit),
    applied = (visit.credits || []).reduce((sum, c) => sum + c.amount, 0),
    groups = groupCartLines(visit.document.lines),
    selected = creditState.grants.filter((g) =>
      visit.credits?.some((c) => c.id === g.id && c.kind === g.kind),
    ),
    references = [...new Set(selected.map(creditSourceLabel))].join(", "),
    customer = String(visit.document.h.customer_name || "Customer"),
    originalScope = `${visit.document.h.company_entity_id}:${visit.document.h.party}`;
  const scopeRef = useRef(originalScope),
    active = useRef(true);
  scopeRef.current = originalScope;
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  let allocation: ReturnType<typeof paymentAllocation> | undefined;
  try {
    allocation = paymentAllocation(
      visit.payments,
      Math.max(0, total.net - applied),
    );
  } catch {}
  const approval = Boolean(
      allocation?.remaining &&
        (!visit.document.h.party ||
          !["owner", "admin", "manager"].includes(auth.user?.role || "")),
    ),
    unresolved = visit.document.lines.some(
      (l) => !l.serviceOnly && l.pid && !l.stockId,
    ),
    pricePending = visit.document.lines.some((l) => l.priceKnown === false),
    disabled =
      busy ||
      checking ||
      !allocation ||
      needsTaxReview ||
      approval ||
      !location ||
      unresolved ||
      pricePending ||
      creditState.loading ||
      Boolean(creditState.error) ||
      creditState.customer !== String(visit.document.h.party || "") ||
      creditState.entity !== String(visit.document.h.company_entity_id || "");
  async function confirm() {
    if (disabled) return;
    setChecking(true);
    setError("");
    try {
      const fresh = await loadCheckoutCredit(
        creditState.entity,
        creditState.customer,
      );
      const changed = (visit.credits || []).some((c) => {
        const grant = fresh.find((g) => g.id === c.id && g.kind === c.kind);
        return (
          !grant ||
          Math.round(c.amount * 100) > Math.round(grant.remaining * 100)
        );
      });
      if (!active.current || scopeRef.current !== originalScope) return;
      if (changed) {
        const usedOn = await creditUsedOn(
          creditState.entity,
          creditState.customer,
          selected,
        );
        if (active.current && scopeRef.current === originalScope)
          setUnavailable({
            available:
              fresh.reduce((sum, c) => sum + Math.round(c.remaining * 100), 0) /
              100,
            usedOn,
          });
        return;
      }
      onConfirm();
    } catch (reason) {
      setError(
        (reason as Error).message ||
          "Could not verify store credit. No invoice has been issued.",
      );
    } finally {
      setChecking(false);
    }
  }
  if (unavailable)
    return (
      <StoreCreditUnavailable
        customer={customer}
        references={references}
        available={unavailable.available}
        usedOn={unavailable.usedOn}
        onClose={onClose}
      />
    );
  return (
    <div
      className={`tf-store-credit-sheet tf-store-credit-review${applied > 0 ? " tf-store-credit-review-applied" : ""}${error ? " tf-store-credit-sheet-error" : ""}`}
      data-figma-node={applied > 0 ? "2527:12581" : "2529:12785"}
    >
      <Sheet title="Review invoice" paused={busy || checking} onClose={onClose}>
        <section className="tf-credit-review-card">
          <div className="tf-credit-review-items">
            {groups.map((lines) => (
              <div key={lines[0].id}>
                <span>
                  {lines[0].name}
                  {[
                    lines[0].requestedColour || lines[0].pieceColour,
                    lines[0].requestedSize || lines[0].pieceSize,
                  ].filter(Boolean).length
                    ? ` · ${[lines[0].requestedColour || lines[0].pieceColour, lines[0].requestedSize || lines[0].pieceSize].filter(Boolean).join(" / ")}`
                    : lines[0].variant
                      ? ` · ${lines[0].variant}`
                      : ""}
                  {lines.reduce((sum, l) => sum + number(l.qty), 0) > 1
                    ? ` · ${lines.reduce((sum, l) => sum + number(l.qty), 0)} pcs`
                    : ""}
                </span>
                <strong>
                  {money(
                    lines.reduce(
                      (sum, line) =>
                        sum +
                        (items.lines.find((item) => item.id === line.id)
                          ?.amount ?? 0),
                      0,
                    ),
                  )}
                </strong>
              </div>
            ))}
          </div>
          {applied > 0 ? (
            <div className="tf-credit-review-credit">
              <span>Store credit{references ? ` · ${references}` : ""}</span>
              <strong>−{money(applied)}</strong>
            </div>
          ) : null}
          {allocation?.allocations.length ? (
            allocation.allocations.map((p) => (
              <div className="tf-credit-review-payment" key={p.id}>
                <span>
                  {p.mode === "Bank transfer" ? "Bank" : p.mode} received
                </span>
                <strong>{money(p.amount)}</strong>
              </div>
            ))
          ) : (
            <div className="tf-credit-review-payment">
              <span>No money received</span>
              <strong>{money(0)}</strong>
            </div>
          )}
          <div className="tf-credit-review-outstanding">
            <strong>Outstanding</strong>
            <strong>{money(allocation?.remaining ?? total.net)}</strong>
          </div>
          {allocation?.allocations.some((p) => p.change > 0) ? (
            <div className="tf-credit-review-payment">
              <span>Cash change</span>
              <strong>
                {money(
                  allocation.allocations.reduce((sum, p) => sum + p.change, 0),
                )}
              </strong>
            </div>
          ) : null}
        </section>
        {error ? (
          <p className="tf-credit-review-error" role="alert">
            {error}
          </p>
        ) : null}
        <Button
          variant="primary"
          disabled={disabled}
          onClick={() => void confirm()}
        >
          {busy
            ? "Issuing invoice…"
            : checking
              ? "Checking credit…"
              : "Issue invoice"}
        </Button>
        <small className="tf-credit-sheet-caption">
          {applied > 0
            ? "Credit balance updates when the invoice is issued."
            : `${customer.trim().split(/\s+/)[0]}’s store credit remains available.`}
        </small>
      </Sheet>
    </div>
  );
}
