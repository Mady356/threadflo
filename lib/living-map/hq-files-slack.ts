import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { filesStored, insertSlackFile, slackFileKept } from "./hq-files";
import { StorageFailure, type FilesStorage } from "./hq-files-storage";
import { categoryLabel, cleanName, fileLimits, formatBytes, mimeOf, objectPath, setupProblem, slackCategory, slackTitle, storedName } from "./hq-files-view";
import { looksSecret } from "./hq-logistics-view";
import { limited, pictureAddress, slackFile } from "./hq-picture";
import { mentionsIn, slackPermalink, type MatchItem, type SlackConfig } from "./hq-slack";

/**
 * "Store this" in Slack (docs/architecture/hq-files.md, "From Slack"). A founder posts one or more files in the founders'
 * channel, mentions HQ and starts with store, save, file or keep. HQ reads each file from Slack with the bot token, puts
 * it in its private bucket, records it under a category and answers once in the thread.
 *
 *  - The bot token goes to two addresses only, slack.com and files.slack.com, and no redirect is followed: the same
 *    rule as a picture for a job (hq-picture.ts), which is unchanged and still keeps nothing.
 *  - Only a file kept by Slack itself, in the founders' own channel, at most 50 MB, and only when what arrives is exactly
 *    as large as Slack says it is (so a sign-in page is never stored as a file).
 *  - A Slack file is stored once: HQ checks before it reads, and the database refuses a second row for the same file.
 *  - Nothing here logs a name, a title or an address.
 */

export const slackFileLimits = { infoMs: 5000, budgetMs: 45_000 } as const;
export type SlackFileProblem = "scope" | "unavailable" | "too_big" | "empty";
type Json = Record<string, unknown>;
const object = (value: unknown): Json | null => value && typeof value === "object" && !Array.isArray(value) ? value as Json : null;

export type SlackFileRead = (file: string, signal: AbortSignal) => Promise<{ name: string | null; type?: string; bytes: Buffer } | { problem: SlackFileProblem; name?: string | null }>;

/** Reads one file of the founders' channel from Slack: `files.info`, then the file itself from Slack's file host. */
export function slackFileReader(config: Pick<SlackConfig, "token" | "channel">, { send = fetch }: { send?: typeof fetch } = {}): SlackFileRead {
  const headers = { authorization: "Bearer " + config.token };
  return async (id, signal) => {
    if (!slackFile.test(id)) return { problem: "unavailable" };
    let name: string | null = null;
    try {
      const response = await send("https://slack.com/api/files.info", { method: "POST", redirect: "error", cache: "no-store",
        signal: AbortSignal.any([signal, AbortSignal.timeout(slackFileLimits.infoMs)]),
        headers: { ...headers, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ file: id }).toString() });
      const answer = response.ok ? object(await response.json()) : null, file = object(answer?.file);
      if (answer?.ok !== true) return { problem: ["missing_scope", "no_permission", "not_allowed_token_type"].includes(String(answer?.error)) ? "scope" : "unavailable" };
      // A file kept somewhere else, a post or a snippet is not a file in Slack.
      if (!file || file.id !== id || file.is_external === true || (file.mode !== undefined && file.mode !== "hosted")) return { problem: "unavailable" };
      name = cleanName(file.name) ?? cleanName(file.title);
      // Only a file that is in the founders' own channel. The bot may see others.
      const shares = object(object(file.shares)?.public);
      if (!(Array.isArray(file.channels) && file.channels.includes(config.channel)) && !(shares && Object.hasOwn(shares, config.channel))) return { problem: "unavailable", name };
      const size = Number(file.size);
      if (!Number.isSafeInteger(size) || size < 0) return { problem: "unavailable", name };
      if (size === 0) return { problem: "empty", name };
      if (size > fileLimits.bytes) return { problem: "too_big", name };
      const address = pictureAddress(file.url_private_download ?? file.url_private);
      if (!address) return { problem: "unavailable", name };
      // Without the scope Slack answers with a redirect to its sign-in page, or with that page itself.
      const download = await send(address, { redirect: "manual", cache: "no-store", signal, headers });
      if (download.status !== 200) { await download.body?.cancel().catch(() => undefined); return { problem: "unavailable", name }; }
      const bytes = await limited(download, fileLimits.bytes);
      if (!bytes) return { problem: "too_big", name };
      if (bytes.length !== size) return { problem: "unavailable", name };
      return { name, type: String(file.mimetype ?? ""), bytes };
    } catch { return { problem: "unavailable", name }; }
  };
}

