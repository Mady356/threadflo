import type { Pool } from "pg";
import { insertNote } from "./hq-slack-notes";
import { todoFromNote } from "./hq-todos";
import { todoLimit } from "./hq-todos-view";

/**
 * To-dos a founder gives HQ in the channel: "@HQ To do: Advik: 1. Slides … deadline this Friday". Read by plain rules, with no
 * model, so it works whenever Slack does, and HQ says back exactly what it saved. It adds to-dos only: no job, no approval.
 */
export type TodoItem = { owner: string; text: string; due: string | null };
export type TodoList = { items: TodoItem[]; skipped: string[] } | { problem: string };

const word = String.raw`to[\s-]?dos?`;
/** Whether the message is about to-dos at all: it starts with "to do", or names a to-do list. */
export const aboutTodos = (text: string) => new RegExp(String.raw`^\s*(?:(?:my|our|new|add)\s+)?${word}(?:\s+lists?)?\s*(?::|-|\n|$)|\b${word}\s+lists?\b`, "i").test(text);

const days = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"], months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const iso = (date: Date) => date.toISOString().slice(0, 10);
const datePattern = String.raw`today|tomorrow|(?:(?:this|next|upcoming|coming|the)\s+)*(?:sun|mon|tues|wednes|thurs|fri|satur)day|\d{4}-\d{2}-\d{2}|\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?`;
/** A day in words as a date. A weekday is the next one after today; a date already past this year is next year's. */
export function dayOf(words: string, today: string): string | null {
  const text = words.toLowerCase().trim(), now = new Date(today + "T00:00:00Z");
  const ahead = (count: number) => iso(new Date(now.getTime() + count * 86_400_000));
  if (text === "today") return today;
  if (text === "tomorrow") return ahead(1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) { const date = new Date(text + "T00:00:00Z"); return !Number.isNaN(date.getTime()) && iso(date) === text ? text : null; }
  const weekday = days.findIndex(day => text.endsWith(day));
  if (weekday >= 0) return ahead((weekday - now.getUTCDay() + 7) % 7 || 7);
  const month = months.findIndex(name => new RegExp(`\\b${name}`).test(text)), day = Number(/\d{1,2}/.exec(text)?.[0]);
  if (month < 0 || !day) return null;
  for (const year of [now.getUTCFullYear(), now.getUTCFullYear() + 1]) {
    const date = new Date(Date.UTC(year, month, day));
    if (date.getUTCMonth() !== month) return null;
    if (iso(date) >= today) return iso(date);
  }
  return null;
}

