import { purchaseLocalOrigin, purchaseLocalStatus } from "./purchase-local-target.mjs";
/** Actual browser/API/local Auth/Postgres acceptance of the 20/16/+4 boundary. */
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium, expect as baseExpect, type Page } from "@playwright/test";
import { Client } from "pg";
import { createClient } from "@supabase/supabase-js";
import { productLabelV1 } from "../lib/bridge/labels";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";

const expect = baseExpect.configure({ timeout: 30000 });
const base = purchaseLocalOrigin();
const out = process.env.PURCHASE_TWENTY_OUTPUT || "/private/tmp/threadflo-purchase-final-completion/actual-twenty";
async function main() {
  const local = purchaseLocalStatus();
  await mkdir(out, { recursive: true });
  const db = new Client({ connectionString: local.DB_URL }); await db.connect();
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  let activePage: Page | undefined;
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    const page = await context.newPage(); activePage = page; page.setDefaultTimeout(30000); page.setDefaultNavigationTimeout(120000);
    const pageErrors: string[] = [], consoleErrors: string[] = [], failedUiResponses: { path: string; status: number; documentId?: string }[] = [], expectedRefusalDrafts: string[] = [], expectedConsoleIndexes = new Set<number>();
    page.on("pageerror", error => pageErrors.push(error.message));
    page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
    page.on("response", response => { if (response.status() >= 400) { let documentId: string | undefined; try { documentId = response.request().postDataJSON()?.document?.id; } catch {} failedUiResponses.push({ path: new URL(response.url()).pathname, status: response.status(), documentId }); } });
    const { installPurchaseEvidence } = createRequire(import.meta.url)("./purchase-browser-evidence.cjs");
    installPurchaseEvidence(page, { out, fixtureIdentity: "Actual isolated local browser/Auth/API/Postgres with fictional 20-piece invoice; no API substitutions" });
    await page.route("**/*", route => ["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) || /^(data|blob):/.test(route.request().url()) ? route.continue() : route.abort("blockedbyclient"));
    await page.goto(base + "/login"); await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Show password", exact: true }).click();
    await page.getByRole("textbox", { name: "Email", exact: true }).fill("owner@purchase.threadflo.test");
    await page.getByLabel("Password", { exact: false }).first().fill("LocalPurchaseReview-2026!");
    const dismiss = page.getByRole("button", { name: "Dismiss install prompt" }); if (await dismiss.isVisible()) await dismiss.click();
    await page.getByRole("button", { name: "Log in", exact: true }).click(); await page.waitForURL(url => !url.pathname.startsWith("/login"));
    async function json(response: any) { const body = await response.json(); assert(response.ok(), `${response.status()}: ${JSON.stringify(body)}`); return body; }
    const get = (path: string) => context.request.get(base + path).then(json);
    const post = (path: string, data: unknown) => context.request.post(base + path, { data }).then(json);
    const me = (await get("/api/auth/me")).user, boot = await get("/api/workspace/bootstrap");
    assert.equal(me.businessName, "Local Purchase Review · Fictional");
    async function inspectPhotos() {
      await page.getByRole("button", { name: /^Share purchase files$/ }).click();
      const originalFiles = page.getByRole("dialog", { name: "Share purchase", exact: true });
      await expect(originalFiles.getByRole("checkbox")).toHaveCount(6);
      await expect(originalFiles.getByRole("button", { name: "Share selected files", exact: true })).toBeEnabled();
      await page.screenshot({ path: `${out}/node-2387-7486-390.png` });
      const photoRows = originalFiles.locator(".purchase-share-file").filter({ hasText: /Saved (item|variant) photo/ });
      await expect(photoRows).toHaveCount(3);
      // Files are ordered line M, line Kids, then optional variant L.
      for (const [index, node] of [[0, "2389-7012"], [2, "2389-7024"], [1, "2389-7036"]] as const) {
        const checkbox = photoRows.nth(index).getByRole("checkbox"); await checkbox.uncheck(); await expect(checkbox).not.toBeChecked(); await checkbox.check();
        await photoRows.nth(index).getByRole("button", { name: "Preview", exact: true }).click();
        const preview = page.getByRole("dialog", { name: "Photo to share", exact: true });
        await expect(preview.locator("img")).toBeVisible();
        await expect.poll(() => preview.locator("img").evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
        const image = preview.locator("img");
        const labelled = await image.evaluate(async (img: HTMLImageElement) => {
          await img.decode();
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 310;
          const ctx = canvas.getContext("2d")!;
          ctx.drawImage(img, 0, 0, 310, 310);
          const pixels = ctx.getImageData(0, 270, 310, 26).data;
          let white = 0, ink = 0;
          for (let i = 0; i < pixels.length; i += 4) {
            if (Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) > 245) white++;
            if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) < 130) ink++;
          }
          return { square: img.naturalWidth === img.naturalHeight, white, ink };
        });
        assert(labelled.square && labelled.white > 4000 && labelled.ink > 10, "Saved JPEG has the business code printed on its white caption");
        await page.screenshot({ path: `${out}/node-${node}-390.png` });
        await preview.getByRole("button", { name: "Close preview", exact: true }).click();
        await expect(originalFiles).toBeVisible();
      }
      await originalFiles.getByRole("button", { name: "Done", exact: true }).click();
    }
    const savedFinancialRecord = process.env.PURCHASE_REVIEW_FINANCIAL_RECORD;
    if (savedFinancialRecord) {
      const { checkSavedFinancial } = createRequire(import.meta.url)("./integration/v3-purchase-saved-financial.cjs");
      await checkSavedFinancial({page, context, db, base, get, out, purchase:savedFinancialRecord});
      return;
    }
    const savedPhotoRecord = process.env.PURCHASE_REVIEW_PHOTO_RECORD;
    if (savedPhotoRecord) {
      assert.match(savedPhotoRecord, /^[0-9a-f-]{36}$/i);
      await page.goto(base + "/r/" + savedPhotoRecord);
      const snapshot = async () => (await db.query("select id, barcode, status, quantity, cost_price from inventory_units where metadata->>'purchaseId'=$1 order by id", [savedPhotoRecord])).rows;
      const before = await snapshot();
      assert(before.length > 0, "The saved test purchase has real stock");
      await inspectPhotos();
      assert.deepEqual(await snapshot(), before);
      assert.deepEqual(pageErrors, []);
      console.log("PASS three labelled photo exports, full file selection, return to the original purchase and unchanged stock.");
      return;
    }
    const entity = boot.activeEntityId || boot.entities[0].id;
    const location = boot.locations.find((row: any) => row.company_entity_id === entity).id;
    const suppliers = await db.query("select id,name from external_parties where business_group_id=$1 and name='Example Textiles · Fictional'", [me.businessId]);
    assert.equal(suppliers.rowCount, 1, "Use only the established fictional local supplier");
    const supplier = suppliers.rows[0];
    const token = randomUUID().slice(0, 8);
    let draft: VoucherDocument = {
      id: randomUUID(), form: "pe", conf: {}, history: [],
      h: { item_identity_version: 3, purchase_receiving_version: 1, company_entity_id: entity, godown: location, party: supplier.id, supplier_name: supplier.name, purchase_supplier_state: "matched", bill_no: `TWENTY-${token}`, date: "2026-11-24", purchase_manual_entry: true, physical_receipt_confirmed: false, tax_treatment: "cgst_sgst", reverse: false },
      lines: [
        { id: randomUUID(), pid: "", name: "Cotton kurta", code: "", supplierCode: `CK20-${token}`, ocrUnresolved: "Verify printed HSN before confirming", category: "kurta", qty: 12, receivedQty: 12, unit: "pcs", rate: 500, gst: 5, hsn: "6206", receiptPartitions: JSON.stringify([{ id: "navy-m", colour: "Navy", size: "M", quantity: 8, location }, { id: "navy-l", colour: "Navy", size: "L", quantity: 4, location }]) },
        { id: randomUUID(), pid: "", name: "Kids shirt", code: "", supplierCode: `KS20-${token}`, category: "shirt", qty: 8, receivedQty: 8, unit: "pcs", rate: 350, gst: 5, hsn: "6205", receiptPartitions: JSON.stringify([{ id: "white-6y", colour: "White", size: "6Y", quantity: 8, location }]) },
      ],
    };
    draft = (await post("/api/purchase-invoices/identity", { document: draft })).document;
    assert(draft.lines.every(line => line.code), "Actual identity service supplies the configured business codes");
    // Retain the two existing repository supplier-document fixtures verbatim.
    // No document or OCR result is created to imitate a Figma illustration.
    const storage = createClient(local.API_URL, local.ANON_KEY, { auth: { persistSession: false } });
    const originalSources: { id: string; url: string; mime: string; sha256: string; bytes: number }[] = [];
    for (const filename of ["supplier-page-1.png", "supplier-page-2.png"]) {
      const bytes = await readFile(`public/design-review-assets/${filename}`);
      const reserved = await post("/api/capture/assets", { entity, mode: "invoice", targetType: "draft", targetId: draft.id, size: bytes.length, mime: "image/png", method: "upload" });
      const uploaded = await storage.storage.from(reserved.bucket).uploadToSignedUrl(reserved.path, reserved.token, bytes, { contentType: "image/png", upsert: false });
      assert.equal(uploaded.error, null, "Private local source upload succeeds");
      const finalized = await post(`/api/capture/assets/${reserved.id}`, {});
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      assert.equal(finalized.status, "stored"); assert.equal(finalized.metadata.original.sha256, sha256);
      const url = `/api/capture/assets/${reserved.id}`;
      const downloaded = await context.request.get(base + url); assert(downloaded.ok());
      assert.deepEqual(await downloaded.body(), bytes, "The original supplier fixture bytes are retained exactly");
      originalSources.push({ id: reserved.id, url, mime: "image/png", sha256, bytes: bytes.length });
    }
    draft.source = "photo"; draft.sourceUrl = originalSources[0].url; draft.sourceTotal = 9240;
    draft.h.capture_pages = JSON.stringify(originalSources.map(({ id, url, mime }) => ({ id, url, mime })));
    const key = `threadflo:draft:v1:${me.businessId}:${me.id}:${entity}:pe:${draft.id}`;
    await json(await context.request.put(base + "/api/visual-decomposition/draft", { data: { key, businessId: me.businessId, savedAt: Date.now(), doc: draft } }));
    // Existing repository garment photography is deterministic fixture input,
    // not an invented photograph of the fictional purchased stock or camera evidence.
    const garmentFixtures: { node: string; asset: string; originalSha256: string; fixture: string }[] = [];
    for (const [lineIndex, size, node, fixture] of [[0, "M", "2389:7012", "public/visual-decomposition/kurta_front.png"], [0, "L", "2389:7024", "public/visual-decomposition/garment_patchwork.jpg"], [1, "6Y", "2389:7036", "public/marketing/products/p1.jpg"]] as const) {
      const line = draft.lines[lineIndex], bytes = await readFile(fixture), mime = fixture.endsWith("png") ? "image/png" : "image/jpeg", operationId = randomUUID();
      const reserved = await post("/api/capture/assets", { entity, mode: "product", targetType: "draft", targetId: draft.id, lineId: line.id, size: bytes.length, mime, method: "upload" });
      const uploaded = await storage.storage.from(reserved.bucket).uploadToSignedUrl(reserved.path, reserved.token, bytes, { contentType: mime, upsert: false });
      assert.equal(uploaded.error, null);
      const finalized = await post(`/api/capture/assets/${reserved.id}/finalize`, { operationId, role: "overview", makeMain: lineIndex === 1 || size === "M" });
      assert.equal(finalized.status, "attached");
      const url = `/api/capture/assets/${reserved.id}`;
      assert.deepEqual(await (await context.request.get(base + url)).body(), bytes, "Private garment original bytes are unchanged");
      const parts = JSON.parse(String(line.receiptPartitions));
      const part = parts.find((part: any) => part.size === size); assert(part);
      part.photo = url; part.photoUploadId = operationId;
      line.receiptPartitions = JSON.stringify(parts);
      if (!line.photo) Object.assign(line, { photo: url, photoUploadId: operationId, visualImageId: reserved.id, clothingProfileId: finalized.profileId, visualUploadStatus: "stored" });
      garmentFixtures.push({ node, asset: reserved.id, originalSha256: createHash("sha256").update(bytes).digest("hex"), fixture });
      await json(await context.request.put(base + "/api/visual-decomposition/draft", { data: { key, businessId: me.businessId, savedAt: Date.now(), doc: draft } }));
    }
    await writeFile(`${out}/garment-fixture-provenance.json`, JSON.stringify({ boundary: "Pre-existing repository photographs reused solely for fictional local acceptance; no target-device camera, actual goods authenticity or provider analysis claim", sources: garmentFixtures }, null, 2));
    await page.goto(`${base}/purchase/purchase-entry?draft=${draft.id}`);
    const reviewHeading = page.getByRole("heading", {name:"Review purchase", exact:true});
    const retryDraft = page.getByRole("button", {name:"Retry opening purchase", exact:true});
    await reviewHeading.or(retryDraft).first().waitFor();
    if (await retryDraft.isVisible()) await retryDraft.click();
    await expect(reviewHeading).toBeVisible();
    // This uncertainty is a labelled fixture input, not a substituted OCR result.
    const beforeTaxConfirmation = (await db.query("select (select count(*) from inventory_units) stock,(select count(*) from accounting_transactions) ledger")).rows[0];
    await expect(page.getByRole("button", { name: "Review purchase entry", exact: true })).toBeDisabled();
    await page.locator(".purchase-review-attention").getByRole("button").click();
    await expect(page.getByLabel("Cotton kurta HSN", { exact: true })).toHaveValue("6206");
    assert((await get(`/api/visual-decomposition/draft?key=${encodeURIComponent(key)}`)).doc.lines[0].ocrUnresolved);
    await page.getByRole("button", { name: "Confirm item details", exact: true }).click();
    await expect.poll(async () => Boolean((await get(`/api/visual-decomposition/draft?key=${encodeURIComponent(key)}`)).doc.lines[0].ocrUnresolved)).toBe(false);
    assert.deepEqual((await db.query("select (select count(*) from inventory_units) stock,(select count(*) from accounting_transactions) ledger")).rows[0], beforeTaxConfirmation, "Explicit tax confirmation alone creates no stock or ledger transaction");
    await page.locator(".purchase-receiving-action").click();
    await page.getByLabel("Received Cotton kurta", { exact: true }).fill("8");
    await page.getByLabel("Cotton kurta Navy L quantity at location 1", { exact: true }).fill("0");
    await expect(page.locator(".purchase-receiving-summary")).toHaveText("16 received · 4 pending");
    await page.getByRole("button", { name: "Done allocating Cotton kurta at location 1", exact: true }).click();
    await expect(page.getByRole("button", { name: "Edit Cotton kurta variant allocations at location 1", exact: true })).toHaveAttribute("aria-expanded", "false");
    await page.screenshot({ path: `${out}/node-2387-4286-390.png` });
    await page.getByRole("dialog", {name:"Received items", exact:true}).getByRole("button", { name: "Done", exact: true }).click();
    await page.screenshot({ path: `${out}/node-2387-4304-390.png` });
    await page.getByRole("button", { name: "Review purchase entry", exact: true }).click();
    const preview = page.getByRole("dialog", { name: "Purchase entry preview", exact: true });
    await expect(preview.locator(".purchase-summary-total strong")).toContainText("9,240");
    await preview.getByRole("button", { name: "View purchase document", exact: true }).click();
    await expect(preview.locator(".pi-net strong")).toContainText("9,240");
    await page.screenshot({ path: `${out}/node-2387-3283-390.png` });
    await preview.getByRole("button", { name: "Back to summary", exact: true }).click();
    const submitted = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/purchase-invoices/share-post");
    await preview.getByRole("button", { name: "Confirm purchase", exact: true }).click();
    const initialResponse = await submitted, recorded = await json(initialResponse), postIntent = initialResponse.request().postDataJSON();
    const purchase = recorded.purchaseId; assert(purchase);
    await page.getByRole("heading", { name: "Purchase recorded", exact: true }).waitFor();
    const invoice = async () => (await db.query("select id,total,created_by from purchase_entries where id=$1", [purchase])).rows[0];
    const pieces = async () => (await db.query("select id,barcode,cost_price,status,quantity,metadata from inventory_units where metadata->>'purchaseId'=$1 order by id", [purchase])).rows;
    const accountingCount = async () => Number((await db.query("select count(*) as count from accounting_transactions where related_entity_type='purchase_entry' and related_entity_id=$1", [purchase])).rows[0].count);
    assert.equal(Number((await invoice()).total), 9240); assert.equal((await invoice()).created_by, me.id);
    const firstSixteen = await pieces(); assert.equal(firstSixteen.length, 16); assert.equal(await accountingCount(), 1);
    assert.equal(firstSixteen.filter(row => row.metadata.pieceSize === "L").length, 0, "The four unreceived L pieces are not fabricated");
    assert.equal((await post("/api/purchase-invoices/share-post", postIntent)).purchaseId, purchase);
    assert.deepEqual(await pieces(), firstSixteen, "Exact confirmation replay creates no stock or new barcodes");
    await page.screenshot({ path: `${out}/node-2387-4689-390.png` });
    await page.goto(`${base}/r/${purchase}`); await page.getByRole("heading", { name: "Purchase recorded", exact: true }).waitFor();
    const labelDevice = randomUUID(), labelPrinter = randomUUID();
    await db.query("insert into bridge_devices(id,business_id,location_id,name,os,secret_hash)values($1,$2,$3,'Fictional offline 20-piece device','macos',$4)", [labelDevice, me.businessId, location, randomUUID()]);
    await db.query("insert into printers(id,business_id,location_id,device_id,system_name,display_name,purpose,language,status)values($1,$2,$3,$4,$5,'Fictional offline 20-piece queue','labels','tspl','offline')", [labelPrinter, me.businessId, location, labelDevice, `LOCAL-NOT-A-PRINTER-${randomUUID()}`]);
    await page.getByRole("button", { name: "Print labels Choose ›", exact: true }).click();
    const partialLabels = page.getByRole("dialog", { name: "Print labels", exact: true });
    await expect(partialLabels.getByRole("heading", { name: "16 received pieces" })).toBeVisible();
    await expect(partialLabels.getByText("4 pending pieces will be labelled when received.")).toBeVisible();
    await expect(partialLabels.locator(".purchase-label-article summary strong")).toHaveText([`CK20-${token}`, `KS20-${token}`]);
    await partialLabels.getByRole("combobox", {name: "Printer / size"}).selectOption(`${labelPrinter}:100x50`);
    await expect(partialLabels.getByRole("button", {name: "Print 16 labels", exact:true})).toBeEnabled();
    await page.screenshot({path: `${out}/2947-26823.png`});
    await partialLabels.getByRole("button", {name: "Print later", exact:true}).click();
    assert.equal((await db.query("select count(*) from print_jobs where entity_id=$1", [purchase])).rows[0].count, "0", "Deferring a partial receipt creates no print job");
    await page.getByRole("button", { name: /^Received items/ }).click();
    await expect(page.getByLabel("Received Cotton kurta", { exact: true })).toHaveValue("8");
    await page.screenshot({ path: `${out}/node-2387-4671-390.png` });
    await page.screenshot({ path: `${out}/node-2387-4671-390.png` });
    await page.getByLabel("Received Cotton kurta", { exact: true }).fill("12");
    await expect(page.getByLabel("Cotton kurta Navy L quantity at location 1", { exact: true })).toBeVisible();
    await page.getByLabel("Cotton kurta Navy L quantity at location 1", { exact: true }).fill("4");
    await page.getByLabel("Cotton kurta  quantity at location 1", { exact: true }).fill("0");
    await page.screenshot({ path: `${out}/node-2387-4680-390.png` });
    await page.screenshot({ path: `${out}/node-2387-4680-390.png` });
    const receiving = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/purchase-invoices/receiving");
    await page.getByRole("button", { name: "Save received", exact: true }).click();
    const receiveResponse = await receiving, receiveResult = await json(receiveResponse), receiveIntent = receiveResponse.request().postDataJSON();
    assert.equal(receiveResult.purchaseId, purchase);
    await expect(page.getByRole("dialog", { name: "Received items", exact: true })).toHaveCount(0);
    const twenty = await pieces(); assert.equal(twenty.length, 20); assert.equal(twenty.filter(row => row.metadata.pieceSize === "L").length, 4);
    assert.deepEqual(twenty.filter(row => firstSixteen.some(original => original.id === row.id)), firstSixteen, "Earlier stock identities, costs and metadata remain immutable");
    assert.equal(new Set(twenty.map(row => row.barcode)).size, 20); assert(twenty.every(row => row.barcode));
    assert.equal(await accountingCount(), 1); assert.equal(Number((await invoice()).total), 9240);
    assert.deepEqual(await post("/api/purchase-invoices/receiving", receiveIntent), receiveResult);
    assert.deepEqual(await pieces(), twenty, "Exact receipt replay creates neither pieces nor replacement barcodes");
    await expect(page.getByRole("button", { name: /^Received items/ })).toContainText("20 of 20 pcs received");
    await page.screenshot({ path: `${out}/node-2387-4739-390.png` });
    await page.reload(); await page.getByRole("heading", { name: "Purchase recorded", exact: true }).waitFor();
    await expect(page.getByRole("button", { name: /^Received items/ })).toContainText("20");
    assert.equal(new URL(page.url()).pathname, `/r/${purchase}`);
    await page.screenshot({ path: `${out}/node-2387-7291-390.png` });
    await page.getByRole("button", { name: /^Original supplier invoice/ }).click();
    const original = page.getByRole("dialog", { name: "Original supplier invoice", exact: true });
    await expect(original.getByRole("img", { name: "Original invoice page 1", exact: true })).toHaveAttribute("src", originalSources[0].url);
    await expect.poll(() => original.getByRole("img", { name: "Original invoice page 1", exact: true }).evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    await expect(original.getByText("Page 1 of 2", { exact: true })).toBeVisible();
    await page.screenshot({ path: `${out}/node-2387-8161-390.png` });
    await original.getByRole("button", { name: "Next invoice page", exact: true }).click();
    await expect(original.getByRole("img", { name: "Original invoice page 2", exact: true })).toHaveAttribute("src", originalSources[1].url);
    await original.getByRole("button", { name: "Previous invoice page", exact: true }).click();
    await expect(original.getByRole("button", { name: "Previous invoice page", exact: true })).toBeDisabled();
    await original.getByRole("button", { name: "Zoom", exact: true }).click();
    await original.getByRole("button", { name: "Fit", exact: true }).click();
    await original.locator("footer").getByRole("button", { name: "Back to purchase", exact: true }).click();
    await expect(original).toHaveCount(0);
    await page.locator(".purchase-recorded-actions").getByRole("button", { name: "View ›", exact: true }).click();
    const originalEntry = page.getByRole("dialog", { name: "Purchase entry preview", exact: true });
    await expect(originalEntry.getByRole("button", { name: "Confirm purchase", exact: true })).toHaveCount(0);
    await page.screenshot({ path: `${out}/node-2387-7338-390.png` });
    await originalEntry.getByRole("button", { name: "Back to recorded purchase", exact: true }).click();
    const fullLabels = await get(`/api/retail/purchase-labels?purchase=${purchase}&receiptRevision=1&scope=all`);
    assert.equal(fullLabels.units.length,20);
    await page.getByRole("button", { name: "Print labels Choose ›", exact: true }).click();
    const fullLabelDialog = page.getByRole("dialog", { name: "Print labels", exact: true });
    await expect(fullLabelDialog.getByRole("heading", {name: "20 received pieces"})).toBeVisible();
    await expect(fullLabelDialog.getByText(/pending pieces will be labelled/)).toHaveCount(0);
    const fullRows = fullLabelDialog.locator(".purchase-label-article summary");
    await expect(fullRows.locator("strong")).toHaveText([`CK20-${token}`, `KS20-${token}`]);
    for (const row of await fullRows.all()) await row.click();
    await expect(fullLabelDialog.getByRole("textbox", { name: "Label quantity Cotton kurta Navy M", exact: true })).toHaveValue("8");
    await expect(fullLabelDialog.getByRole("textbox", { name: "Label quantity Cotton kurta Navy L", exact: true })).toHaveValue("4");
    await expect(fullLabelDialog.getByRole("textbox", { name: "Label quantity Kids shirt White 6Y", exact: true })).toHaveValue("8");
    for (const row of await fullRows.all()) await row.click();
    await fullLabelDialog.getByRole("combobox", { name: "Printer / size", exact: true }).selectOption(`${labelPrinter}:100x50`);
    await expect(fullRows.first()).toContainText("12 pieces · M 8, L 4");
    await page.screenshot({path: `${out}/2931-22752.png`});
    await page.screenshot({ path: `${out}/node-2387-7604-390.png` });
    await fullLabelDialog.getByRole("button", { name: "Print 20 labels", exact: true }).click();
    await page.getByRole("heading", { name: "Label preview", exact: true }).waitFor();
    await page.screenshot({ path: `${out}/node-2387-7640-390.png` });
    await page.getByRole("button", { name: "Back to label quantities", exact: true }).click();
    await page.getByRole("button", { name: "Back to purchase", exact: true }).click();
    assert.equal((await db.query("select count(*) from print_jobs where entity_id=$1",[purchase])).rows[0].count,"0","Preview creates no physical or queued print job");
    await page.getByRole("button", { name: /^History & linked records/ }).click();
    const initialHistory = page.getByRole("dialog", { name: "Purchase record", exact: true });
    await expect(initialHistory.locator(".purchase-record-line").first()).toContainText(`CK20-${token}`);
    await expect(initialHistory.locator(".purchase-record-line").first()).toContainText("12 pcs");
    await expect(initialHistory.locator(".purchase-record-line").last()).toContainText(`KS20-${token}`);
    await expect(initialHistory.locator(".purchase-record-line").last()).toContainText("8 pcs");
    await page.screenshot({ path: `${out}/node-2387-8218-390.png` });
    await initialHistory.locator(".tf-primary-action-bar").getByRole("button", { name: "Done", exact: true }).click();
    const shareStockBefore = await pieces(), shareAccountingBefore = await accountingCount();
    await inspectPhotos();
    assert.deepEqual(await pieces(), shareStockBefore, "Photo selection and preview preserve permanent stock");
    assert.equal(await accountingCount(), shareAccountingBefore, "Photo selection and preview preserve the purchase ledger");
    // The same actual Purchase now records a return and a retained-unit correction.
    await page.getByRole("link", { name: /^Return or adjust/ }).click();
    await page.getByRole("heading", { name: "Return or adjust", exact: true }).waitFor();
    await page.screenshot({ path: `${out}/node-2387-9266-390.png` });
    await page.getByRole("button", { name: "Choose items & quantities", exact: true }).click();
    await page.getByRole("button", { name: "Scan invoice item", exact: true }).click();
    const scan = page.getByRole("dialog", { name: "Scan return item", exact: true });
    await expect(scan.getByRole("button", { name: "Use matched item", exact: true })).toBeDisabled();
    await scan.getByText("Enter a barcode manually", { exact: true }).click();
    await scan.getByLabel("Return item barcode", { exact: true }).fill(firstSixteen.find(row => row.metadata.pieceSize === "M").barcode);
    await scan.getByRole("button", { name: "Find item", exact: true }).click();
    await expect(scan.getByRole("button", { name: "Use matched item", exact: true })).toBeEnabled();
    await expect(page.getByLabel("Return Cotton kurta Navy M", { exact: true })).toHaveCount(0);
    await scan.getByRole("button", { name: "Use matched item", exact: true }).click();
    await expect(scan).toHaveCount(0);
    await page.getByLabel("Return Cotton kurta Navy M", { exact: true }).fill("2");
    await page.getByRole("button", { name: "Review return", exact: true }).click();
    await expect(page.locator(".purchase-return-review-total")).toContainText("2 pieces");
    await expect(page.getByRole("button", { name: "Confirm return", exact: true })).toBeEnabled();
    await page.screenshot({ path: `${out}/node-2387-9714-390.png` });
    const returning = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/purchase-invoices/return-batch");
    await page.getByRole("button", { name: "Confirm return", exact: true }).click();
    const returnResponse = await returning, returnResult = await json(returnResponse), returnIntent = returnResponse.request().postDataJSON();
    const documentDialog=page.getByRole("dialog",{name:"Return document"});
    await expect(documentDialog.locator('canvas[aria-label="Purchase return PDF page 1"]')).toBeVisible({timeout:60000});
    await page.screenshot({ path: `${out}/return-document-two.png` });
    await documentDialog.getByRole("button",{name:"Done",exact:true}).click();
    await page.getByRole("heading", { name: "Purchase return recorded", exact: true }).waitFor();
    assert.equal(returnResult.id, returnIntent.id);
    assert.equal(returnIntent.lines.reduce((sum: number, line: any) => sum + line.credit, 0), 1050);
    assert.equal(Number((await db.query("select sum(total_amount) as total from purchase_returns where purchase_entry_id=$1 and status='posted'", [purchase])).rows[0].total), 1050);
    assert.deepEqual(await post("/api/purchase-invoices/return-batch", returnIntent), returnResult);
    const afterReturn = await pieces();
    assert.equal(afterReturn.length, 20, "Returns retain permanent piece identities");
    assert.equal(afterReturn.filter(row => row.status === "in_stock").reduce((sum, row) => sum + Number(row.quantity), 0), 18);
    assert.deepEqual(afterReturn.map(row => row.barcode).sort(), twenty.map(row => row.barcode).sort());
    assert.equal(Number((await invoice()).total), 9240);
    await page.screenshot({ path: `${out}/node-2387-9810-390.png` });
    await page.getByRole("button", { name: "Supplier credit note Awaiting", exact: true }).click();
    const creditForm = page.getByRole("dialog", { name: "Supplier credit note", exact: true });
    await creditForm.getByLabel("Credit note number", { exact: true }).fill(`LOCAL-FIXTURE-${token}`);
    // This pre-existing generated PDF is a byte-retention fixture, not a
    // representation of a genuine supplier credit document or acknowledgment.
    const evidenceBytes = await readFile("docs/implementation/evidence/purchase/runtime/purchase-entry-D01.pdf");
    await creditForm.locator('input[type="file"]').setInputFiles({ name: "existing-generated-document-fixture.pdf", mimeType: "application/pdf", buffer: evidenceBytes });
    await expect(creditForm.getByRole("button", { name: "Document attached · replace", exact: true })).toBeVisible();
    await page.screenshot({ path: `${out}/node-2387-10186-390.png` });
    const linking = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/purchase-invoices/supplier-credit");
    await creditForm.getByRole("button", { name: "Link credit note", exact: true }).click();
    const noteResponse = await linking, note = await json(noteResponse), noteIntent = noteResponse.request().postDataJSON();
    const replayedNote = await post("/api/purchase-invoices/supplier-credit", noteIntent);
    assert.equal(replayedNote.id, note.id); assert.equal(Number(replayedNote.amount), 1050);
    assert.equal(replayedNote.attachment_id, note.attachment_id);
    await page.getByRole("button", { name: "Supplier credit note Linked", exact: true }).waitFor();
    await page.screenshot({ path: `${out}/node-2387-10101-390.png` });
    await page.getByRole("button", { name: "Supplier credit note Linked", exact: true }).click();
    const noteView = page.getByRole("dialog", { name: "Supplier credit note", exact: true });
    await expect(noteView.getByLabel("Linked credit note number", { exact: true })).toHaveValue(`LOCAL-FIXTURE-${token}`);
    await expect(noteView.getByLabel("Linked credit note number", { exact: true })).not.toBeEditable();
    const fileLink = noteView.getByRole("link", { name: "View attached supplier document", exact: true });
    const linkedFile = await context.request.get(base + await fileLink.getAttribute("href")); assert(linkedFile.ok());
    assert.deepEqual(await linkedFile.body(), evidenceBytes);
    await page.screenshot({ path: `${out}/node-2387-10235-390.png` });
    await noteView.getByRole("button", { name: "Done", exact: true }).click();
    assert.deepEqual(await pieces(), afterReturn, "Documentary evidence never changes stock");
    assert.equal(Number((await invoice()).total), 9240); assert.equal(await accountingCount(), 1);
    const labelScope = await get(`/api/retail/purchase-labels?purchase=${purchase}&receiptRevision=1&scope=all`);
    assert.equal(labelScope.units.length, 18);
    assert.deepEqual(labelScope.units.map((row: any) => row.id).sort(), afterReturn.filter(row => row.status === "in_stock" && Number(row.quantity) > 0 && row.barcode === `UF-${row.id}`).map(row => row.id).sort());
    assert.equal((await get(`/api/retail/purchase-labels?purchase=${purchase}&receiptRevision=1`)).units.length, 4, "Legacy receipt-specific labels remain scoped to the later receipt");
    assert.equal((await get(`/api/retail/purchase-labels?purchase=${purchase}`)).units.length, 14);
    const allPrintIntent = { purchaseId: purchase, receiptRevision: 1, scope: "all", scopeVersion: labelScope.scopeVersion, requestId: randomUUID(), unitIds: labelScope.units.map((row: any) => row.id), printerId: labelPrinter, confirm: true, productLabelPaper: "100x50", expectedLayout: productLabelV1("100x50") };
    assert.equal((await context.request.post(base + "/api/retail/purchase-labels", { data: { ...allPrintIntent, scopeVersion: "0".repeat(64) } })).status(), 409, "Stale scope cannot queue labels");
    assert.equal((await context.request.post(base + "/api/retail/purchase-labels", { data: { ...allPrintIntent, unitIds: [randomUUID()] } })).status(), 409, "Foreign identities cannot queue labels");
    assert.equal((await db.query("select count(*) from print_jobs where entity_id=$1", [purchase])).rows[0].count, "0");
    await page.goto(`${base}/r/${purchase}`); await page.getByRole("heading", { name: "Purchase recorded", exact: true }).waitFor();
    await page.getByRole("button", { name: "Print labels Choose ›", exact: true }).click();
    const labels = page.getByRole("dialog", { name: "Print labels", exact: true });
    await expect(labels.getByRole("heading", {name: "18 available pieces"})).toBeVisible();
    await expect(labels.getByText(/pending pieces will be labelled/)).toHaveCount(0);
    const remainingRows = labels.locator(".purchase-label-article summary");
    await expect(remainingRows.locator("strong")).toHaveText([`CK20-${token}`, `KS20-${token}`]);
    for (const row of await remainingRows.all()) await row.click();
    await expect(labels.getByRole("textbox", { name: "Label quantity Cotton kurta Navy M", exact: true })).toHaveValue("6");
    await expect(labels.getByRole("textbox", { name: "Label quantity Cotton kurta Navy L", exact: true })).toHaveValue("4");
    await expect(labels.getByRole("textbox", { name: "Label quantity Kids shirt White 6Y", exact: true })).toHaveValue("8");
    for (const row of await remainingRows.all()) await row.click();
    await labels.getByRole("combobox", { name: "Printer / size", exact: true }).selectOption(`${labelPrinter}:100x50`);
    await page.screenshot({ path: `${out}/node-2387-7622-390.png` });
    await labels.getByRole("button", { name: "Print 18 labels", exact: true }).click();
    await page.getByRole("heading", { name: "Label preview", exact: true }).waitFor();
    await page.screenshot({ path: `${out}/node-2387-8480-390.png` });
    const printing = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/retail/purchase-labels");
    await page.getByRole("button", { name: "Print labels", exact: true }).click();
    const printResponse = await printing, printResult = await json(printResponse), actualPrintIntent = printResponse.request().postDataJSON();
    assert.equal(actualPrintIntent.scope, "all"); assert.equal(actualPrintIntent.scopeVersion, labelScope.scopeVersion);
    assert.equal(printResult.job.quantity, 18); assert.equal(printResult.job.status, "queued");
    assert.equal((await post("/api/retail/purchase-labels", actualPrintIntent)).job.id, printResult.job.id);
    assert.equal(new Set(printResult.job.payload.map((row: any) => row.fields.barcode)).size, 18);
    assert(printResult.job.payload.every((row: any) => row.copies === 1 && labelScope.units.some((unit: any) => unit.barcode === row.fields.barcode)));
    assert.equal((await db.query("select count(*) from print_jobs where entity_id=$1", [purchase])).rows[0].count, "1");
    await page.getByText("Labels queued", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Done", exact: true }).click();
    assert.deepEqual(await pieces(), afterReturn); assert.equal(await accountingCount(), 1);
    assert.equal(Number((await invoice()).total), 9240);
    await page.goto(`${base}/purchase/purchase-returns?purchase=${purchase}&mode=correction`);
    await page.getByLabel("Correction line", { exact: true }).selectOption(`line:${draft.lines[0].id}`);
    await page.getByLabel("Corrected rate", { exact: true }).fill("510");
    await page.getByLabel("Correction reason", { exact: true }).fill("Fictional local retained-unit verification");
    await page.screenshot({ path: `${out}/node-2387-10003-390.png` });
    await page.getByRole("button", { name: "Review correction", exact: true }).click();
    await page.screenshot({ path: `${out}/node-2387-10027-390.png` });
    const correcting = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/purchase-invoices/adjustments");
    await page.getByRole("button", { name: "Confirm correction", exact: true }).click();
    const correctionResponse = await correcting, correctionResult = await json(correctionResponse), correctionIntent = correctionResponse.request().postDataJSON();
    assert.equal(correctionIntent.reviewedTotal, 105, "Only ten retained Cotton pieces receive the ten-rupee rate correction and GST");
    const replayedCorrection = await post("/api/purchase-invoices/adjustments", correctionIntent);
    // The established replay API projects fewer audit columns than the initial
    // RPC response. Compare all public financial fields and the stored event.
    for (const field of ["id", "request", "tax_snapshot", "total_delta", "target", "original_value", "corrected_value", "accounting_date", "reason"]) assert.deepEqual(replayedCorrection[field], correctionResult[field], `Correction replay preserves ${field}`);
    const storedCorrection = (await db.query("select id,actor_id,total_delta from purchase_amount_adjustments where purchase_id=$1", [purchase])).rows;
    assert.equal(storedCorrection.length, 1); assert.equal(storedCorrection[0].id, correctionIntent.id); assert.equal(storedCorrection[0].actor_id, me.id); assert.equal(Number(storedCorrection[0].total_delta), 105);
    assert.deepEqual(await pieces(), afterReturn, "Amount-only correction never moves or reprices physical stock");
    assert.equal(Number((await invoice()).total), 9240);
    await page.getByRole("heading", { name: "Amount correction recorded", exact: true }).waitFor();
    await page.screenshot({ path: `${out}/node-2387-10041-390.png` });
    const history = await get(`/api/purchase-invoices/linked-records?purchase=${purchase}`);
    const recorder = (await db.query("select full_name from user_profiles where business_id=$1 and user_id=$2", [me.businessId, me.id])).rows[0];
    assert.equal(history.purchase.recordedBy, recorder.full_name);
    assert(history.events.some((event: any) => event.kind === "receipt"));
    assert(history.events.some((event: any) => event.kind === "return"));
    assert(history.events.some((event: any) => event.kind === "correction"));
    assert.equal(history.purchase.id, purchase); assert.equal(history.purchase.total, 9240);
    assert.equal(history.purchase.document.lines[0].rate, 500); assert.equal(history.purchase.document.lines[0].qty, 12);
    assert(history.events.some((event: any) => event.id === returnResult.id));
    assert(history.events.some((event: any) => event.id === correctionIntent.id));
    await page.goto(`${base}/r/${purchase}`); await page.getByRole("heading", { name: "Purchase recorded", exact: true }).waitFor();
    await page.getByRole("button", { name: /^History & linked records/ }).click();
    const historyDialog = page.getByRole("dialog", { name: "Purchase record", exact: true });
    await expect(historyDialog.getByRole("link", { name: /^Purchase return recorded/ })).toHaveAttribute("href", `/purchase/purchase-returns?purchase=${purchase}&event=${returnResult.id}`);
    await expect(historyDialog.getByRole("link", { name: /^Amount correction recorded/ })).toHaveAttribute("href", `/purchase/purchase-returns?purchase=${purchase}&mode=correction&event=${correctionIntent.id}`);
    await page.screenshot({ path: `${out}/node-2387-10074-390.png` });
    await historyDialog.locator(".tf-primary-action-bar").getByRole("button", { name: "Done", exact: true }).click();
    const manualPurchases: { id: string; kind: string; total: number }[] = [];
    for (const kind of ["new", "existing", "existing-single"] as const) {
      const line = structuredClone(kind === "new" ? draft.lines[1] : recorded.document.lines[0]);
      line.id = randomUUID();
      // Another Purchase cannot adopt private captures bound to this source.
      for (const key of ["photo", "photoUploadId", "visualImageId", "clothingProfileId", "visualUploadStatus"]) delete line[key];
      line.receiptPartitions = JSON.stringify(JSON.parse(String(line.receiptPartitions)).map((part: any) => { delete part.photo; delete part.photoUploadId; return part; }));
      if (kind === "new") { line.pid = ""; line.code = ""; line.supplierCode = `MANUAL-${token}`; delete line.selectedProductId; }
      if (kind === "existing") {
        const secondLocation = boot.locations.find((row: any) => row.company_entity_id === entity && row.id !== location)?.id;
        assert(secondLocation, "The established fictional fixture has a second real stock location");
        line.receivedQty = 12;
        line.receiptPartitions = JSON.stringify([{ id: randomUUID(), colour: "Navy", size: "M", quantity: 7, location }, { id: randomUUID(), colour: "Navy", size: "M", quantity: 1, location: secondLocation }, { id: randomUUID(), colour: "Navy", size: "L", quantity: 4, location: secondLocation }]);
      }
      if (kind === "existing-single") {
        line.receivedQty = 12;
        line.receiptPartitions = JSON.stringify([{ id: randomUUID(), colour: "Navy", size: "M", quantity: 8, location }, { id: randomUUID(), colour: "Navy", size: "L", quantity: 4, location }]);
      }
      const manual: VoucherDocument = { id: randomUUID(), form: "pe", conf: {}, history: [], h: { ...draft.h, purchase_manual_entry: true, physical_receipt_confirmed: false, bill_no: kind === "existing-single" ? `ME-${token}` : `MANUAL-${kind}-${token}` }, lines: [line] };
      delete manual.h.capture_pages;
      const prepared = (await post("/api/purchase-invoices/identity", { document: manual })).document;
      if (kind !== "new") assert.equal(prepared.lines[0].pid, line.pid, "Saved manual item keeps its original canonical product");
      const manualKey = `threadflo:draft:v1:${me.businessId}:${me.id}:${entity}:pe:${manual.id}`;
      await json(await context.request.put(base + "/api/visual-decomposition/draft", { data: { key: manualKey, businessId: me.businessId, savedAt: Date.now(), doc: prepared } }));
      await page.goto(`${base}/purchase/purchase-entry?draft=${manual.id}`);
      await page.getByRole("heading", { name: "Review purchase", exact: true }).waitFor();
      await page.locator(".purchase-receiving-action").click();
      if (kind === "existing") {
        await expect(page.getByLabel("Received Cotton kurta", { exact: true })).toHaveValue("12");
        await expect(page.getByLabel("Cotton kurta location 2", { exact: true })).toBeVisible();
      }
      await page.getByRole("dialog", {name:"Received items", exact:true}).getByRole("button", { name: "Done", exact: true }).click();
      await page.getByRole("button", { name: "Review purchase entry", exact: true }).click();
      const manualView = page.getByRole("dialog", { name: "Purchase entry preview", exact: true });
      const confirming = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/purchase-invoices/share-post");
      await manualView.getByRole("button", { name: "Confirm purchase", exact: true }).click();
      const manualResponse = await confirming, manualRecord = await json(manualResponse), manualIntent = manualResponse.request().postDataJSON();
      await page.getByRole("heading", { name: "Purchase recorded", exact: true }).waitFor();
      await expect(page.getByRole("button", { name: /^Original supplier invoice/ })).toHaveCount(0);
      assert.equal((await post("/api/purchase-invoices/share-post", manualIntent)).purchaseId, manualRecord.purchaseId);
      assert.equal((await db.query("select count(*) from inventory_units where metadata->>'purchaseId'=$1", [manualRecord.purchaseId])).rows[0].count, String(line.qty));
      const expectedTotal = kind === "new" ? 2940 : 6300;
      assert.equal(Number((await db.query("select total from purchase_entries where id=$1", [manualRecord.purchaseId])).rows[0].total), expectedTotal);
      await page.goto(`${base}/r/${manualRecord.purchaseId}`);
      await page.getByRole("heading", { name: "Purchase recorded", exact: true }).waitFor();
      await page.getByRole("button", { name: /^Accounting / }).waitFor();
      if (kind !== "existing") await page.screenshot({ path: `${out}/node-2387-${kind === "new" ? "6332" : "6604"}-390.png` });
      if (kind === "existing") {
        await expect(page.locator(".purchase-recorded-summary").first()).toContainText("2 locations");
        await page.screenshot({ path: `${out}/node-2387-4789-390.png` });
      }
      await page.getByRole("button", { name: "Share purchase files", exact: true }).click();
      const sharing = page.getByRole("dialog", { name: "Share purchase", exact: true });
      await expect(sharing.getByRole("button", { name: /Share selected files/ })).toBeEnabled();
      await expect(sharing.getByRole("checkbox")).toHaveCount(1);
      await expect(sharing).toContainText("No original supplier invoice was attached.");
      await sharing.getByRole("checkbox").uncheck();
      await expect(sharing.getByRole("button", { name: "Share selected files", exact: true })).toBeDisabled();
      await sharing.getByRole("checkbox").check();
      await sharing.getByRole("button", { name: "Preview", exact: true }).click();
      const sharedPreview = page.getByRole("dialog", { name: "Purchase entry preview", exact: true });
      await expect(sharedPreview.getByRole("button", { name: "Confirm purchase", exact: true })).toHaveCount(0);

      await sharedPreview.getByRole("button", { name: "Back to recorded purchase", exact: true }).click();
      await expect(sharing).toBeVisible();
      for (const width of [320, 360, 430]) {
        await page.setViewportSize({ width, height: 844 });
        await expect(sharing.getByRole("button", { name: "Share selected files", exact: true })).toBeInViewport();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: `${out}/node-2387-${kind === "new" ? "6651" : "6770"}-390.png` });
      await sharing.getByRole("button", { name: "Done", exact: true }).click();
      if (kind === "new") {
        const duplicate = structuredClone(prepared); duplicate.id = randomUUID();
        const consoleBeforeRefusal = consoleErrors.length;
        const duplicateKey = `threadflo:draft:v1:${me.businessId}:${me.id}:${entity}:pe:${duplicate.id}`;
        await json(await context.request.put(base + "/api/visual-decomposition/draft", { data: { key: duplicateKey, businessId: me.businessId, savedAt: Date.now(), doc: duplicate } }));
        await page.goto(`${base}/purchase/purchase-entry?draft=${duplicate.id}`);
        await page.getByRole("heading", { name: "Review purchase", exact: true }).waitFor();
        await page.locator(".purchase-receiving-action").click(); await page.getByRole("dialog", {name:"Received items", exact:true}).getByRole("button", { name: "Done", exact: true }).click();
        await page.getByRole("button", { name: "Review purchase entry", exact: true }).click();
        const refusing = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/purchase-invoices/share-post");
        await page.getByRole("button", { name: "Confirm purchase", exact: true }).click();
        const refusal = await refusing; assert.equal(refusal.status(), 409);
        const conflict = await refusal.json(); assert.equal(conflict.duplicates[0].id, manualRecord.purchaseId);
        const duplicates = page.getByRole("dialog", { name: "Possible duplicate purchase", exact: true });
        await expect(duplicates).toBeVisible();
        await duplicates.getByRole("link", { name: "Review recorded purchase", exact: true }).click({ trial: true });
        await expect(duplicates.getByRole("link", { name: "Review recorded purchase", exact: true })).toHaveAttribute("href", `/r/${manualRecord.purchaseId}`);
        await page.screenshot({ path: `${out}/node-2387-3579-390.png` });
        const duplicateChoiceBefore = await pieces();
        await duplicates.getByRole("button", { name: "Record separately", exact: true }).click();
        await expect(duplicates).toHaveCount(0);
        assert.deepEqual(await pieces(), duplicateChoiceBefore, "Duplicate choice alone creates no stock; another explicit confirmation is required");
        assert.equal(Number((await invoice()).total), 9240, "Duplicate choice does not edit original liability");
        expectedRefusalDrafts.push(duplicate.id);
        const expectedConsole = consoleErrors.slice(consoleBeforeRefusal);
        assert(expectedConsole.every(message => /Failed to load resource.*409/.test(message)), "The duplicate attempt introduces only its expected HTTP 409 console message");
        expectedConsole.forEach((_, index) => expectedConsoleIndexes.add(consoleBeforeRefusal + index));
        assert.equal(Number((await db.query("select count(*) from purchase_entries where business_group_id=$1 and supplier_id=$2 and invoice_number=$3", [me.businessId, supplier.id, manual.h.bill_no])).rows[0].count), 1);
        await page.goto(`${base}/r/${manualRecord.purchaseId}`); await page.getByRole("heading", { name: "Purchase recorded", exact: true }).waitFor();
      }
      if (kind === "existing-single") { manualPurchases.push({ id: manualRecord.purchaseId, kind, total: expectedTotal }); continue; }
      await page.getByRole("link", { name: /^Return or adjust/ }).click();
      await page.getByRole("button", { name: "Choose items & quantities", exact: true }).click();
      await page.getByPlaceholder("Search or scan pieces").fill(kind === "new" ? "White 6Y" : "Navy M");
      await page.getByRole("button", { name: "+ Add", exact: true }).click();
      const returnCount = kind === "new" ? 1 : 2;
      if (kind === "existing") {
        await page.getByLabel("Return Cotton kurta Navy M", { exact: true }).fill("2");
        await page.getByRole("button", { name: "Add location", exact: true }).click();
        await page.getByLabel("Cotton kurta return allocation 1", { exact: true }).fill("1");
        await page.getByLabel("Cotton kurta return allocation 2", { exact: true }).fill("1");
      }
      await page.getByRole("button", { name: "Review return", exact: true }).click();
      const confirmReturn = page.getByRole("button", { name: "Confirm return", exact: true });
      await expect(page.locator(".purchase-return-review-total")).toContainText(`${returnCount} ${returnCount===1 ? "piece" : "pieces"}`);
      await expect(confirmReturn).toBeEnabled();
      await page.screenshot({path:out+"/v3-review-"+kind+"-"+returnCount+".png"});
      const returningManual = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/purchase-invoices/return-batch");
      await confirmReturn.click();
      const manualReturnResponse = await returningManual, manualReturn = await json(manualReturnResponse);
      assert.deepEqual(await post("/api/purchase-invoices/return-batch", manualReturnResponse.request().postDataJSON()), manualReturn);
      const savedDocument=page.getByRole("dialog",{name:"Return document"});
      await expect(savedDocument.locator("canvas")).toBeVisible({timeout:60000});
      await page.screenshot({path:`${out}/return-document-${kind}-${returnCount}.png`});
      await savedDocument.getByRole("button",{name:"Done",exact:true}).click();
      await page.getByRole("heading", { name: "Purchase return recorded", exact: true }).waitFor();
      await page.screenshot({ path: `${out}/node-2387-${kind === "new" ? "9918" : "9846"}-390.png` });
      const remaining = (await db.query("select sum(quantity) as count from inventory_units where metadata->>'purchaseId'=$1 and status='in_stock'", [manualRecord.purchaseId])).rows[0].count;
      assert.equal(Number(remaining), Number(line.qty) - returnCount);
      manualPurchases.push({ id: manualRecord.purchaseId, kind, total: expectedTotal });
    }
    await page.goto(base + "/more");
    await page.getByRole("heading", { name: "More", exact: true }).waitFor();
    await page.screenshot({ path: `${out}/node-2387-8269-390.png` });
    await page.goto(`${base}/products/${recorded.document.lines[0].pid}`);
    await page.getByRole("heading").first().waitFor();
    await expect(page.locator("body")).toContainText("Cotton kurta");
    await page.screenshot({ path: `${out}/node-2389-7048-390.png` });
    await page.goto(`${base}/more/parties/${supplier.id}`);
    await page.getByRole("heading").first().waitFor();
    await expect(page.locator("body")).toContainText(supplier.name);
    await page.screenshot({ path: `${out}/node-2389-7090-390.png` });
    const anonymous = await browser.newContext();
    for (const source of originalSources) {
      const response = await anonymous.request.get(base + source.url);
      assert([401, 403, 404].includes(response.status()), "Private original source bytes refuse anonymous access");
    }
    await anonymous.close();
    // A second return on this run's invoice follows the corrected financial basis.
    await page.goto(`${base}/purchase/purchase-returns?purchase=${purchase}&mode=return`);
    await page.getByRole("heading",{name:"Return goods",exact:true}).waitFor();
    const reasonButton=page.getByRole("button",{name:"Return reason",exact:true});
    await reasonButton.click();
    const reasonSheet=page.getByRole("dialog",{name:"Return reason",exact:true});
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const choices = reasonSheet.getByRole("button");
    const reasonTitle = reasonSheet.getByRole("heading", { name: "Return reason" });
    await expect(reasonTitle).toHaveCSS("font-weight", "600");
    await expect(reasonTitle).toHaveCSS("font-family", /Manrope/);
    await expect(reasonTitle).toHaveCSS("font-size", "16px");
    await expect(choices).toHaveText(["Incorrect goods", "Damaged goods", "Other reason", "Cancel"]);
    for (const choice of await choices.all()) {
      await expect(choice).toHaveCSS("font-weight", "500");
      await expect(choice).toHaveCSS("background-color", "rgb(226, 231, 239)");
      await expect(choice).toHaveCSS("border-radius", "14px");
    }
    await reasonSheet.screenshot({path:out+"/v3-reason-sheet.png"});
    await reasonSheet.getByRole("button",{name:"Other reason",exact:true}).click();
    const customField = reasonSheet.getByLabel("Reason", {exact:true});
    const confirmReason = reasonSheet.getByRole("button", {name:"Use reason",exact:true});
    await customField.fill("   ");
    await expect(confirmReason).toBeDisabled();
    await customField.fill("Unsaved reason");
    await reasonSheet.getByRole("button", {name:"Cancel",exact:true}).click();
    await expect(reasonButton).not.toContainText("Unsaved reason");
    await reasonButton.click();
    await reasonSheet.getByRole("button",{name:"Other reason",exact:true}).click();
    await customField.fill("Order cancelled");
    await expect(customField).toHaveCSS("font-weight", "400");
    await expect(customField).toHaveCSS("font-size", "14px");
    await expect(confirmReason).toHaveCSS("background-color", "rgb(139, 158, 196)");
    await reasonSheet.getByLabel("Reason",{exact:true}).blur();
    await reasonSheet.screenshot({path:out+"/v3-custom-reason.png"});
    await reasonSheet.getByRole("button",{name:"Use reason",exact:true}).click();
    await expect(reasonButton).toContainText("Order cancelled");
    async function chooseOriginal(name:string,colour:string,size:string) {
      await page.getByRole("button",{name:"+ Add items",exact:true}).click();
      const row=page.locator(".purchase-return-unselected").filter({has:page.getByText(name+" · "+[colour,size].join(" / "),{exact:true})});
      await row.getByRole("button",{name:"+ Add",exact:true}).click();
      return page.getByLabel("Return "+[name,colour,size].join(" "),{exact:true});
    }
    await (await chooseOriginal("Cotton kurta","Navy","M")).fill("2");
    await page.getByRole("button",{name:"+ Add items",exact:true}).click();
    const kid = page.locator(".purchase-return-unselected").filter({hasText:"Kids shirt"}).first();
    await kid.getByRole("button",{name:"+ Add",exact:true}).click();
    await page.locator(".purchase-return-quantity-editor").getByRole("button",{name:"Done",exact:true}).click();
    const composer = page.locator(".purchase-return-composer");
    await composer.evaluate(el => el.scrollTo(0,0));
    await page.screenshot({path:out+"/2873-92247.png"});
    const itemNoteSheet = page.getByRole("dialog",{name:"Item note",exact:true});
    for (const [name, node] of [["Cotton kurta","2873-92560"], ["Kids shirt","2873-92575"]]) {
      const row = page.getByRole("article",{name, exact:true});
      await row.getByRole("button",{name:"+ Add note",exact:true}).click();
      await itemNoteSheet.getByLabel("Return item note").fill("Packaging torn");
      await itemNoteSheet.getByRole("button",{name:"Save note",exact:true}).click();
      await expect(row.getByText("Packaging torn",{exact:true})).toBeVisible();
      await composer.evaluate(el => el.scrollTo(0,0));
      await page.screenshot({path:out+"/"+node+".png"});
      await row.getByRole("button",{name:"Edit note",exact:true}).click();
      await itemNoteSheet.getByLabel("Return item note").fill("");
      await itemNoteSheet.getByRole("button",{name:"Save note",exact:true}).click();
    }
    const currentStock=async()=> (await pieces()).filter(piece=>piece.status==="in_stock").reduce((sum,piece)=>sum+Number(piece.quantity),0);
    const stockBeforeThree=await currentStock(), invoiceBeforeThree=await invoice();
    await page.getByRole("button",{name:"Review return",exact:true}).click();
    await expect(page.locator(".purchase-return-review-total")).toContainText("3 pieces");
    await expect(page.locator(".purchase-return-review-item")).toHaveCount(2);
    await expect(page.locator(".purchase-review-reason")).toContainText("Order cancelled");
    await page.screenshot({path:out+"/v3-review-three.png"});
    assert.equal(await currentStock(),stockBeforeThree);
    const posted=page.waitForResponse(r=>r.request().method()==="POST" && new URL(r.url()).pathname==="/api/purchase-invoices/return-batch");
    await page.getByRole("button",{name:"Confirm return",exact:true}).click();
    const response=await posted, committed=await json(response);
    const source=response.request().postDataJSON();
    assert.equal(committed.id,source.id);
    assert.equal(source.reason,"Order cancelled");
    assert.equal(source.lines.reduce((sum:number,row:{quantity:number})=>sum+row.quantity,0),3);
    const three=page.getByRole("dialog",{name:"Return document",exact:true});
    await expect(three.locator("canvas")).toBeVisible({timeout:60000});
    const fileUrl=await three.getByRole("link",{name:"Open original PDF"}).getAttribute("href");
    assert(fileUrl?.startsWith("blob:"));
    const bytes=await page.evaluate(async url=>Array.from(new Uint8Array(await(await fetch(url!)).arrayBuffer())),fileUrl);
    async function pdfText(data:number[]) {
    const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs");
    const doc=await pdfjs.getDocument({data:new Uint8Array(data),useSystemFonts:true}).promise;
    const text:string[]=[];
    for(let number=1;number<=doc.numPages;number++){
      const content=await (await doc.getPage(number)).getTextContent();
      text.push(...content.items.map(run=>"str" in run?run.str:""));
    }
    await doc.destroy();
      return text.join(" ");
    }
    const expectedCredit=source.lines.reduce((sum:number,row:{credit:number})=>sum+row.credit,0);
    const contents=await pdfText(bytes);
    for(const expected of [source.id,"Purchase return","Order cancelled","Cotton kurta","Kids shirt",expectedCredit.toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2})]) assert(contents.includes(expected),"Saved PDF must include "+expected);
    await page.screenshot({path:out+"/v3-document-three.png"});
    await three.getByRole("button",{name:"Done",exact:true}).click();
    assert.equal(await currentStock(),stockBeforeThree-3);
    assert.deepEqual(await invoice(),invoiceBeforeThree);
    assert.deepEqual(await post("/api/purchase-invoices/return-batch",source),committed);
    assert.equal(await currentStock(),stockBeforeThree-3);
    const query = String(draft.h.bill_no);
    await page.goto(base+"/more/purchases?q="+encodeURIComponent(query));
    const savedLink=page.locator(`a[href^="/more/purchases/${purchase}"]`).first();
    await expect(savedLink).toBeVisible();
    await savedLink.click();
    await page.getByRole("button",{name:/View purchase invoice/}).click();
    const archived=page.getByRole("dialog",{name:"Purchase invoice",exact:true});
    await expect(archived.locator("canvas")).toBeVisible({timeout:60000});
    const invoiceUrl=await archived.getByRole("link",{name:"Open original PDF"}).getAttribute("href");
    assert(invoiceUrl?.startsWith("blob:"));
    const invoiceBytes=await page.evaluate(async url=>Array.from(new Uint8Array(await(await fetch(url!)).arrayBuffer())),invoiceUrl);
    const archiveText=await pdfText(invoiceBytes);
    for(const value of [query,"Cotton kurta","Kids shirt","9,240.00"])assert(archiveText.includes(value),"Historical invoice must retain "+value);
    await page.screenshot({path:out+"/more-historical-purchase-invoice.png"});
    await archived.getByRole("button",{name:"Share invoice",exact:true}).click();
    const chooser=page.getByRole("dialog",{name:"Share invoice",exact:true});
    await expect(chooser).toBeVisible();
    await chooser.getByRole("button",{name:"Close",exact:true}).click();
    await archived.getByRole("button",{name:"Done",exact:true}).click();
    await expect(page.getByRole("heading",{name:"Purchase details",exact:true})).toBeVisible();
    assert.deepEqual(await invoice(),invoiceBeforeThree);
    assert.equal(await currentStock(),stockBeforeThree-3);
    const unexpectedConsoleErrors = consoleErrors.filter((_, index) => !expectedConsoleIndexes.has(index)),
      unexpectedUiResponses = failedUiResponses.filter(response => !(response.status === 409 && response.path === "/api/purchase-invoices/share-post" && expectedRefusalDrafts.includes(response.documentId || "")));
    assert.deepEqual(pageErrors, []); assert.deepEqual(unexpectedUiResponses, []); assert.deepEqual(unexpectedConsoleErrors, []);
    await writeFile(out + "/actual-twenty-result.json", JSON.stringify({ result: "PASS", purchase, originalDraft: draft.id, actor: me.id, invoiceTotal: 9240, invoiced: 20, initialPhysicalPieces: 16, laterPhysicalPieces: 4, finalPhysicalPieces: 20, accountingEvents: 1, additionalReturn:{id:committed.id,pieces:3,credit:expectedCredit},returnedPieces: 2, returnCredit: 1050, retainedPieces: 18, retainedCottonPieces: 10, correctionDelta: 105, manualPurchases, exactReturnReplay: true, exactCorrectionReplay: true, linkedEvents: history.events.map((event: any) => ({id: event.id, href: event.href})), sourceIdentityPreserved: true, permanentBarcodes: 20, exactConfirmationReplay: true, exactReceivingReplay: true, originalSources, sourceNote: "Pre-existing repository supplier-page fixtures, byte-for-byte; values entered manually, not OCR.", pageErrors, consoleErrors, failedUiResponses, expectedRefusalDrafts, unexpectedConsoleErrors, unexpectedUiResponses, hostedProvidersVerified: false }, null, 2));
    console.log("PASS actual local browser/API/Postgres: 20 invoiced / 16 received / later4; full9240 liability; same Purchase, immutable original pieces and barcodes, one accounting event, exact replay and reload.");
  } catch (error) {
    if (activePage) {
      await activePage.locator("body").screenshot({ path: out + "/failure-screen.png" }).catch(() => undefined);
      await writeFile(out + "/failure-dom.txt", await activePage.locator("body").innerText()).catch(() => undefined);
      await writeFile(out + "/failure-images.json", JSON.stringify(await activePage.evaluate(() => [...document.images].map(image => ({ src: image.getAttribute("src"), complete: image.complete, width: image.naturalWidth, height: image.naturalHeight }))), null, 2)).catch(() => undefined);
    }
    throw error;
  } finally { await browser.close(); await db.end(); }
}
main().catch(error => {
  const message = error instanceof Error ? error.stack || error.message : String(error);
  console.error(message.replace(/^.*\b(?:cookie|set-cookie|authorization):.*$/gim, "[Request credentials redacted]"));
  process.exitCode = 1;
});
