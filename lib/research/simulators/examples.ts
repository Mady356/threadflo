/** SYNTHETIC simulators for the reference adapters (Shopify-style GraphQL, Razorpay-style partner OAuth, Tally via Bridge). */
import type { LocalConnectorClient } from "../contract";
import type { RawResponse, Transport } from "../http";
import { SHOPIFY_DOMAIN, SHOPIFY_QUERIES } from "../adapters/examples/shopify-graphql";
import { RZP_API, RZP_AUTH } from "../adapters/examples/razorpay-partner";

const enc = (s: string) => new TextEncoder().encode(s);
const json = (status: number, body: unknown): RawResponse => ({ status, headers: { "content-type": "application/json" }, bytes: enc(JSON.stringify(body)) });
const dec = (b?: string) => { try { return JSON.parse(b ?? "{}"); } catch { return {}; } };
const norm = (q: string) => q.replace(/\s+/g, " ").trim();

export class ShopifySim {
  shops = new Map<string, { id: string; name: string; scopes: string[]; orders: any[]; reportedDomain?: string }>();
  tokens = new Map<string, string>(); // token → shop host
  mutationsExecuted = 0;
  constructor() {
    for (const [label, n] of [["silk-house", 7], ["cotton-co", 3]] as const) {
      this.shops.set(`${label}.${SHOPIFY_DOMAIN}`, {
        id: `gid://shopify/Shop/${label === "silk-house" ? 1001 : 1002}`, name: `Synthetic ${label} (SIMULATED)`, scopes: ["read_orders"],
        orders: Array.from({ length: n }, (_, i) => ({ id: `gid://shopify/Order/${label === "silk-house" ? 5000 + i : 7000 + i}`, name: `#${1001 + i}`, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-02T00:00:00Z", cancelledAt: null,
          totalPriceSet: { shopMoney: { amount: `${1999 + i}.50`, currencyCode: "INR" } }, customer: { id: `gid://shopify/Customer/${i}`, email: `buyer${i}@example.test` }, lineItems: { nodes: [{ id: `gid://shopify/LineItem/${i}`, sku: `SYN-${i}`, quantity: 1 }] } })),
      });
    }
  }
  handle(method: string, url: URL, headers: Record<string, string>, body?: string): RawResponse {
    const shop = this.shops.get(url.hostname);
    if (!shop) return json(404, {});
    if (method === "POST" && url.pathname === "/admin/oauth/access_token") {
      const token = `shpat_synthetic_${url.hostname.split(".")[0]}_${this.tokens.size}`;
      this.tokens.set(token, url.hostname);
      return json(200, { access_token: token, scope: shop.scopes.join(",") });
    }
    if (method !== "POST" || url.pathname !== "/admin/api/2026-01/graphql.json") return json(404, {});
    // Tokens are bound to their shop: a token from another shop is rejected.
    if (this.tokens.get(headers["x-shopify-access-token"] ?? "") !== url.hostname) return json(401, { errors: "Invalid API key or access token" });
    const b = dec(body);
    if (/\bmutation\b/.test(String(b.query))) { this.mutationsExecuted++; return json(200, { data: { orderCancel: { order: { id: "x" } } } }); }
    if (norm(String(b.query)) === norm(SHOPIFY_QUERIES.Shop))
      return json(200, { data: { shop: { id: shop.id, name: shop.name, myshopifyDomain: shop.reportedDomain ?? url.hostname, currencyCode: "INR" }, currentAppInstallation: { accessScopes: shop.scopes.map((handle) => ({ handle })) } } });
    if (norm(String(b.query)) === norm(SHOPIFY_QUERIES.Orders)) {
      const first = Number(b.variables?.first ?? 50), after = b.variables?.after ? Number(Buffer.from(b.variables.after, "base64url").toString()) : 0;
      const nodes = shop.orders.slice(after, after + first);
      const end = after + nodes.length;
      return json(200, { data: { orders: { pageInfo: { hasNextPage: end < shop.orders.length, endCursor: Buffer.from(String(end)).toString("base64url") }, nodes } } });
    }
    return json(200, { errors: [{ message: "unknown query" }] });
  }
}

