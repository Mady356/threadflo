"use client";
import { useEffect, useState } from "react";
import { Button, Sheet, money } from "../ui";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
type Credit = {
  id: string;
  kind: "return" | "adjustment";
  remaining: number;
  reference: string;
};
export function CheckoutCredit({
  visit,
  total,
  busy,
  update,
}: {
  visit: SalesVisit;
  total: number;
  busy: boolean;
  update: (fn: (v: SalesVisit) => void) => void;
}) {
  const [credits, setCredits] = useState<Credit[]>([]),
    [error, setError] = useState(""),
    [sheet, setSheet] = useState(false),
    [amount, setAmount] = useState(""),
    [attempt, setAttempt] = useState(0),
    [loading, setLoading] = useState(false);
  const entity = String(visit.document.h.company_entity_id || ""),
    customer = String(visit.document.h.party || "");
  useEffect(() => {
    setCredits([]);
    setError("");
    if (!customer || visit.exchange || visit.document.h.apply_return_credit)
      return;
    const controller = new AbortController();
    setLoading(true);
    void fetch(
      `/api/sales/credits?${new URLSearchParams({ entity, customer })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Could not check customer credit.");
        if (!controller.signal.aborted) setCredits(body.credits);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [
    entity,
    customer,
    visit.exchange,
    visit.document.h.apply_return_credit,
    attempt,
  ]);
  const available = credits.reduce((n, c) => n + Number(c.remaining), 0),
    applied = (visit.credits || []).reduce((n, c) => n + c.amount, 0),
    requested = Number(amount),
    valid =
      amount.trim() !== "" &&
      Number.isFinite(requested) &&
      requested >= 0 &&
      Math.abs(requested * 100 - Math.round(requested * 100)) < 1e-6 &&
      requested <= Math.min(total, available);
  if (!customer || visit.exchange || visit.document.h.apply_return_credit)
    return null;
  function apply() {
    if (!valid) return;
    let remaining = requested;
    const selected: NonNullable<SalesVisit["credits"]> = [];
    for (const source of credits) {
      const value = Math.min(remaining, Number(source.remaining));
      if (value > 0)
        selected.push({ id: source.id, kind: source.kind, amount: value });
      remaining = Math.round((remaining - value) * 100) / 100;
    }
    update((v) => {
      v.credits = selected;
      if (
        v.payments.length === 1 &&
        Math.abs(v.payments[0].amount - (total - applied)) < 0.001
      )
        v.payments[0].amount = Math.max(0, total - requested);
    });
    setSheet(false);
  }
  return (
    <>
      {loading ? <small role="status">Checking customer credit…</small> : null}
      {error ? (
        <div className="sales-v2-warning" role="status">
          {error}
          <Button disabled={busy} onClick={() => setAttempt((n) => n + 1)}>
            Retry credit check
          </Button>
          {applied ? (
            <Button
              disabled={busy}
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
          className="sales-v2-credit-entry"
          disabled={busy || loading || Boolean(error)}
          onClick={() => {
            setAmount(String(applied || Math.min(total, available)));
            setSheet(true);
          }}
        >
          <span>Store credit</span>
          <strong>
            {applied
              ? `${money(applied)} applied`
              : `${money(available)} available`}{" "}
            ›
          </strong>
        </button>
      ) : null}
      {sheet ? (
        <div className="sales-v2-credit-sheet" data-figma-node="2527:12467">
          <Sheet title="Use store credit" onClose={() => setSheet(false)}>
            <small>
              {String(visit.document.h.customer_name || "Customer")} ·{" "}
              {credits
                .map((c) => c.reference)
                .filter(Boolean)
                .join(", ")}
            </small>
            <div className="sales-v2-inline-row">
              <span>Available</span>
              <strong>{money(available)}</strong>
            </div>
            <label>
              <span>Apply to this invoice</span>
              <input
                type="number"
                inputMode="decimal"
                min="0"
                max={Math.min(total, available)}
                step="0.01"
                value={amount}
                aria-label="Store credit amount"
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            <div className="sales-v2-inline-row">
              <span>Remaining payment</span>
              <strong>
                {money(Math.max(0, total - (valid ? requested : 0)))}
              </strong>
            </div>
            <Button variant="primary" disabled={busy || !valid} onClick={apply}>
              Apply to checkout
            </Button>
            <small>Credit is used only when the invoice is issued.</small>
          </Sheet>
        </div>
      ) : null}
    </>
  );
}
