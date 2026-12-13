/**
 * Performance V4: everyday shop timings on a cheap-phone profile.
 *
 * One fictional cap business is seeded once (or reused from <fixture.json>), so "before" and
 * "after" builds measure the same data. Real Auth, PostgREST and a production Next build on
 * loopback, behind the gzip proxy. Nothing is committed by these journeys except the tab's
 * own Sales visit, which lives in the browser tab.
 *
 * Usage:
 *   node scripts/perf/v4-shop-timings.cjs <supabase-status.json> <output-dir> <label>
 * Env:
 *   PERF_BASE      app origin (default http://127.0.0.1:3391, the gzip proxy)
 *   PERF_FIXTURE   path of a fixture.json to reuse or create (default <output-dir>/fixture.json)
 *   PERF_CPU       CPU slowdown list, e.g. "4,6" (default "4,6")
 *   PERF_NETWORKS  network list, "ordinary,constrained" (default both)
 *   PERF_RUNS      browser contexts per cell (default 5). Each context gives several samples.
 *   PERF_ONLY      comma list of: cold, reopen, warm, actions (default all but reopen)
 *
 * Measured per cell (CPU × network), every sample in ms:
 *   cold.<module>      fresh tab, URL typed, until the module's first control is usable
 *   reopen.<module>    the same with the app's code already in the browser cache (next day's first open)
 *   startup.auth       fresh tab on /, signed in, until the main navigation is usable
 *   warm.<module>      tab bar tap until the module's first control is usable (already visited once)
 *   feedback.tab       tab bar tap until the tapped tab shows as current
 *   search.sales       typing a design in Sales until its colourway card is shown
 *   add.sale           tapping a colourway card until the cart shows the piece
 *   cold.SalesResults  fresh Sales tab until the first stock card is listed
 *   scan.production    Find tapped with a decoded label until the piece opens
 *   scan.productionJobs the same, until the piece's production jobs are listed
 *   lookup.supplier    typing a supplier name in Purchase until it is offered
 *   search.purchaseItem typing an item code in Purchase until it is offered
 * p95 is nearest-rank over all samples in the cell.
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

const base = process.env.PERF_BASE || "http://127.0.0.1:3391";
const RUNS = Number(process.env.PERF_RUNS || 5);
const CPUS = (process.env.PERF_CPU || "4,6").split(",").map(Number);
const NETWORKS = (process.env.PERF_NETWORKS || "ordinary,constrained").split(",");
const ONLY = process.env.PERF_ONLY ? process.env.PERF_ONLY.split(",") : ["cold", "warm", "actions"];
const TIMEOUT = 120000;
const NETWORK = {
  ordinary: null,
  // Lighthouse "slow 4G": 150 ms RTT, 1.6 Mbps down, 750 kbps up.
  constrained: { latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 },
};
const data = (r) => { if (r.error) throw Error(r.error.message); return r.data; };
const rank = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.max(0, Math.ceil(p * s.length) - 1)] : null; };

async function fixture(config, file) {
  try { return JSON.parse(await fs.readFile(file, "utf8")); } catch { /* create below */ }
  const admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const email = `perf-${randomUUID()}@caps.threadflo.test`, password = randomBytes(24).toString("base64url");
  const user = data(await admin.auth.admin.createUser({ email, password, email_confirm: true })).user;
  const ws = data(await admin.rpc("create_owner_workspace", {
    p_user_id: user.id, p_full_name: "Fictional Cap Owner", p_business_name: "Fictional Cap House " + user.id.slice(0, 6),
    p_business_types: ["retail"], p_city: "Main Godown", p_language: "en",
  }));
  const db = new Client({ connectionString: config.DB_URL });
  await db.connect();
  try {
    const b = (await db.query("select e.id,e.business_group_id from company_entities e join business_groups g on g.id=e.business_group_id where g.auth_business_id=$1 order by e.created_at limit 1", [ws.business_id])).rows[0];
    const location = (await db.query("select id from inventory_locations where company_entity_id=$1 order by created_at limit 1", [b.id])).rows[0].id;
    const seeded = await seedShopkeeper(db, { group: b.business_group_id, branch: b.id, location, owner: user.id });
    const pieces = (await db.query(
      "select u.barcode,p.title from inventory_units u join products p on p.id=u.product_id where u.company_entity_id=$1 and u.status='in_stock' and u.quantity=1 and u.metadata->>'physicalIdentityVersion'='1' order by u.barcode limit 400",
      [b.id])).rows;
    // First, middle and last pieces in barcode order, plus a spread, so lookups are not all warm neighbours.
    const spread = [pieces[0], pieces[Math.floor(pieces.length / 2)], pieces[pieces.length - 1], ...pieces.filter((_, i) => i % 37 === 5)];
    const f = { email, password, userId: user.id, group: b.business_group_id, branch: b.id, counts: seeded.counts, scale: seeded.scale, supplier: seeded.supplier, pieces: spread };
    await fs.writeFile(file, JSON.stringify(f, null, 2) + "\n");
    return f;
  } finally { await db.end(); }
}

