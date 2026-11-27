# 11 Provider adapter implementation template

Copy this into `lib/research/adapters/<provider>.ts`, then add one import and one `registerAdapter(...)` line to `lib/research/adapters/index.ts`. Working references, all synthetic:

| Reference | Shows |
|---|---|
| [`synthetic-storefront.ts`](../../../lib/research/adapters/synthetic-storefront.ts) | OAuth, cursor pagination, incremental, tombstones, binary documents with checksum |
| [`synthetic-ledger.ts`](../../../lib/research/adapters/synthetic-ledger.ts) | API key, page numbers, no incremental |
| [`examples/shopify-graphql.ts`](../../../lib/research/adapters/examples/shopify-graphql.ts) | per-shop host, GraphQL persisted queries, write scopes refused |
| [`examples/razorpay-partner.ts`](../../../lib/research/adapters/examples/razorpay-partner.ts) | partner OAuth, `read_only` required, `read_write` refused |
| [`examples/tally-bridge.ts`](../../../lib/research/adapters/examples/tally-bridge.ts) | asynchronous Bridge tasks, `pending`, `positionKey`, dataset discovery |
| Test A29 | an offset-paginated adapter defined inline |

```ts
import {
  AuthorizationRequired, InvalidProviderResponse, RateLimited, RESEARCH_CONTRACT_VERSION, TransientProviderError,
  type AdapterContext, type HttpResponse, type ResearchAdapter,
} from "../contract";
import { isPlainObject, parseLossless, RawNumber, type JsonValue } from "../json";

const HOST = "api.example-provider.com";              // exact host; every call must match an endpoints rule

function check(res: HttpResponse) {                     // map provider status codes to contract errors
  if (res.status === 401) throw new AuthorizationRequired();
  if (res.status === 429) throw new RateLimited(Number(res.headers["retry-after"] ?? "1") * 1000);
  if (res.status >= 500) throw new TransientProviderError(`provider ${res.status}`);
  if (res.status !== 200) throw new InvalidProviderResponse(`provider returned ${res.status}`);
  const body = parseLossless(res.text);                 // never JSON.parse: it rounds large ids and drops "1.50"
  if (!isPlainObject(body)) throw new InvalidProviderResponse("body is not an object");
  return body as Record<string, JsonValue>;
}
const get = (ctx: AdapterContext, path: string) =>
  ctx.http({ url: `https://${HOST}${path}`, headers: { authorization: `Bearer ${ctx.credentials.access_token}` } }).then(check);
const idText = (v: JsonValue) => (v instanceof RawNumber ? v.source : String(v)); // never String(RawNumber object)
// Binary content (PDFs, images): use res.bytes, never res.text.

