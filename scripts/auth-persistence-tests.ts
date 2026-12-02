import assert from "node:assert/strict";
import { createSessionCheck } from "../lib/auth/session-check";

const tick = () => new Promise(resolve => setTimeout(resolve, 10));

async function main() {
  const pending: Array<(value: string | null) => void> = [];
  const applied: Array<string | null> = [];
  const checks = createSessionCheck(
    () => new Promise<string | null>(resolve => pending.push(resolve)),
    value => { applied.push(value); },
  );
  checks.schedule();
  assert.equal(pending.length, 0, "auth event callback must return before network work");
  await tick();
  checks.schedule();
  await tick();
  pending[1]("new login");
  await tick();
  pending[0](null);
  await tick();
  assert.deepEqual(applied, ["new login"], "stale unauthenticated response cannot log out a newer session");
  checks.schedule(); await tick();
  checks.invalidate(); // SIGNED_OUT
  pending[2]("old login"); await tick();
  assert.deepEqual(applied, ["new login"], "late success must not undo logout");
  checks.schedule(); await tick();
  checks.dispose(); pending[3]("unmounted"); await tick();
  assert.equal(applied.length, 1);
  checks.schedule(); await tick();
  assert.equal(pending.length, 4, "disposed checks never start new requests");
  const unavailable = createSessionCheck(async () => { throw Error("offline"); }, () => { assert.fail("outage must not apply logout"); });
  unavailable.schedule(); await tick(); unavailable.dispose();
  let attempts = 0;
  const recovery = createSessionCheck(async () => {
    if (++attempts === 1) throw Error("temporary deployment outage");
    return "recovered";
  }, value => { applied.push(value); }, (): void => { recovery.schedule(); });
  recovery.schedule(); await tick(); await tick(); recovery.dispose();
  assert.equal(attempts, 2);
  assert.equal(applied[1], "recovered", "bootstrap outage recovers without logout");

  // Real installed Supabase SDK, with a fake browser and a strictly local Auth
  // transport. No real account, project, token, or network request is used.
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://session-test.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "sb_publishable_test";
  process.env.SATVASEEKR_APP_ENV = "development";
  process.env.VERCEL_ENV = "development";
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.NEXT_PUBLIC_THREADFLO_AUTH_COOKIE_DOMAIN;
  const jar = new Map<string, string>();
  const cookieWrites: string[] = [];
  const local = new Map<string, string>();
  const storage = { getItem: (key: string) => local.get(key) ?? null, setItem: (key: string, value: string) => { local.set(key, value); }, removeItem: (key: string) => { local.delete(key); } };
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    location: { href: "https://app.example.test/", hash: "", search: "" },
    localStorage: storage, addEventListener() {}, removeEventListener() {},
  } });
  Object.defineProperty(globalThis, "document", { configurable: true, value: {
    visibilityState: "hidden",
    get cookie() { return Array.from(jar).map(([key, value]) => `${key}=${value}`).join("; "); },
    set cookie(raw: string) {
      cookieWrites.push(raw);
      const [pair] = raw.split(";"); const index = pair.indexOf("=");
      const key = pair.slice(0, index), value = pair.slice(index + 1);
      if (/Max-Age=0/i.test(raw)) jar.delete(key); else jar.set(key, value);
    },
  } });
  // Avoid Node broadcast channels retaining the test process.
  Object.defineProperty(window, "document", { value: document });
  Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, value: undefined });
  const realNow = Date.now;
  let clock = realNow(); Date.now = () => clock;
  let refreshes = 0, revoked = false;
  const user = { id: "test-user", email: "test@example.invalid", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  const jwt = () => [
    { alg: "HS256", typ: "JWT" },
    { sub: user.id, exp: Math.floor(clock / 1000) + 3600, iat: Math.floor(clock / 1000), aud: "authenticated" },
  ].map(part => Buffer.from(JSON.stringify(part)).toString("base64url")).join(".") + ".test-signature";
  globalThis.fetch = async input => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    assert.equal(url.hostname, "session-test.supabase.co", "no external network allowed");
    if (url.pathname === "/auth/v1/user") return Response.json(user);
    if (url.pathname === "/auth/v1/logout") return new Response(null, { status: 204 });
    assert.equal(url.pathname, "/auth/v1/token");
    assert.equal(url.searchParams.get("grant_type"), "refresh_token");
    refreshes++;
    return revoked
      ? Response.json({ code: "refresh_token_not_found", msg: "Revoked test session" }, { status: 400 })
      : Response.json({ access_token: jwt(), refresh_token: `refresh-${refreshes}`, token_type: "bearer", expires_in: 3600, user });
  };
  const { clearBrowserAuthCookies, createSupabaseBrowserClient } = await import("../lib/supabase/client");
  const { getAuthCookieOptions } = await import("../lib/supabase/config");
  const { createBrowserClient } = await import("@supabase/ssr");
  const client = createSupabaseBrowserClient();
  const legacy = await import("../lib/supabase");
  assert.equal(legacy.supabase, client, "legacy DB helpers must share the cookie-backed auth client");
  assert.equal(legacy.getLegacySupabaseClient(), client);
  const signedIn = await client.auth.setSession({ access_token: jwt(), refresh_token: "refresh-0" });
  assert.equal(signedIn.error, null);
  assert.equal(local.size, 0, "no second localStorage session");
  assert(cookieWrites.some(value => Number(value.match(/Max-Age=(\d+)/i)?.[1]) >= 30 * 24 * 60 * 60), "persistent cookie must last at least 30 days");
  clock += 20_000;
  assert.equal((await client.auth.getSession()).data.session?.user.id, user.id);
  await client.auth.dispose();

  // Simulate closing/reopening the app three days later with persistent cookies.
  // The SDK logs its multiple-instance warning here because its debug counter
  // survives dispose(); the earlier client has been shut down, not left active.
  clock += 3 * 24 * 60 * 60 * 1000;
  const reopened = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { isSingleton: false, cookieOptions: getAuthCookieOptions() });
  assert.equal((await reopened.auth.getSession()).data.session?.user.id, user.id);
  assert.equal(refreshes, 1, "expired access token refreshes after days away");
  assert.equal((await reopened.auth.signOut()).error, null);
  assert.equal((await reopened.auth.getSession()).data.session, null);
  await reopened.auth.setSession({ access_token: jwt(), refresh_token: "new-session" });
  revoked = true;
  clock += 3601 * 1000;
  assert((await reopened.auth.refreshSession()).error);
  assert.equal((await reopened.auth.getSession()).data.session, null, "revocation still signs out");
  await reopened.auth.dispose();
  const sessionCookie = "sb-session-test-auth-token";
  jar.set(`${sessionCookie}.0`, "fixture");
  jar.set(`${sessionCookie}.1`, "fixture");
  jar.set(`${sessionCookie}-code-verifier`, "fixture");
  jar.set("sb-other-project-auth-token", "other");
  Object.defineProperty(globalThis, "location", { configurable: true, value: { protocol: "https:" } });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  local.set(sessionCookie, "legacy");
  clearBrowserAuthCookies();
  assert.deepEqual(Array.from(jar), [["sb-other-project-auth-token", "other"]]);
  assert.equal(local.size, 0);
  Date.now = realNow;
  console.log("Auth persistence passed: single client, stale responses, outage, unmount, 20 seconds, three-day reopen/refresh, logout, revocation, multi-day cookie.");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
