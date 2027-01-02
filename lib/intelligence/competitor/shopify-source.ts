/**
 * Shopify public storefront provider.
 *
 * Shopify stores serve their catalogue and product data to any visitor:
 * `/products.json` (paged catalogue), `/products/<handle>.js` (one product
 * with variant availability), `/meta.json` (store country and currency) and
 * the product page HTML. This provider reads only those public endpoints,
 * without cookies, at a low request rate, and turns a product page into the
 * same `ListingCapture` the browser capture script produces. Static HTML has
 * no JavaScript-rendered widgets (for example PIN-based delivery dates), so
 * those stay "not shown" and are left to the analyst checks.
 *
 * Environment-neutral: the caller supplies fetch and an HTML parser
 * (DOMParser in a browser, Playwright in tests).
 */
import { CAPTURE_SCHEMA, type ListingCapture, type TextTopic } from "./contracts";

export type SourceEnv = {
  fetchJSON: (url: string) => Promise<unknown>;
  fetchText: (url: string) => Promise<string>;
  parseHTML: (html: string) => Document;
  /** Optional: named dominant colour of an image (canvas sampling in a browser). */
  sampleColour?: (imageUrl: string) => Promise<string | null>;
  now?: () => string;
  /** Counts every request, for cost and politeness reporting. */
  onRequest?: (url: string) => void;
};

export type ShopifyProduct = {
  id: number;
  handle: string;
  title: string;
  vendor: string;
  product_type: string;
  tags: string[];
  body_html: string;
  options: { name: string; values: string[] }[];
  variants: { id: number; title: string; price: number; compare_at_price: number | null; available: boolean | null }[];
  images: string[];
  published_at: string | null;
  created_at: string | null;
};

export const TOPIC_RE: Record<TextTopic, RegExp> = {
  price: /₹|\brs\.?\s?\d|\bmrp\b|% off/i,
  delivery: /deliver|shipping|dispatch|pincode|cash on delivery|\bcod\b/i,
  returns: /return|exchange|refund/i,
  sizing: /\bsize|\bfit\b|fits|circumference|\bcm\b|cms\b|inch|length|chest|waist|blouse|free size|onesize|dimension|height|visor|strap|adjustable|closure|buckle|snapback/i,
  material: /cotton|polyester|silk|linen|viscose|rayon|chiffon|georgette|suede|\bgsm\b|fabric|material/i,
  stock: /in stock|out of stock|sold out|souled out|\bleft\b|only \d|notify me/i,
  rating: /rating|reviews?\b|verified/i,
};

const money = (v: unknown) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const file = (src: string) => String(src).split("?")[0].split("/").pop() ?? "";