type Outcome = { name: string | null } & ({ kept: { title: string; bytes: number } } | { problem: SlackFileProblem | "already" | "storage" | "time" });
const why: Record<SlackFileProblem | "already" | "storage" | "time", string> = {
  scope: "HQ isn’t allowed to open files in Slack yet. In the Slack app’s settings, under OAuth & Permissions, add the bot scope files:read and reinstall the app.",
  unavailable: "HQ couldn’t open it in Slack. Post it again.",
  too_big: "it is larger than 50 MB. HQ stores files up to 50 MB.",
  empty: "it is empty.",
  already: "it is already in HQ.",
  storage: "HQ couldn’t reach its file storage. Post it again in a moment.",
  time: "HQ ran out of time before it got to it. Post it again on its own.",
};
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** A file's name as HQ says it in Slack: never one that looks like a secret. */
const shown = (name: string | null) => name && !looksSecret(name) ? escape(name) : "One file";
export const documentsPath = "/internal/control-room/map?area=logistics#logistics-documents";

export type StoreDeps = {
  config: Pick<SlackConfig, "channel" | "origin">; storage: FilesStorage | null;
  /** Names of the storage settings that are missing (hq-files-storage.ts). */
  missing: readonly string[];
  read: SlackFileRead; match: MatchItem[]; now?: () => number; budgetMs?: number;
};

/**
 * Stores the files of one Slack message and returns the one reply HQ posts in its thread. `founder` is the HQ account
 * of the person who posted; `rest` is their words after "store". Never throws for a single file: each one is stored or
 * named with the reason it was not.
 */
export async function storeSlackFiles(db: Pick<Pool, "query">, input: { files: string[]; rest: string; founder: string; ts: string }, deps: StoreDeps) {
  const now = deps.now ?? Date.now, deadline = now() + (deps.budgetMs ?? slackFileLimits.budgetMs);
  const stored = await filesStored(db).catch(() => false), setup = setupProblem({ stored, missing: deps.missing });
  if (setup || !deps.storage) return { stored: 0, text: (setup ?? "File storage isn’t set up on this HQ yet.") + " Nothing was stored." };
  const storage = deps.storage;
  const ids = [...new Set(input.files)], taken = ids.slice(0, fileLimits.message), left = ids.length - taken.length;
  const category = slackCategory(input.rest), component = mentionsIn(input.rest, deps.match, deps.config.origin).component;
  const permalink = slackPermalink(deps.config.channel, input.ts);
  const outcomes: Outcome[] = [];
  for (const file of taken) {
    const remaining = deadline - now();
    if (remaining < 2000) { outcomes.push({ name: null, problem: "time" }); continue; }
    let name: string | null = null;
    try {
      if (await slackFileKept(db, file)) { outcomes.push({ name, problem: "already" }); continue; }
      const signal = AbortSignal.timeout(remaining);
      const found = await deps.read(file, signal);
      if ("problem" in found) { outcomes.push({ name: found.name ?? null, problem: signal.aborted ? "time" : found.problem }); continue; }
      name = found.name ?? "file";
      const title = slackTitle(input.rest, name, taken.length > 1), kept = storedName(name, title);
      const id = randomUUID(), path = objectPath(category, id, kept, new Date(now()));
      await storage.upload(path, found.bytes, mimeOf(name, found.type), { signal });
      let added = false;
      try {
        added = await insertSlackFile(db, { id, category, title, component, name: kept, mime: mimeOf(name, found.type), bytes: found.bytes.length,
          sha256: createHash("sha256").update(found.bytes).digest("hex"), path, slackFile: file, permalink, founder: input.founder });
      } finally {
        // Bytes without a row are never left behind.
        if (!added) await storage.remove(path).catch(() => undefined);
      }
      outcomes.push(added ? { name: kept, kept: { title, bytes: found.bytes.length } } : { name, problem: "already" });
    } catch (error) {
      console.error("[hq-files] slack", error instanceof StorageFailure ? error.kind : (error as { code?: unknown })?.code ?? (error instanceof Error ? error.name : "unknown"));
      outcomes.push({ name, problem: deadline - now() < 1000 ? "time" : "storage" });
    }
  }
  const kept = outcomes.filter(outcome => "kept" in outcome) as Extract<Outcome, { kept: unknown }>[];
  const failed = outcomes.filter(outcome => "problem" in outcome) as Extract<Outcome, { problem: unknown }>[];
  const item = (outcome: (typeof kept)[number]) => `“${escape(outcome.kept.title)}” (${shown(outcome.name)}, ${formatBytes(outcome.kept.bytes)})`;
  const under = "under *" + escape(categoryLabel(category)) + "*";
  const lines = [
    ...(kept.length === 1 ? [`Stored in HQ ${under}: ${item(kept[0])}.`] : kept.length ? [`Stored ${kept.length} files in HQ ${under}:`, ...kept.map(outcome => "• " + item(outcome))] : []),
    ...(failed.length ? [kept.length ? "Not stored:" : "HQ stored nothing.", ...failed.map(outcome => "• " + shown(outcome.name) + ": " + why[outcome.problem])] : []),
    ...(left > 0 ? [`HQ stores at most ${fileLimits.message} files from one message, so it left out ${left}. Post ${left === 1 ? "it" : "them"} in another message.`] : []),
    ...(kept.length ? ["<" + escape(deps.config.origin + documentsPath) + "|Open Documents in HQ>"] : []),
  ];
  return { stored: kept.length, text: lines.join("\n") };
}
