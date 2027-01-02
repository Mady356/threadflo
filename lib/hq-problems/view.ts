import { looksSecret } from "@/lib/living-map/hq-logistics-view";

/**
 * HQ Problems (docs/architecture/hq-problems.md; Figma page 13, frames 131 to 133): what shop owners want solved, broken
 * down. The problem statement is at the top, the big problems sit under it, and smaller ones under those, to any depth.
 * Safe for the browser: the shape of the tree, and the checks on what a founder types. Storage is in store.ts.
 */

export class ProblemsError extends Error { constructor(readonly code: string, readonly status = 400) { super(code); } }

/** told: a shop or a trader said it to us. notes: our own notes on a shop. read: somebody else published it. */
export const proofKinds = ["told", "notes", "read"] as const;
export type ProofKind = (typeof proofKinds)[number];
/** How a problem is known: by its best proof, or as a guess when nobody has said it. */
export const knownKinds = [...proofKinds, "guess"] as const;
export type Known = (typeof knownKinds)[number];
export const knownLabel: Record<Known, string> = { told: "A shop told us", notes: "From our notes on a shop", read: "We read it", guess: "Our own guess" };
export const knownIcon: Record<Known, string> = { told: "message-circle", notes: "notebook-tabs", read: "book-open", guess: "circle-help" };

/** One reason to believe a problem is real: who said it, in their words, and where to find it. */
export type Proof = { id: string; kind: ProofKind; who: string; words: string | null; link: string | null };
/** What a shop already pays for because of it: a person it hires, or a product it can buy. */
export const paidKinds = ["person", "product"] as const;
export type Paid = { kind: (typeof paidKinds)[number]; what: string; price: string | null; link: string | null };
export const paidLabel: Record<Paid["kind"], string> = { person: "Who a shop hires for this today", product: "What is on sale for this" };
export type Detail = {
  happens: string | null;
  why: string[];
  proof: Proof[];
  costs: { text: string; link: string | null } | null;
  /** The number a shop could watch to see whether it gets better. */
  measure: string | null;
  paid: Paid | null;
  /** Living Map items that already help, by id. */
  parts: string[];
  note: string | null;
  /** Other words Claude proposes for a problem a founder has agreed to. They never replace the founder's own by themselves. */
  proposed: string | null;
};
export type Problem = Detail & {
  id: string; version: number;
  /** Null only for the problem statement. */
  parent: string | null;
  /** Its place among the problems under the same parent, most important first. */
  position: number;
  name: string;
  /** Written by Claude, and no founder has agreed to it or changed it yet. */
  suggested: boolean;
  /** The founder who last changed it, when HQ knows their label. */
  updatedBy: string | null; updatedAt: string;
};

export type ProblemsView = {
  state: "ready" | "unstored" | "unavailable";
  /** An invented example, shown only by a local design preview. */
  sample: boolean;
  problems: Problem[];
};

// ------------------------------------------------------------------ The tree

/** Levels under the problem statement, and problems in all. Far more than one page can show well. */
export const MOST_LEVELS = 8, MOST_PROBLEMS = 300;

/** A problem in its place. The statement has level 0 and no number. Under it: 1, then 1.1, then 1.1.1, and so on down. */
export type Branch = Problem & { level: number; number: string; over: Branch | null; under: Branch[] };

/** The tree, and every problem by its id. Nothing that is stored is ever left out: a problem that lost its place sits last under the statement. */
export function grow(problems: Problem[]): { statement: Branch | null; find: Map<string, Branch> } {
  const find = new Map<string, Branch>();
  const top = problems.find(problem => problem.parent === null);
  if (!top) return { statement: null, find };
  const kids = new Map<string, Problem[]>();
  for (const problem of problems) if (problem.parent !== null) kids.set(problem.parent, [...kids.get(problem.parent) ?? [], problem]);
  const place = (problem: Problem, over: Branch | null, number: string): Branch => {
    const branch: Branch = { ...problem, level: over ? over.level + 1 : 0, number, over, under: [] };
    find.set(problem.id, branch);
    fill(branch, kids.get(problem.id) ?? []);
    return branch;
  };
  const fill = (branch: Branch, list: Problem[]) => {
    for (const kid of [...list].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))) {
      if (!find.has(kid.id)) branch.under.push(place(kid, branch, (branch.number && branch.number + ".") + (branch.under.length + 1)));
    }
  };
  const statement = place(top, null, "");
  for (const problem of problems) if (!find.has(problem.id)) fill(statement, [problem]);
  return { statement, find };
}

