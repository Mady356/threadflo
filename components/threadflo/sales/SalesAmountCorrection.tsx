"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import {
  Button,
  EditableField,
  RecordIdentity,
  Sheet,
  TaskHeader,
  money,
} from "../ui";
import {
  amountCorrectionPreview,
  type AmountCorrectionPreview,
} from "@/lib/threadflo/sales-finance";
import type { SalesFinancialState } from "@/lib/server/sales-finance";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import type { VoucherLine } from "@/lib/threadflo/voucher-config";
import type { RefundState } from "@/lib/threadflo/sales-refunds";
import {
  correctionSettlementText,
  validCorrectionRefundState,
} from "@/lib/threadflo/sales-correction-display";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import { validCorrectionFinance } from "@/lib/threadflo/sales-correction-source";
import {
  correctionPriceDisplay,
  correctionPriceInput,
} from "@/lib/threadflo/sales-correction-price";
import {
  correctionCacheHasUnverifiedIntent,
  clearCorrectionRejection,
  validCorrectionIntent,
  validCorrectionResult,
  type CorrectionIntent,
  type CorrectionRequest,
  type CorrectionScope,
} from "@/lib/threadflo/sales-correction-recovery";
import { FullScreenTask } from "../FullScreenTask";
import { salesAccountReturn } from "@/lib/threadflo/sales-account-navigation";
import { serviceCreditAdjustment } from "@/lib/threadflo/sales-service-correction";
import { SalesReturnDocumentView } from "./SalesReturnDocumentView";
import { SalesPermissionRequired } from "./SalesPermissionRequired";
import "./sales-v2.css";
import "./amount-correction.css";

