"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { Button, Sheet, TaskHeader, money } from "../ui";
import {
  amountCorrectionPreview,
  type AmountCorrectionPreview,
} from "@/lib/threadflo/sales-finance";
import type { SalesFinancialState } from "@/lib/server/sales-finance";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import "./sales-v2.css";
type CorrectionRequest = {
  revision: number;
  date: string;
  lines: { lineId: string; unitPrice: number }[];
  reason: string;
  settlement: string;
  method: string;
  paymentReference: string;
  paymentSent: boolean;
  legalReview: {
    annualReturnNotFiled: boolean;
    taxEligibilityReviewed: boolean;
    recipientTaxReviewed: boolean;
  };
};
type Intent = {
  action: "commit";
  visit: string;
  operation: string;
  request: CorrectionRequest;
};
export function SalesAmountCorrection() {
  const auth = useAuth(),
    params = useSearchParams();
  return (
    <SalesAmountCorrectionWorkspace
      key={`${auth.user?.businessId}:${auth.user?.id}:${params.get("visit") || ""}:${params.get("adjustment") || ""}`}
    />
  );
}
function SalesAmountCorrectionWorkspace() {
  const params = useSearchParams(),
    router = useRouter(),
    auth = useAuth(),
    visit = params.get("visit") || "",
    adjustment = params.get("adjustment") || "";
  const key = `threadflo:sales-correction:v1:${auth.user?.businessId}:${auth.user?.id}:${visit}`;
  const [record, setRecord] = useState<VisitRecord | null>(null),
    [finance, setFinance] = useState<SalesFinancialState | null>(null),
    [canCorrect, setCanCorrect] = useState(false),
    [lineId, setLineId] = useState(""),
    [price, setPrice] = useState(""),
    [reason, setReason] = useState("Price entered incorrectly"),
    [settlement, setSettlement] = useState("Refund later"),
    [method, setMethod] = useState("Cash"),
    [reference, setReference] = useState(""),
    [legalReview, setLegalReview] = useState(false),
    [paymentSent, setPaymentSent] = useState(false);
  const [sheet, setSheet] = useState<"review" | "settlement" | "method" | null>(
      null,
    ),
    [preview, setPreview] = useState<{
      preview: AmountCorrectionPreview;
      balanceDue: number;
      refundAmount: number;
    } | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [pending, setPending] = useState<Intent | null>(null),
    [ready, setReady] = useState(false),
    [attempt, setAttempt] = useState(0);
  const lock = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!auth.user) return;
    const controller = new AbortController();
    setReady(false);
    setRecord(null);
    setFinance(null);
    setPending(null);
    setCanCorrect(false);
    setSheet(null);
    setPreview(null);
    void fetch(
      `/api/sales/amount-corrections?visit=${encodeURIComponent(visit)}`,
      { signal: controller.signal, cache: "no-store" },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Could not read the issued invoice.");
        if (controller.signal.aborted) return;
        setRecord(body.record);
        setFinance(body.finance);
        setCanCorrect(body.canCorrect);
        setError("");
        let retained: any = null;
        try {
          retained = JSON.parse(localStorage.getItem(key) || "null");
        } catch {}
        const original =
            body.record.document.document.lines.find(
              (l: { id: string }) =>
                !body.finance?.lineBasis ||
                body.finance.lineBasis.some(
                  (b: { lineId: string; kept: number }) =>
                    b.lineId === l.id && b.kept > 0,
                ),
            ) || body.record.document.document.lines[0],
          draft = retained?.draft;
        if (
          retained?.pending?.visit === visit &&
          /^[0-9a-f-]{36}$/i.test(retained.pending.operation)
        )
          setPending(retained.pending);
        setLineId(draft?.lineId || original?.id || "");
        const prices: Record<string, number> = {};
        for (const entry of body.finance?.adjustments || [])
          for (const changed of entry.snapshot.lines)
            prices[changed.lineId] = changed.newPrice;
        setPrice(
          draft?.price ?? String(prices[original?.id] ?? original?.rate ?? ""),
        );
        setReason(draft?.reason || "Price entered incorrectly");
        setSettlement(draft?.settlement || "Refund later");
        setMethod(draft?.method || "Cash");
        setReference(draft?.reference || "");
        setLegalReview(Boolean(draft?.legalReview));
        setPaymentSent(Boolean(draft?.paymentSent));
        setReady(true);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(e.message);
          setReady(true);
        }
      });
    return () => controller.abort();
  }, [auth.user, key, visit, attempt]);
  useEffect(() => {
    if (!ready || !record || adjustment) return;
    try {
      localStorage.setItem(
        key,
        JSON.stringify({
          draft: {
            lineId,
            price,
            reason,
            settlement,
            method,
            reference,
            legalReview,
            paymentSent,
          },
          pending,
        }),
      );
    } catch {
      setError(
        "Could not retain this correction on the device. Do not submit until storage is available.",
      );
    }
  }, [
    ready,
    record,
    adjustment,
    key,
    lineId,
    price,
    reason,
    settlement,
    method,
    reference,
    legalReview,
    paymentSent,
    pending,
  ]);
  const currentPrices = useMemo(() => {
    const prices: Record<string, number> = {};
    for (const item of finance?.adjustments || [])
      for (const line of item.snapshot.lines)
        prices[line.lineId] = line.newPrice;
    return prices;
  }, [finance]);
  const line = record?.document.document.lines.find((l) => l.id === lineId);
  const retainedLine = finance?.lineBasis?.find((b) => b.lineId === lineId);
  const reviewAllocation = preview?.preview.allocations?.find(
    (a) => a.lineId === lineId,
  );
  let estimate: AmountCorrectionPreview | null = null;
  let estimateIssue='';
  try {
    if (record && price.trim())
      estimate = amountCorrectionPreview(
        record.document.document,
        [{ lineId, unitPrice: Number(price) }],
        finance?.adjustments.at(-1)?.snapshot.revised,
        currentPrices,
        finance?.retainedBasisVersion === 1 ? finance.lineBasis : undefined,
      );
  } catch (error) {
    if(price.trim()&&Number(price)!==(currentPrices[lineId]??Number(line?.rate)))estimateIssue=(error as Error).message;
  }
  const due = finance?.balanceDue || 0,
    refund = Math.max(0, (estimate?.amount || 0) - due),
    locked = busy || Boolean(pending) || !canCorrect;
  const request: CorrectionRequest = {
    revision: record?.revision || 0,
    date: accountingToday(),
    lines: [{ lineId, unitPrice: Number(price) }],
    reason,
    settlement,
    method,
    paymentReference: reference,
    paymentSent,
    legalReview: {
      annualReturnNotFiled: legalReview,
      taxEligibilityReviewed: legalReview,
      recipientTaxReviewed: legalReview,
    },
  };
  async function review() {
    if (lock.current || !estimate) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/sales/amount-corrections", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "preview", visit, request }),
        }),
        body = await response.json();
      if (!alive.current) return;
      if (!response.ok) throw Error(body.error || "Review unavailable.");
      setPreview(body);
      setSheet("review");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function send(intent: Intent) {
    const response = await fetch("/api/sales/amount-corrections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(intent),
      }),
      body = await response.json();
    if (!alive.current) return;
    if (!response.ok) {
      if (body.outcome === "not_applied") {
        setPending(null);
        localStorage.setItem(
          key,
          JSON.stringify({
            draft: {
              lineId,
              price,
              reason,
              settlement,
              method,
              reference,
              legalReview,
              paymentSent,
            },
          }),
        );
      }
      throw Error(
        body.error || "Correction status unknown. Keep the original request.",
      );
    }
    localStorage.removeItem(key);
    setPending(null);
    router.push(`/sales?visit=${visit}`);
  }
  async function confirm() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const intent = pending || {
        action: "commit" as const,
        visit,
        operation: crypto.randomUUID(),
        request,
      };
      localStorage.setItem(
        key,
        JSON.stringify({
          draft: {
            lineId,
            price,
            reason,
            settlement,
            method,
            reference,
            legalReview,
            paymentSent,
          },
          pending: intent,
        }),
      );
      setPending(intent);
      await send(intent);
    } catch (e) {
      setSheet(null);
      setError((e as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  async function recover(retry = false) {
    if (!pending || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
          `/api/sales/amount-corrections?visit=${visit}&operation=${pending.operation}`,
          { cache: "no-store" },
        ),
        body = await response.json();
      if (!alive.current) return;
      if (!response.ok)
        throw Error(body.error || "Could not check the original correction.");
      if (body.result) {
        localStorage.removeItem(key);
        setPending(null);
        router.push(`/sales?visit=${visit}`);
      } else if (retry && body.confirmedAbsent) await send(pending);
      else
        setError(
          "No completed correction found. Retry keeps the same request.",
        );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const readOnly = finance?.adjustments.find((a) => a.id === adjustment);
  return (
    <section
      className="sales-v2-correction"
      data-figma-node={due ? "2536:12964" : "2536:12644"}
    >
      <TaskHeader
        title={readOnly ? "Amount correction" : "Correct amount"}
        context={`${record?.invoice_number || String(record?.document.document.h.issued_invoice_number || "Invoice")} · ${String(record?.document.document.h.customer_name || "Walk-in")}`}
        back={`/sales?visit=${visit}`}
        disabled={busy}
      />
      <div className="sales-v2-correction-scroll">
        {error ? (
          <div className="sales-v2-warning" role="alert">
            {error}
            {!record ? (
              <Button onClick={() => setAttempt((n) => n + 1)}>Retry</Button>
            ) : null}
          </div>
        ) : null}
        {!ready ? <p role="status">Opening issued invoice…</p> : null}
        {ready && !canCorrect && !adjustment ? (
          <p role="alert">
            An owner or administrator must authorise amount corrections.
          </p>
        ) : null}
        {pending ? (
          <div role="status" className="sales-v2-warning">
            Check the original correction before changing it.
            <Button disabled={busy} onClick={() => void recover()}>
              Check saved result
            </Button>
            <Button disabled={busy} onClick={() => void recover(true)}>
              Retry same operation
            </Button>
          </div>
        ) : null}
        {readOnly ? (
          <>
            <h2>{readOnly.reference}</h2>
            <div className="sales-v2-correction-summary">
              <p>
                Amount reduced <strong>{money(readOnly.amount)}</strong>
              </p>
              <p>{readOnly.settlement}</p>
              <p>{readOnly.reason}</p>
              <p>{readOnly.date}</p>
            </div>
          </>
        ) : record && line ? (
          <>
            <div className="sales-v2-section-title">
              <h2>Invoice item</h2>
              {record.document.document.lines.length > 1 ? (
                <select
                  aria-label="Invoice item"
                  disabled={locked}
                  value={lineId}
                  onChange={(e) => {
                    setLineId(e.target.value);
                    const next = record.document.document.lines.find(
                      (l) => l.id === e.target.value,
                    );
                    setPrice(
                      String(currentPrices[e.target.value] ?? next?.rate ?? ""),
                    );
                  }}
                >
                  {record.document.document.lines.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
            <div className="sales-v2-correction-original">
              <strong>{line.name}</strong>
              <small>
                {line.pieceColour || line.variant} · {Number(line.qty)} pieces
              </small>
              {retainedLine?.returned?<small>{retainedLine.returned} returned · {retainedLine.kept} kept. Only kept units can be corrected.</small>:null}
              <p>
                Billed{" "}
                {money(
                  record.lines?.find((l) => l.id === line.id)?.total ??
                    Number(line.qty) * Number(line.rate),
                )}
              </p>
            </div>
            {retainedLine?.kept===0?<p role="status">All units of this line have been returned. No retained amount remains to correct.</p>:null}
            {estimateIssue?<p className="sales-v2-warning" role="alert">{estimateIssue}</p>:null}
            <label className="sales-v2-corrected-price">
              <span>Corrected unit price</span>
              <div>
                <small>
                  Originally{" "}
                  {money(currentPrices[line.id] ?? Number(line.rate))}
                </small>
                <input
                  aria-label="Corrected unit price"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  max={currentPrices[line.id] ?? Number(line.rate)}
                  disabled={locked}
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
              </div>
            </label>
            <label className="sales-v2-correction-reason">
              <span>Reason</span>
              <input
                aria-label="Correction reason"
                value={reason}
                disabled={locked}
                onChange={(e) => setReason(e.target.value)}
                maxLength={2000}
              />
            </label>
            <div className="sales-v2-correction-delta">
              <span>{due ? "Amount reduced" : "Overcharge"}</span>
              <strong>{money(estimate?.amount || 0)}</strong>
            </div>
            {refund > 0 ? (
              <button
                className="sales-v2-correction-settlement"
                disabled={locked}
                onClick={() => setSheet("settlement")}
              >
                <span>Settlement</span>
                <strong>{settlement} ›</strong>
              </button>
            ) : (
              <div className="sales-v2-correction-settlement">
                <span>Outstanding after correction</span>
                <strong>
                  {money(Math.max(0, due - (estimate?.amount || 0)))}
                </strong>
              </div>
            )}
            {settlement === "Refund paid" && refund > 0 ? (
              <>
                <Button disabled={locked} onClick={() => setSheet("method")}>
                  {method}
                </Button>
                <label className="sales-v2-correction-reason">
                  Payment reference
                  <input
                    value={reference}
                    disabled={locked}
                    onChange={(e) => setReference(e.target.value)}
                    maxLength={200}
                  />
                </label>
                <label className="sales-v2-checkbox">
                  <input
                    type="checkbox"
                    checked={paymentSent}
                    disabled={locked}
                    onChange={(e) => setPaymentSent(e.target.checked)}
                  />
                  I confirm this refund was actually sent.
                </label>
              </>
            ) : null}
          </>
        ) : null}
      </div>
      {!adjustment ? (
        <footer className="sales-v2-correction-footer">
          <strong>
            {money(estimate?.amount || 0)} correction
            {due
              ? ` · due ${money(Math.max(0, due - (estimate?.amount || 0)))}`
              : ""}
          </strong>
          <Button
            variant="primary"
            disabled={locked || !estimate || reason.trim().length < 3}
            onClick={() => void review()}
          >
            Review correction
          </Button>
        </footer>
      ) : null}
      {sheet === "settlement" ? (
        <Sheet title="Settlement" onClose={() => setSheet(null)}>
          {["Refund later", "Store credit", "Refund paid"].map((value) => (
            <Button
              key={value}
              disabled={value === "Store credit" && !record?.customer_id}
              onClick={() => {
                setSettlement(value);
                setSheet(value === "Refund paid" ? "method" : null);
              }}
            >
              {value}
            </Button>
          ))}
        </Sheet>
      ) : null}
      {sheet === "method" ? (
        <Sheet title="Refund payment" onClose={() => setSheet(null)}>
          {["Cash", "UPI", "Bank transfer"].map((value) => (
            <Button
              key={value}
              onClick={() => {
                setMethod(value);
                setSheet(null);
              }}
            >
              {value}
            </Button>
          ))}
        </Sheet>
      ) : null}
      {sheet === "review" && preview ? (
        <div className="sales-v2-correction-review">
          <Sheet
            title="Review correction"
            paused={busy || Boolean(pending)}
            onClose={() => setSheet(null)}
          >
            <div className="sales-v2-correction-summary">
              <strong>
                {line?.name} · {retainedLine?.kept ?? Number(line?.qty)}{" "}
                {retainedLine?.returned ? "kept pieces" : "pieces"}
              </strong>
              <p>
                Original line amount{" "}
                <b>
                  {money(
                    reviewAllocation
                      ? reviewAllocation.before.amount / 100
                      : Number(line?.qty) *
                          Number(currentPrices[lineId] ?? line?.rate),
                  )}
                </b>
              </p>
              <p>
                Corrected line amount{" "}
                <b>
                  {money(
                    reviewAllocation
                      ? reviewAllocation.after.amount / 100
                      : Number(line?.qty) * Number(price),
                  )}
                </b>
              </p>
              <p>
                Reduction <b>−{money(preview.preview.amount)}</b>
              </p>
              <p>
                {preview.refundAmount ? "Settlement" : "New outstanding"}
                <b>
                  {preview.refundAmount
                    ? settlement
                    : money(preview.balanceDue)}
                </b>
              </p>
            </div>
            <small>Reason · {reason}</small>
            <details className="sales-v2-legal-review">
              <summary>Credit-note eligibility review</summary>
              <label className="sales-v2-checkbox">
                <input
                  type="checkbox"
                  checked={legalReview}
                  disabled={locked}
                  onChange={(e) => setLegalReview(e.target.checked)}
                />
                I reviewed the original GST snapshot, statutory deadline,
                annual-return status and recipient tax treatment; this credit
                note is eligible.
              </label>
            </details>
            <Button
              variant="primary"
              disabled={
                locked ||
                !legalReview ||
                (preview.refundAmount > 0 &&
                  settlement === "Refund paid" &&
                  (!paymentSent || !reference.trim()))
              }
              onClick={() => void confirm()}
            >
              Confirm correction
            </Button>
            <small>
              {preview.refundAmount
                ? `${settlement} · ${money(preview.refundAmount)}`
                : "No cash refunded or stock changed."}
            </small>
          </Sheet>
        </div>
      ) : null}
    </section>
  );
}
