"use client";
import { variantLabel } from "@/lib/threadflo/sales-variant";
import {invoiceBalance} from '@/lib/threadflo/sales-finance';
import { Scissors, ChevronRight } from "lucide-react";
import Link from "next/link";
import type { SalesVisit, VisitRecord } from "@/lib/threadflo/sales-visit";
import { visitTotals } from "@/lib/threadflo/sales-visit";
import { number } from "@/lib/threadflo/voucher-config";
import { Button, Photo, Empty, money } from "../ui";
export function SalesBill({
  visit,
  record,
  edit,
  add,
  scan,
  charges,
  tax,
}: {
  visit: SalesVisit;
  record: VisitRecord | null;
  edit: (id: string) => void;
  add: () => void;
  scan: () => void;
  charges: () => void;
  tax: () => void;
}) {
  const totals = visitTotals(visit),
    confirmed = visit.status === "confirmed";
  if(confirmed&&record){const remaining=invoiceBalance(record),reference=record.invoice_number||String(visit.document.h.issued_invoice_number||'Invoice');return <section className="wf-issued-invoice" aria-label="Bill" data-figma-node="2188:24964"><header><div className="wf-review-row"><h2>{reference}</h2><small>{remaining>0?'Payment due':'Paid'}</small></div><small>{String(visit.document.h.customer_name||'Walk-in')}{visit.document.h.mobile?` · •••• ${String(visit.document.h.mobile).slice(-4)}`:''}</small><small>Issued {String(visit.document.h.date||'')}</small></header><div className="wf-review-row"><h3>Items</h3><small>{visit.document.lines.reduce((sum,line)=>sum+number(line.qty),0)} pieces</small></div>{visit.document.lines.map(line=>{const issued=record.lines?.find(item=>item.id===line.id);return <button key={line.id} className="wf-issued-line" onClick={()=>edit(line.id)}><Photo src={line.photo}/><span><strong>{line.name}</strong><small>{String(line.variant||line.code||'Code not set')} · {number(line.qty)} × {money(number(line.rate))}</small>{issued&&issued.handed<issued.quantity?<small>{issued.handed} handed over · {issued.quantity-issued.handed} to collect</small>:null}</span><strong>{money(issued?.total??totals.lines.find(item=>item.id===line.id)?.amount??0)}</strong></button>;})}<div className="wf-issued-total"><span>Invoice total</span><strong>{money(record.total)}</strong></div>{record.receipts?.filter(receipt=>receipt.mode!=='Refund').map(receipt=><div className="wf-review-row wf-issued-payment" key={receipt.id}><span>{receipt.mode==='Return credit'?'Credit applied':`Payment · ${receipt.mode}`}</span><strong>{money(receipt.amount)}</strong></div>)}{record.returned>0?<div className="wf-review-row wf-issued-payment"><span>Returns / adjustments</span><strong>{money(record.returned)}</strong></div>:null}{record.adjusted?<div className="wf-review-row wf-issued-payment"><span>Amount corrections</span><strong>{money(record.adjusted)}</strong></div>:null}{record.amountCorrections?.map(adjustment=><Link className="wf-text-action" key={adjustment.id} href={`/sales/corrections?visit=${visit.id}&adjustment=${adjustment.id}`}>{adjustment.reference} · {money(adjustment.amount)} · {adjustment.settlement} ›</Link>)}{remaining>0?<div className="wf-review-row wf-issued-payment"><span>Outstanding</span><strong>{money(remaining)}</strong></div>:null}<button className="wf-text-action" onClick={tax}>GST {visit.document.h.tax_inclusive?'included':'additional'} · Details ›</button>{record.lines?.filter(line=>line.production_job_id).map(line=><Link className="wf-text-action" key={line.id} href={`/production?entity=${visit.document.h.company_entity_id}&job=${line.production_job_id}`}>{line.snapshot.name} · Production · {line.readiness||'View work'} ›</Link>)}</section>;}
  return (
    <section className="sv-bill" aria-label="Bill">
      {confirmed ? (
        <div className="sv-status-grid">
          <div>
            <small>Sale</small>
            <b>Confirmed</b>
            <small>{money(record?.total || 0)}</small>
          </div>
          <div>
            <small>Paid</small>
            <b>{money(record?.paid || 0)}</b>
            <small>
              {money(
                Math.max(
                  0,
                  (record?.total || 0) -
                    (record?.paid || 0) -
                    (record?.returned || 0),
                ),
              )}{" "}
              left
            </small>
          </div>
          <div>
            <small>Handed over</small>
            <b>
              {record?.lines?.filter((l) => l.handed >= l.quantity).length || 0}{" "}
              of {record?.lines?.length || 0} lines
            </b>
            <small>
              {record?.lines?.filter(
                (l) => l.readiness === "Ready" && l.handed < l.quantity,
              ).length || 0}{" "}
              ready
            </small>
          </div>
        </div>
      ) : null}
      {visit.exchange && !confirmed ? (
        <div className="sv-preview">
          <h3>Coming back</h3>
          <p>
            Return value {money(visit.exchange.value)} ·{" "}
            {visit.exchange.lines.map((l) => l.disposition).join(", ")}
          </p>
          <Link
            href={`/sales/sales-returns?visit=${visit.exchange.sourceId}&replacement=${visit.id}`}
          >
            View original sale
          </Link>
          <p>Nothing has been received or refunded yet.</p>
        </div>
      ) : null}
      <div className="sv-section-heading">
        <strong>{visit.document.lines.length} items</strong>
        {!confirmed && <button onClick={add}>Add item</button>}
      </div>
      {!visit.document.lines.length ? (
        <Empty title="Your bill is empty">
          <div className="sv-actions">
            <Button onClick={scan}>Scan item</Button>
            <Button onClick={add}>Browse items</Button>
          </div>
        </Empty>
      ) : (
        visit.document.lines.map((line) => {
          const calculated = totals.lines.find((l) => l.id === line.id),
            issued = record?.lines?.find((l) => l.id === line.id);
          return (
            <button
              className="sv-bill-line"
              key={line.id}
              onClick={() => edit(line.id)}
            >
              <Photo src={line.photo} />
              <div>
                <strong>{line.name}</strong>
                <small>
                  {line.code} · {variantLabel(line.variant)} ·{" "}
                  {number(line.qty)} {String(line.unit || "pcs")}
                </small>
                <span className="sv-handover">
                  {confirmed
                    ? `${issued?.handed || 0}/${number(line.qty)} handed over${issued?.returned ? ` · ${issued.returned} returned` : ""}`
                    : String(line.handover || "Take now")}
                </span>
                {line.service && (
                  <div className="sv-service">
                    <strong>
                      <Scissors />
                      {String(line.service)} ·{" "}
                      {number(line.serviceCharge) > 0
                        ? money(number(line.serviceCharge))
                        : "included"}
                    </strong>
                    <small>
                      {String(line.readyDate || "Ready date needed")}
                      {confirmed && issued?.task_id
                        ? ` · ${issued.readiness || "Awaiting work"}`
                        : ""}
                    </small>
                  </div>
                )}
              </div>
              <b>{money(issued?.total ?? calculated?.amount ?? 0)}</b>
            </button>
          );
        })
      )}
      {confirmed
        ? record?.lines
            ?.filter((l) => l.production_job_id)
            .map((l) => (
              <Link
                className="sv-text-link"
                key={l.id}
                href={`/production?entity=${visit.document.h.company_entity_id}&job=${l.production_job_id}`}
              >
                {l.snapshot.name} · Production · {l.readiness}
              </Link>
            ))
        : null}
      <button className="sv-disclosure" onClick={charges}>
        <span>
          <strong>Discounts & charges</strong>
          <small>
            {totals.disc || totals.charges
              ? `${money(totals.disc)} line discounts · ${money(totals.charges + totals.chargeTax)} net charges`
              : "None added"}
          </small>
        </span>
        <ChevronRight />
      </button>
      <button className="sv-disclosure" onClick={tax}>
        <span>
          GST {visit.document.h.tax_inclusive ? "included" : "additional"}
        </span>
        <span>Details</span>
      </button>
      {confirmed && (
        <div className="sv-summary">
          <div>
            <span>Sale total</span>
            <b>{money(record?.total || 0)}</b>
          </div>
          <div>
            <span>Returns</span>
            <b>{money(record?.returned || 0)}</b>
          </div>
          <div>
            <span>Recorded / applied</span>
            <b>{money(record?.paid || 0)}</b>
          </div>
          <div>
            <span>Remaining on this sale</span>
            <b>
              {money(
                (record?.total || 0) -
                  (record?.returned || 0) -
                  (record?.paid || 0),
              )}
            </b>
          </div>
        </div>
      )}
    </section>
  );
}
