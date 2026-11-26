/** Four-module route sweep against a local connected server (fixture owner via /api/dev/local-session).
 * Records final URL, first heading, horizontal overflow, console/page errors and a screenshot per route×width.
 * Usage: SWEEP_BASE=http://127.0.0.1:3211 SWEEP_TOKEN=... SWEEP_ORDER=<production order id> SWEEP_OUT=<dir> node scripts/integration/route-sweep.cjs */
const { chromium } = require("@playwright/test");
const fs = require("node:fs");
const base = process.env.SWEEP_BASE, token = process.env.SWEEP_TOKEN, order = process.env.SWEEP_ORDER, out = process.env.SWEEP_OUT;
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base || "") || !token || !out) throw Error("loopback SWEEP_BASE, SWEEP_TOKEN, SWEEP_OUT required");
const routes = [
  ["Purchase", "/purchase"], ["Purchase", "/purchase/purchase-entry"], ["Purchase", "/purchase/purchase-returns"],
  ["Production", "/production"], ["Production", "/production?section=orders"],
  ["Production", `/production?section=orders&order=${order}`],
  ["Production", `/production?section=orders&order=${order}&returnTo=${encodeURIComponent(`/more/production/source/order/${order}`)}`],
  ["Production", "/production?section=transfers"],
  ["Sales", "/sales"], ["Sales", "/sales/orders"], ["Sales", "/sales/history"], ["Sales", "/sales/history?issued=1"],
  ["More", "/more"], ["More", "/more/purchases"], ["More", "/more/production"], ["More", `/more/production/source/order/${order}`],
  ["More", "/more/products"], ["More", "/more/suppliers"], ["More", "/more/customers"], ["More", "/more/staff"],
  ["More", "/more/karigars"], ["More", "/more/locations"], ["More", "/more/stock-movements"], ["More", "/more/settings"],
  ["More", "/more/integrations"],
];
const widths = [[390, 844], [320, 700], [1280, 900]];
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  const results = [];
  for (const [w, h] of widths) {
    const context = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.goto(`${base}/api/dev/local-session?token=${encodeURIComponent(token)}&next=/more`);
    await page.waitForURL(/\/more/);
    for (const [module, route] of routes) {
      const errors = [], failed = [];
      const onConsole = m => m.type() === "error" && errors.push(m.text().slice(0, 200));
      const onPageError = e => errors.push("pageerror: " + String(e.message).slice(0, 200));
      const onResponse = r => r.status() >= 500 && failed.push(`${r.status()} ${new URL(r.url()).pathname}`);
      page.on("console", onConsole); page.on("pageerror", onPageError); page.on("response", onResponse);
      let status = null;
      try { status = (await page.goto(base + route, { waitUntil: "domcontentloaded", timeout: 60000 }))?.status(); } catch (e) { errors.push("goto: " + e.message.slice(0, 120)); }
      await page.waitForTimeout(2000);
      const facts = await page.evaluate(() => ({
        url: location.pathname + location.search,
        heading: document.querySelector("h1")?.textContent?.trim() || null,
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        alert: [...document.querySelectorAll('[role=alert]')].map(n => n.textContent.trim().slice(0, 120)).filter(Boolean),
        notFound: /This page is unavailable|Page not found/.test(document.body.innerText),
      })).catch(e => ({ evalError: e.message }));
      const file = `${module}-${route.replace(/[^a-z0-9]+/gi, "_").slice(0, 60)}-${w}.png`;
      await page.screenshot({ path: `${out}/${file}` }).catch(() => {});
      results.push({ module, route, width: w, status, ...facts, consoleErrors: [...new Set(errors)].slice(0, 5), http5xx: [...new Set(failed)], screenshot: file });
      page.off("console", onConsole); page.off("pageerror", onPageError); page.off("response", onResponse);
    }
    await context.close();
  }
  await browser.close();
  fs.writeFileSync(`${out}/route-sweep.json`, JSON.stringify(results, null, 1));
  const bad = results.filter(r => r.overflowX > 0 || r.notFound || r.http5xx?.length || r.consoleErrors?.length || r.alert?.length);
  console.log(`${results.length} route×width checks; ${bad.length} with overflow/404/5xx/console error/alert`);
})().catch(e => { console.error(e); process.exitCode = 1; });
