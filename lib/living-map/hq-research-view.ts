import { looksSecret } from "./hq-logistics-view";
import { sources, sourceNames, type Source } from "./hq-research-import";

/** Shapes and checks of Research (docs/architecture/hq-research.md). Safe for the browser: no Node module, no secret. */

export const researchLimits = { title: 120, topic: 60, summary: 600, rows: 8, row: 240, text: 24_000 } as const;
export type RecapFields = { title: string; topic: string | null; component: string | null; summary: string; decisions: string[]; ideas: string[]; questions: string[] };
export type ResearchEntry = RecapFields & {
  id: string; /** import: made here from an export. chat: saved by a connected chat (hq_save_chat). */ kind: "import" | "chat";
  app: string; source: Source | null; ref: string | null; date: string | null; label: string | null; mine: boolean; shared: boolean; version: string };
export type ResearchView = { state: "ready" | "unstored" | "unavailable"; /** Whether an outside model can write recaps now. */ model: boolean; entries: ResearchEntry[] };
export type Disagreement = { topic: string; a: { id: string; title: string; says: string }; b: { id: string; title: string; says: string }; private: boolean };

export class ResearchError extends Error { constructor(public code: string) { super(code); } }
const messages: Record<string, string> = {
  private_text: "Something in it looks like a password, a key or a private path. Take it out first.",
  too_many: "That is a lot of chats in a short time. Try again in an hour.",
  model_unavailable: "The outside model isn’t available right now. You can write the recap yourself.",
  model_refused: "The outside model gave no usable answer. Try again, or write the recap yourself.",
  changed: "This entry changed since you opened it. Close it and open it again.",
  unknown_entry: "This entry isn’t there any more.", research_unstored: "HQ’s database is missing the Research tables (migration 014).",
  too_few: "There have to be at least two entries to compare.", invalid_command: "HQ did not accept that. Check that the title and summary are filled in.",
};
export const researchMessage = (code: unknown) => messages[String(code)] ?? "HQ couldn’t do that right now. Try again in a moment.";

const object = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
// eslint-disable-next-line no-control-regex
const controls = /[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g;
const clean = (value: unknown) => typeof value === "string" ? value.replace(controls, " ").replace(/\s+/g, " ").trim() : null;
function text(value: unknown, limit: number, needed: boolean) {
  const line = value === null || value === undefined ? "" : clean(value);
  if (line === null || line.length > limit || (needed && !line)) throw new ResearchError("invalid_command");
  if (looksSecret(line)) throw new ResearchError("private_text");
  return line || null;
}
function rows(value: unknown) {
  if (!Array.isArray(value) || value.length > researchLimits.rows) throw new ResearchError("invalid_command");
  return value.map(row => text(row, researchLimits.row, false)).filter((row): row is string => row !== null);
}
/** A recap's words, from a founder or from the model: closed fields, bounded, one line each, never a secret, and only a real map item. */
export function readRecap(value: unknown, items: ReadonlySet<string>): RecapFields {
  const input = object(value);
  if (!input) throw new ResearchError("invalid_command");
  const component = input.component ?? null;
  if (component !== null && (typeof component !== "string" || !items.has(component))) throw new ResearchError("invalid_command");
  return { title: text(input.title, researchLimits.title, true)!, topic: text(input.topic, researchLimits.topic, false), component: component as string | null,
    summary: text(input.summary, researchLimits.summary, true)!, decisions: rows(input.decisions), ideas: rows(input.ideas), questions: rows(input.questions) };
}
/** The recap as one text: what a connected chat reads and what two entries are compared by. */
export const recapText = (entry: RecapFields) => [entry.summary, ...([["Decided", entry.decisions], ["Ideas", entry.ideas], ["Open questions", entry.questions]] as const)
  .filter(([, list]) => list.length).map(([name, list]) => name + ":\n" + list.map(row => "- " + row).join("\n"))].join("\n\n");

export const isSource = (value: unknown): value is Source => sources.includes(value as Source);
export const appName = (source: Source) => sourceNames[source];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** A shape check on what HQ returned. */
export function readResearchView(value: unknown): ResearchView | null {
  const input = object(value), list = (entry: unknown) => Array.isArray(entry) && entry.every(row => typeof row === "string");
  if (!input || !["ready", "unstored", "unavailable"].includes(String(input.state)) || !Array.isArray(input.entries)) return null;
  return { state: input.state as ResearchView["state"], model: input.model === true, entries: input.entries.filter((item): item is ResearchEntry => {
    const entry = object(item);
    return Boolean(entry && uuid.test(String(entry.id)) && typeof entry.title === "string" && typeof entry.summary === "string" && list(entry.decisions) && list(entry.ideas) && list(entry.questions) && typeof entry.version === "string");
  }) };
}

export const noTopic = "No topic yet";
export function filterEntries(entries: ResearchEntry[], { query = "", app = "", item = "" }) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter(entry => (!app || (app === "shared" ? entry.shared : entry.app === app)) && (!item || entry.component === item) &&
    terms.every(term => (entry.title + " " + (entry.topic ?? "") + " " + recapText(entry)).toLowerCase().includes(term)));
}
/** By topic, whatever its capitals. The topic with the newest chat first, and entries without one last. */
export function byTopic(entries: ResearchEntry[]) {
  const groups = new Map<string, { topic: string; entries: ResearchEntry[] }>();
  for (const entry of [...entries].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.title.localeCompare(b.title))) {
    const topic = entry.topic ?? noTopic, key = topic.toLowerCase(), group = groups.get(key) ?? { topic, entries: [] };
    group.entries.push(entry);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => Number(a.topic === noTopic) - Number(b.topic === noTopic));
}
/** What a row says under the title. */
export function entryLine(entry: ResearchEntry) {
  const first = entry.decisions[0] ? "Decided: " + entry.decisions[0] : entry.ideas[0] ? "Idea: " + entry.ideas[0] : entry.summary;
  return first + (entry.questions.length ? " · " + entry.questions.length + (entry.questions.length === 1 ? " open question" : " open questions") : "");
}
