/** Connect Delhivery (Figma 3056:367) in a real browser with made-up data. Needs a local dev server; calls no provider. */
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const base = process.env.DELHIVERY_TEST_BASE || "http://127.0.0.1:3197";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
const user = { id: "59000000-0000-4000-8000-000000000001", businessId: "59000000-0000-4000-8000-000000000002", businessName: "Fixture Textiles", email: "owner@example.test", name: "Fixture owner", role: "owner", source: "development" };
const TOKEN = "fixture-token-0001", WAYBILL = "12345678901234";

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    await context.addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: base }]);
    await context.addInitScript((fixture) => localStorage.setItem("satvaseekr-dev-auth-user", JSON.stringify(fixture)), user);
    const page = await context.newPage(), errors = [], sent = [];
    let connection = null;
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/**", async (route) => {
      const name = new URL(route.request().url()).pathname, json = (body, status = 200) => route.fulfill({ status, json: body });
      if (name === "/api/auth/session") return json({ user });
      if (name === "/api/workspace/bootstrap") return json({ user, business: { id: user.businessId, name: user.businessName }, entities: [{ id: "e", name: "Fixture store" }], locations: [], activeEntityId: "e" });
      if (name === "/api/bridge/status") return json({ connections: [], zoho: { configured: true, company: null, label: "Not connected", sync: null } });
      if (name === "/api/integrations/connections") return json({ providers: { meta_ads: { state: "unavailable" }, shopify: { state: "not_connected" }, razorpay: { state: "unavailable" }, delhivery: { state: "not_connected" } } });
      if (name.endsWith("/delhivery/status")) return json({ configured: true, connection });
      if (name.endsWith("/delhivery/connect")) {
        const body = route.request().postDataJSON(); sent.push(body);
        await new Promise((resolve) => setTimeout(resolve, 400));
        if (body.token !== TOKEN) return json({ error: "Delhivery did not accept this token.", code: "reauthorise" }, 401);
        if (body.waybill !== WAYBILL) return json({ error: "No shipment found in this account.", code: "waybill_not_found" }, 404);
        connection = { accountId: "Fixture Caps", connectedAt: "2026-12-23T06:00:00Z", connectedByYou: true, lastReadAt: "2026-12-23T06:00:00Z", lastError: null, needsToken: false, lastRead: { waybill: WAYBILL, shipmentStatus: "In Transit" } };
        return json({ ok: true });
      }
      if (name.endsWith("/delhivery/disconnect")) { connection = null; return json({ revokedAtProvider: false }); }
      return json({});
    });
    const button = (name) => page.getByRole("button", { name, exact: true }), text = (value) => page.getByText(value, { exact: true }).waitFor();
    const at = async (node, step) => {
      await page.locator(`[data-figma-node="${node}"]`).waitFor();
      if (step) await text(`Step ${step} of 4`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${node} fits the phone`);
      if (process.env.DELHIVERY_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.DELHIVERY_SCREENSHOT_DIR, `${node.replace(":", "-")}.png`) });
    };
    await page.goto(`${base}/more/integrations`, { timeout: 120000 });
    await page.getByRole("link", { name: /Delhivery.*Connect/ }).click({ timeout: 60000 });
    await at("3056:500", 1);
    await button("In another app Such as Shiprocket").click(); await at("3056:894", 1);
    await page.goBack(); await at("3056:500", 1);
    await button("Continue").click(); await at("3056:589", 2);
    const signIn = page.getByRole("link", { name: /Sign in/ });
    assert.equal(await signIn.getAttribute("href"), "https://one.delhivery.com");
    assert.equal(await signIn.getAttribute("target"), "_blank", "the flow stays open behind it");
    await button("I cannot see the token").click(); await at("3056:945", 2);
    await button("I have copied it").click(); await at("3056:651", 3);
    assert.equal(await button("Continue").isDisabled(), true);
    await page.getByLabel("API token").fill("wrong-token-0001");
    await button("Continue").click(); await at("3056:702", 4);
    await page.getByLabel("Waybill number").fill(WAYBILL);
    await button("Check and connect").click();
    await at("3056:753", 4); assert.equal(await button("Checking…").isDisabled(), true);
    await at("3056:1008", 3); await text("Delhivery did not accept this token.");
    // Fixing only the token is enough: the waybill was kept.
    await page.getByLabel("API token").fill(TOKEN);
    await button("Check again").click(); await at("3056:826");
    assert.equal(await page.getByLabel("API token").count(), 0);
    assert.ok(!page.url().includes("step"));
    connection = { ...connection, needsToken: true, lastError: "Delhivery did not accept this token." };
    await page.reload(); await at("3056:1134");
    await button("Paste the new token").click(); await at("3056:651", 3);
    assert.equal(await page.getByLabel("API token").inputValue(), "");
    await page.getByLabel("API token").fill(TOKEN); await button("Continue").click(); await at("3056:702", 4);
    assert.equal(await page.getByLabel("Waybill number").inputValue(), WAYBILL, "the earlier waybill is kept");
    await page.getByLabel("Waybill number").fill("99999999999999"); await button("Check and connect").click();
    await at("3056:1071", 4); await text("No shipment found in this account.");
    await page.getByLabel("Waybill number").fill(WAYBILL); await button("Check again").click(); await at("3056:826");
    await button("Disconnect").click(); await text("Disconnect Delhivery?");
    if (process.env.DELHIVERY_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.DELHIVERY_SCREENSHOT_DIR, "3056-1177.png") });
    await page.locator(".cx-sheet-body").getByRole("button", { name: "Disconnect" }).click(); await at("3056:500", 1);
    // Reloading on the last step cannot keep the token, so it asks for it again.
    await page.goto(`${base}/more/integrations/delhivery?step=waybill`); await at("3056:651", 3);
    const kept = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }) + location.href);
    assert.ok(!kept.includes(TOKEN), "the token is never written to the browser");
    assert.equal(sent.length, 4);
    assert.deepEqual(errors, []);
    console.log("PASS Delhivery guided flow: every approved screen, both fixable errors, new-token path, phone Back, reload and disconnect; token never stored in the browser");
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