/** Normalise a `/products.json` entry or a `/products/<handle>.js` payload (prices in paise there). */
export function toShopifyProduct(raw: Record<string, unknown>, from: "json" | "js"): ShopifyProduct {
  const cents = from === "js";
  const price = (v: unknown) => {
    const n = money(v);
    return n == null ? null : cents ? n / 100 : n;
  };
  const variants = ((raw.variants as Record<string, unknown>[]) ?? []).map((v) => ({
    id: Number(v.id),
    title: String(v.title ?? ""),
    price: price(v.price) ?? 0,
    compare_at_price: price(v.compare_at_price),
    available: typeof v.available === "boolean" ? v.available : null,
  }));
  const tags = Array.isArray(raw.tags) ? (raw.tags as string[]) : String(raw.tags ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  const options = ((raw.options as ({ name: string; values: string[] } | string)[]) ?? []).map((o) => (typeof o === "string" ? { name: o, values: [] } : { name: o.name, values: o.values ?? [] }));
  const images = ((raw.images as (string | { src: string })[]) ?? []).map((i) => (typeof i === "string" ? i : i.src));
  return {
    id: Number(raw.id),
    handle: String(raw.handle),
    title: String(raw.title ?? ""),
    vendor: String(raw.vendor ?? ""),
    product_type: String((raw.product_type ?? raw.type) || ""),
    tags,
    body_html: String((raw.body_html ?? raw.description) || ""),
    options,
    variants,
    images,
    published_at: (raw.published_at as string) ?? null,
    created_at: (raw.created_at as string) ?? null,
  };
}

export const minPrice = (p: ShopifyProduct) => Math.min(...p.variants.map((v) => v.price).filter((x) => x > 0));

export function productURL(host: string, handle: string) {
  return `https://${host}/products/${handle}`;
}

/**
 * Up to `pages` pages of a store's public catalogue (250 products a page).
 * The first page is requested without a `page` parameter, because some
 * stores disallow `page=` URLs in robots.txt. If robots.txt disallows a later
 * page, reading stops there and `complete` is false.
 */
export async function catalogueRead(env: SourceEnv, host: string, pages = 2): Promise<{ products: ShopifyProduct[]; complete: boolean; stopped?: string }> {
  const out: ShopifyProduct[] = [];
  for (let page = 1; page <= pages; page++) {
    const url = `https://${host}/products.json?limit=250${page > 1 ? `&page=${page}` : ""}`;
    env.onRequest?.(url);
    let data: { products?: Record<string, unknown>[] };
    try {
      data = (await env.fetchJSON(url)) as typeof data;
    } catch (e) {
      if (page > 1 && (e as Error)?.name === "RobotsDisallowed") return { products: out, complete: false, stopped: (e as Error).message };
      throw e;
    }
    const batch = (data.products ?? []).map((p) => toShopifyProduct(p, "json"));
    out.push(...batch);
    if (batch.length < 250) return { products: out, complete: true };
  }
  return { products: out, complete: false };
}

export async function catalogue(env: SourceEnv, host: string, pages = 2): Promise<ShopifyProduct[]> {
  return (await catalogueRead(env, host, pages)).products;
}

export async function storeMeta(env: SourceEnv, host: string): Promise<{ country: string | null; currency: string | null; name: string | null }> {
  const url = `https://${host}/meta.json`;
  env.onRequest?.(url);
  const m = (await env.fetchJSON(url)) as Record<string, unknown>;
  return { country: (m.country as string) ?? null, currency: (m.currency as string) ?? null, name: (m.name as string) ?? null };
}

const BLOCK = "p,li,h1,h2,h3,h4,h5,h6,td,th,dt,dd,summary,label,button,span,div,a,strong,b";
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** Lines of text from a static product page, split into visible and closed/hidden sections. */
export function pageLines(doc: Document): { visible: string[]; collapsed: string[] } {
  const root = doc.querySelector("main") ?? doc.body;
  for (const el of root.querySelectorAll("script,style,noscript,template,svg,header,footer,nav,form[action*='/cart'],[role=dialog]")) el.remove();
  const visible: string[] = [];
  const collapsed: string[] = [];
  const seen = new Set<string>();
  for (const el of root.querySelectorAll(BLOCK)) {
    // Leaf-ish blocks only: an element whose own text is not just its children's blocks.
    if ([...el.children].some((c) => c.matches(BLOCK) && clean(c.textContent ?? "").length > 0 && clean(c.textContent ?? "") === clean(el.textContent ?? ""))) continue;
    if ([...el.children].some((c) => c.matches("p,li,div,h1,h2,h3,h4,h5,h6,td,dd"))) continue;
    const text = clean(el.textContent ?? "");
    if (!text || text.length > 400 || seen.has(text)) continue;
    seen.add(text);
    const hidden = !!el.closest("details:not([open]) > :not(summary), [hidden], [aria-hidden=true], [style*='display:none'], [style*='display: none']");
    (hidden ? collapsed : visible).push(text);
  }
  return { visible, collapsed };
}

/**
 * Every offer a JSON-LD product node carries. Shopify themes now publish a
 * ProductGroup whose prices sit on each `hasVariant` product, not on the
 * group itself, so both places are read. Nested AggregateOffer lists are flattened.
 */
export function offersOf(node: Record<string, unknown>): Record<string, unknown>[] {
  const list = (v: unknown) => ([] as Record<string, unknown>[]).concat((v as never) ?? []).filter((o) => o && typeof o === "object");
  const own = list(node.offers);
  const fromVariants = list(node.hasVariant).flatMap((v) => list(v.offers));
  return [...own, ...fromVariants].flatMap((o) => (o.offers ? list(o.offers) : [o]));
}

function jsonld(doc: Document): ListingCapture["jsonld"] {
  const nodes = [...doc.querySelectorAll('script[type="application/ld+json"]')].flatMap((s) => {
    try {
      const v = JSON.parse(s.textContent ?? "null");
      return (Array.isArray(v) ? v : v?.["@graph"] ?? [v]).filter(Boolean);
    } catch {
      return [];
    }
  });
  return nodes
    .filter((n: Record<string, unknown>) => /Product/i.test([].concat((n["@type"] as never) ?? []).join(",")))
    .slice(0, 3)
    .map((n: Record<string, unknown>) => {
      const offers = offersOf(n);
      const rating = n.aggregateRating as Record<string, unknown> | undefined;
      const brand = n.brand as string | { name?: string } | undefined;
      return {
        name: (n.name as string) ?? null,
        brand: typeof brand === "string" ? brand : brand?.name ?? null,
        sku: (n.sku as string) ?? null,
        color: (n.color as string) ?? null,
        material: (n.material as string) ?? null,
        image_count: ([] as unknown[]).concat((n.image as never) ?? []).length,
        offers: offers.slice(0, 20).map((o) => ({
          price: money(o.price ?? o.lowPrice),
          currency: (o.priceCurrency as string) ?? null,
          availability: o.availability ? String(o.availability).split("/").pop()! : null,
          sku: (o.sku as string) ?? null,
          name: (o.name as string) ?? null,
        })),
        rating: rating ? { value: money(rating.ratingValue), count: money(rating.reviewCount ?? rating.ratingCount) } : null,
      };
    });
}

/** Lines of the product description (the merchant's own copy, shown on the product page). */
export function descriptionLines(html: string): string[] {
  return html
    .replace(/<(br|\/p|\/li|\/h\d|\/div|\/tr)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .split(/\n|(?<=[.!?])\s+(?=[A-Z])/)
    .map(clean)
    // Flattened copy ("Size guide IN CM Small 54 cm - 56 cm ...") has no sentence breaks: cut it into readable pieces.
    .flatMap((l) => (l.length <= 280 ? [l] : (l.match(/.{1,240}(?:\s|$)/g) ?? []).map(clean)))
    .filter((l) => l.length >= 3);
}

/**
 * Fill a capture's text topics from its description when the static page read
 * found little: most Shopify themes render the description server-side but
 * their policy and size tabs with JavaScript.
 */
export function withDescriptionText<T extends ListingCapture & { description?: string }>(c: T, lines = descriptionLines(c.description ?? "")): T {
  const text = { ...c.text } as ListingCapture["text"];
  for (const [k, re] of Object.entries(TOPIC_RE) as [TextTopic, RegExp][]) {
    const have = new Set(text[k] ?? []);
    for (const l of lines) if (re.test(l) && have.size < 10) have.add(l);
    text[k] = [...have];
  }
  return { ...c, text };
}

/** Build a listing capture from the product JSON and the product page HTML. */
export function captureFromPage(host: string, product: ShopifyProduct, doc: Document, capturedAt: string, extra: { image_colours?: string[] } = {}): ListingCapture & { image_colours?: string[]; description?: string } {
  const ld = jsonld(doc);
  const { visible, collapsed } = pageLines(doc);
  const pick = (lines: string[], re: RegExp, n: number) => lines.filter((l) => re.test(l) && l.length <= 280).slice(0, n);
  const text = Object.fromEntries(Object.entries(TOPIC_RE).map(([k, re]) => [k, pick(visible, re, k === "stock" || k === "rating" ? 5 : 10)])) as ListingCapture["text"];
  const collapsedText = Object.fromEntries(Object.entries(TOPIC_RE).map(([k, re]) => [k, pick(collapsed, re, 6)]).filter(([, v]) => (v as string[]).length)) as ListingCapture["collapsed_text"];
  const price = minPrice(product);
  const v0 = product.variants.find((v) => v.price === price) ?? product.variants[0];
  return withDescriptionText({
    schema: CAPTURE_SCHEMA,
    rendering: "static_html",
    url: productURL(host, product.handle),
    host: host.replace(/^www\./, ""),
    captured_at: capturedAt,
    sections_opened: 0,
    title: clean(doc.querySelector("title")?.textContent ?? product.title),
    jsonld: ld,
    shopify: {
      handle: product.handle,
      title: product.title,
      vendor: product.vendor,
      type: product.product_type || null,
      tags: product.tags,
      price,
      mrp: v0?.compare_at_price ?? null,
      options: product.options,
      variants: product.variants.map((v) => ({ id: String(v.id), title: v.title, price: v.price, mrp: v.compare_at_price, available: v.available ?? false })),
      images: product.images.map(file),
      created_at: product.created_at,
      published_at: product.published_at,
    },
    text,
    collapsed_text: collapsedText,
    ...(extra.image_colours ? { image_colours: extra.image_colours } : {}),
    description: clean(product.body_html.replace(/<[^>]+>/g, " ")).slice(0, 2000),
  }, descriptionLines(product.body_html));
}

/** Fetch one product (JSON with availability + page HTML) and capture it. */
export async function captureProduct(env: SourceEnv, host: string, handle: string): Promise<ListingCapture & { image_colours?: string[]; description?: string }> {
  const jsURL = `https://${host}/products/${handle}.js`;
  const pageURL = productURL(host, handle);
  env.onRequest?.(jsURL);
  env.onRequest?.(pageURL);
  const [js, html] = await Promise.all([env.fetchJSON(jsURL), env.fetchText(pageURL)]);
  const product = toShopifyProduct(js as Record<string, unknown>, "js");
  let image_colours: string[] | undefined;
  if (env.sampleColour && product.images[0]) {
    const src = product.images[0].startsWith("//") ? `https:${product.images[0]}` : product.images[0];
    const c = await env.sampleColour(src).catch(() => null);
    if (c) image_colours = [c];
  }
  return captureFromPage(host, product, env.parseHTML(html), env.now?.() ?? new Date().toISOString(), { image_colours });
}