/** Everything under a problem, from the top down, in the order the page shows it. */
export const below = (branch: Branch): Branch[] => branch.under.flatMap(kid => [kid, ...below(kid)]);
/** The problems it sits under, nearest first. The statement is last. */
export const above = (branch: Branch): Branch[] => branch.over ? [branch.over, ...above(branch.over)] : [];
/** How many levels of problems are under it. */
export const depth = (branch: Branch): number => branch.under.length ? 1 + Math.max(...branch.under.map(depth)) : 0;

/** What a shop said beats our notes, and both beat what we read. With none of them it is our own guess. */
export const howKnown = (problem: Pick<Detail, "proof">): Known => proofKinds.find(kind => problem.proof.some(item => item.kind === kind)) ?? "guess";

/** How the smallest problems are known, for the page's own summary: a problem with others under it is carried by those. */
export function tally(statement: Branch) {
  const all = below(statement), ends = all.filter(branch => !branch.under.length);
  const count = { told: 0, notes: 0, read: 0, guess: 0 };
  for (const branch of ends) count[howKnown(branch)]++;
  return { problems: all.length, smallest: ends.length, suggested: all.filter(branch => branch.suggested).length, ...count };
}

// ------------------------------------------------------------------ What a founder types

export const limits = { statement: 300, name: 120, happens: 600, why: 200, whys: 8, who: 160, words: 800, proof: 20, costs: 400, measure: 300, what: 200, price: 120, note: 3000, parts: 12, link: 500 } as const;

const empty = (value: unknown) => value === null || value === undefined || value === "";
function text(value: unknown, most: number, code: string, lines = false): string | null {
  if (empty(value)) return null;
  if (typeof value !== "string") throw new ProblemsError(code);
  const clean = lines ? value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim()
    : value.replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim();
  if (!clean) return null;
  if (clean.length > most) throw new ProblemsError(code);
  // HQ is not a vault: a password or a key pasted here is refused, as everywhere in HQ.
  if (looksSecret(clean)) throw new ProblemsError("private_text");
  return clean;
}
export function link(value: unknown): string | null {
  if (empty(value)) return null;
  const clean = typeof value === "string" ? value.trim() : "";
  if (typeof value === "string" && !clean) return null;
  let url: URL | null = null;
  try { url = new URL(clean); } catch { /* refused below */ }
  if (!url || url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".") || clean.length > limits.link || /\s/.test(clean)) throw new ProblemsError("invalid_link");
  if (looksSecret(clean)) throw new ProblemsError("private_text");
  return clean;
}
const list = (value: unknown, most: number, code: string): unknown[] => {
  if (empty(value)) return [];
  if (!Array.isArray(value) || value.length > most) throw new ProblemsError(code);
  return value;
};
const record = (value: unknown, code: string) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ProblemsError(code);
  return value as Record<string, unknown>;
};

const proofId = /^[a-z0-9-]{1,40}$/;
function readProof(value: unknown): Proof[] {
  const seen = new Set<string>();
  return list(value, limits.proof, "too_much_proof").map(entry => {
    const item = record(entry, "invalid_command");
    if (typeof item.id !== "string" || !proofId.test(item.id) || seen.has(item.id) || !proofKinds.includes(item.kind as ProofKind)) throw new ProblemsError("invalid_command");
    seen.add(item.id);
    const who = text(item.who, limits.who, "invalid_who");
    if (!who) throw new ProblemsError("invalid_who");
    return { id: item.id, kind: item.kind as ProofKind, who, words: text(item.words, limits.words, "invalid_words", true), link: link(item.link) };
  });
}
function readPaid(value: unknown): Paid | null {
  if (empty(value)) return null;
  const item = record(value, "invalid_command"), kind = item.kind as Paid["kind"];
  if (!paidKinds.includes(kind)) throw new ProblemsError("invalid_command");
  const what = text(item.what, limits.what, "invalid_what");
  if (!what) throw new ProblemsError("invalid_what");
  return { kind, what, price: text(item.price, limits.price, "invalid_price"), link: link(item.link) };
}
function readCosts(value: unknown): Detail["costs"] {
  if (empty(value)) return null;
  const item = record(value, "invalid_command"), words = text(item.text, limits.costs, "invalid_costs", true), where = link(item.link);
  // A link with no words would show as nothing at all.
  if (!words && where) throw new ProblemsError("invalid_costs");
  return words ? { text: words, link: where } : null;
}