// What the founders call each other when it is not the label itself.
const nicknames: Record<string, string> = { mady: "maadhavan", madhavan: "maadhavan", madhav: "maadhavan" };
/** Whose list: a founder's label, its first letters, or "me". Null for anybody else. */
export function personOf(name: string, people: readonly string[], author: string): string | null {
  const said = name.toLowerCase().replace(/[’']s$/, "").trim(), first = said.split(/\s+/)[0] ?? "";
  if (/^(?:me|i|my|mine|myself)$/.test(said)) return author;
  const known = people.find(person => person === first || (first.length >= 3 && person.startsWith(first)));
  const other = Object.entries(nicknames).find(([nick, full]) => (nick === first && people.includes(full)) || (full === first && people.includes(nick)));
  return known ?? (other ? people.includes(other[1]) ? other[1] : other[0] : null);
}

/** The to-dos in a founder's message, or null when it holds no list HQ can read surely. */
export function readTodos(text: string, { people, author, today }: { people: readonly string[]; author: string; today: string }): TodoList | null {
  if (!aboutTodos(text)) return null;
  const lines = text.split("\n").map(line => line.trim()).filter(Boolean);
  const bullet = /^(?:\d{1,2}[.)]|[-–•*◦▪])\s+(.+)$/, listed = lines.some(line => bullet.test(line));
  const end = new RegExp(String.raw`[\s,(]*\b(?:due|by|before|deadline)(?:\s+(?:on|by|of|is))?\s*:?\s+(${datePattern})\)?[\s.]*$`, "i"), anyDay = new RegExp(String.raw`\b(${datePattern})\b`, "i");
  const items: TodoItem[] = [], skipped: string[] = [];
  let owner = author, due: string | null = null;
  const add = (raw: string, who: string) => {
    const own = end.exec(raw), day = own && dayOf(own[1], today);
    const words = (day ? raw.slice(0, own!.index) : raw).trim();
    if (words) items.push({ owner: who, text: words, due: day || null });
  };
  // "Add call the dyer to Advik's to-do list by Friday", on its own.
  const sentence = lines.length === 1 && new RegExp(String.raw`^(?:please\s+)?(?:add|put)\s+(.+?)\s+(?:to|on|in)\s+(.+?)\s+${word}(?:\s+lists?)?\b(.*)$`, "i").exec(lines[0]);
  if (sentence) {
    const who = personOf(sentence[2], people, author);
    if (!who || /^(?:this|these|that|it|them)$/i.test(sentence[1])) return null;
    const day = anyDay.exec(sentence[3]);
    return { items: [{ owner: who, text: sentence[1], due: day ? dayOf(day[1], today) : null }], skipped };
  }
  for (const [at, raw] of lines.entries()) {
    let line = raw;
    if (at === 0) {
      line = line.replace(new RegExp(String.raw`^(?:(?:my|our|new|add)\s+)?${word}(?:\s+lists?)?\s*[:-]?\s*`, "i"), "");
      if (!line) continue;
    }
    const marked = bullet.exec(line);
    if (marked) { add(marked[1], owner); continue; }
    // "Advik:" or "Advik" alone starts that founder's part; "Advik: slides" is one to-do of theirs.
    const named = /^([\p{L}][\p{L}'’ ]{0,40}?)\s*(?::\s*(.*))?$/u.exec(line);
    const who = named && personOf(named[1], people, author);
    if (who && (named[2] !== undefined || named[1].trim().split(/\s+/).length <= 2)) { owner = who; if (named[2]) add(named[2], owner); continue; }
    if (named && named[2] === "" && listed) return { problem: `I don’t know whose list “${named[1]}” is. Use ${people.join(" or ")}. Nothing was added.` };
    if (new RegExp(String.raw`\b(?:add|put)\b.*\b(?:${word}|lists?)\b|^(?:deadline|due|by|all due|everything)\b`, "i").test(line)) {
      const day = anyDay.exec(line);
      if (day) due = dayOf(day[1], today);
      else if (/\b(?:deadline|due)\b/i.test(line)) skipped.push(line);
      continue;
    }
    if (listed) skipped.push(line); else add(line, owner);
  }
  if (!items.length) return null;
  if (items.length > 20) return { problem: "That is more than 20 to-dos. Send them in two messages. Nothing was added." };
  const long = items.find(item => item.text.length > todoLimit);
  if (long) return { problem: `“${long.text.slice(0, 40)}…” is longer than ${todoLimit} characters. Shorten it and send the list again. Nothing was added.` };
  return { items: items.map(item => ({ ...item, due: item.due ?? due })), skipped };
}

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const shown = (due: string) => new Date(due + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
/** What HQ says back: every to-do as saved, so a misreading is seen at once. */
export function todosSaved({ items, skipped }: { items: TodoItem[]; skipped: string[] }, link: string) {
  const owners = [...new Set(items.map(item => item.owner))];
  return [`Added ${items.length === 1 ? "1 to-do" : items.length + " to-dos"} to Today in HQ · <${link}|Open HQ>`,
    ...owners.map(owner => `*${capital(owner)}*\n` + items.filter(item => item.owner === owner).map(item => `• ${escape(item.text)}${item.due ? " · due " + shown(item.due) : ""}`).join("\n")),
    ...(skipped.length ? ["Not added, because HQ wasn’t sure what it meant: " + skipped.map(line => `“${escape(line.slice(0, 120))}”`).join(", ")] : [])].join("\n");
}

type From = { eventId: string; channel: string; ts: string; threadTs: string | null; user: string; label: string };
/** Each to-do as its own note and to-do, like one sent with `/hq todo`. The same message twice adds nothing new. */
export async function saveTodos(db: Pool, items: TodoItem[], from: From) {
  let added = 0;
  for (const [at, item] of items.entries()) {
    const note = await insertNote(db, { key: `cmd:${from.eventId}.${at + 1}`, kind: "todo", source: "command", channel: from.channel, ts: from.ts, threadTs: from.threadTs, author: from.user,
      authorLabel: from.label, founderText: item.text, withheld: false, summary: item.text });
    if (note === "unstored") return "unstored";
    if (note === "duplicate") continue;
    await db.query("UPDATE threadflo_hq.slack_notes SET owner=$2, due=$3::date, confidence='high', understood='model', updated_at=clock_timestamp() WHERE id=$1", [note.id, item.owner, item.due]);
    await todoFromNote(db, note.id);
    added++;
  }
  return added;
}
