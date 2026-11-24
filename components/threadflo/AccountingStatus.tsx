"use client";

import { useEffect, useState } from "react";
import {
  accountingLabel,
  type AccountingLabel,
} from "@/lib/share/accounting-label";

/** Read-only. Ordinary purchase and sale screens do not send to Tally from here. */
export function AccountingStatus({
  purchaseId,
  row = false,
}: {
  purchaseId: string;
  row?: boolean;
}) {
  const [status, setStatus] = useState<{
    label: AccountingLabel;
    provider?: string;
    company?: string;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(
      `/api/bridge/erp/purchases?purchaseId=${encodeURIComponent(purchaseId)}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        if (response.status === 403 || response.status === 401) return null;
        const body = await response.json().catch(() => ({}));
        if (!response.ok)
          return {
            label: accountingLabel({ connected: false, status: "unavailable" }),
          };
        return {
          label: accountingLabel({
            connected: body.status !== "unavailable" && body.state !== "manual",
            status: body.status,
            automatic: body.automatic !== false && body.state !== "manual",
          }),
          provider:
            typeof body.provider === "string" ? body.provider : undefined,
          company: typeof body.company === "string" ? body.company : undefined,
        };
      })
      .then((next) => {
        if (!controller.signal.aborted && next) setStatus(next);
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus({ label: "Not connected" });
      });
    return () => controller.abort();
  }, [purchaseId]);
  if (!status) return null;
  if (row)
    return (
      <div className="wf-review-row" role="status">
        <span>Accounting</span>
        <small>{status.label}</small>
      </div>
    );
  return (
    <p className="tf-meta" role="status">
      Accounting · {status.label}
      {status.provider === "zoho_books" ? (
        <>
          {" "}
          ·{" "}
          <a href="/more/settings/bridge/zoho">
            Zoho Books{status.company ? ` · ${status.company}` : ""}
          </a>
        </>
      ) : null}
    </p>
  );
}
