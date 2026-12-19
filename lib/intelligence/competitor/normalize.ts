/**
 * Turn a provider-neutral listing capture into a listing observation.
 *
 * Precedence for every field: store structured data (Shopify product JSON),
 * then schema.org JSON-LD, then product-specific visible text, then text from
 * closed sections. Site-wide marketing copy that contradicts a product-level
 * statement is kept as evidence but never wins: the product line decides and
 * the observation is flagged.
 */
import {
  OBSERVATION_SCHEMA,
  type DeliveryTerms,
  type Field,
  type FieldSource,
  type ListingCapture,
  type ListingObservation,
  type Measurement,
  type QualityFlag,
  type ReturnTerms,
  type SizingInfo,
  type TextTopic,
} from "./contracts";

const MAX_LINE = 280;
const GENERATED_IMAGE = /seedream|chatgpt ?image|chatgptimage|dall-?e|midjourney|firefly|stable.?diffusion|gpt-?image|ai[-_ ]?generated|imagen/i;
const GENERATED_DESC_TAG = /^gptdesc|ai[-_ ]?desc|chatgpt/i;
/** Long, generic copy that reads like a site-wide SEO or marketing block rather than this product. */
const BOILERPLATE = /no worries|shop stress-free|we celebrate|our .* merchandise|every superhero|for the little heroes|we're a proud|every purchase fuels/i;

const field = <T>(value: T | null, status: Field<T>["status"], source: FieldSource | null, evidence: string[] = [], note?: string): Field<T> => ({
  value,
  status,
  source,
  evidence: evidence.map((e) => e.slice(0, MAX_LINE)),
  ...(note ? { note } : {}),
});
const unknown = <T>(note?: string): Field<T> => field<T>(null, "unknown", null, [], note);
const notShown = <T>(note?: string): Field<T> => field<T>(null, "not_shown", null, [], note);

const money = (s: string): number | null => {
  const m = s.replace(/,/g, "").match(/(?:₹|rs\.?|inr)\s*([0-9]+(?:\.[0-9]+)?)/i);
  return m ? Number(m[1]) : null;
};

type Line = { text: string; collapsed: boolean };
function linesFor(c: ListingCapture, ...topics: TextTopic[]): Line[] {
  const seen = new Set<string>();
  const out: Line[] = [];
  for (const [bag, collapsed] of [
    [c.text, false],
    [c.collapsed_text ?? {}, true],
  ] as const) {
    for (const t of topics)
      for (const l of bag[t] ?? []) {
        if (!seen.has(l)) {
          seen.add(l);
          out.push({ text: l, collapsed });
        }
      }
  }
  return out;
}
const isBoilerplate = (l: string) => l.length > 160 && BOILERPLATE.test(l);

