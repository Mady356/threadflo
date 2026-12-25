import { LogisticsError, looksSecret, text as screenedText } from "./hq-logistics-view";

/**
 * Pure helpers for HQ's files (docs/architecture/hq-files.md). Safe for the browser: no Node module, no secret.
 *
 * Founder's decision, 25 December 2026: HQ stores files, sorted into categories. A founder adds one from Logistics >
 * Documents, or posts it in the founders' Slack channel and tells HQ to store it. The bytes are in a private bucket;
 * the database holds only what HQ knows about each file. HQ still never stores a secret: the title, the note and the
 * file name pass the same screen as every Logistics field (`looksSecret`).
 */

export const fileCategories = [
  { id: "supplier-bills", label: "Supplier bills" },
  { id: "sales-documents", label: "Sales invoices and orders" },
  { id: "job-work", label: "Job work slips" },
  { id: "product-photos", label: "Product photos" },
  { id: "stock-reports", label: "Stock registers and reports" },
  { id: "merchant-notes", label: "Merchant notes and research" },
  { id: "company", label: "Company and legal" },
  { id: "pitch", label: "Pitch and investors" },
  { id: "screens", label: "Screenshots and designs" },
  { id: "other", label: "Other" },
] as const;
export type FileCategory = (typeof fileCategories)[number]["id"];
export const isFileCategory = (value: unknown): value is FileCategory =>
  typeof value === "string" && fileCategories.some(category => category.id === value);
export const categoryLabel = (id: string) => fileCategories.find(category => category.id === id)?.label ?? "Other";

export const fileLimits = {
  /** 50 MB a file. The bucket and the table have the same limit. */
  bytes: 50 * 1024 * 1024,
  title: 120, note: 240, component: 120, name: 200,
  /** Files HQ stores from one Slack message. */
  message: 10,
  /** How long a link to open a file works, in seconds. */
  link: 60,
  /** How long the storage accepts an upload at a signed address, in seconds. Supabase fixes it at two hours. */
  upload: 2 * 60 * 60,
} as const;

export type FilesProblem = "files_unstored" | "files_unset" | "invalid_command" | "private_text" | "too_big" | "unknown_file" | "file_changed"
  | "upload_missing" | "size_mismatch" | "storage_failed" | "chats_unstored" | "key_used";
export class FilesError extends Error {
  constructor(public code: FilesProblem) { super(code); }
}

/** Where a file came from: uploaded on HQ's page, posted in Slack, or sent by a founder's connected chat (migration 019). */
export type FileSource = "hq" | "slack" | "chat";
/** "From Slack", "From a chat" or "Uploaded in HQ": what Documents says beside a file. */
export const sourceLabel = (source: string) => source === "slack" ? "From Slack" : source === "chat" ? "From a chat" : "Uploaded in HQ";
/** Documents on HQ's Logistics page. */
export const documentsPath = "/internal/control-room/map?area=logistics#logistics-documents";

export type FileView = {
  id: string; category: FileCategory; title: string; note: string | null; component: string | null; name: string; mime: string; bytes: number;
  source: FileSource; slackPermalink: string | null; createdBy: string; createdAt: string; updatedBy: string; updatedAt: string;
};
export type FilesView = {
  /**
   * ready: files can be added and opened. unstored: migration 018 is not applied. unset: the storage settings are
   * missing or malformed. unavailable: the database could not be read.
   */
  state: "ready" | "unstored" | "unset" | "unavailable";
  /** Names of the settings that are missing or malformed. Never a value. */
  missing: string[];
  /** In words, what is missing. Null when ready. */
  problem: string | null;
  files: FileView[];
};

/** Exactly what is missing, in a founder's words. Null when nothing is. */
export function setupProblem({ stored, missing }: { stored: boolean; missing: readonly string[] }) {
  const parts = [
    ...(stored ? [] : ["its database is missing the files table (migration 018)"]),
    ...(missing.length ? [(missing.length === 1 ? "the setting " : "the settings ") + list(missing) + (missing.length === 1 ? " is" : " are") + " missing or not in the right shape"] : []),
  ];
  return parts.length ? "File storage isn’t set up on this HQ yet: " + parts.join(", and ") + "." : null;
}
const list = (words: readonly string[]) => words.length <= 1 ? words.join("") : words.slice(0, -1).join(", ") + " and " + words[words.length - 1];

// ------------------------------------------------------------------ Names, types and places

const controls = /[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g;

/** A file's own name: the last part of whatever path it came with, on one line, bounded. Null when nothing is left. */
export function cleanName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.replace(controls, " ").split(/[/\\]/).pop()!.replace(/\s+/g, " ").trim();
  return name && name.length <= fileLimits.name && !/^\.+$/.test(name) ? name : null;
}

/** ".pdf" → "pdf". Empty when the name has no ordinary extension. */
export const extensionOf = (name: string) => /\.([A-Za-z0-9]{1,10})$/.exec(name)?.[1].toLowerCase() ?? "";

