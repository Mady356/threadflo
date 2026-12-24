// node --import tsx scripts/meta-ads-integration-tests.mts
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { assertReadOnlyGrant, buildAuthorizeUrl, graph, insightsRange, MetaAdsError } from "../lib/integrations/meta-ads/meta";

// Released to owners and admins on founder approval, 20 December 2026 (availability.ts), so the release
// gate no longer answers first. A request with no signed-in user must still be refused before any Meta work.
const { owner } = await import("../lib/integrations/meta-ads/route-helpers");
const { AuthError } = await import("../lib/server/auth");
await assert.rejects(owner(), (err: unknown) => err instanceof AuthError && err.status === 401);

// Authorize URL: Facebook Login for Business by config_id, code flow, state round-trips.
const url = new URL(buildAuthorizeUrl({ appId: "123", configId: "cfg9", redirectUri: "https://app.example/api/integrations/meta-ads/callback", state: "st" }));
assert.equal(url.origin + url.pathname, "https://www.facebook.com/v27.0/dialog/oauth");
assert.deepEqual(Object.fromEntries(url.searchParams), { client_id: "123", config_id: "cfg9", redirect_uri: "https://app.example/api/integrations/meta-ads/callback",
  response_type: "code", override_default_response_type: "true", state: "st" });
assert.equal(url.searchParams.has("scope"), false); // permissions come only from the reviewed configuration

// Read-only grant: ads_read required; anything beyond ads_read/public_profile refused.
assertReadOnlyGrant(["ads_read", "public_profile"]);
assertReadOnlyGrant(["ads_read"]);
assert.throws(() => assertReadOnlyGrant(["public_profile"]), (e: MetaAdsError) => e.code === "ads_read_missing");
for (const extra of ["ads_management", "business_management", "pages_show_list"])
  assert.throws(() => assertReadOnlyGrant(["ads_read", extra]), (e: MetaAdsError) => e.code === "extra_permissions" && e.status === 403);

// Graph calls: bearer header, appsecret_proof, version-pinned host; errors expose codes, never Meta's message.
const calls: { url: URL; init: RequestInit }[] = [];
const fake = (status: number, body: unknown) => (async (u: URL, init: RequestInit) => {
  calls.push({ url: new URL(u), init });
  return new Response(JSON.stringify(body), { status });
}) as unknown as typeof fetch;
const ok = await graph<{ id: string }>("act_1/campaigns", "tok", "secret", { params: { fields: "id" } }, fake(200, { id: "x" }));
assert.equal(ok.id, "x");
const call = calls.at(-1)!;
assert.equal(call.url.origin + call.url.pathname, "https://graph.facebook.com/v27.0/act_1/campaigns");
assert.equal(call.url.searchParams.get("appsecret_proof"), createHmac("sha256", "secret").update("tok").digest("hex"));
assert.equal(call.url.searchParams.has("access_token"), false); // token never in the URL
assert.equal((call.init.headers as Record<string, string>).authorization, "Bearer tok");
assert.equal(call.init.method, "GET");

const secretText = "Ad account owner has NOT grant ads_read for act_999 user 12345";
const cases: [number, unknown, string, number][] = [
  [400, { error: { code: 190, message: secretText } }, "meta_token_expired", 401],
  [400, { error: { code: 200, message: secretText } }, "meta_permission", 403],
  [400, { error: { code: 17, message: secretText } }, "meta_rate_limited", 429],
  [400, { error: { code: 100, error_subcode: 33, message: secretText } }, "meta_error", 502],
];
for (const [status, body, code, http] of cases) {
  await assert.rejects(graph("me", "t", "s", {}, fake(status, body)), (e: MetaAdsError) => {
    assert.equal(e.code, code); assert.equal(e.status, http);
    assert.ok(!e.message.includes("act_999") && !e.message.includes("12345"), "Meta message text must not leak");
    return true;
  });
}
await assert.rejects(graph("me", "t", "s", {}, fake(200, { error: { code: 100 } })), /code 100/);
await graph("me/permissions", "t", "s", { method: "DELETE" }, fake(200, { success: true }));
assert.equal(calls.at(-1)!.init.method, "DELETE");

// Insights window: the 7 complete days before today.
assert.deepEqual(insightsRange(7, new Date("2026-11-30T05:00:00Z")), { since: "2026-11-23", until: "2026-11-29" });

// Writes to Meta are limited to revoking our own grant.
const source = readFileSync("lib/integrations/meta-ads/meta.ts", "utf8");
assert.deepEqual([...source.matchAll(/method: "(POST|DELETE)"/g)].map((m) => m[1]), ["DELETE", "DELETE"]);
assert.ok(!/ads_management|business_management/.test(source.replace(/\/\*\*[\s\S]*?\*\//g, "")), "no broad permission requested");

// Storage: token column must stay unreadable to client roles.
const sql = readFileSync("supabase/migrations/20261130020000_meta_ads_connections.sql", "utf8");
assert.match(sql, /enable row level security/);
assert.match(sql, /revoke all on public\.meta_ads_connections from public, anon, authenticated/);

console.log("PASS meta ads integration: authorize URL, read-only grant, signed graph calls, sanitized errors, insights window, storage lockdown");
