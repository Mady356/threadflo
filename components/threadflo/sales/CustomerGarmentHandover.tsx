"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import {
  customerCustodyRecord,
  customerCustodyIntent,
  custodyInvoiceSummary,
  type CustomerCustodyRecord,
  type CustomerCustodyIntent,
} from "@/lib/threadflo/sales-custody-display";
import { Button, RecordIdentity } from "../ui";
import { FullScreenTask } from "../FullScreenTask";

/** Physical customer-property handover is separate from the service SI/payment.
 * Never use the ordinary stock handover command for a customer-owned garment. */
export function CustomerGarmentHandover({ record }: { record: VisitRecord }) {
  const auth = useAuth(),
    router = useRouter(),
    visit = record.document,
    entity = String(visit.document.h.company_entity_id || ""),
    custodyId = String(visit.document.lines[0]?.sourceCustodyId || ""),
    business = auth.user?.businessId || "",
    user = auth.user?.id || "",
    key = `threadflo:customer-custody:v1:${business}:${user}:${entity}:${custodyId}`;
  const [open, setOpen] = useState(false),
    [state, setState] = useState<CustomerCustodyRecord | null>(null),
    [pending, setPending] = useState<CustomerCustodyIntent | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [attempt, setAttempt] = useState(0),
    [blocked, setBlocked] = useState(false);
  const lock = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!open || !business || !user || !custodyId) return;
    const controller = new AbortController();
    setState(null);
    setPending(null);
    setError("");
    setBlocked(false);
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (saved?.pending) {
        const intent = customerCustodyIntent(saved.pending, {
          entity,
          id: custodyId,
        });
        setPending(intent);
        if (intent.request.action !== "handover") {
          setBlocked(true);
          setError(
            "Resolve the original garment operation before recording handover.",
          );
        }
      }
    } catch {
      setBlocked(true);
      setError(
        "Could not recover the original garment request. Keep its device record and resolve recovery before continuing.",
      );
      return;
    }
    void fetch(
      `/api/sales/custody?${new URLSearchParams({ entity, id: custodyId })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(
            body.error || "The original customer garment is unavailable.",
          );
        const saved = customerCustodyRecord(body, {
          business,
          entity,
          id: custodyId,
        });
        custodyInvoiceSummary(record, saved);
        if (!controller.signal.aborted) setState(saved);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError((e as Error).message);
      });
    return () => controller.abort();
  }, [open, business, user, entity, custodyId, key, record, attempt]);
  function accepted(body: unknown) {
    const saved = customerCustodyRecord(body, {
      business,
      entity,
      id: custodyId,
    });
    custodyInvoiceSummary(record, saved);
    if (saved.custody.stage !== "handed_over")
      throw Error(
        "The handover result is not confirmed. Check this same operation.",
      );
    localStorage.removeItem(key);
    setPending(null);
    setState(saved);
    setOpen(false);
    router.push(`/sales/services?id=${encodeURIComponent(custodyId)}`, {scroll:false});
  }
  async function send(intent: CustomerCustodyIntent, first = false) {
    const response = await fetch("/api/sales/custody", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(intent),
      }),
      body = await response.json();
    if (!alive.current) return;
    if (!response.ok) {
      // Only a definite first-attempt rejection proves this operation did not
      // commit. Later 403/409 after an unknown result cannot discard its UUID.
      if (first && body.outcome === "not_applied") {
        localStorage.removeItem(key);
        setPending(null);
      }
      throw Error(
        body.error || "Handover status unknown. Check the original operation.",
      );
    }
    accepted(body);
  }
  async function confirm() {
    if (lock.current || pending || blocked || state?.custody.stage !== "ready")
      return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const intent = {
        entity,
        id: custodyId,
        operation: crypto.randomUUID(),
        request: {
          action: "handover",
          revision: state.custody.revision,
          confirmed: true,
        },
      };
      localStorage.setItem(key, JSON.stringify({ pending: intent }));
      setPending(intent);
      await send(intent, true);
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function recover(retry = false) {
    if (lock.current || !pending || blocked) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
          `/api/sales/custody?${new URLSearchParams({ entity, id: custodyId, operation: pending.operation })}`,
          { cache: "no-store" },
        ),
        body = await response.json();
      if (!alive.current) return;
      if (!response.ok)
        throw Error(body.error || "Could not check the original handover.");
      if (body.result) accepted(body.result);
      else if (retry && body.confirmedAbsent === true) await send(pending);
      else
        throw Error(
          "No committed result found. Retry preserves this same handover request.",
        );
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const customer = String(visit.document.h.customer_name || "Customer"),
    garment = String(
      visit.document.lines[0]?.custodyGarment ||
        state?.custody.garment ||
        "Customer garment",
    );
  let summary: ReturnType<typeof custodyInvoiceSummary> | null = null;
  if (state)
    try {
      summary = custodyInvoiceSummary(record, state);
    } catch {}
  return (
    <div className="tf-custody-handover">
      <Button
        variant="navigation"
        className="tf-custody-handover-entry"
        onClick={() => setOpen(true)}
      >
        <span>Record garment handover</span>
        <span aria-hidden="true">›</span>
      </Button>
      {open ? (
        <FullScreenTask title="Record handover" node="2959:33031" className="checkout-native-task"
          context={[state?.reference, record.invoice_number].filter(Boolean).join(" · ")}
          onBack={() => setOpen(false)} locked={busy}
          footer={<>
            <Button variant="primary" disabled={busy || Boolean(pending) || blocked || state?.custody.stage !== "ready" || !summary}
              onClick={() => void confirm()}>Confirm handover</Button>
            <Button disabled={busy} onClick={() => setOpen(false)}>Back</Button>
          </>}>
          <div className="tf-directory-row custody-handover-piece">
            <span className="custody-piece-mark" aria-hidden="true" />
            <RecordIdentity name={garment} detail={state?.custody.stage === "ready" ? "Customer-owned · work complete · 1 piece" : "Customer-owned · 1 piece"} />
            <span>1 pc</span>
          </div>
          <div className="custody-recipient"><small>Received by</small><span>{state?.customer.name || customer}</span></div>
          <div className="tf-review-value"><span>Service invoice</span><span>{[record.invoice_number, summary?.status].filter(Boolean).join(" · ")}</span></div>
          <p className="production-caption">Closes customer-owned garment custody. No stock sale.</p>
              {!state && !error ? (
                <p role="status">Checking saved garment…</p>
              ) : null}
              {state?.custody.stage === "handed_over" ? (
                <p role="status">
                  Handover already recorded. No second handover is needed.
                </p>
              ) : null}
              {state &&
              !["ready", "handed_over"].includes(state.custody.stage) ? (
                <p role="alert">
                  Record the garment’s actual return from the karigar before
                  handover.
                </p>
              ) : null}
              {error ? (
                <div role="alert" className="sales-v2-warning">
                  {error}
                </div>
              ) : null}
              {blocked ? (
                <Link href={`/sales/services?id=${custodyId}`}>
                  Open original garment recovery ›
                </Link>
              ) : pending ? (
                <div className="tf-custody-recovery">
                  <Button disabled={busy} onClick={() => void recover()}>
                    Check saved result
                  </Button>
                  <Button disabled={busy} onClick={() => void recover(true)}>
                    Retry same operation
                  </Button>
                </div>
              ) : error && !state ? (
                <Button
                  disabled={busy}
                  onClick={() => setAttempt((n) => n + 1)}
                >
                  Reload original garment
                </Button>
              ) : null}
        </FullScreenTask>
      ) : null}
    </div>
  );
}
