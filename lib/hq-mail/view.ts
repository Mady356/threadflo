/** Gmail in HQ (docs/architecture/hq-mail.md): what the page shows. Pure: safe for the browser. */
export type Person = { name: string; address: string };
export type MailboxView = { id: string; label: string | null; mine: boolean; address: string | null; seenAt: string | null; problem: "no_label" | "too_many" | null; conversations: number; /** Its script may send the replies a founder presses Send on in Sales. */ canSend?: boolean };
export type MailHead = { threads: string[]; mailboxes: string[]; subject: string; people: Person[]; lastAt: string; lastOurs: boolean; lastFrom: string; emails: number };
export type MailMessage = { id: string; at: string; ours: boolean; from: Person; to: Person[]; subject: string; text: string; files: string[] };
export type MailView = { state: "ready" | "unstored" | "unavailable"; mailboxes: MailboxView[]; conversations: MailHead[] };

const hour = 3_600_000, day = 24 * hour;
/** The same wait as WhatsApp outreach. */
export const followUpDays = 3;

/** What a mailbox is doing, in plain words. It says only what the script last told HQ. */
export function mailboxStatus(box: Pick<MailboxView, "seenAt" | "problem">, now: number): { status: string; tone: "ok" | "warn" | "neutral"; problem: string | null } {
  if (!box.seenAt) return { status: "Waiting for the script", tone: "neutral", problem: null };
  const quiet = now - Date.parse(box.seenAt);
  if (quiet > 3 * hour) return { status: "Stopped", tone: "warn", problem: "The script has not run for " + (quiet < 2 * day ? Math.floor(quiet / hour) + " hours" : Math.floor(quiet / day) + " days") + ". Open it at script.google.com, choose start and press Run." };
  if (box.problem === "no_label") return { status: "Needs a look", tone: "warn", problem: "This mailbox has no label called Threadflo. HQ has deleted nothing. Create the label again, or disconnect." };
  if (box.problem === "too_many") return { status: "Needs a look", tone: "warn", problem: "More than 2,000 conversations have the label. HQ reads the newest 2,000 and cannot tell when a label is removed." };
  return { status: "Connected", tone: "ok", problem: null };
}

export type Head = { thread: string; mailbox: string; message: string; at: string; ours: boolean; from: Person; to: Person[]; subject: string };

/** One conversation per discussion: two founders' copies are joined by the emails they share. Newest first. */
export function conversations(rows: Head[], ownAddresses: string[]): MailHead[] {
  const own = new Set(ownAddresses), parent = new Map<string, string>();
  const root = (id: string): string => { let at = id; while (parent.get(at) !== at) at = parent.get(at)!; parent.set(id, at); return at; };
  const first = new Map<string, string>();
  for (const row of rows) {
    if (!parent.has(row.thread)) parent.set(row.thread, row.thread);
    const other = first.get(row.message);
    if (other) parent.set(root(row.thread), root(other)); else first.set(row.message, row.thread);
  }
  const groups = new Map<string, Map<string, Head>>(), threads = new Map<string, Set<string>>(), boxes = new Map<string, Set<string>>();
  for (const row of rows) {
    const key = root(row.thread);
    if (!groups.has(key)) { groups.set(key, new Map()); threads.set(key, new Set()); boxes.set(key, new Set()); }
    groups.get(key)!.set(row.message, row); threads.get(key)!.add(row.thread); boxes.get(key)!.add(row.mailbox);
  }
  return [...groups].map(([key, found]) => {
    const messages = [...found.values()].sort((a, b) => a.at.localeCompare(b.at) || a.message.localeCompare(b.message)), last = messages.at(-1)!;
    const people = new Map<string, Person>();
    for (const message of messages) for (const person of [...(message.ours ? [] : [message.from]), ...message.to]) {
      if (!person.address || own.has(person.address)) continue;
      if (!people.get(person.address)?.name) people.set(person.address, person);
    }
    return { threads: [...threads.get(key)!].sort(), mailboxes: [...boxes.get(key)!], subject: messages[0].subject.trim() || "(no subject)", people: [...people.values()],
      lastAt: last.at, lastOurs: last.ours, lastFrom: last.from.name || last.from.address, emails: messages.length };
  }).sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

/** Worked out from who wrote last and when. HQ does not know whether an email needed an answer. */
export function mailGroup(head: Pick<MailHead, "lastAt" | "lastOurs">, now: number): "theirs" | "quiet" | "ours" {
  return !head.lastOurs ? "theirs" : now - Date.parse(head.lastAt) >= followUpDays * day ? "quiet" : "ours";
}

/** The new part of an email, and the older email quoted under it. */
export function splitQuoted(text: string): { fresh: string; quoted: string } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  // "On <date> <someone> wrote:" often breaks over two or three lines.
  let at = lines.findIndex((line, index) => /^-{2,}\s*(original message|forwarded message)\s*-{2,}$/i.test(line.trim())
    || (line.startsWith("On ") && /^On .{6,300}wrote:\s*(\n|$)/s.test(lines.slice(index, index + 3).join("\n"))));
  if (at < 0) {
    at = lines.length;
    while (at > 0 && (/^>/.test(lines[at - 1]) || !lines[at - 1].trim())) at--;
    if (!lines.slice(at).some(line => /^>/.test(line))) at = lines.length;
  }
  const fresh = lines.slice(0, at).join("\n").trim(), quoted = lines.slice(at).join("\n").trim();
  // A forward with nothing above it is the email.
  return fresh ? { fresh, quoted } : { fresh: quoted, quoted: "" };
}

const xml = (text: string) => text.replace(/[&<>"']/g, character => "&#" + character.charCodeAt(0) + ";");
const plainAddress = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

/** A filter file for Gmail (Settings > Filters > Import filters): new emails with these people get the label. */
export function gmailFilter(people: Person[], label = "Threadflo") {
  const addresses = [...new Set(people.map(person => person.address))].filter(address => plainAddress.test(address)).sort();
  if (!addresses.length) return null;
  const entries: string[] = [];
  for (let i = 0; i < addresses.length; i += 15) {
    const words = "{" + addresses.slice(i, i + 15).flatMap(address => ["from:" + address, "to:" + address]).join(" ") + "}";
    entries.push(`  <entry><category term='filter'></category><title>Mail Filter</title><content></content>\n    <apps:property name='hasTheWord' value='${xml(words)}'/>\n    <apps:property name='label' value='${xml(label)}'/>\n  </entry>`);
  }
  return { count: addresses.length, text: `<?xml version='1.0' encoding='UTF-8'?>\n<feed xmlns='http://www.w3.org/2005/Atom' xmlns:apps='http://schemas.google.com/apps/2006'>\n  <title>Mail Filters</title>\n${entries.join("\n")}\n</feed>\n` };
}
