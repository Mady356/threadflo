/** Connect Shiprocket (Figma 3058:700) in a real browser with made-up data. Needs a local dev server; calls no provider. */
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const base = process.env.DELHIVERY_TEST_BASE || "http://127.0.0.1:3197";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
const user = { id: "59000000-0000-4000-8000-000000000001", businessId: "59000000-0000-4000-8000-000000000002", businessName: "Fixture Textiles", email: "owner@example.test", name: "Fixture owner", role: "owner", source: "development" };
const EMAIL = "threadflo@example.test", PASSWORD = "fixture-password-1";

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    await context.addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: base }]);
    await context.addInitScript((fixture) => localStorage.setItem("satvaseekr-dev-auth-user", JSON.stringify(fixture)), user);
    const page = await context.newPage(), errors = [];
    let connection = null, allowed = false, sent = 0;
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/**", async (route) => {
      const name = new URL(route.request().url()).pathname, json = (body, status = 200) => route.fulfill({ status, json: body });
      if (name === "/api/auth/session") return json({ user });
      if (name === "/api/workspace/bootstrap") return json({ user, business: { id: user.businessId, name: user.businessName }, entities: [{ id: "e", name: "Fixture store" }], locations: [], activeEntityId: "e" });
      if (name === "/api/bridge/status") return json({ connections: [], zoho: { configured: true, company: null, label: "Not connected", sync: null } });
      if (name === "/api/integrations/connections") return json({ providers: { meta_ads: { state: "unavailable" }, shopify: { state: "not_connected" }, razorpay: { state: "unavailable" }, delhivery: { state: "not_connected" }, shiprocket: { state: "not_connected" } } });
      if (name.endsWith("/delhivery/status")) return json({ configured: true, connection: null });
      if (name.endsWith("/shiprocket/status")) return json({ configured: true, connection });
      if (name.endsWith("/shiprocket/connect")) {
        sent++; const body = route.request().postDataJSON();
        await new Promise((resolve) => setTimeout(resolve, 400));
        if (body.password !== PASSWORD) return json({ error: "Shiprocket did not accept this sign-in.", code: "login_refused" }, 401);
        if (!allowed) return json({ error: "This API user cannot see shipments.", code: "shipments_not_allowed" }, 403);
        connection = { accountId: "1234567", accountName: EMAIL, connectedAt: "2026-12-23T06:00:00Z", connectedByYou: true, lastReadAt: "2026-12-23T06:00:00Z", lastError: null, lastRead: { shipments: 1248, latestStatus: "IN TRANSIT" }, needsSignIn: false, signInBy: "2027-01-02T06:00:00Z" };
        return json({ ok: true });
      }
      if (name.endsWith("/shiprocket/disconnect")) { connection = null; return json({}); }
      return json({});
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const at = async (node, step) => {
      await page.locator(`[data-figma-node="${node}"]`).waitFor();
      if (step) await page.getByText(`Step ${step} of 4`, { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${node} fits the phone`);
      if (process.env.DELHIVERY_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.DELHIVERY_SCREENSHOT_DIR, `${node.replace(":", "-")}.png`) });
    };
    await page.goto(`${base}/more/integrations`, { timeout: 120000 });
    await page.getByRole("link", { name: /Shiprocket.*Connect/ }).waitFor({ timeout: 60000 }); await at("3051:72");
    await page.goto(`${base}/more/integrations/delhivery?step=other`, { timeout: 120000 });
    await page.getByRole("link", { name: /Shiprocket.*Connect/ }).click({ timeout: 60000 }); await at("3058:829", 1);
    await button("Continue").click(); await at("3058:907", 2);
    await button("The form is open").click(); await at("3058:984", 3);
    await page.goBack(); await at("3058:907", 2); await page.goForward(); await at("3058:984", 3);
    await button("I cannot find the password").click(); await at("3058:1220", 3);
    await button("I have the password").click(); await at("3058:1038", 4);
    await page.getByLabel("API user email").fill(EMAIL); await page.getByLabel("API user password").fill("wrong");
    await button("Check and connect").click(); await at("3058:1092", 4); assert.equal(await button("Checking…").isDisabled(), true);
    await at("3058:1286", 4);
    await page.getByLabel("API user password").fill(PASSWORD); await button("Check again").click(); await at("3058:1345", 4);
    allowed = true; await button("Check again").click(); await at("3058:1170");
    await page.getByText("1,248", { exact: true }).waitFor(); await page.getByText("2 Jan 2027", { exact: true }).waitFor();
    connection = { ...connection, needsSignIn: true }; await page.reload(); await at("3058:1415");
    assert.equal(await page.getByLabel("API user email").inputValue(), EMAIL, "only the password is asked for again");
    await button("I cannot find the password").click(); await at("3058:1220", 3); await button("I have the password").click(); await at("3058:1415");
    await page.getByLabel("API user password").fill(PASSWORD); await button("Sign in again").click(); await at("3058:1170");
    await button("Disconnect").click(); await page.locator(".cx-sheet-body").getByRole("button", { name: "Disconnect" }).click(); await at("3058:829", 1);
    const kept = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }) + location.href);
    assert.ok(!kept.includes(PASSWORD), "the password is never written to the browser");
    assert.equal(sent, 4); assert.deepEqual(errors, []);
    console.log("PASS Shiprocket guided flow: every screen, wrong password, missing permission, 10-day sign-in, phone Back and disconnect; password never stored in the browser");
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
