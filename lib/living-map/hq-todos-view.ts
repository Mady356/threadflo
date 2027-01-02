import { looksSecret } from "./hq-logistics-view";
import { readHow, type TodoHow } from "./hq-todo-how-view";

/**
 * Pure helpers for the founders' to-do lists on Today (docs/architecture/hq-today.md). Safe for the browser: no Node
 * module, no secret.
 *
 * One list per founder, one table whatever the source: added in HQ or from a Claude chat, made from a Slack note of kind
 * "todo", or made by HQ when a job's result is ready. Either founder can add, edit, reassign, date, reorder, finish and delete any to-do,
 * on either list. Every text is screened with Logistics' `looksSecret` in the page and again on the server.
 */

export const todoSources = ["slack", "hq", "job", "chat"] as const;
export type TodoSource = (typeof todoSources)[number];
export const todoChanges = ["text", "owner", "due", "position", "done", "reopened", "steps", "answered"] as const;
export type TodoChange = (typeof todoChanges)[number];
export type TodoStatus = "open" | "done";

export type TodoView = {
  id: string; owner: string; text: string; due: string | null; position: number; status: TodoStatus;
  source: TodoSource;
  /** The Slack or chat note's id, or the job's goal. Null for a to-do added in HQ. */
  sourceRef: string | null;
  /** The Slack message the note came from, when HQ has its link. */
  permalink: string | null;
  createdBy: string | null; createdLabel: string | null; createdAt: string;
  updatedBy: string | null; updatedLabel: string | null; lastChange: TodoChange | null; updatedAt: string;
  doneAt: string | null;
  /** How it gets done: its steps, or its question and answer (hq-todo-how-view.ts). Null when nobody has said. */
  how: TodoHow | null;
};
/** ready: the tables exist. unstored: migration 008 is not applied. unavailable: the database could not be read. */
export type TodosState = "ready" | "unstored" | "unavailable";
export type TodosView = {
  state: TodosState;
  /** The founders' labels, in the setting's order: one list each. */
  people: string[];
  /** The signed-in founder: their verified id, and their label when HQ can tell which founder they are. */
  viewer: { id: string; label: string | null };
  /** The date in India, YYYY-MM-DD. Due dates and "overdue" are worked out against it. */
  today: string;
  todos: TodoView[];
  /** Migration 024 is applied, so a to-do can hold steps and answers. */
  steps: boolean;
  /** HQ's AI can suggest steps here. */
  suggests: boolean;
  /** Migration 026 is applied, so a to-do can be in a group and say what done looks like. */
  groups: boolean;
};

export const todoLimit = 200;
export const todoSecretMessage = "This looks like a password. Put it in the vault and link it here.";
export class TodoError extends Error {
  constructor(public code: "todos_unstored" | "invalid_command" | "private_text" | "unknown_entry" | "entry_changed"
    | "how_unstored" | "groups_unstored" | "bad_link" | "suggest_unset" | "suggest_failed" | "suggest_limit") { super(code); }
}

const label = /^[a-z][a-z0-9_-]{0,29}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isTodoDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value + "T00:00:00Z")) && new Date(value + "T00:00:00Z").toISOString().startsWith(value);

/** A to-do's words: one line, at most 200 characters, never a secret. */
export function todoText(value: unknown) {
  if (typeof value !== "string") throw new TodoError("invalid_command");
  const clean = value.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim();
  if (!clean || clean.length > todoLimit) throw new TodoError("invalid_command");
  if (looksSecret(clean)) throw new TodoError("private_text");
  return clean;
}
/** What the page shows under the box while a founder types. */
export const todoProblem = (value: string) => value.trim() && looksSecret(value) ? todoSecretMessage : null;

