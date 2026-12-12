/**
 * Run a competitor study: normalise every capture, score every candidate,
 * apply analyst checks, and derive a comparison an operator can review.
 *
 * Three layers stay separate in the result:
 * - `observations` and `matrix`: what the listings showed (facts);
 * - `opportunities`: rule-derived gaps, phrased as hypotheses;
 * - nothing here claims a business outcome. That needs a merchant test.
 */
import type { AnalystCheck, ComparisonTheme, DiscoveryResult, FieldStatus, ListingCapture, ListingObservation, StudyCandidate, StudySpec } from "./contracts";
import { COMPARISON_THEMES, FIELD_STATUSES } from "./contracts";
import { scoreCandidate } from "./discovery";
import { normalizeCapture } from "./normalize";

export type PageAnswer = "answered" | "partial" | "not_stated" | "unknown";

export type StudyListing = {
  candidate: StudyCandidate;
  observation: ListingObservation | null;
  discovery: DiscoveryResult | null;
  answers: Record<ComparisonTheme, { answer: PageAnswer; summary: string; overridden_by?: string }>;
};

export type ThemePosition = {
  theme: ComparisonTheme;
  anchor: PageAnswer;
  peers_answering: number;
  peers_known: number;
  position: "anchor_gap" | "anchor_advantage" | "parity" | "unknown";
};

export type Opportunity = { theme: ComparisonTheme; kind: "peer_gap" | "price_premium" | "price_discount" | "quality_flag"; statement: string; basis: string[]; status: "hypothesis" };

export type StudyResult = {
  spec: StudySpec;
  anchor: StudyListing;
  competitors: StudyListing[];
  rejected: StudyListing[];
  coverage: {
    listings_attempted: number;
    listings_captured: number;
    fields: number;
    by_status: Record<FieldStatus, number>;
    automatic_rate: number;
    needs_person: { listing_id: string; field: string; status: FieldStatus; note?: string }[];
  };
  price: { anchor: number | null; peers: number[]; median: number | null; anchor_vs_median: number | null };
  themes: ThemePosition[];
  opportunities: Opportunity[];
  timing: { capture_seconds: number; attempts: number; failures: number };
};

