"use client";

import { useState } from "react";
import type { ReceiptEvidence } from "@/lib/bridge/receipt-review";
import { AutoRefresh, PageHeader, useAction } from "../ui";

export type ReceiptSaleChoice = { id: string; revision: number; label: string; outstanding: number; branch: string };
function ReceiptCard({ row, sales, canReview }: { row: ReceiptEvidence; sales: ReceiptSaleChoice[]; canReview: boolean }) {
  const [visitId, setVisitId] = useState("");
  const [mode, setMode] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const { run, pending } = useAction();
  const sale = sales.find(s => s.id === visitId);
  return <article className="br-card pad br-form">
    <div><h2 className="br-h3">{row.evidence.party} · ₹{row.evidence.amount.toLocaleString("en-IN")}</h2><p className="br-muted">Bill {row.evidence.billReference} · {row.evidence.date} · {row.company}</p><p className="br-subtle">Source {row.evidence.voucherId} · version {row.source_version} · {row.status}</p></div>
    {row.status === "pending" && canReview && !row.evidence.cancelled ? <>
      <label className="br-field"><span>Exact existing Threadflo sale</span><select className="br-select" value={visitId} onChange={e => { setVisitId(e.target.value); setConfirmed(false); }}><option value="">Select only after verifying party, bill and branch</option>{sales.map(s => <option value={s.id} key={s.id}>{s.label} · {s.branch} · ₹{s.outstanding} outstanding</option>)}</select></label>
      {sale ? <p>Outstanding ₹{sale.outstanding.toLocaleString("en-IN")} → ₹{(sale.outstanding - row.evidence.amount).toLocaleString("en-IN")}. No sale or stock movement is created.</p> : null}
      <label className="br-field"><span>Verified payment mode</span><select className="br-select" value={mode} onChange={e => setMode(e.target.value)}><option value="">Choose from the actual receipt</option><option>Cash</option><option>UPI</option><option>Card</option></select></label>
      <label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> I verified the exact party, bill, company/branch and payment mode.</label>
      <button className="br-btn primary" type="button" disabled={!confirmed || !sale || !mode || sale.outstanding < row.evidence.amount || !!pending} onClick={() => sale && run(`/api/bridge/receipt-evidence/${row.id}`, { visitId, revision: sale.revision, mode, confirmIdentity: true }, { success: "Receipt review processed; check the saved status" })}>Apply verified receipt</button>
    </> : <p>{row.status === "applied" ? "Applied through the existing Sales payment transaction. Replaying this evidence cannot add another payment." : "No automatic financial changes. A conflict or cancelled receipt requires an authorised amendment."}</p>}
  </article>;
}

export function ReceiptReviewView({ connectionId, rows, sales, canReview, databaseAvailable }: { connectionId: string; rows: ReceiptEvidence[]; sales: ReceiptSaleChoice[]; canReview: boolean; databaseAvailable: boolean }) {
  const { run, pending } = useAction();
  return <><AutoRefresh /><PageHeader title="Incoming receipt review" back={{ href: `/erp/${connectionId}`, label: "Connection" }} subtitle="Read-only Tally evidence first. Money is applied only after an exact sale allocation is verified." actions={canReview ? <button className="br-btn" disabled={!!pending} onClick={() => run(`/api/bridge/erp/${connectionId}/receipts`, {}, { success: "Read-only receipt collection queued" })}>Read receipts</button> : null} />
    {!databaseAvailable ? <div className="br-callout">Local UI demo: applying real payments is disabled.</div> : null}
    <p className="br-muted">Only Cash, UPI and Card allocations are supported in this review. Unallocated advances, bank transfers, cancellations and amendments must not be approximated. Showing up to 100 receipts and 50 recent confirmed sales.</p>
    {rows.length ? rows.map(row => <ReceiptCard key={row.id} row={row} sales={sales} canReview={canReview && databaseAvailable} />) : <div className="br-card pad">No receipt evidence collected yet. This does not mean Tally has no receipts.</div>}
  </>;
}
