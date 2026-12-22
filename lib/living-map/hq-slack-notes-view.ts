/**
 * Pure helpers for HQ notes from Slack (docs/architecture/hq-slack.md, "Notes"). Safe for the browser: no Node module,
 * no secret. A founder tells HQ which Slack message matters, with the "Send to HQ" shortcut or `/hq`; HQ keeps it as a
 * note: a decision, a question, a to-do or a job draft. Nothing in a note approves, queues or runs anything. A job draft
 * becomes a job only when a founder presses "Queue this job" in HQ, or gives HQ the task in Slack (hq-slack-plans.ts). Its plan then still needs a founder's approval and the Mac's go-ahead.
 */

import { draftLoop } from "./hq-loop";

export const noteKinds = ["decision", "question", "todo", "job"] as const;
export type NoteKind = (typeof noteKinds)[number];
export const isNoteKind = (value: unknown): value is NoteKind => typeof value === "string" && (noteKinds as readonly string[]).includes(value);
export type NoteStatus = "open" | "answered" | "done";
/** How HQ understood the note: by the model, from the founder's own words, or still reading it. */
export type NoteUnderstood = "pending" | "model" | "fallback";

export type NoteView = {
  id: string; kind: NoteKind; source: "shortcut" | "command" | "chat";
  summary: string; detail: string | null;
  component: string | null; owner: string | null; due: string | null;
  confidence: "high" | "low" | null; understood: NoteUnderstood; withheld: boolean;
  status: NoteStatus; queuedGoal: string | null;
  /** The Slack message the note was made from, or HQ's acknowledgement for `/hq`. Null until Slack has answered. */
  permalink: string | null;
  author: string | null; at: string; editedAt: string | null;
};
export type NotesState = "ready" | "unset" | "unstored";
export type NotesView = { state: NotesState; founders: string[]; notes: NoteView[] };

export const noteKindLabel: Record<NoteKind, string> = { decision: "Decision", question: "Question", todo: "To-do", job: "Job draft" };
/** "a decision", "a question", "a to-do", "a job draft": as the acknowledgement in Slack says it. */
export const noteKindPhrase: Record<NoteKind, string> = { decision: "a decision", question: "a question", todo: "a to-do", job: "a job draft" };

export const notesBoundary = "Saved only when a founder sends something to HQ, from Slack or a connected chat. Nothing in a note approves or runs anything: a job runs only after a founder queues it, its plan is approved and the Mac gives its go-ahead.";

/** A note a founder added from a Claude chat (docs/architecture/hq-chat-connector.md) rather than from Slack. */
export const isChatNote = (note: Pick<NoteView, "source">) => note.source === "chat";
/** "Slack", "chats" or "Slack and chats": where the notes shown together came from. */
export function notesFrom(notes: Pick<NoteView, "source">[]) {
  const chats = notes.some(isChatNote), slack = notes.some(note => !isChatNote(note));
  return chats ? slack ? "Slack and chats" : "chats" : "Slack";
}

/** What the notes card says before it can show anything. Never a value, only which setting is missing. */
export function notesStateText(view: Pick<NotesView, "state">) {
  if (view.state === "ready") return "Send a Slack message to HQ with the “Send to HQ” shortcut, or type /hq decision, /hq question, /hq todo or /hq job.";
  if (view.state === "unstored") return "HQ isn’t set up for notes yet: its database is missing the notes table (migration 006).";
  return "Notes from Slack aren’t set up on this HQ yet: THREADFLO_HQ_SLACK_FOUNDERS or a Slack setting is missing. See docs/architecture/hq-slack.md.";
}

/** Why a note sits where it does, or how HQ read it, in a few words. Empty when there is nothing to say. */
export function noteUnderstoodText(note: Pick<NoteView, "understood" | "confidence" | "withheld" | "at">, now = Date.now()) {
  if (note.withheld) return "HQ withheld part of the Slack text because it looked like a file path or a key. Read it in Slack.";
  if (note.understood === "pending") return now - Date.parse(note.at) < 120_000 ? "HQ is still reading this." : "HQ couldn’t read this one. It kept the founder’s own words.";
  if (note.understood === "fallback") return "Saved with the founder’s own words. HQ’s reader wasn’t available.";
  if (note.confidence === "low") return "HQ wasn’t sure where this belongs.";
  return "";
}

