"use client";
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { itemsLabel, lineDetail, onlineNotice, openedFrom, orderBack, orderMoney, rowDetail, dayTime, shortDetail, statusLine, updatedTime, type OnlineDetail, type OnlineLine, type OnlineOrder, type OnlinePage, type OnlineShop } from "@/lib/threadflo/online-orders";
import { orderFoot, type FootLink } from "@/lib/connection-agents/foot";
import type { Row, View } from "@/lib/connection-agents/lines";
import { NEED_YOU } from "@/lib/connection-agents/registry";
import { useAgentLines } from "@/lib/connection-agents/use-lines";
import { AgentLines } from "../agents/AgentLines";
import { ApprovedIcon } from "../ApprovedIcon";
import { useShopifyRead } from "../connections/useShopifyRead";
import { ActionLink, Alert, Button, DirectoryRecord, TaskHeader } from "../ui";
import "./sales-v2.css";
import "./online-orders.css";
const Scanner = dynamic(() => import("@/components/os/ProductCodeScannerDialog").then(m => m.ProductCodeScannerDialog));

const list = "/sales/orders/online";
const orderHref = (order: OnlineOrder) => `${list}/order?id=${order.id}`;
async function read<T>(values: Record<string, string>, signal: AbortSignal): Promise<T> {
  const response = await fetch("/api/sales/online-orders?" + new URLSearchParams(values), { cache: "no-store", signal }), body = await response.json().catch(() => null);
  if (!response.ok || !body) throw Error(body?.error || "Online orders are unavailable. Try again.");
  return body as T;
}

/** The newest online orders on Sales Orders. Without a connected shop, or when they cannot be read, the page is as it was. `next` is the heading that then keeps the shop's own orders apart from these. */
export function OnlineOrdersToSend({ entity, next }: { entity: string; next?: ReactNode }) {
  const on = useWorkspaceBootstrap().data?.flags?.shopOrders === true, [page, setPage] = useState<OnlinePage | null>(null), [now, setNow] = useState(() => new Date());
  useEffect(() => {
    setPage(null);
    if (!entity || !on) return;
    const controller = new AbortController();
    read<OnlinePage>({ entity, few: "1" }, controller.signal).then(next => { setPage(next); setNow(new Date()); }).catch(() => { /* Threadflo's own orders below do not wait for these. */ });
    return () => controller.abort();
  }, [entity, on]);
  if (!page || page.shop.state !== "ready") return null;
  // Where the timer is off or Shopify did not answer, this can be from the day before. It must not sound like today.
  const notice = onlineNotice(page.shop, now), when = page.shop.updatedAt ? dayTime(page.shop.updatedAt, now).replace(/^(?:Today|Yesterday)/, word => word.toLowerCase()) : "";
  const note = notice ? `${page.shop.failed ? "Couldn’t update from Shopify. " : ""}${page.total ? "Last read" : "None to send when last read,"} ${when}. New ones may be missing.` : page.total ? "" : "None to send";
  return <><section className="online-orders-peek" aria-label="Online orders to send">
    <div className="online-orders-heading"><h2>Online orders to send</h2><Link href={list} aria-label={`See all online orders, ${page.total} to send`}>See all</Link></div>
    {note ? <p className="online-orders-note">{note}</p> : null}
    {page.orders.map(order => <DirectoryRecord key={order.id} name={order.name} detail={shortDetail(order)} value={orderMoney(order.total, order.currency)} href={orderHref(order)} />)}
  </section>{next}</>;
}

const empty: Record<Exclude<OnlineShop["state"], "ready">, [string, string]> = {
  off: ["Online orders are not available yet", "Threadflo can’t read online orders in this version."],
  not_connected: ["No online shop connected", "Connect Shopify to see its orders here."],
  not_allowed: ["Shopify has not shared its orders", "Connect Shopify again and allow Threadflo to read orders."],
  never: ["No orders read yet", "Update to bring in the last 60 days of orders."],
};