export type CaptureLoader = (path: string) => ListingCapture;

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** What a listing answers a shopper, per theme. Deterministic and conservative. */
export function themeAnswers(o: ListingObservation | null): StudyListing["answers"] {
  const out = {} as StudyListing["answers"];
  const set = (t: ComparisonTheme, answer: PageAnswer, summary: string) => (out[t] = { answer, summary });
  if (!o) {
    for (const t of COMPARISON_THEMES) set(t, "unknown", "Not captured");
    return out;
  }
  const f = o.fields;
  const st = (s: FieldStatus): PageAnswer => (s === "observed" || s === "observed_collapsed" ? "answered" : s === "not_shown" ? "not_stated" : s === "unknown" ? "unknown" : "partial");

  set("price", f.price.value != null ? "answered" : "unknown", f.price.value != null ? `₹${f.price.value}${f.mrp.value && f.mrp.value > (f.price.value ?? 0) ? ` (MRP ₹${f.mrp.value}, ${f.discount_pct.value ?? 0}% off)` : ""}` : "—");

  const d = f.delivery.value;
  if (!d) set("delivery", st(f.delivery.status), "Nothing on the page");
  else set("delivery", d.promise ? "answered" : "partial", [d.promise ?? d.dispatch, d.free_above === 0 ? "free shipping" : d.free_above ? `free above ₹${d.free_above}` : null, d.cod === "yes" ? "COD" : null].filter(Boolean).join("; "));

  const r = f.returns.value;
  if (!r) set("returns", st(f.returns.status), "Nothing on the page");
  else {
    const text = r.returns === "none" ? `No returns${r.exchange === "allowed" ? ", exchange only" : ""}` : r.returns === "allowed" ? `${r.days ?? "?"}-day returns` : r.exchange === "allowed" ? `Exchange ${r.exchange_days ?? "?"} days` : "Mentioned without terms";
    set("returns", f.returns.status === "conflicting" ? "partial" : r.returns === "unknown" && r.exchange === "unknown" ? "partial" : st(f.returns.status), `${text}${f.returns.status === "conflicting" ? " (page contradicts itself)" : ""}`);
  }

  const s = f.sizing.value;
  if (!s) set("sizing", st(f.sizing.status), "Nothing on the page");
  else {
    const bits = [s.measurements.length ? s.measurements.slice(0, 3).map((m) => `${m.label} ${m.value}${m.max ? `–${m.max}` : ""} ${m.unit}`).join(", ") : null, s.model_reference ? "model reference" : null, s.size_chart === "with_measurements" ? "size chart" : s.size_chart === "present_unverified" ? "size chart link (unverified)" : null, s.fit_words.length ? s.fit_words.join(", ") : null].filter(Boolean);
    const implausible = o.flags.some((x) => x.code === "implausible_measurement");
    set("sizing", implausible && st(f.sizing.status) === "answered" ? "partial" : st(f.sizing.status), `${bits.join("; ") || "No measurements"}${implausible ? " (implausible unit)" : ""}`);
  }

  const m = f.material.value;
  set("material", !m ? st(f.material.status) : /%|gsm|\d+ count/i.test(m.text) || m.gsm ? "answered" : "partial", m ? `${m.text}${m.gsm && !/gsm/i.test(m.text) ? `, ${m.gsm} GSM` : ""}` : "Nothing on the page");

  const p = f.photos.value;
  set("photos", !p ? "unknown" : p.count >= 5 && !p.generated_filenames ? "answered" : "partial", p ? `${p.count} images${p.generated_filenames ? `, ${p.generated_filenames} with generator file names` : ""}` : "Not counted");

  const rt = f.rating.value;
  set("rating", !rt ? "unknown" : (rt.count ?? 0) >= 10 && f.rating.status === "observed" ? "answered" : (rt.count ?? 0) > 0 ? "partial" : "not_stated", rt ? `${rt.value ?? "?"}★ from ${rt.count ?? "?"}` : "Not found");

  const a = f.availability.value;
  set("availability", a ? "answered" : "unknown", a ? `${a.available}/${a.total} variants available` : "Not structured");
  return out;
}

function applyOverrides(l: StudyListing, checks: AnalystCheck[]) {
  for (const c of checks) {
    if (c.listing_id !== l.candidate.listing_id || !c.override) continue;
    l.answers[c.override.theme] = { answer: c.override.answer, summary: `${l.answers[c.override.theme].summary} → ${c.override.reason}`, overridden_by: `${c.kind} ${c.checked_at}` };
  }
}

