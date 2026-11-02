"use client";
import { useEffect, useState } from "react";
import { money, Sheet } from "../ui";

type Result = {
  provider?: string;
  state:
    "check" | "ready" | "export" | "already_present" | "automatic" | "manual";
  automatic?: boolean;
  status?: string;
  checkJobId?: string;
  jobId?: string;
  company: string;
  invoice?: string;
  supplier?: string;
  quantity?: number;
  total?: number;
  error?: string;
};
async function request(
  purchaseId: string,
  checkJobId?: string,
  confirm = false,
  signal?: AbortSignal,
  statusOnly = false,
): Promise<Result> {
  const controller = new AbortController(),
    abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(abort, 20000);
  try {
    const response = await fetch(
      statusOnly
        ? `/api/bridge/erp/purchases?purchaseId=${encodeURIComponent(purchaseId)}`
        : "/api/bridge/erp/purchases",
      statusOnly
        ? { signal: controller.signal, cache: "no-store" }
        : {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ purchaseId, checkJobId, confirm }),
            signal: controller.signal,
          },
    );
    const result = await response.json();
    if (!response.ok)
      throw Error(result.error || "Could not verify the Tally export.");
    return result;
  } catch (e) {
    if (controller.signal.aborted)
      throw Error(
        "Export status could not be confirmed. Check saved status before continuing.",
      );
    throw e;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
  }
}

/** Export the saved purchase; receiving/posting and payment flows are separate. */
export function PurchaseTallyExport({ purchaseId,label }: { purchaseId: string;label?:string }) {
  const [open, setOpen] = useState(false),
    [loadingStatus, setLoadingStatus] = useState(true),
    [result, setResult] = useState<Result | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const pending = result && ["queued", "running"].includes(result.status || "");
  const automaticPending =
    result?.state === "automatic" &&
    ["pending", "checking"].includes(result.status || "");
  useEffect(() => {
    const controller = new AbortController();
    setLoadingStatus(true);
    void request(purchaseId, undefined, false, controller.signal, true)
      .then((next) => {
        if (!controller.signal.aborted) setResult(next);
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(
            e instanceof Error ? e.message : "Could not check Tally status.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingStatus(false);
      });
    return () => controller.abort();
  }, [purchaseId]);
  useEffect(() => {
    if (busy || !(automaticPending || (pending && (open || result?.automatic))))
      return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void request(
        purchaseId,
        result?.checkJobId,
        false,
        controller.signal,
        result?.state === "automatic" || result?.state === "export",
      )
        .then((next) => {
          if (!controller.signal.aborted) setResult(next);
        })
        .catch((e) => {
          if (!controller.signal.aborted)
            setError(
              e instanceof Error ? e.message : "Could not check export status.",
            );
        });
    }, 1500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, pending, automaticPending, busy, purchaseId, result]);
  async function run(confirm = false, review = false) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      setResult(
        await request(
          purchaseId,
          result?.checkJobId,
          confirm,
          undefined,
          !confirm &&
            !review &&
            (result?.state === "automatic" || result?.state === "export"),
        ),
      );
    } catch (e) {
      if (confirm)
        setResult((previous) =>
          previous
            ? { ...previous, state: "export", status: "unknown" }
            : previous,
        );
      setError(
        e instanceof Error
          ? e.message
          : "Could not confirm the export. Check its saved status before continuing.",
      );
    } finally {
      setBusy(false);
    }
  }
  const complete = result?.state === "export" && result.status === "completed";
  if (result?.provider === "zoho_books") return <div className="pe-notice" role="status"><strong>{complete ? "Sent to Zoho Books" : ["blocked","uncertain"].includes(result.status || "") ? "Zoho Books needs review" : result.status === "paused" ? "Zoho Books posting paused" : result.status === "not_queued" ? "Historical purchase — review in Zoho Books" : "Queued for Zoho Books"}</strong>{result.error ? <p>{result.error}</p> : null}<p>{result.company}</p><a href="/more/settings/bridge/zoho">View accounting status</a></div>;
  return (
    <>
      {!open && error ? <p role="alert">{error}</p> : null}
      {!open &&
      result?.state === "export" &&
      ["failed", "paused", "cancelled"].includes(result.status || "") ? (
        <p role="alert">
          Tally export needs review. Check its saved status before another
          attempt.
        </p>
      ) : null}
      {automaticPending ? (
        <p role="status">This purchase is queued for automatic Tally export.</p>
      ) : null}
      {result?.state === "automatic" && result.status === "paused" ? (
        <p role="status">Automatic Tally export is paused.</p>
      ) : null}
      {result?.state === "automatic" && result.status === "blocked" ? (
        <p role="alert">Tally export needs review: {result.error}</p>
      ) : null}
      <button
        className="pe-secondary"
        disabled={busy || loadingStatus}
        onClick={() => {
          setOpen(true);
          void run();
        }}
      >
        {loadingStatus
          ? "Checking Tally…"
          : complete
            ? "Sent to Tally"
            : result?.state === "automatic" || result?.state === "export"
              ? "Check Tally status"
              : label||"Export to Tally"}
      </button>
      {open ? (
        <Sheet title="Export purchase to Tally" onClose={() => setOpen(false)}>
          {error ? <p role="alert">{error}</p> : null}
          {result ? <p>{result.company}</p> : null}
          {automaticPending ? (
            <p role="status">
              This purchase will export automatically. Keep Threadflo Bridge and
              the selected Tally company open.
            </p>
          ) : null}
          {result?.state === "automatic" && result.status === "blocked" ? (
            <button
              className="pe-secondary"
              disabled={busy}
              onClick={() => void run(false, true)}
            >
              Review export
            </button>
          ) : null}
          {result?.state === "ready" ? (
            <>
              <p>
                {result.invoice} · {result.supplier}
              </p>
              <strong>{money(result.total || 0)}</strong>
              <p>
                {result.quantity} items · Tally has no matching voucher. This
                exports the saved purchase without receiving stock again.
              </p>
              <button
                className="pe-primary"
                disabled={busy}
                onClick={() => void run(true)}
              >
                {busy ? "Sending…" : "Send purchase to Tally"}
              </button>
            </>
          ) : null}
          {result?.state === "already_present" ? (
            <p role="status">
              A matching voucher is already in Tally. Review the existing
              voucher in Threadflo Bridge.
            </p>
          ) : null}
          {complete ? <p role="status">Purchase sent to Tally.</p> : null}
          {pending || busy ? (
            <p role="status">
              {result?.state === "export"
                ? "Waiting for the saved export result…"
                : "Checking the existing purchase in Tally…"}
            </p>
          ) : null}
          {result?.error ? (
            <p role="alert">
              {result.error} Review this export in Threadflo Bridge before
              another attempt.
            </p>
          ) : null}
          {error ? (
            <button
              className="pe-secondary"
              disabled={busy}
              onClick={() => void run()}
            >
              Check saved status
            </button>
          ) : null}
          <button className="pe-link" onClick={() => setOpen(false)}>
            Close
          </button>
        </Sheet>
      ) : null}
    </>
  );
}