/** The one search box of this screen and of its "Need you" view: an order number, an item, or a scanned label. */
function OrderSearch({ query, setQuery }: { query: string; setQuery: (query: string) => void }) {
  const [scan, setScan] = useState(false);
  return <>
    <div className="tf-approved-context-search"><ApprovedIcon name="search" /><input aria-label="Search online orders" placeholder="Search order number or item" maxLength={100} value={query} onChange={event => setQuery(event.target.value)} /><button type="button" aria-label="Scan an item" onClick={() => setScan(true)}><ApprovedIcon name="scan" /></button></div>
    {scan ? <Scanner open title="Scan an item" manualPlaceholder="Type the item code" onClose={() => setScan(false)} onScanValue={async value => { setQuery(value.trim().slice(0, 100)); setScan(false); return true; }} /> : null}
  </>;
}
/** A row an agent gives: an order's own row when it opens something, and the same without an arrow when it does not. `from`: the list it stands in. */
export function AgentRow({ row, from }: { row: Row; from: string }) {
  return row.href ? <DirectoryRecord name={row.title} detail={row.detail} value={row.value} href={openedFrom(row.href, from)} />
    : <div className="tf-directory-row online-order-line"><span className="tf-directory-identity"><strong>{row.title}</strong><small>{row.detail}</small></span>{row.value ? <span className="tf-directory-value">{row.value}</span> : null}</div>;
}
/** What "Need you" shows once it is read. */
export function NeedYouRows({ view }: { view: View }) {
  return <>{view.sections.map((section, at) => <Fragment key={at}><h2 aria-live="polite">{section.heading}</h2>{(section.rows ?? []).map((row, index) => <AgentRow key={row.title + index} row={row} from={NEED_YOU} />)}</Fragment>)}
    {view.bottom ? <p className="online-orders-note">{view.bottom}</p> : null}</>;
}
/** Online orders, only those that need a person ("Orders that need you"). Opened from its row on Sales Orders, and Back goes there. */
function OrdersNeedYou() {
  const entity = useWorkspaceBootstrap().data?.activeEntityId || "";
  const [view, setView] = useState<View | null>(null), [query, setQuery] = useState(""), [loading, setLoading] = useState(true), [error, setError] = useState(""), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true); setError("");
    const timer = setTimeout(() => {
      void fetch("/api/connection-agents/view?" + new URLSearchParams({ agent: "orders-need-you", view: "list", entity, q: query }), { cache: "no-store", credentials: "include", signal: controller.signal })
        .then(async response => {
          const body = (await response.json().catch(() => null)) as (View & { error?: string }) | null;
          if (!response.ok || !body?.sections) throw Error(response.status === 404 ? "This is not switched on." : body?.error || "Online orders are unavailable. Try again.");
          if (!controller.signal.aborted) { setView(body); setLoading(false); }
        })
        .catch(reason => { if (!controller.signal.aborted) { setView(null); setError((reason as Error).message); setLoading(false); } });
    }, query ? 200 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [entity, query, attempt]);
  return <section className="so-screen final-sales-orders sales-v2 online-orders" data-figma-node="3278:6543">
    <TaskHeader title="Online orders" back="/sales/orders" context="Need you" />
    <div className="so-body so-worklist">
      <OrderSearch query={query} setQuery={setQuery} />
      {error ? <div role="alert">{error}<Button onClick={() => setAttempt(n => n + 1)}>Retry</Button></div> : null}
      {view ? <NeedYouRows view={view} /> : null}
      {loading ? <p role="status">Loading online orders…</p> : null}
    </div>
  </section>;
}

export function OnlineOrders() {
  const workspace = useWorkspaceBootstrap().data, needYou = useSearchParams().get("view") === "need_you";
  // Until the workspace is known it is not said that nothing is on. Where it is off, this address is Online orders as always.
  return needYou && (!workspace || workspace.agents?.on.includes("orders-need-you")) ? <OrdersNeedYou /> : <OnlineOrdersList />;
}

