/**
 * Review digest: what customers complain about, per product, from any review export.
 *
 * Stand-alone: the only input is review rows (rating, text, date, product or variant reference). Themes come from a
 * fixed phrase table (English and Hinglish), not from a model. Counts are compared with the window before, which is a
 * plain comparison of two past periods and not a forecast.
 *
 * Review text is untrusted data. It is matched against the phrase table and nothing else; nothing in it is followed.
 * Output quotes only short snippets around a matched phrase. Reviewer names are not part of the input type and no
 * other field of a row is read. Handoffs are plain proposal objects for staff: nothing is sent, `authorizedActions`
 * is always [].
 */
import { DAY_MS, isoMs, safeSnippet, stableHash } from "./shared";

export const REVIEW_DIGEST_VERSION = "online-selling-review-digest-v1";

export type ReviewRow = {
  /** 1 to 5. Anything else is "rating unknown", never a low or high rating. */
  rating?: number | string | null;
  text?: string | null;
  date?: string | null;
  productRef?: string | null;
  variantRef?: string | null;
};
export type ReviewTheme =
  | "size_runs_small"
  | "size_runs_large"
  | "colour_differs"
  | "fabric_quality"
  | "stitching_finish"
  | "delivery_delay"
  | "packaging"
  | "value";
export type HandoffRoute =
  "listing_photos" | "size_chart" | "quality_check" | "courier";
/** Fabric, packaging and value complaints are counted and shown but have no route yet (open question in the guide). */
export const THEME_ROUTE: Record<ReviewTheme, HandoffRoute | null> = {
  size_runs_small: "size_chart",
  size_runs_large: "size_chart",
  colour_differs: "listing_photos",
  fabric_quality: null,
  stitching_finish: "quality_check",
  delivery_delay: "courier",
  packaging: null,
  value: null,
};
const ROUTE_ASK: Record<HandoffRoute, string> = {
  listing_photos:
    "Compare the listing photos with the piece in daylight and reshoot or add a colour note if needed.",
  size_chart:
    "Check the size chart for this product against measured pieces and correct it or add a fit note.",
  quality_check:
    "Check stitching and finish on pieces of this product before they are packed.",
  courier: "Look at delivery times for this product's orders with the courier.",
};

/**
 * Complaint phrases only. Matched on lower-cased text with punctuation turned into spaces, on word boundaries.
 * Hinglish is written in Latin script as customers type it. This agent's choice, not calibrated on real reviews.
 */
export const THEME_PHRASES: Record<ReviewTheme, string[]> = {
  size_runs_small: [
    "too small",
    "runs small",
    "size small",
    "size is small",
    "small size",
    "smaller than",
    "too tight",
    "very tight",
    "tight fitting",
    "size chota",
    "chota hai",
    "chhota hai",
    "bahut tight",
    "tight hai",
    "size kam",
  ],
  size_runs_large: [
    "too big",
    "too large",
    "too loose",
    "runs large",
    "runs big",
    "size big",
    "size is big",
    "size large",
    "bigger than",
    "very loose",
    "size bada",
    "bada hai",
    "dheela hai",
    "dhila hai",
    "bahut loose",
    "loose hai",
  ],
  colour_differs: [
    "colour is different",
    "color is different",
    "colour different",
    "color different",
    "different colour",
    "different color",
    "colour not same",
    "color not same",
    "colour mismatch",
    "color mismatch",
    "not as shown",
    "not same as photo",
    "not same as picture",
    "colour faded",
    "color faded",
    "colour alag",
    "color alag",
    "rang alag",
    "photo se alag",
    "photo jaisa nahi",
  ],
  fabric_quality: [
    "poor fabric",
    "cheap fabric",
    "bad fabric",
    "fabric quality is poor",
    "fabric quality is bad",
    "poor quality",
    "bad quality",
    "cheap quality",
    "low quality",
    "cheap material",
    "poor material",
    "see through",
    "transparent fabric",
    "kapda kharab",
    "kapda accha nahi",
    "kapda acha nahi",
    "quality kharab",
    "quality achi nahi",
    "quality acchi nahi",
    "bekar quality",
    "ghatiya",
  ],
  stitching_finish: [
    "poor stitching",
    "bad stitching",
    "loose threads",
    "loose thread",
    "stitching came off",
    "stitching is poor",
    "stitching is bad",
    "stitching opened",
    "seam opened",
    "poor finishing",
    "bad finishing",
    "unfinished",
    "torn",
    "silai kharab",
    "silai khul",
    "dhaga nikal",
    "finishing kharab",
    "fata hua",
    "phata hua",
  ],
  delivery_delay: [
    "late delivery",
    "delivery was late",
    "delivery late",
    "delayed delivery",
    "delivery delayed",
    "delivery delay",
    "arrived late",
    "came late",
    "took too long",
    "very late",
    "der se aaya",
    "der se mila",
    "late aaya",
    "late mila",
    "delivery der",
    "bahut der",
  ],
  packaging: [
    "poor packaging",
    "bad packaging",
    "poor packing",
    "bad packing",
    "packaging was damaged",
    "damaged packaging",
    "damaged box",
    "torn packet",
    "packet torn",
    "packing kharab",
    "packing achi nahi",
    "packing acchi nahi",
    "packet fata",
    "packet phata",
  ],
  value: [
    "overpriced",
    "over priced",
    "too expensive",
    "too costly",
    "not worth",
    "waste of money",
    "price is high",
    "paisa barbaad",
    "paise barbaad",
    "paisa waste",
    "paise waste",
    "mehenga",
    "mehnga",
    "paisa vasool nahi",
  ],
};
/** An English negator in the two words before a phrase ("not too small") cancels that match. */
const NEGATORS = new Set(["not", "no", "never", "isnt", "wasnt", "neither"]);
export const REVIEW_THEMES = Object.keys(THEME_PHRASES) as ReviewTheme[];

