/**
 * Probe harness for one-off traces on the cap-seller fixture. Seeds a fresh owner
 * and catalogue, signs in a phone-sized page, then evaluates the STEPS script with
 * page, db, fixture, branch, location and base in scope.
 * Usage: PERF_BASE=http://127.0.0.1:3391 PERF_THROTTLE=0 STEPS="$(cat scripts/perf/probe-module-open.js)" \
 *   NODE_PATH=$PWD/node_modules node scripts/perf/probe-harness.cjs <supabase-status.json> <output-dir>
 * PERF_THROTTLE=0 turns off the harness's constrained network; the probes set 4x CPU themselves.
 * Loopback only: it refuses non-127.0.0.1 Supabase or app addresses.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID, randomBytes } = require("node:crypto");
const { Client } = require("pg");
const { chromium } = require("@playwright/test");
const { createClient } = require("@supabase/supabase-js");
const { createServerClient } = require("@supabase/ssr");
const { seedShopkeeper } = require("./shopkeeper-fixture.cjs");

const base = process.env.PERF_BASE || "http://127.0.0.1:3291";
const RUNS = Number(process.env.PERF_RUNS || 5);
const THROTTLE = process.env.PERF_THROTTLE !== "0";
const TIMEOUT = 120000;

const data = (r) => {
  if (r.error) throw Error(r.error.message);
  return r.data;
};
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? Math.round(s[Math.floor((s.length - 1) / 2)]) : null;
};

async function owner(config) {
  for (const u of [config.API_URL, config.DB_URL]) assert.equal(new URL(u).hostname, "127.0.0.1");
  assert.equal(new URL(base).hostname, "127.0.0.1");
  const admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const email = `perf-${randomUUID()}@caps.threadflo.test`, password = randomBytes(24).toString("base64url");
  const user = data(await admin.auth.admin.createUser({ email, password, email_confirm: true })).user;
  const ws = data(await admin.rpc("create_owner_workspace", {
    p_user_id: user.id, p_full_name: "Fictional Cap Owner", p_business_name: "Fictional Cap House " + user.id.slice(0, 6),
    p_business_types: ["retail"], p_city: "Main Godown", p_language: "en",
  }));
  return { admin, email, password, user, ws };
}

async function signIn(context, config, email, password) {
  const auth = createServerClient(config.API_URL, config.ANON_KEY, {
    cookies: {
      getAll: async () => (await context.cookies(base)).map(({ name, value }) => ({ name, value })),
      setAll: async (rows) => context.addCookies(rows.map(({ name, value }) => ({ name, value, url: base }))),
    },
  });
  data(await auth.auth.signInWithPassword({ email, password }));
}

async function mobilePage(browser, config, who) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, reducedMotion: "reduce",
    userAgent: "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36",
  });
  await signIn(context, config, who.email, who.password);
  const page = await context.newPage();
  const api = [];
  page.on("requestfinished", async (request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/api/")) return;
    const t = request.timing();
    api.push({ path: url.pathname + (url.pathname === "/api/sales/catalogue" ? "?" + [...url.searchParams.keys()].filter((k) => !['entity','location'].includes(k)).join('&') : ""), ms: Math.round(t.responseEnd), wait: Math.round(t.responseStart - t.requestStart) });
  });
  if (THROTTLE) {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8,
    });
  }
  return { context, page, api };
}

async function timed(page, api, go, done) {
  api.length = 0;
  const start = Date.now();
  await go();
  await done();
  const ms = Date.now() - start;
  await page.waitForTimeout(300);
  return { ms, api: api.map((a) => `${a.path} ${a.wait}ms`) };
}

async function main() {
  const [statusFile, out, label = "run"] = process.argv.slice(2);
  assert(statusFile && out, "Supply the loopback Supabase status file and an output directory");
  await fs.mkdir(out, { recursive: true });
  const config = JSON.parse(await fs.readFile(statusFile, "utf8"));
  const db = new Client({ connectionString: config.DB_URL });
  await db.connect();
  const who = await owner(config);
  const group = who.ws.business_group_id || (await db.query("select business_group_id from company_entities where business_group_id=(select id from business_groups where auth_business_id=$1)", [who.ws.business_id])).rows[0]?.business_group_id;
  const branchRow = (await db.query("select e.id,e.business_group_id from company_entities e join business_groups g on g.id=e.business_group_id where g.auth_business_id=$1 order by e.created_at limit 1", [who.ws.business_id])).rows[0];
  const branch = branchRow.id, groupId = group || branchRow.business_group_id;
  const location = (await db.query("select id from inventory_locations where company_entity_id=$1 order by created_at limit 1", [branch])).rows[0].id;
  const seedStart = Date.now();
  const fixture = await seedShopkeeper(db, { group: groupId, branch, location, owner: who.user.id });
  console.log("fixture", JSON.stringify({ ...fixture.counts, seconds: (Date.now() - seedStart) / 1000 }));

  const browser = await chromium.launch();
  const { context, page } = await mobilePage(browser, config, who);
  const shot = async (n) => { await page.waitForTimeout(1500); await page.screenshot({ path: `/tmp/probe/${n}.png` }); console.log(n, page.url()); };
  await require('node:fs/promises').mkdir('/tmp/probe',{recursive:true});
  await page.goto(base + '/purchase'); await shot('p1');
  await eval(process.env.STEPS || '0');
  console.log(JSON.stringify({supplier: fixture.supplier, sample: fixture.sample.slice(0,2)}));
  await browser.close(); await db.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
