import { isMerchantProject } from "@/lib/observability/hosted-hq-config";
import { fileLimits } from "./hq-files-view";

/**
 * Where HQ's files are kept (docs/architecture/hq-files.md): one private bucket in Supabase file storage, reached over
 * its REST API with `fetch` and nothing else.
 *
 *  - The key is a server-side secret. It is sent to the one configured Supabase address and nowhere else, is never
 *    logged and never returned; no redirect is followed and every call gives up after a few seconds.
 *  - A founder's browser never gets the key. It gets a signed address that takes one upload to one place, or a link
 *    that opens one file for 60 seconds and always downloads it.
 *  - A failure is reported by its kind only: no address, no name and no answer from the storage reaches a log.
 */

type Env = Record<string, string | undefined>;
export type FilesConfig = { url: string; key: string; bucket: string };

export const filesVariables = ["THREADFLO_HQ_FILES_URL", "THREADFLO_HQ_FILES_KEY", "THREADFLO_HQ_FILES_BUCKET"] as const;
export const defaultBucket = "hq-files";
/** The Supabase project's own address and nothing more: no path, port, login or other host. Never a merchant project. */
export const filesUrlShape = (value: string) => {
  const found = /^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(value);
  return Boolean(found) && !isMerchantProject(found![1]);
};
/** A Supabase secret key, or the older service key (three dot-separated parts). The shape only. */
export const filesKeyShape = (value: string) =>
  /^sb_secret_[A-Za-z0-9_-]{10,200}$/.test(value) || /^eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}$/.test(value);
export const filesBucketShape = (value: string) => /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(value);

/** The names of the settings that are missing or malformed. Never their values. */
export function filesMissing(env: Env = process.env): string[] {
  const value = (name: string) => env[name]?.trim() ?? "";
  return [
    ...(filesUrlShape(value("THREADFLO_HQ_FILES_URL")) ? [] : ["THREADFLO_HQ_FILES_URL"]),
    ...(filesKeyShape(value("THREADFLO_HQ_FILES_KEY")) ? [] : ["THREADFLO_HQ_FILES_KEY"]),
    ...(!value("THREADFLO_HQ_FILES_BUCKET") || filesBucketShape(value("THREADFLO_HQ_FILES_BUCKET")) ? [] : ["THREADFLO_HQ_FILES_BUCKET"]),
  ];
}

/** The storage settings, or null. Files are stored only when both are present and well formed. */
export function filesConfig(env: Env = process.env): FilesConfig | null {
  if (filesMissing(env).length) return null;
  return { url: env.THREADFLO_HQ_FILES_URL!.trim(), key: env.THREADFLO_HQ_FILES_KEY!.trim(), bucket: env.THREADFLO_HQ_FILES_BUCKET?.trim() || defaultBucket };
}

export class StorageFailure extends Error {
  constructor(public kind: "refused" | "unreachable" | "answer") { super("storage_" + kind); }
}

export const storageLimits = { callMs: 8000, uploadMs: 40_000 } as const;
const objectPath = /^[a-z-]+\/[0-9]{4}\/[0-9a-f-]{36}-[A-Za-z0-9._-]+$/;

export type FilesStorage = {
  /** An address that takes one upload of this object, without the key. For the founder's browser. */
  signUpload: (path: string) => Promise<string>;
  /** The object's size in bytes, or null when it is not there. */
  info: (path: string) => Promise<{ bytes: number } | null>;
  /** A link that downloads the object under `name`, for 60 seconds. */
  signDownload: (path: string, name: string) => Promise<string>;
  /** Puts bytes there, from the server (a file from Slack). Never replaces an object. */
  upload: (path: string, bytes: Uint8Array, mime: string, options?: { signal?: AbortSignal }) => Promise<void>;
  remove: (path: string) => Promise<void>;
};

