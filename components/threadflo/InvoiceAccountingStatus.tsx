"use client";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { MoreSurface } from "./MoreSurface";
import { Button, DirectoryRecord } from "./ui";

type Status = {
  company: string;
  reference: string;
  status: string;
  error?: string | null;
};
export function InvoiceAccountingStatus({ visitId }: { visitId: string }) {
  const { user } = useAuth();
  const scope = [user?.businessId, user?.id, visitId].join(":");
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    scope: string;
    invoice?: Status;
    provider?: string;
    error?: string;
  }>();
  useEffect(() => {
    const controller = new AbortController();
    if (!user) return;
    void (async () => {
      try {
        const response = await fetch(
          `/api/bridge/erp/financial-status?visitId=${encodeURIComponent(visitId)}`,
          { signal: controller.signal, cache: "no-store" },
        );
        const body = await response.json();
        if (!response.ok)
          throw Error(
            body.error || "Could not read invoice accounting status.",
          );
        if (!controller.signal.aborted)
          setResult({ scope, invoice: body.invoice, provider: body.provider });
      } catch (error) {
        if (!controller.signal.aborted)
          setResult({
            scope,
            error:
              error instanceof Error ? error.message : "Status unavailable.",
          });
      }
    })();
    return () => controller.abort();
  }, [scope, visitId, attempt, user?.id]);
  const data = result?.scope === scope ? result : undefined;
  const invoice = data?.invoice;
  const original = "/sales?visit=" + encodeURIComponent(visitId);
  const queued = ["pending", "queued", "running"].includes(
    invoice?.status || "",
  );
  const checking = invoice?.status === "checking";
  const synced = ["completed", "verified", "already_present"].includes(
    invoice?.status || "",
  );
  const label = queued
    ? "Queued"
    : checking
      ? "Waiting for confirmation"
      : synced
        ? "Synced"
        : invoice?.status === "not_queued"
          ? "Not queued"
          : invoice?.status === "paused"
            ? "Paused"
            : "Needs attention";
  const check = () => {
    setResult(undefined);
    setAttempt((n) => n + 1);
  };
  return (
    <MoreSurface
      title="Accounting status"
      context={[invoice?.reference, invoice?.company]
        .filter(Boolean)
        .join(" · ")}
      back={original}
      node={
        queued
          ? "2965:34043"
          : checking
            ? "2965:34072"
            : synced
              ? "2965:34096"
              : undefined
      }
      footer={
        data && !synced ? (
          <Button variant="primary" onClick={check}>
            {queued ? "Check status" : "Check again"}
          </Button>
        ) : undefined
      }
    >
      <section className="more-tally-status">
        {!data ? (
          <p role="status">Checking invoice status…</p>
        ) : data.error ? (
          <p role="alert">{data.error}</p>
        ) : !invoice ? (
          <p className="more-caption">
            No accounting connection is configured for this invoice.
          </p>
        ) : (
          <>
            <p
              className="more-tally-indicator"
              data-attention={(!synced && !queued) || undefined}
            >
              {label}
            </p>
            {synced ? (
              <>
                {invoice.company && (
                  <div className="more-fact">
                    <span>Company</span>
                    <strong>{invoice.company}</strong>
                  </div>
                )}
                <div className="more-fact">
                  <span>Voucher</span>
                  <strong>Received by {data.provider}</strong>
                </div>
                <DirectoryRecord
                  href={original}
                  name={["Sales invoice", invoice.reference]
                    .filter(Boolean)
                    .join(" ")}
                  detail="View original record"
                />
              </>
            ) : (
              <>
                <div className="more-fact">
                  <span>Invoice</span>
                  <strong>Saved in Threadflo</strong>
                </div>
                {invoice.company && !checking && (
                  <div className="more-fact">
                    <span>Accounting company</span>
                    <strong>{invoice.company}</strong>
                  </div>
                )}
                {queued && (
                  <p className="more-caption">
                    It is sent when the accounting software is open.
                  </p>
                )}
                {checking && (
                  <p className="more-caption">
                    Checking the entry in the accounting software.
                  </p>
                )}
                {invoice.status === "not_queued" && (
                  <p className="more-caption">
                    This invoice is not waiting to be sent.
                  </p>
                )}
                {invoice.error && <p role="alert">{invoice.error}</p>}
              </>
            )}
          </>
        )}
      </section>
    </MoreSurface>
  );
}
