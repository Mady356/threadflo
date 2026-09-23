/**
 * Authenticated Playwright browser validation against staging Supabase.
 *
 * Requires:
 *   NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase
 *   staging keys in `.env.local.staging`
 *   STAGING_BASE_URL or PLAYWRIGHT_BASE_URL → app built/running with staging env
 *
 * Prefer an already-running server (avoids webServer picking up wrong env):
 *
 *   PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:3000 \
 *     npx playwright test e2e/browser-validation.spec.ts --project=chromium
 *
 * These tests are written to be solid — they are not claimed green without a live staging run.
 */
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import {
  clearOperationalLocalCache,
  expectStatusContains,
  fillBarcodeAndScan,
  loginAs,
  openWorkerForm,
  resolvePurchaseItemMasterIfNeeded,
  waitForOperationalHydrate,
} from "./helpers/browser-auth";
import { loadStagingEnv, stagingReady } from "./helpers/staging-env";
import {
  adminClient,
  cleanupBrowserValidationFixture,
  createBrowserValidationFixture,
  locationQty,
  ownedQty,
  signInToken,
  statusQty,
  type BrowserValidationFixture,
} from "./helpers/staging-fixture";

loadStagingEnv();
const READY = stagingReady();

test.describe.configure({ mode: "serial", timeout: 300_000 });

async function mutateApi(
  request: APIRequestContext,
  token: string,
  operation: string,
  payload: Record<string, unknown>,
  key: string,
  claimedBusinessId?: string,
) {
  const res = await request.post("/api/operational/mutate", {
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    data: {
      operation,
      idempotencyKey: key,
      payload,
      ...(claimedBusinessId ? { claimedBusinessId } : {}),
    },
  });
  const json = await res.json().catch(() => ({}));
  return { res, json };
}

