/**
 * Research questions (docs/architecture/hq-research.md, "Questions"): pure rules, used by the page and the server.
 * A founder asks something about Threadflo; HQ suggests which map items it would touch, what might break and how to
 * fix it. Everything a model wrote is a suggestion: it has not run the app.
 */

export const questionStatuses = ["exploring", "ready", "decided", "parked"] as const;
export type QuestionStatus = (typeof questionStatuses)[number];
export const statusLabel: Record<QuestionStatus, string> = { exploring: "Exploring", ready: "Ready to decide", decided: "Decided", parked: "Parked" };
export const statusTone: Record<QuestionStatus, string> = { exploring: "accent", ready: "ok", decided: "neutral", parked: "neutral" };

export type Part = { id: string; why: string; risk: boolean };
export type Break = { id: string; breaks: string; fix: string };
export type Turn = { asked: string; answer: string; by: string | null; at: string };
export type Question = { id: string; version: number; question: string; title: string; status: QuestionStatus; parts: Part[]; breaks: Break[]; turns: Turn[];
  summary: string | null; decision: string | null; author: string | null; updatedAt: string };
export type QuestionsView = { state: "ready" | "unstored" | "unavailable"; model: boolean; questions: Question[] };

export const questionLimits = { question: 400, title: 120, parts: 12, breaks: 6, why: 160, line: 240, answer: 700, turns: 20, decision: 600, summary: 600 } as const;
export const questionMessages: Record<string, string> = {
  questions_unstored: "Questions are not set up yet. A founder runs supabase/hq/021_research_questions.sql in the HQ database.",
  invalid_question: "Write the question in at most 400 characters.", private_text: "That looks like a password or a key. Take it out and ask again.",
  model_unavailable: "HQ’s AI credit is not set up on this deployment, so it cannot draw this.", model_refused: "HQ could not make sense of the answer it got. Ask again, or word it differently.",
  too_many: "That is a lot of questions in one hour. Try again a little later.", stale: "The other founder changed this just now. Reload to see it.", unknown_question: "That question is no longer here.",
  too_long: "This question has 20 follow-ups, which is the most it can hold. Start a new question from here.", invalid_decision: "Write the decision in at most 600 characters.",
};
export const questionMessage = (code: unknown) => questionMessages[String(code)] ?? "HQ couldn’t do that right now. Try again in a moment.";

const text = (value: unknown, limit: number) => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, limit) : "";

/**
 * What a model answered, kept only where it is well formed: parts and breaks must name a map item HQ gave it, each
 * item once, and a break must be about one of the parts. Anything else is dropped, never repaired.
 */
export function readDrawing(answer: unknown, ids: ReadonlySet<string>, known: readonly Part[] = []) {
  const input = answer && typeof answer === "object" && !Array.isArray(answer) ? answer as Record<string, unknown> : {};
  const seen = new Set(known.map(part => part.id)), parts: Part[] = [];
  for (const raw of Array.isArray(input.parts) ? input.parts : []) {
    const row = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>, id = String(row.id ?? ""), why = text(row.why, questionLimits.why);
    if (!ids.has(id) || seen.has(id) || !why || known.length + parts.length >= questionLimits.parts) continue;
    seen.add(id); parts.push({ id, why, risk: row.risk === true });
  }
  const breaks: Break[] = [];
  for (const raw of Array.isArray(input.breaks) ? input.breaks : []) {
    const row = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>, id = String(row.id ?? "");
    const what = text(row.breaks, questionLimits.line), fix = text(row.fix, questionLimits.line);
    if (!seen.has(id) || !what || !fix || breaks.length >= questionLimits.breaks) continue;
    breaks.push({ id, breaks: what, fix });
  }
  // A part with a break is a part that could break, whatever the model's own flag said.
  const risky = new Set(breaks.map(item => item.id));
  return { title: text(input.title, questionLimits.title), summary: text(input.answer, questionLimits.answer), parts: parts.map(part => ({ ...part, risk: part.risk || risky.has(part.id) })), breaks };
}

/** The picture: the question, then each area of the map that has a touched part, then its parts. Positions are worked out here, so the lines need no measuring. */
export function drawing<Area extends string>(parts: readonly Part[], areaOf: (id: string) => Area, order: readonly Area[], row = 68) {
  const groups = order.map(area => ({ area, parts: parts.filter(part => areaOf(part.id) === area) })).filter(group => group.parts.length);
  let top = 0;
  const placed = groups.map((group, index) => {
    const start = top + (index ? 16 : 0), ys = group.parts.map((_, at) => start + at * row + row / 2);
    top = start + group.parts.length * row;
    return { ...group, ys, y: (ys[0] + ys[ys.length - 1]) / 2 };
  });
  return { groups: placed, height: Math.max(top, row), y: placed.length ? (placed[0].y + placed[placed.length - 1].y) / 2 : row / 2 };
}

/** "5 parts in 3 areas · 2 could break". */
export function drawingLine(parts: readonly Part[], areas: number) {
  if (!parts.length) return "HQ found no part of the map this clearly touches";
  const risky = parts.filter(part => part.risk).length;
  return (parts.length === 1 ? "1 part" : parts.length + " parts") + " in " + (areas === 1 ? "1 area" : areas + " areas") + (risky ? " · " + risky + " could break" : "");
}

export const activeQuestions = (questions: readonly Question[]) => questions.filter(item => item.status === "exploring" || item.status === "ready");

/** Questions under the name of the first part's group on the map, in the order first seen; ones that touch nothing go last, under "Not sorted yet". */
export const unsorted = "Not sorted yet";
export function byGroup(questions: readonly Question[], groupOf: (id: string) => string) {
  const groups = new Map<string, Question[]>();
  for (const item of questions) {
    const name = item.parts[0] ? groupOf(item.parts[0].id) : unsorted;
    groups.set(name, [...(groups.get(name) ?? []), item]);
  }
  return [...groups].sort((a, b) => Number(a[0] === unsorted) - Number(b[0] === unsorted)).map(([name, items]) => ({ name, items }));
}

export function readQuestionsView(value: unknown): QuestionsView | null {
  const view = value as QuestionsView | null;
  return view && typeof view === "object" && ["ready", "unstored", "unavailable"].includes(view.state) && Array.isArray(view.questions) ? view : null;
}
