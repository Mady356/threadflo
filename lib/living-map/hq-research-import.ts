import { looksSecret } from "./hq-logistics-view";

/**
 * Reads chat exports in the founder's own browser (docs/architecture/hq-research.md). Nothing here sends anything: the
 * file is read piece by piece in a worker, and only the text of a chat the founder ticks ever leaves it, screened.
 *
 * Neither company publishes its export format. What is assumed, and read tolerantly:
 *  - ChatGPT: `conversations.json` (or several `conversations-000.json`), a list of chats with `mapping`, a tree of
 *    messages, and `current_node`, the end of the branch the person last saw.
 *  - Claude: `conversations.json`, a list of chats with `chat_messages`, each `sender` human or assistant, with `text`
 *    or `content` blocks.
 *  - Claude Code: `.jsonl` session files, one JSON record a line, `type` user or assistant, with `sessionId`.
 */

export const sources = ["claude", "chatgpt", "claude-code"] as const;
export type Source = (typeof sources)[number];
export const sourceNames: Record<Source, string> = { claude: "Claude", chatgpt: "ChatGPT", "claude-code": "Claude Code" };

export const importLimits = { files: 200, entries: 20_000, chats: 20_000, chat: 30_000_000, line: 5_000_000, total: 1_500_000_000, nodes: 20_000,
  /** What of one chat may be sent, after screening: its start and, more of it, its end. */ text: 24_000, keep: 40_000 } as const;

export type FoundChat = { key: string; source: Source; ref: string; title: string; date: string | null; messages: number; related: boolean; matched: string[] };
export type ImportReport = { chats: number; skipped: number; notes: string[] };
export class ImportError extends Error { name = "ImportError"; }
type Json = Record<string, unknown>;
type Turn = { who: "Founder" | "Assistant"; text: string };
type Chat = { source: Source; ref: string; title: string; date: string | null; turns: Turn[] };

const object = (value: unknown): Json | null => value && typeof value === "object" && !Array.isArray(value) ? value as Json : null;
const own = (value: Json, key: string) => Object.hasOwn(value, key) ? value[key] : undefined;
// eslint-disable-next-line no-control-regex
const controls = /[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g;
const line = (value: unknown, limit: number) => typeof value === "string" ? value.replace(controls, " ").replace(/\s+/g, " ").trim().slice(0, limit) : "";
const day = (value: unknown) => {
  const date = typeof value === "number" && Number.isFinite(value) ? new Date(value * 1000) : typeof value === "string" ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) && date.getUTCFullYear() >= 2015 && date.getUTCFullYear() <= 2100 ? date.toISOString().slice(0, 10) : null;
};
/** The chat's own id when it looks like one, else a short fingerprint of its title and date. */
function reference(id: unknown, title: string, date: string | null, turns: Turn[]) {
  if (typeof id === "string" && /^[A-Za-z0-9_-]{8,100}$/.test(id)) return id;
  let hash = 0x811c9dc5;
  for (const char of title + "\n" + date + "\n" + (turns[0]?.text.slice(0, 500) ?? "")) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193) >>> 0;
  return "made-" + hash.toString(16).padStart(8, "0");
}

// ------------------------------------------------------------------ The three formats

function chatGpt(input: Json): Chat | null {
  const mapping = object(input.mapping);
  if (!mapping) return null;
  const messageOf = (id: string) => object(object(own(mapping, id))?.message);
  let path: string[] = [];
  const seen = new Set<string>();
  // From the last message the person saw back to the start. A loop or a missing parent simply ends it.
  for (let id = input.current_node; typeof id === "string" && !seen.has(id) && Object.hasOwn(mapping, id) && seen.size < importLimits.nodes; id = object(mapping[id])?.parent) { seen.add(id); path.push(id); }
  path.reverse();
  if (!path.length) path = Object.keys(mapping).slice(0, importLimits.nodes).sort((a, b) => (Number(messageOf(a)?.create_time) || 0) - (Number(messageOf(b)?.create_time) || 0));
  const turns: Turn[] = [];
  for (const id of path) {
    const message = messageOf(id), role = object(message?.author)?.role, content = object(message?.content);
    if ((role !== "user" && role !== "assistant") || !content || object(message?.metadata)?.is_visually_hidden_from_conversation === true) continue;
    if (content.content_type !== undefined && content.content_type !== "text" && content.content_type !== "multimodal_text") continue;
    const text = Array.isArray(content.parts) ? content.parts.map(part => typeof part === "string" ? part : typeof object(part)?.text === "string" ? object(part)!.text as string : "").filter(Boolean).join("\n") : typeof content.text === "string" ? content.text : "";
    if (text.trim()) turns.push({ who: role === "user" ? "Founder" : "Assistant", text });
  }
  const date = day(input.update_time) ?? day(input.create_time), title = line(input.title, 200);
  return { source: "chatgpt", ref: reference(input.id ?? input.conversation_id, title, date, turns), title, date, turns };
}