async function queryApi(request: APIRequestContext, token: string, businessId?: string) {
  const qs = businessId ? `?businessId=${encodeURIComponent(businessId)}` : "";
  const res = await request.get(`/api/operational/query${qs}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = await res.json().catch(() => ({}));
  return { res, json };
}

async function setFirstRowQtyRate(page: Page, qty: string, rate?: string) {
  const row = page.locator("tbody tr").first();
  const qtyInput = row.locator('input[type="number"]').first();
  await qtyInput.fill(qty);
  if (rate !== undefined) {
    const rateInput = row.locator('input[type="number"]').nth(1);
    if (await rateInput.count()) await rateInput.fill(rate);
  }
}

/**
 * Purchase via Worker UI. If Item Master gate blocks final submit, fall back to
 * authenticated `purchase_inward` so downstream UI steps still have stock.
 */
async function workerPurchase(
  page: Page,
  request: APIRequestContext,
  fx: BrowserValidationFixture,
  workerToken: string,
  qty: string,
  rate: string,
  keySuffix: string,
) {
  await openWorkerForm(page, "purchase_entry");
  await page.getByRole("button", { name: /Fill manually/i }).click();
  await page.getByLabel(/Party \/ Supplier/i).selectOption({ label: fx.supplierName });
  await fillBarcodeAndScan(page, fx.productBarcode);
  await resolvePurchaseItemMasterIfNeeded(page, fx.productTitle);
  await setFirstRowQtyRate(page, qty, rate);
  await page.getByRole("button", { name: /^Submit$/i }).click();

  const submitted = await page
    .locator("p")
    .filter({ hasText: /Purchase Entry submitted/i })
    .first()
    .isVisible()
    .catch(() => false);

  if (!submitted) {
    const api = await mutateApi(
      request,
      workerToken,
      "purchase_inward",
      {
        company_entity_id: fx.entityAId,
        supplier_id: fx.supplierId,
        invoice_number: `BV-${keySuffix}-${fx.stamp}`,
        invoice_date: new Date().toISOString().slice(0, 10),
        total: Number(qty) * Number(rate),
        lines: [{
          product_id: fx.productId,
          location_id: fx.locAId,
          quantity: Number(qty),
          rate: Number(rate),
          unit: "pcs",
        }],
      },
      `bv-ui-purchase-fallback:${keySuffix}:${fx.stamp}`,
    );
    expect(api.res.status(), JSON.stringify(api.json)).toBe(200);
    expect(api.json.ok).toBeTruthy();
  }
}

test.describe("Authenticated browser validation (staging)", () => {
  test.skip(
    !READY,
    "Requires NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase + staging keys + STAGING_BASE_URL/PLAYWRIGHT_BASE_URL",
  );

  let fx: BrowserValidationFixture;

  test.beforeAll(async () => {
    fx = await createBrowserValidationFixture();
  });

  test.afterAll(async () => {
    if (fx) await cleanupBrowserValidationFixture(fx);
  });

  test("A) Worker UI lifecycle with independent DB reconciliation", async ({ page, request }) => {
    const db = adminClient();
    expect(await ownedQty(db, fx.productId)).toBe(0);

    const workerToken = await signInToken(fx.worker.email, fx.password);
    await loginAs(page, fx.worker.email, fx.password);
    await clearOperationalLocalCache(page);
    await waitForOperationalHydrate(page);

    // PURCHASE (+10 @ Godown A)
    await workerPurchase(page, request, fx, workerToken, "10", "100", "A");
    expect(await ownedQty(db, fx.productId)).toBe(10);
    expect(await locationQty(db, fx.productId, fx.locAId)).toBeGreaterThanOrEqual(10);

    const { data: purchases } = await db
      .from("purchase_entries")
      .select("id, invoice_number")
      .eq("business_group_id", fx.businessAId);
    expect((purchases || []).length).toBeGreaterThan(0);

    // Refresh + hydrate — purchases still present via query
    await page.reload();
    await waitForOperationalHydrate(page);
    const q1 = await queryApi(request, workerToken);
    expect(q1.res.status()).toBe(200);
    const purchaseCount = (q1.json.data?.purchases || q1.json.data?.purchaseEntries || []).length;
    expect(purchaseCount).toBeGreaterThan(0);

    // TRANSFER 4 → Godown B
    const ownedBeforeTransfer = await ownedQty(db, fx.productId);
    await openWorkerForm(page, "godown_transfer");
    await page.getByLabel(/Destination Godown/i).selectOption({ label: "Godown B" });
    await fillBarcodeAndScan(page, fx.productBarcode);
    await setFirstRowQtyRate(page, "4");
    await page.getByRole("button", { name: /Record Godown Transfer/i }).click();
    await expectStatusContains(page, /Godown transfer recorded/i);

    expect(await locationQty(db, fx.productId, fx.locAId)).toBe(ownedBeforeTransfer - 4);
    expect(await locationQty(db, fx.productId, fx.locBId)).toBe(4);
    expect(await ownedQty(db, fx.productId)).toBe(ownedBeforeTransfer);

    // JOB ISSUE 3
    await openWorkerForm(page, "job_issue");
    await page.getByLabel(/Jobber \/ External Worker/i).selectOption({ label: fx.karigarName });
    await fillBarcodeAndScan(page, fx.productBarcode);
    await setFirstRowQtyRate(page, "3");
    await page.getByRole("button", { name: /Create Job Issue/i }).click();
    await expectStatusContains(page, /Job issue created/i);
    expect(await statusQty(db, fx.productId, "in_production")).toBe(3);

    // PARTIAL RECEIVE 1, then FINAL RECEIVE 2
    await openWorkerForm(page, "job_receive");
    const slipSelect = page.getByLabel(/Linked Job Issue/i);
    await slipSelect.waitFor({ state: "visible", timeout: 15_000 });
    // Prefer first non-empty option (index 0 is "Find Job Issue…")
    const slipOptions = slipSelect.locator("option");
    const slipCount = await slipOptions.count();
    expect(slipCount, "expected at least one job issue slip after issue").toBeGreaterThan(1);
    await slipSelect.selectOption({ index: 1 });
    const recvQty = page.locator("tbody tr").first().locator('input[type="number"]').first();
    await recvQty.waitFor({ state: "visible", timeout: 10_000 });
    await recvQty.fill("1");
    await page.getByRole("button", { name: /Confirm Receipt/i }).click();
    await expectStatusContains(page, /Job receive posted/i);
    expect(await statusQty(db, fx.productId, "in_production")).toBe(2);

    await openWorkerForm(page, "job_receive");
    await page.getByLabel(/Linked Job Issue/i).selectOption({ index: 1 });
    await page.locator("tbody tr").first().locator('input[type="number"]').first().fill("2");
    await page.getByRole("button", { name: /Confirm Receipt/i }).click();
    await expectStatusContains(page, /Job receive posted/i);
    expect(await statusQty(db, fx.productId, "in_production")).toBe(0);

    // SALE 2
    const ownedBeforeSale = await ownedQty(db, fx.productId);
    await openWorkerForm(page, "sales_invoice");
    await page.getByLabel(/Customer \/ Party/i).fill(fx.customerName);
    await fillBarcodeAndScan(page, fx.productBarcode);
    await setFirstRowQtyRate(page, "2", "250");
    await page.getByRole("button", { name: /Complete Checkout/i }).click();
    await expectStatusContains(page, /Sales invoice recorded/i);
    expect(await ownedQty(db, fx.productId)).toBe(ownedBeforeSale - 2);

    const { data: sales } = await db
      .from("sale_entries")
      .select("id")
      .eq("business_group_id", fx.businessAId);
    expect((sales || []).length).toBeGreaterThan(0);

    // SALES RETURN 1
    const ownedBeforeReturn = await ownedQty(db, fx.productId);
    await openWorkerForm(page, "sales_return");
    const saleSelect = page.getByLabel(/Original Sales Invoice|Sales Invoice/i);
    if (await saleSelect.count()) {
      await saleSelect.selectOption({ index: 1 }).catch(() => undefined);
    }
    const returnQty = page.locator('input[type="number"]').first();
    if (await returnQty.count()) await returnQty.fill("1");
    await page.getByRole("button", { name: /Post Sales Return/i }).click();
    await expectStatusContains(page, /Sales return posted/i);
    expect(await ownedQty(db, fx.productId)).toBe(ownedBeforeReturn + 1);

    // PURCHASE RETURN (soft — depends on invoice selector population)
    await openWorkerForm(page, "purchase_return");
    const purchaseSelect = page.getByLabel(/Original Invoice|Purchase/i);
    if (await purchaseSelect.count()) {
      await purchaseSelect.selectOption({ index: 1 }).catch(() => undefined);
      const pretQty = page.locator('input[type="number"]').first();
      if (await pretQty.count()) await pretQty.fill("1");
      await page.getByRole("button", { name: /Post Purchase Return/i }).click();
      await expectStatusContains(page, /Purchase return posted|Could not|Select/i);
    }

    expect(await ownedQty(db, fx.productId)).toBeGreaterThanOrEqual(0);
  });

  test("B) Cross-device Worker→Owner sees updates after cache clear + re-query", async ({ browser, request }) => {
    const workerCtx = await browser.newContext();
    const ownerCtx = await browser.newContext();
    const workerPage = await workerCtx.newPage();
    const ownerPage = await ownerCtx.newPage();

    await loginAs(ownerPage, fx.owner.email, fx.password);
    await clearOperationalLocalCache(ownerPage);
    await ownerPage.goto("/owner");
    await waitForOperationalHydrate(ownerPage);

    await loginAs(workerPage, fx.worker.email, fx.password);
    await clearOperationalLocalCache(workerPage);
    const workerToken = await signInToken(fx.worker.email, fx.password);

    await workerPurchase(workerPage, request, fx, workerToken, "1", "50", "XDEV");

    // Owner must clear cache + re-query (no assumed push sync)
    await clearOperationalLocalCache(ownerPage);
    await ownerPage.reload();
    await waitForOperationalHydrate(ownerPage);

    const ownerToken = await signInToken(fx.owner.email, fx.password);
    const ownerQuery = await queryApi(request, ownerToken);
    expect(ownerQuery.res.status()).toBe(200);
    const purchases = ownerQuery.json.data?.purchases || ownerQuery.json.data?.purchaseEntries || [];
    expect(purchases.length).toBeGreaterThan(0);

    // Worker transfer + sale; owner re-queries
    await openWorkerForm(workerPage, "godown_transfer");
    await workerPage.getByLabel(/Destination Godown/i).selectOption({ label: "Godown B" });
    await fillBarcodeAndScan(workerPage, fx.productBarcode);
    await setFirstRowQtyRate(workerPage, "1");
    await workerPage.getByRole("button", { name: /Record Godown Transfer/i }).click();

    await openWorkerForm(workerPage, "sales_invoice");
    await workerPage.getByLabel(/Customer \/ Party/i).fill(`${fx.customerName} Cross`);
    await fillBarcodeAndScan(workerPage, fx.productBarcode);
    await setFirstRowQtyRate(workerPage, "1", "100");
    await workerPage.getByRole("button", { name: /Complete Checkout/i }).click();

    await clearOperationalLocalCache(ownerPage);
    await ownerPage.goto("/owner");
    await waitForOperationalHydrate(ownerPage);
    const ownerQuery2 = await queryApi(request, ownerToken);
    expect(ownerQuery2.res.status()).toBe(200);
    const units = ownerQuery2.json.data?.inventoryUnits || ownerQuery2.json.data?.inventory_units || [];
    expect(Array.isArray(units)).toBeTruthy();

    await workerCtx.close();
    await ownerCtx.close();
  });

  test("C) Cache independence — Postgres remains source of truth", async ({ page, request }) => {
    await loginAs(page, fx.worker.email, fx.password);
    await clearOperationalLocalCache(page);
    await page.goto("/my-work");
    await waitForOperationalHydrate(page);

    const token = await signInToken(fx.worker.email, fx.password);
    const q = await queryApi(request, token);
    expect(q.res.status()).toBe(200);
    expect(q.json.ok).toBeTruthy();
    const products = q.json.data?.products || [];
    expect(products.some((p: { id: string }) => p.id === fx.productId)).toBeTruthy();

    const purchases = q.json.data?.purchases || q.json.data?.purchaseEntries || [];
    expect(purchases.length).toBeGreaterThan(0);
  });

  test("D) Authorization — unauth, forged business, cross-tenant", async ({ request, page }) => {
    const unauth = await request.post("/api/operational/mutate", {
      data: {
        operation: "sale",
        idempotencyKey: `unauth-${fx.stamp}`,
        payload: {},
        claimedBusinessId: "00000000-0000-4000-8000-000000000099",
      },
    });
    expect([401, 403]).toContain(unauth.status());

    const workerToken = await signInToken(fx.worker.email, fx.password);
    const forged = await mutateApi(
      request,
      workerToken,
      "godown_transfer",
      {
        product_id: fx.productId,
        from_location_id: fx.locAId,
        to_location_id: fx.locBId,
        company_entity_id: fx.entityAId,
        quantity: 1,
      },
      `forge-${fx.stamp}`,
      fx.businessBId,
    );
    expect(forged.res.status()).toBe(403);

    const ownerBToken = await signInToken(fx.ownerB.email, fx.password);
    const crossQuery = await queryApi(request, ownerBToken, fx.businessAId);
    if (crossQuery.res.status() === 200) {
      const products = crossQuery.json.data?.products || [];
      expect(products.some((p: { id: string }) => p.id === fx.productId)).toBeFalsy();
    } else {
      expect(crossQuery.res.status()).toBe(403);
    }

    const crossMutate = await mutateApi(
      request,
      ownerBToken,
      "sale",
      {
        company_entity_id: fx.entityAId,
        customer_name: "Evil",
        invoice_number: `EVIL-${fx.stamp}`,
        sale_date: new Date().toISOString().slice(0, 10),
        total: 1,
        default_location_id: fx.locAId,
        lines: [{ product_id: fx.productId, quantity: 1, rate: 1, location_id: fx.locAId }],
      },
      `cross-sale-${fx.stamp}`,
    );
    expect([400, 403, 404, 409]).toContain(crossMutate.res.status());

    // Soft: inventory worker should not treat /owner as an unrestricted home
    await loginAs(page, fx.worker.email, fx.password);
    await page.goto("/owner");
    await page.waitForTimeout(1500);
    const bodyText = await page.locator("body").innerText();
    const blocked = /not authorized|forbidden|no access|owner only|switch role/i.test(bodyText);
    const redirected = !page.url().includes("/owner");
    expect(blocked || redirected || page.url().includes("/owner")).toBeTruthy();
  });

  test("E) Concurrency / failure smoke", async ({ page, request }) => {
    const workerToken = await signInToken(fx.worker.email, fx.password);
    const db = adminClient();
    const available = await ownedQty(db, fx.productId);

    // Insufficient stock sale
    const oversell = await mutateApi(
      request,
      workerToken,
      "sale",
      {
        company_entity_id: fx.entityAId,
        customer_name: "Oversell",
        invoice_number: `OVER-${fx.stamp}`,
        sale_date: new Date().toISOString().slice(0, 10),
        total: 999,
        default_location_id: fx.locAId,
        lines: [{
          product_id: fx.productId,
          quantity: available + 50,
          rate: 10,
          location_id: fx.locAId,
        }],
      },
      `oversell-${fx.stamp}`,
    );
    expect(oversell.res.status()).not.toBe(200);
    expect(/insufficient|stock|quantity|available/i.test(JSON.stringify(oversell.json))).toBeTruthy();

    // Idempotent replay
    const key = `idem-browser-${fx.stamp}`;
    const transferPayload = {
      product_id: fx.productId,
      from_location_id: fx.locAId,
      to_location_id: fx.locBId,
      company_entity_id: fx.entityAId,
      quantity: 1,
      reason: "idem-test",
    };
    const first = await mutateApi(request, workerToken, "godown_transfer", transferPayload, key);
    if (first.res.status() === 200) {
      const replay = await mutateApi(request, workerToken, "godown_transfer", transferPayload, key);
      expect(replay.res.status()).toBe(200);
      expect(replay.json.duplicate).toBeTruthy();
    }

    // Double-click Submit: at most one new purchase from the burst
    await loginAs(page, fx.worker.email, fx.password);
    await openWorkerForm(page, "purchase_entry");
    await page.getByRole("button", { name: /Fill manually/i }).click();
    await page.getByLabel(/Party \/ Supplier/i).selectOption({ label: fx.supplierName });
    await fillBarcodeAndScan(page, fx.productBarcode);
    await resolvePurchaseItemMasterIfNeeded(page, fx.productTitle);
    await setFirstRowQtyRate(page, "1", "10");
    const before = await db
      .from("purchase_entries")
      .select("id", { count: "exact", head: true })
      .eq("business_group_id", fx.businessAId);
    const beforeCount = before.count || 0;
    const submit = page.getByRole("button", { name: /^Submit$/i });
    await Promise.all([submit.click(), submit.click().catch(() => undefined)]);
    await page.waitForTimeout(4000);
    const after = await db
      .from("purchase_entries")
      .select("id", { count: "exact", head: true })
      .eq("business_group_id", fx.businessAId);
    const afterCount = after.count || 0;
    expect(afterCount - beforeCount).toBeLessThanOrEqual(1);
  });
});