function OnlineOrdersList() {
  const entity = useWorkspaceBootstrap().data?.activeEntityId || "", params = useSearchParams(), view = params.get("view") === "done" ? "done" : "to_send", here = view === "done" ? list + "?view=done" : list;
  const [page, setPage] = useState<OnlinePage | null>(null), [shown, setShown] = useState(view), [query, setQuery] = useState(""), [loading, setLoading] = useState(true), [error, setError] = useState(""), [attempt, setAttempt] = useState(0);
  const [now, setNow] = useState(() => new Date()), more = useRef<AbortController | null>(null);
  const { read: update, reading: updating, readError: updateError } = useShopifyRead(useCallback(() => setAttempt(n => n + 1), []), "orders");
  useEffect(() => () => more.current?.abort(), []);
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    more.current?.abort();
    setLoading(true); setError("");
    const timer = setTimeout(() => {
      read<OnlinePage>({ entity, view, q: query }, controller.signal)
        .then(next => { setPage(next); setShown(view); setNow(new Date()); setLoading(false); })
        .catch(reason => { if (!controller.signal.aborted) { setPage(null); setError((reason as Error).message); setLoading(false); } });
    }, query ? 200 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [entity, view, query, attempt]);
  const loadMore = async () => {
    if (!page || page.next === null) return;
    const controller = more.current = new AbortController();
    setLoading(true); setError("");
    try {
      const next = await read<OnlinePage>({ entity, view, q: query, offset: String(page.next) }, controller.signal);
      if (controller.signal.aborted) return;
      setPage({ ...next, orders: [...page.orders, ...next.orders.filter(order => !page.orders.some(old => old.id === order.id))] });
    } catch (reason) { if (!controller.signal.aborted) setError((reason as Error).message); }
    if (!controller.signal.aborted) setLoading(false);
  };

  const shop = page?.shop, ready = shop?.state === "ready", notice = shop ? onlineNotice(shop, now) : null, blank = shop && shop.state !== "ready" ? empty[shop.state] : null;
  const updateButton = shop?.canUpdate && shop.signedOut ? <ActionLink variant="primary" className="online-orders-update" href="/more/integrations/shopify">Sign in to Shopify again</ActionLink> : shop?.canUpdate && (notice || shop.state === "never") ? <Button className="online-orders-update" loading={updating} onClick={() => void update()}>{updating ? "Updating… this can take a few minutes" : shop.failed ? "Try again" : "Update now"}</Button> : null;
  // Until the other tab's answer is here, its list is not shown under this one's name.
  const orders = shown === view ? page?.orders ?? [] : [], total = page?.total ?? 0, heading = view === "to_send" ? `${total} to send` : `${total} sent or cancelled`;
  // What the switched-on agents add here. Asked only while the list is showing and nobody is searching; nothing while none is on.
  const agentLines = useAgentLines("online_orders", { view, orders: orders.map(order => order.id).join(",") }, Boolean(ready && shown === view && !query));
  const flags = new Map(agentLines.flatMap(line => line.kind === "flag" ? [[line.order, line.text] as const] : []));
  return <section className="so-screen final-sales-orders sales-v2 online-orders" data-figma-node={notice ? "3074:1456" : "3074:1214"}>
    <TaskHeader title="Online orders" back="/sales/orders" context={shop?.updatedAt ? `Shopify · ${notice ? "from" : "updated"} ${updatedTime(shop.updatedAt, now)}` : "Shopify"} />
    <div className="so-body so-worklist">
      {notice ? <Alert title={notice.title}><p>{notice.text}{shop && !shop.canUpdate ? " An owner or admin can update them." : ""}</p></Alert> : null}
      {updateError ? <p className="online-orders-note" role="alert">{updateError}</p> : null}
      {ready ? updateButton : null}
      {blank && shop ? <div className="online-orders-blank"><h2>{blank[0]}</h2><p>{blank[1]}{!shop.canUpdate && shop.state !== "off" ? " Ask an owner or admin." : ""}</p>
        {updateButton}{shop.canUpdate && (shop.state === "not_connected" || shop.state === "not_allowed") ? <Link className="tf-button tf-primary" href="/more/integrations/shopify">Open Shopify connection</Link> : null}</div> : null}
      {!blank ? <>
        <nav className="final-sales-tabs" aria-label="Online orders">
          <Link href={list} replace aria-current={view === "to_send" ? "page" : undefined}>To send</Link>
          <Link href={list + "?view=done"} replace aria-current={view === "done" ? "page" : undefined}>Sent</Link>
        </nav>
        <AgentLines lines={agentLines} look="sales" only={["notice"]} />
        <OrderSearch query={query} setQuery={setQuery} />
        <AgentLines lines={agentLines} look="sales" only={["row"]} />
        {agentLines.map((line, index) => line.kind === "group" && line.view === view && line.rows.length ? <Fragment key={line.agent + index}><h2>{line.heading}</h2>
          {line.rows.map((row, at) => <AgentRow key={row.title + at} row={row} from={here} />)}</Fragment> : null)}
        {ready && shown === view ? <h2 aria-live="polite">{heading}</h2> : null}
        {error ? <div role="alert">{error}<Button onClick={() => setAttempt(n => n + 1)}>Retry</Button></div> : null}
        {orders.map(order => <DirectoryRecord key={order.id} name={order.name} detail={flags.has(order.id) ? `${flags.get(order.id)} · ${itemsLabel(order)}` : rowDetail(order, now)} value={orderMoney(order.total, order.currency)} href={openedFrom(orderHref(order), here)} />)}
        {loading ? <p role="status">Loading online orders…</p> : ready && !error && !orders.length ? <p className="sales-v2-orders-empty">{query ? `No matching orders ${view === "to_send" ? "to send. Try Sent." : "here. Try To send."}` : view === "to_send" ? "Nothing to send." : "No sent orders in the last 60 days."}</p> : null}
        {page && shown === view && page.next !== null ? <Button disabled={loading} onClick={() => void loadMore()}>Load more orders</Button> : null}
      </> : null}
    </div>
  </section>;
}

