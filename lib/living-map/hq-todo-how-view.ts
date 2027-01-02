import { fileLimits, isFileCategory, type FileCategory } from "./hq-files-view";
import { looksSecret } from "./hq-logistics-view";

/**
 * How a to-do gets done, on Today itself (docs/architecture/hq-today.md, "Finishing a to-do in place"; Figma page 13,
 * frames 123 and 124). Pure and safe for the browser. A to-do is a list of steps, a question to answer, or a yes or no.
 */

export const todoAsks = ["steps", "answer", "choice"] as const;
export type TodoAsk = (typeof todoAsks)[number];
export type TodoStep = {
  id: string; text: string;
  /** Where the step's button goes: another site, or a page of HQ. */ link: string | null; button: string | null;
  /** The step is to add files here. `count` is how many are wanted, when somebody said. */ files: { category: FileCategory; count: number | null } | null;
  /** HQ's ids of the files added for it. */ stored: string[];
  done: boolean;
};
export type TodoHow = {
  ask: TodoAsk; steps: TodoStep[]; suggested: boolean;
  answer: string | null; answeredLabel: string | null; answeredAt: string | null; seen: boolean;
  /** The to-do that waits for this answer. */ parent: string | null;
  /** HQ is writing the steps now. */ writing: boolean;
  /** The heading it is listed under (migration 026). */ topic: string | null;
  /** What finished looks like, in the founders' words. */ doneWhen: string | null;
};
export const howLimits = { steps: 12, text: 200, button: 24, link: 400, answer: 800, files: 100, count: 500, suggestions: 60, topic: 40, doneWhen: 300 } as const;
export class HowError extends Error {
  constructor(public code: "invalid_command" | "private_text" | "bad_link") { super(code); }
}

/** Pages a step can open by name. HQ's AI may only choose from these, so it can never send anyone to an address it made up. */
export const places: { id: string; label: string; href: string; what: string }[] = [
  { id: "hq-work", label: "Open Work", href: "/internal/control-room/map?area=work", what: "HQ: jobs, plans to approve, Macs and job pickup" },
  { id: "hq-sales", label: "Open Sales", href: "/internal/control-room/map?area=sales", what: "HQ: people Threadflo has reached out to" },
  { id: "hq-files", label: "Open Documents", href: "/internal/control-room/map?area=logistics#logistics-documents", what: "HQ: accounts, costs and stored files" },
  { id: "hq-connections", label: "Open Connections", href: "/internal/control-room/map?area=connect", what: "HQ: how to connect Slack, Gmail, WhatsApp, a Mac, Claude, ChatGPT and Gemini" },
  { id: "app", label: "Open Threadflo", href: "https://app.threadflo.in", what: "the app shops use" },
  { id: "openai-billing", label: "Open billing", href: "https://platform.openai.com/settings/organization/billing/overview", what: "OpenAI: add credit" },
  { id: "openai-limits", label: "Open limits", href: "https://platform.openai.com/settings/organization/limits", what: "OpenAI: monthly spending limit" },
  { id: "vercel", label: "Open Vercel", href: "https://vercel.com/dashboard", what: "Vercel: settings and releases" },
  { id: "supabase", label: "Open Supabase", href: "https://supabase.com/dashboard", what: "Supabase: databases and the SQL editor" },
  { id: "github", label: "Open GitHub", href: "https://github.com/Mady356/threadflo", what: "GitHub: the code and pull requests" },
  { id: "meta", label: "Open Meta", href: "https://business.facebook.com/settings", what: "Meta Business: verification and app review" },
];

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, stepId = /^[a-z0-9]{6,16}$/;
const line = (value: string) => value.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim();
const words = (value: unknown, limit: number) => {
  if (typeof value !== "string") throw new HowError("invalid_command");
  const clean = line(value);
  if (!clean || clean.length > limit) throw new HowError("invalid_command");
  if (looksSecret(clean)) throw new HowError("private_text");
  return clean;
};
/** A page of HQ, or a whole https address with no name, password or key in it. */
export function stepLink(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || value.length > howLimits.link || /[\s\\]/.test(value.trim())) throw new HowError("bad_link");
  const given = value.trim();
  if (/^\/internal\/control-room\/[A-Za-z0-9/_?=&#.:-]*$/.test(given)) return given;
  let url: URL;
  try { url = new URL(given); } catch { throw new HowError("bad_link"); }
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) throw new HowError("bad_link");
  if (looksSecret(url.toString())) throw new HowError("private_text");
  return url.toString();
}
export const newStepId = () => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(8)), byte => (byte % 36).toString(36)).join("");