export const exampleProvider: ResearchAdapter = {
  manifest: {
    id: "example.provider", displayName: "Example Provider", adapterVersion: "0.1.0",
    contractVersion: RESEARCH_CONTRACT_VERSION, synthetic: false, kind: "api",
    auth: { method: "oauth2", requiredPermissions: ["read_orders"], forbiddenPermissions: ["write_orders"], readOnlyCredentials: "yes" },
    // Every reachable call, and nothing else. GETs are not trusted by default: declare each read path and its query parameter names.
    endpoints: [
      { host: HOST, method: "GET", path: "/me" },
      { host: HOST, method: "GET", path: "/orders", query: ["limit", "cursor", "updated_at_min"] },
      { host: HOST, method: "GET", path: "/orders/{id}" },
      { host: HOST, method: "POST", path: "/oauth/token", purpose: "auth" },
      // GraphQL reads: { host: HOST, method: "POST", path: "/graphql", assertReadOnly: persistedQueries({ Orders: "query Orders(...) { ... }" }) },
      // Per-merchant hosts: set connectionHost and use host: "{connection}" (see examples/shopify-graphql.ts).
    ],
    rateLimit: { requestsPerSecond: 2, maxRetries: 5, baseBackoffMs: 500 },
    capabilities: { oauth: true, fetchRecord: true, documents: false, health: false, revoke: false, discoverDatasets: false },
    datasets: [{
      key: "orders", label: "Orders", objectTypes: ["order"],
      identity: { field: "id", semantics: "numeric id, unique per shop", scope: "account" },
      pagination: { kind: "cursor", maxPageSize: 250, reportsTotal: false },
      history: { available: true, note: "state the real limit, e.g. 60 days without read_all_orders" },
      incremental: { supported: true, kind: "updated_since", deletions: "not_exposed", note: "updated_at_min" },
      deletion: { semantics: "unknown", note: "say what you verified, not what you hope" },
      listCompleteness: "summary", consistency: "none",
    }],
    sensitivePaths: ["customer", "billing_address", "shipping_address"],
    limitations: ["List the real ones."],
  },

  async validate(ctx) {
    const me = await get(ctx, "/me");
    return { externalAccountId: idText(me.id), displayName: String(me.name), grantedPermissions: (me.scopes as string[]) ?? [] };
  },

  async fetchPage(ctx, req) {
    const q = new URLSearchParams({ limit: String(req.pageSize) });
    if (req.cursor) q.set("cursor", String(req.cursor));
    if (req.since) q.set("updated_at_min", req.since);
    const body = await get(ctx, `/${req.dataset}?${q}`);
    if (!Array.isArray(body.items)) throw new InvalidProviderResponse("items[] missing");
    return {
      records: body.items.map((raw) => ({
        objectType: "order", externalId: idText((raw as any).id), payload: raw, completeness: "summary" as const,
        sourceUpdatedAt: typeof (raw as any).updated_at === "string" ? (raw as any).updated_at : undefined,
        state: (raw as any).cancelled_at ? "cancelled" as const : "present" as const,
      })),
      nextCursor: typeof body.next === "string" ? body.next : null,   // null ONLY when the provider says there is no more
      // expectedTotal: only if the provider states it; hasMore/truncated: only if the provider signals them
      syncToken: new Date().toISOString(),                            // prefer a provider-supplied server time when available
    };
  },

  async fetchRecord(ctx, dataset, externalId) {
    const body = await get(ctx, `/${dataset}/${encodeURIComponent(externalId)}`);
    return { objectType: "order", externalId, payload: body.item, completeness: "detail" };
  },

  oauth: {
    authorizationUrl: ({ state, redirectUri, codeChallenge }) => `https://${HOST}/oauth/authorize?${new URLSearchParams({ state, redirect_uri: redirectUri, code_challenge: codeChallenge, code_challenge_method: "S256", scope: "read_orders" })}`,
    async exchangeCode({ code, redirectUri, codeVerifier, http }) {
      const res = await http({ method: "POST", purpose: "auth", url: `https://${HOST}/oauth/token`, body: JSON.stringify({ code, redirect_uri: redirectUri, code_verifier: codeVerifier }) });
      if (res.status !== 200) throw new AuthorizationRequired("code rejected");
      const t = JSON.parse(res.text);
      return { credentials: { access_token: t.access_token, refresh_token: t.refresh_token }, expiresAt: t.expires_at };
    },
  },
};
```

## Checklist

- [ ] Only `ctx.http` (and `ctx.local` for local connectors): no `fetch`, `https`, axios, SDK clients, `pg`, Supabase or Bridge imports. The contract kit fails otherwise.
- [ ] Every call matches a declared endpoint rule (exact host or `{connection}`, method, path template, query names). Undeclared calls throw `MutationBlocked`.
- [ ] Declared capabilities match implemented methods; registration fails otherwise.
- [ ] Documents come back as `res.bytes`, with the provider checksum when the provider gives one.
- [ ] Asynchronous sources return `pending` with a resumable cursor and submit with `idempotencyKey: req.positionKey`.
- [ ] Request **read** scopes only. If the provider cannot issue read-only credentials, set `readOnlyCredentials: "no"` and keep every call on GET or declared read-POST endpoints.
- [ ] `externalId` is the provider's stable id as **text**. Use `idText` for `RawNumber`.
- [ ] The payload is the provider object exactly as returned. No trimming, renaming or mapping.
- [ ] `completeness` is honest: list pages that omit nested data are `summary`.
- [ ] `state: "deleted" | "cancelled"` only from explicit provider signals.
- [ ] `expectedTotal`, `hasMore`, `truncated` and `page` only from the provider's own signals.
- [ ] History limits, incremental semantics, deletion semantics and consistency describe verified provider behaviour.
- [ ] Synthetic fixtures are labelled `synthetic: true`, and fixture data contains no real merchant or customer data.

## Fixtures and contract tests

Build a fixture `Transport`: a function from `(req) → HttpResponse`, like `simulatorTransport` in `lib/research/simulators/index.ts`. Use recorded and **sanitised** response shapes, or generated data. Then:

```ts
import { runAdapterContract } from "@/lib/research/contract-kit";
const report = await runAdapterContract(exampleProvider, { transport: fixture, credentials: { access_token: "fixture" }, sourceFile: "lib/research/adapters/example-provider.ts" });
assert.deepEqual(report.failures, []);
```

For end-to-end checks (connect → collect → profile) against a throwaway database, copy the A29 block in `scripts/research/research-tests.mts` into `scripts/research/<provider>-tests.mts`.
