/**
 * Deterministic first-pass triage for Monid social search results (PR #93).
 *
 * It sorts provider rows into three labels before a researcher reviews them:
 *   support              could support a merchant observation now
 *   needs_more_evidence  on topic, but cannot carry an observation alone
 *   discard              must not be counted (false positive, off topic, copy, seller, repeated voice)
 *
 * This is a reference baseline for the labelled set in
 * fixtures/external-intelligence-eval/. It never calls a provider and it is not
 * a substitute for researcher review: output feeds a draft run file only.
 */

export const LABELS = ["support", "needs_more_evidence", "discard"];
const DAY = 86_400_000;

const pick = (o, keys) => {
  for (const k of keys) if (o?.[k] != null && o[k] !== "") return o[k];
  return null;
};

/** ISO strings, epoch seconds and epoch milliseconds. Null when missing or unparseable. */
export function parseWhen(value) {
  if (value == null || value === "") return null;
  let ms;
  if (typeof value === "number" || /^\d+$/.test(String(value))) {
    const n = Number(value);
    ms = n > 1e12 ? n : n * 1000;
  } else ms = Date.parse(String(value));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function findRows(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return [];
  for (const key of ["posts", "videos", "results", "items", "data"]) if (data[key] !== undefined) return findRows(data[key]);
  return [];
}

/** Flatten one sampleSocialSearch result into normalised rows (nested comments included). */
export function normaliseRun(result) {
  const out = [];
  const visit = (row, kind, parent, rank) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) return;
    const title = pick(row, ["title"]);
    const body = pick(row, ["text", "selftext", "body", "description", "desc", "caption"]);
    const permalink = pick(row, ["permalink"]);
    const link = pick(row, ["url", "link", "webVideoUrl"]);
    out.push({
      id: String(pick(row, ["id"]) ?? `${result.runId}:${out.length}`),
      platform: result.platform,
      query: result.query ?? null,
      rank,
      kind,
      parent_id: parent?.id ?? null,
      title: typeof title === "string" ? title : null,
      text: typeof body === "string" ? body : null,
      author: pick(row, ["author", "channel", "username", "authorName", "channelTitle"]),
      // A link post's url is the thing it links to; its own page is the permalink.
      url: permalink || link,
      linked_url: permalink && link && permalink !== link ? link : null,
      published_at: parseWhen(pick(row, ["published_at", "publishedAt", "created_utc", "createTime", "created_at", "uploadDate", "timestamp"])),
      views: typeof row.views === "number" ? row.views : null,
    });
    if (Array.isArray(row.comments)) row.comments.forEach((c) => visit(c, "comment", row, rank));
  };
  findRows(result.data).forEach((row, i) => visit(row, "result", null, i + 1));
  return out;
}

/** Retrieval outcome, kept distinct: a confirmed empty search is not a failure, and a pending run is neither. */
export function retrievalStatus(result) {
  if (!result || result.error) return "failed";
  if (["READY", "RUNNING"].includes(result.status)) return "pending";
  if (result.status !== "COMPLETED") return "failed";
  if (result.noMatches) return "empty";
  return findRows(result.data).length ? "ok" : "empty";
}

