import assert from "node:assert/strict";
import { mock, test } from "node:test";

const { AuthError, authErrorResponse } = await import("../lib/server/auth.ts");
const { needsOrganizationRecovery } = await import("../lib/auth/session-policy.ts");
const { isControlRoomPath, signInDestination } = await import("../lib/threadflo/routes.ts");

const founderId = "12345678-1234-4123-8123-123456789abc";
const user = {
  id: founderId, email: "founder@example.test", name: null, businessId: null,
  businessName: null, role: null, source: "supabase",
};
const confirmed = { id: founderId, email: user.email, email_confirmed_at: "2026-12-06T00:00:00Z",
  created_at: "2026-12-05T00:00:00Z", user_metadata: {} };
let state;

mock.module("next/headers", { namedExports: {
  headers: async () => new Headers({ host: state.host }),
} });
mock.module(new URL("../lib/server/auth.ts", import.meta.url), { namedExports: {
  AuthError,
  authErrorResponse,
  getCurrentUser: async () => state.user,
  provisionVerifiedOwnerFromSession: async () => {
    state.provisioned++;
    if (!state.provisionedUser) throw new AuthError("Organization record missing", 422, "missing_metadata");
    state.user = state.provisionedUser;
  },
  ensureWorkspaceForBusiness: async (id) => state.ensured.push(id),
} });
mock.module(new URL("../lib/supabase/server.ts", import.meta.url), { namedExports: {
  createSupabaseServerClient: async () => ({ auth: { getUser: async (token) => {
    state.checkedTokens.push(token);
    return { data: { user: state.verified }, error: state.authError };
  } } }),
} });

const { GET } = await import("../app/api/auth/me/route.ts");

const defaults = {
  NODE_ENV: "development", SATVASEEKR_APP_ENV: "development", VERCEL: undefined, VERCEL_ENV: undefined,
  THREADFLO_ENGINEERING_ORIGIN: "http://127.0.0.1:3760", THREADFLO_ENGINEERING_STATE_DIR: "/private/ledger",
  THREADFLO_OPERATOR_USER_IDS: founderId, THREADFLO_ENGINEERING_FOUNDER_IDS: founderId,
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-provider-config",
};

async function bootstrap({ env, ...override } = {}) {
  state = { user, verified: confirmed, host: "127.0.0.1:3760", provisioned: 0, ensured: [], checkedTokens: [], ...override };
  const saved = Object.fromEntries(Object.keys(defaults).map((key) => [key, process.env[key]]));
  const set = (values) => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  set({ ...defaults, ...env });
  try {
    const headers = override.cookieSession ? {} : { authorization: "Bearer session-token" };
    const response = await GET(new Request("http://127.0.0.1:3760/api/auth/me", { headers }));
    return { ...state, status: response.status, payload: await response.json() };
  } finally {
    set(saved);
  }
}

test("verified loopback founder bootstraps by bearer and cookie without merchant provisioning", async () => {
  for (const cookieSession of [false, true]) {
    const result = await bootstrap({ cookieSession });
    assert.equal(result.status, 200);
    assert.deepEqual(result.payload.user, { ...user, localFounder: true });
    assert.equal(result.payload.needsRecovery, false);
    assert.equal(result.provisioned, 0);
    assert.deepEqual(result.ensured, []);
    assert.deepEqual(result.checkedTokens, [cookieSession ? undefined : "session-token"]);
    assert.equal(needsOrganizationRecovery(result.payload.user, false), false);
    assert.equal(needsOrganizationRecovery(result.payload.user, true), true);
  }
});

test("either missing allowlist preserves merchant recovery and skips the founder-only Auth lookup", async () => {
  for (const env of [{ THREADFLO_OPERATOR_USER_IDS: "" }, { THREADFLO_ENGINEERING_FOUNDER_IDS: "" }]) {
    const result = await bootstrap({ env });
    assert.equal(result.status, 200);
    assert.equal(result.payload.user.localFounder, undefined);
    assert.equal(result.payload.needsRecovery, true);
    assert.equal(needsOrganizationRecovery(result.payload.user), true);
    assert.equal(result.provisioned, 1);
    assert.deepEqual(result.checkedTokens, []);
  }
});