/** `note`: what a switched-on agent knows of this item, said in place of the stock words after the number of pieces. */
function Line({ line, currency, shop, note }: { line: OnlineLine; currency: string; shop: OnlineShop; note?: string }) {
  const match = line.matchable && shop.canMatch, usual = match ? lineDetail(line).replace("Not matched", "Match to an item") : lineDetail(line), detail = note ? `${usual.split(" · ")[0]} · ${note}` : usual, value = orderMoney(line.total, currency);
  if (line.item || match) return <DirectoryRecord name={line.name} detail={detail} value={value} href={line.item ? `/more/products/${line.item}` : "/more/integrations/shopify-variants"} />;
  return <div className="tf-directory-row online-order-line"><span className="tf-directory-identity"><strong>{line.name}</strong><small>{detail}</small></span><span className="tf-directory-value">{value}</span></div>;
}

/** The one main button at the foot of an order. What leaves Threadflo opens in a new tab. */
export function MainButton({ main }: { main: FootLink | null }) {
  if (!main) return null;
  return main.external ? <a className="tf-button tf-primary" href={main.href} target="_blank" rel="noreferrer">{main.label}</a> : <ActionLink variant="primary" href={main.href}>{main.label}</ActionLink>;
}
/** What else can be opened from an order: the last rows on the page. */
export function MoreRows({ rows }: { rows: FootLink[] }) {
  if (!rows.length) return null;
  return <><h2>More</h2>{rows.map(row => {
    const body = <><span className="tf-directory-identity"><strong>{row.label}</strong></span><img src="/approved/icons/people-chevron.svg" width="16" height="16" alt="" /></>;
    return row.external ? <a key={row.href + row.label} className="tf-directory-row" href={row.href} target="_blank" rel="noreferrer">{body}</a> : <Link key={row.href + row.label} className="tf-directory-row" href={row.href} prefetch={false}>{body}</Link>;
  })}</>;
}

