/** Orders read from a connected Shopify shop, as Sales shows them. Pure. They are not Threadflo sales and never change stock. */
export type StoredLine = { id: string; title: string; option: string | null; sku: string | null; variant: string | null; quantity: number; toSend: number; total: string | number };
/** A row of channel_orders as the database returns it. */
export type StoredOrder = { external_order_id: string; order_name: string; placed_at: string; cancelled_at: string | null; is_test: boolean; financial_status: string | null;
  fulfilment_status: string; currency: string; total: string | number; outstanding: string | number; payment_methods: string[]; lines: StoredLine[]; lines_complete: boolean };
/** `item`: the Threadflo item a person matched it to. `inStock`: sellable pieces of it in this store, null when not matched or when no piece of it was ever recorded. */
export type OnlineLine = { id: string; name: string; sku: string; quantity: number; toSend: number; total: number; item: string | null; inStock: number | null };
export type OnlineOrder = { id: string; name: string; placedAt: string; status: "to_send" | "sent" | "restocked" | "cancelled"; partlySent: boolean; test: boolean; payment: string; cashOnDelivery: boolean;
  currency: string; total: number; outstanding: number; lines: OnlineLine[]; moreLines: boolean };
/** ready: orders were read. never: connected, nothing read yet. The rest have no orders to show. */
export type OnlineState = "off" | "not_connected" | "not_allowed" | "never" | "ready";
/** signedOut: Shopify ended the sign-in, so updating cannot work until an owner or admin signs in again. */
export type OnlineShop = { state: OnlineState; updatedAt: string | null; failed: boolean; signedOut: boolean; complete: boolean; canUpdate: boolean; canMatch: boolean };
export type OnlinePage = { shop: OnlineShop; orders: OnlineOrder[]; total: number; next: number | null };
export type OnlineDetail = { shop: OnlineShop; order: OnlineOrder; shopifyUrl: string };

/** Shopify's own number at the end of its long id. It is what the address of a Threadflo page and of a Shopify page uses. */
export const orderNumber = (id: string) => /^gid:\/\/shopify\/Order\/(\d{1,20})$/.exec(id)?.[1] ?? null;
export const orderGid = (number: string) => /^\d{1,20}$/.test(number) ? "gid://shopify/Order/" + number : null;
export const shopifyOrderUrl = (shop: string, number: string) => `https://${shop}/admin/orders/${number}`;

const payments: Record<string, string> = { PAID: "Paid", PENDING: "Payment pending", AUTHORIZED: "Payment not taken yet", PARTIALLY_PAID: "Partly paid", PARTIALLY_REFUNDED: "Partly refunded",
  REFUNDED: "Refunded", VOIDED: "Payment cancelled", EXPIRED: "Payment expired" };
const codMethod = (method: string) => /cash[ _-]on[ _-]delivery|\bcod\b/i.test(method);

/** items: variant id to Threadflo item. stock: item to sellable pieces in this store, without the items no piece was ever recorded of. */
export function onlineOrder(row: StoredOrder, items: Map<string, string>, stock: Map<string, number>): OnlineOrder {
  const outstanding = Number(row.outstanding);
  const cashOnDelivery = row.payment_methods.some(codMethod) && outstanding > 0 && !row.cancelled_at;
  return {
    id: orderNumber(row.external_order_id) ?? "", name: row.order_name, placedAt: row.placed_at, status: row.cancelled_at ? "cancelled" : row.fulfilment_status === "FULFILLED" ? "sent" : row.fulfilment_status === "RESTOCKED" ? "restocked" : "to_send",
    partlySent: !row.cancelled_at && row.fulfilment_status === "PARTIALLY_FULFILLED", test: row.is_test, cashOnDelivery,
    payment: cashOnDelivery ? "Cash on delivery" : payments[row.financial_status ?? ""] ?? "Payment not known",
    currency: row.currency, total: Number(row.total), outstanding, moreLines: !row.lines_complete,
    // A line removed from the order in Shopify stays there with a quantity of nothing.
    lines: row.lines.filter(line => line.quantity > 0).map(line => {
      const item = line.variant ? items.get(line.variant) ?? null : null;
      return { id: line.id, name: [line.title, line.option === "Default Title" ? "" : line.option].filter(Boolean).join(" · "), sku: line.sku ?? "", quantity: line.quantity, toSend: line.toSend, total: Number(line.total),
        item, inStock: item ? stock.get(item) ?? null : null };
    }),
  };
}