/**
 * Steps as a founder, a chat or HQ's AI wrote them. `before` is what is stored: a step that keeps its id keeps its files
 * and whether it is done, whatever the caller says about either.
 */
export function readSteps(value: unknown, before: readonly TodoStep[] = []): TodoStep[] {
  if (!Array.isArray(value) || !value.length || value.length > howLimits.steps) throw new HowError("invalid_command");
  const seen = new Set<string>();
  return value.map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new HowError("invalid_command");
    const raw = item as Record<string, unknown>;
    if (Object.keys(raw).some(key => !["id", "text", "link", "button", "files", "stored", "done"].includes(key))) throw new HowError("invalid_command");
    const old = typeof raw.id === "string" ? before.find(step => step.id === raw.id) : undefined;
    const id = old && !seen.has(old.id) ? old.id : newStepId();
    seen.add(id);
    const files = raw.files === null || raw.files === undefined ? null : readWanted(raw.files);
    const link = files ? null : stepLink(raw.link);
    const button = link && raw.button !== null && raw.button !== undefined && raw.button !== "" ? words(raw.button, howLimits.button) : null;
    return { id, text: words(raw.text, howLimits.text), link, button, files, stored: files && old ? old.stored : [], done: old?.done ?? false };
  });
}
function readWanted(value: unknown): { category: FileCategory; count: number | null } {
  if (!value || typeof value !== "object") throw new HowError("invalid_command");
  const { category, count = null } = value as { category?: unknown; count?: unknown };
  if (!isFileCategory(category) || (count !== null && (!Number.isInteger(count) || (count as number) < 1 || (count as number) > howLimits.count))) throw new HowError("invalid_command");
  return { category, count: count as number | null };
}
/** A group's name, or what done looks like: one plain line, never a secret. Empty or null takes it away. */
const about = (limit: number) => (value: unknown) => value === null || value === "" ? null : words(value, limit);
export const readTopic = about(howLimits.topic), readDoneWhen = about(howLimits.doneWhen);
/** The groups in use, as first written, whatever the capitals. */
export const topicsOf = (todos: readonly { status: string; how: Pick<TodoHow, "topic"> | null }[]) => {
  const seen = new Map<string, string>();
  for (const todo of todos) if (todo.status === "open" && todo.how?.topic && !seen.has(todo.how.topic.toLowerCase())) seen.set(todo.how.topic.toLowerCase(), todo.how.topic);
  return [...seen.values()];
};
/**
 * One founder's open to-dos as the list shows them: what is due on top, then each group under its heading in the order
 * the founder's list has them, then the ones in no group. `grouped` is false while nothing on the list is in a group.
 */
export function groupTodos<T extends { due: string | null; how: Pick<TodoHow, "topic"> | null }>(open: readonly T[], today: string) {
  const due = open.filter(todo => todo.due && todo.due <= today), later = open.filter(todo => !due.includes(todo)), groups = new Map<string, { name: string; todos: T[] }>();
  for (const todo of later) if (todo.how?.topic) { const key = todo.how.topic.toLowerCase(); groups.set(key, { name: groups.get(key)?.name ?? todo.how.topic, todos: [...groups.get(key)?.todos ?? [], todo] }); }
  return { due, groups: [...groups.entries()].map(([key, group]) => ({ key, ...group })), rest: later.filter(todo => !todo.how?.topic), grouped: open.some(todo => todo.how?.topic) };
}
/** An answer: up to 800 characters, line breaks kept, never a secret. */
export function readAnswer(value: unknown) {
  if (typeof value !== "string") throw new HowError("invalid_command");
  const clean = value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (!clean || clean.length > howLimits.answer) throw new HowError("invalid_command");
  if (looksSecret(clean)) throw new HowError("private_text");
  return clean;
}
export const fileIds = (value: unknown) => {
  if (!Array.isArray(value) || !value.length || value.length > howLimits.files || !value.every(id => typeof id === "string" && uuid.test(id))) throw new HowError("invalid_command");
  return [...new Set(value as string[])];
};

