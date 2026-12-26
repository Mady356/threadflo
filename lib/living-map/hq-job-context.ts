import type { Pool } from "pg";
import { containsPrivateMaterial } from "@/scripts/engineering-control-plane/phase2/profiles.mjs";
import { jobDelivery } from "./hq-delivery";
import { looksSecret } from "./hq-logistics-view";
import { reasonText } from "./hq-work";
import { manifestoFor } from "./manifesto";
import { contextKinds, contextLimits, detailLimits, isLesson, lessonBy, lessonLimit, readContext, readDetails, type ContextItem, type ContextKind, type JobContext } from "./hq-job-context-view";

/**
 * What HQ knows about a job's map item, gathered when the job is queued and pinned in its packet (docs/architecture/
 * hq-shared-worker.md, "What HQ tells the planner"). Only the planning agent reads it, as data. The Mac copies it into the
 * plan, so the founder who approves can read every word of it and the plan's fingerprint covers it.
 *
 * What holds:
 *  - Both founders see every job, so a recap its author did not share is never in it. How many of the queueing founder's own
 *    were left out is a number for that founder alone. The other founder's are not even counted.
 *  - Each entry says who wrote it. An AI's summary is never passed off as a founder's words, nor a lesson HQ learnt.
 *  - Anything that looks like a secret or a private path is left out whole.
 *  - Nothing found, or a founder who said no: the job is exactly what it was before this existed.
 */

type Db = Pick<Pool, "query">;
type Candidate = ContextItem & { own: boolean; /** The rest of what was saved with it. */ detail?: string | null };

const common = new Set(("the and for with that this from into onto when what which where who how why can could should would will just also not are was were has have had does did " +
  "its it's their they them our your you please make made get let need needs want wants add fix show use using than then there here some any all more most very one two job hq app page").split(" "));
/** The words of a text that say what it is about, without their endings, so "receiving stock" finds "received stock". */
export function topicWords(text: string) {
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(word => !common.has(word))
    .map(word => word.length > 4 ? word.replace(/(?:ings?|ed|es|s)$/, "") : word).filter(word => word.length > 2));
}
const shared = (words: Set<string>, text: string) => { let count = 0; for (const word of topicWords(text)) if (words.has(word)) count++; return count; };

/** One line HQ may hand to an agent and show to both founders, or null. */
function clean(value: unknown, limit: number = contextLimits.text) {
  if (typeof value !== "string") return null;
  if (looksSecret(value) || containsPrivateMaterial(value)) return null;
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, " ").replace(/\b[0-9a-f]{32,64}\b/gi, "…")
    .replace(/[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[A-Za-z]{2,}/g, "[email address]").replace(/\s+/g, " ").trim();
  const cut = text.length > limit ? text.slice(0, limit - 1).trimEnd() + "…" : text;
  return cut && !looksSecret(cut) ? cut : null;
}
const founder = (label: string | null) => label ? "a founder (" + label + ")" : "a founder";

/**
 * Chooses and orders the entries. An entry about the same map item counts; one about another item, or none, needs two of
 * the task's words. Within a kind the closest are kept and shown newest first, so of two decisions that disagree the later
 * one is read first and both carry their date.
 */
export function rankContext(candidates: Candidate[], task: string): JobContext | null {
  const words = topicWords(task), chosen: ContextItem[] = [], seen = new Set<string>();
  let room: number = contextLimits.total;
  for (const kind of contextKinds) {
    const scored = candidates.filter(item => item.kind === kind).map(item => ({ item, words: shared(words, item.text) }))
      .filter(({ item, words: found }) => item.own || found >= 2)
      .map(row => ({ ...row, score: (row.item.own ? 3 : 0) + 2 * row.words }))
      .sort((a, b) => b.score - a.score || b.item.date.localeCompare(a.item.date));
    const kept: ContextItem[] = [];
    for (const { item: { kind: is, date, by, text } } of scored) {
      const same = text.toLowerCase(), size = text.length + by.length + date.length, lesson = isLesson({ kind: is, by });
      if (kept.length >= contextLimits.each[kind] || chosen.length + kept.length >= contextLimits.items) break;
      if (seen.has(same) || size > room) continue;
      // Lessons and earlier jobs share a kind. Neither may take the other's room.
      if (kind === "job" && kept.filter(one => isLesson(one) === lesson).length >= (lesson ? lessonLimit : contextLimits.each.job - lessonLimit)) continue;
      seen.add(same);
      room -= size;
      kept.push({ kind: is, date, by, text });
    }
    // The manifesto's criteria keep their own order.
    chosen.push(...(kind === "done" ? kept.sort((a, b) => candidates.findIndex(item => item.text === a.text) - candidates.findIndex(item => item.text === b.text))
      : kept.sort((a, b) => b.date.localeCompare(a.date))));
  }
  const context = chosen.length ? { items: chosen } : null;
  // The whole is screened once more, as the plan it becomes part of will be.
  return context && readContext(context) && !containsPrivateMaterial(JSON.stringify(context)) ? context : null;
}