/** "Kalaa_Silks_bill.pdf" → "Kalaa Silks bill": what the title starts as. */
export const titleFromName = (name: string) => name.replace(/\.[A-Za-z0-9]{1,10}$/, "").replace(/[_\s]+/g, " ").trim().slice(0, fileLimits.title).trim();

/**
 * The name HQ keeps and gives back on download. A camera's "IMG_4821.jpg" reads like a password to the secret screen,
 * so a name that does not pass is never refused and never stored: HQ keeps the title with the same extension instead,
 * or plain "file".
 */
export function storedName(name: string, title: string) {
  if (!looksSecret(name)) return name;
  const extension = extensionOf(name), end = extension ? "." + extension : "";
  const fromTitle = title.replace(/[/\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, fileLimits.name - end.length).trim() + end;
  return fromTitle !== end && !looksSecret(fromTitle) ? fromTitle : "file" + end;
}

/** The name as part of an address in the bucket: plain letters, digits, dots, dashes and underscores. */
export function safeName(name: string) {
  const extension = extensionOf(name);
  const stem = (extension ? name.slice(0, -extension.length - 1) : name).normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/\.{2,}/g, ".").replace(/-{2,}/g, "-").replace(/^[-._]+|[-._]+$/g, "").slice(0, 80).replace(/[-._]+$/g, "");
  return (stem || "file") + (extension ? "." + extension : "");
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Where a file's bytes go: `<category>/<year>/<id>-<safe name>`. HQ makes it; nothing the browser sends is part of it but the name. */
export function objectPath(category: FileCategory, id: string, name: string, now = new Date()) {
  if (!isFileCategory(category) || !uuid.test(id)) throw new FilesError("invalid_command");
  return category + "/" + now.getUTCFullYear() + "/" + id + "-" + safeName(name);
}

// The types HQ records. None of them runs in a browser. Anything else, an HTML page or an SVG among them, is kept as
// plain bytes ("application/octet-stream"), and every file is downloaded, never shown inside HQ.
const byExtension: Record<string, string> = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", heic: "image/heic",
  heif: "image/heif", csv: "text/csv", txt: "text/plain", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", doc: "application/msword",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", ppt: "application/vnd.ms-powerpoint",
  zip: "application/zip", mp4: "video/mp4", mov: "video/quicktime", mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", opus: "audio/ogg",
};
export const plainBytes = "application/octet-stream";
export const safeTypes: ReadonlySet<string> = new Set([...Object.values(byExtension), plainBytes]);
/** The type HQ records: from the name's extension; for a name without one, the claimed type when it is a safe one. */
export function mimeOf(name: string, claimed?: unknown) {
  const extension = extensionOf(name);
  if (extension) return byExtension[extension] ?? plainBytes;
  const type = typeof claimed === "string" ? claimed.split(";")[0].trim().toLowerCase() : "";
  return safeTypes.has(type) ? type : plainBytes;
}

/** "1.2 MB", "340 KB", "12 bytes". */
export function formatBytes(bytes: number) {
  if (bytes < 1024) return bytes + (bytes === 1 ? " byte" : " bytes");
  const unit = bytes < 1024 * 1024 ? ["KB", 1024] as const : ["MB", 1024 * 1024] as const;
  const value = bytes / unit[1];
  return (value >= 100 ? Math.round(value) : Math.round(value * 10) / 10) + " " + unit[0];
}

// ------------------------------------------------------------------ What a founder sends

type Json = Record<string, unknown>;
const line = (value: unknown, limit: number, required = false) => {
  try { return screenedText(value, limit, { required }); }
  catch (error) { throw new FilesError(error instanceof LogisticsError && error.code === "private_text" ? "private_text" : "invalid_command"); }
};
const mapItem = /^[a-z]+:[a-z0-9][a-z0-9.-]*[a-z0-9]$/;

export type FileFields = { category: FileCategory; title: string; note: string | null; component: string | null };
/**
 * What a founder may say about a file, checked. `items`: the map's item ids; a file can only belong to one of them.
 * Throws `invalid_command` or `private_text` (the secret screen).
 */
export function readFileFields(input: unknown, items: ReadonlySet<string> | null = null): FileFields {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new FilesError("invalid_command");
  const value = input as Json;
  if (!isFileCategory(value.category)) throw new FilesError("invalid_command");
  let component: string | null = null;
  if (value.component !== null && value.component !== undefined && value.component !== "") {
    if (typeof value.component !== "string" || value.component.length > fileLimits.component || !mapItem.test(value.component) ||
        (items && !items.has(value.component))) throw new FilesError("invalid_command");
    component = value.component;
  }
  return { category: value.category, title: line(value.title, fileLimits.title, true)!, note: line(value.note, fileLimits.note), component };
}

export type NewFile = FileFields & { name: string; mime: string; bytes: number };
/** A file a founder is about to upload: its fields, its name, its size and the type HQ will record. Any `path` sent is ignored. */
export function readNewFile(input: unknown, items: ReadonlySet<string> | null = null): NewFile {
  const fields = readFileFields(input, items), value = input as Json;
  const name = cleanName(value.name);
  if (!name) throw new FilesError("invalid_command");
  if (!Number.isSafeInteger(value.bytes) || (value.bytes as number) < 1) throw new FilesError("invalid_command");
  if ((value.bytes as number) > fileLimits.bytes) throw new FilesError("too_big");
  return { ...fields, name: storedName(name, fields.title), mime: mimeOf(name, value.type), bytes: value.bytes as number };
}

