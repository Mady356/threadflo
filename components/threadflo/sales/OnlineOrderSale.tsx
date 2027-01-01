"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { count, shortDay } from "@/lib/connection-agents/lines";
import { orderMoney } from "@/lib/threadflo/online-orders";
import { itemsTotal, openSale, saleOfOrder, type OnlineSale, type SaleItem } from "@/lib/threadflo/online-sale";
import { newSaleDocument } from "@/lib/threadflo/sales-new-document";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import { ActionLink, Alert, Button, TaskHeader } from "../ui";
import { catalogueLine, lookupCatalogue } from "./useSalesCatalogue";
import "./sales-v2.css";
import "./online-orders.css";

const PER_ASK = 40;
function itemWords(item: SaleItem) {
  const pieces = count(item.quantity, "pc", "pcs"), here = item.here ?? 0;
  return here >= item.quantity ? `${pieces} · takes ${item.quantity} from the shop` : item.unsure ? `${pieces} · size or colour not recorded` : `${pieces} · only ${here} free in this shop`;
}
const Item = ({ name, detail, value }: { name: string; detail: string; value: string }) => <div className="tf-directory-row online-order-line"><span className="tf-directory-identity"><strong>{name}</strong><small>{detail}</small></span><span className="tf-directory-value">{value}</span></div>;

/**
 * Record sale, from an online order that was sent. It records nothing itself: it saves an ordinary draft with the order's
 * matched items and opens it on the Sell screen, where staff choose each piece, say where it went and how it was paid, and confirm.
 */