export const isOpenNote = (note: Pick<NoteView, "status">) => note.status === "open";
export const isUnfiledNote = (note: Pick<NoteView, "component">) => !note.component;

/** Notes for one place, grouped as the item brief shows them. Decisions newest first; open questions and to-dos first. */
export function groupNotes(notes: NoteView[]) {
  const newest = (a: NoteView, b: NoteView) => b.at.localeCompare(a.at);
  const openFirst = (a: NoteView, b: NoteView) => Number(b.status === "open") - Number(a.status === "open") || newest(a, b);
  return {
    decisions: notes.filter(note => note.kind === "decision").sort(newest),
    questions: notes.filter(note => note.kind === "question").sort(openFirst),
    todos: notes.filter(note => note.kind === "todo").sort((a, b) => openFirst(a, b) || (a.due ?? "9").localeCompare(b.due ?? "9")),
    jobs: notes.filter(note => note.kind === "job").sort(newest),
  };
}

/**
 * Today: open to-dos (soonest due first), open questions, decisions of the last fourteen days, and every open note
 * that is not filed under an item yet.
 */
export function todayNotes(notes: NoteView[], now = Date.now()) {
  const recent = now - 14 * 86_400_000;
  const filed = notes.filter(note => note.component);
  return {
    todos: filed.filter(note => note.kind === "todo" && note.status === "open").sort((a, b) => (a.due ?? "9").localeCompare(b.due ?? "9") || b.at.localeCompare(a.at)),
    questions: filed.filter(note => note.kind === "question" && note.status === "open").sort((a, b) => b.at.localeCompare(a.at)),
    decisions: filed.filter(note => note.kind === "decision" && Date.parse(note.at) >= recent).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8),
    unfiled: notes.filter(note => !note.component && (note.status === "open" || note.kind === "decision")).sort((a, b) => b.at.localeCompare(a.at)),
  };
}

/** Job drafts not queued yet, newest first, for Work. */
export const jobDrafts = (notes: NoteView[]) => notes.filter(note => note.kind === "job" && note.status === "open" && !note.queuedGoal)
  .sort((a, b) => b.at.localeCompare(a.at));

/** The objective a founder sees, and may edit, before queueing a job draft: the summary, then the detail. */
export const draftObjective = (note: Pick<NoteView, "summary" | "detail">) => {
  // A loop a chat suggested fills in the form instead: it is a limit, not part of the work.
  const { detail } = draftLoop(note.detail);
  return (note.summary + (detail ? "\n\n" + detail : "")).slice(0, 850);
};
export const objectiveLimit = 850;

/** "Mady · due 24 Dec" for a to-do. */
export function todoLine(note: Pick<NoteView, "owner" | "due">) {
  const due = note.due ? "due " + new Date(note.due + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : "";
  return [note.owner ? note.owner.charAt(0).toUpperCase() + note.owner.slice(1) : "No owner", due].filter(Boolean).join(" · ");
}

const statuses: NoteStatus[] = ["open", "answered", "done"];
const understood: NoteUnderstood[] = ["pending", "model", "fallback"];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A shape check on what the founder API returned. Anything unexpected is dropped, and a bad view is "not set up". */
export function readNotesView(value: unknown): NotesView {
  const input = value && typeof value === "object" ? value as Partial<NotesView> : {};
  const state = input.state === "ready" || input.state === "unstored" ? input.state : "unset";
  const notes = Array.isArray(input.notes) ? input.notes.filter((note): note is NoteView => Boolean(note) && typeof note === "object" &&
    typeof note.id === "string" && uuid.test(note.id) && isNoteKind(note.kind) && typeof note.summary === "string" && statuses.includes(note.status) &&
    understood.includes(note.understood) && typeof note.at === "string" &&
    (note.permalink === null || (typeof note.permalink === "string" && note.permalink.startsWith("https://slack.com/archives/")))) : [];
  return { state, founders: Array.isArray(input.founders) ? input.founders.filter(item => typeof item === "string") : [], notes };
}
