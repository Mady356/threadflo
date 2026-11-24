"use client";

import { useEffect, useState } from "react";
import {
  accountingLabel,
  type AccountingLabel,
} from "@/lib/share/accounting-label";
import { Button, TaskHeader, NavigationAction } from "./ui";
import { PrimaryActionBar } from "./foundation";
import { ProductionFlow } from "./production/ProductionFlow";

/** Read-only. Ordinary purchase and sale screens do not send to Tally from here. */
export function AccountingStatus({
  purchaseId,
  row = false,
  detailReference,
}: {
  purchaseId: string;
  row?: boolean;
  detailReference?: string;
}) {
  const [open, setOpen] = useState(false);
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
  if (row && detailReference) return <>
    <NavigationAction className="wf-review-row purchase-accounting-action" onClick={() => setOpen(true)}><span>Accounting</span><small>{status.label}</small></NavigationAction>
    {open ? <ProductionFlow label="Accounting status" onClose={() => setOpen(false)}>
      <TaskHeader title="Accounting status" context={detailReference} onBack={() => setOpen(false)} />
      <div className="purchase-return-content purchase-return-focused" data-figma-node="2387:8203"><section className="purchase-return-summary"><strong>{status.label}</strong>{status.label === "Queued" ? <><small>Waiting for Bridge connection</small><p>The purchase is recorded. Accounting will continue when the configured connection is available.</p></> : status.label === "Synced" ? <p>The configured accounting connection reports this purchase as synced.</p> : <p>The purchase remains recorded. Check your configured accounting connection for the current status.</p>}</section></div>
      <PrimaryActionBar flow><Button variant="primary" onClick={() => setOpen(false)}>Done</Button></PrimaryActionBar>
    </ProductionFlow> : null}
  </>;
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
