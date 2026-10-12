import assert from "node:assert/strict";
import { clearHostOnlyAuthCookies } from "../lib/auth/cookie-migration";

const key = "sb-fixture-auth-token";
const host = new Map([[key, "used-refresh-token"], [`${key}.0`, "stale-chunk"], ["threadflo:draft:1", "keep"]]);
const shared = new Map([[key, "fresh-refresh-token"]]);
const removed: string[] = [];
const input = {
  domain: ".threadflo.in", hostname: "app.threadflo.in", projectUrl: "https://fixture.supabase.co",
  cookieNames: [...Array.from(host.keys()), ...Array.from(shared.keys()), "sb-other-auth-token", `${key}-code-verifier`],
  remove(cookie: string) {
    assert(!/domain=/i.test(cookie), "Must not delete the shared parent-domain session");
    assert(cookie.includes("Max-Age=0"));
    removed.push(cookie);
    host.delete(cookie.split("=")[0]);
  },
};
assert.equal(host.get(key) || shared.get(key), "used-refresh-token", "Reproduces stale cookie shadowing fresh login");
clearHostOnlyAuthCookies(input);
assert.equal(host.get(key) || shared.get(key), "fresh-refresh-token");
assert.equal(host.get("threadflo:draft:1"), "keep");
assert.equal(removed.length, 2, "Only this project's auth cookie and numeric chunks are cleared");
for (const overrides of [{ domain: undefined }, { hostname: "localhost" }, { hostname: "threadflo.in" }, { hostname: "notthreadflo.in" }]) {
  clearHostOnlyAuthCookies({ ...input, ...overrides, remove: () => assert.fail("No deletion outside a configured subdomain") });
}
console.log("PASS auth cookie migration: stale host cookie, parent session preserved, chunk cleanup, unrelated data and apex/local domains protected");