const blocks = (content: unknown) => typeof content === "string" ? content : Array.isArray(content) ? content.map(object).filter(block => block?.type === "text" && typeof block.text === "string").map(block => block!.text).join("\n") : "";
function claude(input: Json): Chat | null {
  if (!Array.isArray(input.chat_messages)) return null;
  const turns: Turn[] = [];
  for (const entry of input.chat_messages.slice(0, importLimits.nodes)) {
    const message = object(entry), who = message?.sender === "human" ? "Founder" : message?.sender === "assistant" ? "Assistant" : null;
    const text = message && who ? blocks(message.content) || (typeof message.text === "string" ? message.text : "") : "";
    if (who && text.trim()) turns.push({ who, text });
  }
  const date = day(input.updated_at) ?? day(input.created_at), title = line(input.name, 200);
  return { source: "claude", ref: reference(input.uuid, title, date, turns), title, date, turns };
}
/** One chat of either app, or null when it is neither or has no words. */
export function readChat(value: unknown): Chat | null {
  const input = object(value), chat = input && (chatGpt(input) ?? claude(input));
  if (!chat?.turns.length) return null;
  return { ...chat, title: chat.title || line(chat.turns.find(turn => turn.who === "Founder")?.text ?? chat.turns[0].text, 80) || "Untitled chat" };
}

/** Claude Code sessions, gathered line by line: one session may be spread over files, and one file may hold several. */
export class CodeSessions {
  private sessions = new Map<string, { title: string; date: string | null; turns: Turn[]; size: number }>();
  /** False when the line is not a record of a session. */
  add(text: string) {
    if (!text.trim()) return true;
    if (text.length > importLimits.line) return false;
    let input: Json | null;
    try { input = object(JSON.parse(text)); } catch { return false; }
    if (!input || typeof input.sessionId !== "string" || !/^[A-Za-z0-9_-]{8,100}$/.test(input.sessionId)) return Boolean(input && typeof input.type === "string");
    if ((input.type !== "user" && input.type !== "assistant") || input.isSidechain === true || input.isMeta === true) return true;
    // What tools and the app itself put in the conversation is not what anyone said.
    const said = blocks(object(input.message)?.content).replace(/<(system-reminder|command-[a-z]+|local-command-[a-z]+)>[\s\S]*?<\/\1>/g, "").trim();
    if (!said) return true;
    if (!this.sessions.has(input.sessionId) && this.sessions.size >= importLimits.chats) return true;
    const session = this.sessions.get(input.sessionId) ?? { title: "", date: null, turns: [], size: 0 };
    this.sessions.set(input.sessionId, session);
    if (session.size + said.length > importLimits.chat || session.turns.length >= importLimits.nodes) return true;
    session.size += said.length;
    session.date = [session.date, day(input.timestamp)].filter((item): item is string => Boolean(item)).sort().at(-1) ?? null;
    if (!session.title && input.type === "user") session.title = line(said, 80);
    session.turns.push({ who: input.type === "user" ? "Founder" : "Assistant", text: said });
    return true;
  }
  chats(): Chat[] {
    return [...this.sessions].map(([ref, { title, date, turns }]) => ({ source: "claude-code" as const, ref, title: title || "Untitled session", date, turns }));
  }
}

// ------------------------------------------------------------------ Which chats look related

/** One of these alone is enough. */
const names = ["threadflo", "satvaseekr"];
/** Words of the product and its trade. Two different ones in a title, or three anywhere, are enough. */
const trade = ["saree", "sari", "sarees", "lehenga", "kurta", "kurti", "dupatta", "ethnic wear", "boutique", "karigar", "tailor", "job work", "jobwork", "alteration", "alterations", "loom", "handloom",
  "barcode", "gst", "invoice", "refund", "refunds", "purchase order", "supplier", "vendor bill", "goods received", "grn", "stock transfer", "inventory", "pos", "khata", "tally", "zoho books", "razorpay", "shopify",
  "whatsapp catalogue", "periskope", "pilot shop", "merchant app", "supabase", "vercel", "living map", "codex"];
