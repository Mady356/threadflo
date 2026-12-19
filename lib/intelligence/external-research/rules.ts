/**
 * Evidence rules from docs/experiments/palitu-external-intelligence.md.
 *
 * - Reposts and re-collections of the same content count once (shared URL,
 *   shared original or identical verbatim excerpt).
 * - One author repeating themselves is one voice.
 * - Buyer questions/observations are different evidence from creator claims
 *   and seller promotions; only buyers count toward the threshold.
 * - A query match is not relevance: false positives (for example a Cleveland
 *   Indians cap for "baseball caps India") are shown but never counted.
 * - A failed retrieval leaves coverage unknown; it is not "no demand".
 * - Undated buyer posts are shown but never count toward the threshold
 *   (founder decision, 11 Dec 2026): recency cannot be judged without a date.
 * - Buyer evidence published more than 24 months before the latest collection
 *   is kept as history and never counts toward an active recommendation
 *   (founder decision, 12 Dec 2026).
 * - Two independent buyer voices plus a verified catalogue gap can support
 *   proposing a test. One voice is a lead.
 * - A verified competitor gap can independently suggest a low-risk,
 *   reversible experiment (founder decision, 12 Dec 2026): the merchant page
 *   verifiably does not (fully) answer a theme and at least two independent
 *   competitors' captured pages do. This is a competitive observation, not
 *   customer demand, and is labelled as such everywhere.
 * - Commercial impact stays unmeasured until a merchant-approved test runs.
 */
import {
  BUYER_TYPES,
  type CatalogueEntry,
  type EvidenceClass,
  type EvidenceItem,
  type Retrieval,
  type StoredRun,
} from "./contracts";

export const PROPOSAL_THRESHOLD = 2;
/** Buyer evidence older than this, relative to the latest collection, is history. */
export const ACTIVE_EVIDENCE_MONTHS = 24;
/** Independent competitor pages needed for a competitive-gap experiment. */
export const COMPETITOR_GAP_THRESHOLD = 2;
/** Sources whose seller statements are captured competitor product pages. */
export const COMPETITOR_SOURCES = ["competitor_listing"];

export type ItemRef = { run: string; item: EvidenceItem };
export type Cluster = { key: string; items: ItemRef[]; authors: string[]; representative: ItemRef };
export type Voice = { key: string; clusters: Cluster[]; sources: string[] };

export type PageStatus = "gap_verified" | "answered" | "partial" | "unverified" | "unknown";
export type ThemeOutcome = "supports_test" | "competitor_gap_experiment" | "already_answered" | "lead" | "insufficient";
/** What a recommendation rests on. Measured outcomes never come from these rules. */
export type EvidenceBasis = "customer_demand" | "competitive_observation" | "none";

export type ThemeAnalysis = {
  theme: string;
  outcome: ThemeOutcome;
  headline: string;
  reasons: string[];
  rawBuyerMentions: number;
  /** Dated independent buyer voices: the only ones that count. */
  buyerVoices: Voice[];
  /** Buyer voices with no publication date on any copy: shown, not counted. */
  undatedVoices: Voice[];
  /** Dated buyer voices older than ACTIVE_EVIDENCE_MONTHS: preserved as history, not counted. */
  historicalVoices: Voice[];
  /** Independent competitors whose captured pages answer what the merchant page does not. */
  competitorGap: { sellers: string[]; items: ItemRef[] };
  basis: EvidenceBasis;
  contraryVoices: Voice[];
  creatorClaims: ItemRef[];
  sellerPromotions: ItemRef[];
  page: { status: PageStatus; entries: CatalogueEntry[] };
};

export type Coverage = {
  status: "complete" | "unknown" | "none";
  failed: Retrieval[];
  empty: Retrieval[];
  notRun: Retrieval[];
  ok: Retrieval[];
};

export type Analysis = {
  evidenceClass: EvidenceClass;
  runs: { key: string; collected_at: string; method: string; items: number }[];
  totals: { items: number; relevant: number; falsePositives: number; offTopic: number; duplicateCopies: number; buyerVoices: number };
  clusters: Cluster[];
  themes: ThemeAnalysis[];
  falsePositives: ItemRef[];
  coverage: Coverage;
  catalogue: CatalogueEntry[];
  limitations: string[];
  overall: { outcome: ThemeOutcome; theme: string | null; headline: string };
  /** Reference date for the 24-month window: the latest run's collection time. */
  asOf: string | null;
};