export function OnlineOrderDetails() {
  const entity = useWorkspaceBootstrap().data?.activeEntityId || "", router = useRouter(), params = useSearchParams(), id = params.get("id") || "", back = orderBack(params.get("from"));
  const [detail, setDetail] = useState<OnlineDetail | null>(null), [error, setError] = useState(""), [attempt, setAttempt] = useState(0), [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setDetail(null); setError("");
    read<OnlineDetail>({ entity, id }, controller.signal).then(next => { setDetail(next); setNow(new Date()); }).catch(reason => { if (!controller.signal.aborted) setError((reason as Error).message); });
    return () => controller.abort();
  }, [entity, id, attempt]);
  const order = detail?.order;
  // What the switched-on agents add to this order. Nothing is asked while none is on.
  const agentLines = useAgentLines("online_order", { id }, Boolean(order));
  const notes = new Map(agentLines.flatMap(line => line.kind === "line_note" ? [[line.line, line.text] as const] : []));
  // Each agent can ask for something. The most urgent is the button; the rest, and Shopify, are rows at the end.
  const foot = orderFoot(agentLines, detail?.shopifyUrl ?? null);
  return <section className="so-screen sales-v2 online-orders online-order" data-figma-node="3074:1339">
    <TaskHeader title={order ? "Order " + order.name : "Online order"} back={back} context={order ? `Shopify · ${dayTime(order.placedAt, now)}` : "Shopify"} />
    <div className="so-body">
      {error ? <div role="alert">{error}<Button onClick={() => setAttempt(n => n + 1)}>Retry</Button></div> : !order || !detail ? <p role="status">Opening the order…</p> : <>
        <p className="online-order-status" data-status={order.waits || order.tooOld ? "waits" : order.status}>{statusLine(order)}</p>
        {order.tooOld ? <p className="online-orders-note">Shopify shares an order for 60 days. This one is older, so open it there to see whether it was sent.</p> : null}
        {order.status === "removed" ? <p className="online-orders-note">This order was deleted in Shopify. It is shown as it was last read.</p> : null}
        <AgentLines lines={agentLines} look="sales" only={["notice"]} />
        <h2>Items</h2>
        {order.lines.map(line => <Line key={line.id} line={line} currency={order.currency} shop={detail.shop} note={notes.get(line.id)} />)}
        {order.moreLines ? <p className="online-orders-note">This order has more items than Threadflo reads. Open it in Shopify before you send it.</p> : !order.lines.length ? <p className="online-orders-note">No items are left on this order.</p> : null}
        <AgentLines lines={agentLines} look="sales" only={["values", "row"]} />
        <h2>Payment</h2>
        <dl className="online-order-payment">
          <div><dt>Order total</dt><dd>{orderMoney(order.total, order.currency)}</dd></div>
          {(order.status === "to_send" || order.status === "sent") && order.outstanding > 0 ? <div><dt>{order.cashOnDelivery ? "Collect on delivery" : "Still to pay"}</dt><dd>{orderMoney(order.outstanding, order.currency)}</dd></div> : <div><dt>Payment</dt><dd>{order.payment}</dd></div>}
        </dl>
        <p className="online-orders-note">The customer’s name and address stay in Shopify. Stock changes only when staff record the sale.</p>
        <MoreRows rows={foot.more} />
      </>}
    </div>
    <footer className="online-order-footer">
      <MainButton main={foot.main} />
      <Button onClick={() => router.push(back)}>Done</Button>
    </footer>
  </section>;
}
