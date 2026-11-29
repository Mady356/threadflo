import type { HttpRequest } from "./contract";

/**
 * Reviewed first-trial request rules, one per provider family. Each rule admits only the exact identity,
 * token and dataset reads of the approved first trial. The adapter's own endpoint allowlist still applies first;
 * these rules narrow it to the owner-approved account, origin, dataset and window recorded in the research store.
 *
 * Constants are copied from the adapters to avoid an import cycle (adapters → http → gate). The provider trial
 * test suite asserts they still equal the adapter values.
 */
export const TRIAL_CONSTANTS = {
  shopifyGraphql: "/admin/api/2026-10/graphql.json",
  shopifyToken: "/admin/oauth/access_token",
  razorpayApi: "https://api.razorpay.com",
  razorpayAuth: "https://auth.razorpay.com",
  shiprocketApi: "https://apiv2.shiprocket.in",
  shiprocketRoot: "/v1/external",
  delhiveryStaging: "https://staging-express.delhivery.com",
  delhiveryTrack: "/api/v1/packages/json/",
  metaGraph: "https://graph.facebook.com",
  metaVersion: "v27.0",
} as const;

/** Scopes the first Shopify trial requests. Customer, all-orders and write scopes need separate review. */
export const SHOPIFY_TRIAL_SCOPES = ["read_products", "read_orders", "read_locations", "read_inventory"];

export type TrialPhase = "enrollment" | "identity" | "collection";

export interface TrialRulePolicy {
  account_id: string;
  origin: string;
  auth_origin: string | null;
  datasets: string[];
}

interface Window { since: string; until: string }

interface ProviderRule {
  /** Datasets collected with an explicit provider date window, and whether `until` is exclusive. */
  windowed: Record<string, "inclusive" | "exclusive">;
  /** Datasets admitted only as a bounded full read (structure, singletons or report cohorts). */
  full: string[];
  admits(policy: TrialRulePolicy, phase: TrialPhase, request: HttpRequest, url: URL, window?: Window, dataset?: string): boolean;
}