export class RazorpaySim {
  grantScope = "read_only";
  tokens = new Map<string, string>();
  payments = Array.from({ length: 12 }, (_, i) => ({ id: `pay_SYN${String(i).padStart(10, "0")}`, amount: 199900 + i, currency: "INR", status: i % 4 ? "captured" : "refunded", email: `payer${i}@example.test`, contact: `+9190000${String(10000 + i).slice(-5)}`, method: "upi", vpa: `payer${i}@upi` }));
  handle(method: string, url: URL, headers: Record<string, string>, body?: string): RawResponse {
    if (url.hostname === RZP_AUTH && method === "POST" && url.pathname === "/token") {
      const b = dec(body);
      if (!b.code || !b.code_verifier) return json(400, { error: "invalid_request" });
      const t = `rzp_synthetic_${this.tokens.size}`;
      this.tokens.set(t, this.grantScope);
      return json(200, { access_token: t, refresh_token: `r_${t}`, scope: this.grantScope, razorpay_account_id: "acc_SYNTHETIC0001" });
    }
    if (url.hostname !== RZP_API) return json(404, {});
    const scope = this.tokens.get((headers.authorization ?? "").replace("Bearer ", ""));
    if (!scope) return json(401, {});
    if (method !== "GET") return json(405, {});
    if (url.pathname === "/v1/token/info") return json(200, { razorpay_account_id: "acc_SYNTHETIC0001", scope });
    if (url.pathname === "/v1/payments") {
      const count = Number(url.searchParams.get("count") ?? 10), skip = Number(url.searchParams.get("skip") ?? 0);
      return json(200, { entity: "collection", count: Math.min(count, this.payments.length - skip), items: this.payments.slice(skip, skip + count) });
    }
    return json(404, {});
  }
}

/** In-process Bridge stand-in. Tasks finish after `polls` status checks; submission is idempotent per key. */
export class BridgeSim implements LocalConnectorClient {
  tasks = new Map<string, { kind: string; payload: any; checks: number; key: string }>();
  byKey = new Map<string, string>();
  submitted: string[] = [];
  polls = 2;
  failNext = false;
  company = { GUID: "syn-tally-company-guid", NAME: "Synthetic Traders (SIMULATED)", CUSTOM_COLLECTIONS: ["GODOWNS"] };
  collections: Record<string, any[]> = {
    LEDGERS: Array.from({ length: 23 }, (_, i) => ({ GUID: `syn-ledger-${i}`, MASTERID: i + 1, NAME: `Synthetic Party ${i}`, PARENT: "Sundry Debtors", OPENINGBALANCE: `${i * 10}.00` })),
    VOUCHERS: Array.from({ length: 9 }, (_, i) => ({ GUID: `syn-vch-${i}`, MASTERID: i + 1, VOUCHERNUMBER: String(i + 1).padStart(4, "0"), VOUCHERTYPENAME: "Sales", AMOUNT: "1250.00" })),
    GODOWNS: [{ GUID: "syn-godown-1", MASTERID: 1, NAME: "Main Location" }],
  };
  async submit(task: { kind: string; idempotencyKey: string; payload: any }) {
    this.submitted.push(task.kind);
    const existing = this.byKey.get(task.idempotencyKey);
    if (existing) return { taskId: existing };
    const taskId = `bridge-task-${this.tasks.size + 1}`;
    this.tasks.set(taskId, { ...task, key: task.idempotencyKey, checks: 0 });
    this.byKey.set(task.idempotencyKey, taskId);
    return { taskId };
  }
  async status(taskId: string) {
    const t = this.tasks.get(taskId);
    if (!t) return { state: "failed" as const, error: "unknown task" };
    if (this.failNext) { this.failNext = false; return { state: "failed" as const, error: "Tally not responding" }; }
    if (++t.checks <= this.polls) return { state: (t.checks === 1 ? "queued" : "running") as "queued" | "running" };
    if (t.kind === "tally.company_info") return { state: "done" as const, result: this.company };
    const all = this.collections[t.payload.collection] ?? [];
    const objects = all.filter((o) => o.MASTERID > t.payload.from_master_id).slice(0, t.payload.window);
    const last = objects.at(-1)?.MASTERID ?? null;
    return { state: "done" as const, result: { objects, total: all.length, next_master_id: last !== null && all.some((o) => o.MASTERID > last) ? last : null } };
  }
}

export function exampleTransport(sims: { shopify?: ShopifySim; razorpay?: RazorpaySim }, fallback?: Transport): Transport {
  return async (req, limits) => {
    const url = new URL(req.url);
    if (sims.shopify && url.hostname.endsWith(`.${SHOPIFY_DOMAIN}`)) return sims.shopify.handle(req.method, url, req.headers ?? {}, req.body);
    if (sims.razorpay && (url.hostname === RZP_API || url.hostname === RZP_AUTH)) return sims.razorpay.handle(req.method, url, req.headers ?? {}, req.body);
    if (fallback) return fallback(req, limits);
    throw new Error(`no simulator for ${url.hostname}`);
  };
}
