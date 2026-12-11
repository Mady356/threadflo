/**
 * End-to-end mobile timings for three shopkeeper actions on a realistically sized
 * fictional catalogue. Real Auth, PostgREST and a production Next build on loopback.
 *
 * Usage:
 *   node scripts/perf/mobile-shopkeeper-timings.cjs <supabase-status.json> <output-dir> [label]
 * Env: PERF_BASE (default http://127.0.0.1:3291), PERF_RUNS (default 5),
 *      PERF_NETWORK=ordinary|constrained (default constrained), PERF_ONLY=comma list of journeys.
 *
 * Device profile: 390x844 touch viewport, 4x CPU slowdown (mid-range Android).
 * Ordinary network: unthrottled loopback. Constrained network (Lighthouse "slow 4G"):
 * 150 ms RTT, 1.6 Mbps down / 750 kbps up. Browser results only; no physical phone,
 * camera or printer. The scanner journey types the decoded label text into the
 * scanner field and starts timing at the Find tap; camera capture and decoding are not measured.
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
const NETWORK = process.env.PERF_NETWORK || "constrained"; // "ordinary" or "constrained"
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

async function mobilePage(browser, config, who, purchaseMode) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, reducedMotion: "reduce",
    userAgent: "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36",
  });
  await signIn(context, config, who.email, who.password);
  if (purchaseMode) await context.addInitScript((mode) => localStorage.setItem("threadflo:purchase-source", mode), purchaseMode);
  const page = await context.newPage();
  const api = [];
  page.on("requestfinished", async (request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/api/")) return;
    const t = request.timing();
    api.push({ path: url.pathname + (url.pathname === "/api/sales/catalogue" ? "?" + [...url.searchParams.keys()].filter((k) => !['entity','location'].includes(k)).join('&') : ""), ms: Math.round(t.responseEnd), wait: Math.round(t.responseStart - t.requestStart) });
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  if (NETWORK === "constrained") {
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8,
    });
  }
  return { context, page, api };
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

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const results = { label, base, network: NETWORK, cpuSlowdown: 4, runs: RUNS, fixture: { scale: fixture.scale, counts: fixture.counts }, journeys: {} };
  const pieces = (await db.query(
    "select u.barcode,p.title from inventory_units u join products p on p.id=u.product_id where u.company_entity_id=$1 and u.status='in_stock' and u.quantity=1 and u.metadata->>'physicalIdentityVersion'='1' order by u.barcode desc limit 40",
    [branch],
  )).rows;
  // Purchase items come from the first supplier's 50 designs; Sales uses other designs.
  const purchaseCodes = Array.from({ length: 40 }, (_, i) => `CAP${String(1 + ((i * 7) % 50)).padStart(3, "0")}-${["BLK", "NVY", "OLV", "RED", "WHT"][i % 5]}`);
  const titleFor = async (code) => (await db.query("select title from products where business_group_id=$1 and metadata->>'business_product_code'=$2", [groupId, code])).rows[0].title;
  let n = 0;
  const nav = (page, name) => page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name, exact: true });

  // Every journey starts on the signed-in More screen and ends when the next action is possible.
  async function purchase(page, mark) {
    const code = purchaseCodes[n++ % purchaseCodes.length], title = await titleFor(code);
    await nav(page, "Purchase").click();
    await page.getByRole("button", { name: "New purchase", exact: true }).waitFor({ timeout: TIMEOUT });
    mark("purchaseHome");
    await page.getByRole("button", { name: "New purchase", exact: true }).click();
    // No camera in the browser profile: the camera screen offers manual entry, as on a phone that denies permission.
    await page.getByRole("button", { name: "Enter manually", exact: true }).click();
    await page.getByRole("button", { name: "Choose supplier" }).waitFor({ timeout: TIMEOUT });
    mark("form");
    await page.getByRole("textbox", { name: "Invoice number" }).fill("PERF-" + n);
    await page.getByRole("button", { name: "Choose supplier" }).click();
    const d = page.getByRole("dialog", { name: "Supplier" });
    await d.getByRole("textbox", { name: "Supplier name search" }).fill(fixture.supplier.name);
    await d.getByRole("button", { name: fixture.supplier.name + " saved supplier" }).click({ timeout: TIMEOUT });
    mark("supplierFound");
    await d.getByRole("button", { name: "Use selected supplier" }).click();
    const addItem = page.getByRole("button", { name: "Add invoice item" });
    await page.waitForFunction(() => !document.querySelector('[aria-label="Add invoice item"]')?.hasAttribute("disabled"), null, { timeout: TIMEOUT });
    await addItem.click();
    const sheet = page.getByRole("dialog", { name: "Select saved item" });
    await sheet.getByRole("textbox", { name: "Find saved item" }).fill(code);
    await sheet.getByRole("button", { name: new RegExp(code) }).first().click({ timeout: TIMEOUT });
    mark("itemFound");
    await sheet.getByRole("button", { name: "Use selected item", exact: true }).click();
    await page.getByRole("button", { name: "Edit " + title, exact: true }).waitFor({ timeout: TIMEOUT });
    mark("itemSelected");
    const lookupFailed = await page.getByText("Could not verify invoice designs").count();
    return { item: code, lookupFailed: lookupFailed > 0 };
  }
  async function production(page, mark) {
    const piece = pieces[n++ % pieces.length];
    await nav(page, "Production").click();
    await page.getByRole("button", { name: "Scan job slip" }).waitFor({ timeout: TIMEOUT });
    mark("productionHome");
    await page.getByRole("button", { name: "Scan job slip" }).click();
    const d = page.getByRole("dialog", { name: "Scan for Production" });
    // Camera and decoder are simulated: the decoded label text is entered, as a Bluetooth scanner would type it.
    await d.getByRole("textbox", { name: "Label or item code" }).fill(piece.barcode);
    mark("scanReady");
    await d.getByRole("button", { name: "Find", exact: true }).click();
    await page.getByRole("heading", { name: piece.title, exact: true }).waitFor({ timeout: TIMEOUT });
    await page.getByRole("link", { name: /Open job/ }).first().waitFor({ timeout: TIMEOUT });
    mark("productOpen");
    return { item: piece.barcode };
  }
  async function sales(page, mark, phase) {
    const design = String(60 + ((n++ * 13) % 300)).padStart(3, "0");
    await nav(page, "Sales").click();
    const search = page.getByRole("textbox", { name: "Search sales inventory" });
    await search.waitFor({ timeout: TIMEOUT });
    mark("salesHome");
    await search.fill("cap " + design);
    const card = new RegExp("^Add \\S+ cap " + design + " · Olive$");
    await page.getByRole("button", { name: card }).waitFor({ timeout: TIMEOUT });
    mark("colourwayFound");
    await page.getByRole("button", { name: card }).click();
    await page.getByRole("status", { name: new RegExp("^Selected \\S+ cap " + design + " · Olive$") }).filter({ hasText: "1" }).waitFor({ timeout: TIMEOUT });
    // The visit persists in the tab, so the repeat journey adds the second piece.
    await page.getByRole("button", { name: new RegExp(`^${phase === "cold" ? 1 : 2} pcs · View cart`) }).waitFor({ timeout: TIMEOUT });
    mark("lineVisible");
    return { item: "cap " + design + " Olive" };
  }

  const variants = [
    ["purchaseStore", purchase, "store"],
    ["purchaseServer", purchase, "server"],
    ["productionScan", production],
    ["salesAdd", sales],
  ].filter(([name]) => !process.env.PERF_ONLY || process.env.PERF_ONLY.split(",").includes(name));

  for (const [name, journey, mode] of variants) {
    const runs = (results.journeys[name] = { cold: [], repeat: [] });
    for (let i = 0; i < RUNS; i++) {
      const { context, page, api } = await mobilePage(browser, config, who, mode);
      try {
        // App open (not part of the journey): the signed-in More screen.
        let t0 = Date.now();
        await page.goto(`${base}/more`);
        await nav(page, "Sales").waitFor({ timeout: TIMEOUT });
        const appOpen = Date.now() - t0;
        for (const phase of ["cold", "repeat"]) {
          if (phase === "repeat") {
            await page.goto(`${base}/more`);
            await nav(page, "Sales").waitFor({ timeout: TIMEOUT });
          }
          // A person reads the screen before tapping: let More finish its own loading first.
          await page.waitForLoadState("networkidle", { timeout: TIMEOUT }).catch(() => {});
          api.length = 0;
          const marks = {}, start = Date.now();
          const extra = await journey(page, (key) => (marks[key] = Date.now() - start), phase);
          const ms = Date.now() - start;
          const r = { ms, marks, appOpen: phase === "cold" ? appOpen : undefined, ...extra, api: api.map((a) => `${a.path} ${a.wait}`) };
          runs[phase].push(r);
          console.log(name, phase, ms + "ms", JSON.stringify(marks), extra.lookupFailed ? "LOOKUP FAILED" : "");
          await page.waitForTimeout(500);
        }
      } catch (error) {
        await page.screenshot({ path: path.join(out, `${label}-${name}-failure.png`) }).catch(() => {});
        throw error;
      } finally {
        await context.close();
      }
    }
  }
  results.summary = Object.fromEntries(Object.entries(results.journeys).map(([k, v]) => [k, Object.fromEntries(["cold", "repeat"].map((phase) => [phase, {
    samples: v[phase].length, medianMs: median(v[phase].map((r) => r.ms)),
    minMs: Math.min(...v[phase].map((r) => r.ms)), maxMs: Math.max(...v[phase].map((r) => r.ms)),
    medianMarks: Object.fromEntries(Object.keys(v[phase][0]?.marks || {}).map((m) => [m, median(v[phase].map((r) => r.marks[m]))])),
    ...(phase === "cold" ? { medianAppOpenMs: median(v.cold.map((r) => r.appOpen)) } : {}),
  }]))]));
  await fs.writeFile(path.join(out, `${label}.json`), JSON.stringify(results, null, 2) + "\n");
  console.log(JSON.stringify(results.summary, null, 2));
  await browser.close();
  await db.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
