/**
 * Performance V4: a long simulated shop session in one browser tab.
 *
 * Repeats ordinary work (switching modules, Sales searches, adding a piece, production label
 * lookups, Purchase supplier lookups) for PERF_OPS operations on a 4× slowed CPU. Every
 * PERF_SAMPLE operations it forces a garbage collection and records JS heap, DOM nodes,
 * event listeners, documents and requests made since the last sample. The report compares
 * the first and last windows to find leaks, growing caches and slowing operations.
 *
 * Usage: node scripts/perf/v4-extended-session.cjs <supabase-status.json> <fixture.json> <output.json>
 * Env: PERF_BASE (default http://127.0.0.1:3391), PERF_OPS (default 300), PERF_SAMPLE (default 25), PERF_CPU (default 4)
 */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { chromium } = require("@playwright/test");
const { createServerClient } = require("@supabase/ssr");

const base = process.env.PERF_BASE || "http://127.0.0.1:3391";
const OPS = Number(process.env.PERF_OPS || 300), SAMPLE = Number(process.env.PERF_SAMPLE || 25), CPU = Number(process.env.PERF_CPU || 4);
const TIMEOUT = 60000;
const rank = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.max(0, Math.ceil(p * s.length) - 1)] : null; };

async function main() {
  const [statusFile, fixtureFile, outFile] = process.argv.slice(2);
  assert(statusFile && fixtureFile && outFile, "Usage: <status.json> <fixture.json> <output.json>");
  const config = JSON.parse(await fs.readFile(statusFile, "utf8")), f = JSON.parse(await fs.readFile(fixtureFile, "utf8"));
  for (const u of [config.API_URL, base]) assert.equal(new URL(u).hostname, "127.0.0.1", "loopback only");
  const browser = await chromium.launch({ args: ["--js-flags=--expose-gc"] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  const auth = createServerClient(config.API_URL, config.ANON_KEY, { cookies: {
    getAll: async () => (await context.cookies(base)).map(({ name, value }) => ({ name, value })),
    setAll: async (rows) => context.addCookies(rows.map(({ name, value }) => ({ name, value, url: base }))),
  } });
  const signed = await auth.auth.signInWithPassword({ email: f.email, password: f.password });
  if (signed.error) throw signed.error;
  await context.addInitScript(() => localStorage.setItem("threadflo:purchase-source", "server"));
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
  let requests = [];
  page.on("requestfinished", (r) => { const u = new URL(r.url()); requests.push({ path: u.pathname, type: r.resourceType(), bytes: 0 }); });
  const nav = (name) => page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name, exact: true });
  const ready = {
    Purchase: () => page.getByRole("button", { name: "New purchase", exact: true }),
    Production: () => page.getByRole("button", { name: "Scan job slip" }),
    Sales: () => page.getByRole("textbox", { name: "Search sales inventory" }),
    More: () => page.getByRole("link", { name: /^Customers/ }).first(),
  };
  await page.goto(base + "/more");
  await ready.More().waitFor({ timeout: TIMEOUT });
  await page.waitForLoadState("networkidle").catch(() => {});

  let n = 0;
  const ops = {
    async tab(mod) { await nav(mod).click(); await ready[mod]().waitFor({ timeout: TIMEOUT }); },
    async salesSearch() {
      await ops.tab("Sales");
      const design = String(60 + ((n * 13) % 300)).padStart(3, "0");
      await ready.Sales().fill("cap " + design);
      const card = page.getByRole("button", { name: new RegExp("^Add \\S+ cap " + design + " · Olive$") });
      await card.waitFor({ timeout: TIMEOUT });
      // Every fifth search also adds the piece, so the open visit grows the way a busy counter's would.
      if (n % 5 === 0) {
        await card.click();
        await page.getByRole("status", { name: new RegExp("^Selected \\S+ cap " + design + " · Olive$") }).waitFor({ timeout: TIMEOUT });
      }
      await ready.Sales().fill("");
    },
    async scan() {
      await ops.tab("Production");
      const piece = f.pieces[n % f.pieces.length];
      await ready.Production().click();
      const d = page.getByRole("dialog", { name: "Scan for Production" });
      await d.getByRole("textbox", { name: "Label or item code" }).fill(piece.barcode);
      await d.getByRole("button", { name: "Find", exact: true }).click();
      await page.getByRole("heading", { name: piece.title, exact: true }).waitFor({ timeout: TIMEOUT });
      await page.getByRole("button", { name: "Back to scanner", exact: true }).click();
      await d.getByRole("button", { name: "Close scanner" }).click({ timeout: TIMEOUT });
      await ready.Production().waitFor({ timeout: TIMEOUT });
    },
    async supplier() {
      await ops.tab("Purchase");
      await ready.Purchase().click();
      await page.getByRole("button", { name: "Enter manually", exact: true }).click();
      await page.getByRole("button", { name: "Choose supplier" }).click({ timeout: TIMEOUT });
      const d = page.getByRole("dialog", { name: "Supplier" });
      await d.getByRole("textbox", { name: "Supplier name search" }).fill(f.supplier.name);
      await d.getByRole("button", { name: f.supplier.name + " saved supplier" }).waitFor({ timeout: TIMEOUT });
      // Leave without saving: back out of the dialog and the form, as an interrupted entry would.
      await page.keyboard.press("Escape");
      await page.goBack();
      await ready.Purchase().waitFor({ timeout: TIMEOUT });
    },
    async more() { await ops.tab("More"); },
  };
  const cycle = ["salesSearch", "scan", "more", "salesSearch", "supplier", "more"];
  const timings = [], samples = [];
  const sample = async (op) => {
    await page.evaluate(() => window.gc?.());
    await cdp.send("HeapProfiler.collectGarbage");
    const heap = await cdp.send("Runtime.getHeapUsage");
    const metrics = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
    const s = { op, heapMB: +(heap.usedSize / 1048576).toFixed(2), nodes: metrics.Nodes, listeners: metrics.JSEventListeners, documents: metrics.Documents,
      requests: requests.length, apiRequests: requests.filter((r) => r.path.startsWith("/api/")).length,
      snapshotRequests: requests.filter((r) => r.path === "/api/operational/query").length };
    requests = [];
    samples.push(s);
    console.log(JSON.stringify(s));
  };
  await sample(0);
  for (n = 1; n <= OPS; n++) {
    const name = cycle[n % cycle.length];
    const t0 = Date.now();
    await ops[name]();
    timings.push({ n, name, ms: Date.now() - t0 });
    if (n % SAMPLE === 0) await sample(n);
  }
  const window = (from, to) => Object.fromEntries(Object.keys(ops).filter((k) => k !== "tab").map((k) => {
    const xs = timings.filter((t) => t.name === k && t.n > from && t.n <= to).map((t) => t.ms);
    return [k, { n: xs.length, p50: rank(xs, 0.5), p95: rank(xs, 0.95) }];
  }));
  const quarter = Math.floor(OPS / 4);
  const report = { base, cpu: CPU, ops: OPS, samples, firstQuarter: window(0, quarter), lastQuarter: window(OPS - quarter, OPS), timings };
  await fs.writeFile(outFile, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ firstQuarter: report.firstQuarter, lastQuarter: report.lastQuarter }));
  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
