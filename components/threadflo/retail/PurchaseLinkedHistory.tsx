"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useAuth } from "@/lib/auth";
import { canShare } from "@/lib/share/policy";
import { seesBuyingPrices } from "@/lib/buying-prices";
import { HistoricalPurchaseInvoice } from "../purchase-entry/HistoricalPurchaseInvoice";
import { Button, TaskHeader, ActionLink, NavigationAction, money } from "../ui";
import { PrimaryActionBar } from "../foundation";
import { ProductionFlow } from "../production/ProductionFlow";
import { calculate, number, type VoucherDocument } from "@/lib/threadflo/voucher-config";
import { invoiceInterstate, hasPurchaseSource } from "@/lib/threadflo/purchase-invoice";
import { receivingAllocations, receiptVariantSummary, receiptInvoicedSummary, receiptQuantity } from "@/lib/threadflo/purchase-receiving";
import "./purchase-history.css";

type Event = { id: string; at: string; title: string; detail: string; href: string; kind?: "receipt" | "return" | "correction" | "credit" };
type Purchase = {
  id: string; invoice: string; date: string; createdAt: string; total: number;
  supplierId: string; document: VoucherDocument | null;
  recordedBy?: string | null;
  locations: { id: string; name: string }[];
};
const dateLabel = (value: string) => {
  const date = new Date(value.length === 10 ? `${value}T12:00:00` : value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-IN", {
    day: "2-digit", month: "short", year: "numeric",
  });
};