export type Rules = { find: (text: string) => string[]; };
/** `items`: the map's names. Only names of two words or more count: "Sales" or "Today" alone says nothing about a chat. */
export function matchRules(items: string[] = []): Rules {
  const words = [...new Set([...names, ...trade, ...items.map(item => item.toLowerCase().replace(/\s+/g, " ").trim()).filter(item => item.length >= 8 && / /.test(item))])].sort((a, b) => b.length - a.length);
  const pattern = new RegExp("(?<![\\p{L}\\p{N}])(?:" + words.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")).join("|") + ")(?![\\p{L}\\p{N}])", "giu");
  return { find(text) {
    const found = new Set<string>();
    for (const match of text.matchAll(pattern)) { found.add(match[0].toLowerCase().replace(/\s+/g, " ")); if (found.size >= 12) break; }
    return [...found];
  } };
}
export function relatedTo(chat: Pick<Chat, "title" | "turns">, rules: Rules): { related: boolean; matched: string[] } {
  const title = rules.find(chat.title), all = new Set(title);
  for (const turn of chat.turns) { for (const word of rules.find(turn.text)) all.add(word); if (all.size >= 12) break; }
  const matched = [...all].sort((a, b) => Number(names.includes(b)) - Number(names.includes(a)) || Number(title.includes(b)) - Number(title.includes(a)));
  return { related: matched.some(word => names.includes(word)) || title.length >= 2 || matched.length >= 3, matched: matched.slice(0, 5) };
}

// ------------------------------------------------------------------ What may be sent