/** The longer words saved with the chosen entries, in their order, as far as there is room. Null: none of them has any. */
export function detailsOf(context: JobContext | null, candidates: Candidate[]): string[] | null {
  if (!context) return null;
  let room: number = detailLimits.total;
  const details = context.items.map(item => {
    const from = candidates.find(row => row.kind === item.kind && row.date === item.date && row.by === item.by && row.text === item.text && row.detail);
    const text = clean(from?.detail, Math.min(detailLimits.text, room)) ?? "";
    room -= text.length;
    return room >= 0 ? text : "";
  });
  return readDetails(details, context.items.length) && !containsPrivateMaterial(JSON.stringify(details)) ? details : null;
}

// A table a founder has not created yet, or one that cannot be read, only means there is less to tell.
async function rows<T>(db: Db, table: string, sql: string, values: unknown[]): Promise<T[]> {
  try {
    if (!(await db.query("SELECT to_regclass($1) IS NOT NULL AS found", ["threadflo_hq." + table])).rows[0]?.found) return [];
    return (await db.query(sql, values)).rows as T[];
  } catch (error) {
    console.error("[hq-job-context]", table, (error as { code?: unknown })?.code ?? "unknown");
    return [];
  }
}
const day = (column: string) => `to_char(${column} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')`;

export type Gathered = { context: JobContext | null; details: string[] | null; privateLeftOut: number };
/** Read before the queue's own transaction, so nothing here can hold it up or make it fail. `note`: the draft being queued. */
export async function gatherContext(db: Db, { component, task, founder: asking, note }: { component: string; task: string; founder: string; note: string }): Promise<Gathered> {
  // A V5 objective is not planned by an agent, so nobody would read it.
  if (/^\s*HQ\s*V\d/i.test(task)) return { context: null, details: null, privateLeftOut: 0 };
  type Note = { kind: "decision" | "question"; date: string; label: string | null; text: string | null; detail: string | null; wrote: string; own: boolean };
  type Research = { date: string; label: string | null; title: string; topic: string | null; summary: string; decisions: unknown; questions: unknown; shared: boolean; own: boolean };
  type Recap = { date: string; label: string | null; title: string; recap: string; shared: boolean };
  type Job = { goal: string; date: string; state: string; reason: string | null; objective: string; candidate: unknown };
  type Lesson = { date: string; text: string };
  const [slack, chats, research, recaps, jobs, lessons] = await Promise.all([
    // /hq text is the founder's own. A shortcut's summary was written by a model from a thread other people may have written in.
    rows<Note>(db, "slack_notes", `SELECT kind, ${day("created_at")} AS date, author_label AS label, coalesce(component=$1, false) AS own,
        CASE WHEN edited_at IS NULL AND source='command' THEN coalesce(founder_text, summary) ELSE summary END AS text,
        -- Beside a founder's own /hq words the detail is still the model's, so it is not told as theirs.
        CASE WHEN edited_at IS NULL AND source='command' THEN NULL ELSE detail END AS detail,
        CASE WHEN edited_at IS NOT NULL OR (source='command' AND founder_text IS NOT NULL) THEN 'founder' ELSE 'slack' END AS wrote
      FROM threadflo_hq.slack_notes WHERE deleted_at IS NULL AND NOT withheld AND (kind='decision' OR (kind='question' AND status='open'))
      ORDER BY coalesce(component=$1, false) DESC, created_at DESC LIMIT 120`, [component]),
    rows<Note>(db, "chat_notes", `SELECT kind, ${day("created_at")} AS date, author_label AS label, coalesce(component=$1, false) AS own, summary AS text, detail,
        CASE WHEN edited_at IS NOT NULL THEN 'founder' ELSE 'chat' END AS wrote
      FROM threadflo_hq.chat_notes WHERE deleted_at IS NULL AND (kind='decision' OR (kind='question' AND status='open'))
      ORDER BY coalesce(component=$1, false) DESC, created_at DESC LIMIT 120`, [component]),
    // Shared entries for the job, and the asking founder's own private ones only to count them.
    rows<Research>(db, "research_entries", `SELECT coalesce(to_char(chat_date, 'YYYY-MM-DD'), ${day("created_at")}) AS date, author_label AS label, title, topic, summary, decisions, questions, shared,
        coalesce(component=$1, false) AS own
      FROM threadflo_hq.research_entries WHERE deleted_at IS NULL AND (shared OR author=$2)
      ORDER BY coalesce(component=$1, false) DESC, coalesce(chat_date, created_at::date) DESC LIMIT 200`, [component, asking]),
    rows<Recap>(db, "chat_recaps", `SELECT ${day("updated_at")} AS date, author_label AS label, title, recap, shared
      FROM threadflo_hq.chat_recaps WHERE deleted_at IS NULL AND (shared OR author=$1) ORDER BY updated_at DESC LIMIT 200`, [asking]),
    // Only jobs from notes: every founder may read those. A handoff can belong to one founder's session. Earlier versions of
    // this same task are not earlier jobs.
    rows<Job>(db, "worker_jobs", `SELECT goal::text AS goal, ${day("updated_at")} AS date, state, reason, packet->'spec'->>'objective' AS objective, candidate
      FROM threadflo_hq.worker_jobs WHERE packet->>'kind'='note' AND packet->'knowledge'->'pinned'->'components'->>0=$1
        AND packet->'spec'->>'note' IS DISTINCT FROM $2 AND state IN ('awaiting_delivery', 'failed')
      ORDER BY updated_at DESC LIMIT 20`, [component, note]),
    // What HQ learnt about this part, and what it learnt for every job.
    rows<Lesson>(db, "improve_lessons", `SELECT ${day("updated_at")} AS date, text FROM threadflo_hq.improve_lessons WHERE retired_at IS NULL AND (component=$1 OR component IS NULL)
      ORDER BY coalesce(component=$1, false) DESC, seen DESC, updated_at DESC LIMIT 12`, [component]),
  ]);
  const found: Candidate[] = [];
  const add = (kind: ContextKind, date: string, by: string, value: unknown, own: boolean, detail: string | null = null) => {
    const text = clean(value);
    if (text) found.push({ kind, date, by, text, own, detail });
  };
  const manifesto = manifestoFor(component);
  for (const rule of manifesto?.criteria ?? []) add("done", "", manifesto!.status === "approved" ? "the item’s manifesto" : "the item’s draft manifesto, not approved by a founder", rule.text, true);
  for (const row of [...slack, ...chats]) {
    add(row.kind, row.date, row.wrote === "founder" ? founder(row.label) : row.wrote === "chat" ? "an AI chat, saved by " + founder(row.label)
      : "an AI’s summary of Slack, saved by " + founder(row.label), row.text, row.own, row.detail);
  }
  const words = topicWords(task);
  let privateLeftOut = 0;
  for (const row of research) {
    const lines = (value: unknown) => Array.isArray(value) ? value.slice(0, 8) : [];
    if (!row.shared) {
      if (row.own || shared(words, [row.title, row.topic, row.summary, ...lines(row.decisions), ...lines(row.questions)].join(" ")) >= 2) privateLeftOut++;
      continue;
    }
    const by = "an AI’s recap of an old chat, shared by " + founder(row.label);
    for (const line of lines(row.decisions)) add("decision", row.date, by, line, row.own);
    for (const line of lines(row.questions)) add("question", row.date, by, line, row.own);
    add("research", row.date, by, row.title + ": " + row.summary, row.own);
  }
  for (const row of recaps) {
    if (!row.shared) { if (shared(words, row.title + " " + row.recap) >= 2) privateLeftOut++; continue; }
    // The recap is whole notes long. Its title and opening say what it is; the two-word rule looks at all of it.
    if (shared(words, row.title + " " + row.recap) >= 2) add("chat", row.date, "an AI chat’s recap, shared by " + founder(row.label), row.title + ": " + row.recap, true);
  }
  for (const job of jobs) {
    const delivery = jobDelivery(job);
    add("job", job.date, "HQ", "“" + job.objective.split("\n")[0].slice(0, 120) + "”: " + (job.state === "failed" ? "stopped, because " + reasonText(job.reason)
      : delivery?.state === "opened" ? "finished, draft pull request " + delivery.number : "finished, no pull request") + ".", true);
  }
  for (const lesson of lessons) add("job", lesson.date, lessonBy, lesson.text, true);
  const context = rankContext(found, task);
  return { context, details: detailsOf(context, found), privateLeftOut };
}

/** "Without HQ context", said anywhere in a task or a change in Slack. The words stay in the task: HQ never cuts what a founder wrote. */
export const leavesOutContext = (text: string) => /\b(?:without|no|skip|leave out)\s+(?:the\s+)?hq(?:['’]s)?\s+context\b/i.test(text);