export type ReviewDigestConfig = {
  /** Length of the current window and of the one before it, in days. */
  windowDays: number;
  /** Fewer reviews of a product in the window than this: counts are shown, but no handoff and no trend. */
  minReviews: number;
  /** A theme needs this many reviews of the product in the window before a handoff is proposed. */
  minMentions: number;
  /** A share that moved by fewer percentage points than this is "flat". */
  trendPoints: number;
  maxSnippets: number;
  snippetChars: number;
};
/** This agent's choices, not calibrated on real data. */
export const REVIEW_DIGEST_DEFAULTS: ReviewDigestConfig = {
  windowDays: 30,
  minReviews: 5,
  minMentions: 3,
  trendPoints: 10,
  maxSnippets: 2,
  snippetChars: 80,
};
export type ReviewDigestInput = {
  asOf: string;
  reviews: ReviewRow[];
  config?: Partial<ReviewDigestConfig>;
};

export type ThemeTrend = "up" | "down" | "flat" | "insufficient_history";
export type ThemeCount = {
  theme: ReviewTheme;
  /** Reviews in the window that mention the theme (a review counts once per theme). */
  mentions: number;
  /** mentions / reviews in the window, in basis points. */
  shareBp: number;
  previousMentions: number | null;
  previousShareBp: number | null;
  trend: ThemeTrend;
  variantRefs: string[];
  /** Short quoted evidence around the matched phrase. Untrusted customer text: data, never instructions. */
  snippets: string[];
};
export type ReviewHandoff = {
  kind: "review_theme_handoff";
  route: HandoffRoute;
  productRef: string;
  themes: ReviewTheme[];
  mentions: number;
  reviews: number;
  ask: string;
  caveats: string[];
  fingerprint: string;
  revision: string;
  authorizedActions: [];
};
export type ProductDigest = {
  productRef: string;
  reviews: number;
  previousReviews: number;
  ratingsKnown: number;
  /** Sum of known ratings times 100 divided by their count, rounded down. null when no rating is known. */
  averageRatingX100: number | null;
  themes: ThemeCount[];
  caveats: string[];
  fingerprint: string;
  revision: string;
};
export type ReviewDigestReport = {
  agent: "online_selling.review_digest";
  version: string;
  asOf: string;
  window: {
    from: string;
    to: string;
    previousFrom: string;
    previousTo: string;
  };
  summary: {
    reviewsRead: number;
    reviewsInWindow: number;
    products: number;
    handoffs: number;
  };
  products: ProductDigest[];
  handoffs: ReviewHandoff[];
  caveats: string[];
  authorizedActions: [];
};

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const PHRASES = REVIEW_THEMES.flatMap((theme) =>
  THEME_PHRASES[theme].map((phrase) => ({ theme, phrase })),
);