async function signIn(context, config, f) {
  const auth = createServerClient(config.API_URL, config.ANON_KEY, {
    cookies: {
      getAll: async () => (await context.cookies(base)).map(({ name, value }) => ({ name, value })),
      setAll: async (rows) => context.addCookies(rows.map(({ name, value }) => ({ name, value, url: base }))),
    },
  });
  data(await auth.auth.signInWithPassword({ email: f.email, password: f.password }));
}

async function phone(browser, config, f, cpu, network, purchaseMode = "server") {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, reducedMotion: "reduce",
    userAgent: "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36",
  });
  await signIn(context, config, f);
  await context.addInitScript((mode) => localStorage.setItem("threadflo:purchase-source", mode), purchaseMode);
  await context.addInitScript(installMarks);
  const page = await context.newPage();
  const requests = [];
  page.on("requestfinished", (r) => {
    const u = new URL(r.url());
    requests.push({ path: u.pathname, type: r.resourceType(), at: Date.now() });
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  if (NETWORK[network]) {
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, ...NETWORK[network] });
  }
  return { context, page, cdp, requests };
}


/**
 * Timings are taken inside the page, not from Playwright's polling: under CPU and network
 * throttling Playwright saw some changes hundreds of milliseconds after they were painted.
 * A mutation observer checks the wanted conditions once per animation frame and records
 * performance.now() the first time each holds. Start times come from the page's own
 * capture-phase click/input event (actions) or from navigation start (page loads).
 */
function installMarks() {
  const name = (el) => (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ");
  const any = (sel, test) => { for (const el of document.querySelectorAll(sel)) if (test(el)) return true; return false; };
  const enabled = (el) => !el.disabled && el.getAttribute("aria-disabled") !== "true";
  const ready = {
    Purchase: () => any("button", (b) => name(b) === "New purchase" && enabled(b)),
    Production: () => any("button", (b) => name(b).includes("Scan job slip") && enabled(b)),
    Sales: () => any('input[aria-label="Search sales inventory"]', enabled),
    More: () => any("a", (a) => name(a).startsWith("Customers")),
    SalesResults: () => any('button[aria-label^="Add "]', () => true),
    Nav: () => any('nav[aria-label="Main navigation"] a', (a) => name(a) === "Sales"),
  };
  const perf = (window.__perf = { seen: {}, wants: [], t0: null });
  const check = () => {
    queued = false;
    for (const [key, test] of Object.entries(ready)) if (!(key in perf.seen)) { try { if (test()) perf.seen[key] = performance.now(); } catch {} }
    for (const want of perf.wants) {
      if (want.key in perf.seen) continue;
      const re = new RegExp(want.re);
      try {
        const hit = want.ready ? ready[want.ready]() : any(want.sel, (el) => re.test(name(el)));
        if (hit) perf.seen[want.key] = performance.now();
      } catch {}
    }
  };
  let queued = false;
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(check); } };
  new MutationObserver(queue).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  perf.arm = (wants) => {
    for (const w of wants) delete perf.seen[w.key];
    perf.wants = wants;
    perf.t0 = null;
    const start = () => { if (perf.t0 === null) perf.t0 = performance.now(); removeEventListener("click", start, true); removeEventListener("input", start, true); };
    addEventListener("click", start, true);
    addEventListener("input", start, true);
    queue();
  };
}
const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Arm in-page marks for the next click or input; returns a reader of elapsed ms per key. */
async function arm(page, wants) {
  await page.evaluate((w) => window.__perf.arm(w), wants);
  return async (key) => {
    await page.waitForFunction((k) => k in window.__perf.seen && window.__perf.t0 !== null, key, { timeout: 15000, polling: 50 })
      .catch(async (e) => { throw Error(`mark ${key}: ${JSON.stringify(await page.evaluate(() => ({ seen: window.__perf.seen, t0: window.__perf.t0, wants: window.__perf.wants })))} ${e.message}`); });
    return page.evaluate((k) => window.__perf.seen[k] - window.__perf.t0, key);
  };
}
/** Milliseconds from navigation start until a page-load condition first held. */
async function sinceNavigation(page, key) {
  await page.waitForFunction((k) => k in window.__perf.seen, key, { timeout: TIMEOUT, polling: 50 });
  return page.evaluate((k) => window.__perf.seen[k], key);
}

