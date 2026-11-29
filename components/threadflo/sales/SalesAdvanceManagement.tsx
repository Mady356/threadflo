"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import type { SalesOrder } from "@/lib/threadflo/sales-order";
import {
  readAdvanceManagementIntent,
  readAdvanceManagementResult,
  readAdvanceManagementState,
  readAdvanceManagementTargets,
  type AdvanceManagementEvent,
  type AdvanceManagementIntent,
  type AdvanceManagementMethod,
  type AdvanceManagementPayable,
  type AdvanceManagementRequest,
  type AdvanceManagementResult,
  type AdvanceManagementState,
  type AdvanceManagementTarget,
} from "@/lib/threadflo/sales-advance-management";
import {
  canClearAdvanceRejection,
  readAdvanceReconciliation,
  readAdvanceRecovery,
} from "@/lib/threadflo/sales-advance-management-recovery";
import { SalesReturnDocumentView } from "./SalesReturnDocumentView";
import { OrderAdvanceHistory } from "./OrderAdvanceHistory";
import { FullScreenTask } from "../FullScreenTask";
import {
  Button,
  DirectoryRecord,
  Field,
  Sheet,
  TaskHeader,
  money,
} from "../ui";
import "./advance-management.css";

const choiceClose = "/approved/icons/advance-choice-close.svg";
const reviewClose = "/approved/icons/advance-review-close.svg";
type Mode = "ledger" | "refund" | "transfer" | "payout";
type Panel = "manage" | "method" | "targets" | "search" | "review" | null;
const labelMethod = (method: AdvanceManagementMethod) =>
  method === "Bank transfer" ? "Bank" : method;
const dateLabel = (date: string) =>
  new Date(date + "T12:00:00").toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const object = (v: unknown): v is Record<string, unknown> =>
  Boolean(v && typeof v === "object" && !Array.isArray(v));
const numeric = (text: string) => text.replace(/[₹,\s]/g, "");
const currencyInput = (text: string) => {
  const plain = numeric(text);
  return plain && Number.isFinite(Number(plain))
    ? "₹" + Number(plain).toLocaleString("en-IN", { maximumFractionDigits: 2 })
    : text;
};

function AdvanceEvent({
  event,
  source,
  onPayout,
  disabled,
}: {
  event: AdvanceManagementEvent;
  source: AdvanceManagementState;
  onPayout?: () => void;
  disabled?: boolean;
}) {
  const method = event.method === "Bank transfer" ? "Bank" : event.method;
  const title =
    event.kind === "received"
      ? "Advance received on order"
      : event.kind === "applied"
        ? `Applied to ${event.reference || "linked invoice"}`
        : event.kind === "refund_due"
          ? "Refund due · pending payout"
          : event.kind === "refund_paid"
            ? `Refund paid${method ? " · " + method : ""}`
            : event.kind === "transfer_out"
              ? `Transferred to ${event.targetOrderReference || "linked order"}`
              : event.kind === "transfer_in"
                ? `Transferred from ${event.sourceOrderReference || "linked order"}`
                : "Store credit recorded";
  const quantities = Object.entries(event.quantities);
  const isPieces =
    quantities.length === 1 &&
    ["pc", "pcs", "piece", "pieces"].includes(quantities[0][0].toLowerCase());
  const quantity = isPieces
    ? `${quantities[0][1]} ${event.ready && event.custom ? "mixed" : event.custom ? "finished custom" : "ready-made"} pieces`
    : quantities.map(([unit, n]) => `${n} ${unit}`).join(" · ");
  const detail =
    event.kind === "received"
      ? `Source ${source.order.reference}`
      : event.kind === "applied"
        ? `${quantity ? quantity + " · " : ""}${event.invoiceOrdinal === 1 ? "first invoice" : event.invoiceOrdinal === 2 ? "second invoice" : "linked invoice"}`
        : event.kind === "refund_due"
          ? `Refund adjustment · linked to ${source.order.reference}`
          : event.kind === "refund_paid"
            ? `${method || "Actual"} payout confirmed${event.reference ? " · " + event.reference : ""}`
            : event.kind === "transfer_out"
              ? `${source.order.customer.name} · same-customer order`
              : event.kind === "transfer_in"
                ? "Existing advance · no new payment"
                : event.reference || "Linked source credit";
  const footnote =
    event.kind === "received"
      ? "Separate recorded payment"
      : event.kind === "applied"
        ? event.remainingAfter === null
          ? "Original invoice allocation"
          : `${money(event.remainingAfter)} still available`
        : event.kind === "refund_due"
          ? event.payableRemaining === 0
            ? "Refund settled by actual payout"
            : "No money marked paid"
          : event.kind === "refund_paid"
            ? "Payout source retained · no duplicate cash"
            : event.kind.startsWith("transfer_")
              ? "Linked allocation · no new payment"
              : "Original source preserved";
  const contents = (
    <>
      <div>
        <strong>{title}</strong>
        <b>
          {["received", "transfer_in"].includes(event.kind) ? "+" : "−"}
          {money(event.amount)}
        </b>
      </div>
      <p>{detail}</p>
      <small>{footnote}</small>
    </>
  );
  return onPayout ? (
    <Button
      variant="navigation"
      className="advance-event advance-payable-event"
      disabled={disabled}
      onClick={onPayout}
    >
      {contents}
    </Button>
  ) : event.kind === "applied" && event.visitId ? (
    <Link className="advance-event" href={`/sales?visit=${event.visitId}`}>
      {contents}
    </Link>
  ) : event.kind === "transfer_out" && event.targetOrderId ? (
    <Link
      className="advance-event"
      href={`/sales/orders/fulfilment?id=${event.targetOrderId}&entity=${source.entity}&view=advance`}
    >
      {contents}
    </Link>
  ) : (
    <article className="advance-event">{contents}</article>
  );
}