/** What a founder sent, tidied and checked. `known` says whether an id is an item of the Living Map. */
export function readProblem(input: Record<string, unknown>, statement: boolean, known: (id: string) => boolean): { name: string; detail: Detail } {
  const code = statement ? "invalid_statement" : "invalid_name";
  const name = text(input.name, statement ? limits.statement : limits.name, code);
  if (!name) throw new ProblemsError(code);
  const parts = list(input.parts, limits.parts, "too_many_parts").map(id => { if (typeof id !== "string" || !known(id)) throw new ProblemsError("invalid_part"); return id; });
  return { name, detail: {
    happens: text(input.happens, limits.happens, "invalid_happens", true),
    why: list(input.why, limits.whys, "too_many_whys").map(line => text(line, limits.why, "invalid_why")).filter((line): line is string => line !== null),
    proof: readProof(input.proof), costs: readCosts(input.costs), measure: text(input.measure, limits.measure, "invalid_measure", true), paid: readPaid(input.paid),
    parts: [...new Set(parts)], note: text(input.note, limits.note, "invalid_note", true),
    proposed: text(input.proposed, statement ? limits.statement : limits.name, code),
  } };
}

/** The detail out of a stored row or a problem, with what an older row did not have yet left empty. */
export function detailOf(value: unknown): Detail {
  const { happens = null, why = [], proof = [], costs = null, measure = null, paid = null, parts = [], note = null, proposed = null } = (value && typeof value === "object" ? value : {}) as Partial<Detail>;
  return { happens, why, proof, costs, measure, paid, parts, note, proposed };
}

/** What the page says when HQ refuses something. */
export const problemsMessages: Record<string, string> = {
  invalid_command: "HQ couldn’t read that. Check each box and try again.",
  invalid_name: `Say the problem in up to ${limits.name} letters, the way an owner would.`,
  invalid_statement: `Write the problem statement in up to ${limits.statement} letters.`,
  invalid_happens: `Keep what happens to ${limits.happens} letters.`,
  invalid_why: `Keep each reason to ${limits.why} letters.`,
  too_many_whys: `Keep it to ${limits.whys} reasons. A bigger reason can be a problem of its own under this one.`,
  invalid_who: `Say who it came from, in up to ${limits.who} letters. The kind of shop, the town and the day are enough.`,
  invalid_words: `Keep their words to ${limits.words} letters.`,
  too_much_proof: `One problem holds up to ${limits.proof} of these. Remove one first.`,
  invalid_costs: `Say what it costs a shop, in up to ${limits.costs} letters.`,
  invalid_measure: `Keep how to measure it to ${limits.measure} letters.`,
  invalid_what: `Say who a shop hires or what it can buy, in up to ${limits.what} letters.`,
  invalid_price: `Keep the pay or the price to ${limits.price} letters.`,
  invalid_note: `Keep the notes to ${limits.note} letters.`,
  invalid_link: "Use a whole link that starts with https://.",
  invalid_part: "That part is no longer on HQ’s Map. Take it out and try again.",
  too_many_parts: `One problem names up to ${limits.parts} parts of Threadflo.`,
  private_text: "That looks like a password or a key. HQ does not keep those.",
  too_many: `The page holds up to ${MOST_PROBLEMS} problems. Take one off first.`,
  too_deep: `Problems can go ${MOST_LEVELS} levels deep. Put this one higher up.`,
  under_itself: "A problem can’t sit under itself, or under one of its own smaller problems.",
  no_parent: "The problem you put this under is no longer on the page. Reload and choose another.",
  statement_there: "There is already a problem statement. Reload to see it.",
  statement_stays: "The problem statement stays at the top. You can change its words.",
  stale: "Someone changed this while you had it open. Reload to see theirs, then make your change again.",
  not_found: "That problem is no longer on the page. Reload to see what is.",
  problems_unstored: "Problems is not set up yet.",
  sample_only: "This is a preview. Nothing is saved here.",
  workspace_unavailable: "HQ couldn’t reach its database. Nothing is lost. Try again in a minute.",
};
