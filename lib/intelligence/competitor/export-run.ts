/**
 * Export a competitor study as an External Intelligence run file
 * (threadflo.external-intelligence.run/v1) so it can be imported into the
 * existing review screen, deduplicated, and given a founder verdict.
 *
 * Mapping, chosen so the V1 rules stay honest:
 * - The anchor listing becomes the verified catalogue baseline. Competitor
 *   pages are NOT catalogue entries: the rules would otherwise read a peer's
 *   answer as the merchant's page answering.
 * - What a competitor page states is a seller statement: evidence_type
 *   "seller_promotion". It is shown per theme and never counted as demand.
 * - Analyst review samples are buyer evidence only as aggregates, so they are
 *   exported with an explicit stance and a note on the sample denominator.
 * - Rejected matches are imported as false positives with the reason, so the
 *   reviewer sees what discovery threw away.
 * - Every listing attempt is a retrieval; failed captures make coverage unknown.
 */
import { RUN_SCHEMA, type CatalogueEntry, type EvidenceItem, type Retrieval, type RunFile } from "@/lib/intelligence/external-research/contracts";
import { COMPARISON_THEMES, type ComparisonTheme } from "./contracts";
import type { StudyListing, StudyResult } from "./study";

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function studyToRunFile(result: StudyResult, opts: { collected_at?: string; researcher?: string } = {}): RunFile {
  const { spec, anchor } = result;
  const collected_at = opts.collected_at ?? [anchor, ...result.competitors].map((l) => l.observation?.captured_at).filter((x): x is string => !!x).sort().at(-1) ?? new Date().toISOString();
  const day = collected_at.slice(0, 10);

  const answers: CatalogueEntry["answers"] = {};
  for (const t of COMPARISON_THEMES) answers[t] = anchor.answers[t].answer;
  const catalogue_baseline: CatalogueEntry[] = [
    {
      product: clip(anchor.observation?.title ?? anchor.candidate.listing_id, 200),
      url: anchor.observation?.url,
      checked_at: anchor.observation?.captured_at ?? collected_at,
      verified: !!anchor.observation,
      answers,
      note: clip(
        COMPARISON_THEMES.filter((t) => anchor.answers[t].overridden_by)
          .map((t) => `${t}: ${anchor.answers[t].summary}`)
          .join(" · ") || "Read from the public product page.",
        500,
      ),
    },
  ];

  const retrievals: Retrieval[] = [anchor, ...result.competitors, ...result.rejected].map((l) => {
    const log = spec.collection_log.find((x) => x.listing_id === l.candidate.listing_id);
    const failed = !l.observation;
    const missing = l.observation ? Object.entries(l.observation.fields).filter(([, f]) => f.status === "unknown").map(([k]) => k) : [];
    return {
      source: "competitor_listing",
      query: clip(`${l === anchor ? "anchor" : (l.discovery?.role ?? "candidate")}: ${l.candidate.listing_id}`, 300),
      status: failed ? (l.candidate.capture_failure ? "failed" : "not_run") : "ok",
      hits_returned: failed ? null : 1,
      hits_reviewed: failed ? null : 1,
      comments_available: null,
      comments_reviewed: null,
      calls: log ? 1 : null,
      minutes: log?.seconds != null ? Math.max(1, Math.round(log.seconds / 60)) : null,
      missing_fields: missing,
      note: l.candidate.capture_failure ? clip(l.candidate.capture_failure, 500) : log?.note ? clip(log.note, 500) : undefined,
    };
  });

  const evidence: EvidenceItem[] = [];
  const add = (e: Omit<EvidenceItem, "query" | "rank" | "original_url" | "published_at" | "geography" | "collected_at"> & Partial<EvidenceItem>) =>
    evidence.push({ query: null, rank: null, original_url: null, published_at: null, geography: "India (public listing)", collected_at, ...e });

  const seller = (l: StudyListing) => l.candidate.label ?? l.observation?.brand ?? l.candidate.listing_id.split("/")[0];
  for (const l of result.competitors) {
    if (!l.observation) continue;
    for (const t of COMPARISON_THEMES) {
      const a = l.answers[t];
      if (a.answer === "unknown") continue;
      const field = fieldFor(t, l);
      const gap = anchor.answers[t].answer !== "answered" && a.answer === "answered";
      add({
        id: `${slug(l.candidate.listing_id)}-${t}`.slice(0, 120),
        source: "competitor_listing",
        // One item per theme from the same page: a fragment keeps them from being read as reposts.
        url: `${l.observation.url}#${t}`,
        author: seller(l),
        evidence_type: "seller_promotion",
        theme: t,
        stance: gap ? "supports" : "neutral",
        relevance: "relevant",
        relevance_note: clip(`${l.discovery?.role ?? "competitor"} (similarity ${l.discovery?.score ?? "?"}); ${gap ? "answers what the anchor does not" : "for comparison"}`, 500),
        paraphrase: clip(`${seller(l)} ${a.answer === "not_stated" ? "does not state" : "states"} ${t}: ${a.summary}`, 500),
        excerpt: field?.evidence[0] ? clip(field.evidence[0], 280) : null,
        collected_at: l.observation.captured_at,
      });
    }
  }

  for (const c of spec.analyst_checks.filter((x) => x.kind === "review_sample" && x.sample)) {
    for (const [theme, n] of Object.entries(c.sample!.themes)) {
      if (!n.positive && !n.negative) continue;
      add({
        id: `${slug(c.listing_id)}-reviews-${theme}`.slice(0, 120),
        source: "marketplace_reviews",
        url: c.sample!.source_url,
        author: null,
        evidence_type: "buyer_observation",
        theme,
        // Positive mentions of a theme argue against it being a purchase barrier.
        stance: n.negative > n.positive ? "supports" : "contradicts",
        relevance: "relevant",
        relevance_note: clip(`Aggregate of ${c.sample!.reviewed} reviews read out of ${c.sample!.available ?? "unknown"}; counts as one voice.`, 500),
        paraphrase: clip(`${c.observed} ${n.positive} positive and ${n.negative} negative mentions of ${theme}.`, 500),
        excerpt: null,
        collected_at: c.checked_at,
      });
    }
    retrievals.push({
      source: "marketplace_reviews",
      query: clip(`review sample: ${c.listing_id}`, 300),
      status: "ok",
      hits_returned: 1,
      hits_reviewed: 1,
      comments_available: c.sample!.available,
      comments_reviewed: c.sample!.reviewed,
      calls: null,
      minutes: null,
      missing_fields: [],
      note: clip(c.method, 500),
    });
  }

  for (const l of result.rejected)
    add({
      id: `${slug(l.candidate.listing_id)}-rejected`.slice(0, 120),
      source: "competitor_listing",
      url: l.observation?.url ?? `https://${l.candidate.listing_id}`,
      author: seller(l),
      evidence_type: "seller_promotion",
      theme: "price",
      stance: "neutral",
      relevance: "false_positive",
      relevance_note: clip(`Not a competitor: ${l.discovery?.misleading.join(" ") ?? "rejected"}`, 500),
      paraphrase: clip(`${seller(l)} looked similar (${l.candidate.why}) but was rejected by discovery.`, 500),
      excerpt: null,
    });
  for (const [i, r] of spec.rejected_matches.entries())
    add({
      id: `rejected-${i + 1}-${slug(r.label)}`.slice(0, 120),
      source: "search_discovery",
      url: r.url ?? "https://www.google.com/",
      author: null,
      evidence_type: "other",
      theme: null,
      stance: "neutral",
      relevance: "false_positive",
      relevance_note: clip(r.reason, 500),
      paraphrase: clip(`Rejected search match: ${r.label}`, 500),
      excerpt: null,
    });

  const h = spec.hypothesis;
  const notes = [
    `Decision: ${spec.decision}`,
    `Anchor ₹${result.price.anchor ?? "?"}; competitor median ₹${result.price.median ?? "?"}. ${result.competitors.length} qualifying competitors, ${result.rejected.length + spec.rejected_matches.length} rejected matches.`,
    h ? `Hypothesis (${h.theme}, unmeasured): ${h.statement} Test: ${h.test} Measure: ${h.measure}` : null,
    `Coverage: ${Math.round(result.coverage.automatic_rate * 100)}% of fields settled automatically; ${result.coverage.needs_person.length} need a person.`,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    schema: RUN_SCHEMA,
    evidence_class: "observed",
    run: {
      id: `competitor-${spec.id}-${day}`.slice(0, 120),
      collected_at,
      method: "competitor-study/v1 (browser capture + analyst checks)",
      researcher: opts.researcher ?? spec.collected_by,
      notes: clip(notes, 2000),
    },
    catalogue_baseline,
    retrievals,
    evidence,
  };
}

function fieldFor(t: ComparisonTheme, l: StudyListing) {
  const f = l.observation?.fields;
  if (!f) return null;
  return { price: f.price, delivery: f.delivery, returns: f.returns, sizing: f.sizing, material: f.material, photos: f.photos, rating: f.rating, availability: f.availability }[t];
}
