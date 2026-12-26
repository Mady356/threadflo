import { createHash } from "node:crypto";
import type { Pool } from "pg";
import type { SlackConfig } from "./hq-slack";
import { WorkerError, type WorkerDevice } from "./hq-worker";

/**
 * "Screenshot to fix" (docs/architecture/hq-slack.md, "Pictures"): a founder's picture in the HQ channel, for the agent that
 * plans the job. A screenshot can show a merchant's customers, so HQ never keeps one:
 *  - HQ stores Slack's file id and nothing else: not the picture, its name, its address or its title.
 *  - The Mac that holds the claimed job, before it has a plan, asks this HQ for it. HQ reads it from Slack with the bot token
 *    and passes it on in the same request. Nothing is written or logged.
 *  - The token goes to two addresses only, slack.com and files.slack.com, and no redirect is followed.
 */

export const pictureLimits = { bytes: 3_000_000, infoMs: 5000, fileMs: 9000 } as const;
export type PictureType = "png" | "jpg" | "webp";
export type PictureProblem = "picture_scope" | "picture_unavailable" | "picture_unsupported" | "picture_too_big";
type Json = Record<string, unknown>;
const object = (value: unknown): Json | null => value && typeof value === "object" && !Array.isArray(value) ? value as Json : null;
export const slackFile = /^F[A-Z0-9]{6,20}$/;
const readable = new Set(["image/png", "image/jpeg", "image/webp"]);
// Slack makes a small PNG or JPEG of these, which HQ reads instead.
const converted = new Set(["image/heic", "image/heif"]);

/** What the bytes are, whatever Slack or the sender called them. */
export function pictureType(bytes: Uint8Array): PictureType | null {
  const at = (start: number, ...values: number[]) => values.every((value, index) => bytes[start + index] === value);
  if (bytes.length < 16) return null;
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (at(0, 0xff, 0xd8, 0xff)) return "jpg";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "webp";
  return null;
}

/** An address the bot token may be sent to for a file: Slack's file host and nothing else. */
export function pictureAddress(value: unknown) {
  if (typeof value !== "string" || value.length > 1000) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "files.slack.com" && !url.port && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

/** The body, given up as soon as it is larger than HQ passes on. */
export async function limited(response: Response, limit: number) {
  if (Number(response.headers.get("content-length") ?? 0) > limit) { await response.body?.cancel().catch(() => undefined); return null; }
  const reader = response.body?.getReader(), parts: Uint8Array[] = [];
  if (!reader) return Buffer.alloc(0);
  for (let size = 0; ;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts);
    size += value.length;
    if (size > limit) { await reader.cancel().catch(() => undefined); return null; }
    parts.push(value);
  }
}

export type PictureReader = {
  /** Before a job starts: whether HQ can open this file at all. Null when it can. */
  check: (file: string) => Promise<PictureProblem | null>;
  read: (file: string) => Promise<{ type: PictureType; bytes: Buffer } | { problem: PictureProblem }>;
};
export function pictureReader(config: Pick<SlackConfig, "token" | "channel">, { send = fetch }: { send?: typeof fetch } = {}): PictureReader {
  const headers = { authorization: "Bearer " + config.token };
  async function info(file: string): Promise<{ file: Json } | { problem: PictureProblem }> {
    if (!slackFile.test(file)) return { problem: "picture_unavailable" };
    try {
      const response = await send("https://slack.com/api/files.info", { method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(pictureLimits.infoMs),
        headers: { ...headers, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ file }).toString() });
      const answer = response.ok ? object(await response.json()) : null, found = object(answer?.file);
      if (answer?.ok !== true) return { problem: ["missing_scope", "no_permission", "not_allowed_token_type"].includes(String(answer?.error)) ? "picture_scope" : "picture_unavailable" };
      // A file kept somewhere else, a post or a snippet is not a picture in Slack.
      if (!found || found.id !== file || found.is_external === true || (found.mode !== undefined && found.mode !== "hosted")) return { problem: "picture_unavailable" };
      if (!readable.has(String(found.mimetype)) && !converted.has(String(found.mimetype))) return { problem: "picture_unsupported" };
      return { file: found };
    } catch { return { problem: "picture_unavailable" }; }
  }
  return {
    async check(file) { const found = await info(file); return "problem" in found ? found.problem : null; },
    async read(id) {
      const found = await info(id);
      if ("problem" in found) return found;
      const { file } = found, shares = object(object(file.shares)?.public);
      // Only a file that is in the founders' own channel. The bot may see others.
      if (!(Array.isArray(file.channels) && file.channels.includes(config.channel)) && !(shares && Object.hasOwn(shares, config.channel))) return { problem: "picture_unavailable" };
      // The original when it is small enough, else Slack's own smaller copy of it.
      const whole = readable.has(String(file.mimetype)) && !(Number(file.size) > pictureLimits.bytes);
      const addresses = [...(whole ? [file.url_private_download ?? file.url_private] : []), file.thumb_1024, file.thumb_960, file.thumb_720].map(pictureAddress).filter(address => address !== null).slice(0, 2);
      if (!addresses.length) return { problem: whole ? "picture_unavailable" : "picture_too_big" };
      let problem: PictureProblem = "picture_unavailable";
      const signal = AbortSignal.timeout(pictureLimits.fileMs);
      for (const address of addresses) {
        try {
          // Without the scope Slack answers with a redirect to its sign-in page, or with that page itself.
          const response = await send(address, { redirect: "manual", cache: "no-store", signal, headers });
          if (response.status !== 200) { await response.body?.cancel().catch(() => undefined); problem = "picture_unavailable"; continue; }
          const bytes = await limited(response, pictureLimits.bytes);
          if (!bytes) { problem = "picture_too_big"; continue; }
          const type = pictureType(bytes);
          if (type) return { type, bytes };
          problem = "picture_unsupported";
        } catch { problem = "picture_unavailable"; }
      }
      return { problem };
    },
  };
}

