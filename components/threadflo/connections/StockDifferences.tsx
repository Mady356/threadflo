"use client";
import { Fragment, useCallback, useEffect, useState } from "react";
import { useAgentLines } from "@/lib/connection-agents/use-lines";
import { updatedTime, type OnlineShop } from "@/lib/threadflo/online-orders";
import { countsLine, differenceLabel, restLine, stockIntro, stockNotice, type StockPage } from "@/lib/threadflo/stock-differences";
import { MoreSurface } from "../MoreSurface";
import { ActionLink, Button } from "../ui";
import { Heading, Notice, RecordRow } from "./parts";
import { useShopifyRead } from "./useShopifyRead";

const HERE = "/more/integrations/shopify/stock", SHOPIFY = "/more/integrations/shopify";
/** The Threadflo side of a difference: where its pieces are and what moved them. */
const itemHref = (item: string) => `/more/products/${item}?section=stock&return=${encodeURIComponent(HERE)}`;
const empty: Record<Exclude<OnlineShop["state"], "ready">, [string, string]> = {
  off: ["Stock can’t be compared yet", "Threadflo can’t read an online shop’s stock in this version."],
  not_connected: ["No online shop connected", "Connect Shopify to compare its stock with Threadflo’s."],
  not_allowed: ["Shopify has not shared its stock", "Connect Shopify again and allow Threadflo to read stock."],
  never: ["No stock read yet", "Read your shop once to compare its stock with Threadflo’s."],
};
async function load(offset: number, signal: AbortSignal): Promise<StockPage> {
  const response = await fetch(`/api/integrations/shopify/stock?offset=${offset}`, { cache: "no-store", signal }), body = await response.json().catch(() => null);
  if (!response.ok || !body) throw Error(body?.error || "Stock could not be compared. Try again.");
  return body as StockPage;
}

/** Stock differences, Figma 3074:1577. It compares and never corrects: a person decides which side is wrong. */
export function StockDifferences() {
  const [page, setPage] = useState<StockPage | null>(null), [error, setError] = useState(""), [loading, setLoading] = useState(true), [attempt, setAttempt] = useState(0), [now, setNow] = useState(() => new Date());
  const { read, reading, readError } = useShopifyRead(useCallback(() => setAttempt(n => n + 1), []));
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    load(offset, controller.signal)
      .then(next => { setPage(old => offset && old ? { ...next, differences: [...old.differences, ...next.differences.filter(row => !old.differences.some(seen => seen.item === row.item))] } : next); setNow(new Date()); setLoading(false); })
      .catch(reason => { if (!controller.signal.aborted) { setError((reason as Error).message); setLoading(false); } });
    return () => controller.abort();
  }, [offset, attempt]);

  const shop = page?.shop, ready = shop?.state === "ready", notice = shop ? stockNotice(shop, now) : null, blank = shop && shop.state !== "ready" ? empty[shop.state] : null;
  // The likely reason under a difference, when the owner switched that on. Nothing is asked while it is off.
  const reasons = useAgentLines("stock_differences", { items: (page?.differences ?? []).map(row => row.item).join(",") }, Boolean(ready && page?.differences.length));
  const reasonOf = (item: string) => reasons.find(line => line.kind === "reason" && line.item === item);
  const compared = page ? page.total + page.agree : 0, rest = page && ready ? restLine(page) : "";
  const readButton = shop?.signedOut ? <ActionLink href={SHOPIFY}>Sign in to Shopify again</ActionLink> : shop && (notice || shop.state === "never") ? <Button loading={reading} onClick={() => { setOffset(0); void read(); }}>{reading ? "Updating… this can take a few minutes" : shop.state === "never" ? "Read now" : shop.failed ? "Try again" : "Update now"}</Button> : null;
  return (
    <MoreSurface title="Stock differences" back={SHOPIFY} node="3074:1577" operationalHeader className="cx-screen"
      context={shop?.updatedAt ? `Shopify · ${notice ? "from" : "updated"} ${updatedTime(shop.updatedAt, now)}` : "Shopify"}
      footer={<>
        {page && ready && page.unmatched > 0 && page.shop.canMatch ? <ActionLink variant="primary" href="/more/integrations/shopify-variants">Match products</ActionLink> : null}
        <ActionLink href={SHOPIFY}>Done</ActionLink>
      </>}>
      {notice ? <Notice title={notice.title}>{notice.text}</Notice> : null}
      {readError ? <p className="cx-support" role="alert">{readError}</p> : null}
      {ready ? readButton : null}
      {blank && shop ? <>
        <Heading>{blank[0]}</Heading>
        <p className="cx-support">{blank[1]}</p>
        {readButton}
        {shop.state === "not_connected" || shop.state === "not_allowed" ? <ActionLink variant="primary" href={SHOPIFY}>Open Shopify connection</ActionLink> : null}
      </> : null}
      {page && ready ? <>
        {page.total ? <p className="cx-support">{stockIntro(page)}</p> : null}
        <Heading>{page.total ? `${page.total} to check` : compared ? "Nothing to check" : "Nothing to compare yet"}</Heading>
        {page.differences.map(row => { const why = reasonOf(row.item); return <Fragment key={row.item}><RecordRow title={row.name} detail={countsLine(row)} value={differenceLabel(row)} href={itemHref(row.item)} />{why && why.kind === "reason" ? <p className="cx-support">{why.text}</p> : null}</Fragment>; })}
        {page.next !== null ? <Button disabled={loading} onClick={() => setOffset(page.next!)}>Show more items</Button> : null}
        {rest ? <p className="cx-support">{rest}</p> : null}
      </> : null}
      {error ? <><Notice tone="error" title="Stock could not be compared">{error}</Notice><Button onClick={() => setAttempt(n => n + 1)}>Retry</Button></> : loading ? <p className="cx-status" role="status">Comparing stock…</p> : null}
    </MoreSurface>
  );
}
