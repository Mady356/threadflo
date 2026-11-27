import { lookup } from "node:dns";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import type { AdapterManifest, HttpClient, HttpRequest, HttpResponse } from "./contract";
import { InvalidProviderResponse, MutationBlocked, ResearchError } from "./contract";

export const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const TIMEOUT_MS = 30_000;

/** Transport below the guard. Tests inject an in-process simulator; production uses pinnedHttpsTransport. */
export type Transport = (request: Required<Pick<HttpRequest, "method" | "url">> & HttpRequest, limits: { maxBytes: number; timeoutMs: number }) => Promise<HttpResponse>;

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    if (v.startsWith("::ffff:")) return isPrivateAddress(v.slice(7));
    return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb");
  }
  const [a, b] = ip.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

/**
 * HTTPS with the connection pinned to the address that passed the private-range check,
 * so DNS rebinding between check and connect is not possible. Redirects are not followed.
 */
export const pinnedHttpsTransport: Transport = (req, limits) =>
  new Promise((resolve, reject) => {
    const url = new URL(req.url);
    const r = httpsRequest(
      {
        method: req.method,
        host: url.hostname,
        path: `${url.pathname}${url.search}`,
        headers: req.headers,
        timeout: limits.timeoutMs,
        lookup: (host, options, callback) =>
          lookup(host, { ...options, all: false }, (error, address, family) => {
            if (error) return callback(error, address, family);
            if (isPrivateAddress(String(address))) return callback(new Error("provider host resolved to a private address"), address, family);
            callback(null, address, family);
          }),
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > limits.maxBytes) { res.destroy(); reject(new InvalidProviderResponse("provider response exceeded the size limit")); }
          else chunks.push(c);
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, String(v)])), text: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", reject);
      },
    );
    r.on("timeout", () => r.destroy(new ResearchError("provider request timed out", "timeout", 504)));
    r.on("error", reject);
    if (req.body) r.write(req.body);
    r.end();
  });

/**
 * The only HTTP client adapters receive. Business-data mutation is impossible through it:
 * only GET/HEAD are allowed, plus POST to declared auth endpoints (purpose "auth") or to
 * declared read-only POST endpoints whose body passes the adapter's own read-only assertion.
 */
export function createGuardedHttp(manifest: AdapterManifest, transport: Transport = pinnedHttpsTransport, onRequest?: (summary: { method: string; host: string; path: string; status?: number }) => void): HttpClient {
  const hosts = new Set(manifest.allowedHosts);
  return async (req) => {
    const method = req.method ?? "GET";
    let url: URL;
    try { url = new URL(req.url); } catch { throw new MutationBlocked("invalid provider URL"); }
    if (url.protocol !== "https:") throw new MutationBlocked("provider URLs must use https");
    if (url.username || url.password) throw new MutationBlocked("credentials in URLs are not allowed");
    if (url.port && url.port !== "443") throw new MutationBlocked("non-standard provider port");
    if (!hosts.has(url.hostname)) throw new MutationBlocked(`host ${url.hostname} is not in ${manifest.id}'s allowlist`);
    if (isIP(url.hostname)) throw new MutationBlocked("IP literal provider hosts are not allowed");
    if (method === "POST") {
      if (req.purpose === "auth") {
        if (!manifest.authEndpoints?.some((e) => e.host === url.hostname && e.path === url.pathname)) throw new MutationBlocked(`POST ${url.pathname} is not a declared auth endpoint`);
      } else {
        const ep = manifest.readPostEndpoints?.find((e) => e.host === url.hostname && e.path === url.pathname);
        if (!ep) throw new MutationBlocked(`POST ${url.pathname} is not a declared read endpoint`);
        ep.assertReadOnly(req.body ?? "");
      }
    } else if (method !== "GET" && method !== "HEAD") {
      throw new MutationBlocked(`${method} is not permitted for research collection`);
    } else if (req.body) {
      throw new MutationBlocked("GET requests cannot carry a body");
    }
    const res = await transport({ ...req, method, url: url.toString() }, { maxBytes: MAX_RESPONSE_BYTES, timeoutMs: TIMEOUT_MS });
    // Only method/host/path are reported; query strings and headers can hold secrets.
    onRequest?.({ method, host: url.hostname, path: url.pathname, status: res.status });
    if (res.status >= 300 && res.status < 400) throw new InvalidProviderResponse("provider redirects are not followed");
    return res;
  };
}