const nav = (page, name) => page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name, exact: true });
/** The first control a shopkeeper uses on each module. */
const READY = {
  Purchase: (page) => page.getByRole("button", { name: "New purchase", exact: true }),
  Production: (page) => page.getByRole("button", { name: "Scan job slip" }),
  Sales: (page) => page.getByRole("textbox", { name: "Search sales inventory" }),
  More: (page) => page.getByRole("link", { name: /^Customers/ }).first(),
};
const PATHS = { Purchase: "/purchase", Production: "/production", Sales: "/sales", More: "/more" };
async function usable(locator) {
  await locator.waitFor({ timeout: TIMEOUT });
  // A control counts as usable when it is enabled, not merely painted.
  await locator.evaluate((el) => new Promise((resolve) => {
    const ok = () => !el.hasAttribute("disabled") && el.getAttribute("aria-disabled") !== "true";
    if (ok()) return resolve(true);
    const t = setInterval(() => { if (ok()) { clearInterval(t); resolve(true); } }, 16);
  }), null, { timeout: TIMEOUT });
}
async function settle(page) { await page.waitForLoadState("networkidle", { timeout: TIMEOUT }).catch(() => {}); }

async function cell(browser, config, f, cpu, network, out, label) {
  const s = {};
  const add = (k, ms) => (s[k] ||= []).push(Math.round(ms));
  let n = 0;
  for (let run = 0; run < RUNS; run++) {
    if (ONLY.includes("cold")) {
      // Authenticated startup: the home route, until the main navigation is usable.
      for (const mod of ["Purchase", "Production", "Sales", "More"]) {
        const p = await phone(browser, config, f, cpu, network);
        try {
          await p.page.goto(base + PATHS[mod]);
          await usable(READY[mod](p.page));
          add("cold." + mod, await sinceNavigation(p.page, mod));
          // Sales is only useful once the first stock cards are listed.
          if (mod === "Sales") add("cold.SalesResults", await sinceNavigation(p.page, "SalesResults"));
        } finally { await p.context.close(); }
      }
      const p = await phone(browser, config, f, cpu, network);
      try {
        await p.page.goto(base + "/");
        await usable(nav(p.page, "Sales"));
        add("startup.auth", await sinceNavigation(p.page, "Nav"));
      } finally { await p.context.close(); }
    }
    if (ONLY.includes("reopen")) {
      // Reopening the app the next time: code is already in the browser cache, data is not.
      const p = await phone(browser, config, f, cpu, network);
      try {
        for (const mod of ["Purchase", "Production", "Sales", "More"]) {
          await p.page.goto(base + PATHS[mod]);
          await usable(READY[mod](p.page));
          await settle(p.page);
        }
        for (const mod of ["Purchase", "Production", "Sales", "More"]) {
          await p.page.goto("about:blank");
          await p.page.goto(base + PATHS[mod]);
          await usable(READY[mod](p.page));
          add("reopen." + mod, await sinceNavigation(p.page, mod));
          if (mod === "Sales") add("reopen.SalesResults", await sinceNavigation(p.page, "SalesResults"));
          await settle(p.page);
        }
      } finally { await p.context.close(); }
    }
    if (!ONLY.includes("warm") && !ONLY.includes("actions")) continue;
    const p = await phone(browser, config, f, cpu, network);
    const { page } = p;
    try {
      await page.goto(base + "/more");
      await usable(nav(page, "Sales"));
      await settle(page);
      // First visit of each module (not counted), so "warm" means visited before in this tab.
      for (const mod of ["Purchase", "Production", "Sales", "More"]) { await nav(page, mod).click(); await usable(READY[mod](page)); await settle(page); }
      if (ONLY.includes("warm")) {
        for (const mod of ["Purchase", "Production", "Sales", "More", "Sales", "Purchase", "Production", "More"]) {
          await page.waitForTimeout(300);
          const link = nav(page, mod);
          const elapsed = await arm(page, [
            { key: "feedback", sel: 'nav[aria-label="Main navigation"] a[aria-current="page"]', re: "^" + mod + "$" },
            { key: "warm", ready: mod },
          ]);
          await link.click();
          await usable(READY[mod](page));
          add("feedback.tab", await elapsed("feedback"));
          add("warm." + mod, await elapsed("warm"));
          await settle(page);
        }
      }
      if (ONLY.includes("actions")) {
        // Sales: search a design, add its Olive colourway.
        await nav(page, "Sales").click();
        const search = READY.Sales(page);
        await usable(search); await settle(page);
        for (let i = 0; i < 3; i++) {
          const design = String(60 + ((n++ * 13) % 300)).padStart(3, "0");
          const card = page.getByRole("button", { name: new RegExp("^Add \\S+ cap " + design + " · Olive$") });
          await search.fill("");
          await page.waitForTimeout(200);
          let elapsed = await arm(page, [{ key: "search", sel: "button", re: "^Add \\S+ cap " + design + " · Olive$" }]);
          await search.fill("cap " + design);
          await card.waitFor({ timeout: TIMEOUT });
          add("search.sales", await elapsed("search"));
          elapsed = await arm(page, [{ key: "add", sel: 'output, [role="status"]', re: "^Selected \\S+ cap " + design + " · Olive" }]);
          await card.click();
          await page.getByRole("status", { name: new RegExp("^Selected \\S+ cap " + design + " · Olive$") }).waitFor({ timeout: TIMEOUT });
          add("add.sale", await elapsed("add"));
        }
        // Production: barcode lookup of first, middle, last and spread pieces.
        await nav(page, "Production").click();
        await usable(READY.Production(page)); await settle(page);
        for (let i = 0; i < 3; i++) {
          const piece = f.pieces[(run * 3 + i) % f.pieces.length];
          const d = page.getByRole("dialog", { name: "Scan for Production" });
          if (!(await d.isVisible())) await READY.Production(page).click();
          await d.getByRole("textbox", { name: "Label or item code" }).fill(piece.barcode);
          const elapsed = await arm(page, [
            { key: "scan", sel: "h2", re: "^" + esc(piece.title) + "$" },
            { key: "jobs", sel: "a", re: "Open job" },
          ]);
          await d.getByRole("button", { name: "Find", exact: true }).click();
          await page.getByRole("heading", { name: piece.title, exact: true }).waitFor({ timeout: TIMEOUT });
          await page.getByRole("link", { name: /Open job/ }).first().waitFor({ timeout: TIMEOUT });
          add("scan.production", await elapsed("scan"));
          add("scan.productionJobs", await elapsed("jobs"));
          // The item page has no tab bar; the shopkeeper returns with "Back to scanner".
          await page.getByRole("button", { name: "Back to scanner", exact: true }).click();
          await Promise.race([d.waitFor({ timeout: TIMEOUT }), READY.Production(page).waitFor({ timeout: TIMEOUT })]);
        }
        {
          const d = page.getByRole("dialog", { name: "Scan for Production" });
          if (await d.isVisible()) await d.getByRole("button", { name: "Close scanner" }).click();
        }
        // Purchase: supplier lookup and saved-item search in the entry form.
        await nav(page, "Purchase").click();
        await usable(READY.Purchase(page)); await settle(page);
        await READY.Purchase(page).click();
        await page.getByRole("button", { name: "Enter manually", exact: true }).click();
        await page.getByRole("button", { name: "Choose supplier" }).waitFor({ timeout: TIMEOUT });
        await settle(page);
        await page.getByRole("textbox", { name: "Invoice number" }).fill("PERF-V4-" + run);
        await page.getByRole("button", { name: "Choose supplier" }).click();
        const d = page.getByRole("dialog", { name: "Supplier" });
        let elapsed = await arm(page, [{ key: "supplier", sel: "button", re: esc(f.supplier.name) }]);
        await d.getByRole("textbox", { name: "Supplier name search" }).fill(f.supplier.name);
        await d.getByRole("button", { name: f.supplier.name + " saved supplier" }).waitFor({ timeout: TIMEOUT });
        add("lookup.supplier", await elapsed("supplier"));
        await d.getByRole("button", { name: f.supplier.name + " saved supplier" }).click();
        await d.getByRole("button", { name: "Use selected supplier" }).click();
        await page.waitForFunction(() => !document.querySelector('[aria-label="Add invoice item"]')?.hasAttribute("disabled"), null, { timeout: TIMEOUT });
        await page.getByRole("button", { name: "Add invoice item" }).click();
        const sheet = page.getByRole("dialog", { name: "Select saved item" });
        const code = `CAP${String(1 + ((run * 7) % 50)).padStart(3, "0")}-${["BLK", "NVY", "OLV", "RED", "WHT"][run % 5]}`;
        elapsed = await arm(page, [{ key: "item", sel: "button", re: code }]);
        await sheet.getByRole("textbox", { name: "Find saved item" }).fill(code);
        await sheet.getByRole("button", { name: new RegExp(code) }).first().waitFor({ timeout: TIMEOUT });
        add("search.purchaseItem", await elapsed("item"));
      }
    } catch (error) {
      await page.screenshot({ path: path.join(out, `${label}-cpu${cpu}-${network}-failure.png`) }).catch(() => {});
      throw error;
    } finally { await p.context.close(); }
  }
  return s;
}