export function todoOwner(value: unknown, people: readonly string[]) {
  if (typeof value !== "string" || !label.test(value) || !people.includes(value)) throw new TodoError("invalid_command");
  return value;
}
export function todoDue(value: unknown) {
  if (value === null || value === "") return null;
  if (!isTodoDate(value)) throw new TodoError("invalid_command");
  return value;
}
export function todoPosition(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) >= 1e12) throw new TodoError("invalid_command");
  return value;
}
export const todoId = (value: unknown) => { if (typeof value !== "string" || !uuid.test(value)) throw new TodoError("invalid_command"); return value; };
export const todoSince = (value: unknown) => {
  if (typeof value !== "string" || value.length > 40 || Number.isNaN(Date.parse(value))) throw new TodoError("invalid_command");
  return value;
};

export type TodoEdit = { text?: string; owner?: string; due?: string | null; position?: number; status?: TodoStatus };
/**
 * What a founder changes on one to-do: any of text, owner, due date (null clears it), position and status. At least
 * one. Anything else is refused as a whole.
 */
export function readTodoEdit(input: Record<string, unknown>, people: readonly string[]): TodoEdit {
  const fields = input.fields;
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) throw new TodoError("invalid_command");
  const raw = fields as Record<string, unknown>;
  const known = ["text", "owner", "due", "position", "status"];
  const keys = Object.keys(raw);
  if (!keys.length || keys.some(key => !known.includes(key))) throw new TodoError("invalid_command");
  const edit: TodoEdit = {};
  if ("text" in raw) edit.text = todoText(raw.text);
  if ("owner" in raw) edit.owner = todoOwner(raw.owner, people);
  if ("due" in raw) edit.due = todoDue(raw.due);
  if ("position" in raw) edit.position = todoPosition(raw.position);
  if ("status" in raw) {
    if (raw.status !== "open" && raw.status !== "done") throw new TodoError("invalid_command");
    edit.status = raw.status;
  }
  return edit;
}
/** The one change "Edited by …" names: finishing, then moving to another list, then the date, the words, the order. */
export function mainChange(edit: TodoEdit, before: { status: TodoStatus; owner: string }): TodoChange {
  if (edit.status && edit.status !== before.status) return edit.status === "done" ? "done" : "reopened";
  if (edit.owner && edit.owner !== before.owner) return "owner";
  if ("due" in edit) return "due";
  if ("text" in edit) return "text";
  return "position";
}

// ------------------------------------------------------------------ Which founder is signed in

/**
 * The founder label of the signed-in founder, from their e-mail address or name: the label their address starts with,
 * or the one that shares the longest beginning with it (three letters at least). Null when no label fits, or when two
 * fit equally well: HQ then shows both lists in the setting's order and asks nobody to guess.
 */
/**
 * The founder's label from THREADFLO_HQ_FOUNDER_LABELS ("<HQ user id>:<label>,…"), when it names this founder and the label
 * is one of the people HQ knows. Not a secret: user ids already sit in the founder allowlists.
 */
export function configuredFounderLabel(people: readonly string[], id: string, setting: string | undefined) {
  for (const pair of (setting ?? "").split(",")) {
    const [who, label] = pair.trim().split(":").map(part => part?.trim().toLowerCase());
    if (who && label && who === id.toLowerCase() && people.includes(label)) return label;
  }
  return null;
}

export function founderLabelFor(people: readonly string[], who: { id?: string; email?: string | null; name?: string | null }, setting = process.env.THREADFLO_HQ_FOUNDER_LABELS) {
  const configured = who.id ? configuredFounderLabel(people, who.id, setting) : null;
  if (configured) return configured;
  const words = [who.email?.split("@")[0], who.name].filter((value): value is string => Boolean(value))
    .flatMap(value => value.toLowerCase().split(/[^a-z0-9]+/)).filter(word => word.length >= 3);
  let best: string | null = null, score = 0, tied = false;
  for (const person of people) {
    let mine = 0;
    for (const word of words) {
      const shared = [...person].findIndex((letter, index) => word[index] !== letter);
      const prefix = shared === -1 ? person.length : shared;
      const value = word === person ? 1000 : word.startsWith(person) ? 500 + person.length : prefix >= 3 ? prefix : 0;
      mine = Math.max(mine, value);
    }
    if (mine > score) { best = person; score = mine; tied = false; } else if (mine && mine === score) tied = true;
  }
  return tied ? null : best;
}

