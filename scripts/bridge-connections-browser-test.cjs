const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

const base = process.env.BRIDGE_STATUS_TEST_BASE || "http://127.0.0.1:3197";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
const user = {
  id: "59000000-0000-4000-8000-000000000001", businessId: "59000000-0000-4000-8000-000000000002",
  businessName: "Fixture Textiles", email: "owner@example.test", name: "Fixture owner", role: "owner", source: "development",
};
const entity = "59000000-0000-4000-8000-000000000003";

(async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    await context.addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: base }]);
    await context.addInitScript((fixture) => localStorage.setItem("satvaseekr-dev-auth-user", JSON.stringify(fixture)), user);
    const page = await context.newPage();
    const errors = [], writes = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/**", (route) => {
      if (route.request().method() !== "GET") { writes.push(route.request().url()); return route.fulfill({ status: 403, json: {} }); }
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/auth/session") return route.fulfill({ json: { user } });
      if (pathname === "/api/workspace/bootstrap") return route.fulfill({ json: {
        user, business: { id: user.businessId, name: user.businessName }, entities: [{ id: entity, name: "Fixture store" }], locations: [], activeEntityId: entity,
      } });
      if (pathname === "/api/bridge/status") return route.fulfill({ json: {
        connections: [
          { id: "tally", name: "TallyPrime", provider: "tally", company: "Fixture Textiles", statusLabel: "Connected", syncLabel: "Sync paused" },
          { id: "other", name: "Shopify", provider: "shopify", company: null, statusLabel: "Online store" },
          { id:"payment", name:"Razorpay", provider:"razorpay",company:null,statusLabel:"Payments" },
          { id:"shipping", name:"Shiprocket", provider:"shiprocket",company:null,statusLabel:"Shipping" },
        ],
        zoho: { configured: true, company: "Fixture Textiles", label: "Connected", sync: "Setup incomplete" },
      } });
      return route.fulfill({ json: {} });
    });
    await page.goto(base + "/more/integrations");
    await page.getByRole("heading", { name: "Accounting · managed in Bridge", exact: true }).waitFor();
    await page.getByRole("link", { name: /TallyPrime.*Sync paused/ }).waitFor();
    assert.equal(await page.getByRole("link", { name: /Zoho Books.*Setup incomplete/ }).getAttribute("href"), "/more/settings/bridge/zoho");
    assert.match(await page.getByRole("link", { name: /Shopify/ }).getAttribute("href"), /\/more\/integrations\/other/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.evaluate(() => document.fonts.ready);
    if (process.env.BRIDGE_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.BRIDGE_SCREENSHOT_DIR, "bridge-2910-9713.png") });
    await page.getByRole("button",{name:"Add connection"}).click();
    const options = page.getByRole("dialog",{name:"Add connection"});
    assert.equal(await options.getByRole("link",{name:/TallyPrime/}).getAttribute("href"),"/more/settings/bridge");
    assert.equal(await options.getByRole("link",{name:/Zoho Books/}).getAttribute("href"),"/more/settings/bridge/zoho");
    await options.getByRole("button",{name:"Refresh status"}).click();
    await page.getByRole("link",{name:/Shiprocket/}).waitFor();
    assert.deepEqual(errors, []);
    assert.deepEqual(writes, []);
    console.log("Main Connections fixture passed: actual route, separate accounting status, existing provider links and no writes.");
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