/** Takes out whole lines that look like a password, key or private path, and every e-mail address and phone number. The same on both sides. */
export function screenChat(text: string) {
  let removed = 0, key = false;
  const lines = text.replace(/\r\n?/g, "\n").replace(controls, " ").split("\n").map(row => {
    const begins = /-----BEGIN [A-Z ]+-----/.test(row), ends = /-----END [A-Z ]+-----/.test(row), inside = key;
    if (begins) key = true;
    if (ends) key = false;
    if (begins || inside || looksSecret(row)) { removed++; return "[line removed]"; }
    return row.replace(/[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[A-Za-z]{2,}/g, "[email address]").replace(/(?<![\w.])\+?\d(?:[ -]?\d){9,14}(?![\w.])/g, "[number]").trimEnd();
  });
  return { text: lines.join("\n").replace(/(?:\[line removed\]\n){2,}/g, "[line removed]\n").replace(/\n{3,}/g, "\n\n").trim(), removed };
}
/** The start and the end of a long chat: what it was about, and where it got to. */
export function shorten(text: string, limit: number) {
  if (text.length <= limit) return text;
  const gap = "\n[… part of the chat left out …]\n", head = Math.floor(limit / 3);
  return text.slice(0, head) + gap + text.slice(text.length - (limit - head - gap.length));
}
const written = (turns: Turn[]) => {
  // Enough to choose the start and the end from, without holding a whole long chat twice.
  let head = "", tail = "";
  for (const turn of turns) { if (head.length >= importLimits.keep) break; head += turn.who + ": " + turn.text.slice(0, importLimits.keep).trim() + "\n\n"; }
  const all = turns.reduce((sum, turn) => sum + turn.text.length + turn.who.length + 4, 0);
  if (all <= importLimits.keep) return head.trim();
  for (let at = turns.length - 1; at >= 0 && tail.length < importLimits.keep; at--) tail = turns[at].who + ": " + turns[at].text.slice(-importLimits.keep).trim() + "\n\n" + tail;
  return shorten(head.slice(0, importLimits.keep) + tail.slice(-importLimits.keep), importLimits.keep);
};

// ------------------------------------------------------------------ Reading files piece by piece

/** Splits a stream of JSON text into the members of its outermost list, without ever holding the whole file. A single object comes out whole. */
export class JsonSplitter {
  private depth = 0; private text = false; private escaped = false; private list: boolean | null = null; private parts: string[] = []; private size = 0; private dropping = false;
  skipped = 0; done = false;
  constructor(private emit: (json: string) => void, private limit: number = importLimits.chat) {}
  push(chunk: string) {
    let from = this.depth > (this.list ? 1 : 0) ? 0 : -1;
    for (let i = 0; i < chunk.length; i++) {
      const code = chunk.charCodeAt(i);
      if (this.text) { if (this.escaped) this.escaped = false; else if (code === 92) this.escaped = true; else if (code === 34) this.text = false; continue; }
      if (code === 34) { if (this.list === null) throw new ImportError("This is not a chat export."); this.text = true; continue; }
      if (code === 91 || code === 123) {
        if (this.list === null) { this.list = code === 91; if (this.list) { this.depth = 1; continue; } }
        if (this.depth === (this.list ? 1 : 0)) from = i;
        this.depth++;
      } else if (code === 93 || code === 125) {
        if (this.list === null) throw new ImportError("This is not a chat export.");
        this.depth--;
        if (this.depth === (this.list ? 1 : 0) && from >= 0) {
          this.keep(chunk.slice(from, i + 1));
          from = -1;
          if (this.dropping) this.skipped++; else this.emit(this.parts.join(""));
          this.parts = []; this.size = 0; this.dropping = false;
          if (!this.list) { this.done = true; return; }
        }
        if (this.depth <= 0) { this.done = true; return; }
      } else if (this.list === null && code > 32 && code !== 0xfeff) throw new ImportError("This is not a chat export.");
    }
    if (from >= 0) this.keep(chunk.slice(from));
  }
  private keep(part: string) {
    this.size += part.length;
    if (this.size > this.limit) { this.dropping = true; this.parts = []; } else if (!this.dropping) this.parts.push(part);
  }
}

type Entry = { name: string; read: () => Promise<ReadableStream<Uint8Array>> };
const wanted = (name: string) => { const base = name.split("/").at(-1) ?? ""; return !base.startsWith("._") && (/^conversations[\w.-]*\.json$/i.test(base) || /\.jsonl$/i.test(base)); };

/** The chat files inside a ZIP, found through its directory at the end, so photos in the export are never read. */
export async function zipEntries(file: Blob): Promise<Entry[]> {
  const bytes = async (from: number, to: number) => new DataView(await file.slice(from, to).arrayBuffer());
  const tailAt = Math.max(0, file.size - 65_557), tail = await bytes(tailAt, file.size);
  let end = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new ImportError("This ZIP file is damaged or not complete. Download it again.");
  const count = tail.getUint16(end + 10, true), size = tail.getUint32(end + 12, true), start = tail.getUint32(end + 16, true);
  if (count === 0xffff || start === 0xffffffff) throw new ImportError("This ZIP file is too big to read here. Unzip it and choose the conversations files inside.");
  if (count > importLimits.entries || size > 64_000_000 || start + size > file.size) throw new ImportError("This ZIP file can’t be read here. Unzip it and choose the conversations files inside.");
  const directory = await bytes(start, start + size), found: Entry[] = [], decode = new TextDecoder();
  for (let at = 0, n = 0; n < count; n++) {
    if (at + 46 > directory.byteLength || directory.getUint32(at, true) !== 0x02014b50) throw new ImportError("This ZIP file is damaged.");
    const flags = directory.getUint16(at + 8, true), method = directory.getUint16(at + 10, true), packed = directory.getUint32(at + 20, true), header = directory.getUint32(at + 42, true);
    const nameLength = directory.getUint16(at + 28, true), next = at + 46 + nameLength + directory.getUint16(at + 30, true) + directory.getUint16(at + 32, true);
    if (next > directory.byteLength) throw new ImportError("This ZIP file is damaged.");
    const name = decode.decode(new Uint8Array(directory.buffer, at + 46, nameLength));
    at = next;
    if (!wanted(name)) continue;
    if (flags & 1) throw new ImportError("This ZIP file has a password. Unzip it first.");
    if (method !== 0 && method !== 8) throw new ImportError("This ZIP file uses a compression HQ can’t read. Unzip it first.");
    found.push({ name, read: async () => {
      const local = header + 30 <= file.size ? await bytes(header, header + 30) : null;
      if (!local || local.getUint32(0, true) !== 0x04034b50) throw new ImportError("This ZIP file is damaged.");
      const from = header + 30 + local.getUint16(26, true) + local.getUint16(28, true), data = file.slice(from, from + packed).stream();
      return method === 0 ? data : data.pipeThrough(new DecompressionStream("deflate-raw") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
    } });
  }
  return found;
}

/** Everything chosen, read once. Holds the text of the chats it found; `text(key)` is the only way out for it. */
export class ChatImport {
  private texts = new Map<string, string>();
  private seen = new Map<string, FoundChat>();
  private read = 0; private skipped = 0; private notes: string[] = [];
  constructor(private rules: Rules, private progress: (read: number) => void = () => {}, private total: number = importLimits.total) {}

  private take(chat: Chat) {
    if (this.seen.size >= importLimits.chats) { this.skipped++; return; }
    const key = chat.source + ":" + chat.ref, earlier = this.seen.get(key);
    // The same chat in two files: the longer one is the newer one.
    if (earlier && earlier.messages >= chat.turns.length) return;
    this.seen.set(key, { key, source: chat.source, ref: chat.ref, title: chat.title, date: chat.date, messages: chat.turns.length, ...relatedTo(chat, this.rules) });
    this.texts.set(key, written(chat.turns));
  }
  private async lines(stream: ReadableStream<Uint8Array>, each: (chunk: string) => boolean) {
    const reader = stream.getReader(), decode = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        this.read += value.byteLength;
        if (this.read > this.total) throw new ImportError("These files hold more than HQ can read at once. Choose fewer files.");
        this.progress(this.read);
        if (!each(decode.decode(value, { stream: true }))) break;
      }
    } finally { await reader.cancel().catch(() => undefined); }
  }
  private async entry({ name, read }: Entry, sessions: CodeSessions) {
    if (/\.jsonl$/i.test(name)) {
      let rest = "", good = 0, bad = 0, dropping = false;
      const row = (text: string) => { if (!text.trim()) return; if (sessions.add(text)) good++; else bad++; };
      await this.lines(await read(), chunk => {
        const rows = (rest + chunk).split("\n");
        rest = rows.pop()!;
        rows.forEach((text, i) => { if (i === 0 && dropping) { dropping = false; bad++; } else row(text); });
        if (rest.length > importLimits.line) { rest = ""; dropping = true; }
        return good > 0 || bad < 200;
      });
      if (!dropping) row(rest);
      if (!good) this.notes.push(name + " is not a Claude Code session file.");
      return;
    }
    let found = 0;
    const chat = (value: unknown) => { const read = readChat(value); if (read) { found++; this.take(read); } else this.skipped++; };
    const splitter = new JsonSplitter(json => {
      let value: unknown;
      try { value = JSON.parse(json); } catch { this.skipped++; return; }
      const list = object(value)?.conversations;
      if (Array.isArray(list)) list.slice(0, importLimits.chats).forEach(chat); else chat(value);
    });
    await this.lines(await read(), chunk => { splitter.push(chunk); return !splitter.done; });
    this.skipped += splitter.skipped;
    if (!splitter.done) this.notes.push(name + " ends too early. Its last chat may be missing.");
    if (!found) this.notes.push("No chats were found in " + name + ".");
  }

  async add(files: { name: string; blob: Blob }[]): Promise<{ chats: FoundChat[]; report: ImportReport }> {
    if (files.length > importLimits.files) throw new ImportError("Choose at most " + importLimits.files + " files at once.");
    const sessions = new CodeSessions();
    for (const { name: given, blob } of files) {
      const name = line(given, 120) || "A file";
      try {
        const start = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
        if (start[0] === 0x50 && start[1] === 0x4b) {
          const entries = await zipEntries(blob);
          if (!entries.length) this.notes.push(name + " has no conversations file in it.");
          for (const entry of entries) await this.entry(entry, sessions);
        } else if (/\.(?:json|jsonl)$/i.test(name)) await this.entry({ name, read: async () => blob.stream() }, sessions);
        else this.notes.push(name + " was skipped: choose a ZIP, JSON or JSONL file.");
      } catch (error) {
        this.notes.push(name + ": " + (error instanceof ImportError ? error.message : "it couldn’t be read. It may be damaged."));
        if (this.read > this.total) break;
      }
    }
    for (const chat of sessions.chats()) this.take(chat);
    const chats = [...this.seen.values()].sort((a, b) => Number(b.related) - Number(a.related) || (b.date ?? "").localeCompare(a.date ?? ""));
    return { chats, report: { chats: chats.length, skipped: this.skipped, notes: this.notes.slice(0, 20) } };
  }
  /** One chat's text as it would be sent: screened first, then shortened. */
  text(key: string) {
    const text = this.texts.get(key);
    if (text === undefined) return null;
    const { text: clean, removed } = screenChat(text);
    return { text: shorten(clean, importLimits.text), removed };
  }
}
