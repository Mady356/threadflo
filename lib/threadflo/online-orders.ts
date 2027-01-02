/** Orders read from a connected Shopify shop, as Sales shows them. Pure. They are not Threadflo sales and never change stock. */
export type StoredLine = { id: string; title: string; option: string | null; sku: string | null; variant: string | null; quantity: number; toSend: number; total: string | number };
/** A row of channel_orders as the database returns it. */
export type StoredOrder = { external_order_id: string; order_name: string; placed_at: string; cancelled_at: string | null; gone_at: string | null; is_test: boolean; financial_status: string | null;
  fulfilment_status: string; currency: string; total: string | number; outstanding: string | number; payment_methods: string[]; lines: StoredLine[]; lines_complete: boolean };
/** What is known about one of the shop's items. item: the Threadflo item a person matched it to. onSale: it can still be matched. */
export type ShopItem = { item: string | null; onSale: boolean };
/** Sellable pieces of an item, of the size and colour the shop sells. unsure: pieces nobody wrote a size or colour on, so nobody can say. */
export type ShopStock = { pieces: number; unsure: number };
/** `item`: the Threadflo item a person matched it to. `matchable`: not matched, and it can be. `inStock` and `unsure`: ShopStock in this store. `inStock` is null when not matched or when no piece of it was ever recorded. */
export type OnlineLine = { id: string; name: string; sku: string; quantity: number; toSend: number; total: number; item: string | null; matchable: boolean; inStock: number | null; unsure: number };
/** nothing: not sent, and nothing left on it to send. removed: Shopify no longer has it. waits: a reason not to send it now. tooOld: Shopify no longer says whether it was sent. */
export type OnlineOrder = { id: string; name: string; placedAt: string; status: "to_send" | "sent" | "restocked" | "cancelled" | "nothing" | "removed"; waits: string | null; tooOld: boolean; partlySent: boolean; test: boolean; payment: string; cashOnDelivery: boolean;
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
/** Online orders, "To send": where an order goes back to, unless it was opened from another of our lists. */
const HOME = "/sales/orders/online", ORDER = HOME + "/order?id=", LISTS = [HOME, "/more/integrations/tells/view"];
/** An order's address that remembers the list it is opened from. "To send" needs no telling, and any other address is left as it is. */
export const openedFrom = (href: string, from: string) => href.startsWith(ORDER) && from !== HOME ? `${href}&from=${encodeURIComponent(from)}` : href;
/** Where Back and Done go from an order. An address that is not one of our lists is never followed. */
export function orderBack(from: string | null): string {
  if (!from) return HOME;
  try { const url = new URL(from, "https://threadflo.invalid"); return url.origin === "https://threadflo.invalid" && LISTS.includes(url.pathname) ? url.pathname + url.search : HOME; } catch { return HOME; }
}
export const shopifyOrderUrl = (shop: string, number: string) => `https://${shop}/admin/orders/${number}`;

const payments: Record<string, string> = { PAID: "Paid", PENDING: "Payment pending", AUTHORIZED: "Payment not taken yet", PARTIALLY_PAID: "Partly paid", PARTIALLY_REFUNDED: "Partly refunded",
  REFUNDED: "Refunded", VOIDED: "Payment cancelled", EXPIRED: "Payment expired" };
export const paymentWords = (status: string | null) => payments[status ?? ""] ?? "Payment not known";
/** Shopify only passes on the name each checkout app chose: "Cash on Delivery (COD)", "cash_on_delivery", "shiprocket_cod". */
const codMethod = (method: string) => /(?:cash|pay(?:ment)?)[ _-]+on[ _-]+delivery|(?:^|[^a-z])cod(?![a-z])/i.test(method);

/** Unsent, but not for staff to pack now. Everything else unsent is simply to send. */
const waits: Record<string, string> = { ON_HOLD: "On hold", SCHEDULED: "Scheduled", IN_PROGRESS: "Being sent", PENDING_FULFILLMENT: "Being sent" };
/** Shopify gives an app the last 60 days of orders. */
const reachMs = 60 * 86_400_000;

/** items: what is known of each of the shop's items, by its id. stock: what this store has of each matched item, without the items no piece was ever recorded of. */
export function onlineOrder(row: StoredOrder, items: Map<string, ShopItem>, stock: Map<string, ShopStock>, now = new Date()): OnlineOrder {
  const outstanding = Number(row.outstanding), left = !row.lines_complete || row.lines.some(line => line.toSend > 0);
  const status = row.cancelled_at ? "cancelled" : row.fulfilment_status === "FULFILLED" ? "sent" : row.fulfilment_status === "RESTOCKED" ? "restocked" : row.gone_at ? "removed" : left ? "to_send" : "nothing";
  const cashOnDelivery = row.payment_methods.some(codMethod) && outstanding > 0 && (status === "to_send" || status === "sent");
  return {
    id: orderNumber(row.external_order_id) ?? "", name: row.order_name, placedAt: row.placed_at, status, waits: status === "to_send" ? waits[row.fulfilment_status] ?? null : null,
    tooOld: status === "to_send" && now.getTime() - Date.parse(row.placed_at) > reachMs,
    partlySent: status === "to_send" && row.fulfilment_status === "PARTIALLY_FULFILLED", test: row.is_test, cashOnDelivery,
    payment: cashOnDelivery ? "Cash on delivery" : paymentWords(row.financial_status),
    currency: row.currency, total: Number(row.total), outstanding, moreLines: !row.lines_complete,
    // A line removed from the order in Shopify stays there with a quantity of nothing.
    lines: row.lines.filter(line => line.quantity > 0).map(line => {
      const known = line.variant ? items.get(line.variant) : undefined, item = known?.item ?? null, here = item ? stock.get(item) : undefined;
      return { id: line.id, name: [line.title, line.option === "Default Title" ? "" : line.option].filter(Boolean).join(" · "), sku: line.sku ?? "", quantity: line.quantity, toSend: line.toSend, total: Number(line.total),
        item, matchable: !item && Boolean(known?.onSale), inStock: here?.pieces ?? null, unsure: here?.unsure ?? 0 };
    }),
  };
}

const count = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export const pieceCount = (order: OnlineOrder) => order.lines.reduce((sum, line) => sum + line.quantity, 0);
/** Lines that cannot be sent from this store: the pieces two lines need of one item are counted together. */
export function shortLines(order: OnlineOrder) {
  const need = new Map<string, number>();
  for (const line of order.lines) if (line.item) need.set(line.item, (need.get(line.item) ?? 0) + line.toSend);
  return order.lines.filter(line => line.item && line.inStock !== null && line.toSend > 0 && need.get(line.item)! > line.inStock + line.unsure);
}
const ended: Partial<Record<OnlineOrder["status"], string>> = { cancelled: "Cancelled", restocked: "Restocked", removed: "Removed in Shopify", nothing: "Nothing to send" };
/** The one thing staff should know first about an order in the list. */
export function orderNote(order: OnlineOrder) {
  if (order.status !== "to_send") return ended[order.status] ?? order.payment;
  if (order.tooOld) return "Check in Shopify";
  if (order.waits) return order.waits;
  // A stitching charge or an item no longer sold can never be matched, so it is not asked for.
  const unmatched = order.lines.filter(line => line.toSend > 0 && line.matchable).length, short = shortLines(order).length;
  if (unmatched) return `${unmatched} not matched`;
  if (short) return `${short} out of stock`;
  if (order.moreLines) return "more items in Shopify";
  return order.partlySent ? "partly sent" : order.payment;
}
export const itemsLabel = (order: OnlineOrder) => count(pieceCount(order), "item") + (order.moreLines ? " or more" : "");
export const rowDetail = (order: OnlineOrder, now: Date) => [dayTime(order.placedAt, now, false), itemsLabel(order), orderNote(order), order.test && "Test order"].filter(Boolean).join(" · ");
/** Sales Orders shows how the order is paid, as its own rows show what is needed, unless it is not to be sent now. */
export const shortDetail = (order: OnlineOrder) => [itemsLabel(order), order.tooOld ? "Check in Shopify" : order.waits ?? order.payment, order.test && "Test order"].filter(Boolean).join(" · ");
export const statusLine = (order: OnlineOrder) => [ended[order.status] ?? (order.status === "sent" ? "Sent" : order.tooOld ? "Check in Shopify" : order.waits ?? (order.partlySent ? "Partly sent" : "To send")), order.payment, order.test && "Test order"].filter(Boolean).join(" · ");
export function lineDetail(line: OnlineLine) {
  const pieces = count(line.quantity, "pc", "pcs"), sent = line.quantity - line.toSend;
  const stock = !line.item ? "Not matched" : line.inStock === null ? "No stock recorded" : line.inStock ? `${line.inStock} in stock` : line.unsure ? "Size or colour not recorded" : "Out of stock";
  return [pieces, sent > 0 && line.toSend > 0 && `${sent} sent`, stock].filter(Boolean).join(" · ");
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