const normText = (s: string) => s.toLowerCase().normalize("NFKC").replace(/https?:\/\/\S+/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export function normURL(raw: string) {
  try {
    const u = new URL(raw);
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|si$|feature$|ref$|igshid$|fbclid$)/i.test(k)) u.searchParams.delete(k);
    u.hostname = u.hostname.replace(/^(www|m|old)\./, "");
    return u.toString().replace(/\/$/, "");
  } catch {
    return raw;
  }
}
const authorKey = (r: ItemRef) => (r.item.author ? `${r.item.source}:${r.item.author.toLowerCase().replace(/^@/, "")}` : null);

class UnionFind {
  parent = new Map<string, string>();
  find(x: string): string {
    if (!this.parent.has(x)) this.parent.set(x, x);
    const p = this.parent.get(x)!;
    if (p === x) return x;
    const r = this.find(p);
    this.parent.set(x, r);
    return r;
  }
  union(a: string, b: string) {
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) this.parent.set(rb < ra ? ra : rb, rb < ra ? rb : ra);
  }
}

/** Group items that are the same content: same link, same shared original, or same verbatim excerpt. */
export function clusterItems(refs: ItemRef[]): Cluster[] {
  const uf = new UnionFind();
  const idOf = (r: ItemRef) => `item:${r.run}/${r.item.id}`;
  for (const r of refs) {
    const id = idOf(r);
    uf.find(id);
    uf.union(id, `url:${normURL(r.item.url)}`);
    if (r.item.original_url) uf.union(id, `url:${normURL(r.item.original_url)}`);
    const t = r.item.excerpt ? normText(r.item.excerpt) : "";
    if (t.length >= 12) uf.union(id, `text:${t}`);
  }
  const groups = new Map<string, ItemRef[]>();
  for (const r of refs) {
    const k = uf.find(idOf(r));
    groups.set(k, [...(groups.get(k) || []), r]);
  }
  return [...groups.values()].map((items) => {
    const sorted = [...items].sort((a, b) => (a.item.published_at || "9999").localeCompare(b.item.published_at || "9999") || (a.item.rank ?? 1e9) - (b.item.rank ?? 1e9));
    return {
      key: idOf(sorted[0]),
      items: sorted,
      authors: [...new Set(sorted.map(authorKey).filter((a): a is string => !!a))],
      representative: sorted[0],
    };
  });
}

/** Clusters sharing an author are one voice. */
export function voices(clusters: Cluster[]): Voice[] {
  const uf = new UnionFind();
  for (const c of clusters) {
    uf.find(c.key);
    for (const a of c.authors) uf.union(c.key, `author:${a}`);
  }
  const groups = new Map<string, Cluster[]>();
  for (const c of clusters) {
    const k = uf.find(c.key);
    groups.set(k, [...(groups.get(k) || []), c]);
  }
  return [...groups.values()].map((cs) => ({
    key: cs[0].key,
    clusters: cs,
    sources: [...new Set(cs.flatMap((c) => c.items.map((i) => i.item.source)))].sort(),
  }));
}

export function latestCatalogue(runs: StoredRun[]): CatalogueEntry[] {
  const byProduct = new Map<string, CatalogueEntry>();
  for (const e of runs.flatMap((r) => r.catalogue_baseline)) {
    const k = (e.url ? normURL(e.url) : e.product).toLowerCase();
    const prev = byProduct.get(k);
    if (!prev || e.checked_at > prev.checked_at || (e.checked_at === prev.checked_at && e.verified && !prev.verified)) byProduct.set(k, e);
  }
  return [...byProduct.values()].sort((a, b) => a.product.localeCompare(b.product));
}

export function pageStatus(catalogue: CatalogueEntry[], theme: string): { status: PageStatus; entries: CatalogueEntry[] } {
  const entries = catalogue.filter((e) => e.answers[theme] !== undefined);
  const verified = entries.filter((e) => e.verified);
  const has = (a: string) => verified.some((e) => e.answers[theme] === a);
  const status: PageStatus = has("answered") ? "answered" : has("partial") ? "partial" : has("not_stated") ? "gap_verified" : entries.length ? "unverified" : "unknown";
  return { status, entries };
}

export function coverage(runs: StoredRun[]): Coverage {
  const all = runs.flatMap((r) => r.retrievals);
  const by = (s: string) => all.filter((r) => r.status === s);
  const failed = by("failed"), notRun = by("not_run");
  return {
    status: !all.length ? "none" : failed.length || notRun.length ? "unknown" : "complete",
    failed,
    empty: by("empty"),
    notRun,
    ok: by("ok"),
  };
}

