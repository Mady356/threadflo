"use client";
import { useCallback, useEffect, useState } from "react";
import { dayTime, orderMoney, shortDetail, updatedTime, type OnlineShop } from "@/lib/threadflo/online-orders";
import type { CheckedOrder, DayPage } from "@/lib/threadflo/order-check";
import { MoreSurface } from "../MoreSurface";
import { ActionLink, Button } from "../ui";
import { ConnectField, Heading, Notice, RecordRow } from "./parts";
import { useShopifyRead } from "./useShopifyRead";

const SHOPIFY = "/more/integrations/shopify", SHOWN = 50;
const inIndia = (time: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(time));
const orderHref = (order: CheckedOrder["order"]) => `/sales/orders/online/order?id=${order.id}`;
const empty: Record<Exclude<OnlineShop["state"], "ready">, [string, string]> = {
  off: ["Orders can’t be checked yet", "Threadflo can’t read an online shop’s orders in this version."],
  not_connected: ["No online shop connected", "Connect Shopify to check its orders."],
  not_allowed: ["Shopify has not shared its orders", "Connect Shopify again and allow Threadflo to read orders."],
  never: ["No orders read yet", "Read your shop once, then check a day."],
};
async function load(day: string, signal: AbortSignal): Promise<DayPage> {
  const response = await fetch(`/api/integrations/shopify/check?day=${encodeURIComponent(day)}`, { cache: "no-store", signal }), body = await response.json().catch(() => null);
  if (!response.ok || !body) throw Object.assign(Error(body?.error || "This day could not be checked. Try again."), { signIn: body?.code === "reauthorise" });
  return body as DayPage;
}
const count = (n: number) => `${n} ${n === 1 ? "order" : "orders"}`;
/** What to do about orders that are not the same. */
function advice(page: DayPage) {
  const wrong = page.orders.filter(checked => checked.result !== "same");
  if (wrong.every(checked => checked.later)) return "Shopify changed them after Threadflo last read. Update, and this checks again.";
  return `Update, and this checks again. ${wrong.length === 1 ? "If it still differs" : "If any still differ"}, please tell us.`;
}

/** One day's orders in Threadflo beside Shopify's own, Figma 3229:6183 and 3229:6197. It asks Shopify each time and corrects nothing. */
export function DayCheck() {
  const [day, setDay] = useState(() => inIndia(Date.now())), [page, setPage] = useState<DayPage | null>(null), [error, setError] = useState<{ message: string; signIn?: boolean } | null>(null), [loading, setLoading] = useState(true), [attempt, setAttempt] = useState(0), [now, setNow] = useState(() => new Date()), [shown, setShown] = useState(SHOWN);
  const { read, reading, readError } = useShopifyRead(useCallback(() => setAttempt(n => n + 1), []), "orders");
  useEffect(() => {
    const controller = new AbortController();
    setPage(null); setLoading(true); setError(null); setShown(SHOWN);
    load(day, controller.signal).then(next => { setPage(next); setNow(new Date()); setLoading(false); })
      .catch(reason => { if (!controller.signal.aborted) { setError(reason); setLoading(false); } });
    return () => controller.abort();
  }, [day, attempt]);

  const shop = page?.shop, ready = shop?.state === "ready", blank = shop && shop.state !== "ready" ? empty[shop.state] : null, total = page?.orders.length ?? 0;
  const differ = page?.orders.filter(checked => checked.result !== "same") ?? [], same = page?.orders.filter(checked => checked.result === "same") ?? [];
  const update = shop?.signedOut ? <ActionLink href={SHOPIFY}>Sign in to Shopify again</ActionLink> : <Button loading={reading} onClick={() => void read()}>{reading ? "Updating… this can take a few minutes" : "Update now"}</Button>;
  return (
    <MoreSurface title="Check a day" back={SHOPIFY} node="3229:6183" operationalHeader className="cx-screen" context={page && ready ? `Shopify · checked ${updatedTime(page.checkedAt, now)}` : "Shopify"} footer={<ActionLink href={SHOPIFY}>Done</ActionLink>}>
      <ConnectField label="Orders placed on">
        <input type="date" value={day} min={inIndia(now.getTime() - 59 * 86_400_000)} max={inIndia(now.getTime())} onChange={event => { if (event.target.value) setDay(event.target.value); }} />
      </ConnectField>
      {readError ? <p className="cx-support" role="alert">{readError}</p> : null}
      {error ? <><Notice tone="error" title="This day could not be checked">{error.message}</Notice>{error.signIn ? <ActionLink href={SHOPIFY}>Open Shopify connection</ActionLink> : <Button onClick={() => setAttempt(n => n + 1)}>Check again</Button>}</> : loading ? <p className="cx-status" role="status">Asking Shopify about this day…</p> : null}
      {blank && shop ? <><Heading>{blank[0]}</Heading><p className="cx-support">{blank[1]}</p><ActionLink variant="primary" href={SHOPIFY}>Open Shopify connection</ActionLink></> : null}
      {page && ready ? <>
        {!page.complete ? <Notice tone="attention" title="Not the whole day">Shopify did not send every order in time, so orders may be missing below. Check again.</Notice> : null}
        {differ.length ? <><Notice tone="attention" title={`${differ.length} of ${count(total)} ${differ.length === 1 ? "is" : "are"} not the same`}>{advice(page)}</Notice>{update}</>
          : !page.complete ? null
          : total ? <Notice tone="success" title={total === 1 ? "The one order matches" : `All ${count(total)} match`}>Order number, items, amounts, payment and sending are the same in Threadflo and Shopify.</Notice>
          : <Notice title="No orders that day">Shopify has none, and nor does Threadflo.</Notice>}
        {!page.complete ? <Button onClick={() => setAttempt(n => n + 1)}>Check again</Button> : null}
        {differ.length ? <Heading>{differ.length} to look at</Heading> : null}
        {differ.map(({ order, result, differences }) => result === "missing" ? <RecordRow key={order.id} title={order.name} detail={`Not in Threadflo · ${shortDetail(order)}`} value={orderMoney(order.total, order.currency)} chevron={false} />
          : result === "extra" ? <RecordRow key={order.id} title={order.name} detail="Shopify no longer has it on this day" value={orderMoney(order.total, order.currency)} href={orderHref(order)} />
          : differences.map(found => <RecordRow key={order.id + found.about} title={`${order.name} · ${found.about}`} detail={`Threadflo: ${found.threadflo} · Shopify: ${found.shopify}`} href={orderHref(order)} />))}
        {same.length ? <Heading>{count(same.length)} that {same.length === 1 ? "matches" : "match"}</Heading> : null}
        {same.slice(0, shown).map(({ order }) => <RecordRow key={order.id} title={order.name} detail={`${dayTime(order.placedAt, now).split(", ").pop()} · ${shortDetail(order)}`} value={orderMoney(order.total, order.currency)} href={orderHref(order)} />)}
        {same.length > shown ? <Button onClick={() => setShown(n => n + SHOWN)}>Show more orders</Button> : null}
      </> : null}
    </MoreSurface>
  );
}