function Choice({
  title,
  detail,
  onClick,
  disabled,
  compact = false,
}: {
  title: string;
  detail: string;
  onClick: () => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  return (
    <Button
      variant="navigation"
      className={`advance-choice${compact ? " advance-choice-method" : ""}`}
      disabled={disabled}
      onClick={onClick}
    >
      <span>
        <strong>{title}</strong>
        <small>{detail}</small>
      </span>
      {compact ? <span aria-hidden="true">›</span> : null}
    </Button>
  );
}

export function SalesAdvanceManagement(props: {
  order: SalesOrder;
  locked: boolean;
  busy?: boolean;
}) {
  const auth = useAuth();
  return (
    <AdvanceManagementWorkspace
      key={[
        auth.user?.businessId,
        auth.user?.id,
        props.order.entity,
        props.order.id,
      ].join(":")}
      {...props}
    />
  );
}

function AdvanceManagementWorkspace({
  order,
  locked,
  busy: outerBusy = false,
}: {
  order: SalesOrder;
  locked: boolean;
  busy?: boolean;
}) {
  const router = useRouter(),
    auth = useAuth();
  const business = auth.user?.businessId || "",
    actor = auth.user?.id || "";
  const key = `threadflo:advance-management:v2:${business}:${actor}:${order.entity}:${order.id}`;
  const [data, setData] = useState<AdvanceManagementState | null>(null);
  const [mode, setMode] = useState<Mode>("ledger"),
    [panel, setPanel] = useState<Panel>(null);
  const [amount, setAmount] = useState(""),
    [handling, setHandling] = useState<"later" | AdvanceManagementMethod>(
      "later",
    );
  const [reference, setReference] = useState(""),
    [target, setTarget] = useState<AdvanceManagementTarget | null>(null);
  const [payable, setPayable] = useState<AdvanceManagementPayable | null>(null);
  const [pending, setPending] = useState<AdvanceManagementIntent | null>(null);
  const [review, setReview] = useState<AdvanceManagementIntent | null>(null);
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [recoveryError, setRecoveryError] = useState(""),
    [stale, setStale] = useState(false),
    [refresh, setRefresh] = useState(0);
  const [query, setQuery] = useState(""),
    [targets, setTargets] = useState<AdvanceManagementTarget[]>([]);
  const [targetNext, setTargetNext] = useState<number | null>(null),
    [targetOffset, setTargetOffset] = useState(0);
  const [targetLoading, setTargetLoading] = useState(false),
    [targetError, setTargetError] = useState("");
  const [previousAvailable, setPreviousAvailable] = useState<number | null>(
    null,
  );
  const [showPayoutDocument, setShowPayoutDocument] = useState(false);
  const [lastResult, setLastResult] = useState<AdvanceManagementResult | null>(
    null,
  );
  const [last, setLast] = useState<AdvanceManagementRequest | null>(null);
  const lock = useRef(false),
    mounted = useRef(true),
    scroll = useRef<HTMLDivElement>(null),
    targetRows = useRef<AdvanceManagementTarget[]>([]);
  const paused = busy || outerBusy,
    scope = { entity: order.entity, orderId: order.id };
  const endpoint =
    "/api/sales/advance-aftercare?" +
    new URLSearchParams({
      entity: order.entity,
      order: order.id,
      management: "1",
    });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!business || !actor) return;
    try {
      const raw = localStorage.getItem(key);
      if (raw)
        setPending(
          readAdvanceRecovery(JSON.parse(raw), {
            business,
            actor,
            entity: order.entity,
            orderId: order.id,
          }).intent,
        );
    } catch {
      setRecoveryError(
        "The retained advance request could not be verified. Keep this device data; no replacement request can be recorded.",
      );
    }
  }, [key, business, actor, order.entity, order.id]);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError("");
    void fetch(endpoint + "&offset=0", {
      cache: "no-store",
      signal: abort.signal,
    })
      .then(async (response) => {
        const body: unknown = await response.json();
        if (!response.ok)
          throw Error(
            object(body) && typeof body.error === "string"
              ? body.error
              : "Original order advance unavailable.",
          );
        const source = readAdvanceManagementState(body, {
          entity: order.entity,
          orderId: order.id,
        });
        if (!abort.signal.aborted) setData(source);
      })
      .catch((e: unknown) => {
        if (!abort.signal.aborted)
          setError(
            e instanceof Error
              ? e.message
              : "Original order advance unavailable.",
          );
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [endpoint, refresh, order.entity, order.id]);
  useEffect(() => {
    if ((panel !== "targets" && panel !== "search") || !data) return;
    const abort = new AbortController(),
      customerId = data.order.customer.id;
    if (!customerId) {
      setTargetError("Verify the original customer before choosing an order.");
      return;
    }
    setTargetLoading(true);
    setTargetError("");
    const delay = setTimeout(
      () => {
        void fetch(
          endpoint +
            "&targets=1&" +
            new URLSearchParams({ q: query, offset: String(targetOffset) }),
          { cache: "no-store", signal: abort.signal },
        )
          .then(async (response) => {
            const body: unknown = await response.json();
            if (!response.ok)
              throw Error(
                object(body) && typeof body.error === "string"
                  ? body.error
                  : "Eligible orders unavailable.",
              );
            const page = readAdvanceManagementTargets(
              body,
              { entity: order.entity, orderId: order.id, customerId },
              query,
              targetOffset,
            );
            if (!abort.signal.aborted) {
              if (
                targetOffset &&
                page.targets.some((row) =>
                  targetRows.current.some((old) => old.id === row.id),
                )
              )
                throw Error(
                  "Eligible order pages changed. Search again before selecting.",
                );
              targetRows.current = targetOffset
                ? [...targetRows.current, ...page.targets]
                : page.targets;
              setTargets(targetRows.current);
              setTargetNext(page.next);
            }
          })
          .catch((e: unknown) => {
            if (!abort.signal.aborted)
              setTargetError(
                e instanceof Error ? e.message : "Eligible orders unavailable.",
              );
          })
          .finally(() => {
            if (!abort.signal.aborted) setTargetLoading(false);
          });
      },
      query ? 200 : 0,
    );
    return () => {
      clearTimeout(delay);
      abort.abort();
    };
  }, [panel, endpoint, query, targetOffset, data, order.entity, order.id]);
  const value = Number(numeric(amount));
  const available =
    mode === "payout" ? (payable?.remaining ?? 0) : (data?.remaining ?? 0);
  const validAmount =
    numeric(amount) !== "" &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= available &&
    Math.abs(value * 100 - Math.round(value * 100)) < 1e-5;
  const editable =
    !locked &&
    !paused &&
    !pending &&
    !recoveryError &&
    !loading &&
    !error &&
    !stale;
  const method = handling === "later" ? "Cash" : handling,
    methodLabel = labelMethod(method);
  const back = `/sales/orders/fulfilment?id=${order.id}&entity=${order.entity}&view=progress`;
  const source = data
    ? `${data.order.reference} · ${data.order.customer.name}`
    : `${order.reference} · ${order.customer.name}`;

  function enter(next: Mode, due?: AdvanceManagementPayable) {
    if (!editable || !data) return;
    setMode(next);
    setPanel(null);
    setAmount(currencyInput(String(due ? due.remaining : data.remaining)));
    setHandling(next === "payout" ? "Cash" : "later");
    setReference("");
    setTarget(null);
    setPayable(due || null);
    setReview(null);
    scroll.current?.scrollTo(0, 0);
  }
  function close() {
    if (!paused) setPanel(null);
  }
  function leave() {
    if (paused) return;
    if (mode !== "ledger" && !pending) {
      setMode("ledger");
      setPanel(null);
      setReview(null);
    } else router.push(back);
  }
  function retain(intent: AdvanceManagementIntent | null) {
    // Never overwrite malformed retained data or permit a write without durable identity.
    if (recoveryError) throw Error(recoveryError);
    if (intent)
      localStorage.setItem(
        key,
        JSON.stringify({ version: 1, business, actor, intent }),
      );
    else localStorage.removeItem(key);
    setPending(intent);
  }
  function accept(
    result: AdvanceManagementResult,
    intent: AdvanceManagementIntent,
  ) {
    retain(null);
    setData(result.state);
    setLastResult(result);
    setShowPayoutDocument(result.action === "refund_payment");
    setLast(intent.request);
    setStale(false);
    setReview(null);
    setMode("ledger");
    setPanel(null);
    setError("");
    scroll.current?.scrollTo(0, 0);
  }
  async function send(
    intent: AdvanceManagementIntent,
    first: boolean,
    confirmedAbsent = false,
  ) {
    try {
      const response = await fetch("/api/sales/advance-aftercare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(intent),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        if (
          canClearAdvanceRejection(
            first,
            response.status,
            body,
            confirmedAbsent,
          )
        ) {
          retain(null);
          setPanel(null);
          setReview(null);
          setMode("ledger");
          if (response.status === 409) {
            setPreviousAvailable(data?.remaining ?? null);
            setStale(true);
            setRefresh((n) => n + 1);
          }
        }
        throw Error(
          object(body) && typeof body.error === "string"
            ? body.error
            : "The original advance request could not be confirmed.",
        );
      }
      accept(readAdvanceManagementResult(body, intent), intent);
    } catch (e) {
      if (mounted.current) {
        // An unconfirmed result is a recovery state, not another editable review.
        // Retain the exact intent while exposing its scoped reconciliation control.
        setPanel(null);
        setReview(null);
        setMode("ledger");
        setError(
          e instanceof Error
            ? e.message
            : "Keep the original advance request until its result is confirmed.",
        );
      }
    }
  }
  async function confirm() {
    if (!review || !editable || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      retain(review);
      await send(review, true);
    } catch {
      setRecoveryError(
        "This device could not retain the original advance request. Nothing new was sent.",
      );
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function reconcile() {
    if (!pending || lock.current || recoveryError) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        endpoint + "&operation=" + pending.operation,
        { cache: "no-store" },
      );
      const body: unknown = await response.json();
      if (!response.ok)
        throw Error(
          object(body) && typeof body.error === "string"
            ? body.error
            : "The original operation is still unavailable.",
        );
      const found = readAdvanceReconciliation(body, pending);
      if (found.confirmedAbsent) {
        if (locked)
          throw Error(
            "The original request was not applied. An authorised manager must review this same retained request before retrying.",
          );
        await send(pending, false, true);
      } else accept(found.result, pending);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Keep the unchanged original request.",
      );
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function openReview() {
    if (
      !data ||
      !editable ||
      !validAmount ||
      (mode === "transfer" && !target) ||
      (mode !== "transfer" &&
        handling !== "later" &&
        (!reference.trim() || reference.length > 200))
    )
      return;
    const base = {
      version: 2 as const,
      orderRevision: data.orderRevision,
      fulfilmentRevision: data.fulfilmentRevision,
      amount: value,
      date: accountingToday(),
    };
    let request: AdvanceManagementRequest;
    if (mode === "transfer" && target)
      request = {
        ...base,
        action: "transfer",
        targetOrderId: target.id,
        targetRevision: target.revision,
        targetFulfilmentRevision: target.fulfilmentRevision,
      };
    else if (mode === "payout" && payable)
      request = {
        ...base,
        action: "refund_payment",
        payableId: payable.id,
        payableRevision: payable.revision,
        method,
        reference,
        sent: true,
      };
    else
      request =
        handling === "later"
          ? { ...base, action: "refund_due" }
          : { ...base, action: "refund_paid", method, reference, sent: true };
    setReview(
      readAdvanceManagementIntent({
        version: 2,
        entity: order.entity,
        orderId: order.id,
        operation: crypto.randomUUID(),
        request,
      }),
    );
    scroll.current?.scrollTo(0, 0);
    setPanel("review");
  }
  async function moreEvents() {
    if (!data || data.next === null || loading) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(endpoint + "&offset=" + data.next, {
        cache: "no-store",
      });
      if (!response.ok) throw Error("Original advance history unavailable.");
      const page = readAdvanceManagementState(
        await response.json(),
        scope,
        data.next,
      );
      if (
        page.snapshot !== data.snapshot ||
        page.events.some((e) =>
          data.events.some((old) => old.kind === e.kind && old.id === e.id),
        )
      )
        throw Error(
          "Advance history changed. Refresh the original balance before continuing.",
        );
      setData({
        ...data,
        events: [...data.events, ...page.events],
        next: page.next,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Advance history unavailable.");
    } finally {
      setLoading(false);
    }
  }

  const dueRows = data?.payables.filter((row) => row.remaining > 0) || [];
  const lastMethod = last && "method" in last ? labelMethod(last.method) : null;
  const ledgerNote = stale
    ? "Advance balance changed. Recheck before continuing."
    : data?.refundDue
      ? `${money(data.refundDue)} remains owed until actual refund payment is recorded.`
      : last?.action === "transfer"
        ? "No new cash received. Transfer remains linked to both Sales Orders."
        : lastMethod
          ? lastMethod === "Cash"
            ? "Actual cash returned; original receipt and order preserved."
            : `Actual ${lastMethod} refund recorded and linked to original order.`
          : "Only available amounts can be refunded or transferred.";
  const summaryDetail =
    mode === "payout"
      ? "Advance already adjusted · no second deduction"
      : stale
        ? "Balance changed · attempted action not posted"
        : mode === "ledger" && data?.refundDue
          ? `${money(data.applied)} applied · ${money(data.refundDue)} refund due`
          : mode === "ledger" && last?.action === "transfer"
            ? `${money(data?.applied || 0)} applied · ${money(data?.transferOut || 0)} transferred`
            : mode === "ledger" && lastMethod
              ? `${money(data?.applied || 0)} applied · ${money(data?.refunded || 0)} refunded`
              : `${money(data?.received || 0)} collected · ${money(data?.applied || 0)} applied`;
  const formNote =
    mode === "transfer"
      ? "A transfer reallocates liability; it does not collect money."
      : mode === "payout"
        ? `Record actual ${methodLabel} payment once; this settles refund due.`
        : handling === "later"
          ? `This creates ${money(validAmount ? value : 0)} refundable. Payout is recorded separately.`
          : handling === "Cash"
            ? "Cash must have been returned before recording a paid refund."
            : handling === "UPI"
              ? "Money already sent using UPI; verify actual payout reference."
              : "Money already transferred by bank; verify actual payout reference.";
  const title =
    mode === "ledger"
      ? "Order advance"
      : mode === "transfer"
        ? "Transfer advance"
        : mode === "payout"
          ? "Record refund payout"
          : "Refund advance";
  const canReview =
    editable &&
    validAmount &&
    (mode === "transfer"
      ? Boolean(target)
      : handling === "later" ||
        Boolean(reference.trim() && reference.length <= 200));
  const node =
    panel === "manage"
      ? "2761:13812"
      : panel === "targets"
        ? "2761:13956"
        : panel === "search"
          ? "2762:14948"
          : panel === "method"
            ? mode === "payout"
              ? "2762:15104"
              : "2761:13860"
            : panel === "review"
              ? mode === "transfer"
                ? "2761:13980"
                : mode === "payout"
                  ? handling === "UPI"
                    ? "2762:15179"
                    : handling === "Bank transfer"
                      ? "2762:15223"
                      : "2762:14443"
                  : handling === "later"
                    ? "2761:13884"
                    : handling === "UPI"
                      ? "2762:14660"
                      : handling === "Bank transfer"
                        ? "2762:14703"
                        : "2761:14052"
              : mode === "transfer"
                ? target
                  ? "2762:14550"
                  : "2761:13932"
                : mode === "payout"
                  ? handling === "UPI"
                    ? "2762:15129"
                    : handling === "Bank transfer"
                      ? "2762:15154"
                      : "2762:14400"
                  : mode === "refund"
                    ? handling === "UPI"
                      ? "2762:14574"
                      : handling === "Bank transfer"
                        ? "2762:14617"
                        : handling === "Cash"
                          ? "2762:14924"
                          : "2761:13836"
                    : stale
                      ? "2761:14028"
                      : last?.action === "transfer"
                        ? "2761:14004"
                        : lastMethod === "UPI"
                          ? "2762:14746"
                          : lastMethod === "Bank"
                            ? "2762:14771"
                            : lastMethod
                              ? "2761:14076"
                              : data?.refundDue
                                ? "2761:13908"
                                : "2761:13788";
  const reviewRequest = review?.request;
  const reviewTransfer = reviewRequest?.action === "transfer",
    reviewDue = reviewRequest?.action === "refund_due",
    reviewPayout = reviewRequest?.action === "refund_payment";
  const reviewMethod =
    reviewRequest && "method" in reviewRequest
      ? labelMethod(reviewRequest.method)
      : "Cash";
  const reviewValue = reviewRequest?.amount || 0;
  const reviewTitle = reviewTransfer
    ? "Review advance transfer"
    : reviewDue
      ? "Review advance refund"
      : reviewPayout
        ? reviewMethod === "Cash"
          ? "Review refund payout"
          : `Review ${reviewMethod} payout`
        : `Review ${reviewMethod.toLowerCase() === "cash" ? "cash" : reviewMethod} refund`;
  const confirmLabel = reviewTransfer
    ? "Confirm transfer"
    : reviewDue
      ? "Confirm refund due"
      : reviewPayout
        ? `Record ${money(reviewValue)}${reviewMethod === "Cash" ? "" : " " + reviewMethod} payout`
        : `Confirm ${money(reviewValue)}${reviewMethod === "Cash" ? " refunded" : " " + reviewMethod + " refund"}`;

  const editing = mode !== "ledger";
  const approvalNode = reviewDue
    ? "2959:32050"
    : reviewTransfer
      ? "2959:32287"
      : reviewPayout
        ? "2959:32165"
        : null;
  const formNode =
    mode === "payout"
      ? "2959:32127"
      : mode === "transfer"
        ? "2959:32248"
        : mode === "refund" && handling === "later"
          ? "2959:32015"
          : null;
  const showOutcome =
    mode === "ledger" &&
    data &&
    !pending &&
    !recoveryError &&
    (stale ||
      last?.action === "transfer" ||
      last?.action === "refund_payment" ||
      (data.refundDue > 0 && data.remaining === 0 && dueRows.length === 1));
  const transferEvent =
    last?.action === "transfer" &&
    lastResult?.state.events.find(
      (event) =>
        event.kind === "transfer_out" &&
        event.targetOrderId === last.targetOrderId &&
        lastResult.allocations.some(
          (allocation) => allocation.transferId === event.id,
        ),
    );
  const outcomeNode = !showOutcome
    ? null
    : stale
      ? "2959:32386"
      : last?.action === "transfer"
        ? "2959:32330"
        : last?.action === "refund_payment"
          ? "2959:32202"
          : "2959:32088";
  const activeNode =
    panel === "review" ? approvalNode : !panel ? formNode || outcomeNode : null;
  const viewTitle =
    mode === "payout"
      ? "Record payout"
      : showOutcome && !stale
        ? last?.action === "transfer"
          ? "Advance transfer"
          : last?.action === "refund_payment"
            ? "Refund receipt"
            : "Advance refund"
        : title;
  const valueRow = (label: string, value: string) => (
    <div className="advance-value">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
  const openTargets = () => {
    setQuery("");
    setTargetOffset(0);
    setTargets([]);
    setPanel("targets");
  };
  const originalHistory =
    mode === "ledger" &&
    Boolean(
      data &&
      !stale &&
      !pending &&
      !last &&
      !showOutcome &&
      !data.resolved &&
      !data.transferIn &&
      !data.transferOut,
    );
  function historyRows() {
    if (!data) return null;
    return (
      <>
        {" "}
        {data.events.map((event) => (
          <AdvanceEvent
            key={event.kind + event.id}
            event={event}
            source={data}
            disabled={!editable}
            onPayout={
              event.kind === "refund_due" &&
              event.payableId &&
              dueRows.some((due) => due.id === event.payableId)
                ? () =>
                    enter(
                      "payout",
                      dueRows.find((due) => due.id === event.payableId)!,
                    )
                : undefined
            }
          />
        ))}
        {!data.events.length ? (
          <p className="advance-note">
            No advance activity recorded for this order.
          </p>
        ) : null}
        {data.next !== null ? (
          <Button
            disabled={paused || loading}
            onClick={() => void moreEvents()}
          >
            Show more advance events
          </Button>
        ) : null}
        <p className="advance-note">{ledgerNote}</p>
        {dueRows.length > 1 ? (
          <div className="advance-payables">
            {dueRows.map((row) => (
              <Choice
                key={row.id}
                title={`Refund due · ${money(row.remaining)}`}
                detail={`${dateLabel(row.date)} · Record actual payout`}
                disabled={!editable}
                onClick={() => enter("payout", row)}
              />
            ))}
          </div>
        ) : null}
      </>
    );
  }
  if (showPayoutDocument && lastResult?.action === "refund_payment")
    return (
      <div className="tf-advance-management" data-figma-node="2959:32202">
        <SalesReturnDocumentView
          visit={order.id}
          event={lastResult.operation}
          advance={{
            endpoint:
              endpoint +
              "&operation=" +
              lastResult.operation +
              "&document=refund",
            onBack: () => setShowPayoutDocument(false),
          }}
        />
      </div>
    );
  return (
    <div
      className="tf-advance-management"
      data-figma-node={
        panel === "manage"
          ? "2959:31984"
          : activeNode || (originalHistory ? "2959:31931" : node)
      }
      aria-busy={paused || undefined}
    >
      <TaskHeader
        title={viewTitle}
        context={
          originalHistory || editing || showOutcome
            ? mode === "payout"
              ? order.reference + " · Refund due"
              : showOutcome && (stale || last?.action === "refund_payment")
                ? order.reference
                : last?.action === "transfer" &&
                    (transferEvent || target?.id === last.targetOrderId)
                  ? order.reference +
                    " → " +
                    ((transferEvent && transferEvent.targetOrderReference) ||
                      target?.reference ||
                      "Linked order")
                  : source
            : undefined
        }
        backIcon="invoice-wholesale"
        onBack={leave}
        disabled={paused}
      />
      <div
        className={
          originalHistory
            ? "advance-scroll advance-ledger-scroll"
            : "advance-scroll"
        }
        ref={scroll}
      >
        {recoveryError ? (
          <p className="advance-alert" role="alert">
            {recoveryError}
          </p>
        ) : null}
        {error ? (
          <div className="advance-alert" role="alert">
            <p>{error}</p>
            {!pending ? (
              <Button
                disabled={paused || loading}
                onClick={() => setRefresh((n) => n + 1)}
              >
                Reload original balance
              </Button>
            ) : null}
          </div>
        ) : null}
        {pending ? (
          <section className="advance-recovery">
            <strong>Original advance request retained</strong>
            <p>
              No new payment or transfer is assumed. Check this unchanged
              request before continuing.
            </p>
            <p>
              {pending.request.action.replaceAll("_", " ")} ·{" "}
              {money(pending.request.amount)}
            </p>
            <Button
              disabled={paused || Boolean(recoveryError)}
              loading={busy}
              onClick={() => void reconcile()}
            >
              Check original advance request
            </Button>
          </section>
        ) : null}
        {!data && loading ? (
          <p role="status">Opening original order advance…</p>
        ) : null}
        {data && originalHistory ? (
          <OrderAdvanceHistory
            data={data}
            loading={loading}
            onMore={() => void moreEvents()}
          />
        ) : data ? (
          <div
            className={
              formNode || showOutcome
                ? "advance-content advance-current-content"
                : "advance-content"
            }
          >
            {editing && formNode ? (
              valueRow(
                mode === "payout" ? "Refund due" : "Available",
                money(available),
              )
            ) : showOutcome ? (
              <div className="advance-outcome">
                <p className="order-fulfilment-status">
                  {stale
                    ? "Advance no longer available"
                    : last?.action === "transfer"
                      ? "Recorded"
                      : last?.action === "refund_payment"
                        ? "Refund payout recorded"
                        : "Refund due · not paid"}
                </p>
                {stale ? (
                  <>
                    {previousAvailable !== null &&
                      valueRow(
                        "Previously available",
                        money(previousAvailable),
                      )}
                    {valueRow(
                      "Available now",
                      loading || error
                        ? "Checking balance…"
                        : money(data.remaining),
                    )}
                    <p className="advance-note">
                      No refund or transfer recorded. Refresh the linked advance
                      before continuing.
                    </p>
                  </>
                ) : last?.action === "transfer" ? (
                  <>
                    {valueRow("Customer", data.order.customer.name)}
                    {valueRow("Transferred", money(last.amount))}
                    {valueRow(
                      "Source remaining",
                      money(lastResult?.state.remaining ?? data.remaining),
                    )}
                    {valueRow("Target increase", money(last.amount))}
                    <DirectoryRecord
                      name="Source order"
                      detail={order.reference}
                      onClick={() => router.push(back)}
                    />
                    <DirectoryRecord
                      name="Destination order"
                      detail={
                        transferEvent
                          ? transferEvent.targetOrderReference ||
                            "Open linked order"
                          : target?.reference || "Open linked order"
                      }
                      onClick={() =>
                        router.push(
                          `/sales/orders/fulfilment?id=${last.targetOrderId}&entity=${order.entity}&view=progress`,
                        )
                      }
                    />
                  </>
                ) : last?.action === "refund_payment" ? (
                  <>
                    <Button onClick={() => setShowPayoutDocument(true)}>
                      Open refund receipt
                    </Button>
                    {valueRow("Customer", data.order.customer.name)}
                    {valueRow("Original order", order.reference)}
                    {valueRow("Refund paid", money(last.amount))}
                    {valueRow("Method", labelMethod(last.method))}
                    {valueRow("Reference", last.reference)}
                    {valueRow(
                      "Refund remaining",
                      money((lastResult?.state || data).refundDue),
                    )}
                  </>
                ) : (
                  <>
                    {valueRow("Refundable amount", money(data.refundDue))}
                    {valueRow("Available advance", money(data.remaining))}
                    <DirectoryRecord
                      name="Original advance"
                      detail={order.reference + " · linked"}
                      onClick={() => router.push(back)}
                    />
                  </>
                )}
              </div>
            ) : (
              <>
                {" "}
                <strong className="advance-source">{source}</strong>
                <p className="advance-subtitle">
                  {mode === "ledger"
                    ? "Advance allocation and related activity"
                    : mode === "payout"
                      ? `Previously recorded refund due · ${money(payable?.remaining || 0)}`
                      : `Unapplied advance · ${money(data.remaining)} available`}
                </p>
                <section className="advance-summary">
                  <strong>
                    {money(
                      mode === "payout"
                        ? payable?.remaining || 0
                        : data.remaining,
                    )}
                  </strong>
                  <p>
                    {mode === "ledger"
                      ? stale
                        ? "Available now"
                        : "Unapplied balance"
                      : mode === "payout"
                        ? "Refund due · not yet paid"
                        : mode === "transfer"
                          ? "Available to transfer"
                          : "Available to refund"}
                  </p>
                  <small>{summaryDetail}</small>
                </section>
                <h2>
                  {mode === "ledger"
                    ? "Advance activity"
                    : mode === "payout"
                      ? "Payout details"
                      : mode === "transfer"
                        ? "Transfer details"
                        : "Refund details"}
                </h2>
              </>
            )}
            {mode === "ledger" ? (
              <>
                {showOutcome ? (
                  <details className="advance-outcome-history">
                    <summary>Advance activity</summary>
                    {historyRows()}
                  </details>
                ) : (
                  historyRows()
                )}
              </>
            ) : (
              <>
                <fieldset
                  disabled={!editable}
                  className="advance-field"
                  onBlur={() => setAmount(currencyInput(amount))}
                >
                  <Field
                    label={
                      mode === "transfer"
                        ? "Amount to transfer"
                        : mode === "payout"
                          ? "Amount paid"
                          : "Amount to refund"
                    }
                    value={amount}
                    onChange={(v) => setAmount(String(v))}
                  />
                </fieldset>
                {mode === "payout" ? (
                  <div
                    className="advance-method-options"
                    role="group"
                    aria-label="Paid via"
                  >
                    {(["Cash", "UPI", "Bank transfer"] as const).map((m) => (
                      <button
                        type="button"
                        key={m}
                        aria-pressed={m === handling}
                        disabled={!editable}
                        onClick={() => {
                          if (m !== handling) {
                            setHandling(m);
                            setReference("");
                          }
                        }}
                      >
                        {labelMethod(m)}
                      </button>
                    ))}
                  </div>
                ) : mode === "transfer" && target ? (
                  <>
                    <h2>To Sales Order</h2>
                    <DirectoryRecord
                      name={target.reference + " · " + target.customerName}
                      detail="Same verified customer"
                      className="advance-selected-target"
                      disabled={!editable}
                      onClick={openTargets}
                    />
                  </>
                ) : (
                  <Button
                    variant="navigation"
                    className="advance-linked"
                    disabled={!editable}
                    onClick={() => {
                      setPanel(mode === "transfer" ? "targets" : "method");
                      setQuery("");
                      setTargetOffset(0);
                      setTargets([]);
                    }}
                  >
                    <span>
                      <strong>
                        {mode === "transfer"
                          ? "To Sales Order"
                          : "Refund handling"}
                      </strong>
                      <small>
                        {mode === "transfer"
                          ? target
                            ? `${target.reference} · ${target.customerName}`
                            : "Choose eligible Sales Order"
                          : handling === "later"
                            ? "Record for later"
                            : `${methodLabel} · already ${handling === "Cash" ? "returned" : "sent"}`}
                      </small>
                    </span>
                    <Image
                      src="/approved/icons/advance-chevron.svg"
                      width="20"
                      height="20"
                      alt=""
                    />
                  </Button>
                )}
                {mode !== "transfer" && handling !== "later" ? (
                  <fieldset disabled={!editable} className="advance-field">
                    <Field
                      label={
                        handling === "UPI"
                          ? "UPI transaction ID"
                          : handling === "Bank transfer"
                            ? "Bank UTR/reference"
                            : "Payout reference"
                      }
                      value={reference}
                      onChange={(v) => setReference(String(v))}
                    />
                  </fieldset>
                ) : null}
                {mode === "payout" && (
                  <div className="advance-date">
                    <small>Paid on</small>
                    <span>{dateLabel(accountingToday())}</span>
                  </div>
                )}
                {mode !== "payout" && (
                  <p className="advance-note">
                    {mode === "refund" && handling === "later"
                      ? "Creates a refundable balance; no payout yet."
                      : formNote}
                  </p>
                )}
              </>
            )}
          </div>
        ) : null}
      </div>
      <footer
        className={
          originalHistory || formNode || showOutcome
            ? "advance-footer advance-ledger-footer"
            : "advance-footer"
        }
      >
        {!originalHistory && !formNode && !showOutcome && (
          <strong>
            {mode === "payout"
              ? `Refund due · ${money(payable?.remaining || 0)}`
              : `${data?.order.reference || order.reference} · ${data ? money(data.remaining) : "Balance unavailable"}${data ? " available" : ""}`}
          </strong>
        )}
        <Button
          variant="primary"
          loading={busy}
          disabled={mode === "ledger" ? !editable && !stale : !canReview}
          onClick={() => {
            if (mode !== "ledger") openReview();
            else if (stale) {
              setStale(false);
              setRefresh((n) => n + 1);
            } else if (dueRows.length === 1 && data?.remaining === 0)
              enter("payout", dueRows[0]);
            else if (data && data.remaining > 0) setPanel("manage");
            else if (dueRows.length > 1)
              scroll.current?.scrollTo(0, scroll.current.scrollHeight);
            else router.push(back);
          }}
        >
          {mode === "ledger"
            ? stale
              ? "Refresh advance"
              : data && data.remaining > 0
                ? "Manage advance"
                : dueRows.length === 1
                  ? "Record payout"
                  : dueRows.length > 1
                    ? "Choose refund due"
                    : "Done"
            : mode === "transfer"
              ? "Review transfer"
              : mode === "payout"
                ? "Review payout"
                : "Review refund"}
        </Button>
        {formNode ? (
          <Button onClick={leave} disabled={paused}>
            Cancel
          </Button>
        ) : showOutcome ? (
          stale || dueRows.length || data.remaining > 0 ? (
            <Button onClick={leave} disabled={paused}>
              {stale ? "Back" : "Done"}
            </Button>
          ) : null
        ) : originalHistory ? (
          data &&
          data.remaining > 0 && (
            <Button onClick={leave} disabled={paused}>
              Done
            </Button>
          )
        ) : (
          <small>
            {mode === "ledger"
              ? "Advance history stays linked to original order"
              : mode === "payout"
                ? handling === "Cash"
                  ? "Cash payment must already have occurred"
                  : "Advance was already adjusted"
                : "Review amount and source before posting"}
          </small>
        )}
      </footer>
      {panel === "manage" && data ? (
        <FullScreenTask
          title="Manage advance"
          context={`${data.order.reference} · ${money(data.remaining)} available`}
          node="2959:31984"
          className="advance-manage-task"
          onBack={close}
        >
          <DirectoryRecord
            name="Refund advance"
            detail="Record refundable amount or actual payout"
            disabled={!editable}
            onClick={() => enter("refund")}
          />
          <DirectoryRecord
            name="Transfer advance"
            detail="Same verified customer · another order"
            disabled={!editable}
            onClick={() => enter("transfer")}
          />
          <p className="advance-note">
            Only unapplied advance can be refunded or transferred.
          </p>
        </FullScreenTask>
      ) : panel === "review" && approvalNode && data && reviewRequest ? (
        <FullScreenTask
          title={
            reviewTransfer
              ? "Review transfer"
              : reviewPayout
                ? "Review payout"
                : "Review advance refund"
          }
          context={reviewTransfer ? data.order.customer.name : source}
          node={approvalNode}
          className="checkout-native-task"
          locked={paused}
          onBack={close}
          footer={
            <>
              <Button
                variant="primary"
                disabled={!editable}
                loading={busy}
                onClick={() => void confirm()}
              >
                {reviewPayout ? "Confirm payout" : confirmLabel}
              </Button>
              <Button disabled={paused} onClick={close}>
                Back
              </Button>
            </>
          }
        >
          {reviewTransfer ? (
            <>
              {valueRow("From", data.order.reference)}
              {valueRow("To", target?.reference || "Linked order")}
              {valueRow("Amount", money(reviewValue))}
              {valueRow(
                "Source available after",
                money(data.remaining - reviewValue),
              )}
              {valueRow("Target advance increase", money(reviewValue))}
              <p className="production-caption">
                No money is paid or received.
              </p>
            </>
          ) : reviewRequest.action === "refund_payment" ? (
            <>
              {valueRow("Refund amount paid", money(reviewValue))}
              {valueRow("Method", reviewMethod)}
              {valueRow("Reference", reviewRequest.reference)}
              {valueRow(
                "Refund due after",
                money((payable?.remaining || 0) - reviewValue),
              )}
            </>
          ) : (
            <>
              {valueRow("Available before", money(data.remaining))}
              {valueRow("Refund due", money(reviewValue))}
              {valueRow("Available after", money(data.remaining - reviewValue))}
              {valueRow("Payout", "Not yet sent")}
              <p className="production-caption">
                A linked refund obligation is recorded; no cash movement.
              </p>
            </>
          )}
        </FullScreenTask>
      ) : panel && panel !== "manage" ? (
        <div
          className={`advance-sheet advance-sheet-${panel}${mode === "payout" ? " advance-sheet-payout" : ""}`}
        >
          <Sheet
            title={
              panel === "method"
                ? mode === "payout"
                  ? `Pay refund due · ${money(validAmount ? value : 0)}`
                  : `Refund ${money(validAmount ? value : 0)}`
                : panel === "targets"
                  ? "Choose Sales Order"
                  : panel === "search"
                    ? "Search eligible orders"
                    : reviewTitle
            }
            onClose={close}
            paused={paused}
            initialFocus="container"
            closeIconSrc={panel === "review" ? reviewClose : choiceClose}
          >
            {panel === "method" ? (
              <>
                <p className="advance-method-description">
                  {mode === "payout"
                    ? "Money must already have been returned"
                    : "Choose how the refund is handled"}
                </p>
                <div className="advance-methods">
                  {(mode === "payout"
                    ? ["Cash", "UPI", "Bank transfer"]
                    : ["later", "Cash", "UPI", "Bank transfer"]
                  ).map((item) => (
                    <Choice
                      key={item}
                      compact
                      title={
                        item === "later"
                          ? "Record for later"
                          : item === "Bank transfer"
                            ? "Bank"
                            : item
                      }
                      detail={
                        item === "later"
                          ? `Leave ${money(validAmount ? value : 0)} refundable; pay separately`
                          : item === "Cash"
                            ? "Money already returned at counter"
                            : item === "UPI"
                              ? "Money already sent using UPI"
                              : "Money already transferred to bank"
                      }
                      onClick={() => {
                        setHandling(item as "later" | AdvanceManagementMethod);
                        setReference("");
                        close();
                      }}
                    />
                  ))}
                </div>
                <p className="advance-sheet-note">
                  {mode === "payout"
                    ? "Cash, UPI and Bank require actual payout evidence."
                    : "Only mark paid after money was actually returned."}
                </p>
              </>
            ) : null}
            {panel === "targets" || panel === "search" ? (
              <div className="advance-targets">
                {panel === "search" ? (
                  <div className="advance-search">
                    <Image
                      src="/approved/icons/advance-search.svg"
                      width="20"
                      height="20"
                      alt=""
                    />
                    <input
                      aria-label="Search eligible Sales Orders"
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setTargetOffset(0);
                        setTargets([]);
                      }}
                    />
                    <Button
                      variant="navigation"
                      className="advance-search-clear"
                      aria-label="Clear order search"
                      onClick={() => {
                        setQuery("");
                        setTargetOffset(0);
                        setTargets([]);
                      }}
                    >
                      <Image
                        src="/approved/icons/advance-clear.svg"
                        width="44"
                        height="44"
                        alt=""
                      />
                    </Button>
                  </div>
                ) : null}
                {targetError ? <p role="alert">{targetError}</p> : null}
                {targetLoading ? (
                  <p role="status">Checking eligible orders…</p>
                ) : null}
                <div className="advance-target-list">
                  {targets.map((row) => (
                    <Choice
                      key={row.id}
                      title={`${row.reference} · ${row.customerName}`}
                      detail={
                        row.neededBy
                          ? `Open order · needed by ${row.neededBy}`
                          : "Eligible same-customer open order"
                      }
                      onClick={() => {
                        setTarget(row);
                        close();
                      }}
                      disabled={targetLoading || Boolean(targetError)}
                    />
                  ))}
                  {!targetLoading && !targetError && !targets.length ? (
                    <p>No eligible open orders for this customer.</p>
                  ) : null}
                  {targetNext !== null ? (
                    <Button
                      disabled={targetLoading}
                      onClick={() => setTargetOffset(targetNext)}
                    >
                      Show more eligible orders
                    </Button>
                  ) : null}
                </div>
                {panel === "targets" ? (
                  <Choice
                    title="Search eligible orders"
                    detail="Same customer only"
                    onClick={() => {
                      setPanel("search");
                      setTargetOffset(0);
                      setTargets([]);
                    }}
                  />
                ) : null}
                <p className="advance-sheet-note">
                  {panel === "search"
                    ? "Only open orders for the same verified customer."
                    : "Only same-customer orders; no cash collected."}
                </p>
              </div>
            ) : null}
            {panel === "review" && reviewRequest ? (
              <div className="advance-review-content">
                <p className="advance-review-source">
                  {reviewTransfer
                    ? `${data?.order.reference} → ${target?.reference || "linked order"} · ${data?.order.customer.name}`
                    : source}
                </p>
                <section className="advance-review-details">
                  <small>
                    {reviewTransfer
                      ? "Advance to transfer"
                      : reviewDue
                        ? "Refund due"
                        : reviewPayout
                          ? "Amount actually returned"
                          : "Refund actually paid"}
                  </small>
                  <strong>{money(reviewValue)}</strong>
                  <p>
                    {reviewTransfer
                      ? "Same customer · source and target linked"
                      : reviewDue
                        ? "Record for later · no payout"
                        : reviewRequest.action === "refund_paid" &&
                            reviewMethod === "Cash"
                          ? "Cash already returned"
                          : `${reviewMethod} · ${"reference" in reviewRequest ? reviewRequest.reference : ""}`}
                  </p>
                  <small>
                    {reviewTransfer
                      ? "No payout or new payment receipt"
                      : reviewDue
                        ? "No money sent yet"
                        : reviewPayout
                          ? `Recorded payout · ${dateLabel(reviewRequest.date)}`
                          : reviewMethod === "Cash"
                            ? "Recorded payout · reference required"
                            : "Actual payment must already be complete"}
                  </small>
                  <b>
                    {reviewTransfer
                      ? `Source ${money(data?.remaining || 0)} → ${money((data?.remaining || 0) - reviewValue)} · target +${money(reviewValue)}`
                      : reviewPayout
                        ? `Refund due ${money(payable?.remaining || 0)} → ${money((payable?.remaining || 0) - reviewValue)} after payout`
                        : `${reviewDue ? "" : "Available "}${money(data?.remaining || 0)}${reviewDue ? " available" : ""} → ${money((data?.remaining || 0) - reviewValue)}${reviewDue ? " after adjustment" : ""}`}
                  </b>
                </section>
                <aside className="advance-review-warning">
                  <p>
                    {reviewTransfer
                      ? "Moves an existing liability between Sales Orders."
                      : reviewDue
                        ? "Creates one linked refundable balance."
                        : reviewPayout
                          ? reviewMethod === "Cash"
                            ? "Settles the existing refund liability only."
                            : `Settles one existing refund due with ${reviewMethod} payout.`
                          : `Records one actual ${reviewMethod === "Cash" ? "cash outflow" : reviewMethod + " payout"} and advance use.`}
                  </p>
                  <small>
                    {reviewTransfer
                      ? "Does not create stock, invoice or cash."
                      : reviewDue
                        ? "Payout remains due; no cash movement or new invoice."
                        : reviewPayout
                          ? "Does not consume the advance again or change invoice."
                          : "No new Sales invoice or duplicate refund."}
                  </small>
                </aside>
                <Button
                  variant="primary"
                  disabled={!editable}
                  loading={busy}
                  onClick={() => void confirm()}
                >
                  {confirmLabel}
                </Button>
              </div>
            ) : null}
          </Sheet>
        </div>
      ) : null}
    </div>
  );
}
