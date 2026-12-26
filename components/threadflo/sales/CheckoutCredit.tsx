"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FullScreenTask } from "../FullScreenTask";
import { Button, Sheet, money } from "../ui";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import {
  creditSourceLabel,
  loadStoreCreditHistory,
  readCreditGrants,
  selectStoreCredit,
  type CreditGrant,
} from "@/lib/threadflo/sales-store-credit";
import "./store-credit.css";

export type CreditCheckoutState = {
  entity: string;
  customer: string;
  available: number | null;
  applied: number;
  grants: CreditGrant[];
  loading: boolean;
  error: string;
  unavailable: boolean;
};
export async function loadCheckoutCredit(
  entity: string,
  customer: string,
  signal?: AbortSignal,
) {
  const response = await fetch(
    `/api/sales/credits?${new URLSearchParams({ entity, customer })}`,
    { cache: "no-store", signal },
  );
  const body: unknown = await response.json();
  if (!response.ok)
    throw Error("Customer credit is unavailable. No credit has been applied.");
  return readCreditGrants(body);
}
export async function creditUsedOn(
  entity: string,
  customer: string,
  original: CreditGrant[],
) {
  try {
    const history = await loadStoreCreditHistory({ entity, customer });
    const ids = new Set(original.map((g) => g.id));
    return [
      ...new Set(
        history.allocations
          .filter((a) => ids.has(a.grant_id))
          .map((a) => a.target_invoice)
          .filter((v): v is string => Boolean(v)),
      ),
    ].join(", ");
  } catch {
    return "";
  }
}
export function StoreCreditUnavailable({
  customer,
  references,
  total,
  requested,
  available,
  usedOn,
  onClose,
}: {
  customer: string;
  references: string;
  total: number;
  requested: number;
  available: number;
  usedOn: string;
  onClose: () => void;
}) {
  return (
    <FullScreenTask
      title="Checkout"
      context={customer}
      onBack={onClose}
      node="2959:31107"
      className="checkout-native-task"
      footer={
        <>
          <Button variant="primary" onClick={onClose}>
            Update payment
          </Button>
          <Button onClick={onClose}>Back</Button>
        </>
      }
    >
      <p className="order-fulfilment-status" role="status" data-attention>
        Store credit no longer available
      </p>
      <div className="tf-review-value">
        <span>Invoice total</span>
        <span>{money(total)}</span>
      </div>
      <div className="tf-review-value">
        <span>Store credit you chose</span>
        <span>{money(requested)}</span>
      </div>
      <div className="tf-review-value">
        <span>Store credit left now</span>
        <span>{money(available)}</span>
      </div>
      <p className="production-caption">
        The invoice is not issued yet. Choose another way to pay.
      </p>
      {usedOn && (
        <p className="production-caption">
          The credit has already been used on {usedOn}.
        </p>
      )}
      {references && <small className="production-caption">{references}</small>}
    </FullScreenTask>
  );
}
/** Native SC10–12 chooser. This edits draft allocations only. A chosen credit
 * can never rewrite a tender that staff already recorded as received. */
