import { lookup as dnsLookup } from "node:dns/promises";
import { createServer, type Server } from "node:http";
import { connect, isIP, type Socket } from "node:net";
import { isPrivateAddress } from "./http";

/**
 * Reviewed egress allowlist for the local collector. One provider per session; exact hostnames on port 443 only.
 * The collector container has no route except through this proxy (Docker internal network).
 */
const ZOHO_DC: Record<string, [string, string]> = {
  in: ["accounts.zoho.in", "www.zohoapis.in"], com: ["accounts.zoho.com", "www.zohoapis.com"], eu: ["accounts.zoho.eu", "www.zohoapis.eu"],
  au: ["accounts.zoho.com.au", "www.zohoapis.com.au"], jp: ["accounts.zoho.jp", "www.zohoapis.jp"], ca: ["accounts.zohocloud.ca", "www.zohoapis.ca"],
  sa: ["accounts.zoho.sa", "www.zohoapis.sa"], ae: ["accounts.zoho.ae", "www.zohoapis.ae"],
};
const FIXED: Record<string, string[]> = {
  "razorpay.research": ["api.razorpay.com", "auth.razorpay.com"],
  shiprocket: ["apiv2.shiprocket.in"],
  "delhivery.staging": ["staging-express.delhivery.com"],
  "meta.ads": ["graph.facebook.com"],
};

export function egressAllowlist(provider: string, shop?: string): string[] {
  const zoho = /^zoho\.books\.(in|com|eu|au|jp|ca|sa|ae)$/.exec(provider);
  if (zoho) return [...ZOHO_DC[zoho[1]]];
  if (provider === "shopify.research") {
    if (!shop || !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/.test(shop)) throw new Error("Shopify egress needs the approved myshopify.com host");
    return [shop];
  }
  const hosts = FIXED[provider];
  if (!hosts) throw new Error(`no reviewed egress allowlist for ${provider}`);
  return [...hosts];
}

export interface EgressDecision { at: string; host: string; port: number; allowed: boolean; reason: string; address?: string }
type Resolve = (host: string) => Promise<{ address: string; family: number }[]>;

export function createEgressProxy(opts: { allow: string[]; resolve?: Resolve; log?: (d: EgressDecision) => void; connectTo?: (address: string, port: number) => Socket }): Server {
  const allow = new Set(opts.allow.map((h) => h.toLowerCase()));
  const resolve: Resolve = opts.resolve ?? ((host) => dnsLookup(host, { all: true, verbatim: true }));
  const log = opts.log ?? ((d) => console.log(JSON.stringify(d)));
  const server = createServer((req, res) => {
    log({ at: new Date().toISOString(), host: String(req.headers.host ?? ""), port: 0, allowed: false, reason: "only CONNECT is permitted" });
    res.writeHead(405, { connection: "close" }).end();
  });
  server.on("connect", async (req, client: Socket) => {
    const deny = (reason: string, host = "", port = 0, status = 403) => {
      log({ at: new Date().toISOString(), host, port, allowed: false, reason });
      client.end(`HTTP/1.1 ${status} Forbidden\r\nconnection: close\r\n\r\n`);
    };
    client.on("error", () => client.destroy());
    const m = /^([a-z0-9.-]+):(\d{1,5})$/i.exec(req.url ?? "");
    if (!m) return deny("malformed CONNECT target");
    const host = m[1].toLowerCase(), port = Number(m[2]);
    if (isIP(host)) return deny("IP literals are not permitted", host, port);
    if (port !== 443) return deny("only port 443 is permitted", host, port);
    if (!allow.has(host)) return deny("host is not in the reviewed allowlist", host, port);
    let addresses: { address: string }[];
    try { addresses = await resolve(host); } catch { return deny("DNS resolution failed", host, port, 502); }
    // Every answer must be public: a rebinding answer that includes an internal address is refused outright.
    if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) return deny("host resolved to a private or reserved address", host, port);
    const address = addresses[0].address;
    const upstream = (opts.connectTo ?? ((a, p) => connect({ host: a, port: p })))(address, port);
    upstream.setTimeout(60_000, () => upstream.destroy());
    upstream.once("connect", () => {
      log({ at: new Date().toISOString(), host, port, allowed: true, reason: "allowlisted", address });
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("error", () => { if (!client.destroyed) deny("upstream connection failed", host, port, 502); });
    client.on("close", () => upstream.destroy());
  });
  return server;
}