/** A voice is dated when any copy of its content has a publication date. */
const isDated = (v: Voice) => v.clusters.some((c) => c.items.some((i) => !!i.item.published_at));
/** Latest publication date across a voice's copies. */
const latestPublished = (v: Voice) => v.clusters.flatMap((c) => c.items.map((i) => i.item.published_at)).filter((d): d is string => !!d).sort().at(-1) ?? null;
/** The earliest publication date that still counts, given the reference date. */
export function activeSince(asOf: string | null): string | null {
  if (!asOf) return null;
  const d = new Date(asOf);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCMonth(d.getUTCMonth() - ACTIVE_EVIDENCE_MONTHS);
  return d.toISOString().slice(0, 10);
}
const isActive = (since: string | null) => (v: Voice) => !since || (latestPublished(v) ?? "") >= since;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function themeAnalysis(theme: string, relevant: ItemRef[], catalogue: CatalogueEntry[], since: string | null): ThemeAnalysis {
  const inTheme = relevant.filter((r) => r.item.theme === theme);
  const buyer = inTheme.filter((r) => BUYER_TYPES.includes(r.item.evidence_type) && r.item.stance !== "contradicts");
  const contrary = inTheme.filter((r) => r.item.stance === "contradicts");
  const allVoices = voices(clusterItems(buyer));
  const datedVoices = allVoices.filter(isDated);
  const buyerVoices = datedVoices.filter(isActive(since));
  const historicalVoices = datedVoices.filter((v) => !isActive(since)(v));
  const undatedVoices = allVoices.filter((v) => !isDated(v));
  const contraryVoices = voices(clusterItems(contrary));
  const datedContrary = contraryVoices.filter(isDated).filter(isActive(since)).length;
  const competitorItems = inTheme.filter((r) => r.item.evidence_type === "seller_promotion" && r.item.stance === "supports" && COMPETITOR_SOURCES.includes(r.item.source));
  const competitorSellers = [...new Set(competitorItems.map((r) => (r.item.author ?? normURL(r.item.url).split("/")[2] ?? r.item.url).toLowerCase()))].sort();
  const page = pageStatus(catalogue, theme);
  const n = buyerVoices.length;
  const reasons: string[] = [];
  if (buyer.length > allVoices.length) reasons.push(`${plural(buyer.length, "buyer mention")} collapse to ${plural(allVoices.length, "independent voice")} after removing reposts and repeated authors.`);
  if (undatedVoices.length) reasons.push(`${plural(undatedVoices.length, "buyer voice")} ha${undatedVoices.length === 1 ? "s" : "ve"} no publication date and do${undatedVoices.length === 1 ? "es" : ""} not count toward the threshold.`);
  if (historicalVoices.length) reasons.push(`${plural(historicalVoices.length, "buyer voice")} ${historicalVoices.length === 1 ? "is" : "are"} older than ${ACTIVE_EVIDENCE_MONTHS} months (before ${since}) and kept as history.`);
  reasons.push(
    {
      gap_verified: "A verified product page does not answer this.",
      answered: "A verified product page already answers this.",
      partial: "A verified product page partly answers this.",
      unverified: "The catalogue gap is not verified: the product page check is unverified.",
      unknown: "No product page was checked for this theme.",
    }[page.status],
  );
  if (contraryVoices.length) reasons.push(`${plural(contraryVoices.length, "independent voice")} point${contraryVoices.length === 1 ? "s" : ""} the other way${datedContrary < contraryVoices.length ? ` (${datedContrary} dated)` : ""}.`);
  let outcome: ThemeOutcome;
  if (n >= PROPOSAL_THRESHOLD && page.status === "answered") outcome = "already_answered";
  else if (n >= PROPOSAL_THRESHOLD && page.status === "gap_verified" && datedContrary < n) outcome = "supports_test";
  else if (competitorSellers.length >= COMPETITOR_GAP_THRESHOLD && (page.status === "gap_verified" || page.status === "partial") && datedContrary < COMPETITOR_GAP_THRESHOLD) outcome = "competitor_gap_experiment";
  else if (n >= 1) outcome = "lead";
  else outcome = "insufficient";
  if (competitorSellers.length) reasons.push(`${plural(competitorSellers.length, "independent competitor")} answer${competitorSellers.length === 1 ? "s" : ""} this on ${competitorSellers.length === 1 ? "its" : "their"} product page (competitive observation, not customer demand).`);
  if (outcome === "competitor_gap_experiment" && n >= 1) reasons.push(`Also ${plural(n, "dated buyer voice")}: below the ${PROPOSAL_THRESHOLD}-voice demand threshold.`);
  if (outcome === "lead" && n < PROPOSAL_THRESHOLD) reasons.push(`One dated independent buyer voice is a lead; the threshold is ${PROPOSAL_THRESHOLD}.`);
  const headline = {
    supports_test: `${plural(n, "dated independent buyer voice")} and a verified page gap support proposing a test.`,
    already_answered: `Buyers ask about this, but the merchant page already answers it.`,
    competitor_gap_experiment: `${plural(competitorSellers.length, "competitor")} answer this and the merchant page ${page.status === "partial" ? "only partly does" : "does not"}: a low-risk, reversible experiment is reasonable. Not evidence of customer demand.`,
    lead: `A lead worth more evidence (${plural(n, "dated independent buyer voice")}).`,
    insufficient: undatedVoices.length ? `No dated independent buyer evidence.` : `No independent buyer evidence.`,
  }[outcome];
  return {
    theme,
    outcome,
    headline,
    reasons,
    rawBuyerMentions: buyer.length,
    buyerVoices,
    undatedVoices,
    historicalVoices,
    competitorGap: { sellers: competitorSellers, items: competitorItems },
    basis: outcome === "supports_test" || outcome === "already_answered" || outcome === "lead" ? "customer_demand" : outcome === "competitor_gap_experiment" ? "competitive_observation" : "none",
    contraryVoices,
    creatorClaims: inTheme.filter((r) => r.item.evidence_type === "creator_claim"),
    sellerPromotions: inTheme.filter((r) => r.item.evidence_type === "seller_promotion"),
    page,
  };
}