export function filesStorage(config: FilesConfig, { send = fetch }: { send?: typeof fetch } = {}): FilesStorage {
  if (!filesUrlShape(config.url) || !filesKeyShape(config.key) || !filesBucketShape(config.bucket)) throw new StorageFailure("refused");
  const base = config.url + "/storage/v1";
  const object = config.bucket + "/";
  // The newer keys go in `apikey`; the older service key is also the bearer. Supabase's own client sends both.
  const headers = { apikey: config.key, authorization: "Bearer " + config.key };
  const checked = (path: string) => { if (!objectPath.test(path) || path.length > 400) throw new StorageFailure("refused"); return path; };
  async function call(method: string, route: string, { body, type = "application/json", timeoutMs = storageLimits.callMs, signal, more = {} }:
    { body?: BodyInit; type?: string; timeoutMs?: number; signal?: AbortSignal; more?: Record<string, string> } = {}) {
    const address = base + route;
    // The key leaves this function for the configured project only.
    if (new URL(address).origin !== config.url) throw new StorageFailure("refused");
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      return await send(address, { method, redirect: "error", cache: "no-store", signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: { ...headers, ...(body !== undefined && { "content-type": type }), ...more }, ...(body !== undefined && { body }) });
    } catch { throw new StorageFailure("unreachable"); }
  }
  const json = async (response: Response) => {
    const value: unknown = await response.json().catch(() => null);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  };
  const done = async (response: Response) => { await response.body?.cancel().catch(() => undefined); };
  /** A signed address from the storage's answer: on the same project, for this very object, with a token and nothing else. */
  const signed = (relative: unknown, route: string) => {
    if (typeof relative !== "string" || relative.length > 4000) throw new StorageFailure("answer");
    const url = new URL(base + (relative.startsWith("/") ? relative : "/" + relative));
    if (url.origin !== config.url || url.pathname !== "/storage/v1" + route || !url.searchParams.get("token") || [...url.searchParams.keys()].some(key => key !== "token")) throw new StorageFailure("answer");
    return url;
  };
  return {
    async signUpload(path) {
      const route = "/object/upload/sign/" + object + checked(path);
      const response = await call("POST", route, { body: "{}" });
      if (!response.ok) { await done(response); throw new StorageFailure("answer"); }
      return signed((await json(response))?.url, route).href;
    },
    async info(path) {
      const response = await call("GET", "/object/info/" + object + checked(path));
      // The storage answers 400 or 404 for an object that is not there.
      if (response.status === 400 || response.status === 404) { await done(response); return null; }
      if (!response.ok) { await done(response); throw new StorageFailure("answer"); }
      const found = await json(response), meta = found?.metadata && typeof found.metadata === "object" ? found.metadata as Record<string, unknown> : null;
      const bytes = Number(found?.size ?? meta?.size);
      if (!Number.isSafeInteger(bytes) || bytes < 0) throw new StorageFailure("answer");
      return { bytes };
    },
    async signDownload(path, name) {
      const route = "/object/sign/" + object + checked(path);
      const response = await call("POST", route, { body: JSON.stringify({ expiresIn: fileLimits.link }) });
      if (!response.ok) { await done(response); throw new StorageFailure("answer"); }
      const url = signed((await json(response))?.signedURL, route);
      // `download` makes the storage answer with "Content-Disposition: attachment": the file is saved, never shown.
      url.searchParams.set("download", name);
      return url.href;
    },
    async upload(path, bytes, mime, { signal } = {}) {
      if (!bytes.length || bytes.length > fileLimits.bytes || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mime)) throw new StorageFailure("refused");
      const response = await call("POST", "/object/" + object + checked(path), { body: bytes as unknown as BodyInit, type: mime, timeoutMs: storageLimits.uploadMs, signal,
        more: { "x-upsert": "false", "cache-control": "max-age=3600" } });
      await done(response);
      if (!response.ok) throw new StorageFailure("answer");
    },
    async remove(path) {
      const response = await call("DELETE", "/object/" + config.bucket, { body: JSON.stringify({ prefixes: [checked(path)] }) });
      await done(response);
      if (!response.ok) throw new StorageFailure("answer");
    },
  };
}