async function main() {
  const [statusFile, out, label = "run"] = process.argv.slice(2);
  assert(statusFile && out, "Supply the loopback Supabase status file and an output directory");
  await fs.mkdir(out, { recursive: true });
  const config = JSON.parse(await fs.readFile(statusFile, "utf8"));
  for (const u of [config.API_URL, config.DB_URL, base]) assert.equal(new URL(u).hostname, "127.0.0.1", "loopback only");
  const f = await fixture(config, process.env.PERF_FIXTURE || path.join(out, "fixture.json"));
  const browser = await chromium.launch();
  const result = { label, base, runs: RUNS, fixture: { counts: f.counts }, cells: {} };
  for (const cpu of CPUS) for (const network of NETWORKS) {
    const key = `cpu${cpu}-${network}`;
    const samples = await cell(browser, config, f, cpu, network, out, label);
    result.cells[key] = Object.fromEntries(Object.entries(samples).map(([k, xs]) => [k, { n: xs.length, p50: rank(xs, 0.5), p95: rank(xs, 0.95), samples: xs }]));
    console.log(key, JSON.stringify(Object.fromEntries(Object.entries(result.cells[key]).map(([k, v]) => [k, `${v.p50}/${v.p95}`]))));
    await fs.writeFile(path.join(out, `${label}.json`), JSON.stringify(result, null, 2) + "\n");
  }
  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