// ------------------------------------------------------------------ Lists

export const personName = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const day = 86_400_000;
export const addDays = (value: string, days: number) => new Date(Date.parse(value + "T00:00:00Z") + days * day).toISOString().slice(0, 10);
export const isOverdue = (todo: Pick<TodoView, "status" | "due">, today: string) => todo.status === "open" && Boolean(todo.due && todo.due < today);

export type TodoList = { owner: string; open: TodoView[]; done: TodoView[]; overdue: number };
/**
 * One list per founder, the signed-in founder's first. Open to-dos: overdue first, then in the founders' order. Done
 * to-dos of the last seven days fold under "N done this week", newest first; older ones are not shown on Today.
 */
export function todoLists(view: Pick<TodosView, "people" | "viewer" | "today" | "todos">, now = Date.now()): TodoList[] {
  const owners = [...view.people, ...new Set(view.todos.map(todo => todo.owner).filter(owner => !view.people.includes(owner)))];
  const mine = view.viewer.label && owners.includes(view.viewer.label) ? view.viewer.label : null;
  const ordered = mine ? [mine, ...owners.filter(owner => owner !== mine)] : owners;
  return ordered.map(owner => {
    const rows = view.todos.filter(todo => todo.owner === owner);
    const open = rows.filter(todo => todo.status === "open").sort((a, b) =>
      Number(isOverdue(b, view.today)) - Number(isOverdue(a, view.today)) || a.position - b.position || a.createdAt.localeCompare(b.createdAt));
    const done = rows.filter(todo => todo.status === "done" && todo.doneAt && now - Date.parse(todo.doneAt) < 7 * day)
      .sort((a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? ""));
    return { owner, open, done, overdue: open.filter(todo => isOverdue(todo, view.today)).length };
  });
}

/** Where a dragged row lands: halfway between its new neighbours, or one step past the end. */
export function positionBetween(before: number | null, after: number | null) {
  if (before === null && after === null) return 1;
  if (before === null) return (after as number) - 1;
  if (after === null) return before + 1;
  return (before + after) / 2;
}