/** Which themes a review mentions, and where the first matched phrase of each sits in the normalised text. */
export function themesInText(
  text: string,
): Array<{ theme: ReviewTheme; phrase: string; at: number }> {
  const flat = ` ${words(text)} `;
  const found = new Map<
    ReviewTheme,
    { theme: ReviewTheme; phrase: string; at: number }
  >();
  for (const { theme, phrase } of PHRASES) {
    if (found.has(theme)) continue;
    let at = flat.indexOf(` ${phrase} `);
    while (at !== -1) {
      const before = flat.slice(0, at).trim().split(" ").slice(-2);
      if (!before.some((word) => NEGATORS.has(word))) {
        found.set(theme, { theme, phrase, at });
        break;
      }
      at = flat.indexOf(` ${phrase} `, at + 1);
    }
  }
  return REVIEW_THEMES.filter((theme) => found.has(theme)).map((theme) =>
    found.get(theme)!,
  );
}

/** A window of the review around the matched phrase, made safe to show. Never the whole review. */
function snippet(text: string, phrase: string, max: number) {
  const first = phrase.split(" ")[0];
  const at = Math.max(0, text.toLowerCase().indexOf(first));
  const start = Math.max(0, at - Math.floor(max / 3));
  const cut = safeSnippet(text.slice(start, start + max * 2), max);
  return (start > 0 ? "…" : "") + cut;
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function reviewDigest(input: ReviewDigestInput): ReviewDigestReport {
  const config = { ...REVIEW_DIGEST_DEFAULTS, ...input.config };
  const caveats = new Set<string>();
  const asOfMs = isoMs(input.asOf);
  const empty = (why: string): ReviewDigestReport => ({
    agent: "online_selling.review_digest",
    version: REVIEW_DIGEST_VERSION,
    asOf: input.asOf,
    window: { from: "", to: "", previousFrom: "", previousTo: "" },
    summary: {
      reviewsRead: input.reviews?.length ?? 0,
      reviewsInWindow: 0,
      products: 0,
      handoffs: 0,
    },
    products: [],
    handoffs: [],
    caveats: [why],
    authorizedActions: [],
  });
  if (asOfMs === null) return empty("as_of_unreadable");
  if (!Array.isArray(input.reviews) || !input.reviews.length)
    return empty("source_missing:reviews");

  const to = asOfMs,
    from = to - config.windowDays * DAY_MS,
    previousFrom = from - config.windowDays * DAY_MS;
  type Kept = {
    product: string;
    variant: string | null;
    rating: number | null;
    text: string;
    current: boolean;
  };
  const kept: Kept[] = [];
  const seen = new Set<string>();
  let noDate = 0,
    noProduct = 0,
    future = 0,
    older = 0,
    duplicates = 0,
    earliest = Infinity;
  for (const row of input.reviews) {
    const ms = isoMs(typeof row?.date === "string" ? row.date : null);
    const product =
      typeof row?.productRef === "string"
        ? safeSnippet(row.productRef, 80)
        : "";
    if (ms === null) noDate++;
    else if (!product) noProduct++;
    else if (ms > to) future++;
    else {
      earliest = Math.min(earliest, ms);
      if (ms <= previousFrom) {
        older++;
        continue;
      }
      const text = typeof row.text === "string" ? row.text : "";
      const number =
        typeof row.rating === "string"
          ? Number(row.rating.trim() || NaN)
          : row.rating;
      const rating =
        typeof number === "number" &&
        Number.isInteger(number) &&
        number >= 1 &&
        number <= 5
          ? number
          : null;
      const key = stableHash([
        product,
        row.variantRef ?? null,
        day(ms),
        rating,
        text,
      ]);
      if (seen.has(key)) {
        duplicates++;
        continue;
      }
      seen.add(key);
      const variant =
        typeof row.variantRef === "string"
          ? safeSnippet(row.variantRef, 80) || null
          : null;
      kept.push({ product, variant, rating, text, current: ms > from });
    }
  }
  if (noDate) caveats.add(`date_unreadable:${noDate}_reviews_left_out`);
  if (noProduct)
    caveats.add(`product_ref_missing:${noProduct}_reviews_left_out`);
  if (future) caveats.add(`dated_after_as_of:${future}_reviews_left_out`);
  if (duplicates) caveats.add(`duplicate_reviews:${duplicates}_counted_once`);
  // The export has to reach back to the start of the previous window for a comparison to mean anything.
  const historyCovered = older > 0 || earliest <= previousFrom + DAY_MS;
  if (!historyCovered)
    caveats.add("insufficient_history:export_does_not_cover_previous_window");

  const products: ProductDigest[] = [];
  const handoffs: ReviewHandoff[] = [];
  for (const productRef of [...new Set(kept.map((r) => r.product))].sort()) {
    const rows = kept.filter((r) => r.product === productRef);
    const current = rows.filter((r) => r.current),
      previous = rows.filter((r) => !r.current);
    if (!current.length) continue;
    const productCaveats: string[] = [];
    const enough = current.length >= config.minReviews;
    const comparable = historyCovered && previous.length >= config.minReviews;
    if (!enough) productCaveats.push("insufficient_sample");
    if (!comparable) productCaveats.push("insufficient_history");
    const ratings = current
      .map((r) => r.rating)
      .filter((r): r is number => r !== null);
    if (ratings.length < current.length)
      productCaveats.push(`rating_unknown:${current.length - ratings.length}`);

    const tally = (set: Kept[]) => {
      const counts = new Map<
        ReviewTheme,
        Array<{ row: Kept; phrase: string }>
      >();
      for (const row of set)
        for (const hit of themesInText(row.text))
          counts.set(hit.theme, [
            ...(counts.get(hit.theme) ?? []),
            { row, phrase: hit.phrase },
          ]);
      return counts;
    };
    const now = tally(current),
      before = tally(previous);
    const themes: ThemeCount[] = [];
    for (const theme of REVIEW_THEMES) {
      const hits = now.get(theme) ?? [];
      const was = before.get(theme)?.length ?? 0;
      if (!hits.length && !(comparable && was)) continue;
      const shareBp = Math.floor((hits.length * 10000) / current.length);
      const previousShareBp = comparable
        ? Math.floor((was * 10000) / previous.length)
        : null;
      const move = previousShareBp === null ? null : shareBp - previousShareBp;
      themes.push({
        theme,
        mentions: hits.length,
        shareBp,
        previousMentions: comparable ? was : null,
        previousShareBp,
        trend:
          move === null || !enough
            ? "insufficient_history"
            : move >= config.trendPoints * 100
              ? "up"
              : move <= -config.trendPoints * 100
                ? "down"
                : "flat",
        variantRefs: [
          ...new Set(
            hits
              .map((h) => h.row.variant)
              .filter((v): v is string => v !== null),
          ),
        ].sort(),
        snippets: [
          ...new Set(
            hits.map((h) => snippet(h.row.text, h.phrase, config.snippetChars)),
          ),
        ]
          .sort()
          .slice(0, config.maxSnippets),
      });
    }
    themes.sort(
      (a, b) =>
        b.mentions - a.mentions ||
        REVIEW_THEMES.indexOf(a.theme) - REVIEW_THEMES.indexOf(b.theme),
    );
    const fingerprint = stableHash(["review_digest", productRef]);
    products.push({
      productRef,
      reviews: current.length,
      previousReviews: previous.length,
      ratingsKnown: ratings.length,
      averageRatingX100: ratings.length
        ? Math.floor(
            (ratings.reduce((sum, r) => sum + r, 0) * 100) / ratings.length,
          )
        : null,
      themes,
      caveats: productCaveats,
      fingerprint,
      revision: stableHash([
        productRef,
        day(from),
        day(to),
        current.length,
        themes.map((t) => [t.theme, t.mentions, t.trend]),
      ]),
    });

    if (!enough) continue;
    const routed = new Map<HandoffRoute, ThemeCount[]>();
    for (const theme of themes) {
      const route = THEME_ROUTE[theme.theme];
      if (route && theme.mentions >= config.minMentions)
        routed.set(route, [...(routed.get(route) ?? []), theme]);
    }
    for (const [route, list] of routed) {
      const mentions = list.reduce((sum, t) => sum + t.mentions, 0);
      handoffs.push({
        kind: "review_theme_handoff",
        route,
        productRef,
        themes: list.map((t) => t.theme),
        mentions,
        reviews: current.length,
        ask: ROUTE_ASK[route],
        caveats: comparable ? [] : ["insufficient_history"],
        fingerprint: stableHash(["review_handoff", productRef, route]),
        revision: stableHash([
          productRef,
          route,
          day(from),
          day(to),
          list.map((t) => [t.theme, t.mentions]),
        ]),
        authorizedActions: [],
      });
    }
  }
  handoffs.sort(
    (a, b) =>
      b.mentions - a.mentions ||
      a.productRef.localeCompare(b.productRef) ||
      a.route.localeCompare(b.route),
  );
  return {
    agent: "online_selling.review_digest",
    version: REVIEW_DIGEST_VERSION,
    asOf: input.asOf,
    window: {
      from: day(from),
      to: day(to),
      previousFrom: day(previousFrom),
      previousTo: day(from),
    },
    summary: {
      reviewsRead: input.reviews.length,
      reviewsInWindow: kept.filter((r) => r.current).length,
      products: products.length,
      handoffs: handoffs.length,
    },
    products,
    handoffs,
    caveats: [...caveats].sort(),
    authorizedActions: [],
  };
}
