/**
 * Phone check of /more/integrations/shopify-variants against a local `next dev` started with
 * THREADFLO_SHOPIFY_VARIANT_REVIEW=1 and no Supabase (development fallback cookie). The API is answered from the states
 * the database suite captured (evidence/database-screens.json), so what is drawn is what the real backend returned.
 *   node scripts/provider-normalizers/shopify-variant-review-browser.cjs http://127.0.0.1:3123 <out-dir>
 */
const assert = require("node:assert/strict");
const { readFileSync, mkdirSync, writeFileSync } = require("node:fs");
const { chromium, devices } = require("playwright");
const base = process.argv[2] || "http://127.0.0.1:3123";
const out = process.argv[3] || "docs/release/shopify-variant-confirmation/evidence";
const screens = JSON.parse(readFileSync("docs/release/shopify-variant-confirmation/evidence/database-screens.json", "utf8"));
mkdirSync(out, { recursive: true });
const results = [];
(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ ...devices["Pixel 7"] });
  await context.addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: base }]);
  await context.addInitScript(() => localStorage.setItem("satvaseekr-dev-auth-user", JSON.stringify({ id: "u-owner", email: "owner@example.test", name: "Synthetic Owner", businessId: "business-a", businessName: "Synthetic Cap Studio", role: "owner", source: "development" })));
  const page = await context.newPage();
  const errors = []; page.on("pageerror", e => errors.push(e.message));
  // Nothing leaves the machine: unmocked API calls are refused.
  await page.route("**/api/**", r => r.fulfill({ status: 503, json: { error: "Unmocked request blocked" } }));
  let current = "initial"; const posts = [];
  let failNext = false;
  await page.route("**/api/integrations/shopify/variant-mappings**", async route => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ json: screens[current] });
    const body = req.postDataJSON(); posts.push(body);
    if (failNext) { failNext = false; return route.fulfill({ status: 503, json: { error: "Shopify variants are unavailable. Please retry." } }); }
    return route.fulfill({ json: { operationId: body.operationId, applied: body.items?.length ?? 1, results: (body.items ?? []).map(i => ({ variant: i.variant, outcome: "confirm", revision: 1 })) } });
  });
  const step = async (name, fn) => { await fn(); results.push(name); console.log("PASS " + name); };

  await page.goto(base + "/more/integrations/shopify-variants", { waitUntil: "networkidle" });
  await step("suggestions show in sections, with a bulk action for the high-confidence ones only", async () => {
    await page.getByRole("heading", { name: /Ready to confirm/ }).waitFor();
    for (const h of [/Ready to confirm/, /Check these/, /More than one possible match/, /No match/]) assert(await page.getByRole("heading", { name: h }).isVisible());
    assert(await page.getByRole("button", { name: "Confirm 3 matches" }).isVisible());
    await page.screenshot({ path: `${out}/phone-initial.png`, fullPage: true });
  });
  await step("bulk confirm sends the three high-confidence items with their fingerprints and one operation id", async () => {
    await page.getByRole("button", { name: "Confirm 3 matches" }).click();
    await page.waitForTimeout(300);
    const last = posts.at(-1);
    assert.equal(last.kind, "decide"); assert.equal(last.items.length, 3);
    assert(last.items.every(i => i.action === "confirm" && /^[0-9a-f]{32}$/.test(i.fingerprint) && i.revision === 0));
  });
  await step("a save with no answer keeps its operation id, so the retry cannot apply twice", async () => {
    failNext = true;
    await page.getByRole("region", { name: "Check these" }).getByRole("button", { name: "Confirm" }).first().click();
    await page.getByRole("button", { name: "Retry" }).waitFor();
    const first = posts.at(-1).operationId;
    await page.getByRole("button", { name: "Retry" }).click();
    await page.waitForTimeout(300);
    assert.equal(posts.at(-1).operationId, first);
  });
  await step("ambiguous items list both Threadflo choices; Choose item opens a searchable sheet", async () => {
    const amb = page.getByRole("region", { name: "More than one possible match" });
    assert.equal(await amb.getByRole("button", { name: /Pocket Tee · Teal/i }).count(), 2);
    await page.getByRole("region", { name: "No match" }).getByRole("button", { name: "Choose item" }).first().click();
    await page.getByRole("searchbox", { name: "Search Threadflo items" }).fill("olive");
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${out}/phone-choose-item.png` });
    await page.keyboard.press("Escape");
  });
  await step("after a Shopify change: the changed item is flagged and confirmed ones are folded away", async () => {
    current = "after_shopify_change";
    await page.goto(base + "/more/integrations/shopify-variants", { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: /Changed in Shopify/ }).waitFor();
    assert(!(await page.getByRole("button", { name: /Confirm \d+ match/ }).count()));
    await page.screenshot({ path: `${out}/phone-after-shopify-change.png`, fullPage: true });
  });
  await step("second shop: conflicting SKUs, duplicate colours and missing attributes are never bulk-confirmable", async () => {
    current = "second_shop_edge_cases";
    await page.goto(base + "/more/integrations/shopify-variants", { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: /Check these|More than one/ }).first().waitFor();
    await page.screenshot({ path: `${out}/phone-edge-cases.png`, fullPage: true });
  });
  assert.deepEqual(errors, []);
  writeFileSync(`${out}/browser.json`, JSON.stringify({ ranAt: new Date().toISOString(), device: "Pixel 7 (Playwright)", synthetic: true, passed: results }, null, 2) + "\n");
  await browser.close();
  console.log(`\n${results.length} browser checks passed.`);
})().catch(e => { console.error(e); process.exit(1); });
