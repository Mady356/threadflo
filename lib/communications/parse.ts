/**
 * Deterministic interpretation of short inbound messages (v1, English).
 *
 * Only straightforward statements are recognised; anything else goes to a
 * person. Inbound text is untrusted data: it is matched against fixed
 * patterns and never executed or forwarded as instructions. A bounded,
 * reviewed model-based interpreter can be added behind `Interpretation`
 * later without changing callers.
 */

export type Interpretation =
  | { kind: "ready"; quantity: number | null; all: boolean; scope: "additional" | "total" | "unspecified"; note: string | null; rule: string }
  | { kind: "opt_out"; rule: string }
  | { kind: "opt_in"; rule: string }
  | { kind: "choice"; declarationId: string; action: "job"; jobId: string; rule: string }
  | { kind: "choice"; declarationId: string; action: "scope"; scope: "total" | "additional"; rule: string }
  | { kind: "unrecognised"; rule: string };

const DEVANAGARI = "०१२३४५६७८९";
/** Collapses whitespace and invisible characters; case preserved. */
function collapse(text: string) {
  return text.replace(/[​-‍️]/g, "").replace(/\s+/g, " ").trim();
}
/** Same length as collapse(): lower case, Devanagari digits as ASCII. */
function normalise(collapsed: string) {
  return collapsed.replace(/[०-९]/g, (d) => String(DEVANAGARI.indexOf(d))).toLowerCase();
}

const UNIT = "(?:pcs?|pieces?|nos?\\.?|items?)";
const READY = "(?:ready|done|finished|complete|completed)";
const PICKUP = "(?:\\s+(?:for\\s+)?(?:pick\\s?-?up|collection))?";
const NUMBER = "(\\d{1,5}(?:\\.\\d{1,3})?)";

const PATTERNS: { rule: string; re: RegExp; read: (m: RegExpMatchArray) => { quantity: number | null; all: boolean; scope: "additional" | "total" | "unspecified" } }[] = [
  {
    rule: "all_remaining",
    re: new RegExp(`^(?:all(?:\\s+the)?(?:\\s+remaining)?|remaining|everything|all\\s+of\\s+them)(?:\\s+${UNIT})?(?:\\s+(?:are|is))?\\s+${READY}${PICKUP}`),
    read: () => ({ quantity: null, all: true, scope: "total" }),
  },
  {
    rule: "quantity_ready",
    re: new RegExp(`^(?:(total|in total)\\s+)?${NUMBER}\\s*(more|extra|additional)?\\s*(?:${UNIT})?(?:\\s+(more|extra))?(?:\\s+(?:are|is))?\\s+${READY}${PICKUP}(?:\\s+(in total|total))?`),
    read: (m) => ({
      quantity: Number(m[2]),
      all: false,
      scope: m[3] || m[4] ? "additional" : m[1] || m[5] ? "total" : "unspecified",
    }),
  },
  {
    rule: "ready_quantity",
    re: new RegExp(`^${READY}${PICKUP}\\s*[:\\-]?\\s*${NUMBER}\\s*(?:${UNIT})?(?:\\s+(more|extra))?`),
    read: (m) => ({ quantity: Number(m[1]), all: false, scope: m[2] ? "additional" : "unspecified" }),
  },
];

const OPT_OUT = /^(stop|unsubscribe|opt out|opt-out|stop messages|stop updates)[.!]?$/;
const OPT_IN = /^(start|subscribe|opt in|opt-in|resume)[.!]?$/;

export function interpretText(text: string): Interpretation {
  const original = collapse(text || "");
  const t = normalise(original);
  if (!t) return { kind: "unrecognised", rule: "empty" };
  if (OPT_OUT.test(t)) return { kind: "opt_out", rule: "keyword_stop" };
  if (OPT_IN.test(t)) return { kind: "opt_in", rule: "keyword_start" };
  for (const p of PATTERNS) {
    const m = t.match(p.re);
    if (!m) continue;
    const read = p.read(m);
    if (read.quantity !== null && (!Number.isFinite(read.quantity) || read.quantity <= 0)) break;
    // Anything after the statement is kept as a note, never interpreted further.
    const rest = original.slice(m[0].length).replace(/^[\s,.;:!\-–—]+/, "").trim();
    return { kind: "ready", ...read, note: rest ? rest.slice(0, 300) : null, rule: p.rule };
  }
  return { kind: "unrecognised", rule: "no_pattern" };
}

/** Reply ids Threadflo generates for interactive questions: d:<declaration>:job:<job> / d:<declaration>:scope:<total|more>. */
export function interpretChoice(id: string): Interpretation {
  const m = /^d:([0-9a-f-]{36}):(job|scope):([0-9a-z-]{1,40})$/.exec(id || "");
  if (!m) return { kind: "unrecognised", rule: "unknown_reply_id" };
  if (m[2] === "job") return /^[0-9a-f-]{36}$/.test(m[3]) ? { kind: "choice", declarationId: m[1], action: "job", jobId: m[3], rule: "reply_job" } : { kind: "unrecognised", rule: "bad_job_id" };
  if (m[3] === "total" || m[3] === "more") return { kind: "choice", declarationId: m[1], action: "scope", scope: m[3] === "total" ? "total" : "additional", rule: "reply_scope" };
  return { kind: "unrecognised", rule: "bad_scope" };
}

export const choiceId = {
  job: (declarationId: string, jobId: string) => `d:${declarationId}:job:${jobId}`,
  scope: (declarationId: string, scope: "total" | "more") => `d:${declarationId}:scope:${scope}`,
};
