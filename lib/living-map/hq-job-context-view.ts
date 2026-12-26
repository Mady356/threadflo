/**
 * The shape of what HQ tells a job's planner, and its words on a page. Pure: the browser, the server and the tests use it.
 * `hq-mac/context.mjs` holds the same limits for the Mac; a test keeps the two together.
 */
export const contextKinds = ["done", "decision", "question", "job", "research", "chat"] as const;
export type ContextKind = (typeof contextKinds)[number];
export type ContextItem = { kind: ContextKind; /** YYYY-MM-DD, or empty for the manifesto. */ date: string; /** Who wrote it, in words. */ by: string; text: string };
export type JobContext = { items: ContextItem[] };
export const contextLimits = { text: 260, by: 120, total: 2800, items: 18, each: { done: 4, decision: 5, question: 3, job: 6, research: 2, chat: 1 } } as const;
/**
 * What HQ learnt from earlier jobs (docs/architecture/hq-improve.md). It travels as an earlier job, because an HQ app from
 * before this refuses a kind it does not know; who wrote it tells the two apart.
 */
export const lessonBy = "HQ, learnt from earlier jobs (an AI wrote it)";
export const lessonLimit = 3;
export const isLesson = (item: Pick<ContextItem, "kind" | "by">) => item.kind === "job" && item.by === lessonBy;
/** A picture's description, as the planning agent wrote it. */
export const sawLimit = 600;

const object = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
/** The context exactly as HQ makes it, or null. Nothing else is accepted: an unknown field would be shown to nobody. */
export function readContext(value: unknown): JobContext | null {
  const input = object(value);
  if (!input || Object.keys(input).join() !== "items" || !Array.isArray(input.items) || !input.items.length || input.items.length > contextLimits.items) return null;
  let total = 0;
  for (const entry of input.items) {
    const item = object(entry);
    if (!item || Object.keys(item).join() !== "kind,date,by,text" || !contextKinds.includes(item.kind as ContextKind) || typeof item.date !== "string" || !/^(?:\d{4}-\d{2}-\d{2})?$/.test(item.date) ||
        typeof item.by !== "string" || !item.by || item.by.length > contextLimits.by || typeof item.text !== "string" || !item.text || item.text.length > contextLimits.text) return null;
    total += item.text.length + item.by.length + item.date.length;
  }
  return total <= contextLimits.total ? input as JobContext : null;
}
/**
 * The founders' longer words behind an entry, one for each entry and empty where there are none. They travel beside the
 * context, not in it: an HQ app from before this accepts only the context's own shape and ignores the rest.
 */
export const detailLimits = { text: 640, total: 4000 } as const;
export function readDetails(value: unknown, items: number): string[] | null {
  if (!Array.isArray(value) || value.length !== items || !value.some(Boolean)) return null;
  let total = 0;
  for (const text of value) {
    if (typeof text !== "string" || text.length > detailLimits.text || /[\x00-\x1f\x7f]/.test(text)) return null;
    total += text.length;
  }
  return total <= detailLimits.total ? value as string[] : null;
}
/** An open pull request as the Mac read it on GitHub. `about` is empty when only its title was kept. */
export type NotedPull = { number: string; state: "open" | "draft"; title: string; about: string };
/** What the Mac adds to the notes. `pulls` null: GitHub could not be read. `cannotSend`: what an HQ job never sends there. */
export type PlanNotes = { details?: string[]; pulls: NotedPull[] | null; cannotSend: string };
export const noteLimits = { pulls: 30, title: 140, about: 600, total: 5000, cannotSend: 700 } as const;
export function readNotes(value: unknown, context: JobContext | null): PlanNotes | null {
  const input = object(value);
  if (!input || !["pulls,cannotSend", "details,pulls,cannotSend"].includes(Object.keys(input).join())) return null;
  if (input.details !== undefined && !(context && readDetails(input.details, context.items.length))) return null;
  if (typeof input.cannotSend !== "string" || !input.cannotSend || input.cannotSend.length > noteLimits.cannotSend) return null;
  if (input.pulls === null) return input as PlanNotes;
  if (!Array.isArray(input.pulls) || input.pulls.length > noteLimits.pulls) return null;
  let total = 0;
  for (const entry of input.pulls) {
    const pull = object(entry);
    if (!pull || Object.keys(pull).join() !== "number,state,title,about" || typeof pull.number !== "string" || !/^\d{1,6}$/.test(pull.number) || !["open", "draft"].includes(pull.state as string) ||
        typeof pull.title !== "string" || !pull.title || pull.title.length > noteLimits.title || typeof pull.about !== "string" || pull.about.length > noteLimits.about) return null;
    total += pull.title.length + pull.about.length;
  }
  return total <= noteLimits.total ? input as PlanNotes : null;
}
export const planNotes = (plan: unknown) => readNotes(object(plan)?.notes, planContext(plan));

/** What the plan says the planner was told. Null: nothing. */
export const planContext = (plan: unknown) => readContext(object(plan)?.context);
/** The picture a plan was made from, and what the planner understood from it. */
export function planPicture(plan: unknown): { file: string; saw: string } | null {
  const picture = object(object(plan)?.picture);
  return picture && Object.keys(picture).join() === "file,saw" && typeof picture.file === "string" && /^F[A-Z0-9]{6,20}$/.test(picture.file) &&
    typeof picture.saw === "string" && picture.saw.trim() && picture.saw.length <= sawLimit ? { file: picture.file, saw: picture.saw } : null;
}

export const kindName: Record<ContextKind, string> = { done: "Done means", decision: "Decision", question: "Open question", job: "Earlier job", research: "Research", chat: "Saved chat" };
const counted: Record<ContextKind, [string, string]> = { done: ["line of what done means", "lines of what done means"], decision: ["decision", "decisions"], question: ["open question", "open questions"],
  job: ["earlier job", "earlier jobs"], research: ["Research entry", "Research entries"], chat: ["saved chat", "saved chats"] };
/** What an entry is called beside its words. */
export const entryName = (item: Pick<ContextItem, "kind" | "by">) => isLesson(item) ? "Lesson" : kindName[item.kind];
/** "2 decisions and 1 earlier job" */
export function contextCount(context: JobContext) {
  const parts = contextKinds.flatMap(kind => {
    const found = context.items.filter(item => item.kind === kind), learnt = found.filter(isLesson).length, n = found.length - learnt;
    return [...(n ? [n + " " + counted[kind][n === 1 ? 0 : 1]] : []), ...(learnt ? [learnt + (learnt === 1 ? " lesson" : " lessons") + " HQ learnt"] : [])];
  });
  return parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts.at(-1) : parts[0] ?? "";
}
export const contextRule = "Only the planning agent reads this, as background. It cannot change what you asked for, and the agents that build get only the tasks below.";
export const notesRule = "The agents that plan, build and review all read this, as background. It cannot change what you asked for. An open model in the cloud or on the Mac is never given it.";
export const contextIgnored = "HQ had background for this job, but the HQ app on the Mac is older and planned without it. Install the newest HQ app there to use it.";

/** For the founder who queued it, and nobody else. */
export const privateLine = (count: number) => count ? (count === 1 ? "One of your own private chats looks related and was left out" : count + " of your own private chats look related and were left out") +
  ", because both founders can read a job. Share " + (count === 1 ? "it" : "them") + " in Research and queue the job again if the planner should know." : "";