const count = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export const pieceCount = (order: OnlineOrder) => order.lines.reduce((sum, line) => sum + line.quantity, 0);
/** Lines that cannot be sent from this store: the pieces two lines need of one item are counted together. */
export function shortLines(order: OnlineOrder) {
  const need = new Map<string, number>();
  for (const line of order.lines) if (line.item) need.set(line.item, (need.get(line.item) ?? 0) + line.toSend);
  return order.lines.filter(line => line.item && line.inStock !== null && line.toSend > 0 && need.get(line.item)! > line.inStock);
}
/** The one thing staff should know first about an order in the list. */
export function orderNote(order: OnlineOrder) {
  if (order.status === "cancelled") return "Cancelled";
  if (order.status === "restocked") return "Restocked";
  if (order.status === "sent") return order.payment;
  const unmatched = order.lines.filter(line => line.toSend > 0 && !line.item).length, short = shortLines(order).length;
  if (unmatched) return `${unmatched} not matched`;
  if (short) return `${short} out of stock`;
  if (order.moreLines) return "more items in Shopify";
  return order.partlySent ? "partly sent" : order.payment;
}
export const itemsLabel = (order: OnlineOrder) => count(pieceCount(order), "item") + (order.moreLines ? " or more" : "");
export const rowDetail = (order: OnlineOrder, now: Date) => [dayTime(order.placedAt, now, false), itemsLabel(order), orderNote(order), order.test && "Test order"].filter(Boolean).join(" · ");
/** Sales Orders shows how the order is paid, as its own rows show what is needed. */
export const shortDetail = (order: OnlineOrder) => [itemsLabel(order), order.payment, order.test && "Test order"].filter(Boolean).join(" · ");
export const statusLine = (order: OnlineOrder) => [order.status === "cancelled" ? "Cancelled" : order.status === "restocked" ? "Restocked" : order.status === "sent" ? "Sent" : order.partlySent ? "Partly sent" : "To send", order.payment, order.test && "Test order"].filter(Boolean).join(" · ");
export function lineDetail(line: OnlineLine) {
  const pieces = count(line.quantity, "pc", "pcs"), sent = line.quantity - line.toSend;
  return [pieces, sent > 0 && line.toSend > 0 && `${sent} sent`, line.item ? line.inStock === null ? "No stock recorded" : line.inStock ? `${line.inStock} in stock` : "Out of stock" : "Not matched"].filter(Boolean).join(" · ");
}

const zone = "Asia/Kolkata", ymd = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(date);
const clock = (date: Date) => new Intl.DateTimeFormat("en-IN", { timeZone: zone, hour: "numeric", minute: "2-digit", hour12: true }).format(date).replace(/ | /g, " ").toLowerCase();
/** "Today, 2:15 pm", "Yesterday", "22 Dec". `full` keeps the time on older days too. */
export function dayTime(iso: string, now: Date, full = true) {
  const date = new Date(iso), days = Math.round((Date.parse(ymd(now)) - Date.parse(ymd(date))) / 86_400_000);
  if (days === 0) return "Today, " + clock(date);
  const day = days === 1 ? "Yesterday" : new Intl.DateTimeFormat("en-IN", { timeZone: zone, day: "numeric", month: "short", ...(ymd(date).slice(0, 4) !== ymd(now).slice(0, 4) && { year: "numeric" }) }).format(date);
  return full ? day + ", " + clock(date) : day;
}
/** The time alone today, the day with it before that. */
export const updatedTime = (iso: string, now: Date) => dayTime(iso, now).replace(/^Today, /, "");

export const staleAfterMs = 60 * 60_000;
export type OnlineNotice = { title: string; text: string } | null;
/** What to say above orders that may not be all of them, or not the newest. Null: nothing to say. */
export function onlineNotice(shop: OnlineShop, now: Date): OnlineNotice {
  if (shop.state !== "ready" || !shop.updatedAt) return null;
  const at = dayTime(shop.updatedAt, now).replace(/^(?:Today|Yesterday)/, word => word.toLowerCase());
  if (shop.failed) return { title: "Couldn’t update from Shopify", text: `These orders are from ${at}. New ones may be missing.` };
  if (!shop.complete) return { title: "Some orders are still missing", text: "Shopify has more orders than one update could read. Update again to get the rest." };
  return now.getTime() - Date.parse(shop.updatedAt) > staleAfterMs ? { title: "Check for new orders", text: `These orders are from ${at}. New ones may be missing.` } : null;
}
/** The shop's own currency. Nothing is converted. */
export const orderMoney = (value: number, currency: string) => new Intl.NumberFormat("en-IN", { style: "currency", currency, minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 }).format(value);
