import { request } from "node:https";
import { publicAddress, validatePublicDNS } from "./destinations";

export type PublicGETDependencies = { resolve: typeof validatePublicDNS; request: typeof request };

/** Pin each HTTPS request to an admitted public address, preserving hostname TLS verification/SNI. */
export async function publicGET(url: URL, headers: Record<string, string>, timeout: number, maxBytes: number,
  dependencies: PublicGETDependencies = { resolve: validatePublicDNS, request }) {
  if (url.protocol !== "https:" || url.username || url.password || url.port) throw new Error("A public HTTPS origin is required");
  const addresses = await dependencies.resolve(url.hostname), address = addresses[0];
  if (!address || addresses.some(row => !publicAddress(row.address))) throw new Error("Public transport cannot connect to a private address");
  const safeHeaders = Object.fromEntries(Object.entries(headers).filter(([name]) => ["accept", "accept-language", "user-agent", "sec-fetch-dest", "sec-fetch-mode", "sec-fetch-site"].includes(name.toLowerCase())));
  safeHeaders["accept-encoding"] = "identity";
  return new Promise<{ status: number; headers: Record<string, string>; body: Buffer }>((resolve, reject) => {
    const outgoing = dependencies.request(url, { method: "GET", headers: safeHeaders, agent: false, family: address.family,
      servername: url.hostname, rejectUnauthorized: true,
      lookup: (_hostname, _options, callback) => callback(null, address.address, address.family),
    }, response => {
      if (response.headers["content-encoding"] && response.headers["content-encoding"] !== "identity") {
        const error = new Error("Compressed public responses are outside the byte-bound inspection profile"); reject(error); outgoing.destroy(error); return;
      }
      const chunks: Buffer[] = []; let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) { const error = new Error("Public response byte budget exceeded"); reject(error); outgoing.destroy(error); return; }
        chunks.push(chunk);
      });
      response.on("end", () => resolve({ status: response.statusCode || 0,
        headers: Object.fromEntries(Object.entries(response.headers).filter(([name, value]) => name !== "set-cookie" && value !== undefined).map(([name, value]) => [name, Array.isArray(value) ? value.join(", ") : String(value)])),
        body: Buffer.concat(chunks) }));
      response.on("error", reject);
    });
    outgoing.setTimeout(timeout, () => outgoing.destroy(new Error("Public read-only request timed out")));
    outgoing.on("error", reject); outgoing.end();
  });
}
