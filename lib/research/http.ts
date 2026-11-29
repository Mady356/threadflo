import { lookup } from "node:dns";
import { Agent as HttpsAgent, request as httpsRequest, type RequestOptions } from "node:https";
import { connect as netConnect, isIP, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";
import type { AdapterManifest, EndpointRule, HttpClient, HttpRequest, HttpResponse } from "./contract";
import { InvalidProviderResponse, MutationBlocked, ResearchError } from "./contract";
import { assertEgressPermitted } from "./gate";

export const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;
const TIMEOUT_MS = 30_000;

/** Raw transport result: bytes exactly as received. */
export interface RawResponse { status: number; headers: Record<string, string>; bytes: Uint8Array }
/** Transport below the guard. Tests inject an in-process simulator; production uses pinnedHttpsTransport. */
export type Transport = (request: Required<Pick<HttpRequest, "method" | "url">> & HttpRequest, limits: { maxBytes: number; timeoutMs: number }) => Promise<RawResponse>;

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
 * The body is returned as raw bytes; nothing is decoded here.
 */
export const pinnedHttpsTransport: Transport = (req, limits) =>
  new Promise((resolve, reject) => {
    // Fixture-only gate: no real egress until live research is separately authorized.
    try { assertEgressPermitted(); } catch (e) { return reject(e); }
    const url = new URL(req.url);
    // The isolated local collector has no direct route; it must tunnel through the reviewed egress proxy.
    const proxy = process.env.RESEARCH_EGRESS_PROXY;
    if (!proxy && process.env.RESEARCH_EGRESS_PROXY_REQUIRED === "1") return reject(new ResearchError("the collector egress proxy is required but not configured", "egress_refused", 403));
    const requestOptions: RequestOptions & { autoSelectFamily: false } = {
        method: req.method,
        host: url.hostname,
        path: `${url.pathname}${url.search}`,
        headers: req.headers,
        timeout: limits.timeoutMs,
        autoSelectFamily: false, // the validated DNS callback returns one pinned address, never an address list
        lookup: (host, options, callback) =>
          lookup(host, { ...options, all: false }, (error, address, family) => {
            if (error) return callback(error, address, family);
            if (isPrivateAddress(String(address))) return callback(new Error("provider host resolved to a private address"), address, family);
            callback(null, address, family);
          }),
      };
    if (proxy) {
      // DNS and the private-address check happen in the proxy, which pins the address it validated.
      delete requestOptions.lookup;
      requestOptions.agent = tunnelAgent(proxy, url.hostname);
    }
    const r = httpsRequest(requestOptions, (res) => {
        const declared = Number(res.headers["content-length"] ?? NaN);
        if (declared > limits.maxBytes) { res.destroy(); return reject(new InvalidProviderResponse("provider response exceeds the size limit")); }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > limits.maxBytes) { res.destroy(); reject(new InvalidProviderResponse("provider response exceeded the size limit")); }
          else chunks.push(c);
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, String(v)])), bytes: new Uint8Array(Buffer.concat(chunks)) }));
        res.on("error", reject);
      },
    );
    r.on("timeout", () => r.destroy(new ResearchError("provider request timed out", "timeout", 504)));
    r.on("error", reject);
    if (req.body) r.write(req.body);
    r.end();
  });

/** One-shot agent: CONNECT through the proxy, then ordinary TLS with certificate and hostname verification. */
function tunnelAgent(proxyUrl: string, host: string) {
  const proxy = new URL(proxyUrl);
  if (proxy.protocol !== "http:" || !proxy.hostname || proxy.username || proxy.pathname !== "/") throw new ResearchError("invalid egress proxy URL", "egress_refused", 403);
  const agent = new HttpsAgent({ keepAlive: false, maxSockets: 1 });
  (agent as unknown as { createConnection: (o: unknown, cb: (e: Error | null, s?: Socket) => void) => void }).createConnection = (_o, cb) => {
    const raw = netConnect({ host: proxy.hostname, port: Number(proxy.port || 3128) });
    let head = "";
    const fail = (e: Error) => { raw.destroy(); cb(e); };
    raw.once("error", fail);
    raw.setTimeout(TIMEOUT_MS, () => fail(new ResearchError("egress proxy timed out", "timeout", 504)));
    raw.once("connect", () => raw.write(`CONNECT ${host}:443 HTTP/1.1\r\nhost: ${host}:443\r\n\r\n`));
    const onData = (chunk: Buffer) => {
      head += chunk.toString("latin1");
      if (head.length > 4096) return fail(new ResearchError("invalid egress proxy response", "egress_refused", 403));
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) return;
      raw.off("data", onData);
      if (!/^HTTP\/1\.[01] 200 /.test(head) || end + 4 !== head.length)
        return fail(new ResearchError("the egress proxy refused this destination", "egress_refused", 403));
      raw.setTimeout(0);
      raw.off("error", fail);
      const tls = tlsConnect({ socket: raw, servername: host, ALPNProtocols: ["http/1.1"] });
      tls.once("secureConnect", () => cb(null, tls));
      tls.once("error", (e) => cb(e));
    };
    raw.on("data", onData);
  };
  return agent;
}

const SEGMENT = /^[A-Za-z0-9._~-]+$/; // no "%", so encoded slashes or dot-segments cannot reach a different path