test("production, hosted, nonmatching hosts and missing private state cannot use founder login", async () => {
  for (const scenario of [
    { env: { NODE_ENV: "production" } },
    { env: { SATVASEEKR_APP_ENV: "production" } },
    { env: { VERCEL: "1" } },
    { env: { VERCEL_ENV: "preview" } },
    { host: "localhost:3760" },
    { host: "127.0.0.1:3761" },
    { env: { THREADFLO_ENGINEERING_ORIGIN: "https://example.test" }, host: "example.test" },
    { env: { THREADFLO_ENGINEERING_STATE_DIR: undefined } },
  ]) {
    const result = await bootstrap(scenario);
    assert.equal(result.status, 200);
    assert.equal(result.payload.user.localFounder, undefined);
    assert.equal(result.payload.needsRecovery, true);
    assert.equal(result.provisioned, 1);
    assert.deepEqual(result.checkedTokens, []);
  }
});

test("missing, mismatched and unconfirmed identities fail closed", async () => {
  for (const [scenario, status, code] of [
    [{ user: null }, 401],
    [{ verified: null }, 401],
    [{ verified: { ...confirmed, id: "92345678-1234-4123-8123-123456789abc" } }, 401],
    [{ verified: { ...confirmed, email_confirmed_at: null } }, 403, "unverified"],
    [{ verified: { ...confirmed, created_at: confirmed.email_confirmed_at, user_metadata: { pending_organization: true } } }, 403, "confirmation_disabled"],
    [{ authError: { status: 503 }, verified: null }, 503],
  ]) {
    const result = await bootstrap(scenario);
    assert.equal(result.status, status);
    if (code) assert.equal(result.payload.code, code);
    assert.equal(result.provisioned, 0);
  }
});

test("existing merchants and ordinary verified merchant provisioning keep their response", async () => {
  const merchant = { ...user, businessId: "merchant-business", businessName: "Merchant", role: "owner" };
  for (const scenario of [{ user: merchant }, { env: { THREADFLO_ENGINEERING_FOUNDER_IDS: "" }, provisionedUser: merchant }]) {
    const result = await bootstrap(scenario);
    assert.equal(result.status, 200);
    assert.deepEqual(result.payload.user, merchant);
    assert.equal(result.payload.needsRecovery, false);
    assert.deepEqual(result.ensured, ["merchant-business"]);
    assert.equal(result.provisioned, scenario.user ? 0 : 1);
    assert.deepEqual(result.checkedTokens, []);
  }
});

test("founder redirects stay in the Control Room and merchant redirects are unchanged", () => {
  for (const next of [null, "/", "/sales", "/api/auth/me", "//elsewhere.example", "/internal/control-room-extra"]) {
    assert.equal(signInDestination(next, true), "/internal/control-room/map");
  }
  assert.equal(signInDestination("/internal/control-room/goals?id=42", true), "/internal/control-room/goals?id=42");
  assert.equal(signInDestination("/internal/control-room?days=7", true), "/internal/control-room?days=7");
  assert.equal(signInDestination("/sales?source=login"), "/sales?source=login");
  assert.equal(signInDestination("/auth/recovery"), "/");
});

test("ChatGPT founder consent renders outside the merchant shell and resumes after sign-in", () => {
  const path = "/internal/control-room/chatgpt-consent";
  const consent = path + "?authorization_id=Ab3_-Fg8Yk2Mn6QwBx7Lp1CzTs5Ur4Je";
  assert.equal(isControlRoomPath(path), true);
  assert.equal(isControlRoomPath(path + "/other"), false);
  assert.equal(signInDestination(consent, true), consent);
});