const closeIcon = "/approved/icons/amount-correction-close.svg";
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));
type Review = {
  preview: AmountCorrectionPreview;
  balanceDue: number;
  refundAmount: number;
};
const variantLabel = (line: VoucherLine) => {
  const variant = String(line.pieceColour || line.variant || "");
  return [
    variant,
    line.pieceSize && !variant.includes(String(line.pieceSize))
      ? String(line.pieceSize)
      : "",
  ]
    .filter(Boolean)
    .join(" / ");
};
function originalAccount(record: VisitRecord | null, requested: string | null) {
  return (
    record &&
    salesAccountReturn(
      requested,
      record.customer_id || "",
      String(record.document.document.h.company_entity_id),
      record.id,
    )
  );
}
export function SalesAmountCorrection() {
  const auth = useAuth(),
    params = useSearchParams();
  return (
    <SalesAmountCorrectionWorkspace
      key={[
        auth.user?.businessId,
        auth.user?.id,
        params.get("visit"),
        params.get("adjustment"),
        params.get("service"),
        params.get("accountReturn"),
      ].join(":")}
    />
  );
}
function SalesAmountCorrectionWorkspace() {
  const params = useSearchParams(),
    router = useRouter(),
    auth = useAuth();
  const visit = params.get("visit") || "",
    adjustment = params.get("adjustment") || "",
    requestedService = params.get("service") || "",
    requestedAccount = params.get("accountReturn");
  const [fullForm, setFullForm] = useState(false);
  const business = auth.user?.businessId || "",
    actor = auth.user?.id || "";
  // Keep the original scoped v1 key so an earlier uncertain operation is not lost.
  const key =
    "threadflo:sales-correction:v1:" + business + ":" + actor + ":" + visit;
  const [record, setRecord] = useState<VisitRecord | null>(null),
    [finance, setFinance] = useState<SalesFinancialState | null>(null);
  const [canCorrect, setCanCorrect] = useState(false),
    [lineId, setLineId] = useState(""),
    [price, setPrice] = useState(""),
    [priceText, setPriceText] = useState(""),
    [reason, setReason] = useState("Price entered incorrectly");
  const [settlement, setSettlement] = useState("Refund later"),
    [method, setMethod] = useState("Cash"),
    [reference, setReference] = useState(""),
    [legalReview, setLegalReview] = useState(false),
    [paymentSent, setPaymentSent] = useState(false);
  const [sheet, setSheet] = useState<
      "review" | "settlement" | "method" | "approval" | null
    >(null),
    [preview, setPreview] = useState<Review | null>(null);
  const [error, setError] = useState(""),
    [permissionDenied, setPermissionDenied] = useState(false),
    [recoveryIssue, setRecoveryIssue] = useState(""),
    [busy, setBusy] = useState(false),
    [pending, setPending] = useState<CorrectionIntent | null>(null),
    [ready, setReady] = useState(false),
    [attempt, setAttempt] = useState(0);
  const lock = useRef(false),
    alive = useRef(true);
  const [refundState, setRefundState] = useState<RefundState | null>(null),
    [refundOffset, setRefundOffset] = useState(0),
    [refundIssue, setRefundIssue] = useState("");
  useEffect(() => {
    if (!adjustment || !business || !actor) return;
    const controller = new AbortController();
    setRefundIssue("");
    void fetch(
      "/api/sales/refunds?visit=" +
        encodeURIComponent(visit) +
        "&offset=" +
        refundOffset,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok || !validCorrectionRefundState(body, visit))
          throw Error(
            "Payment history is unavailable; no payout method or remaining refund is inferred.",
          );
        if (!controller.signal.aborted)
          setRefundState((previous) =>
            refundOffset && previous
              ? {
                  ...body,
                  payables: [
                    ...previous.payables,
                    ...body.payables.filter(
                      (row) =>
                        !previous.payables.some((old) => old.id === row.id),
                    ),
                  ],
                  payments: [
                    ...previous.payments,
                    ...body.payments.filter(
                      (row) =>
                        !previous.payments.some((old) => old.id === row.id),
                    ),
                  ],
                }
              : body,
          );
      })
      .catch((e) => {
        if (!controller.signal.aborted) setRefundIssue((e as Error).message);
      });
    return () => controller.abort();
  }, [adjustment, business, actor, visit, refundOffset]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!business || !actor) return;
    const controller = new AbortController();
    setReady(false);
    setRecord(null);
    setFinance(null);
    setCanCorrect(false);
    setSheet(null);
    setPreview(null);
    setError("");
    setRecoveryIssue("");
    setPending(null);
    setPermissionDenied(false);
    void fetch(
      "/api/sales/amount-corrections?visit=" + encodeURIComponent(visit),
      { signal: controller.signal, cache: "no-store" },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) {
          if (response.status === 403 && !controller.signal.aborted) {
            let uncertain = true;
            try {
              uncertain = correctionCacheHasUnverifiedIntent(
                localStorage.getItem(key),
              );
            } catch {
              // Storage that cannot be inspected is not evidence of absence.
            }
            if (uncertain)
              setRecoveryIssue(
                "The retained correction could not be verified. Keep this device data; do not submit another correction until the original request is reconciled.",
              );
            else setPermissionDenied(true);
          }
          throw Error(body.error || "Could not read the issued invoice.");
        }
        if (controller.signal.aborted) return;
        const source = body.record as VisitRecord,
          state = body.finance as SalesFinancialState;
        if (
          source?.id !== visit ||
          source.status !== "confirmed" ||
          typeof source.document?.document?.h?.company_entity_id !== "string" ||
          !Array.isArray(source.document.document.lines) ||
          source.document.document.lines.some(
            (line) =>
              !line ||
              typeof line.id !== "string" ||
              typeof line.name !== "string" ||
              !Number.isFinite(Number(line.qty)) ||
              Number(line.qty) <= 0 ||
              !Number.isFinite(Number(line.rate)) ||
              Number(line.rate) < 0,
          ) ||
          !validCorrectionFinance(
            state,
            new Set(source.document.document.lines.map((line) => line.id)),
          )
        )
          throw Error(
            "The original invoice and corrected balance could not be verified.",
          );
        setRecord(source);
        setFinance(state);
        setCanCorrect(body.canCorrect === true);
        const original =
          source.document.document.lines.find(
            (line) =>
              !state.lineBasis ||
              state.lineBasis.some((b) => b.lineId === line.id && b.kept > 0),
          ) || source.document.document.lines[0];
        let retained: Record<string, unknown> | null = null;
        try {
          const raw = localStorage.getItem(key);
          if (raw) {
            const value: unknown = JSON.parse(raw);
            if (!object(value)) throw Error("Invalid retained correction.");
            retained = value;
            const scope: CorrectionScope = {
              business,
              actor,
              entity: String(source.document.document.h.company_entity_id),
              visit,
            };
            if (value.pending) {
              if (
                !validCorrectionIntent(
                  value.pending,
                  scope,
                  new Set(
                    source.document.document.lines.map((line) => line.id),
                  ),
                  true,
                )
              )
                throw Error("The retained correction identity needs review.");
              setPending(value.pending);
            }
          }
        } catch {
          setRecoveryIssue(
            "The retained correction could not be verified. Keep this device data; do not submit another correction until the original request is reconciled.",
          );
        }
        const draft = object(retained?.draft) ? retained.draft : null;
        const prices: Record<string, number> = {};
        for (const entry of state.adjustments)
          for (const changed of entry.snapshot.lines)
            prices[changed.lineId] = changed.newPrice;
        const accountService =
          originalAccount(source, requestedAccount) &&
          source.document.document.lines.find(
            (row) =>
              row.id === requestedService &&
              row.serviceOnly &&
              Number(row.qty) === 1,
          );
        const chosen =
          source.document.document.lines.find(
            (line) => line.id === draft?.lineId,
          ) ||
          accountService ||
          original;
        setLineId(chosen?.id || "");
        const restoredPrice = correctionPriceInput(
          typeof draft?.price === "string"
            ? draft.price
            : String(prices[chosen?.id] ?? chosen?.rate ?? ""),
        );
        setPrice(restoredPrice);
        setPriceText(correctionPriceDisplay(restoredPrice));
        setReason(
          typeof draft?.reason === "string"
            ? draft.reason
            : "Price entered incorrectly",
        );
        setSettlement(
          typeof draft?.settlement === "string" &&
            ["Refund later", "Store credit", "Refund paid"].includes(
              draft?.settlement,
            )
            ? draft.settlement
            : accountService && !state.balanceDue
              ? "Store credit"
              : "Refund later",
        );
        setMethod(
          typeof draft?.method === "string" &&
            ["Cash", "UPI", "Bank transfer"].includes(draft.method)
            ? draft.method
            : "Cash",
        );
        setReference(
          typeof draft?.reference === "string" ? draft.reference : "",
        );
        setLegalReview(draft?.legalReview === true);
        setPaymentSent(draft?.paymentSent === true);
        setReady(true);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(e.message);
          setReady(true);
        }
      });
    return () => controller.abort();
  }, [
    business,
    actor,
    key,
    visit,
    attempt,
    requestedService,
    requestedAccount,
  ]);
  const draft = {
    lineId,
    price,
    reason,
    settlement,
    method,
    reference,
    legalReview,
    paymentSent,
  };
  useEffect(() => {
    if (!ready || !record || adjustment || recoveryIssue) return;
    try {
      localStorage.setItem(
        key,
        JSON.stringify({
          version: 2,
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
      setRecoveryIssue(
        "Could not retain this correction on the device. Nothing new can be submitted until storage is available.",
      );
    }
  }, [
    ready,
    record,
    adjustment,
    recoveryIssue,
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
    const values: Record<string, number> = {};
    for (const entry of finance?.adjustments || [])
      for (const changed of entry.snapshot.lines)
        values[changed.lineId] = changed.newPrice;
    return values;
  }, [finance]);
  const line = record?.document.document.lines.find(
      (value) => value.id === lineId,
    ),
    retainedLine = finance?.lineBasis?.find((value) => value.lineId === lineId);
  let estimate: AmountCorrectionPreview | null = null,
    estimateIssue = "";
  try {
    if (record && price.trim())
      estimate = amountCorrectionPreview(
        record.document.document,
        [{ lineId, unitPrice: Number(price) }],
        finance?.adjustments.at(-1)?.snapshot.revised,
        currentPrices,
        finance?.retainedBasisVersion === 1 ? finance.lineBasis : undefined,
      );
  } catch (e) {
    if (
      price.trim() &&
      Number(price) !== (currentPrices[lineId] ?? Number(line?.rate))
    )
      estimateIssue = (e as Error).message;
  }
  const due = finance?.balanceDue,
    amount = estimate?.amount ?? 0,
    refund = due === undefined ? undefined : Math.max(0, amount - due),
    locked = busy || Boolean(pending) || Boolean(recoveryIssue);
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
  function retain(intent: CorrectionIntent | null) {
    localStorage.setItem(
      key,
      JSON.stringify({ version: 2, draft, pending: intent }),
    );
  }
  async function review() {
    if (lock.current || locked || !estimate) return;
    if (!canCorrect) {
      setSheet("approval");
      return;
    }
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
      if (
        !body.preview ||
        !Number.isFinite(body.preview.amount) ||
        body.preview.amount <= 0 ||
        !Number.isFinite(body.balanceDue) ||
        !Number.isFinite(body.refundAmount)
      )
        throw Error("Could not verify the original correction amounts.");
      setPreview(body);
      setSheet("review");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const account = originalAccount(record, requestedAccount);
  const backToInvoice = () =>
    router.push(
      "/sales?" +
        new URLSearchParams({
          visit,
          ...(account ? { accountReturn: account } : { context: "correction" }),
        }),
    );
  function openCommitted(intent: CorrectionIntent) {
    if (
      account &&
      intent.request.settlement === "Store credit" &&
      intent.request.lines.length === 1 &&
      intent.request.lines[0].lineId === requestedService
    ) {
      router.push(
        "/sales/corrections?" +
          new URLSearchParams({
            visit,
            adjustment: intent.operation,
            accountReturn: account,
            service: requestedService,
          }),
      );
    } else backToInvoice();
  }
  async function send(intent: CorrectionIntent, firstAttempt = false) {
    const response = await fetch("/api/sales/amount-corrections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: intent.action,
          visit: intent.visit,
          operation: intent.operation,
          request: intent.request,
        }),
      }),
      body = await response.json();
    if (!alive.current) return;
    if (!response.ok) {
      if (clearCorrectionRejection(firstAttempt, body.outcome)) {
        retain(null);
        setPending(null);
        if (response.status === 403) setPermissionDenied(true);
      }
      throw Error(
        body.error || "Correction status unknown. Keep the original request.",
      );
    }
    if (!validCorrectionResult(body, intent))
      throw Error(
        "The correction result could not be verified. Check the original operation before making another.",
      );
    localStorage.removeItem(key);
    setPending(null);
    openCommitted(intent);
  }
  async function confirm() {
    if (
      lock.current ||
      locked ||
      !preview ||
      !record ||
      !canCorrect ||
      !legalReview
    )
      return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const intent: CorrectionIntent = {
        action: "commit",
        visit,
        operation: crypto.randomUUID(),
        request,
        scope: {
          business,
          actor,
          entity: String(record.document.document.h.company_entity_id),
          visit,
        },
      };
      if (
        !validCorrectionIntent(
          intent,
          intent.scope!,
          new Set(record.document.document.lines.map((value) => value.id)),
        )
      )
        throw Error(
          "Verify the original correction request before confirming.",
        );
      retain(intent);
      setPending(intent);
      await send(intent, true);
    } catch (e) {
      setSheet(null);
      setError((e as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  async function recover(retry = false) {
    if (!pending || lock.current || recoveryIssue || !record) return;
    const scope = {
      business,
      actor,
      entity: String(record.document.document.h.company_entity_id),
      visit,
    };
    if (
      !validCorrectionIntent(
        pending,
        scope,
        new Set(record.document.document.lines.map((value) => value.id)),
        true,
      )
    ) {
      setRecoveryIssue(
        "Keep the original retained correction for reconciliation; its identity is not verified.",
      );
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
          "/api/sales/amount-corrections?visit=" +
            encodeURIComponent(visit) +
            "&operation=" +
            pending.operation,
          { cache: "no-store" },
        ),
        body = await response.json();
      if (!alive.current) return;
      if (!response.ok)
        throw Error(body.error || "Could not check the original correction.");
      if (body.result) {
        if (!validCorrectionResult(body.result, pending))
          throw Error(
            "The original result identity could not be verified. The retained request has not been removed.",
          );
        localStorage.removeItem(key);
        setPending(null);
        openCommitted(pending);
      } else if (retry && body.confirmedAbsent === true)
        await send(pending, false);
      else
        setError(
          "No verified completed correction found. Retry requires confirmed absence and keeps the same request.",
        );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const readOnly = finance?.adjustments.find(
    (value) => value.id === adjustment,
  );
  const invoiceReference =
      record?.invoice_number ||
      String(record?.document.document.h.issued_invoice_number || "Invoice"),
    customer = String(record?.document.document.h.customer_name || "Walk-in");
  const methodName = method === "Bank transfer" ? "Bank" : method;
  const payoutLabel =
    method === "Cash" ? "Cash receipt" : methodName + " reference";
  const adjustmentNode = readOnly
    ? readOnly.balanceReduction === readOnly.amount
      ? "2540:13156"
      : readOnly.settlement === "Store credit"
        ? "2540:13261"
        : readOnly.settlement === "Refund paid"
          ? "2540:13284"
          : "2540:13145"
    : due && due > 0
      ? "2536:12964"
      : amount === 0
        ? "2536:13079"
        : settlement === "Store credit"
          ? "2536:12696"
          : settlement === "Refund paid"
            ? method === "Cash"
              ? "2536:13131"
              : method === "Bank transfer"
                ? "2536:13157"
                : "2536:12748"
            : "2536:12644";
  const reviewAllocation = preview?.preview.allocations?.find(
    (value) => value.lineId === lineId,
  );
  const before = reviewAllocation
    ? reviewAllocation.before.amount / 100
    : preview?.preview.original.lines.find((value) => value.id === lineId)
        ?.amount! / 100;
  const after = reviewAllocation
    ? reviewAllocation.after.amount / 100
    : preview?.preview.revised.lines.find((value) => value.id === lineId)
        ?.amount! / 100;
  const settlementDetail = preview?.refundAmount
    ? (settlement === "Refund later"
        ? "Refund due"
        : settlement === "Store credit"
          ? "Store credit"
          : "Refund paid · " + methodName) +
      (settlement === "Refund paid" ? " " : " · ") +
      money(preview.refundAmount)
    : money(preview?.balanceDue ?? 0);
  if (ready && permissionDenied && !pending && !recoveryIssue)
    return (
      <SalesPermissionRequired
        onBack={() =>
          router.push("/sales?visit=" + visit + "&context=correction")
        }
        onInvoices={() => router.push("/sales/history")}
      />
    );
  const serviceDocument =
    record && serviceCreditAdjustment(record.document.document.lines, readOnly);
  if (
    ready &&
    account &&
    record &&
    serviceDocument &&
    serviceDocument.line.id === requestedService &&
    !pending &&
    !recoveryIssue
  )
    return (
      <SalesReturnDocumentView
        visit={visit}
        event={serviceDocument.entry.id}
        adjustment
      />
    );
  const originalTax = record?.document.document.taxSnapshot?.lines.find(
    (row) => row.id === lineId,
  );
  const originalCharge = originalTax && originalTax.amount / 100;
  if (
    ready &&
    account &&
    record &&
    !fullForm &&
    !adjustment &&
    !pending &&
    !recoveryIssue &&
    !permissionDenied &&
    canCorrect &&
    due === 0 &&
    line?.id === requestedService &&
    line.serviceOnly &&
    Number(line.qty) === 1 &&
    !retainedLine?.returned &&
    settlement === "Store credit" &&
    originalCharge !== undefined &&
    originalCharge === Number(line.rate) &&
    (!sheet || sheet === "review")
  ) {
    const reviewing = sheet === "review" && preview !== null;
    const back = () => (reviewing ? setSheet(null) : backToInvoice());
    const previous = finance!.adjustments.filter((a) =>
      a.snapshot.lines.some((change) => change.lineId === lineId),
    );
    const previousAmount =
      previous.reduce((n, a) => {
        const allocation = a.snapshot.allocations?.find(
          (row) => row.lineId === lineId,
        );
        const old = a.snapshot.original.lines.find((row) => row.id === lineId);
        const revised = a.snapshot.revised.lines.find(
          (row) => row.id === lineId,
        );
        return (
          n +
          (allocation
            ? allocation.delta.amount
            : old && revised
              ? old.amount - revised.amount
              : 0)
        );
      }, 0) / 100;
    return (
      <FullScreenTask
        title={reviewing ? "Review correction" : "Correct amount"}
        context={invoiceReference + " · " + customer}
        node={reviewing ? "2967:39720" : "2967:39677"}
        className="checkout-native-task"
        onBack={back}
        locked={busy}
        footer={
          <>
            <Button
              variant="primary"
              loading={busy}
              disabled={
                locked ||
                (reviewing
                  ? !legalReview
                  : !estimate || reason.trim().length < 3)
              }
              onClick={() => void (reviewing ? confirm() : review())}
            >
              {reviewing ? "Confirm correction" : "Review correction"}
            </Button>
            <Button disabled={busy} onClick={back}>
              Back
            </Button>
          </>
        }
      >
        <div className="tf-directory-row">
          <RecordIdentity
            name={line.name}
            detail={
              reviewing
                ? "1 service"
                : "Original charge · " + money(originalCharge)
            }
          />
        </div>
        {reviewing ? (
          <>
            <div className="tf-review-value">
              <span>Original charge</span>
              <span>{money(before)}</span>
            </div>
            <div className="tf-review-value">
              <span>Corrected charge</span>
              <span>{money(after)}</span>
            </div>
            <div className="tf-review-value">
              <span>Customer credit</span>
              <span>{money(preview.refundAmount)}</span>
            </div>
            <div className="tf-review-value">
              <span>Reason</span>
              <span>{reason}</span>
            </div>
            <small className="checkout-note">
              A linked credit adjustment is generated after validation. No stock
              changes.
            </small>
            <details className="checkout-note">
              <summary>Credit-note eligibility review</summary>
              <label>
                <input
                  type="checkbox"
                  checked={legalReview}
                  disabled={locked}
                  onChange={(e) => setLegalReview(e.target.checked)}
                />
                I reviewed the original GST snapshot, statutory deadline,
                annual-return status and recipient tax treatment. This credit
                note is eligible.
              </label>
            </details>
          </>
        ) : (
          <>
            <div className="tf-review-value">
              <span>Previous corrections</span>
              <span>{money(previousAmount)}</span>
            </div>
            <EditableField label="Corrected amount">
              <input
                type="text"
                inputMode="decimal"
                aria-invalid={Boolean(estimateIssue)}
                value={priceText ? "₹" + priceText : ""}
                disabled={locked}
                onBlur={() => setPriceText(correctionPriceDisplay(price))}
                onChange={(e) => {
                  const next = e.target.value.replace(/^₹/, "");
                  setPriceText(next);
                  setPrice(correctionPriceInput(next));
                  setPreview(null);
                }}
              />
            </EditableField>
            <EditableField label="Reason">
              <input
                value={reason}
                disabled={locked}
                maxLength={2000}
                onChange={(e) => setReason(e.target.value)}
              />
            </EditableField>
            <div className="tf-review-value">
              <span>Reduction</span>
              <span>{money(amount)}</span>
            </div>
            <small className="checkout-note">
              No stock movement. Original invoice stays issued.
            </small>
            <details className="checkout-note">
              <summary>Other correction options</summary>
              <Button disabled={locked} onClick={() => setFullForm(true)}>
                Choose another item or settlement
              </Button>
            </details>
          </>
        )}
        {(error || estimateIssue) && (
          <p role="alert">{error || estimateIssue}</p>
        )}
      </FullScreenTask>
    );
  }
  return (
    <section className="tf-amount-correction" data-figma-node={adjustmentNode}>
      <TaskHeader
        title={adjustment ? "Amount adjustment" : "Correct amount"}
        context={
          adjustment && readOnly
            ? readOnly.reference + " · " + invoiceReference
            : invoiceReference + " · " + customer
        }
        back={"/sales?visit=" + visit + "&context=correction"}
        disabled={busy}
      />
      <div
        className={"tf-amount-scroll" + (readOnly ? " tf-amount-recorded" : "")}
      >
        {error ? (
          <div className="tf-amount-warning" role="alert">
            {error}
            {!record ? (
              <Button onClick={() => setAttempt((n) => n + 1)}>Retry</Button>
            ) : null}
          </div>
        ) : null}
        {!ready ? <p role="status">Opening issued invoice…</p> : null}
        {recoveryIssue ? (
          <p className="tf-amount-warning" role="alert">
            {recoveryIssue}
          </p>
        ) : null}
        {pending ? (
          <div className="tf-amount-warning" role="status">
            Check the original correction before changing it.
            <Button
              disabled={busy || Boolean(recoveryIssue)}
              onClick={() => void recover()}
            >
              Check saved result
            </Button>
            <Button
              disabled={busy || Boolean(recoveryIssue)}
              onClick={() => void recover(true)}
            >
              Retry same operation
            </Button>
          </div>
        ) : null}
        {ready && adjustment && !readOnly ? (
          <p role="alert">
            This adjustment could not be found in the original invoice history.
            Nothing can be edited here.
          </p>
        ) : null}
        {ready && record && !record.document.document.lines.length ? (
          <p className="tf-amount-warning" role="status">
            This issued invoice has no recorded items to correct. Its original
            history is unchanged; no new correction can be submitted.
          </p>
        ) : null}
        {readOnly && record ? (
          <>
            <RecordedCorrection
              record={record}
              entry={readOnly}
              refunds={refundState}
            />
            {refundIssue ? (
              <p className="tf-amount-warning" role="status">
                {refundIssue}
              </p>
            ) : null}
            {refundState?.next !== null && refundState?.next !== undefined ? (
              <Button
                variant="navigation"
                onClick={() => setRefundOffset(refundState.next!)}
              >
                Load older refund events
              </Button>
            ) : null}
          </>
        ) : !adjustment && record && line ? (
          <div className="tf-amount-fields">
            <div className="tf-amount-section-heading">
              <h2>Invoice item</h2>
              {record.document.document.lines.length > 1 ? (
                <select
                  aria-label="Invoice item"
                  disabled={locked}
                  value={lineId}
                  onChange={(e) => {
                    setLineId(e.target.value);
                    const next = record.document.document.lines.find(
                      (value) => value.id === e.target.value,
                    );
                    const originalPrice = String(
                      currentPrices[e.target.value] ?? next?.rate ?? "",
                    );
                    setPrice(originalPrice);
                    setPriceText(correctionPriceDisplay(originalPrice));
                    setPreview(null);
                  }}
                >
                  {record.document.document.lines.map((value) => (
                    <option key={value.id} value={value.id}>
                      {value.name}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
            <div className="tf-amount-original">
              <strong>{line.name}</strong>
              <small>
                {variantLabel(line)}
                {variantLabel(line) ? " · " : ""}
                {Number(line.qty)}{" "}
                {line.unit === "pcs" ? "pieces" : line.unit || "units"}
              </small>
              <p>
                Billed{" "}
                {record.lines?.find((value) => value.id === line.id)?.total !==
                undefined
                  ? money(
                      record.lines.find((value) => value.id === line.id)!.total,
                    )
                  : "amount not recorded"}
              </p>
            </div>
            {retainedLine?.returned ? (
              <p className="tf-amount-retained" role="status">
                {retainedLine.returned} returned · {retainedLine.kept} kept.
                Only kept units can be corrected.
              </p>
            ) : null}
            <label className="tf-amount-price">
              <span>Corrected unit price</span>
              <div>
                <small>
                  Originally{" "}
                  {money(currentPrices[line.id] ?? Number(line.rate))}
                </small>
                <div>
                  <span aria-hidden="true">₹</span>
                  <input
                    aria-label="Corrected unit price"
                    type="text"
                    inputMode="decimal"
                    disabled={locked}
                    value={priceText}
                    onBlur={() => setPriceText(correctionPriceDisplay(price))}
                    aria-invalid={Boolean(estimateIssue)}
                    onChange={(e) => {
                      setPriceText(e.target.value);
                      setPrice(correctionPriceInput(e.target.value));
                      setPreview(null);
                    }}
                  />
                </div>
              </div>
            </label>
            <label className="tf-amount-reason">
              <span>Reason</span>
              <input
                aria-label="Correction reason"
                value={reason}
                disabled={locked}
                onChange={(e) => setReason(e.target.value)}
                maxLength={2000}
              />
            </label>
            <div className="tf-amount-delta">
              <span>{due && due > 0 ? "Amount reduced" : "Overcharge"}</span>
              <strong>{money(amount)}</strong>
            </div>
            {refund !== undefined && (refund > 0 || due === 0) ? (
              <button
                type="button"
                className="tf-amount-settlement"
                aria-label="Change correction settlement"
                disabled={locked || !estimate}
                onClick={() =>
                  setSheet(
                    settlement === "Refund paid" ? "method" : "settlement",
                  )
                }
              >
                <span>Settlement</span>
                <strong>
                  {settlement === "Refund paid"
                    ? "Refund paid · " + methodName
                    : settlement}{" "}
                  <span aria-hidden="true">›</span>
                </strong>
              </button>
            ) : (
              <div className="tf-amount-settlement tf-amount-outstanding">
                <span>Outstanding after correction</span>
                <strong>
                  {due === undefined
                    ? "Not available"
                    : money(Math.max(0, due - amount))}
                </strong>
              </div>
            )}
            {settlement === "Refund paid" && Boolean(refund && refund > 0) ? (
              <label className="tf-amount-reference">
                <span>{payoutLabel}</span>
                <input
                  aria-label="Refund payment reference"
                  value={reference}
                  disabled={locked}
                  onChange={(e) => {
                    setReference(e.target.value);
                    setPaymentSent(false);
                  }}
                  maxLength={200}
                />
              </label>
            ) : null}
            {retainedLine?.kept === 0 ? (
              <p role="status">
                All units of this line have been returned. No retained amount
                remains to correct.
              </p>
            ) : null}
            {estimateIssue ? (
              <p role="alert" className="tf-amount-warning">
                {estimateIssue}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
      {ready && record && (!adjustment || readOnly) ? (
        <footer className="sales-v2-correction-footer">
          <strong>
            {readOnly
              ? readOnly.reference +
                " · " +
                money(readOnly.amount) +
                " reduction"
              : amount === 0
                ? "No amount change"
                : due && due > 0
                  ? money(amount) +
                    " less · due " +
                    money(Math.max(0, due - amount))
                  : money(amount) + " correction"}
          </strong>
          <Button
            variant="primary"
            loading={busy}
            disabled={
              readOnly ? busy : locked || !estimate || reason.trim().length < 3
            }
            onClick={
              readOnly
                ? () =>
                    router.push("/sales?visit=" + visit + "&context=correction")
                : () => void review()
            }
          >
            {readOnly ? "View original invoice" : "Review correction"}
          </Button>
        </footer>
      ) : null}
      {sheet === "settlement" ? (
        <div
          className="tf-amount-sheet tf-amount-settlement-sheet"
          data-figma-node={
            settlement === "Store credit" ? "2541:13151" : "2536:12670"
          }
        >
          <Sheet
            title={"Settle " + money(refund ?? amount) + " correction"}
            closeIconSrc={closeIcon}
            onClose={() => setSheet(null)}
          >
            <div className="tf-amount-options">
              {[
                [
                  "Refund later",
                  "Record " + money(refund ?? amount) + " owed, pay separately",
                ],
                ["Refund paid", "Cash, UPI or Bank already sent"],
                [
                  "Store credit",
                  "Add " +
                    money(refund ?? amount) +
                    " to " +
                    customer +
                    "’s account",
                ],
              ].map(([value, caption]) => (
                <button
                  type="button"
                  key={value}
                  disabled={
                    locked || (value === "Store credit" && !record?.customer_id)
                  }
                  onClick={() => {
                    if (value === "Refund paid") {
                      setSheet("method");
                      return;
                    }
                    setSettlement(value);
                    setPaymentSent(false);
                    setSheet(null);
                  }}
                >
                  <strong>
                    {value === "Refund paid" ? "Refund now" : value}
                  </strong>
                  <small>{caption}</small>
                </button>
              ))}
            </div>
            <p className="tf-amount-sheet-note">
              The original invoice remains issued.
            </p>
          </Sheet>
        </div>
      ) : null}
      {sheet === "method" ? (
        <div
          className="tf-amount-sheet tf-amount-method-sheet"
          data-figma-node="2536:12722"
        >
          <Sheet
            title={"Refund paid · " + money(refund ?? amount)}
            closeIconSrc={closeIcon}
            onClose={() => setSheet(null)}
          >
            <div className="tf-amount-options">
              {[
                ["Cash", "Cash already returned"],
                ["UPI", "UPI refund already transferred"],
                ["Bank transfer", "Bank refund already transferred"],
              ].map(([value, caption]) => (
                <button
                  type="button"
                  key={value}
                  disabled={locked}
                  onClick={() => {
                    setMethod(value);
                    setSettlement("Refund paid");
                    setPaymentSent(false);
                    setSheet(null);
                  }}
                >
                  <strong>{value === "Bank transfer" ? "Bank" : value}</strong>
                  <small>{caption}</small>
                </button>
              ))}
            </div>
            <p className="tf-amount-sheet-note">
              Only record a refund after payment has been sent.
            </p>
          </Sheet>
        </div>
      ) : null}
      {sheet === "approval" ? (
        <div
          className="tf-amount-sheet tf-amount-approval-sheet"
          data-figma-node="2536:13105"
        >
          <Sheet
            title="Approval required"
            headerAction={<span />}
            onClose={() => setSheet(null)}
          >
            <p>This amount correction requires an authorized approver.</p>
            <Button
              variant="primary"
              onClick={() =>
                router.push("/sales?visit=" + visit + "&context=correction")
              }
            >
              Back to invoice
            </Button>
          </Sheet>
        </div>
      ) : null}
      {sheet === "review" && preview ? (
        <div
          className="tf-amount-sheet tf-amount-review-sheet"
          data-figma-node={
            preview.refundAmount
              ? settlement === "Store credit"
                ? "2536:12817"
                : settlement === "Refund paid"
                  ? "2536:12860"
                  : "2536:12774"
              : "2536:12990"
          }
        >
          <Sheet
            title="Review correction"
            closeIconSrc={closeIcon}
            paused={busy || Boolean(pending)}
            onClose={() => setSheet(null)}
          >
            <div className="tf-amount-review-card">
              <strong>
                {line?.name} · {retainedLine?.kept ?? Number(line?.qty)}{" "}
                {retainedLine?.returned
                  ? "kept pieces"
                  : line?.unit === "pcs"
                    ? "pieces"
                    : line?.unit || "units"}
              </strong>
              <div>
                <span>Original line amount</span>
                <b>
                  {Number.isFinite(before) ? money(before) : "Not recorded"}
                </b>
              </div>
              <div>
                <span>Corrected line amount</span>
                <b>{Number.isFinite(after) ? money(after) : "Not recorded"}</b>
              </div>
              <div className="tf-amount-review-reduction">
                <span>Reduction</span>
                <b>−{money(preview.preview.amount)}</b>
              </div>
              <div className="tf-amount-review-settlement">
                <span>
                  {preview.refundAmount ? "Settlement" : "New outstanding"}
                </span>
                <b>{settlementDetail}</b>
              </div>
            </div>
            <p className="tf-amount-review-reason">Reason · {reason}</p>
            <Button
              variant="primary"
              loading={busy}
              disabled={
                locked ||
                !canCorrect ||
                !legalReview ||
                (preview.refundAmount > 0 &&
                  settlement === "Refund paid" &&
                  !paymentSent)
              }
              onClick={() => void confirm()}
            >
              Confirm correction
            </Button>
            <details className="tf-amount-eligibility">
              <summary>Credit-note eligibility review</summary>
              <p>
                {preview.refundAmount
                  ? settlement === "Refund later"
                    ? "Refund can be paid separately."
                    : settlement === "Store credit"
                      ? money(preview.refundAmount) +
                        " added to " +
                        customer +
                        "’s credit."
                      : reference + " · already paid"
                  : "No cash refunded or stock changed."}
              </p>
              <label>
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
              {preview.refundAmount > 0 && settlement === "Refund paid" ? (
                <label>
                  <input
                    type="checkbox"
                    checked={paymentSent}
                    disabled={locked}
                    onChange={(e) => setPaymentSent(e.target.checked)}
                  />
                  I confirm this refund was actually sent.
                </label>
              ) : null}
            </details>
          </Sheet>
        </div>
      ) : null}
    </section>
  );
}
function RecordedCorrection({
  record,
  entry,
  refunds,
}: {
  record: VisitRecord;
  entry: SalesFinancialState["adjustments"][number];
  refunds: RefundState | null;
}) {
  const reference =
      record.invoice_number ||
      String(record.document.document.h.issued_invoice_number || "Invoice"),
    customer = String(record.document.document.h.customer_name || "Walk-in");
  return (
    <>
      <h2 className="tf-amount-customer">{customer}</h2>
      <p className="tf-amount-issued">Issued invoice {reference}</p>
      {entry.snapshot.lines.map((changed) => {
        const line = record.document.document.lines.find(
            (value) => value.id === changed.lineId,
          ),
          allocation = entry.snapshot.allocations?.find(
            (value) => value.lineId === changed.lineId,
          );
        const before = allocation
          ? allocation.before.amount / 100
          : entry.snapshot.original.lines.find(
              (value) => value.id === changed.lineId,
            )?.amount! / 100;
        const after = allocation
          ? allocation.after.amount / 100
          : entry.snapshot.revised.lines.find(
              (value) => value.id === changed.lineId,
            )?.amount! / 100;
        return (
          <div className="tf-amount-record-card" key={changed.lineId}>
            <strong>
              {line?.name || "Original invoice item"}
              {line && variantLabel(line) ? " · " + variantLabel(line) : ""}
            </strong>
            <small>
              {changed.quantity}{" "}
              {allocation?.returned
                ? "kept pieces"
                : line?.unit === "pcs"
                  ? "pieces"
                  : line?.unit || "units"}
            </small>
            <div>
              <span>Original amount</span>
              <b>{Number.isFinite(before) ? money(before) : "Not recorded"}</b>
            </div>
            <div>
              <span>Corrected amount</span>
              <b>{Number.isFinite(after) ? money(after) : "Not recorded"}</b>
            </div>
            <div className="tf-amount-record-reduction">
              <span>Amount reduced</span>
              <b>
                {Number.isFinite(before) && Number.isFinite(after)
                  ? money(before - after)
                  : "Not recorded"}
              </b>
            </div>
          </div>
        );
      })}
      <h3 className="tf-amount-record-reason">Reason</h3>
      <p className="tf-amount-reason-text">{entry.reason}</p>
      <p className="tf-amount-record-settlement">
        {correctionSettlementText(entry, refunds)}
      </p>
    </>
  );
}