export function listingIdFor(url: string) {
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/$/, "")}`;
  } catch {
    return url;
  }
}

/**
 * Suspicious or inconsistent price data (V4). The same listing exposes its
 * price several ways (product JSON, schema.org offers, variants); when they
 * disagree, or a value is off by a factor of 10 or 100 (paise read as rupees,
 * a dropped digit), the comparison must not use it without a person checking.
 */
export function priceConsistency(c: ListingCapture): QualityFlag[] {
  const flags: QualityFlag[] = [];
  if (!c.shopify) return flags;
  const sp = c.shopify.price;
  const offers = c.jsonld.flatMap((j) => j.offers).filter((o) => o.price != null && o.price > 0);
  const variantPrices = c.shopify.variants.map((v) => v.price).filter((x) => x > 0);
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, b * 0.01);
  if (offers.length && !offers.some((o) => near(o.price!, sp)) && !offers.some((o) => variantPrices.some((v) => near(o.price!, v)))) {
    const op = offers[0].price!;
    const r = op / sp;
    const unit = [10, 100, 1000, 0.1, 0.01, 0.001].find((f) => Math.abs(r / f - 1) < 0.02);
    flags.push(
      unit
        ? { code: "price_unit_suspect", detail: `Product JSON says ₹${sp} but the page's structured offer says ₹${op} (×${unit}): one of them has a unit or digit error. Not used until checked.` }
        : { code: "price_sources_disagree", detail: `Product JSON says ₹${sp} but the page's structured offer says ₹${op}. The page may show a different price (an app discount or a stale cache).` },
    );
  }
  if (offers.some((o) => o.currency && o.currency !== "INR")) flags.push({ code: "currency_not_inr", detail: `Structured offer is priced in ${offers.find((o) => o.currency && o.currency !== "INR")!.currency}.` });
  const mrp = c.shopify.mrp;
  if (mrp && mrp > sp && 1 - sp / mrp >= 0.8) flags.push({ code: "extreme_discount", detail: `${Math.round((1 - sp / mrp) * 100)}% off (₹${sp} from ₹${mrp}): an unusual reduction, possibly an inflated compare-at price or a data error.` });
  if (c.shopify.variants.length && c.shopify.variants.every((v) => !v.available)) flags.push({ code: "sold_out", detail: `All ${c.shopify.variants.length} variants are sold out; the price is not one a shopper can pay today.` });
  if (variantPrices.length > 1 && Math.max(...variantPrices) / Math.min(...variantPrices) >= 3)
    flags.push({ code: "variant_price_spread", detail: `Variant prices range from ₹${Math.min(...variantPrices)} to ₹${Math.max(...variantPrices)}; the lowest may be an add-on or a different product.` });
  if (/\{\{|\}\}|lorem ipsum|copy of |untitled/i.test(c.shopify.title)) flags.push({ code: "title_template_placeholder", detail: `Title "${c.shopify.title.slice(0, 80)}" looks like a template or duplicated draft.` });
  return flags;
}

function price(c: ListingCapture): { price: Field<number>; mrp: Field<number>; discount: Field<number>; flags: QualityFlag[] } {
  const flags: QualityFlag[] = [];
  let p: Field<number> = unknown();
  let mrp: Field<number> = notShown();
  if (c.shopify) {
    const prices = [...new Set(c.shopify.variants.map((v) => v.price))];
    p = field(c.shopify.price, "observed", "shopify_json", [`price ${c.shopify.price}${prices.length > 1 ? ` (variants ${Math.min(...prices)}–${Math.max(...prices)})` : ""}`]);
    if (c.shopify.mrp && c.shopify.mrp !== c.shopify.price) mrp = field(c.shopify.mrp, "observed", "shopify_json", [`compare_at_price ${c.shopify.mrp}`]);
    if (c.shopify.mrp && c.shopify.mrp < c.shopify.price)
      flags.push({ code: "compare_at_below_price", detail: `Compare-at price ₹${c.shopify.mrp} is below the selling price ₹${c.shopify.price}; the store may show a struck-through price lower than the price charged.` });
    const band = c.shopify.tags.map((t) => t.match(/^rs\.?\s?([\d,]+)\s*-\s*rs\.?\s?([\d,]+)$/i)).find(Boolean);
    if (band) {
      const lo = Number(band[1].replace(/,/g, ""));
      const hi = Number(band[2].replace(/,/g, ""));
      if (c.shopify.price < lo || c.shopify.price > hi) flags.push({ code: "price_tag_mismatch", detail: `Store price-band tag ₹${lo}–₹${hi} does not contain the price ₹${c.shopify.price}; collection filters may misplace it.` });
    }
    flags.push(...priceConsistency(c));
  } else {
    const offer = c.jsonld.flatMap((j) => j.offers).find((o) => o.price != null);
    if (offer?.price != null) p = field(offer.price, "observed", "jsonld", [`offer price ${offer.price} ${offer.currency ?? ""}`.trim()]);
    else {
      const lines = linesFor(c, "price").filter((l) => !l.collapsed && /^\s*(₹|rs\.?)\s*[\d,]+(\.\d+)?\s*$/i.test(l.text));
      if (lines.length) p = field(money(lines[0].text), "observed", "page_text", [lines[0].text], "First standalone price line on the page.");
    }
    const mrpLine = linesFor(c, "price").find((l) => /mrp/i.test(l.text) && money(l.text));
    const priceLines = linesFor(c, "price").filter((l) => !l.collapsed && /^\s*(₹|rs\.?)\s*[\d,]+(\.\d+)?\s*$/i.test(l.text));
    if (mrpLine) mrp = field(money(mrpLine.text), "observed", "page_text", [mrpLine.text]);
    else if (p.value != null && priceLines.length >= 2) {
      const second = money(priceLines[1].text);
      if (second && second > p.value) mrp = field(second, "observed", "page_text", [priceLines[1].text], "Second standalone price on the page, read as the struck-through price.");
    }
  }
  const discount =
    p.value != null && mrp.value != null && mrp.value > p.value
      ? field(Math.round((1 - p.value / mrp.value) * 100), "observed", p.source, [], "Derived from price and compare-at price.")
      : p.value != null && mrp.status === "not_shown"
        ? field(0, "observed", p.source, [], "No compare-at price shown.")
        : unknown<number>();
  return { price: p, mrp, discount, flags };
}