const RANK: Record<ThemeOutcome, number> = { supports_test: 0, competitor_gap_experiment: 1, already_answered: 2, lead: 3, insufficient: 4 };

export function analyse(evidenceClass: EvidenceClass, runs: StoredRun[]): Analysis {
  const refs: ItemRef[] = runs.flatMap((r) => r.evidence.map((item) => ({ run: r.run_key, item })));
  const relevant = refs.filter((r) => r.item.relevance === "relevant");
  const clusters = clusterItems(relevant);
  const catalogue = latestCatalogue(runs);
  const asOf = runs.map((r) => r.run.collected_at).filter(Boolean).sort().at(-1) ?? null;
  const since = activeSince(asOf);
  const themeNames = [...new Set([...relevant.map((r) => r.item.theme), ...catalogue.flatMap((c) => Object.keys(c.answers))].filter((t): t is string => !!t))].sort();
  const themes = themeNames.map((t) => themeAnalysis(t, relevant, catalogue, since)).sort((a, b) => RANK[a.outcome] - RANK[b.outcome] || b.buyerVoices.length - a.buyerVoices.length || a.theme.localeCompare(b.theme));
  const cov = coverage(runs);
  const counted = relevant.filter((r) => BUYER_TYPES.includes(r.item.evidence_type));
  const limitations: string[] = [];
  if (evidenceClass === "synthetic_demo") limitations.push("Synthetic demo evidence. It shows how the rules behave and is not an observation of real buyers.");
  if (cov.status === "unknown") limitations.push(`Coverage unknown: ${[...cov.failed, ...cov.notRun].map((r) => `${r.source} "${r.query}" ${r.status === "failed" ? "failed" : "was not run"}`).join("; ")}. Absence of evidence there is not evidence of absence.`);
  if (cov.status === "none") limitations.push("No retrieval log was imported, so coverage cannot be judged.");
  const undated = counted.filter((r) => !r.item.published_at).length;
  if (undated) limitations.push(`${plural(undated, "buyer item")} ha${undated === 1 ? "s" : "ve"} no publication date; undated buyer voices are shown but not counted.`);
  const historical = themes.reduce((a, t) => a + t.historicalVoices.length, 0);
  if (historical) limitations.push(`${plural(historical, "buyer voice")} older than ${ACTIVE_EVIDENCE_MONTHS} months (before ${since}) ${historical === 1 ? "is" : "are"} kept as history and not counted.`);
  if (themes.some((t) => t.outcome === "competitor_gap_experiment")) limitations.push("Competitive-gap suggestions rest on competitors' pages, not on customer demand; they justify only a low-risk, reversible experiment.");
  const located = counted.filter((r) => r.item.geography).length;
  limitations.push(located ? `Explicit geographic context on ${located} of ${counted.length} buyer items; audience location is otherwise unknown.` : "No buyer item states its location; audience location is unknown.");
  limitations.push("Results are a ranked convenience sample: they support discovery, not prevalence or predicted sales.");
  limitations.push("Commercial impact is unmeasured until a merchant-approved test runs.");
  const best = themes[0];
  const overall = !best || best.outcome === "insufficient"
    ? { outcome: "insufficient" as const, theme: null, headline: cov.status === "unknown" ? "Too little evidence to decide, and coverage is unknown." : "Too little evidence to decide." }
    : { outcome: best.outcome, theme: best.theme, headline: `${best.theme.replaceAll("_", " ")}: ${best.headline}` };
  return {
    evidenceClass,
    runs: runs.map((r) => ({ key: r.run_key, collected_at: r.run.collected_at, method: r.run.method, items: r.evidence.length })),
    totals: {
      items: refs.length,
      relevant: relevant.length,
      falsePositives: refs.filter((r) => r.item.relevance === "false_positive").length,
      offTopic: refs.filter((r) => r.item.relevance === "off_topic").length,
      duplicateCopies: relevant.length - clusters.length,
      buyerVoices: voices(clusterItems(counted.filter((r) => r.item.stance !== "contradicts"))).filter(isDated).filter(isActive(since)).length,
    },
    clusters,
    themes,
    falsePositives: refs.filter((r) => r.item.relevance !== "relevant"),
    coverage: cov,
    catalogue,
    limitations,
    overall,
    asOf,
  };
}

