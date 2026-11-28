import { purchaseLocalOrigin } from "./purchase-local-target.mjs";
/** Actual local Auth/API/private Storage. Only network delay/loss is injected. */
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
const base = purchaseLocalOrigin(), out = process.env.PURCHASE_CAPTURE_OUTPUT || "/private/tmp/threadflo-purchase-final-completion/actual-capture";
async function main() {
  await mkdir(out, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  let release = () => {};
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    const page = await context.newPage(); page.setDefaultTimeout(30000);
    const { installPurchaseEvidence } = createRequire(import.meta.url)("./purchase-browser-evidence.cjs");
    installPurchaseEvidence(page, { out, fixtureIdentity: "Actual local Auth/API/private Storage; pre-existing repository source bytes; explicit network delay/loss, no OCR substitution or physical camera acceptance" });
    await page.goto(base + "/login");
    await page.getByRole("button", { name: "Show password", exact: true }).click();
    await page.getByRole("textbox", { name: "Email", exact: true }).fill("owner@purchase.threadflo.test");
    await page.getByLabel("Password", { exact: false }).first().fill("LocalPurchaseReview-2026!");
    const dismiss = page.getByRole("button", { name: "Dismiss install prompt" }); if (await dismiss.isVisible()) await dismiss.click();
    await page.getByRole("button", { name: "Log in", exact: true }).click(); await page.waitForURL(url => !url.pathname.startsWith("/login"));
    const me = await context.request.get(base + "/api/auth/me"); assert(me.ok());
    assert.equal((await me.json()).user.businessName, "Local Purchase Review · Fictional");
    const draft = randomUUID(), bytes = await readFile("public/design-review-assets/supplier-page-1.png");
    let reserved: any;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/vision/documents/reserve", async route => {
      const body = route.request().postDataJSON(); assert.equal(body.target.targetId, draft); assert.equal(body.target.mode, "invoice");
      const response = await route.fetch(); assert(response.ok()); reserved = await response.json(); await gate; await route.fulfill({ response });
    });
    // This is an explicit transport failure after retaining/uploading original
    // bytes. It is not a simulated successful OCR/provider response.
    await page.route("**/api/capture/invoices/start", route => route.abort("internetdisconnected"));
    let responseLostAfterVerification = false;
    await page.route("**/api/vision/ingestions/*", async route => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      if (!response.ok()) return route.fulfill({ response });
      responseLostAfterVerification = true;
      return route.abort("internetdisconnected");
    });
    const businessPosts: string[] = [];
    page.on("request", request => { if (request.method() === "POST" && /\/(share-post|receiving|return-batch|adjustments|supplier-credit)$/.test(new URL(request.url()).pathname)) businessPosts.push(new URL(request.url()).pathname); });
    await page.goto(`${base}/purchase/purchase-entry?draft=${draft}&source=photo`);
    await page.getByRole("heading", { name: /Scan invoice|Camera unavailable/ }).waitFor();
    await page.getByLabel("Invoice document file", { exact: true }).setInputFiles({ name: "existing-repository-supplier-page-1.png", mimeType: "image/png", buffer: bytes });
    await page.getByRole("button", { name: "Review captured page 1", exact: true }).waitFor();
    await page.getByRole("button", { name: "Read invoice", exact: true }).click();
    await expect.poll(() => Boolean(reserved), { timeout: 30000 }).toBe(true);
    await expect(page.locator('[data-figma-node="2387:1405"]')).toBeVisible();
    await expect(page.getByRole("button", { name: "Reading invoice…", exact: true })).toBeDisabled();
    await page.screenshot({ path: out + "/node-2387-1405-390.png" });
    release();
    await page.getByRole("heading", { name: "Invoice reading paused", exact: true }).waitFor();
    await page.screenshot({ path: out + "/node-2387-1557-390.png" });
    await expect.poll(() => responseLostAfterVerification, { timeout: 30000 }).toBe(true);
    const assetId = reserved.sessions[0].id;
    // The interrupted resume and background file transfer can finish in either
    // order. Require the real private source to become readable before leaving.
    await expect.poll(async () => (await context.request.get(`${base}/api/capture/assets/${assetId}`)).ok(), { timeout: 30000 }).toBe(true);
    const original = await context.request.get(`${base}/api/capture/assets/${assetId}`); assert(original.ok());
    assert.deepEqual(await original.body(), bytes, "Network interruption never replaces the retained supplier source bytes");
    await page.getByRole("button", { name: "Enter manually", exact: true }).click();
    await expect(page.getByText("Saved supplier invoice retained with this draft.", { exact: true })).toBeVisible();
    await page.getByLabel("Invoice date", { exact: true }).fill("");
    await expect(page.getByRole("button", { name: "Add invoice item", exact: true })).toBeDisabled();
    await expect(page.getByText("Draft", { exact: true })).toHaveCount(0);
    await page.screenshot({ path: out + "/node-2387-1838-390.png" });
    await page.reload();
    await expect(page.getByText("Saved supplier invoice retained with this draft.", { exact: true })).toBeVisible();
    assert(new URL(page.url()).searchParams.get("draft") === draft);
    const anonymous = await browser.newContext();
    const denied = await anonymous.request.get(`${base}/api/capture/assets/${assetId}`); assert([401,403,404].includes(denied.status())); await anonymous.close();
    assert.deepEqual(businessPosts, []);
    await writeFile(out + "/result.json", JSON.stringify({ result: "PASS", draft, asset: assetId, retainedOriginalSha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length, originalRetainedAfterTransportLoss: true, manualContinuationAndReload: true, anonymousSourceRefused: true, noBusinessPosts: true, physicalCameraVerified: false, hostedOcrVerified: false, injection: "Actual ingestion reservation response delayed, unchanged; subsequent ingestion-start request aborted as a network fault" }, null, 2));
    console.log("PASS actual local capture recovery: real private source bytes survive interrupted reading, manual continuation and same-draft reload; no business posts.");
  } finally { release(); await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