function availability(c: ListingCapture): { f: ListingObservation["fields"]["availability"]; flags: QualityFlag[] } {
  const flags: QualityFlag[] = [];
  if (c.shopify) {
    const avail = c.shopify.variants.filter((v) => v.available);
    const total = c.shopify.variants.length;
    if (total > 2 && avail.length / total <= 0.34)
      flags.push({ code: "few_sizes_available", detail: `Only ${avail.length} of ${total} variants can be bought (${avail.map((v) => v.title).join(", ") || "none"}).` });
    return { f: field({ available: avail.length, total, labels_available: avail.map((v) => v.title) }, "observed", "shopify_json", [`${avail.length}/${total} variants available`]), flags };
  }
  const offers = c.jsonld.flatMap((j) => j.offers).filter((o) => o.availability);
  if (offers.length) {
    const inStock = offers.filter((o) => /instock|limitedavailability|preorder/i.test(o.availability ?? ""));
    return { f: field({ available: inStock.length, total: offers.length, labels_available: [] }, "observed", "jsonld", offers.map((o) => `availability ${o.availability}`)), flags };
  }
  const left = linesFor(c, "stock").find((l) => !l.collapsed && /only \d+|\d+ left|\d+ (items|pieces) (left|remaining)/i.test(l.text));
  if (left) return { f: field({ available: 1, total: 1, labels_available: [] }, "observed", "page_text", [left.text], "Low-stock message on the page."), flags };
  return { f: unknown("No structured availability; product-page stock text was not specific to this item."), flags };
}

function colourways(c: ListingCapture): Field<string[]> {
  const opt = c.shopify?.options.find((o) => /colou?r|shade/i.test(o.name));
  if (opt) return field(opt.values, "observed", "shopify_json", [`${opt.name}: ${opt.values.join(", ")}`]);
  const tag = c.shopify?.tags.find((t) => /^colou?r[_:-]/i.test(t));
  if (tag) return field([tag.replace(/^colou?r[_:-]\s*/i, "")], "observed", "shopify_json", [`tag ${tag}`], "Single colour product; colour from a store tag.");
  const ld = c.jsonld.find((j) => j.color);
  if (ld?.color) return field([ld.color], "observed", "jsonld", [`color ${ld.color}`]);
  return unknown("Colour is only in the title or photos; needs a person.");
}