export function OnlineOrderSale() {
  const boot = useWorkspaceBootstrap().data, auth = useAuth(), router = useRouter(), id = useSearchParams().get("id") || "", entity = boot?.activeEntityId || "", back = `/sales/orders/online/order?id=${encodeURIComponent(id)}`;
  const [sale, setSale] = useState<OnlineSale | null>(null), [error, setError] = useState(""), [attempt, setAttempt] = useState(0), [busy, setBusy] = useState(false), [failed, setFailed] = useState("");
  // One draft for each visit to this page: a second press after a lost answer sends the same one again.
  const request = useRef<{ id: string; eventId: string; revision: 0; action: "save"; document: SalesVisit } | null>(null);
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setSale(null); setError(""); setFailed(""); request.current = null;
    void fetch("/api/connection-agents/online-sale?" + new URLSearchParams({ entity, id }), { cache: "no-store", signal: controller.signal })
      .then(async response => { const body = await response.json().catch(() => null); if (!response.ok || !body) throw Error(body?.error || "This order could not be opened. Try again."); setSale(body as OnlineSale); })
      .catch(reason => { if (!controller.signal.aborted) setError((reason as Error).message); });
    return () => controller.abort();
  }, [entity, id, attempt]);

  async function open() {
    if (!sale || !boot || !auth.user || busy) return;
    setBusy(true); setFailed("");
    try {
      let visit = sale.draft;
      if (!visit) {
        if (!request.current) {
          const document = newSaleDocument(boot, auth.user.id), ids = [...new Set(sale.items.map(item => item.item))], items = [];
          for (let at = 0; at < ids.length; at += PER_ASK) items.push(...await lookupCatalogue(entity, String(document.h.godown), { ids: ids.slice(at, at + PER_ASK) }));
          const made = saleOfOrder(sale, { document, items, line: catalogueLine, operator: auth.user.name || auth.user.email || "Staff", now: new Date(), price: ["owner", "admin", "manager"].includes(auth.user.role || "") });
          request.current = { id: made.id, eventId: crypto.randomUUID(), revision: 0, action: "save", document: made };
        }
        const response = await fetch("/api/sales/visits", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request.current) });
        if (!response.ok) throw Error((await response.json().catch(() => null))?.error || "The sale could not be opened. Nothing was recorded. Try again.");
        visit = request.current.id;
      }
      let current: string | null = null;
      try { current = localStorage.getItem(`threadflo:sales:active:v1:${auth.user.businessId}:${auth.user.id}:${entity}`); } catch { /* Without it Sell opens this sale straight away. */ }
      router.push(openSale(visit, sale.order.name, current));
    } catch (reason) { setFailed((reason as Error).message); setBusy(false); }
  }

  const order = sale?.order, total = sale ? itemsTotal(sale) : 0, pieces = sale?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0, price = (value: number) => orderMoney(value, order!.currency);
  return <section className="so-screen sales-v2 online-orders online-order" data-figma-node="3279:6761">
    <TaskHeader title="Record sale" back={back} context={order ? `From order ${order.name}` : "Online order"} />
    <div className="so-body">
      {error ? <div role="alert">{error}<Button onClick={() => setAttempt(n => n + 1)}>Retry</Button></div> : !sale || !order ? <p role="status">Opening the order…</p> : <>
        <p className="online-order-status" data-status="sent">{[order.sentAt ? `Sent ${shortDay(order.sentAt)}` : "Sent", order.payment].join(" · ")}</p>
        {sale.recorded ? <Alert title="Sale already recorded"><p>Recorded {shortDay(sale.recorded.at)}. One online order has one sale.</p></Alert> : null}
        {sale.unmatched.length || order.moreLines ? <Alert title={sale.items.length ? "Some items are not in this sale" : "Nothing to put in the sale yet"}>
          <p>{[sale.unmatched.length ? `${sale.unmatched.map(item => item.name).join(", ")}: not matched to an item.` : "", order.moreLines ? "The order has more items than Threadflo reads." : "", sale.items.length ? "Add what is missing on the next screen." : sale.canMatch ? "Match them first, under Shopify." : "An owner or admin can match them, under Shopify."].filter(Boolean).join(" ")}</p></Alert> : null}
        <h2>Items</h2>
        {sale.items.map(item => <Item key={item.id} name={item.name} detail={sale.recorded ? count(item.quantity, "pc", "pcs") : itemWords(item)} value={price(item.total)} />)}
        {sale.unmatched.map(item => <Item key={item.id} name={item.name} detail={`${count(item.quantity, "pc", "pcs")} · not in this sale`} value={price(item.total)} />)}
        <h2>Payment</h2>
        <dl className="online-order-payment">
          <div><dt>Sale total</dt><dd>{price(total)}</dd></div>
          {Math.abs(order.total - total) >= 0.01 ? <div><dt>Order total in Shopify</dt><dd>{price(order.total)}</dd></div> : null}
          <div><dt>Shopify says</dt><dd>{order.payment}</dd></div>
        </dl>
        {order.currency !== "INR" && !sale.recorded ? <p className="online-orders-note">This order is not in rupees. The sale opens at your own prices.</p> : null}
        {sale.recorded ? null : <p className="online-orders-note">The customer’s name stays in Shopify. On the next screen you choose the exact piece, say where it was delivered (for GST) and how it was paid, then record the sale. That takes {count(pieces, "piece")} out of Threadflo’s stock. Nothing changes in Shopify.</p>}
      </>}
    </div>
    <footer className="online-order-footer">
      {failed ? <p className="online-orders-note" role="alert">{failed}</p> : null}
      {sale?.recorded ? <ActionLink variant="primary" href={`/sales?visit=${sale.recorded.visit}`}>Open the sale</ActionLink>
        : sale?.items.length ? <Button variant="primary" loading={busy} onClick={() => void open()}>{sale.draft ? "Carry on with the sale" : "Open the sale"}</Button>
        : sale?.canMatch && sale.unmatched.some(item => item.matchable) ? <ActionLink variant="primary" href="/more/integrations/shopify-variants">Match products</ActionLink> : null}
      <Button onClick={() => router.push(back)}>Not now</Button>
    </footer>
  </section>;
}