/** What the page says for a refusal. */
export const fileProblems: Record<string, string> = {
  private_text: "This looks like a password. Put it in the vault and link it here.",
  too_big: "This file is larger than 50 MB. HQ stores files up to 50 MB.",
  invalid_command: "Check the fields: the title is empty or too long, or the file is empty.",
  file_changed: "Your co-founder changed this while you were editing. Close it and open it again to see their change.",
  unknown_file: "This file was deleted by your co-founder.",
  upload_missing: "The file did not arrive. Check your connection and upload it again.",
  size_mismatch: "The file that arrived is not the one you chose, so HQ did not keep it. Upload it again.",
  storage_failed: "HQ couldn’t reach its file storage. Try again in a moment.",
  files_unstored: "File storage isn’t set up on this HQ yet: its database is missing the files table (migration 018).",
  files_unset: "File storage isn’t set up on this HQ yet: its storage settings are missing.",
  chats_unstored: "Storing files from a chat isn’t set up on this HQ yet: its database is missing migration 019.",
  key_used: "That key was already used for a different file. Use a new key.",
  not_found: "Files aren’t available on this HQ.",
  origin_denied: "This page is not on the HQ’s own address. Reload it from HQ.",
};
export const fileProblem = (code: string) => fileProblems[code] ?? "HQ couldn’t do this. Try again.";

// ------------------------------------------------------------------ A file posted in Slack

const storeWord = /^(store|save)(?![\p{L}\p{N}_-])[\s:,.-]*/iu;
/**
 * Whether a founder's words to HQ ask it to store the files that came with them: they start with store or save.
 * Returns the rest of the words; null when the message is something else (a task, as before).
 */
export function storeRequest(words: string): { rest: string } | null {
  const text = words.trim(), found = storeWord.exec(text);
  if (!found) return null;
  return { rest: text.slice(found[0].length).replace(/^(?:(?:this|these|those|that|it|them)\b[\s:,.-]*)+/i, "").replace(/\s+/g, " ").trim() };
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const word = (pattern: string) => new RegExp("(?<![\\p{L}\\p{N}])(?:" + pattern + ")(?![\\p{L}\\p{N}])", "iu");
// Read in this order: the first that matches decides. "Sales invoice" is a sale before it is an invoice.
const categoryWords: [FileCategory, RegExp][] = [
  // A screenshot is a screenshot whatever it shows ("screenshot of the purchase screen").
  ["screens", word("screenshots?|figma")],
  ["supplier-bills", word("suppliers?|vendors?|purchase (?:orders?|bills?|invoices?)")],
  ["sales-documents", word("sales?|orders?")],
  ["job-work", word("job|jobs|job[ -]?work|karigars?|slips?")],
  ["supplier-bills", word("bills?|invoices?")],
  ["product-photos", word("photos?|pictures?")],
  ["stock-reports", word("stocks?|registers?|reports?")],
  ["pitch", word("pitch|decks?|investors?")],
  ["screens", word("designs?")],
  ["merchant-notes", word("notes?|research|questionnaires?")],
  ["company", word("legal|agreements?|contracts?|registrations?")],
];
/**
 * The category a Slack message asks for. A category named outright wins: its id ("supplier-bills"), its full name
 * ("Company and legal"), or a one-word one after "as", "under", "in" or "category" ("under pitch"). Otherwise the
 * everyday words in the message decide, and anything else is Other.
 */
export function slackCategory(words: string): FileCategory {
  const named: { id: FileCategory; at: number }[] = [];
  for (const { id, label } of fileCategories) {
    const plain = [id, label].filter(name => /[\s-]/.test(name)).map(escape).join("|");
    const after = "(?:as|under|in|into|to|category)[\\s:]+(?:the\\s+)?(?:" + [id, label].map(escape).join("|") + ")";
    const found = word((plain ? plain + "|" : "") + after).exec(words);
    if (found) named.push({ id, at: found.index });
  }
  if (named.length) return named.sort((a, b) => a.at - b.at)[0].id;
  return categoryWords.find(([, pattern]) => pattern.test(words))?.[0] ?? "other";
}

/**
 * The title of a file from Slack: the founder's words, else the file's name; with several files the name is added so
 * each one can be told apart. Never a title that looks like a secret.
 */
export function slackTitle(rest: string, name: string, several: boolean) {
  const own = titleFromName(name);
  const clip = (text: string) => text.length > fileLimits.title ? text.slice(0, fileLimits.title - 1).trimEnd() + "…" : text;
  const words = rest.replace(controls, " ").replace(/\s+/g, " ").trim();
  const title = clip(words ? (several && own ? words.slice(0, Math.max(20, fileLimits.title - own.length - 3)).trimEnd() + " · " + own : words) : own);
  if (title && !looksSecret(title)) return title;
  return words && !looksSecret(clip(words)) ? clip(words) : "File from Slack";
}