export function PurchaseLinkedHistory({ purchaseId, onClose, document, locationName, original, extras, canReturn = false, onPrintLabels }: {
  purchaseId: string; onClose: () => void; document?: VoucherDocument;
  locationName?: string; original?: () => void; extras?: ReactNode;
  /** Actions are offered where the record was opened to read, not from inside a correction. */
  canReturn?: boolean; onPrintLabels?: () => void;
}) {
  const { user } = useAuth();
  const [viewInvoice, setViewInvoice] = useState(false);
  const [events, setEvents] = useState<Event[]>([]),
    [purchase, setPurchase] = useState<Purchase | null>(null),
    [error, setError] = useState(""), [retry, setRetry] = useState(0),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(""); setPurchase(null); setEvents([]);
    void fetch(`/api/purchase-invoices/linked-records?purchase=${encodeURIComponent(purchaseId)}`, {
      signal: controller.signal, cache: "no-store",
    }).then(async (response) => {
      const body = await response.json();
      if (!response.ok) throw Error(body.error);
      if (!controller.signal.aborted) {
        setEvents(body.events || []); setPurchase(body.purchase || null);
      }
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [purchaseId, retry]);
  const doc = purchase?.document || document,
    invoice = purchase?.invoice || String(doc?.h.bill_no || purchaseId),
    date = purchase?.createdAt || purchase?.date || String(doc?.h.date || ""),
    supplierId = purchase?.supplierId || String(doc?.h.party || ""),
    places = new Map((purchase?.locations || []).map(place => [place.id, place.name])),
    allocatedPlaces = doc ? [...new Set(doc.lines.flatMap(line => receivingAllocations(line, String(doc.h.godown || "")).map(row => row.location)).filter(Boolean))] : [],
    placeNames = allocatedPlaces.map(id => places.get(id)).filter(Boolean).join(" · ") || locationName,
    // Staff see what came and who saved it. Amounts and the supplier's bill are for the owner and managers.
    hidden = !seesBuyingPrices(user?.role),
    total = hidden ? undefined : purchase?.total ?? (doc ? calculate(doc, invoiceInterstate(doc)).net : undefined),
    savedAt = purchase?.createdAt ? new Date(purchase.createdAt) : null,
    savedBy = purchase?.recordedBy ? `Saved by ${purchase.recordedBy}${savedAt && !Number.isNaN(savedAt.getTime()) ? ` · ${savedAt.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}` : ""}` : "",
    items = doc ? [...new Map(doc.lines.filter(line => line.pid).map(line => [line.pid, line])).values()] : [];
  const receivedPieces = doc ? doc.lines.filter(line => (line.unit || "pcs") === "pcs").reduce((sum, line) => sum + receiptQuantity(line), 0) : 0;
  const related = events.filter(event => event.kind !== "receipt" && event.kind !== "credit");
  return <ProductionFlow label="Purchase record" onClose={onClose}>
    <TaskHeader title="Purchase record" onBack={onClose} backLabel="Back to purchase" />
    <div className="purchase-history-content" data-figma-node={related.length ? "2947:26863" : "2931:22585"}>
      {doc && <section className="purchase-record-overview">
        <strong>{String(doc.h.supplier_name || "Supplier")}</strong>
        <small>{[doc.h.vchr && doc.h.vchr !== "Auto on confirmation" ? doc.h.vchr : "", `Supplier invoice ${invoice}`, doc.h.date && dateLabel(String(doc.h.date))].filter(Boolean).join(" · ")}</small>
        {savedBy ? <small className="purchase-record-saved-by">{savedBy}</small> : null}
        <div className="purchase-record-value"><span>{doc.lines.length} {doc.lines.length === 1 ? "item" : "items"} · {receiptInvoicedSummary(doc)}</span><strong>{total !== undefined && money(total)}</strong></div>
        {hidden ? <p className="purchase-record-hidden">Amounts and the supplier’s bill are kept for the owner and managers.</p> : null}
        <h2>Items</h2>
        {doc.lines.map(line => <div key={line.id} className="purchase-record-line">
          <strong>{line.supplierCode || line.name}</strong><small>{[`${number(line.qty)} ${line.unit || "pcs"}`, receiptVariantSummary(line)].filter(Boolean).join(" · ")}</small>
        </div>)}
        {onPrintLabels || (canReturn && !hidden) ? <h2>Actions</h2> : null}
        {canReturn && !hidden ? <ActionLink variant="navigation" className="purchase-record-action" href={`/purchase/purchase-returns?purchase=${encodeURIComponent(purchaseId)}`}>
          <span>Return or correct<small>Send goods back or fix an amount</small></span><span aria-hidden="true">›</span>
        </ActionLink> : null}
        {onPrintLabels ? <NavigationAction className="purchase-record-action" onClick={onPrintLabels}>
          <span>Print labels<small>{receivedPieces ? `${receivedPieces} ${receivedPieces === 1 ? "piece" : "pieces"} · print again` : "Choose pieces to print"}</small></span><span aria-hidden="true">›</span>
        </NavigationAction> : null}
        {hidden ? null : <h2>Documents</h2>}
        {!hidden && canShare(user?.role ?? null, "purchase", "document") && <NavigationAction className="purchase-record-action" onClick={() => setViewInvoice(true)}>
          <span>Purchase invoice<small>View or share</small></span><span aria-hidden="true">›</span>
        </NavigationAction>}
        {hidden ? null : original && hasPurchaseSource(doc) ? <NavigationAction className="purchase-record-action" onClick={original}>
          <span>Original supplier invoice<small>View uploaded pages</small></span><span aria-hidden="true">›</span>
        </NavigationAction> : doc.sourceUrl ? <ActionLink variant="navigation" className="purchase-record-action" href={doc.sourceUrl} target="_blank" rel="noopener noreferrer">
          <span>Original supplier invoice<small>View uploaded pages</small></span><span aria-hidden="true">›</span>
        </ActionLink> : null}
      </section>}
      {loading ? <p role="status">Loading linked records…</p> : null}
      {error ? <div role="alert">{error}<Button variant="navigation" onClick={() => setRetry(value => value + 1)}>Retry linked history</Button></div> : null}
      {hidden ? null : <h2>Related activity</h2>}
      {related.map(event => <ActionLink key={event.id} variant="navigation" className="purchase-record-action"
        href={event.href} title={[event.detail, event.at ? dateLabel(event.at) : ""].filter(Boolean).join(" · ")}>
        <span>{event.title}<small>{event.kind === "return" ? "View generated return document" : event.kind === "correction" ? "View amount adjustment" : event.detail}</small></span><span aria-hidden="true">›</span>
      </ActionLink>)}
      {!hidden && !related.length && !error && !loading && <details className="purchase-record-related"><summary>Returns and corrections<small>See linked records</small></summary><p>No linked returns or corrections.</p></details>}
      {hidden ? null : <details className="purchase-history-activity"><summary>Earlier activity &amp; account details</summary>
        <section className="purchase-history-summary">
          <strong>Purchase recorded</strong>
          {date && <small>{[purchase?.recordedBy, dateLabel(date)].filter(Boolean).join(" · ")}</small>}
          {placeNames && <p>{placeNames}</p>}
          <p>{invoice}{total !== undefined ? ` · ${money(total)}` : ""}</p>
        </section>
        {supplierId && <ActionLink variant="navigation" className="purchase-record-action" href={`/more/parties/${encodeURIComponent(supplierId)}`}><span>Supplier · {String(doc?.h.supplier_name || "Supplier")}</span><span>Open</span></ActionLink>}
        {items.map(line => <ActionLink key={line.pid} variant="navigation" className="purchase-record-action" href={`/products/${encodeURIComponent(line.pid)}`}><span>{line.name}</span><span>Item details</span></ActionLink>)}
        {events.filter(event => event.kind === "receipt" || event.kind === "credit").map(event => <ActionLink key={event.id} variant="navigation" className="purchase-record-action" href={event.href} title={event.detail}><span>{event.title}</span><span>View</span></ActionLink>)}
        {doc?.history.map((event, index) => <article key={index}><strong>{event.title}</strong><p>{event.detail}</p></article>)}
        {extras}
      </details>}
    </div>
    <PrimaryActionBar flow><Button variant="primary" onClick={onClose}>Done</Button></PrimaryActionBar>
    {viewInvoice && doc && <HistoricalPurchaseInvoice id={purchaseId} document={doc} onClose={() => setViewInvoice(false)} />}
  </ProductionFlow>;
}
