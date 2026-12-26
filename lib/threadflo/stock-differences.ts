/** Threadflo's count of an item beside what a connected Shopify shop says it can sell. Pure. Nothing here changes either count. */
import { dayTime, staleAfterMs, type OnlineNotice, type OnlineShop } from "./online-orders";

/** One Shopify item a person matched. threadflo null: no piece of it was ever recorded. unsure: pieces here with no size or colour written, which may or may not be this one. shopify null: the shop does not count it. waiting: pieces in online orders not sent yet. */
export type StockPair = { item: string; name: string; threadflo: number | null; unsure: number; shopify: number | null; waiting: number };
export type StockDifference = { item: string; name: string; threadflo: number; shopify: number; waiting: number; kind: "oversell" | "more" | "fewer"; by: number };
/** total: items to check. The other numbers say what became of the rest, so nothing looks compared that was not. */
export type StockPage = { shop: OnlineShop; stores: number; shopifyCounts: boolean; differences: StockDifference[]; total: number; next: number | null; agree: number; unmatched: number; noStock: number; noSize: number; notCounted: number };
/** What the Shopify page says is waiting. Null: not read yet, or nothing to say. */
export type ShopifyNext = { toSend: number | null; toReview: number | null; toCheck: number | null; matched: number };

/**
 * Shopify takes a piece off its count when it is ordered. Threadflo does when staff record the sale, and nothing says whether they have.
 * So with orders waiting, any count between the two is right, and only one outside them is worth a person's time.
 * Shopify still selling an item when every piece here may be promised is always worth it: a shopper can buy what is not there.
 */
export function stockDifference(pair: StockPair): StockDifference | null {
  const { item, name, threadflo, shopify, waiting } = pair;
  if (threadflo === null || shopify === null || pair.unsure > 0) return null;
  const left = threadflo - waiting, found = (kind: StockDifference["kind"], by: number) => ({ item, name, threadflo, shopify, waiting, kind, by });
  if (shopify > 0 && left <= 0) return found("oversell", shopify - Math.max(left, 0));
  if (shopify > threadflo) return found("more", shopify - threadflo);
  return shopify < left ? found("fewer", left - shopify) : null;
}

const urgency = { oversell: 0, more: 1, fewer: 1 };
/** What a shopper could buy and not get comes first, then the largest differences. */
export function compareStock(pairs: StockPair[]) {
  const differences: StockDifference[] = [];
  let agree = 0, noStock = 0, noSize = 0, notCounted = 0;
  for (const pair of pairs) {
    if (pair.threadflo === null) noStock += 1;
    else if (pair.shopify === null) notCounted += 1;
    else if (pair.unsure > 0) noSize += 1;
    else { const found = stockDifference(pair); if (found) differences.push(found); else agree += 1; }
  }
  differences.sort((a, b) => urgency[a.kind] - urgency[b.kind] || b.by - a.by || a.name.localeCompare(b.name) || a.item.localeCompare(b.item));
  return { differences, agree, noStock, noSize, notCounted };
}

export const differenceLabel = (d: StockDifference) => d.kind === "oversell" ? "Can oversell" : `${d.by} ${d.kind === "more" ? "more" : "fewer"} online`;
export const countsLine = (d: StockDifference) => [`Threadflo ${d.threadflo}`, `Shopify ${d.shopify}`, d.waiting > 0 && `${d.waiting} to send`].filter(Boolean).join(" · ");
export const stockIntro = (page: Pick<StockPage, "stores" | "shopifyCounts">) =>
  `${page.shopifyCounts ? "Shopify" : "Threadflo"} counts stock${page.stores > 1 ? ", all your stores together" : ""}. Check these items, then correct whichever side is wrong.`;

const list = (parts: string[]) => parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
/** Under the list: how many agree, and how many were not compared and why. */
export function restLine({ agree, unmatched, noStock, noSize, notCounted }: Pick<StockPage, "agree" | "unmatched" | "noStock" | "noSize" | "notCounted">) {
  const why = [unmatched > 0 && `${unmatched} not matched`, noStock > 0 && `${noStock} with no stock in Threadflo yet`, noSize > 0 && `${noSize} with no size or colour recorded`, notCounted > 0 && `${notCounted} Shopify does not count`].filter((part): part is string => Boolean(part));
  return [agree > 0 && (agree === 1 ? "1 matched item agrees." : `${agree} matched items agree.`),
    why.length === 1 && unmatched > 0 ? `${unmatched === 1 ? "1 Shopify item is not matched, so it is" : `${unmatched} Shopify items are not matched, so they are`} not compared.` : why.length > 0 && `Not compared: ${list(why)}.`].filter(Boolean).join(" ");
}

/** What to say above counts that may not be all of them, or not the newest. Null: nothing to say. */
export function stockNotice(shop: OnlineShop, now: Date): OnlineNotice {
  if (shop.state !== "ready" || !shop.updatedAt) return null;
  const from = `Shopify’s counts are from ${dayTime(shop.updatedAt, now).replace(/^(?:Today|Yesterday)/, word => word.toLowerCase())}.`;
  if (shop.failed) return { title: "Couldn’t update from Shopify", text: `${from} They may have changed.` };
  if (!shop.complete) return { title: "Some products are still missing", text: "Your shop has more products than Threadflo can read yet. Please tell us." };
  return now.getTime() - Date.parse(shop.updatedAt) > staleAfterMs ? { title: "Check for new counts", text: `${from} Anything sold online since then is missing.` } : null;
}