/** The picture of the job this Mac holds, under this fence, while it is still making the plan. Never for a job with a plan. */
export async function jobPicture(db: Pick<Pool, "query">, device: WorkerDevice, input: Json, reader: PictureReader | null) {
  const { goal, fence } = input;
  if (typeof goal !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(goal) || !Number.isSafeInteger(fence) || (fence as number) < 1) throw new WorkerError("invalid_command", 400);
  const { rows: [job] } = await db.query<{ file: string | null; control: string | null }>(`SELECT packet->'picture'->>'file' AS file, control FROM threadflo_hq.worker_jobs
    WHERE goal=$1 AND fence=$2 AND worker=$3 AND lease_expires_at > clock_timestamp() AND state IN ('claimed', 'discovery')`, [goal, fence, device.id]);
  if (!job) throw new WorkerError("stale_claim");
  if (job.control) throw new WorkerError("control_pending");
  if (!job.file) throw new WorkerError("picture_unavailable", 404);
  if (!reader) throw new WorkerError("picture_unavailable");
  const found = await reader.read(job.file);
  if ("problem" in found) throw new WorkerError(found.problem);
  return { type: found.type, sha256: createHash("sha256").update(found.bytes).digest("hex"), data: found.bytes.toString("base64") };
}

// ------------------------------------------------------------------ In a Slack message and a task's thread

/** The picture in a signed message event. Undefined: no picture, so the message is read as before. */
export function readPicture(files: unknown): { file: string; more: boolean } | { problem: true } | undefined {
  if (!Array.isArray(files)) return undefined;
  const pictures = files.slice(0, 20).map(object).filter(file => file && (String(file.mimetype).startsWith("image/") || file.file_access === "check_file_info"));
  if (!pictures.length) return undefined;
  const good = pictures.filter(file => typeof file!.id === "string" && slackFile.test(file!.id) && file!.is_external !== true && (file!.mode === undefined || file!.mode === "hosted" || file!.file_access === "check_file_info") &&
    (file!.file_access === "check_file_info" || readable.has(String(file!.mimetype)) || converted.has(String(file!.mimetype))));
  return good.length ? { file: good[0]!.id as string, more: pictures.length > 1 } : { problem: true };
}

/** The newest picture among a thread's changes (hq-slack-plans.ts keeps Slack's id there). */
export function pictureOf(changes: unknown): string | null {
  const file = Array.isArray(changes) ? changes.map(object).map(change => change?.picture).filter(value => typeof value === "string" && slackFile.test(value)).at(-1) : null;
  return typeof file === "string" ? file : null;
}
/** The picture of a Slack draft that is queued from HQ instead of from its thread. */
export async function notePicture(db: Pick<Pool, "query">, note: string): Promise<string | null> {
  if (!(await db.query("SELECT to_regclass('threadflo_hq.slack_threads') IS NOT NULL AS found")).rows[0]?.found) return null;
  return pictureOf((await db.query("SELECT changes FROM threadflo_hq.slack_threads WHERE note=$1", [note])).rows[0]?.changes);
}

export const pictureWords = "Fix what the attached picture shows.";
/** Said when a job with a picture starts, before any agent has seen it. */
export const pictureNotice = "Your picture goes to the agent that plans it on the Mac, Codex or Claude, and is deleted there afterwards. HQ does not keep it. Please leave customers’ names, numbers and amounts out of pictures.";
export const pictureProblems: Record<PictureProblem, string> = {
  picture_scope: "HQ isn’t allowed to open pictures in Slack yet, so nothing was started. In the Slack app’s settings, under OAuth & Permissions, add the bot scope files:read and reinstall the app. Until then, say it in words.",
  picture_unavailable: "HQ couldn’t open that picture in Slack, so nothing was started. Post it again, or say it in words.",
  picture_unsupported: "HQ can’t read that kind of picture, so nothing was started. Post a PNG, JPEG or WebP, or say it in words.",
  picture_too_big: "That picture is too big for HQ, so nothing was started. Post a smaller one, or say it in words.",
};
