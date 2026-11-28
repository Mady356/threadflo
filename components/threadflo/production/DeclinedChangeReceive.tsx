"use client";

import { useEffect, useState, type ComponentProps } from "react";
import type { AmendmentContext, AmendmentPiece } from "@/lib/production/amendments";
import { Button } from "../ui";
import { ProductionTask } from "./ProductionTask";
import { IncrementalReceive } from "./IncrementalReceive";

type Props = ComponentProps<typeof IncrementalReceive> & { order: string; change: string };

export function DeclinedChangeReceive({ order, change, ...receipt }: Props) {
  const job = receipt.jobs[0];
  const [pieces, setPieces] = useState<AmendmentPiece[]>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setPieces(undefined);
    async function load() {
      if (!job.orderGroups?.some(group => group.orderId === order))
        throw Error("This change does not belong to the selected Job Issue.");
      const response = await fetch("/api/production/orders/amendments?" + new URLSearchParams({entity:job.entity, order}),
        {signal:controller.signal, cache:"no-store"});
      if (!response.ok) throw Error("The original change request could not be loaded.");
      const context: AmendmentContext = await response.json();
      const request = context.requests?.find(row => row.id === change && row.jobId === job.id && row.orderId === order);
      if (context.version !== 1 || context.order?.entity !== job.entity || context.order.id !== order ||
          !request || request.response?.accepted !== false) throw Error("The original declined change could not be verified.");
      const held = context.issues.filter(issue => issue.id === job.id && issue.status === "active").flatMap(issue => issue.pieces);
      const eligible = request.pieces.filter(piece => held.some(row =>
        row.stockId === piece.stockId && row.barcode === piece.barcode && row.changeBlocked === "return_required"));
      if (!controller.signal.aborted) setPieces(eligible);
    }
    void load().catch(reason => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [order, change, job.id, job.entity, job.orderGroups, attempt]);
  if (pieces) return <IncrementalReceive {...receipt} declinedPieces={pieces} />;
  return <ProductionTask title="Job Receive" context={job.reference} node="2940:24090" onBack={receipt.onClose}>
    {error ? <><p role="alert">{error}</p><Button onClick={() => setAttempt(value => value + 1)}>Retry original change</Button></>
      : <p role="status">Checking affected source pieces…</p>}
  </ProductionTask>;
}