export function runStudy(spec: StudySpec, load: CaptureLoader): StudyResult {
  const build = (c: StudyCandidate, isAnchor: boolean): StudyListing => {
    let observation: ListingObservation | null = null;
    if (c.capture) observation = normalizeCapture(load(c.capture), { provider: "browser-capture", category: spec.category });
    const l: StudyListing = {
      candidate: c,
      observation,
      discovery: isAnchor ? null : scoreCandidate(c.listing_id, spec.anchor.descriptor, c.descriptor),
      answers: themeAnswers(observation),
    };
    applyOverrides(l, spec.analyst_checks);
    return l;
  };
  const anchor = build(spec.anchor, true);
  const all = spec.candidates.map((c) => build(c, false));
  const competitors = all.filter((l) => l.discovery!.qualifies);
  const rejected = all.filter((l) => !l.discovery!.qualifies);

  const captured = [anchor, ...all].filter((l) => l.observation);
  const by_status = Object.fromEntries(FIELD_STATUSES.map((s) => [s, 0])) as Record<FieldStatus, number>;
  const needs_person: StudyResult["coverage"]["needs_person"] = [];
  for (const l of captured)
    for (const [k, f] of Object.entries(l.observation!.fields)) {
      by_status[f.status]++;
      if (f.status !== "observed" && f.status !== "observed_collapsed" && f.status !== "not_shown") needs_person.push({ listing_id: l.candidate.listing_id, field: k, status: f.status, note: f.note });
    }
  const fields = Object.values(by_status).reduce((a, b) => a + b, 0);

  const peerPrices = competitors.map((l) => l.observation?.fields.price.value ?? l.candidate.descriptor.price).filter((x): x is number => x != null);
  const anchorPrice = anchor.observation?.fields.price.value ?? null;
  const med = median(peerPrices);

  const themes: ThemePosition[] = COMPARISON_THEMES.map((t) => {
    const known = competitors.filter((c) => c.answers[t].answer !== "unknown");
    const answering = known.filter((c) => c.answers[t].answer === "answered").length;
    const a = anchor.answers[t].answer;
    const position: ThemePosition["position"] =
      a === "unknown" || !known.length ? "unknown" : a !== "answered" && answering * 2 >= known.length && answering >= Math.min(2, known.length) && known.length >= 2 ? "anchor_gap" : a === "answered" && answering * 2 < known.length ? "anchor_advantage" : "parity";
    return { theme: t, anchor: a, peers_answering: answering, peers_known: known.length, position };
  });

  const name = (l: StudyListing) => l.candidate.label ?? l.observation?.brand ?? l.candidate.listing_id.split("/")[0];
  const opportunities: Opportunity[] = [];
  for (const t of themes.filter((x) => x.position === "anchor_gap" && x.theme !== "price")) {
    const peers = competitors.filter((c) => c.answers[t.theme].answer === "answered");
    opportunities.push({
      theme: t.theme,
      kind: "peer_gap",
      statement: `${t.peers_answering} of ${t.peers_known} competitors answer ${t.theme} on the page; the anchor ${t.anchor === "partial" ? "only partly does" : "does not"}.`,
      basis: [`Anchor: ${anchor.answers[t.theme].summary}`, ...peers.map((p) => `${name(p)}: ${p.answers[t.theme].summary}`)],
      status: "hypothesis",
    });
  }
  if (anchorPrice && med) {
    const r = anchorPrice / med;
    if (r >= 1.5 || r <= 0.67)
      opportunities.push({
        theme: "price",
        kind: r >= 1.5 ? "price_premium" : "price_discount",
        statement: `The anchor costs ${Math.round(r * 100)}% of the competitor median (₹${anchorPrice} vs ₹${med}). ${r >= 1.5 ? "The page has to justify the premium; check what it says that peers do not." : "The anchor undercuts peers; check whether the page signals why."}`,
        basis: competitors.map((c) => `${name(c)}: ₹${c.observation?.fields.price.value ?? c.candidate.descriptor.price}`),
        status: "hypothesis",
      });
  }
  for (const f of anchor.observation?.flags ?? [])
    opportunities.push({ theme: f.code === "generated_image_filenames" ? "photos" : f.code === "compare_at_below_price" ? "price" : f.code === "site_policy_contradicts_product" ? "returns" : "sizing", kind: "quality_flag", statement: f.detail, basis: [anchor.candidate.listing_id], status: "hypothesis" });

  return {
    spec,
    anchor,
    competitors,
    rejected,
    coverage: {
      listings_attempted: 1 + spec.candidates.length,
      listings_captured: captured.length,
      fields,
      by_status,
      automatic_rate: fields ? Math.round(((by_status.observed + by_status.observed_collapsed + by_status.not_shown) / fields) * 100) / 100 : 0,
      needs_person,
    },
    price: { anchor: anchorPrice, peers: peerPrices, median: med, anchor_vs_median: anchorPrice && med ? Math.round((anchorPrice / med) * 100) / 100 : null },
    themes,
    opportunities,
    timing: {
      capture_seconds: spec.collection_log.reduce((a, l) => a + (l.seconds ?? 0), 0),
      attempts: spec.collection_log.length,
      failures: spec.collection_log.filter((l) => l.status === "failed").length,
    },
  };
}
