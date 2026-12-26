"use client";
import { receiptSummary } from "@/lib/threadflo/purchase-receiving";
import { invoiceInterstate } from "@/lib/threadflo/purchase-invoice";
import { editedText } from "@/lib/threadflo/purchase-worklist";
import { calculate, number, type VoucherDocument } from "@/lib/threadflo/voucher-config";
import { PrimaryActionBar } from "../foundation";
import { Button, TaskHeader, money } from "../ui";
import "./purchase-entry.css";
import "./purchase-journey.css";
import "../retail/purchase-review.css";

/** A purchase as its author sees it while it waits for the owner or a manager. Reading only, until they take it back. */
export function SentToCheck({ doc, busy, error, onTakeBack, onClose }: {
  doc: VoucherDocument; busy: boolean; error: string; onTakeBack: () => void; onClose: () => void;
}) {
  const totals = calculate(doc, invoiceInterstate(doc));
  return <section className="pe-screen pe-design wf-purchase-task">
    <TaskHeader title="Sent to check" context={editedText(Date.parse(String(doc.h.sent_to_check))).replace("edited", "Sent")} onBack={onClose} backLabel="Back to Purchase" backDisabled={busy} />
    <div className="purchase-recorded-content">
      <section className="purchase-recorded-summary">
        <strong>{String(doc.h.supplier_name || "Supplier")}</strong>
        <small>{String(doc.h.bill_no || "Unnumbered invoice")}</small>
        <div className="wf-review-row"><span>{receiptSummary(doc)}</span><strong>{money(totals.net)}</strong></div>
      </section>
      <section className="purchase-recorded-summary">
        <h2>Items</h2>
        {totals.lines.map(line => <article className="wf-recorded-item" key={line.id}><div>
          <div className="wf-review-row"><span>{line.name}</span><span>{money(line.taxable)}</span></div>
          <small>{number(line.qty)} {String(line.unit || "pcs")} · {money(number(line.rate))} each</small>
        </div></article>)}
      </section>
      <p className="purchase-to-check-note">The owner or a manager will check this and save it. Stock and accounts change when they do.</p>
      {error ? <p role="alert">{error}</p> : null}
    </div>
    <PrimaryActionBar flow><Button loading={busy} onClick={onTakeBack}>Take it back to change it</Button></PrimaryActionBar>
  </section>;
}
