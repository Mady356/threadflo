"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Button, TaskHeader, ActionLink, NavigationAction, money } from "../ui";
import { PrimaryActionBar } from "../foundation";
import { ProductionFlow } from "../production/ProductionFlow";
import { calculate, number, type VoucherDocument } from "@/lib/threadflo/voucher-config";
import { invoiceInterstate, hasPurchaseSource } from "@/lib/threadflo/purchase-invoice";
import { receivingAllocations } from "@/lib/threadflo/purchase-receiving";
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

export function PurchaseLinkedHistory({ purchaseId, onClose, document, locationName, original, extras }: {
  purchaseId: string; onClose: () => void; document?: VoucherDocument;
  locationName?: string; original?: () => void; extras?: ReactNode;
}) {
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
    total = purchase?.total ?? (doc ? calculate(doc, invoiceInterstate(doc)).net : undefined),
    items = doc ? [...new Map(doc.lines.filter(line => line.pid).map(line => [line.pid, line])).values()] : [];
  return <ProductionFlow label="Purchase history" onClose={onClose}>
    <TaskHeader title="Purchase history" context={invoice} onBack={onClose} backLabel="Back to purchase" />
    <div className="purchase-history-content" data-figma-node="2387:10074">
      {(doc || purchase) ? <section className="purchase-history-summary">
        <strong>Purchase recorded</strong>
        {date ? <small>{[purchase?.recordedBy, dateLabel(date)].filter(Boolean).join(" · ")}</small> : null}
        {doc?.lines.length ? <p>{doc.lines.map(line => `${number(line.qty)} ${line.unit || "pcs"} ${line.name}`).join(" · ")}</p> : null}
        {placeNames ? <p>{placeNames}</p> : null}
        <p>{invoice}{total !== undefined ? ` · ${money(total)}` : ""}</p>
      </section> : null}
      {loading ? <p role="status">Loading linked records…</p> : null}
      {error ? <div role="alert">{error}<Button variant="navigation" onClick={() => setRetry(value => value + 1)}>Retry linked history</Button></div> : null}
      {events.filter(event => event.kind !== "receipt" && event.kind !== "credit").map(event => <ActionLink key={event.id} variant="navigation" className="tf-action-row purchase-history-link" href={event.href} title={[event.detail, event.at ? dateLabel(event.at) : ""].filter(Boolean).join(" · ")}>
        <span>{event.title}</span><span>View</span>
      </ActionLink>)}
      {supplierId ? <ActionLink variant="navigation" className="tf-action-row purchase-history-link" href={`/more/parties/${encodeURIComponent(supplierId)}`}>
        <span>Supplier · {String(doc?.h.supplier_name || "Supplier")}</span><span>Open</span>
      </ActionLink> : null}
      {items.map(line => <ActionLink key={line.pid} variant="navigation" className="tf-action-row purchase-history-link" href={`/products/${encodeURIComponent(line.pid)}`}>
        <span>{line.name}</span><span>Item details</span>
      </ActionLink>)}
      {doc && original && hasPurchaseSource(doc) ? <NavigationAction onClick={original}><span>Original invoice</span><span>View</span></NavigationAction> : doc?.sourceUrl ? <ActionLink variant="navigation" className="tf-action-row purchase-history-link" href={doc.sourceUrl} target="_blank" rel="noopener noreferrer"><span>Original invoice</span><span>View</span></ActionLink> : null}
      {events.some(event => event.kind === "receipt" || event.kind === "credit") || doc?.history.length || extras ? <details className="purchase-history-activity"><summary>Earlier activity &amp; account details</summary>
        {events.filter(event => event.kind === "receipt" || event.kind === "credit").map(event => <ActionLink key={event.id} variant="navigation" className="tf-action-row purchase-history-link" href={event.href} title={event.detail}><span>{event.title}</span><span>View</span></ActionLink>)}
        {doc?.history.map((event, index) => <article key={index}><strong>{event.title}</strong><p>{event.detail}</p></article>)}
        {extras}
      </details> : null}
    </div>
    <PrimaryActionBar flow><Button variant="primary" onClick={onClose}>Back to purchase</Button></PrimaryActionBar>
  </ProductionFlow>;
}
