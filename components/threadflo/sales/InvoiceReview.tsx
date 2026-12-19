"use client";
import {
  paymentAllocation,
  visitTotals,
  type SalesVisit,
} from "@/lib/threadflo/sales-visit";
import { number } from "@/lib/threadflo/voucher-config";
import { FullScreenTask } from "../FullScreenTask";
import { Button, RecordIdentity, money } from "../ui";
import { useAuth } from "@/lib/auth";
import { groupCartLines, checkoutItemTotals } from "@/lib/threadflo/sales-cart";
import { invoiceDate } from "@/lib/threadflo/sales-invoice-display";

export function InvoiceReview({
  visit,
  location,
  credit,
  busy,
  needsTaxReview,
  back,
  confirm,
  compact = false,
  checkout = false,
  taxVerified = false,
}: {
  visit: SalesVisit;
  location: string;
  credit: number;
  busy: boolean;
  needsTaxReview: boolean;
  back: () => void;
  confirm: () => void;
  compact?: boolean;
  checkout?: boolean;
  taxVerified?: boolean;
}) {
  const auth = useAuth();
  const groups = groupCartLines(visit.document.lines),
    products = new Set(
      visit.document.lines.map((line) =>
        JSON.stringify([
          line.pid || line.id,
          line.requestedColour || line.pieceColour || line.variant || "",
          line.requestedSize || line.pieceSize || "",
        ]),
      ),
    ).size;
  const totals = visitTotals(visit),
    items = checkoutItemTotals(visit),
    wholesale = visit.document.h.sale_type === "Wholesale",
    quantity = visit.document.lines.reduce(
      (sum, line) => sum + number(line.qty),
      0,
    );
  let allocation: ReturnType<typeof paymentAllocation> | undefined;
  try {
    allocation = paymentAllocation(
      visit.payments,
      Math.max(0, totals.net - credit),
    );
  } catch {}
  const creditApprovalRequired = Boolean(
    allocation?.remaining &&
      (!visit.document.h.party ||
        !["owner", "admin", "manager"].includes(auth.user?.role || "")),
  );
  const serviceOnly =
    visit.document.lines.length === 1 && visit.document.lines[0].serviceOnly;
  if (checkout && !serviceOnly) {
    const methods=allocation?.allocations.map(p=>p.mode==="Bank transfer"?"Bank":p.mode).join(" + ");
    const advances=(visit.advanceAllocations||[]).reduce((n,a)=>n+a.amount,0);
    const charges=number(visit.document.h.freight)+number(visit.document.h.packing)+number(visit.document.h.other_ch);
    const change=allocation?.allocations.reduce((n,p)=>n+p.change,0)||0;
    const discount=number(visit.document.h.discount_ch);
    const due=visit.document.h.due_date && invoiceDate(visit.document.h.due_date).replace(/ \d{4}$/,"");
    const inclusive=Boolean(visit.document.h.tax_inclusive);
    const row=(label:string,value:string,key=label)=><div className="tf-review-value" key={key}><span>{label}</span><span>{value}</span></div>;
    const node=!wholesale?"2956:28630":allocation?.paid?"2956:28694":"2956:28777";
    return <FullScreenTask title="Review invoice" context={[visit.document.h.customer_name||"Walk-in",wholesale?"Wholesale":"Retail"].join(" · ")} onBack={back} locked={busy} node={node} className="checkout-native-task" footer={<>
      <Button variant="primary" disabled={busy||!allocation||needsTaxReview||creditApprovalRequired||!visit.document.lines.length||!location} onClick={confirm}>{busy?"Recording…":visit.exchange?"Confirm exchange":"Finalize invoice"}</Button>
      <Button disabled={busy} onClick={back}>Back to checkout</Button></>}>
      <h2>Items</h2>
      {groups.map(lines=>{const line=lines[0],qty=lines.reduce((n,l)=>n+number(l.qty),0),amount=lines.reduce((n,l)=>n+(items.lines.find(t=>t.id===l.id)?.amount||0),0);
        const variant=[line.requestedColour||line.pieceColour||line.variant,line.requestedSize||line.pieceSize].filter(Boolean).join(" / ");
        const rate=lines.every(l=>number(l.rate)===number(line.rate))?`${qty} × ${money(number(line.rate))}`:`${qty} ${line.unit||"pcs"}`;
        return <div key={line.id} className="tf-directory-row"><RecordIdentity name={line.name} detail={[variant,rate].filter(Boolean).join(" · ")}/><span className="tf-directory-value">{money(amount)}</span></div>;
      })}
      {row("Selling from",location)}
      <h2>Totals</h2>{(wholesale||discount>0||charges>0)&&row("Items",money(items.items))}
      {discount>0&&row("Bill discount","−"+money(discount))}{charges>0&&row("Additional charges",money(charges))}
      {row("Total · GST "+(inclusive?"inclusive":"exclusive"),money(totals.net))}
      <details className="checkout-tax-review"><summary><RecordIdentity name="Tax breakdown" detail={inclusive?"GST inclusive":"GST exclusive"}/></summary>
        <p>{needsTaxReview?"Review configured HSN, rate and place of supply before issue.":taxVerified?"Item tax and place of supply verified before issue.":"Tax follows each item’s configured HSN, rate and place of supply."}</p>
        {totals.lines.map(line=>row(line.name+" · GST",money(line.tax),line.id))}
      </details>
      <h2>Payment</h2>{advances>0&&row("Prior advance applied",money(advances))}{credit-advances>0&&row("Customer credit applied",money(credit-advances))}
      {row(methods?(wholesale?methods+" received":"Received · "+methods):"Received",money(allocation?.paid||0))}
      {change>0&&row("Cash change",money(change))}
      {row("Outstanding"+(due&&allocation?.remaining?" · "+due:""),money(allocation?.remaining??Math.max(0,totals.net-credit)))}
      {wholesale&&!allocation?.paid&&allocation?.remaining ? <p className="production-caption">No payment receipt will be created.</p>:null}
      {needsTaxReview&&<p role="alert">Review configured HSN, rate and place of supply before issue.</p>}
      {creditApprovalRequired&&<p role="alert">Record the actual payment, or choose an identified customer with manager approval for the outstanding amount.</p>}
    </FullScreenTask>;
  }
  if (checkout && serviceOnly) {
    const line = visit.document.lines[0];
    const row = (label:string,value:string,key=label) => <div key={key} className="tf-review-value"><span>{label}</span><span>{value}</span></div>;
    const change = allocation?.allocations.reduce((n,p) => n + p.change,0) || 0;
    return <FullScreenTask title="Review invoice" context={[visit.document.h.custody_reference,visit.document.h.customer_name].filter(Boolean).join(" · ")}
      node="2959:32943" className="checkout-native-task" locked={busy} onBack={back} footer={<>
        <Button variant="primary" disabled={busy || !allocation || needsTaxReview || creditApprovalRequired || !location} onClick={confirm}>
          {busy ? "Recording…" : "Finalize invoice"}</Button><Button disabled={busy} onClick={back}>Back</Button></>}>
      <div className="tf-directory-row"><RecordIdentity name={line.name} detail="1 service · customer-owned garment" /><span>{money(totals.net)}</span></div>
      {row("Invoice total", money(totals.net))}
      {allocation?.allocations.length ? allocation.allocations.map(p => row("Received · " + p.mode, money(p.amount),p.id)) : row("Received",money(0))}
      {change > 0 && row("Cash change",money(change))}
      {row("Outstanding",allocation ? money(allocation.remaining) : "Review amount")}
      <p className="production-caption">Records the service charge. Garment handover remains separate.</p>
      {(needsTaxReview || creditApprovalRequired) && <p role="alert">{needsTaxReview ? "Review the service SAC and place of supply before issue." : "Record the actual payment or obtain approval for the outstanding amount."}</p>}
    </FullScreenTask>;
  }
  if (serviceOnly)
    return (
      <div
        className="sales-v2-service-review-content"
        data-figma-node="2548:13640"
      >
        <section className="sales-v2-service-review-details">
          <strong className="sales-v2-service-review-customer">
            {String(visit.document.h.customer_name || "Customer")}
            {visit.document.h.mobile
              ? ` · •••• ${String(visit.document.h.mobile).slice(-4)}`
              : ""}
          </strong>
          <div className="sales-v2-service-review-item">
            <span>{visit.document.lines[0].name}</span>
            <strong>{money(totals.net)}</strong>
          </div>
          {allocation?.allocations.length ? (
            allocation.allocations.map((payment) => (
              <div className="sales-v2-service-review-payment" key={payment.id}>
                <span>Received · {payment.mode}</span>
                <strong>{money(payment.amount)}</strong>
              </div>
            ))
          ) : (
            <div className="sales-v2-service-review-payment">
              <span>No money received</span>
              <strong>{money(0)}</strong>
            </div>
          )}
          <div className="sales-v2-service-review-outstanding">
            <strong>Outstanding</strong>
            <strong>{money(allocation?.remaining ?? totals.net)}</strong>
          </div>
          {allocation?.allocations.some((payment) => payment.change > 0) ? (
            <div className="sales-v2-service-review-payment">
              <span>Cash change</span>
              <strong>
                {money(
                  allocation.allocations.reduce(
                    (sum, payment) => sum + payment.change,
                    0,
                  ),
                )}
              </strong>
            </div>
          ) : null}
        </section>
        {needsTaxReview || creditApprovalRequired ? (
          <p role="alert" className="sales-v2-caption">
            {needsTaxReview
              ? "Review the service SAC and place of supply before issue."
              : "Record the actual payment, or obtain manager approval for this customer’s outstanding amount."}
          </p>
        ) : null}
        <Button
          variant="primary"
          disabled={
            busy ||
            !allocation ||
            needsTaxReview ||
            creditApprovalRequired ||
            !location
          }
          onClick={confirm}
        >
          {busy ? "Recording…" : "Issue service invoice"}
        </Button>
        <p className="sales-v2-caption">
          Issue only after verified service tax details.
        </p>
      </div>
    );
  return (
    <div
      className={`wf-invoice-review${wholesale ? " sales-v2-wholesale-review" : ""}`}
      data-figma-node={
        visit.document.h.sale_type === "Wholesale" ? "2455:7908" : "2455:7519"
      }
    >
      {wholesale ? (
        <div className="sales-v2-wholesale-review-customer">
          <strong>
            Wholesale ·{" "}
            {String(visit.document.h.customer_name || "Choose customer")}
          </strong>
          <small>
            {visit.document.h.mobile
              ? `Phone · •••• ${String(visit.document.h.mobile).slice(-4)} · `
              : ""}
            Billing snapshot retained
          </small>
        </div>
      ) : (
        <p className="wf-caption">
          {visit.document.lines.every((line) => line.serviceOnly)
            ? "Service"
            : String(visit.document.h.sale_type || "Retail")}{" "}
          · {String(visit.document.h.customer_name || "Walk-in customer")}
          {visit.document.h.mobile
            ? ` · •••• ${String(visit.document.h.mobile).slice(-4)}`
            : ""}
        </p>
      )}
      <section className="wf-review-card">
        <strong>
          {wholesale ? (
            `${quantity} pieces · ${location || "Choose godown"}`
          ) : (
            <>
              {quantity}{" "}
              {visit.document.lines.every((line) => line.unit === "pcs")
                ? quantity === 1
                  ? "piece"
                  : "pieces"
                : visit.document.lines.every((line) => line.serviceOnly)
                  ? "service"
                  : "units"}{" "}
              · {products} {products === 1 ? "product" : "products"}
            </>
          )}
        </strong>
        <small>
          {wholesale
            ? "Only stock eligible at this godown"
            : `Selling from ${location || "Choose godown"}`}
        </small>
      </section>
      <section className="wf-review-card">
        {wholesale ? (
          <>
            <div className="wf-review-row">
              <span>Items after rate change</span>
              <strong>{money(items.items)}</strong>
            </div>
            <div className="wf-review-row">
              <span>Bill discount</span>
              <strong>−{money(number(visit.document.h.discount_ch))}</strong>
            </div>
            {number(visit.document.h.freight) +
              number(visit.document.h.packing) +
              number(visit.document.h.other_ch) >
            0 ? (
              <div className="wf-review-row">
                <span>Additional charges</span>
                <strong>
                  {money(
                    number(visit.document.h.freight) +
                      number(visit.document.h.packing) +
                      number(visit.document.h.other_ch),
                  )}
                </strong>
              </div>
            ) : null}
            <div className="wf-review-row sales-v2-review-total">
              <strong>
                Total · GST{" "}
                {visit.document.h.tax_inclusive ? "inclusive" : "exclusive"}
              </strong>
              <strong>{money(totals.net)}</strong>
            </div>
          </>
        ) : (
          groups.map((lines) => {
            const line = lines[0],
              qty = lines.reduce((n, l) => n + number(l.qty), 0);
            return (
              <div className="wf-review-row" key={line.id}>
                <span>
                  {line.name} · {qty}{" "}
                  {String(line.unit || "pcs") === "pcs" && qty === 1
                    ? "pc"
                    : String(line.unit || "pcs")}
                </span>
                <strong>
                  {money(
                    lines.reduce(
                      (n, l) =>
                        n +
                        (items.lines.find((t) => t.id === l.id)?.amount || 0),
                      0,
                    ),
                  )}
                </strong>
              </div>
            );
          })
        )}
      </section>
      <p className="wf-tax-callout">
        {needsTaxReview ? (
          "Review configured HSN, rate and place of supply before issue."
        ) : taxVerified ? (
          <>
            Item tax and place of supply verified before issue.
            <br />
            <span>Item tax and place of supply verified before issue.</span>
          </>
        ) : wholesale ? (
          <>
            <span>HSN, place of supply and GST must validate.</span>
            <small>CGST/SGST or IGST follows verified settings.</small>
          </>
        ) : (
          <>
            Tax {visit.document.h.tax_inclusive ? "included in" : "added to"}{" "}
            price; validate configured HSN,
            <br />
            <span>rate and place of supply before issue.</span>
          </>
        )}
      </p>
      <section className="wf-review-card">
        {!wholesale && number(visit.document.h.discount_ch) > 0 ? (
          <div className="wf-review-row">
            <span>Bill discount</span>
            <strong>−{money(number(visit.document.h.discount_ch))}</strong>
          </div>
        ) : null}
        {!wholesale ? (
          <div className="wf-review-row">
            <strong>Grand total</strong>
            <strong>{money(totals.net)}</strong>
          </div>
        ) : null}
        {credit -
          (visit.advanceAllocations || []).reduce((n, a) => n + a.amount, 0) >
        0 ? (
          <div className="wf-review-row">
            <span>Customer credit applied</span>
            <strong>
              {money(
                credit -
                  (visit.advanceAllocations || []).reduce(
                    (n, a) => n + a.amount,
                    0,
                  ),
              )}
            </strong>
          </div>
        ) : null}
        {visit.advanceAllocations?.length ? (
          <div className="wf-review-row">
            <span>Prior advance applied</span>
            <strong>
              {money(
                visit.advanceAllocations.reduce((n, a) => n + a.amount, 0),
              )}
            </strong>
          </div>
        ) : null}
        {wholesale ? (
          <div className="wf-review-row">
            <span>
              Received
              {allocation?.allocations.length
                ? ` · ${allocation.allocations.map((p) => (p.mode === "Bank transfer" ? "Bank" : p.mode)).join(" + ")}`
                : ""}
            </span>
            <strong>{money(allocation?.paid || 0)}</strong>
          </div>
        ) : (
          allocation?.allocations.map((payment) => (
            <div className="wf-review-row" key={payment.id}>
              <span>Received · {payment.mode}</span>
              <strong>{money(payment.amount)}</strong>
            </div>
          ))
        )}
        <div className="wf-review-row">
          <span>
            {wholesale
              ? `Credit${visit.document.h.due_date ? ` · Due ${invoiceDate(visit.document.h.due_date).replace(/ \d{4}$/, "")}` : ""}`
              : "Outstanding"}
          </span>
          <strong>
            {money(allocation?.remaining ?? Math.max(0, totals.net - credit))}
          </strong>
        </div>
        {allocation?.allocations.some((payment) => payment.change > 0) ? (
          <div className="wf-review-row">
            <span>Cash change</span>
            <strong>
              {money(
                allocation.allocations.reduce(
                  (sum, payment) => sum + payment.change,
                  0,
                ),
              )}
            </strong>
          </div>
        ) : null}
      </section>
      <p className="wf-caption">
        {wholesale
          ? allocation?.paid
            ? `Finalize records ${money(allocation.paid)} received and ${money(allocation.remaining)} credit.`
            : `Finalize records ${money(allocation?.remaining || 0)} credit; no receipt is created.`
          : `Finalize records the invoice${allocation?.allocations.length ? ` and ${allocation.allocations.map((p) => (p.mode === "Bank transfer" ? "Bank" : p.mode)).join(" + ")} receipt` : ""} together.`}
      </p>
      {creditApprovalRequired ? (
        <p className="wf-tax-callout">
          Record the actual payment, or choose an identified customer with
          manager approval for the outstanding amount.
        </p>
      ) : null}
      <footer className="wf-action-bar">
        <Button
          variant="primary"
          disabled={
            busy ||
            !allocation ||
            needsTaxReview ||
            creditApprovalRequired ||
            !visit.document.lines.length ||
            !location
          }
          onClick={confirm}
        >
          {busy
            ? "Recording…"
            : visit.exchange
              ? "Confirm exchange"
              : "Finalize invoice"}
        </Button>
        {!compact ? (
          <Button disabled={busy} onClick={back}>
            Back to edit
          </Button>
        ) : null}
      </footer>
    </div>
  );
}