const norm = (s) => (s || "").toLowerCase().normalize("NFKC").replace(/https?:\/\/\S+/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const normUrl = (u) => (u || "").replace(/^https?:\/\/(www\.|m\.|old\.)?/, "").replace(/\/$/, "").toLowerCase();
const content = (r) => [r.title, r.text].filter(Boolean).join(" \n");

const HEADWEAR = /\b(caps?|hats?|snapbacks?|fitted|topi|beanies?|strapbacks?)\b|टोपी/i;
const OFF_TOPIC = /\b(large|mid|small|market)[- ]?cap\b|\bcap (fund|gains|table)s?\b|\bbottle ?caps?\b|\b(sip|mutual fund|nifty|stocks?)\b/i;
const TEAM = /\bcleveland\b|\bguardians\b|\bchief wahoo\b|\bmlb\b|\bworld series\b|\bjacobs field\b|\bthe tribe\b/i;
const SELLER = /link in bio|use code|shop now|order now|buy now|dm (to|for) order|free shipping|\b\d{1,2}% off\b|\bonly\b.{0,12}(₹|rs\.?)\s?\d|(₹|rs\.?)\s?\d+\s*only/i;
const SELLER_AUTHOR = /(official|_store|store_|_shop|shop_)/i;
const FIRST_PERSON = /\b(i|i'm|i've|im|my|me|mine|mera|meri|mere|mujhe)\b/i;
const BUYER_VERB = /\b(bought|ordered|returned|got|tried|try|wear|buy|find|fit|fits|kaise|chahiye)\b/i;
const CREATOR_TITLE = /\b(best|top \d+|guide|review|how to|haul|unboxing|rant|vs\.?|comparison)\b/i;
const INDIA = /\bindia\b|\bindian (site|store|shop|brand)s?\b|amazon\.in|flipkart|myntra|ajio|meesho|₹|\b(mumbai|delhi|bengaluru|bangalore|chennai|pune|hyderabad|kolkata)\b|\b(bhai|kaise|mera|hoti|chahiye)\b/i;

function isBuyerVoice(r) {
  const t = content(r);
  if (r.kind === "comment") return /\?/.test(t) || FIRST_PERSON.test(t) || BUYER_VERB.test(t); // viewers' replies
  if (r.platform === "youtube") return false; // a video is the creator's content; its comments are buyers
  if (r.kind === "result" && r.title && CREATOR_TITLE.test(r.title)) return false;
  return /\?/.test(t) || (FIRST_PERSON.test(t) && BUYER_VERB.test(t));
}

/**
 * Triage every row from a set of runs. Returns one decision per row:
 * { id, label, reason, india_context, published_at, duplicate_of?, voice_of? }.
 * @param {any[]} runs sampleSocialSearch results
 * @param {{ collectedAt?: string, windowMonths?: number }} [options]
 * @returns {any[]}
 */
export function triage(runs, { collectedAt, windowMonths = 24 } = {}) {
  const rows = runs.flatMap((r) => normaliseRun(r));
  const now = Date.parse(collectedAt ?? new Date().toISOString());
  const oldest = now - windowMonths * 30.44 * DAY;
  const decisions = new Map();
  const decide = (r, label, reason, extra = {}) => decisions.set(r.id, { id: r.id, label, reason, india_context: INDIA.test(content(r)), published_at: r.published_at, ...extra });

  // 1. Content that cannot be evidence at all.
  const live = [];
  for (const r of rows) {
    const t = content(r);
    if (norm(t).length < 8) decide(r, "discard", "no_content");
    else if (OFF_TOPIC.test(t) && !/\b(hats?|snapbacks?|baseball caps?|topi)\b/i.test(t)) decide(r, "discard", "off_topic");
    else if (!HEADWEAR.test(t) && !(r.kind === "comment" && /\b(fit|size|tight|head)\b/i.test(t))) decide(r, "discard", "off_topic");
    else if (TEAM.test(t) && !/\bindia\b/i.test(t)) decide(r, "discard", "false_positive");
    else live.push(r);
  }

  // 2. Copies: same page, link to another row, or the same sentence (verbatim or quoted). Earliest dated copy is kept.
  const order = [...live].sort((a, b) => (a.published_at || "9999").localeCompare(b.published_at || "9999") || a.rank - b.rank);
  const kept = [];
  for (const r of order) {
    const t = norm(r.text || r.title);
    const original = kept.find((k) => {
      const kt = norm(k.text || k.title);
      return normUrl(k.url) === normUrl(r.url) || (r.linked_url && normUrl(r.linked_url) === normUrl(k.url)) || (kt.length >= 30 && t.includes(kt)) || (t.length >= 30 && kt.includes(t));
    });
    if (original) decide(r, "discard", "duplicate", { duplicate_of: original.id });
    else kept.push(r);
  }

  // 3. Who is speaking, and when.
  const voices = new Map();
  for (const r of kept.sort((a, b) => (a.published_at || "9999").localeCompare(b.published_at || "9999"))) {
    const t = content(r);
    if (SELLER.test(t) || (r.author && SELLER_AUTHOR.test(r.author))) { decide(r, "discard", "seller_promotion"); continue; }
    if (!isBuyerVoice(r)) { decide(r, "needs_more_evidence", "creator_claim"); continue; }
    const when = r.published_at ? Date.parse(r.published_at) : null;
    if (when == null) { decide(r, "needs_more_evidence", "undated"); continue; }
    if (when > now + DAY) { decide(r, "needs_more_evidence", "date_invalid"); continue; }
    if (when < oldest) { decide(r, "needs_more_evidence", "stale"); continue; }
    const who = r.author ? `${r.platform}:${String(r.author).toLowerCase().replace(/^@/, "")}` : null;
    if (who && voices.has(who)) { decide(r, "discard", "repeated_voice", { voice_of: voices.get(who) }); continue; }
    if (who) voices.set(who, r.id);
    decide(r, "support", "buyer_voice");
  }
  return rows.map((r) => ({ ...decisions.get(r.id), row: r }));
}

const FIT = /\b(fit|fits|size|sizes|tight|small|loose|xl|cm|head|sar)\b/i;
const CONTRARY = /\bnever had (a )?(fit|size) (problem|issue)|\bno (fit|size) (problem|issue)/i;

/**
 * Draft evidence items for the External Intelligence run file (PR #96 contract).
 * Every draft keeps its triage reason so a researcher can confirm or overturn it;
 * paraphrases are placeholders the researcher must rewrite before import.
 * @param {any[]} decisions output of triage()
 * @param {{ collectedAt: string }} options
 * @returns {any[]}
 */
export function toRunFileEvidence(decisions, { collectedAt }) {
  const byId = new Map(decisions.map((d) => [d.id, d]));
  return decisions.map((d) => {
    const r = d.row;
    const t = content(r);
    const type = d.reason === "seller_promotion" ? "seller_promotion" : d.reason === "creator_claim" ? "creator_claim" : ["buyer_voice", "undated", "stale", "date_invalid", "repeated_voice", "duplicate"].includes(d.reason) ? (/\?/.test(t) ? "buyer_question" : "buyer_observation") : "other";
    const relevance = d.reason === "false_positive" ? "false_positive" : ["off_topic", "no_content"].includes(d.reason) ? "off_topic" : "relevant";
    const original = d.duplicate_of ? byId.get(d.duplicate_of)?.row.url ?? null : null;
    return {
      id: r.id,
      source: r.platform,
      query: r.query,
      rank: r.rank,
      url: r.url,
      original_url: original,
      author: r.author ? String(r.author) : null,
      collected_at: collectedAt,
      published_at: r.published_at ? r.published_at.slice(0, 10) : null,
      evidence_type: type,
      theme: relevance === "relevant" && FIT.test(t) ? "fit" : null,
      stance: CONTRARY.test(t) ? "contradicts" : relevance === "relevant" ? "supports" : "neutral",
      relevance,
      relevance_note: relevance === "relevant" ? null : `Triage: ${d.reason}`,
      paraphrase: `[Triage draft, rewrite before import] ${d.label} (${d.reason}).`,
      excerpt: t.slice(0, 280) || null,
      geography: d.india_context ? "Triage: India shopping or language cue in the text" : null,
    };
  });
}