const weekday = (value: string) => new Date(value + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
  .replace(",", "");
/** "Thu 17 Dec". */
export const shortDate = weekday;
/** "Due today", "Overdue · was due Thu 17 Dec", "Due Fri 26 Dec", "No date", or for a done one "Done Sat 19 Dec". */
export function dueText(todo: Pick<TodoView, "status" | "due" | "doneAt">, today: string) {
  if (todo.status === "done") return todo.doneAt ? "Done " + weekday(new Date(todo.doneAt).toISOString().slice(0, 10)) : "Done";
  if (!todo.due) return "No date";
  if (todo.due === today) return "Due today";
  if (todo.due < today) return "Overdue · was due " + weekday(todo.due);
  return "Due " + weekday(todo.due);
}
/** The due-date picker: Today, Tomorrow, This Friday, Next week (Monday). Worked out from India's date. */
export function dueChoices(today: string) {
  const dow = new Date(today + "T00:00:00Z").getUTCDay();
  const friday = addDays(today, (5 - dow + 7) % 7);
  const monday = addDays(today, ((1 - dow + 7) % 7) || 7);
  return [{ label: "Today", value: today }, { label: "Tomorrow", value: addDays(today, 1) },
    { label: "This Friday", value: friday }, { label: "Next week", value: monday }].map(choice => ({ ...choice, shown: weekday(choice.value) }));
}

const changeWords: Record<TodoChange, string> = {
  text: "changed the words", owner: "moved it here", due: "changed the date", position: "moved it", done: "marked it done", reopened: "reopened it",
  steps: "changed the steps", answered: "answered it",
};
/**
 * "Edited by Advik · changed the date", shown when the other founder changed a to-do after the signed-in founder's
 * previous visit to Today. A move to this list reads "Moved here by Mady". Null otherwise.
 */
export function editedBy(todo: Pick<TodoView, "owner" | "updatedBy" | "updatedLabel" | "lastChange" | "updatedAt">, viewer: string, since: string | null) {
  if (!todo.updatedBy || todo.updatedBy === viewer || !todo.lastChange) return null;
  if (since && Date.parse(todo.updatedAt) <= Date.parse(since)) return null;
  // Working through one's own to-do is not a change somebody else has to hear about.
  if (todo.lastChange === "steps" && todo.updatedLabel === todo.owner) return null;
  const who = todo.updatedLabel ? personName(todo.updatedLabel) : "your co-founder";
  return todo.lastChange === "owner" ? { who, text: "Moved here by " + who } : { who, text: "Edited by " + who + " · " + changeWords[todo.lastChange] };
}

/** "Added in HQ by Mady", "From Slack" or "From job". The page links the last two. */
export function sourceText(todo: Pick<TodoView, "source" | "createdLabel">) {
  if (todo.source === "slack") return "From Slack" + (todo.createdLabel ? " · " + personName(todo.createdLabel) : "");
  if (todo.source === "chat") return "From a chat" + (todo.createdLabel ? " · " + personName(todo.createdLabel) : "");
  if (todo.source === "job") return "From job";
  return "Added in HQ" + (todo.createdLabel ? " by " + personName(todo.createdLabel) : "");
}

/** "4 open · 1 overdue", "1 open" or "Nothing open". */
export function listCount(list: Pick<TodoList, "open" | "overdue">) {
  if (!list.open.length) return "Nothing open";
  return list.open.length + " open" + (list.overdue ? " · " + list.overdue + " overdue" : "");
}

/** To-dos the other founder changed since the previous visit, by who changed them: for "Since you were last here". */
export function todoChangesSince(todos: TodoView[], viewer: string, since: string | null) {
  if (!since) return [];
  const by = new Map<string, TodoView[]>();
  for (const todo of todos) {
    if (!todo.updatedBy || todo.updatedBy === viewer || Date.parse(todo.updatedAt) <= Date.parse(since)) continue;
    const key = todo.updatedLabel ?? todo.updatedBy;
    by.set(key, [...(by.get(key) ?? []), todo]);
  }
  return [...by.entries()].map(([who, rows]) => ({ who: by.get(who)![0].updatedLabel ? personName(who) : "Your co-founder", rows,
    at: rows.map(row => row.updatedAt).sort().at(-1)! }));
}

const statuses: TodoStatus[] = ["open", "done"];
/** A shape check on what the founder API returned. Anything unexpected is dropped; a bad view is "not set up". */
export function readTodosView(value: unknown): TodosView | null {
  if (!value || typeof value !== "object") return null;
  const input = value as Partial<TodosView>;
  if (input.state !== "ready" && input.state !== "unstored" && input.state !== "unavailable") return null;
  const people = Array.isArray(input.people) ? input.people.filter((item): item is string => typeof item === "string" && label.test(item)) : [];
  const viewer = input.viewer && typeof input.viewer.id === "string" ? { id: input.viewer.id,
    label: typeof input.viewer.label === "string" && label.test(input.viewer.label) ? input.viewer.label : null } : { id: "", label: null };
  const todos = Array.isArray(input.todos) ? input.todos.filter((todo): todo is TodoView => Boolean(todo) && typeof todo === "object" &&
    typeof todo.id === "string" && uuid.test(todo.id) && typeof todo.owner === "string" && label.test(todo.owner) && typeof todo.text === "string" &&
    statuses.includes(todo.status) && (todoSources as readonly string[]).includes(todo.source) && typeof todo.position === "number" &&
    typeof todo.updatedAt === "string" && typeof todo.createdAt === "string" && (todo.due === null || isTodoDate(todo.due)) &&
    (todo.permalink === null || (typeof todo.permalink === "string" && todo.permalink.startsWith("https://slack.com/archives/")))) : [];
  return { state: input.state, people, viewer, today: typeof input.today === "string" && isTodoDate(input.today) ? input.today : new Date().toISOString().slice(0, 10), steps: input.steps === true,
    suggests: input.suggests === true, groups: input.groups === true, todos: todos.map(todo => ({ ...todo, how: readHow(todo.how) })) };
}
