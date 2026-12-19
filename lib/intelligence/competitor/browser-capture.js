/**
 * Public listing capture, run in an ordinary browser tab on a product page
 * (DevTools console, or a browser-automation "evaluate" call). It reads only
 * what the page already serves to any visitor: JSON-LD product markup, the
 * Shopify storefront product endpoint when the store is Shopify, and short
 * lines of visible text that mention price, delivery, returns, sizing,
 * material, stock or ratings. It does not sign in, add to cart or submit
 * anything. The result is a `threadflo.listing-capture/v1` object that
 * `normalizeCapture()` turns into a listing observation.
 */
(async () => {
  const MAX_LINE = 280;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Client-rendered stores fill in the price after load; wait up to 4 s for it.
  for (let i = 0; i < 16 && !/₹|\brs\.?\s?\d/i.test((document.querySelector("main") || document.body || document.documentElement).innerText || ""); i++) await sleep(250);
  const ldNodes = [...document.querySelectorAll('script[type="application/ld+json"]')].flatMap((s) => {
    try {
      const j = JSON.parse(s.textContent || "null");
      const list = Array.isArray(j) ? j : j && j["@graph"] ? j["@graph"] : [j];
      return list.filter(Boolean);
    } catch {
      return [];
    }
  });
  const isProduct = (n) => /Product/i.test([].concat(n["@type"] || []).join(","));
  const offersOf = (n) => [].concat(n.offers || []).flatMap((o) => (o && o.offers ? [].concat(o.offers) : [o])).filter(Boolean);
  const jsonld = ldNodes.filter(isProduct).slice(0, 3).map((n) => ({
    name: n.name || null,
    brand: typeof n.brand === "string" ? n.brand : n.brand && n.brand.name ? n.brand.name : null,
    sku: n.sku || null,
    color: n.color || null,
    material: n.material || null,
    image_count: [].concat(n.image || []).length,
    offers: offersOf(n).slice(0, 20).map((o) => ({
      price: o.price != null ? Number(o.price) : o.lowPrice != null ? Number(o.lowPrice) : null,
      currency: o.priceCurrency || null,
      availability: o.availability ? String(o.availability).split("/").pop() : null,
      sku: o.sku || null,
      name: o.name || null,
    })),
    rating: n.aggregateRating
      ? { value: Number(n.aggregateRating.ratingValue) || null, count: Number(n.aggregateRating.reviewCount || n.aggregateRating.ratingCount) || null }
      : null,
  }));

  let shopify = null;
  const m = location.pathname.match(/\/products\/([^/?#]+)/);
  if (m) {
    try {
      const r = await fetch(`/products/${m[1]}.js`, { credentials: "omit" });
      if (r.ok && /json|javascript/.test(r.headers.get("content-type") || "")) {
        const p = await r.json();
        shopify = {
          handle: p.handle,
          title: p.title,
          vendor: p.vendor,
          type: p.type || null,
          tags: p.tags || [],
          price: p.price / 100,
          mrp: p.compare_at_price ? p.compare_at_price / 100 : null,
          options: (p.options || []).map((o) => ({ name: o.name, values: o.values })),
          variants: (p.variants || []).map((v) => ({
            id: String(v.id),
            title: v.title,
            price: v.price / 100,
            mrp: v.compare_at_price ? v.compare_at_price / 100 : null,
            available: !!v.available,
          })),
          images: (p.images || []).map((u) => String(u).split("?")[0].split("/").pop()),
          created_at: p.created_at || null,
          published_at: p.published_at || null,
        };
      }
    } catch {
      shopify = null;
    }
  }

  const root = document.querySelector("main") || document.body || document.documentElement;
  const clean = (s) => s.replace(/\s+/g, " ").trim();
  const seen = new Set();
  const lines = [];
  const harvest = () => {
    for (const l of (root.innerText || "").split("\n").map(clean)) {
      if (l && !seen.has(l)) {
        seen.add(l);
        lines.push(l);
      }
    }
  };
  harvest();

  // Open product-detail sections the way a shopper would, reading the page after
  // each one (some stores close one section when another opens). Only <details>
  // elements and non-link toggles whose label names a detail section are
  // touched; nothing that navigates, submits or adds to a cart.
  const SECTION = /description|details|specification|size|fit|care|fabric|material|shipping|delivery|return|exchange|manufactur/i;
  let expanded = 0;
  document.querySelectorAll("details:not([open])").forEach((d) => {
    if (SECTION.test(d.querySelector("summary")?.textContent || "")) {
      d.open = true;
      expanded++;
    }
  });
  harvest();
  const toggles = [...document.querySelectorAll('[aria-expanded="false"], [role="tab"][aria-selected="false"]')];
  const headings = [...document.querySelectorAll("main div, main span, main h2, main h3, main h4, main button, main li")].filter(
    (e) => e.children.length <= 2 && (e.textContent || "").trim().length < 40,
  );
  for (const el of [...toggles, ...headings]) {
    if (expanded >= 12) break;
    const label = (el.textContent || "").trim();
    if (!label || !SECTION.test(label) || el.closest("a[href], form, nav, header, footer")) continue;
    if (el.getAttribute("type") === "submit" || /add to (bag|cart)|buy now|check/i.test(label)) continue;
    if (el.closest('[aria-expanded="true"], [aria-selected="true"], details[open]')) continue;
    const isToggle = toggles.includes(el);
    // A heading whose panel is already showing is open: clicking it would close it.
    const panel = el.nextElementSibling || el.parentElement?.nextElementSibling;
    if (!isToggle && panel && panel.offsetHeight > 0 && (panel.innerText || "").trim().length > 0) continue;
    if (isToggle || /^(product )?(description|details|specifications?)$|^size|^fit|care$|^shipping|^returns?/i.test(label)) {
      try {
        el.click();
        expanded++;
        await sleep(350);
        harvest();
      } catch {}
    }
  }

  const visible = new Set(lines);
  const collapsed = [
    ...new Set(
      [...root.querySelectorAll("*")]
        .filter((e) => e.children.length === 0 && !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SVG|PATH)$/i.test(e.tagName))
        .map((e) => clean(e.textContent || ""))
        .filter((l) => l && !visible.has(l) && ![...visible].some((v) => v.includes(l))),
    ),
  ];
  const grab = (re, n = 8, from = lines) => from.filter((l) => re.test(l) && l.length <= MAX_LINE).slice(0, n);
  const RE = {
    price: /₹|\brs\.?\s?\d|\bmrp\b|% off/i,
    delivery: /deliver|shipping|dispatch|pincode|cash on delivery|\bcod\b/i,
    returns: /return|exchange|refund/i,
    sizing: /\bsize|\bfit\b|fits|circumference|\bcm\b|cms\b|inch|length|chest|waist|blouse|free size|onesize|dimension|height|visor|strap|adjustable|closure|buckle|snapback/i,
    material: /cotton|polyester|silk|linen|viscose|rayon|chiffon|georgette|suede|\bgsm\b|fabric|material/i,
    stock: /in stock|out of stock|sold out|souled out|\bleft\b|only \d|notify me/i,
    rating: /rating|reviews?\b|verified/i,
  };

  return {
    schema: "threadflo.listing-capture/v1",
    url: location.origin + location.pathname,
    host: location.hostname.replace(/^www\./, ""),
    captured_at: new Date().toISOString(),
    sections_opened: expanded,
    title: document.title,
    jsonld,
    shopify,
    text: Object.fromEntries(Object.entries(RE).map(([k, re]) => [k, grab(re, k === "stock" || k === "rating" ? 5 : 10)])),
    collapsed_text: Object.fromEntries(
      Object.entries(RE)
        .map(([k, re]) => [k, grab(re, 6, collapsed)])
        .filter(([, v]) => v.length),
    ),
  };
})();