const UNIT = (u: string): Measurement["unit"] | null => (/^cms?$/i.test(u) ? "cm" : /^(in|inch|inches|")$/i.test(u) ? "in" : /^(m|meters?|metres?|mtrs?)$/i.test(u) ? "m" : null);

function sizing(c: ListingCapture, category: string | undefined): { f: Field<SizingInfo>; flags: QualityFlag[] } {
  const flags: QualityFlag[] = [];
  const lines = linesFor(c, "sizing").filter((l) => !isBoilerplate(l.text));
  const sizes = c.shopify?.options.find((o) => /size/i.test(o.name))?.values ?? [];
  const measurements: Measurement[] = [];
  const evidence: string[] = [];
  let collapsedOnly = true;
  for (const l of lines) {
    const re = /([A-Za-z][A-Za-z ]{1,30}?)\s*[:\-–]?\s*(?:\(|)?\s*(\d+(?:\.\d+)?)\s*(?:-|–|to)?\s*(\d+(?:\.\d+)?)?\s*(cms?|inch(?:es)?|in\b|meters?|metres?|mtrs?|m\b)/gi;
    let m: RegExpExecArray | null;
    let hit = false;
    while ((m = re.exec(l.text))) {
      const unit = UNIT(m[4]);
      if (!unit) continue;
      const label = m[1].trim().replace(/^(size|overall)\s*/i, "").toLowerCase() || "size";
      if (/model|height of model|model height|wearing/i.test(l.text) && /height/i.test(label)) continue;
      if (/vary|toleran|approx(imately)? \+/i.test(label)) continue;
      const meas: Measurement = { label, value: Number(m[2]), unit, ...(m[3] ? { max: Number(m[3]) } : {}) };
      measurements.push(meas);
      hit = true;
      if (/saree|sari/i.test(category ?? "") && /length/i.test(label) && unit === "cm" && meas.value < 100)
        flags.push({ code: "implausible_measurement", detail: `"${l.text}" gives a saree length of ${meas.value} cm; the unit is probably metres.` });
      if (/cap|hat/i.test(category ?? "") && /circumf|size/i.test(label) && unit === "cm" && (meas.value < 45 || meas.value > 70))
        flags.push({ code: "implausible_measurement", detail: `"${l.text}" gives a head size of ${meas.value} cm.` });
    }
    if (hit) {
      evidence.push(l.text);
      if (!l.collapsed) collapsedOnly = false;
    }
  }
  const chartLine = lines.find((l) => /size (chart|guide)/i.test(l.text));
  const chartHasNumbers = lines.some((l) => /chest|shoulder|length/i.test(l.text) && /\d/.test(l.text));
  const size_chart: SizingInfo["size_chart"] = chartLine ? (chartHasNumbers || measurements.length ? "with_measurements" : "present_unverified") : "absent";
  const model = lines.find((l) => /model|is wearing|wearing size|'\d+"/i.test(l.text) && /\d/.test(l.text))?.text ?? null;
  const fitWords = [...new Set(lines.map((l) => l.text.match(/\b(oversized|relaxed|regular|slim|boxy|free size|onesize|true to size|adjustable[^,.]*)\b/i)?.[0]?.toLowerCase()).filter((x): x is string => !!x))];
  if (model) evidence.push(model);
  if (chartLine) evidence.push(chartLine.text);
  for (const w of fitWords) if (!evidence.some((e) => e.toLowerCase().includes(w))) evidence.push(lines.find((l) => l.text.toLowerCase().includes(w))!.text);
  const info: SizingInfo = { sizes, measurements, size_chart, model_reference: model, fit_words: fitWords };
  if (!measurements.length && !model && size_chart !== "with_measurements") {
    const note = size_chart === "present_unverified" ? "A size chart link exists but no measurements were readable; open it by hand (it may be an image or empty)." : "No measurements on the page.";
    return { f: field(info, sizes.length || fitWords.length ? "needs_review" : "not_shown", sizes.length ? "shopify_json" : "page_text", evidence, note), flags };
  }
  return { f: field(info, collapsedOnly && measurements.length ? "observed_collapsed" : "observed", "page_text", evidence), flags };
}

function material(c: ListingCapture): Field<{ text: string; gsm: number | null }> {
  const lines = linesFor(c, "material").filter((l) => !isBoilerplate(l.text) && l.text.length < 200);
  const specific = lines.filter((l) => !/^(materials?|fabric|composition|material (and|&) care)\s*:?$/i.test(l.text.trim()) && /%|gsm|composition|material|fabric\s*:|mul|cotton|suede|linen|silk|jersey/i.test(l.text) && !/range$/i.test(l.text));
  const gsmLine = linesFor(c, "material").find((l) => /\d+\s*gsm|gsm\s*:?\s*\d+/i.test(l.text));
  const gsm = gsmLine ? Number(gsmLine.text.match(/(\d+)\s*gsm|gsm\s*:?\s*(\d+)/i)!.slice(1).find(Boolean)) : null;
  const fromTag = c.shopify?.tags.find((t) => /^fabric[_:-]/i.test(t));
  if (!specific.length && !fromTag && c.jsonld.every((j) => !j.material)) return notShown();
  const evidence = [...specific.slice(0, 3).map((l) => l.text), ...(fromTag ? [`tag ${fromTag}`] : [])];
  const text = specific.find((l) => /%|composition|material|fabric/i.test(l.text))?.text ?? specific[0]?.text ?? fromTag ?? "";
  const allCollapsed = specific.length > 0 && specific.every((l) => l.collapsed);
  return field({ text, gsm }, allCollapsed ? "observed_collapsed" : "observed", specific.length ? "page_text" : "shopify_json", evidence);
}

function returns(c: ListingCapture): { f: Field<ReturnTerms>; flags: QualityFlag[] } {
  const flags: QualityFlag[] = [];
  const lines = linesFor(c, "returns", "delivery", "price");
  // A line that excludes a class of items (sale, marked-down, jewellery) is a condition, not this product's policy.
  const exception = (l: string) => /items|purchases|products|mystery|marked down|discounted|jewell?ery|innerwear|outlet/i.test(l) && /are (final|non[- ]returnable|not eligible)|is final|final sale|non[- ]returnable\.?$|(are|is) (not )?applicable on|purchased from the outlet/i.test(l);
  const productNoExchange = lines.filter((l) => /cannot be returned or exchanged|returns? or exchange will not|non[- ]exchangeable|no .*exchange/i.test(l.text) && !exception(l.text));
  const productNo = lines.filter((l) => /no[- ]return|not eligible for returns?|cannot be returned|will not be provided|non[- ]returnable|no returns/i.test(l.text) && !isBoilerplate(l.text) && !exception(l.text));

  const tagNo = c.shopify?.tags.find((t) => /non[- ]?returnable|^only-exchange$/i.test(t));
  const dayLines = lines.filter((l) => /(\d+)[- ]?(days?|hours?|hrs?)\b[^.]{0,40}(return|exchange)|(return|exchange)[^.]{0,160}\b(\d+)[- ]?(days?|hours?|hrs?)\b/i.test(l.text));
  const exchangeOnly = c.shopify?.tags.some((t) => /^only-exchange$/i.test(t)) ?? false;
  const days = (l: string) => {
    const m = l.match(/(\d+)[- ]?(days?|hours?|hrs?)\b/i);
    if (!m) return NaN;
    return /^h/i.test(m[2]) ? Math.round((Number(m[1]) / 24) * 10) / 10 : Number(m[1]);
  };
  const generic = dayLines.filter((l) => isBoilerplate(l.text) || /policy\*?$/i.test(l.text.trim()) || l.collapsed);
  const specific = dayLines.filter((l) => !generic.includes(l));
  const conditions = lines
    .filter((l) => exception(l.text) || /unboxing video|unused|unworn|original (tags|packaging)|deduct|non-refundable charge|store credit|no refunds?|not offer refunds/i.test(l.text))
    .map((l) => l.text)
    .slice(0, 4);

  if (productNo.length || tagNo) {
    const ev = [...productNo.map((l) => l.text), ...(tagNo ? [`tag ${tagNo}`] : [])];
    if (dayLines.length) {
      flags.push({ code: "site_policy_contradicts_product", detail: `${productNo.length ? "The product says no returns" : `Store tag "${tagNo}" marks it non-returnable`}, but the page also shows "${dayLines[0].text.slice(0, 120)}". The product statement is used.` });
      ev.push(...dayLines.slice(0, 2).map((l) => l.text));
    }
    const noEx = productNoExchange.length > 0;
    const exchangeTag = tagNo && /exchange/i.test(tagNo);
    return {
      f: field<ReturnTerms>({ returns: "none", days: null, exchange: noEx ? "none" : exchangeTag ? "allowed" : "unknown", exchange_days: null, conditions }, dayLines.length ? "conflicting" : "observed", tagNo && !productNo.length ? "shopify_json" : "page_text", ev),
      flags,
    };
  }
  const best = specific[0] ?? generic[0];
  if (best) {
    const d = days(best.text) || null;
    const exLine = lines.find((l) => /exchange/i.test(l.text) && /\d+[- ]?days?/i.test(l.text));
    const exDays = exLine ? days(exLine.text) || null : null;
    const returnsAllowed = /return/i.test(best.text) && !exchangeOnly;
    return {
      f: field<ReturnTerms>(
        { returns: returnsAllowed ? "allowed" : exchangeOnly ? "none" : "unknown", days: returnsAllowed ? d : null, exchange: exLine || /exchange/i.test(best.text) ? "allowed" : "unknown", exchange_days: exDays ?? (/exchange/i.test(best.text) ? d : null), conditions },
        specific.length ? (best.collapsed ? "observed_collapsed" : "observed") : "needs_review",
        "page_text",
        [best.text, ...(exLine && exLine !== best ? [exLine.text] : [])],
        specific.length ? undefined : "Only site-wide policy text was found; it may not apply to this product.",
      ),
      flags,
    };
  }
  const vague = lines.find((l) => /easy return|returns? (and|&) exchange|return policy/i.test(l.text));
  if (vague) return { f: field<ReturnTerms>({ returns: "unknown", days: null, exchange: "unknown", exchange_days: null, conditions }, "needs_review", "page_text", [vague.text], "Returns are mentioned without terms."), flags };
  return { f: notShown(), flags };
}

function delivery(c: ListingCapture): Field<DeliveryTerms> {
  const lines = linesFor(c, "delivery", "price", "returns");
  const promise = lines.find((l) => /deliver(ed|y)?\s+(by|between|within|in)\b|expected delivery|delivery (takes|time)|delivered within/i.test(l.text) && /\d|today|tomorrow/i.test(l.text));
  const dispatch = lines.find((l) => /dispatch|packed within|ships? (in|within)|processing time/i.test(l.text));
  const freeLine = lines.find((l) => /free (shipping|delivery)/i.test(l.text));
  const freeAbove = freeLine ? money(freeLine.text.replace(/above\s*(\d)/i, "above ₹$1")) : null;
  const flat = lines.map((l) => l.text.match(/(?:flat\s*)?(?:₹|rs\.?)\s*(\d+)\s*(?:shipping|delivery)|prepaid orders?\s*:\s*₹\s*(\d+)|shipping\s*(?:fee|charge)s?\s*:?\s*₹\s*(\d+)/i)).find(Boolean);
  const codLine = lines.find((l) => /cash on delivery|\bcod\b/i.test(l.text));
  const codFee = lines.map((l) => l.text.match(/cod[^₹\d]{0,40}(?:₹|rs\.?)\s*(\d+)|(\d+)\s*rs\s*cod|cash on delivery \(cod\)\s*:\s*₹\s*(\d+)/i)).find(Boolean);
  const cod: DeliveryTerms["cod"] = !codLine ? "unknown" : /might|may be|\*$/i.test(codLine.text) ? "maybe" : /not available|no cod|unavailable/i.test(codLine.text) ? "no" : "yes";
  const v: DeliveryTerms = {
    promise: promise?.text ?? null,
    dispatch: dispatch?.text ?? null,
    free_above: freeLine ? (freeAbove ?? (/pan-india|all orders|free (delivery|shipping)$/i.test(freeLine.text) ? 0 : null)) : null,
    flat_fee: flat ? Number(flat.slice(1).find(Boolean)) : null,
    cod,
    cod_fee: codFee ? Number(codFee.slice(1).find(Boolean)) : null,
  };
  const evidence = [promise, dispatch, freeLine, codLine].filter((l): l is Line => !!l).map((l) => l.text);
  if (!evidence.length) return notShown("Nothing about delivery on the product page; a PIN check or checkout is needed.");
  const onlyCollapsed = [promise, dispatch, freeLine, codLine].filter(Boolean).every((l) => l!.collapsed);
  return field(v, onlyCollapsed ? "observed_collapsed" : "observed", "page_text", evidence, promise ? undefined : "No dated promise; a PIN check is needed for a date.");
}

function photos(c: ListingCapture): { f: Field<{ count: number; generated_filenames: number }>; flags: QualityFlag[] } {
  const flags: QualityFlag[] = [];
  if (c.shopify) {
    const gen = c.shopify.images.filter((n) => GENERATED_IMAGE.test(n));
    if (gen.length) flags.push({ code: "generated_image_filenames", detail: `${gen.length} of ${c.shopify.images.length} image file names name an image generator (${gen[0].slice(0, 40)}…). The photos may not show the real product.` });
    const descTag = c.shopify.tags.find((t) => GENERATED_DESC_TAG.test(t));
    if (descTag) flags.push({ code: "generated_description_tag", detail: `Store tag "${descTag}" suggests the description was machine-written.` });
    return { f: field({ count: c.shopify.images.length, generated_filenames: gen.length }, "observed", "shopify_json", [`${c.shopify.images.length} images`]), flags };
  }
  const n = Math.max(0, ...c.jsonld.map((j) => j.image_count));
  if (n > 1) return { f: field({ count: n, generated_filenames: 0 }, "observed", "jsonld", [`${n} images in JSON-LD`]), flags };
  return { f: unknown("Image count not in structured data; count the gallery by hand."), flags };
}

function rating(c: ListingCapture): { f: Field<{ value: number | null; count: number | null }>; flags: QualityFlag[] } {
  const flags: QualityFlag[] = [];
  const ld = c.jsonld.map((j) => j.rating).find((r) => r && r.count);
  if (ld) return { f: field(ld, "observed", "jsonld", [`aggregateRating ${ld.value} from ${ld.count}`]), flags };
  const counts = linesFor(c, "rating")
    .map((l) => l.text.match(/^(\d[\d,]*)\s+reviews?$/i))
    .filter(Boolean)
    .map((m) => Number(m![1].replace(/,/g, "")));
  const distinct = [...new Set(counts)];
  if (distinct.length > 1) {
    flags.push({ code: "rating_count_ambiguous", detail: `Several review counts on the page (${distinct.join(", ")}); some belong to recommended products.` });
    return { f: field({ value: null, count: distinct[0] }, "needs_review", "page_text", [`${distinct[0]} reviews (first of ${distinct.length})`]), flags };
  }
  if (distinct.length === 1) return { f: field({ value: null, count: distinct[0] }, "observed", "page_text", [`${distinct[0]} reviews`]), flags };
  if (linesFor(c, "rating").some((l) => /be the first to write a review|no reviews/i.test(l.text))) return { f: field({ value: null, count: 0 }, "observed", "page_text", ["Be the first to write a review"]), flags };
  return { f: unknown("No structured rating; check the page by hand."), flags };
}

function promotions(c: ListingCapture): Field<string[]> {
  const lines = linesFor(c, "price").filter((l) => !l.collapsed && /code|coupon|extra|prepaid|as low as|\bemi\b|\/month|off on|flat ₹/i.test(l.text) && !/orders?\s*:\s*₹\s*\d+$|shipping/i.test(l.text) && l.text.length < 160);
  return lines.length ? field(lines.slice(0, 4).map((l) => l.text), "observed", "page_text", lines.slice(0, 4).map((l) => l.text)) : notShown();
}

function descriptionConflict(c: ListingCapture): QualityFlag[] {
  const title = (c.shopify?.title ?? c.title).toLowerCase();
  const colours = ["pink", "green", "blue", "red", "black", "white", "yellow", "brown", "grey", "orange", "purple", "maroon", "beige"];
  const titleColours = colours.filter((k) => new RegExp(`\\b${k}\\b`).test(title));
  if (!titleColours.length) return [];
  for (const l of linesFor(c, "material")) {
    const m = l.text.toLowerCase().match(/mix of ([a-z]+) and ([a-z]+)|in ([a-z]+) and ([a-z]+)/);
    if (!m) continue;
    const said = m.slice(1).filter(Boolean).filter((k) => colours.includes(k));
    const missing = said.filter((k) => !titleColours.includes(k));
    if (missing.length) return [{ code: "description_contradicts_title", detail: `Title says ${titleColours.join(" and ")}, but the description says "${l.text.slice(0, 100)}…".` }];
  }
  return [];
}

/**
 * A static HTML read cannot see what a page renders with JavaScript (policy
 * tabs, delivery checkers, review widgets). There, "nothing found" is not
 * "the page does not say": those fields become unknown for a person to check.
 */
const STATIC_BLIND = ["sizing", "material", "returns", "delivery", "rating", "promotions"] as const;
const STATIC_NOTE = "Read from the page's static HTML; sections it renders with JavaScript were not seen. Check in a browser.";

export function normalizeCapture(c: ListingCapture, opts: { provider?: string; category?: string } = {}): ListingObservation {
  const o = normalizeAll(c, opts);
  if (c.rendering === "static_html")
    for (const k of STATIC_BLIND) {
      const f = o.fields[k] as Field<unknown>;
      if (f.status === "not_shown") (o.fields[k] as Field<unknown>) = { ...f, status: "unknown", note: STATIC_NOTE };
    }
  return o;
}

function normalizeAll(c: ListingCapture, opts: { provider?: string; category?: string }): ListingObservation {
  const pr = price(c);
  const av = availability(c);
  const sz = sizing(c, opts.category);
  const rt = returns(c);
  const ph = photos(c);
  const ra = rating(c);
  return {
    schema: OBSERVATION_SCHEMA,
    listing_id: listingIdFor(c.url),
    url: c.url,
    host: c.host,
    captured_at: c.captured_at,
    provider: opts.provider ?? (c.shopify ? "browser-capture+shopify-json" : "browser-capture"),
    title: c.shopify?.title ?? c.jsonld[0]?.name ?? c.title,
    brand: c.shopify?.vendor ?? c.jsonld.find((j) => j.brand)?.brand ?? null,
    fields: {
      price: pr.price,
      mrp: pr.mrp,
      discount_pct: pr.discount,
      availability: av.f,
      colourways: colourways(c),
      sizing: sz.f,
      material: material(c),
      returns: rt.f,
      delivery: delivery(c),
      photos: ph.f,
      rating: ra.f,
      promotions: promotions(c),
    },
    flags: [...pr.flags, ...av.flags, ...sz.flags, ...rt.flags, ...ph.flags, ...ra.flags, ...descriptionConflict(c)],
  };
}

/** Validate the minimum shape of a capture before normalising. Returns problems, empty when fine. */
export function captureProblems(raw: unknown): string[] {
  const p: string[] = [];
  if (!raw || typeof raw !== "object") return ["capture must be an object"];
  const c = raw as Record<string, unknown>;
  if (c.schema !== "threadflo.listing-capture/v1") p.push('schema must be "threadflo.listing-capture/v1"');
  if (typeof c.url !== "string" || !/^https:\/\/[^/\s@]+\//.test(c.url)) p.push("url must be a public https link without credentials");
  if (typeof c.captured_at !== "string" || Number.isNaN(Date.parse(c.captured_at))) p.push("captured_at must be an ISO timestamp");
  if (!Array.isArray(c.jsonld)) p.push("jsonld must be a list");
  if (!c.text || typeof c.text !== "object") p.push("text must be an object");
  return p;
}
