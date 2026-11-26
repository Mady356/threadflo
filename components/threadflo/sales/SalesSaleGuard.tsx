"use client";
import { Button, Sheet, money } from "../ui";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import { visitTotals } from "@/lib/threadflo/sales-visit";

/** S10/S17: the old transaction remains current until its save is retained. */
export function SalesSaleGuard({ visit, location, resumeName, busy, error, confirm, close }: {
  visit: SalesVisit;
  location: string;
  resumeName?: string;
  busy: boolean;
  error?: string;
  confirm: () => void;
  close: () => void;
}) {
  const count = visit.document.lines.reduce((sum, line) => sum + Number(line.qty || 0), 0),
    customer = String(visit.document.h.customer_name || "Walk-in");
  return <div className="sales-v2-sale-guard" data-figma-node={resumeName ? "2445:6643" : "2440:7809"}>
    <Sheet title={resumeName ? `Resume ${resumeName}’s draft?` : "Start a new sale?"} onClose={close} paused={busy} initialFocus="container" headerAction={<span aria-hidden="true" />}>
      <p className="sales-v2-guard-copy">{resumeName ? `You have a ${customer} sale with ${count} ${count === 1 ? "piece" : "pieces"} in progress. Save it as a draft before resuming ${resumeName}’s sale.` : `Your current sale has ${count} ${count === 1 ? "piece" : "pieces"}. Save it as a draft before starting a new transaction.`}</p>
      <div className="sales-v2-guard-summary"><span>Current sale · {customer}</span><small>{count} pcs · {money(visitTotals(visit).net)} · {location || "Godown not set"}</small></div>
      {error ? <p role="alert">{error}</p> : null}
      <Button variant="primary" loading={busy} onClick={confirm}>{resumeName ? "Save current & resume draft" : "Save draft & start new sale"}</Button>
      <Button variant="navigation" className="tf-native-outline" disabled={busy} onClick={close}>Keep current sale</Button>
    </Sheet>
  </div>;
}

export function SalesNewAction({ busy = false, onClick }: {busy?: boolean;onClick:()=>void}) {
  return <Button variant="navigation" className="final-new-sale" disabled={busy} onClick={onClick}><img src="/approved/icons/sales-new.svg" width="17" height="17" alt=""/>New sale</Button>;
}