/** Matches a path template like "/v2/{dataset}/{id}.json". Each {param} is one safe segment (or a safe segment prefix before a literal suffix). */
export function matchTemplate(template: string, path: string): boolean {
  const t = template.split("/"), p = path.split("/");
  if (t.length !== p.length) return false;
  return t.every((seg, i) => {
    const actual = p[i];
    if (!seg.includes("{")) return seg === actual;
    const m = /^([^{}]*)\{[a-zA-Z_]+\}([^{}]*)$/.exec(seg);
    if (!m || !actual.startsWith(m[1]) || !actual.endsWith(m[2])) return false;
    const inner = actual.slice(m[1].length, actual.length - m[2].length);
    return inner.length > 0 && SEGMENT.test(inner) && inner !== "." && inner !== "..";
  });
}

/** Validates a connection-specific host (e.g. a Shopify shop domain) against the adapter's declared pattern. */
export function validateConnectionHost(manifest: AdapterManifest, host: string | null | undefined): string | null {
  const spec = manifest.connectionHost;
  if (!spec) {
    if (host) throw new MutationBlocked(`${manifest.id} does not accept a connection-specific host`);
    return null;
  }
  const h = String(host ?? "").trim().toLowerCase();
  const [prefix, suffix] = spec.pattern.split("{label}");
  if (suffix === undefined || !h.startsWith(prefix) || !h.endsWith(suffix)) throw new MutationBlocked(`host must match ${spec.pattern}`);
  const label = h.slice(prefix.length, h.length - suffix.length);
  if (!new RegExp(spec.label).test(label) || label.includes(".") || isIP(h)) throw new MutationBlocked(`invalid ${manifest.displayName} host label`);
  return h;
}

function ruleFor(manifest: AdapterManifest, connectionHost: string | null, method: string, url: URL): EndpointRule | undefined {
  const matching = manifest.endpoints.filter((e) =>
    e.method === method &&
    (e.host === "{connection}" ? connectionHost !== null && url.hostname === connectionHost : url.hostname === e.host) &&
    matchTemplate(e.path, url.pathname));
  const query = [...url.searchParams.keys()];
  if (new Set(query).size !== query.length) throw new MutationBlocked("duplicate provider query parameters are not allowed");
  const candidates = matching.filter((e) => query.every((key) => (e.query ?? []).includes(key)));
  if (candidates.length > 1) throw new MutationBlocked(`${method} ${url.hostname}${url.pathname} matches ambiguous endpoint rules`);
  return candidates[0];
}

const decoder = new TextDecoder("utf-8", { fatal: false });

/**
 * The only HTTP client adapters receive. Every request must match a declared endpoint rule:
 * exact host (or the connection's validated host), method, path template and query parameter names.
 * GET/HEAD rules are reads. POST rules are either authentication lifecycle calls or reads whose body
 * passes the rule's assertReadOnly (for example a GraphQL persisted-query allowlist).
 */
export function createGuardedHttp(
  manifest: AdapterManifest,
  transport: Transport = pinnedHttpsTransport,
  opts: { connectionHost?: string | null; onRequest?: (summary: { method: string; host: string; path: string; status?: number }) => void } = {},
): HttpClient {
  const connectionHost = opts.connectionHost ?? null;
  return async (req) => {
    const method = req.method ?? "GET";
    let url: URL;
    try { url = new URL(req.url); } catch { throw new MutationBlocked("invalid provider URL"); }
    if (url.protocol !== "https:") throw new MutationBlocked("provider URLs must use https");
    if (url.username || url.password) throw new MutationBlocked("credentials in URLs are not allowed");
    if (url.port && url.port !== "443") throw new MutationBlocked("non-standard provider port");
    if (isIP(url.hostname)) throw new MutationBlocked("IP literal provider hosts are not allowed");
    if (!["GET", "HEAD", "POST"].includes(method)) throw new MutationBlocked(`${method} is not permitted for research collection`);
    const rule = ruleFor(manifest, connectionHost, method, url);
    if (!rule) throw new MutationBlocked(`${method} ${url.hostname}${url.pathname} is not a declared ${manifest.id} endpoint`);
    const allowedQuery = new Set(rule.query ?? []);
    for (const k of url.searchParams.keys()) if (!allowedQuery.has(k)) throw new MutationBlocked(`query parameter "${k}" is not allowed for ${rule.path}`);
    if (method === "POST") {
      if (rule.purpose === "auth") { if (req.purpose !== "auth") throw new MutationBlocked("auth endpoints need purpose: auth"); }
      else if (!rule.assertReadOnly) throw new MutationBlocked("POST read endpoints must declare assertReadOnly");
      else rule.assertReadOnly(req.body ?? "");
    } else {
      if (req.body) throw new MutationBlocked(`${method} requests cannot carry a body`);
      if (rule.purpose === "auth" && req.purpose !== "auth") throw new MutationBlocked("auth endpoints need purpose: auth");
    }
    const maxBytes = Math.min(rule.maxBytes ?? MAX_RESPONSE_BYTES, MAX_DOCUMENT_BYTES);
    const raw = await transport({ ...req, method, url: url.toString() }, { maxBytes, timeoutMs: TIMEOUT_MS });
    if (raw.bytes.byteLength > maxBytes) throw new InvalidProviderResponse("provider response exceeded the size limit");
    // Only method/host/path are reported; query strings and headers can hold secrets.
    opts.onRequest?.({ method, host: url.hostname, path: url.pathname, status: raw.status });
    if (raw.status >= 300 && raw.status < 400) throw new InvalidProviderResponse("provider redirects are not followed");
    const res: HttpResponse = { status: raw.status, headers: raw.headers, bytes: raw.bytes, get text() { return decoder.decode(raw.bytes); } };
    return res;
  };
}

/** Helper for fixtures and simulators. */
export const textBytes = (s: string) => new TextEncoder().encode(s);
