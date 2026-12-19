import { purchaseLocalOrigin } from "./purchase-local-target.mjs";
/** Actual local Auth/API/private Storage. Only network delay/loss is injected. */
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { join, resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
const base = purchaseLocalOrigin(), out = process.env.PURCHASE_CAPTURE_OUTPUT || "/private/tmp/threadflo-purchase-final-completion/actual-capture";
async function main() {
  await mkdir(out, { recursive: true });
  const bytes = await readFile("public/design-review-assets/supplier-page-1.png");
  const videoPath = resolve(out, "fixture-invoice.y4m");
  const width = 640, height = 880;
  const monochrome = await sharp(bytes).flatten({background:"white"}).resize(width, height, {fit:"contain", background:"white"}).greyscale().raw().toBuffer();
  const luma = Buffer.from(monochrome.map(value => Math.round(16 + (219 * value) / 255)));
  await writeFile(videoPath, Buffer.concat([
    Buffer.from(`YUV4MPEG2 W${width} H${height} F10:1 Ip A1:1 C420jpeg\nFRAME\n`),
    luma, Buffer.alloc(width * height / 2, 128),
  ]));
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: [
    "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-video-capture=" + videoPath,
  ] });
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
    const draft = randomUUID();
    let reserved: any;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/vision/documents/reserve", async route => {
      const body = route.request().postDataJSON(); assert.equal(body.target.targetId, draft); assert.equal(body.target.mode, "invoice");
      const response = await route.fetch({timeout:120000}); assert(response.ok()); reserved = await response.json(); await gate; await route.fulfill({ response });
    });
    // This is an explicit transport failure after retaining/uploading original
    // bytes. It is not a simulated successful OCR/provider response.
    await page.route("**/api/capture/invoices/start", route => route.abort("internetdisconnected"));
    let responseLostAfterVerification = false;
    await page.route("**/api/vision/ingestions/*", async route => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch({timeout:120000});
      if (!response.ok()) return route.fulfill({ response });
      responseLostAfterVerification = true;
      return route.abort("internetdisconnected");
    });
    const businessPosts: string[] = [];
    page.on("request", request => { if (request.method() === "POST" && /\/(share-post|receiving|return-batch|adjustments|supplier-credit)$/.test(new URL(request.url()).pathname)) businessPosts.push(new URL(request.url()).pathname); });
    await context.addInitScript(() => localStorage.setItem("threadflo:invoice-scan-auto", "manual"));
    const cameraDraft = randomUUID();
    await page.goto(`${base}/purchase/purchase-entry?draft=${cameraDraft}&source=photo`);
    const scanner = page.locator(".purchase-invoice-camera");
    const shutter = scanner.getByRole("button", {name:"Capture invoice page"});
    const read = scanner.getByRole("button", {name:"Read invoice", exact:true});
    await expect(shutter).toBeEnabled({timeout:90000});
    await expect(read).toBeDisabled();
    await expect(scanner.getByText("0 pages captured",{exact:true})).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const shot = (node:string) => page.screenshot({path:join(out, node.replace(":","-") + ".png"), animations:"disabled"});
    await shot("2873:90094");
    await scanner.getByRole("button", {name:"Upload",exact:true}).click();
    const chooser = page.getByRole("dialog", {name:"Choose invoice file"});
    for (const [label, accept] of [["Photo library","image/jpeg,image/png,image/webp"], ["Browse files · PDF","application/pdf"]]) {
      await expect(chooser.getByRole("button",{name:label, exact:true})).toBeEnabled();
      if (label === "Photo library") {
        await shot("2873:90579");
        await chooser.screenshot({path:join(out,"upload-chooser.png"),animations:"disabled"});
      }
      const pick = page.waitForEvent("filechooser");
      await chooser.getByRole("button",{name:label, exact:true}).click();
      const selected = await pick;
      assert.equal(await selected.element().getAttribute("accept"),accept);
      assert.equal(selected.isMultiple(), label === "Photo library");
      await selected.setFiles([]);
      await scanner.getByRole("button",{name:"Upload",exact:true}).click();
    }
    await chooser.getByRole("button",{name:"Cancel",exact:true}).click();
    await expect(read).toBeDisabled();
    // Interrupt this draft's first page retention, then use the real outbox for retry.
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function(value, ...options) {
        if (this.transaction.db.name === "threadflo-purchase-photos-v1" && this.name === "photos" && value?.invoiceScan?.role === "page") {
          IDBObjectStore.prototype.put = put;
          throw new DOMException("Test device storage is full.", "QuotaExceededError");
        }
        return put.call(this, value, ...options);
      };
    });
    await shutter.click();
    await expect(scanner.getByText("Page not saved · retry before reading",{exact:true})).toBeVisible();
    await expect(scanner.getByAltText("Unsaved original invoice photo")).toBeVisible();
    await expect(shutter).toBeDisabled();
    await shot("2873:90611");
    await scanner.getByRole("button",{name:"Retry saving",exact:true}).click();
    await expect(scanner.getByText("1 page captured",{exact:true})).toBeVisible();
    await expect(read).toBeEnabled();
    await shot("2873:90164");
    await page.reload();
    await expect(scanner.getByText("1 page captured",{exact:true})).toBeVisible({timeout:90000});
    await scanner.getByRole("button",{name:"Remove",exact:true}).click();
    await expect(scanner.getByText("0 pages captured",{exact:true})).toBeVisible();
    await expect(read).toBeDisabled();
    assert.deepEqual(businessPosts, []);
    await page.goto(`${base}/purchase/purchase-entry?draft=${draft}&source=photo`);
    await page.getByRole("heading", { name: /Scan invoice|Camera unavailable/ }).waitFor();
    await page.getByLabel("Invoice document file", { exact: true }).setInputFiles({ name: "existing-repository-supplier-page-1.png", mimeType: "image/png", buffer: bytes });
    await page.getByRole("button", { name: "Review captured page 1", exact: true }).waitFor();
    await page.getByRole("button", { name: "Read invoice", exact: true }).click();
    await expect.poll(() => Boolean(reserved), { timeout: 30000 }).toBe(true);
    await expect(page.locator('[data-figma-node="2387:1405"]')).toBeVisible();
    await expect(page.getByRole("button", { name: "Reading invoice…", exact: true })).toBeDisabled();
    const readingDetails = page.getByLabel("Invoice reading details", { exact: true });
    await expect(readingDetails).toContainText("1 page captured");
    await readingDetails.click();
    await expect(page.locator(".purchase-reading-guidance p")).toBeVisible();
    await readingDetails.click();
    await shot("2873:90452");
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
    await expect(page.getByRole("button", { name: "View saved supplier invoice", exact: true })).toBeVisible();
    await page.getByLabel("Invoice date", { exact: true }).fill("");
    await expect(page.getByRole("button", { name: "Add invoice item", exact: true })).toBeDisabled();
    await expect(page.getByText("Draft", { exact: true })).toHaveCount(0);
    await page.screenshot({ path: out + "/node-2387-1838-390.png" });
    await page.reload();
    await expect(page.getByRole("button", { name: "View saved supplier invoice", exact: true })).toBeVisible();
    await page.getByRole("button",{name:"View saved supplier invoice"}).click();
    const viewer = page.getByRole("dialog",{name:"Original supplier invoice",exact:true});
    const scannedPage = viewer.getByRole("img",{name:"Original invoice page 1",exact:true});
    await expect.poll(() => scannedPage.evaluate(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0)).toBe(true);
    await viewer.getByRole("button",{name:"Back to purchase",exact:true}).last().click();
    assert(new URL(page.url()).searchParams.get("draft") === draft);
    const anonymous = await browser.newContext();
    const denied = await anonymous.request.get(`${base}/api/capture/assets/${assetId}`); assert([401,403,404].includes(denied.status())); await anonymous.close();
    assert.deepEqual(businessPosts, []);
    await writeFile(out + "/result.json", JSON.stringify({ result: "PASS", draft, asset: assetId, retainedOriginalSha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length, originalRetainedAfterTransportLoss: true, manualContinuationAndReload: true, anonymousSourceRefused: true, noBusinessPosts: true, virtualCamera: true, simulatedSingleDeviceStorageFailure: true, physicalCameraVerified: false, hostedOcrVerified: false, injection: "Actual ingestion reservation response delayed, unchanged; subsequent ingestion-start request aborted as a network fault" }, null, 2));
    console.log("PASS local authenticated camera and capture recovery. A virtual invoice feed reached the empty scanner, upload choices and unsaved-page recovery. The real outbox retried, survived reload and removed the page. Private source bytes survived interrupted reading and manual continuation without a business post.");
  } finally { release(); await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