export type SourceRow = {
  source: string;
  retrievals: number;
  failed: number;
  hitsReturned: number | null;
  hitsReviewed: number | null;
  commentsAvailable: number | null;
  commentsReviewed: number | null;
  relevantItems: number;
  falsePositives: number;
  buyerVoices: number;
  uniqueVoices: number;
  uniqueThemes: string[];
  missingFields: string[];
  calls: number | null;
  minutes: number | null;
};

/** Null when no retrieval recorded the figure; otherwise the sum of the recorded ones. */
const sumOrNull = (xs: (number | null)[]) => (xs.every((x) => x === null) ? null : xs.reduce<number>((a, b) => a + (b ?? 0), 0));

/** Per-source yield with denominators, for "which source is worth checking again for this decision?" */
export function compareSources(runs: StoredRun[]): SourceRow[] {
  const refs: ItemRef[] = runs.flatMap((r) => r.evidence.map((item) => ({ run: r.run_key, item })));
  const retrievals = runs.flatMap((r) => r.retrievals);
  const buyer = refs.filter((r) => r.item.relevance === "relevant" && BUYER_TYPES.includes(r.item.evidence_type) && r.item.stance !== "contradicts");
  const allVoices = voices(clusterItems(buyer)).filter(isDated);
  const voiceTheme = (v: Voice) => new Set(v.clusters.flatMap((c) => c.items.map((i) => i.item.theme)).filter((t): t is string => !!t));
  const sources = [...new Set([...retrievals.map((r) => r.source), ...refs.map((r) => r.item.source)])].sort();
  return sources.map((source) => {
    const rs = retrievals.filter((r) => r.source === source);
    const mine = allVoices.filter((v) => v.sources.includes(source));
    const otherThemes = new Set(allVoices.filter((v) => v.sources.some((s) => s !== source)).flatMap((v) => [...voiceTheme(v)]));
    return {
      source,
      retrievals: rs.length,
      failed: rs.filter((r) => r.status === "failed").length,
      hitsReturned: sumOrNull(rs.map((r) => r.hits_returned)),
      hitsReviewed: sumOrNull(rs.map((r) => r.hits_reviewed)),
      commentsAvailable: sumOrNull(rs.map((r) => r.comments_available)),
      commentsReviewed: sumOrNull(rs.map((r) => r.comments_reviewed)),
      relevantItems: refs.filter((r) => r.item.source === source && r.item.relevance === "relevant").length,
      falsePositives: refs.filter((r) => r.item.source === source && r.item.relevance !== "relevant").length,
      buyerVoices: mine.length,
      uniqueVoices: mine.filter((v) => v.sources.length === 1).length,
      uniqueThemes: [...new Set(mine.flatMap((v) => [...voiceTheme(v)]))].filter((t) => !otherThemes.has(t)).sort(),
      missingFields: [...new Set(rs.flatMap((r) => r.missing_fields))].sort(),
      calls: sumOrNull(rs.map((r) => r.calls)),
      minutes: sumOrNull(rs.map((r) => r.minutes)),
    };
  });
}
