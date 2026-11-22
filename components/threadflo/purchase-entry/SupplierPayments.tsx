"use client";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { money, Sheet } from "../ui";
type Payment = {
  id: string;
  amount: number;
  mode: string;
  accounting_date: string;
  status: string;
  error: string | null;
};
type State = {
  provider?: string;
  invoice: string;
  invoiceDate: string;
  balance: number;
  paid: number;
  credit: number;
  appliedAdvance?:number;reservedAdvance?:number;
  payments: Payment[];
  returns: {
    id: string;
    total_amount: number;
    status: string;
    error: string | null;
  }[];
};
type Attempt = {
  purchaseId: string;
  eventId: string;
  amount: number;
  mode: string;
  date: string;
};
const label = (status: string, provider="Tally") =>
  status === "completed"
    ? `Sent to ${provider}`
    : ["failed", "blocked", "cancelled", "uncertain"].includes(status)
      ? "Needs review"
      : status === "paused"
        ? "Paused"
        : status === "not_queued"
          ? "Not queued"
          : `Queued for ${provider}`;
export function SupplierPayments({ purchaseId }: { purchaseId: string }) {
  const auth = useAuth(),
    [open, setOpen] = useState(false),
    [state, setState] = useState<State | null>(null),
    [amount, setAmount] = useState(""),
    [mode, setMode] = useState("Cash"),
    [date, setDate] = useState(accountingToday()),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [pending, setPending] = useState<Attempt | null>(null);
  const lock = useRef(false),
    pendingRef = useRef<Attempt | null>(null),
    key = `threadflo:supplier-payment:v1:${auth.user?.businessId}:${auth.user?.id}:${purchaseId}`;
  pendingRef.current = pending;
  useEffect(() => {
    setState(null);
    setAmount("");
    setError("");
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      const restored = saved?.purchaseId === purchaseId ? saved : null;
      setPending(restored);
      if (restored) {
        setAmount(String(restored.amount));
        setMode(restored.mode);
        setDate(restored.date);
      }
    } catch {
      setError(
        "Could not recover the previous payment. Check saved payments before recording another.",
      );
    }
  }, [key, purchaseId]);
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const response = await fetch(
          `/api/bridge/erp/supplier-payments?purchaseId=${encodeURIComponent(purchaseId)}`,
          { cache: "no-store", signal },
        ),
        body = await response.json();
      if (!response.ok)
        throw Error(body.error || "Could not check supplier payments.");
      if (signal?.aborted) return;
      setState(body);
      if (
        pendingRef.current &&
        body.payments.some((p: Payment) => p.id === pendingRef.current!.eventId)
      ) {
        localStorage.removeItem(key);
        pendingRef.current=null;
        setPending(null);
        setAmount("");
        setError("");
      }
    },
    [purchaseId, key],
  );
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void refresh(controller.signal).catch((e) => {
      if (!controller.signal.aborted) setError(e.message);
    });
    return () => controller.abort();
  }, [open, refresh]);
  const inFlight =
    state?.payments.some((p) =>
      ["pending", "checking", "queued", "running"].includes(p.status),
    ) ||
    state?.returns.some((p) =>
      ["pending", "checking", "queued", "running"].includes(p.status),
    );
  useEffect(() => {
    if (!open || busy || !inFlight) return;
    const controller = new AbortController(),
      timer = setTimeout(() => {
        void refresh(controller.signal).catch((e) => {
          if (!controller.signal.aborted) setError(e.message);
        });
      }, 2000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, busy, inFlight, state, refresh]);
  async function record() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const attempt = pending || {
      purchaseId,
      eventId: crypto.randomUUID(),
      amount: Number(amount),
      mode,
      date,
    };
    const controller = new AbortController(),
      timeout = setTimeout(() => controller.abort(), 20000);
    try {
      localStorage.setItem(key, JSON.stringify(attempt));
      setPending(attempt);
      const response = await fetch("/api/bridge/erp/supplier-payments", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(attempt),
          signal: controller.signal,
        }),
        body = await response.json();
      if (!response.ok) {
        if (body.code === "payment_rejected" && !pending) {
          localStorage.removeItem(key);
          setPending(null);
        }
        throw Error(body.error || "Could not confirm the payment.");
      }
      if (!body.state?.payments?.some((p: Payment) => p.id === attempt.eventId))
        throw Error("Saved payment was not confirmed.");
      setState(body.state);
      localStorage.removeItem(key);
      setPending(null);
      setAmount("");
    } catch (e) {
      setError(
        `${e instanceof Error ? e.message : "Payment status is uncertain."} Check saved payments; retry uses the same operation.`,
      );
    } finally {
      clearTimeout(timeout);
      setBusy(false);
      lock.current = false;
    }
  }
  return (
    <>
      <button className="pe-secondary" onClick={() => setOpen(true)}>
        Supplier payments
      </button>
      {open ? (
        <Sheet
          title="Supplier payments"
          onClose={() => {
            if (!busy) setOpen(false);
          }}
        >
          <p>
            Record a payment already made to this supplier. This does not
            transfer money.
          </p>
          {state ? (
            <>
              <strong>{state.invoice}</strong>
              <p>
                Recorded payments: {money(state.paid)} · Returns:{" "}
                {money(state.credit)}
              </p>
              {state.appliedAdvance||state.reservedAdvance?<p>Opening advance applied: {money(state.appliedAdvance||0)} · reserved: {money(state.reservedAdvance||0)}</p>:null}
              <p>
                {state.balance < 0 ? "Supplier credit" : "Remaining balance"}:{" "}
                {money(Math.abs(state.balance))}
              </p>
              <ul>
                {state.payments.map((p) => (
                  <li key={p.id}>
                    {money(p.amount)} · {p.mode} · {p.accounting_date} ·{" "}
                    {label(p.status,state?.provider)}
                    {p.error ? <p role="alert">{p.error}</p> : null}
                  </li>
                ))}
              </ul>
              {state.returns.map((r) => (
                <p key={r.id}>
                  Return {money(r.total_amount)} · {label(r.status,state?.provider)}
                  {r.error ? ` · ${r.error}` : ""}
                </p>
              ))}
            </>
          ) : (
            <p role="status">Checking saved payments…</p>
          )}
          {pending ? (
            <p role="status">
              Check the saved result for {money(pending.amount)} before
              recording another payment.
            </p>
          ) : null}
          <fieldset
            className="tf-fields"
            disabled={busy || !!pending || !state}
          >
            <label className="tf-field">
              <span>Amount paid</span>
              <input
                aria-label="Supplier payment amount"
                type="number"
                min="0.01"
                step="0.01"
                max={Math.max(0, state?.balance || 0)}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            <label className="tf-field">
              <span>Payment method</span>
              <select
                aria-label="Supplier payment method"
                value={mode}
                onChange={(e) => setMode(e.target.value)}
              >
                {["Cash", "UPI", "Card", "Bank transfer"].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
            <label className="tf-field">
              <span>Payment date</span>
              <input
                aria-label="Supplier payment date"
                type="date"
                min={state?.invoiceDate}
                max={accountingToday()}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
          </fieldset>
          {error ? <p role="alert">{error}</p> : null}
          <button
            className="pe-secondary"
            disabled={busy}
            onClick={() => {
              setError("");
              void refresh().catch((e) => setError(e.message));
            }}
          >
            Check saved payments
          </button>
          <button
            className="tf-button tf-primary"
            disabled={
              busy ||
              !state ||
              (!pending &&
                (!Number.isFinite(Number(amount)) ||
                  Number(amount) <= 0 ||
                  Number(amount) > state.balance ||
                  !date))
            }
            onClick={() => void record()}
          >
            {busy
              ? "Checking payment…"
              : pending
                ? "Retry same payment"
                : "Record payment"}
          </button>
        </Sheet>
      ) : null}
    </>
  );
}
