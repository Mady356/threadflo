"use client";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { canShare } from "@/lib/share/policy";
import { seesBuyingPrices } from "@/lib/buying-prices";
import { PurchaseLinkedShare } from "../retail/PurchaseLinkedShare";
import { HistoricalPurchaseInvoice } from "./HistoricalPurchaseInvoice";
import { ActionLink, Button, PeopleIdentity, TaskHeader, money } from "../ui";
import { PrimaryActionBar } from "../foundation";
import {
  calculate,
  type VoucherDocument,
} from "@/lib/threadflo/voucher-config";
import { invoiceInterstate } from "@/lib/threadflo/purchase-invoice";
import { receiptPartitions } from "@/lib/threadflo/receipt-partitions";
import "./purchase-record-details.css";

type Original = {
  id: string;
  invoice: string;
  date: string;
  total?: number;
  createdAt?: string;
  recordedBy?: string | null;
  document: VoucherDocument;
  locations: { id: string; name: string }[];
};
type Event = { id: string; title: string; href: string };
type Linked = {
  title: string;
  reference: string;
  names: string;
  quantity: number;
  unit?: string;
  base: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
};
/** Read-only projections of the original invoice and acknowledged linked events. */
export function PurchaseRecordDetails({
  purchaseId,
  eventId,
  kind,
  registerQuery,
}: {
  purchaseId: string;
  eventId?: string;
  kind?: string;
  registerQuery?: string;
}) {
  const { user } = useAuth();
  const [viewInvoice, setViewInvoice] = useState(false);
  const [shareAdjustment, setShareAdjustment] = useState(false);
  const [original, setOriginal] = useState<Original | null>(null),
    [events, setEvents] = useState<Event[]>([]),
    [linked, setLinked] = useState<Linked | null>(null),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  const returnView = Boolean(eventId && kind === "return"),
    adjustmentView = Boolean(eventId && kind === "adjustment"),
    title = returnView
      ? "Purchase return record"
      : adjustmentView
        ? "Purchase amount adjustment"
        : "Purchase details";
  useEffect(() => {
    const controller = new AbortController();
    setOriginal(null);
    setLinked(null);
    setEvents([]);
    setError("");
    async function get(url: string) {
      const response = await fetch(url, {
        signal: controller.signal,
        cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok)
        throw Error(body.error || "Could not read this Purchase.");
      return body;
    }
    void (async () => {
      const history = await get(
        `/api/purchase-invoices/linked-records?purchase=${encodeURIComponent(purchaseId)}`,
      );
      if (!history.purchase?.document || history.purchase.id !== purchaseId)
        throw Error("The original Purchase document is unavailable.");
      let detail: Linked | null = null;
      if (eventId) {
        if (returnView) {
          const record = await get(
            `/api/purchase-invoices/return-batch?id=${encodeURIComponent(eventId)}`,
          );
          if (record.purchase_id !== purchaseId)
            throw Error("This return belongs to a different Purchase.");
          const allocations = record.request?.[5]?.allocations,
            items = record.display?.plan?.items;
          if (!Array.isArray(allocations) || !Array.isArray(items))
            throw Error("The recorded return basis is unavailable.");
          const tax = allocations.reduce(
            (sum: any, row: any) => ({
              base: sum.base + row.taxSnapshot.taxable,
              cgst: sum.cgst + row.taxSnapshot.cgst,
              sgst: sum.sgst + row.taxSnapshot.sgst,
              igst: sum.igst + row.taxSnapshot.igst,
              total: sum.total + row.taxSnapshot.amount,
            }),
            { base: 0, cgst: 0, sgst: 0, igst: 0, total: 0 },
          );
          detail = {
            title,
            reference: record.id,
            names: [...new Set(items.map((row: any) => row.name))].join(" · "),
            quantity: record.request[3].reduce(
              (sum: number, row: any) => sum + row.quantity,
              0,
            ),
            base: tax.base / 100,
            cgst: tax.cgst / 100,
            sgst: tax.sgst / 100,
            igst: tax.igst / 100,
            total: tax.total / 100,
          };
        } else if (adjustmentView) {
          const result = await get(
              `/api/purchase-invoices/adjustments?purchase=${encodeURIComponent(purchaseId)}`,
            ),
            record = result.adjustments.find((row: any) => row.id === eventId);
          if (!record) throw Error("The recorded correction is unavailable.");
          const tax = record.tax_snapshot;
          const originalLine = history.purchase.document.lines.find((line: {id: string}) => record.target === `line:${line.id}`);
          const delta = tax.lineDeltas?.find((row: {documentLineId: string}) => row.documentLineId === originalLine?.id);
          detail = {
            title,
            reference: record.id,
            names: originalLine ? "Rate correction" : "Charge correction",
            quantity: Number(delta?.quantity || 0),
            unit: originalLine?.unit,
            base: Number(tax.base),
            cgst: Number(tax.cgst),
            sgst: Number(tax.sgst),
            igst: Number(tax.igst),
            total: Number(record.total_delta),
          };
        } else throw Error("Choose a supported linked Purchase record.");
      }
      if (!controller.signal.aborted) {
        setOriginal(history.purchase);
        setEvents(history.events || []);
        setLinked(detail);
      }
    })().catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [purchaseId, eventId, returnView, adjustmentView, title, attempt]);
  const query = registerQuery ? `?q=${encodeURIComponent(registerQuery)}` : "";
  const recordHref = `/more/purchases/${purchaseId}${query}`;
  const doc = original?.document,
    totals = doc ? calculate(doc, invoiceInterstate(doc)) : null,
    // Staff see what came and who saved it. Amounts are for the owner and managers.
    hidden = !seesBuyingPrices(user?.role),
    savedAt = original?.createdAt ? new Date(original.createdAt) : null,
    savedBy = original?.recordedBy ? `Saved by ${original.recordedBy}${savedAt && !Number.isNaN(savedAt.getTime()) ? ` · ${savedAt.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}` : ""}` : "";
  return (
    <section
      className="purchase-details-workspace"
      data-figma-node={
        returnView ? "2387:8357" : adjustmentView ? "2387:8383" : "2387:8341"
      }
    >
      <TaskHeader
        title={title}
        context={
          eventId
            ? `${original?.invoice || "Original Purchase"} · linked record`
            : undefined
        }
        back={eventId ? recordHref : `/more/purchases${query}`}
      />
      <div className="purchase-details-content">
        {error ? (
          <div role="alert">
            {error}
            <Button onClick={() => setAttempt((value) => value + 1)}>
              Retry original record
            </Button>
          </div>
        ) : !original ? (
          <p role="status">Loading original Purchase…</p>
        ) : linked ? (
          <section className="purchase-linked-card">
            <strong>{linked.title}</strong>
            <small>{linked.reference}</small>
            <p className="purchase-details-row">
              <span>{String(doc?.h.supplier_name || "Supplier")}</span>
              <span>{original.invoice}</span>
            </p>
            <p className="purchase-details-row">
              <span>{linked.names}</span>
              <span>{linked.quantity ? `${linked.quantity} ${linked.unit || "pcs"}` : ""}</span>
            </p>
            <dl>
              {[
                ["Base", linked.base],
                ["CGST", linked.cgst],
                ["SGST", linked.sgst],
                ...(linked.igst ? [["IGST", linked.igst]] : []),
                ["Total", linked.total],
              ].map(([label, value]) => (
                <div className="purchase-details-row" key={label}>
                  <dt>{label}</dt>
                  <dd>{money(Number(value))}</dd>
                </div>
              ))}
            </dl>
          </section>
        ) : doc && totals ? (
          <>
            <PeopleIdentity
              name={String(doc.h.supplier_name || "Supplier")}
              detail={`${String(doc.h.vchr || original.id)} · ${original.invoice}`}
            />
            {savedBy ? <div><small>Saved by</small><p>{savedBy.replace("Saved by ", "")}</p></div> : null}
            <div>
              <small>Invoice date & location</small>
              <p>
                {new Date(`${doc.h.date}T12:00:00`).toLocaleDateString(
                  "en-IN",
                  { day: "numeric", month: "short", year: "numeric" },
                )}{" "}
                ·{" "}
                {original.locations.find((row) => row.id === doc.h.godown)
                  ?.name || "Location unavailable"}
              </p>
            </div>
            <strong>Items</strong>
            {doc.lines.map((line) => (
              <article key={line.id}>
                <small>
                  {line.name} ·{" "}
                  {[
                    ...new Set(
                      receiptPartitions(line)
                        .map((row) => row.colour)
                        .filter(Boolean),
                    ),
                  ].join(" / ")}
                </small>
                <p>
                  {receiptPartitions(line)
                    .map((row) => `${row.size || row.colour} ${row.quantity}`)
                    .join(" + ")}
                  {receiptPartitions(line).length ? " = " : ""}
                  {line.qty} {line.unit || "pcs"}{hidden ? "" : ` × ${money(Number(line.rate))}`}
                </p>
                <p>
                  Supplier article {String(line.supplierCode || "Not recorded")}
                  {hidden ? "" : ` · ${money(
                    Number(line.qty) *
                      Number(line.rate) *
                      (1 - Number(line.disc || 0) / 100),
                  )}`}
                </p>
              </article>
            ))}
            {hidden ? <p className="purchase-details-hidden">Amounts and the supplier’s bill are kept for the owner and managers.</p> : <>
            <strong>Invoice totals</strong>
            <div>
              <small>Taxable amount</small>
              <p>{money(totals.taxable)}</p>
            </div>
            <div>
              <small>{totals.igst ? "IGST" : "CGST + SGST"}</small>
              <p>
                {totals.igst
                  ? money(totals.igst)
                  : `${money(totals.cgst)} + ${money(totals.sgst)} = ${money(totals.cgst + totals.sgst)}`}
              </p>
            </div>
            <div className="purchase-details-total">
              <small>Invoice total</small>
              <strong>{money(Number(original.total))}</strong>
              <small>
                {doc.lines
                  .map((line) => `${line.qty} ${line.unit || "pcs"}`)
                  .join(" + ")}{" "}
                · {original.invoice}
              </small>
            </div>
            </>}
            <ActionLink variant="navigation" href={`/r/${purchaseId}`}>
              <span>Open purchase record<small>{String(doc.h.vchr || original.invoice)}</small></span>
              <span aria-hidden="true">›</span>
            </ActionLink>
            {!hidden && canShare(user?.role ?? null, "purchase", "document") && <Button variant="navigation" onClick={() => setViewInvoice(true)}>View purchase invoice <span aria-hidden="true">›</span></Button>}
            {events
              .filter((event) =>
                /return recorded|correction recorded/i.test(event.title),
              )
              .map((event) => (
                <ActionLink
                  key={event.id}
                  variant="navigation"
                  href={`${recordHref}${query ? "&" : "?"}event=${event.id}&kind=${/return/i.test(event.title) ? "return" : "adjustment"}`}
                >
                  {event.title}
                  <span>View</span>
                </ActionLink>
              ))}
          </>
        ) : null}
      </div>
      {viewInvoice && original?.id === purchaseId && doc && !eventId && <HistoricalPurchaseInvoice id={purchaseId} document={doc} onClose={() => setViewInvoice(false)} />}
      {shareAdjustment && eventId && linked && adjustmentView && canShare(user?.role ?? null, "purchase", "document") && (
        <PurchaseLinkedShare kind="adjustment" purchaseId={purchaseId} recordId={eventId} onClose={() => setShareAdjustment(false)} />
      )}
      {eventId && adjustmentView ? (
        <PrimaryActionBar flow>
          {linked && canShare(user?.role ?? null, "purchase", "document") && <Button variant="primary" onClick={() => setShareAdjustment(true)}>Share adjustment</Button>}
          <ActionLink variant="secondary" href={recordHref}>Done</ActionLink>
        </PrimaryActionBar>
      ) : eventId ? (
        <PrimaryActionBar flow>
          <ActionLink variant="primary" href={recordHref}>
            Back to purchase
          </ActionLink>
        </PrimaryActionBar>
      ) : null}
    </section>
  );
}