const C = TRIAL_CONSTANTS;
const onlyParams = (url: URL, allowed: string[]) => [...url.searchParams.keys()].every((k) => allowed.includes(k));
const jsonBody = (request: HttpRequest): Record<string, unknown> | null => {
  try {
    const value = JSON.parse(request.body ?? "");
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch { return null; }
};
const formOrJsonGrant = (request: HttpRequest) =>
  (jsonBody(request)?.grant_type as string | undefined) ?? new URLSearchParams(request.body ?? "").get("grant_type");
const utcStart = (date: string) => new Date(`${date.slice(0, 10)}T00:00:00.000Z`).getTime();

const zoho: ProviderRule = {
  windowed: { invoices: "inclusive" },
  full: [],
  admits(policy, phase, request, url, window, dataset) {
    const token = request.method === "POST" && url.origin === policy.auth_origin && url.pathname === "/oauth/v2/token" && !url.search;
    const identity = request.method === "GET" && url.origin === policy.origin && url.pathname === "/books/v3/organizations" && !url.search;
    const grant = token && new URLSearchParams(request.body).get("grant_type");
    if (phase === "enrollment") return identity || grant === "authorization_code";
    if (identity || grant === "refresh_token") return true;
    return phase === "collection" && !!window && dataset === "invoices" && request.method === "GET" && url.origin === policy.origin &&
      url.pathname === "/books/v3/invoices" && url.searchParams.get("organization_id") === policy.account_id &&
      url.searchParams.get("date_start") === window.since && url.searchParams.get("date_end") === window.until;
  },
};

const shopify: ProviderRule = {
  windowed: { orders: "exclusive", products: "exclusive" },
  full: ["shop", "locations"],
  admits(policy, phase, request, url, window, dataset) {
    if (request.method !== "POST" || url.origin !== policy.origin || url.search) return false;
    const body = jsonBody(request);
    if (url.pathname === C.shopifyToken) {
      // Authorization-code exchange carries `code`; rotation carries the refresh grant.
      if (phase === "enrollment") return typeof body?.code === "string" && body.grant_type === undefined;
      return body?.grant_type === "refresh_token";
    }
    if (url.pathname !== C.shopifyGraphql || !body) return false;
    const op = body.operationName;
    if (op === "ShopIdentity") return true;
    if (phase !== "collection" || !dataset || typeof op !== "string") return false;
    const vars = (body.variables ?? {}) as Record<string, unknown>;
    // Nested pages of an approved parent record are fetched by node ID with a cursor.
    if (op.startsWith(`Shopify_${dataset}_`)) return typeof vars.id === "string" && /^gid:\/\/shopify\//.test(vars.id);
    if (op !== `Shopify_${dataset}`) return false;
    if (dataset in shopify.windowed) {
      if (!window) return false;
      const expected = `updated_at:>='${new Date(utcStart(window.since)).toISOString()}' updated_at:<'${new Date(utcStart(window.until)).toISOString()}'`;
      return vars.filter === expected;
    }
    return vars.filter === undefined || vars.filter === null;
  },
};

const RAZORPAY_PATHS: Record<string, string> = { orders: "/v1/orders", payments: "/v1/payments", refunds: "/v1/refunds" };
const razorpay: ProviderRule = {
  windowed: { orders: "exclusive", payments: "exclusive", refunds: "exclusive" },
  full: [],
  admits(policy, phase, request, url, window, dataset) {
    if (request.method === "POST" && url.origin === policy.auth_origin && url.pathname === "/token" && !url.search) {
      const grant = formOrJsonGrant(request);
      return phase === "enrollment" ? grant === "authorization_code" : grant === "refresh_token";
    }
    if (phase !== "collection" || !window || !dataset || request.method !== "GET" || url.origin !== policy.origin) return false;
    if (url.pathname !== RAZORPAY_PATHS[dataset] || !onlyParams(url, ["count", "skip", "from", "to"])) return false;
    return url.searchParams.get("from") === String(utcStart(window.since) / 1000) &&
      url.searchParams.get("to") === String(utcStart(window.until) / 1000 - 1);
  },
};

const SHIPROCKET_PATHS: Record<string, string> = { orders: "/orders", shipments: "/shipments", returns: "/orders/processing/return" };
const shiprocket: ProviderRule = {
  windowed: { orders: "inclusive", shipments: "inclusive", returns: "inclusive" },
  full: [],
  admits(policy, phase, request, url, window, dataset) {
    if (url.origin !== policy.origin) return false;
    const path = url.pathname.startsWith(C.shiprocketRoot) ? url.pathname.slice(C.shiprocketRoot.length) : null;
    if (path === null) return false;
    // Only the transient owner-run login; passwords never enter the queue.
    if (request.method === "POST") return phase === "enrollment" && path === "/auth/login" && !url.search;
    if (request.method !== "GET") return false;
    // Company identity is read from one authenticated shipment detail.
    const discovery = path === "/shipments" && url.searchParams.get("page") === "1" && url.searchParams.get("per_page") === "1" &&
      onlyParams(url, ["page", "per_page"]);
    if (discovery || (/^\/shipments\/\d{1,20}$/.test(path) && !url.search)) return true;
    if (phase !== "collection" || !window || !dataset || path !== SHIPROCKET_PATHS[dataset]) return false;
    return onlyParams(url, ["page", "per_page", "from", "to"]) &&
      url.searchParams.get("from") === window.since && url.searchParams.get("to") === window.until;
  },
};

const delhivery: ProviderRule = {
  windowed: {},
  full: ["known_awb_tracking"],
  admits(policy, _phase, request, url) {
    // The adapter restricts waybills to the sealed report cohort; this rule pins origin, path and batch shape.
    if (request.method !== "GET" || url.origin !== policy.origin || url.pathname !== C.delhiveryTrack || !onlyParams(url, ["waybill"])) return false;
    const awbs = (url.searchParams.get("waybill") ?? "").split(",");
    return awbs.length >= 1 && awbs.length <= 50 && awbs.every((a) => /^[0-9A-Za-z]{6,30}$/.test(a));
  },
};

const META_STRUCTURE = ["campaigns", "adsets", "ads"];
const META_INSIGHTS = ["insights_account_daily", "insights_campaign_daily"];
const meta: ProviderRule = {
  windowed: Object.fromEntries(META_INSIGHTS.map((k) => [k, "inclusive" as const])),
  full: ["ad_account", ...META_STRUCTURE],
  admits(policy, phase, request, url, window, dataset) {
    if (request.method !== "GET" || url.origin !== policy.origin) return false;
    const base = `/${C.metaVersion}/${policy.account_id}`;
    if (url.pathname === `/${C.metaVersion}/me/permissions`) return onlyParams(url, ["limit", "after"]);
    if (url.pathname === base) return onlyParams(url, ["fields"]);
    if (phase !== "collection" || !dataset) return false;
    if (META_STRUCTURE.includes(dataset))
      return url.pathname === `${base}/${dataset}` && onlyParams(url, ["fields", "limit", "after", "effective_status"]);
    if (!META_INSIGHTS.includes(dataset) || !window || url.pathname !== `${base}/insights`) return false;
    let range: unknown;
    try { range = JSON.parse(url.searchParams.get("time_range") ?? ""); } catch { return false; }
    const r = range as { since?: unknown; until?: unknown } | null;
    // Breakdowns are outside the first trial; attribution windows stay at the adapter default.
    return onlyParams(url, ["level", "fields", "time_range", "time_increment", "limit", "after"]) &&
      !!r && Object.keys(r).length === 2 && r.since === window.since && r.until === window.until;
  },
};

export function trialRule(provider: string): ProviderRule | undefined {
  if (/^zoho\.books\.(in|com|eu|au|jp|ca|sa|ae)$/.test(provider)) return zoho;
  return ({ "shopify.research": shopify, "razorpay.research": razorpay, shiprocket, "delhivery.staging": delhivery, "meta.ads": meta } as Record<string, ProviderRule>)[provider];
}
