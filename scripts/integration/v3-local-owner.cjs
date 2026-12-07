const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { randomUUID, randomBytes } = require("node:crypto");
const { chromium } = require("@playwright/test");
const { createClient } = require("@supabase/supabase-js");
const { createServerClient } = require("@supabase/ssr");
const base = process.env.V3_AUTHENTICATED_BASE || "http://127.0.0.1:3218";
assert(["http://127.0.0.1:3218", "http://127.0.0.1:3224", "http://127.0.0.1:3251", "http://127.0.0.1:3271", "http://127.0.0.1:3273"].includes(base), "An isolated local authenticated app is required");
function data(result) {
  if (result.error) throw Error(result.error.message);
  return result.data;
}

function assertLocalTestBackend(config) {
  const databases = new Map([
    ["http://127.0.0.1:55121", "127.0.0.1:55122"],
    ["http://127.0.0.1:55721", "127.0.0.1:55722"],
    ["http://127.0.0.1:55821", "127.0.0.1:55822"],
    ["http://127.0.0.1:56071", "127.0.0.1:56072"],
  ]);
  assert(databases.has(config.API_URL), "An isolated parity or integration stack is required");
  assert.equal(new URL(config.DB_URL).host, databases.get(config.API_URL));
}

async function openLocalOwner(configFile, family, businessName) {
  const config = JSON.parse(await fs.readFile(configFile));
  assertLocalTestBackend(config);
  const admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const email =
      family.toLowerCase() + "-" + randomUUID() + "@combined.threadflo.test",
    password = randomBytes(24).toString("base64url");
  const user = data(
    await admin.auth.admin.createUser({ email, password, email_confirm: true }),
  ).user;
  const ws = data(
    await admin.rpc("create_owner_workspace", {
      p_user_id: user.id,
      p_full_name: `Fictional ${family} Owner`,
      p_business_name: businessName || `Fictional ${family} ${user.id}`,
      p_business_types: ["retail"],
      p_city: "Main Godown",
      p_language: "en",
    }),
  );
  const branch = data(
    await admin
      .from("company_entities")
      .select("id")
      .eq("business_group_id", ws.business_id)
      .order("created_at")
      .limit(1)
      .single(),
  ).id;
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    async function signIn(context) {
      const auth = createServerClient(config.API_URL, config.ANON_KEY, {
        cookies: {
          getAll: async () =>
            (await context.cookies(base)).map(({ name, value }) => ({
              name,
              value,
            })),
          setAll: async (rows) =>
            context.addCookies(
              rows.map(({ name, value }) => ({ name, value, url: base })),
            ),
        },
      });
      assert.equal(
        data(await auth.auth.signInWithPassword({ email, password })).user.id,
        user.id,
      );
      const me = await context.request.get(base + "/api/auth/me");
      assert.equal((await me.json()).user.businessId, ws.business_id);
      return auth;
    }
    const auth = await signIn(context);
    return { auth, branch, browser, context, signIn };
  } catch (error) {
    await browser.close();
    throw error;
  }
}
module.exports = { base, data, openLocalOwner, assertLocalTestBackend };