/** What the page may trust of what came back. Anything odd is dropped. */
export function readHow(value: unknown): TodoHow | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<TodoHow>;
  if (!todoAsks.includes(raw.ask as TodoAsk)) return null;
  const text = (item: unknown) => typeof item === "string" ? item : null;
  const steps = (Array.isArray(raw.steps) ? raw.steps : []).flatMap((step): TodoStep[] => {
    if (!step || typeof step !== "object" || typeof step.text !== "string" || typeof step.id !== "string" || !stepId.test(step.id)) return [];
    let link: string | null = null, files: TodoStep["files"] = null;
    try { link = stepLink(step.link); files = step.files ? readWanted(step.files) : null; } catch { /* shown without its button */ }
    return [{ id: step.id, text: step.text, link, button: text(step.button), files, stored: Array.isArray(step.stored) ? step.stored.filter(id => typeof id === "string" && uuid.test(id)) : [], done: step.done === true }];
  });
  return { ask: raw.ask as TodoAsk, steps, suggested: raw.suggested === true, answer: text(raw.answer), answeredLabel: text(raw.answeredLabel), answeredAt: text(raw.answeredAt), seen: raw.seen === true,
    parent: typeof raw.parent === "string" && uuid.test(raw.parent) ? raw.parent : null, writing: raw.writing === true,
    topic: text(raw.topic)?.slice(0, howLimits.topic) || null, doneWhen: text(raw.doneWhen)?.slice(0, howLimits.doneWhen) || null };
}

// ------------------------------------------------------------------ Words

const name = (label: string) => label.charAt(0).toUpperCase() + label.slice(1);
type Asked = { id: string; owner: string; text: string; status: "open" | "done"; source: string; createdLabel: string | null; how: TodoHow | null };
/** What the to-do asks for. One that ends with a question mark is a question until somebody says otherwise. */
export const askOf = (todo: Pick<Asked, "text" | "how">): TodoAsk => todo.how?.ask ?? (/\?["”’)]?$/.test(todo.text) ? "answer" : "steps");
/** The questions asked because of this to-do, oldest first. */
export const askedFor = <T extends Asked>(todo: Pick<Asked, "id">, todos: readonly T[]) => todos.filter(item => item.how?.parent === todo.id);
export const waitingFor = <T extends Asked>(todo: Pick<Asked, "id">, todos: readonly T[]) => askedFor(todo, todos).find(item => item.status === "open");
/** The founder who wants to know, when it is somebody else than the one asked. */
export const asker = (todo: Pick<Asked, "owner" | "createdLabel">) => todo.createdLabel && todo.createdLabel !== todo.owner ? todo.createdLabel : null;

/** The small line under a to-do: "Step 2 of 3", "8 of 20", "Question from Maadhavan", "Yes or no", "Waiting on Advik". */
export function howText(todo: Asked, todos: readonly Asked[]): string | null {
  if (todo.status === "done") return null;
  const waits = waitingFor(todo, todos);
  if (waits) return "Waiting on " + name(waits.owner);
  const ask = askOf(todo), from = asker(todo);
  if (ask === "choice") return todo.how?.answer ?? "Yes or no";
  if (ask === "answer") return from ? "Question from " + name(from) : "Question";
  const steps = todo.how?.steps ?? [];
  if (!steps.length) return todo.how?.writing ? "Writing the steps…" : null;
  const at = steps.findIndex(step => !step.done), now = steps[at];
  if (now?.files?.count && now.stored.length) return now.stored.length + " of " + now.files.count + " added";
  if (at <= 0) return steps.length === 1 ? "1 step" : steps.length + " steps";
  return "Step " + (at + 1) + " of " + steps.length;
}
/** Answers this founder asked for and has not read. */
export const answersFor = <T extends Asked>(label: string | null, todos: readonly T[]) => !label ? [] : todos.filter(todo =>
  todo.how?.answeredAt && !todo.how.seen && todo.how.answeredLabel !== label && todo.createdLabel === label);

/** What the page shows under a step's or an answer's box while a founder types. */
export const linkProblem = (value: string) => { try { stepLink(value); return null; } catch (error) { return (error as HowError).code === "private_text" ? "This link holds a key or a password. Leave it out." : "Use a whole address that starts with https://."; } };
export const fileTooBig = (bytes: number) => bytes > fileLimits.bytes;
