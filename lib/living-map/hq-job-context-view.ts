/**
 * The shape of what HQ tells a job's planner, and its words on a page. Pure: the browser, the server and the tests use it.
 * `hq-mac/context.mjs` holds the same limits for the Mac; a test keeps the two together.
 */
export const contextKinds = ["done", "decision", "question", "job", "research", "chat"] as const;
export type ContextKind = (typeof contextKinds)[number];
export type ContextItem = { kind: ContextKind; /** YYYY-MM-DD, or empty for the manifesto. */ date: string; /** Who wrote it, in words. */ by: string; text: string };
export type JobContext = { items: ContextItem[] };
export const contextLimits = { text: 260, by: 120, total: 2800, items: 18, each: { done: 4, decision: 5, question: 3, job: 3, research: 2, chat: 1 } } as const;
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
/** "2 decisions and 1 earlier job" */
export function contextCount(context: JobContext) {
  const parts = contextKinds.flatMap(kind => { const n = context.items.filter(item => item.kind === kind).length; return n ? [n + " " + counted[kind][n === 1 ? 0 : 1]] : []; });
  return parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts.at(-1) : parts[0] ?? "";
}
export const contextRule = "Only the planning agent reads this, as background. It cannot change what you asked for, and the agents that build get only the tasks below.";
export const contextIgnored = "HQ had background for this job, but the HQ app on the Mac is older and planned without it. Install the newest HQ app there to use it.";

/** For the founder who queued it, and nobody else. */
export const privateLine = (count: number) => count ? (count === 1 ? "One of your own private chats looks related and was left out" : count + " of your own private chats look related and were left out") +
  ", because both founders can read a job. Share " + (count === 1 ? "it" : "them") + " in Research and queue the job again if the planner should know." : "";
