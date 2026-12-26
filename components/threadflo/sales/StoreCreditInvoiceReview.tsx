"use client";
import { variantLabel } from "@/lib/threadflo/sales-variant";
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
import { FullScreenTask } from "../FullScreenTask";
import { Button, RecordIdentity, money } from "../ui";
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
        total={total.net}
        requested={applied}
        available={unavailable.available}
        usedOn={unavailable.usedOn}
        onClose={onClose}
      />
    );
  return (
    <FullScreenTask
      title="Review invoice"
      context={customer + " · Retail"}
      onBack={onClose}
      locked={busy || checking}
      className="checkout-native-task"
      node={applied ? "2959:31014" : "2529:12785"}
      footer={
        <>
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
          <Button disabled={busy || checking} onClick={onClose}>
            Back
          </Button>
        </>
      }
    >
      {groups.map((lines) => {
        const line = lines[0],
          quantity = lines.reduce((sum, item) => sum + number(item.qty), 0);
        const variant =
          [
            line.requestedColour || line.pieceColour,
            line.requestedSize || line.pieceSize,
          ]
            .filter(Boolean)
            .join(" / ") || variantLabel(line.variant);
        const amount = lines.reduce(
          (sum, line) =>
            sum +
            (items.lines.find((item) => item.id === line.id)?.amount ?? 0),
          0,
        );
        return (
          <div key={line.id} className="tf-directory-row">
            <RecordIdentity
              name={line.name}
              detail={[variant, quantity + (quantity === 1 ? " pc" : " pcs")]
                .filter(Boolean)
                .join(" · ")}
            />
            <span>{money(amount)}</span>
          </div>
        );
      })}
      <div className="tf-review-value">
        <span>Invoice total</span>
        <span>{money(total.net)}</span>
      </div>
      {applied > 0 && (
        <div className="tf-review-value">
          <span>Store credit{references && " · " + references}</span>
          <span>{money(applied)}</span>
        </div>
      )}
      {allocation?.allocations.length ? (
        allocation.allocations.map((p) => (
          <div className="tf-review-value" key={p.id}>
            <span>{p.mode === "Bank transfer" ? "Bank" : p.mode} received</span>
            <span>{money(p.amount)}</span>
          </div>
        ))
      ) : (
        <div className="tf-review-value">
          <span>No money received</span>
          <span>{money(0)}</span>
        </div>
      )}
      {allocation?.allocations.some((p) => p.change > 0) && (
        <div className="tf-review-value">
          <span>Cash change</span>
          <span>
            {money(
              allocation.allocations.reduce((sum, p) => sum + p.change, 0),
            )}
          </span>
        </div>
      )}
      <div className="tf-review-value">
        <span>Outstanding</span>
        <span>{money(allocation?.remaining ?? total.net)}</span>
      </div>
      <p className="production-caption">
        {applied > 0
          ? "Store credit is used when the invoice is issued."
          : customer + "’s store credit remains available."}
      </p>
      {error && <p role="alert">{error}</p>}
    </FullScreenTask>
  );
}