export function CheckoutCredit({
  visit,
  total,
  busy,
  update,
  onState,
  compact = false,
}: {
  visit: SalesVisit;
  total: number;
  busy: boolean;
  update: (fn: (v: SalesVisit) => void) => void;
  compact?: boolean;
  onState?: (state: CreditCheckoutState) => void;
}) {
  const [credits, setCredits] = useState<CreditGrant[]>([]),
    [error, setError] = useState(""),
    [sheet, setSheet] = useState(false),
    [amount, setAmount] = useState(""),
    [editingAmount, setEditingAmount] = useState(false),
    [loading, setLoading] = useState(false),
    [applying, setApplying] = useState(false),
    [unavailable, setUnavailable] = useState<{
      available: number;
      original: CreditGrant[];
      requested: number;
      usedOn: string;
    } | null>(null);
  const entity = String(visit.document.h.company_entity_id || ""),
    customer = String(visit.document.h.party || ""),
    name = String(visit.document.h.customer_name || "Customer"),
    excluded = Boolean(visit.exchange || visit.document.h.apply_return_credit),
    applied = (visit.credits || []).reduce((sum, c) => sum + c.amount, 0),
    scope = `${entity}:${customer}:${excluded}`;
  const scopeRef = useRef(scope),
    active = useRef(true),
    controller = useRef<AbortController | null>(null);
  scopeRef.current = scope;
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      controller.current?.abort();
    };
  }, []);
  const read = useCallback(async () => {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setError("");
    setLoading(true);
    try {
      const grants = await loadCheckoutCredit(entity, customer, request.signal);
      if (!request.signal.aborted) setCredits(grants);
      return grants;
    } catch (reason) {
      if (!request.signal.aborted)
        setError(
          (reason as Error).message || "Could not check customer credit.",
        );
      throw reason;
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }, [entity, customer]);
  useEffect(() => {
    setCredits([]);
    setError("");
    setSheet(false);
    setUnavailable(null);
    setLoading(false);
    if (customer && !excluded) void read().catch(() => {});
    return () => controller.current?.abort();
  }, [customer, excluded, read]);
  const available =
    credits.reduce((sum, c) => sum + Math.round(c.remaining * 100), 0) / 100;
  const state = useMemo<CreditCheckoutState>(
    () => ({
      entity,
      customer,
      available: loading || error ? null : available,
      applied,
      grants: credits,
      loading,
      error,
      unavailable: Boolean(unavailable),
    }),
    [
      entity,
      customer,
      available,
      applied,
      credits,
      loading,
      error,
      unavailable,
    ],
  );
  useEffect(() => {
    onState?.(state);
  }, [onState, state]);
  const requested = Number(amount.replaceAll(",", "")),
    valid =
      amount.trim() !== "" &&
      Number.isFinite(requested) &&
      requested >= 0 &&
      Math.abs(requested * 100 - Math.round(requested * 100)) < 1e-6 &&
      requested <= Math.min(total, available);
  if (!customer || excluded) return null;
  const references = credits
    .map(creditSourceLabel)
    .filter((v, i, all) => all.indexOf(v) === i)
    .join(", ");
  async function apply() {
    if (!valid || busy || applying || loading) return;
    const original = credits,
      atScope = scope;
    setApplying(true);
    try {
      const fresh = await read();
      if (!active.current || scopeRef.current !== atScope) return;
      const freshAvailable =
        fresh.reduce((sum, c) => sum + Math.round(c.remaining * 100), 0) / 100;
      if (requested > freshAvailable) {
        const usedOn = await creditUsedOn(entity, customer, original);
        if (active.current && scopeRef.current === atScope) {
          setSheet(false);
          setUnavailable({
            available: freshAvailable,
            original,
            requested,
            usedOn,
          });
        }
        return;
      }
      const selected = selectStoreCredit(fresh, requested, total);
      update((v) => {
        v.credits = selected;
      });
      setSheet(false);
    } catch {
      /* The retained checkout and all actual receipts stay unchanged. */
    } finally {
      setApplying(false);
    }
  }
  return (
    <>
      {loading && !sheet ? (
        <small className="tf-credit-read-status" role="status">
          Checking customer credit…
        </small>
      ) : null}
      {error ? (
        <div className="tf-credit-notice" role="status">
          {error}
          <Button
            disabled={busy || applying}
            onClick={() => void read().catch(() => {})}
          >
            Retry credit check
          </Button>
          {applied > 0 ? (
            <Button
              disabled={busy || applying}
              onClick={() =>
                update((v) => {
                  v.credits = [];
                })
              }
            >
              Remove draft credit
            </Button>
          ) : null}
        </div>
      ) : null}
      {available > 0 || applied > 0 ? (
        <button
          className={`tf-store-credit-entry${applied > 0 ? " tf-store-credit-entry-applied" : ""}`}
          disabled={busy || loading || applying || Boolean(error)}
          onClick={() => {
            setAmount(String(applied || Math.min(total, available)));
            setEditingAmount(false);
            setSheet(true);
          }}
        >
          {compact ? (
            <>
              <span>
                Store credit
                {applied > 0 && references
                  ? " · " +
                    credits
                      .filter((g) =>
                        visit.credits?.some(
                          (c) => c.kind === g.kind && c.id === g.id,
                        ),
                      )
                      .map(creditSourceLabel)
                      .join(", ")
                  : ""}
                <small>
                  {applied > 0
                    ? "Applied to this invoice"
                    : money(available) + " available"}
                </small>
              </span>
              <strong>{applied > 0 ? money(applied) : "Apply"} ›</strong>
            </>
          ) : (
            <>
              <span>
                {applied > 0 ? "Store credit applied" : "Store credit"}
              </span>
              <strong>
                {applied > 0
                  ? `−${money(applied)}`
                  : `${money(available)} available`}{" "}
                <span aria-hidden="true">›</span>
              </strong>
            </>
          )}
        </button>
      ) : null}
      {sheet ? (
        <div
          className={`tf-store-credit-sheet tf-store-credit-chooser${error ? " tf-store-credit-sheet-error" : ""}`}
          data-figma-node="2527:12467"
        >
          <Sheet
            title="Use store credit"
            paused={busy || applying}
            onClose={() => setSheet(false)}
          >
            <p className="tf-credit-chooser-source">
              {name}
              {references ? ` · ${references}` : ""}
            </p>
            <div className="tf-credit-chooser-available">
              <span>Available</span>
              <strong>{money(available)}</strong>
            </div>
            <label className="tf-credit-chooser-amount">
              <span>Apply to this invoice</span>
              <div>
                <span aria-hidden="true">₹</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={
                    !editingAmount && valid
                      ? new Intl.NumberFormat("en-IN", {
                          maximumFractionDigits: 2,
                        }).format(requested)
                      : amount
                  }
                  aria-label="Store credit amount"
                  disabled={busy || applying}
                  onFocus={() => setEditingAmount(true)}
                  onBlur={() => setEditingAmount(false)}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </div>
            </label>
            <div className="tf-credit-chooser-remaining">
              <span>Remaining payment</span>
              <strong>
                {money(Math.max(0, total - (valid ? requested : 0)))}
              </strong>
            </div>
            {error ? (
              <p className="tf-credit-chooser-error" role="alert">
                {error}
              </p>
            ) : null}
            <Button
              variant="primary"
              disabled={busy || applying || loading || !valid}
              onClick={() => void apply()}
            >
              {applying ? "Checking credit…" : "Apply to checkout"}
            </Button>
            <small className="tf-credit-sheet-caption">
              Store credit is used when the invoice is issued.
            </small>
          </Sheet>
        </div>
      ) : null}
      {unavailable ? (
        <StoreCreditUnavailable
          customer={name}
          references={unavailable.original.map(creditSourceLabel).join(", ")}
          total={total}
          requested={unavailable.requested}
          available={unavailable.available}
          usedOn={unavailable.usedOn}
          onClose={() => setUnavailable(null)}
        />
      ) : null}
    </>
  );
}
