import { purchaseLocalOrigin } from "./purchase-local-target.mjs";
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
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(120000);
    await page.goto(base + "/login");
    await page.getByRole("button", { name: "Show password", exact: true }).click();
    await page.getByRole("textbox", { name: "Email", exact: true }).fill("owner@purchase.threadflo.test");
    await page.getByLabel("Password", { exact: false }).first().fill("LocalPurchaseReview-2026!");
    const dismiss = page.getByRole("button", { name: "Dismiss install prompt" }); if (await dismiss.isVisible()) await dismiss.click();
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.waitForURL(url => !url.pathname.startsWith("/login"));
    const me = await context.request.get(base + "/api/auth/me", { timeout: 120000 }); assert(me.ok());
    assert.equal((await me.json()).user.businessName, "Local Purchase Review · Fictional");
    const businessPosts: string[] = [];
    page.on("request", request => { if (request.method() === "POST" && new URL(request.url()).pathname.startsWith("/api/purchase-invoices/")) businessPosts.push(new URL(request.url()).pathname); });
    const gate = new Promise<void>(resolve => { release = resolve; });
    let held!: () => void, lifecycle: any;
    const hasResponse = new Promise<void>(resolve => { held = resolve; });
    await page.route("**/api/purchase-invoices/lifecycle?**", async route => {
      const response = await route.fetch(); assert(response.ok());
      lifecycle = await response.json(); held(); await gate;
      await route.fulfill({ response });
    });
    await page.goto(`${base}/r/${purchase}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Purchase recorded", exact: true }).waitFor();
    await hasResponse;
    assert(lifecycle.document.confirmed && lifecycle.document.recordId === purchase);
    assert.notEqual(lifecycle.document.id, purchase, "Fixture exercises the original draft ID replacing the record projection ID");
    await page.getByRole("button", { name: /^Original supplier invoice/ }).click();
    const original = page.getByRole("dialog", { name: "Original supplier invoice", exact: true });
    await expect(original).toBeVisible();
    const hydration = page.waitForResponse(response => new URL(response.url()).pathname === "/api/purchase-invoices/lifecycle");
    release(); await hydration;
    await expect.poll(() => original.getByRole("img", { name: "Original invoice page 1", exact: true }).evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    await expect(original).toBeVisible();
    await page.screenshot({ path: out + "/viewer-after-hydration.png" });
    await original.locator("footer").getByRole("button", { name: "Back to purchase", exact: true }).click();
    await expect(original).toHaveCount(0);
    assert.equal(new URL(page.url()).pathname, `/r/${purchase}`);
    assert.deepEqual(businessPosts, []);
    await writeFile(out + "/result.json", JSON.stringify({ result: "PASS", purchase, canonicalDraft: lifecycle.document.id, actualResponseDelayedWithoutSubstitution: true, originalViewerPreserved: true, noBusinessPosts: true }, null, 2));
    console.log("PASS original viewer remains open when the actual canonical source snapshot arrives; Back returns to the same Purchase.");
  } finally { release(); await browser.close(); }
}
main().catch(error => { console.error(String(error.message).split("Call log:")[0]); process.exitCode = 1; });
