/**
 * The store's own public catalogue, the way Shopify offers it to assistants: POST https://{store}/api/ucp/mcp.
 * It needs no key and nothing can be changed through it. Shopify lets prices and stock be kept for ten minutes at most,
 * so nothing is kept here at all: every answer reads the store again.
 * https://shopify.dev/docs/agents/catalog/storefront-catalog and https://shopify.dev/docs/agents/ask
 */
import { cut } from "./rules";

export type Option = { name: string; values: { label: string; /** Can be bought now. Null: the store did not say. */ on: boolean | null }[] };
export type Piece = { id: string; handle: string; title: string; about: string; image: string | null; low: number; high: number; currency: string; options: Option[] };
/** What the agent needs from a store. The made-up shop in sample.ts is one too. */
export interface Shop {
  search(words: string): Promise<Piece[]>;
  piece(id: string): Promise<Piece | null>;
  /** The store's answer from its own policies, or null when it has none. */
  ask(question: string, id?: string): Promise<string | null>;
}
/** `locked`: the store is still behind Shopify's password page, which shoppers cannot pass either. */
export class ShopAway extends Error { constructor(message: string, readonly locked = false) { super(message); } }
export type Place = { country?: string; currency?: string; language?: string };

export const PRODUCT = /^gid:\/\/shopify\/Product\/\d{1,20}$/;
const HANDLE = /^[a-z0-9\u0080-\uffff][a-z0-9\u0080-\uffff_-]{0,254}$/i;
const clean = (value: unknown, most: number) => cut(String(value ?? "")
  .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, " ").replace(/\s+/g, " ").trim(), most);
const picture = (url: unknown) => { try { const u = new URL(String(url)); return u.protocol === "https:" ? u.href : null; } catch { return null; } };
type Loose = Record<string, any>;

/** One product as the store sent it. Null when something the shopper would rely on is missing. */
export function pieceOf(p: Loose | null | undefined): Piece | null {
  const low = p?.price_range?.min, high = p?.price_range?.max ?? low, handle = String(p?.handle ?? /\/products\/([^/?#]+)/.exec(String(p?.url ?? ""))?.[1] ?? "");
  if (!p || !PRODUCT.test(String(p.id)) || !HANDLE.test(handle) || !p.title || !Number.isInteger(low?.amount) || !Number.isInteger(high?.amount) || !/^[A-Z]{3}$/.test(String(low?.currency))) return null;
  const media = (Array.isArray(p.media) ? p.media : []).find((m: Loose) => (m?.type ?? "image") === "image");
  return {
    id: String(p.id), handle, title: clean(p.title, 120), about: clean(p.description?.plain ?? p.description?.html ?? p.description, 700), image: picture(media?.url),
    low: low.amount, high: high.amount, currency: low.currency,
    options: (Array.isArray(p.options) ? p.options : []).slice(0, 3).map((o: Loose) => ({ name: clean(o?.name, 30), values: (Array.isArray(o?.values) ? o.values : []).slice(0, 40).map((v: Loose) => ({ label: clean(v?.label ?? v, 40), on: typeof v?.available === "boolean" ? v.available : null })) }))
      .filter((o: Option) => o.name && o.name !== "Title" && o.values.length),
  };
}

export function shopifyShop({ domain, profile, place = {}, http = fetch, signal }: { /** The store's main address: posting to another one is answered with a redirect. */ domain: string; /** Where Threadflo says what its agent can do. */ profile: string; place?: Place; http?: typeof fetch; signal?: AbortSignal }): Shop {
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) throw new ShopAway("The store's address is not usable.");
  const context = { address_country: place.country ?? "IN", language: place.language ?? "en", ...(place.currency ? { currency: place.currency } : {}) };
  const call = async (name: string, args: Loose): Promise<Loose | null> => {
    let body: Loose;
    try {
      const response = await http(`https://${domain}/api/ucp/mcp`, { method: "POST", cache: "no-store", redirect: "manual", signal: AbortSignal.any([AbortSignal.timeout(7000), ...(signal ? [signal] : [])]),
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { meta: { "ucp-agent": { profile } }, ...args } } }) });
      if (!response.ok) throw new ShopAway(`The store answered ${response.status}.`, response.status < 400 && /\/password\/?$/.test((response.headers.get("location") ?? "").split("?")[0]));
      const sent = await response.text(), line = /^\s*\{/.test(sent) ? sent : sent.split("\n").filter((l) => l.startsWith("data:")).pop()?.slice(5);
      body = JSON.parse(line ?? "");
    } catch (e) { throw e instanceof ShopAway ? e : new ShopAway("The store could not be read."); }
    const content = body.result?.structuredContent as Loose | undefined;
    if (body.error || body.result?.isError || !content) throw new ShopAway("The store could not be read.");
    if (content.ucp?.status !== "error") return content;
    if ((content.messages ?? []).every((m: Loose) => m?.code === "not_found")) return null;
    throw new ShopAway("The store could not be read.");
  };
  return {
    async search(words) {
      const found = await call("search_catalog", { catalog: { query: words, context, pagination: { limit: 12 } } });
      return ((found?.products ?? []) as Loose[]).map(pieceOf).filter((p): p is Piece => p !== null);
    },
    async piece(id) { return PRODUCT.test(id) ? pieceOf((await call("get_product", { catalog: { id, context } }))?.product) : null; },
    async ask(question, id) {
      const found = await call("ask_business", { ask: { query: question, ...(id && PRODUCT.test(id) ? { ids: [id] } : {}), context } }).catch((e) => { if (e instanceof ShopAway && !e.locked) return null; throw e; });
      if ((found?.messages ?? []).some((m: Loose) => m?.type === "error")) return null;
      return clean(found?.answer?.plain, 1000) || null;
    },
  };
}
/** What Threadflo's agent can do, hosted by us. Every call to a store points at it. */
export const PROFILE = { ucp: { version: "2026-08-25", services: {}, payment_handlers: {}, capabilities: { "dev.ucp.shopping.catalog.search": [{ version: "2026-08-25" }], "dev.ucp.shopping.catalog.lookup": [{ version: "2026-08-25" }], "dev.ucp.common.ask": [{ version: "2026-08-25" }] } } };
