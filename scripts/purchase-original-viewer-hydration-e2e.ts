import { createServerClient } from "@supabase/ssr";
import { localReview, purchaseLocalOrigin, purchaseLocalStatus } from "./purchase-local-target.mjs";
/** Real local data, with one real lifecycle response delayed, never substituted. */
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
const base = purchaseLocalOrigin(3197);
const purchase = process.env.PURCHASE_VIEWER_ID || "";
assert(/^[0-9a-f-]{36}$/.test(purchase), "An existing isolated fictional Purchase is required");
const out = process.env.PURCHASE_VIEWER_OUTPUT || "/private/tmp/threadflo-purchase-final-completion/viewer-hydration";
async function main() {
  await mkdir(out, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  let release = () => {};
  let stage = "signing in";
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(90000);
    page.setDefaultNavigationTimeout(120000);
    if (process.env.PURCHASE_LOCAL_TARGET === "v3") {
      // Authenticate the same fictional owner through GoTrue. This test exercises
      // source hydration, while the register suite exercises the login form.
      const status = purchaseLocalStatus();
      const supabase = createServerClient(status.API_URL, status.ANON_KEY, {
        cookies: {
          getAll: async () => (await context.cookies(base)).map(({name, value}) => ({name, value})),
          setAll: async (cookies: { name: string; value: string }[]) => context.addCookies(cookies.map(({name, value}) => ({name, value, url: base}))),
        },
      });
      const { data, error } = await supabase.auth.signInWithPassword(localReview);
      assert(!error && data.session, "The isolated Purchase owner must sign in");
    } else {
      await page.goto(base + "/login", { waitUntil: "domcontentloaded" });
      await page.locator('input[type=email]').fill(localReview.email);
      await page.locator('input[autocomplete=current-password]').fill(localReview.password);
      const dismiss = page.getByRole("button", { name: "Dismiss install prompt" });
      if (await dismiss.isVisible()) await dismiss.click();
      await page.getByRole("button", { name: "Log in", exact: true }).click();
      await page.waitForURL(url => url.pathname !== "/login", {waitUntil: "commit"});
    }
    const me = await context.request.get(base + "/api/auth/me", { timeout: 120000 }); assert(me.ok());
    assert.equal((await me.json()).user.businessName, "Local Purchase Review · Fictional");
    const businessPosts: string[] = [];
    page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname.startsWith("/api/purchase-invoices/")) businessPosts.push(new URL(request.url()).pathname); });
    const gate = new Promise<void>(resolve => { release = resolve; });
    let held!: () => void, failed!: (reason: Error) => void, lifecycle: any;
    let intercepted = false;
    const hasResponse = new Promise<void>((resolve, reject) => { held = resolve; failed = reject; });
    void hasResponse.catch(() => {});
    await page.route("**/api/purchase-invoices/lifecycle?**", async route => {
      if (intercepted) return route.continue();
      intercepted = true;
      try {
        const response = await route.fetch({timeout: 120000});
        assert(response.ok());
        lifecycle = await response.json();
        held();
        await gate;
        await route.fulfill({ response });
      } catch (error) {
        failed(new Error("Could not delay the local lifecycle response: " + String((error as Error).message).split("Call log:")[0]));
        await route.abort().catch(() => undefined);
      }
    });
    stage = "opening recorded purchase";
    await page.goto(`${base}/r/${purchase}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Purchase recorded", exact: true }).waitFor();
    stage = "waiting for canonical response";
    await hasResponse;
    assert(lifecycle.document.confirmed && lifecycle.document.recordId === purchase);
    assert.notEqual(lifecycle.document.id, purchase, "Fixture exercises the original draft ID replacing the record projection ID");
    stage = "opening original before hydration";
    await page.getByRole("button", { name: /^Original supplier invoice/ }).click();
    const original = page.getByRole("dialog", { name: "Original supplier invoice", exact: true });
    await expect(original).toBeVisible();
    const hydration = page.waitForResponse(response => new URL(response.url()).pathname === "/api/purchase-invoices/lifecycle");
    stage = "releasing canonical snapshot";
    release(); await hydration;
    stage = "decoding original source";
    const image = original.getByRole("img", { name: "Original invoice page 1", exact: true });
    await image.waitFor({state: "attached", timeout: 30000});
    const source = await image.evaluate((element: HTMLImageElement) => new URL(element.getAttribute("src") || "", location.href).pathname);
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0),
      { timeout: 30000, message: "Hydrated original must decode from " + source }).toBe(true);
    await expect(original).toBeVisible();
    await page.screenshot({ path: out + "/viewer-after-hydration.png" });
    await original.locator("footer").getByRole("button", { name: "Back to purchase", exact: true }).click();
    await expect(original).toHaveCount(0);
    assert.equal(new URL(page.url()).pathname, `/r/${purchase}`);
    assert.deepEqual(businessPosts, []);
    await writeFile(out + "/result.json", JSON.stringify({ result: "PASS", purchase, canonicalDraft: lifecycle.document.id, actualResponseDelayedWithoutSubstitution: true, originalViewerPreserved: true, noBusinessPosts: true }, null, 2));
    console.log("PASS original viewer remains open when the actual canonical source snapshot arrives; Back returns to the same Purchase.");
  } catch (error) {
    throw new Error(stage + ": " + String((error as Error).message).split("Call log:")[0]);
  } finally { release(); await browser.close(); }
}
main().catch(error => { console.error(String(error.message).split("Call log:")[0]); process.exitCode = 1; });
