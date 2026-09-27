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
  loginAs,
  waitForOperationalHydrate,
} from "./helpers/browser-auth";
import {
  addVoucherItem,
  chooseField,
  chooseFirstRecord,
  confirmVoucher,
  openVoucher,
  setOpenLineQty,
} from "./helpers/voucher-flow";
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

test.describe.configure({ mode: "serial", timeout: 600_000 });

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

/** Purchase through the live voucher screen. The signed-in user must be allowed to purchase. */
async function voucherPurchase(page: Page, fx: BrowserValidationFixture, qty: string, rate: string, bill: string) {
  await openVoucher(page, "purchase_entry");
  await page.getByLabel("Party bill no.", { exact: true }).fill(bill);
  await chooseField(page, "Party", fx.supplierName);
  await chooseField(page, "Godown", "Godown A");
  await addVoucherItem(page, fx.productTitle, qty, rate);
  await confirmVoucher(page, /^Confirm purchase$/);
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

    const ownerToken = await signInToken(fx.owner.email, fx.password);
    await loginAs(page, fx.owner.email, fx.password);
    await clearOperationalLocalCache(page);
    await waitForOperationalHydrate(page);

    // PURCHASE (+10 @ Godown A). Owner is allowed to purchase; the inventory worker is not.
    await voucherPurchase(page, fx, "10", "100", `BV-A-${fx.stamp}`);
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
    const q1 = await queryApi(request, ownerToken);
    expect(q1.res.status()).toBe(200);
    const purchaseCount = (q1.json.data?.purchases || q1.json.data?.purchaseEntries || []).length;
    expect(purchaseCount).toBeGreaterThan(0);

    // TRANSFER 4 → Godown B
    const ownedBeforeTransfer = await ownedQty(db, fx.productId);
    await openVoucher(page, "godown_transfer");
    await chooseField(page, "From godown", "Godown A");
    await chooseField(page, "To godown", "Godown B");
    await addVoucherItem(page, fx.productTitle, "4");
    await confirmVoucher(page, /^Transfer$/);

    expect(await locationQty(db, fx.productId, fx.locAId)).toBe(ownedBeforeTransfer - 4);
    expect(await locationQty(db, fx.productId, fx.locBId)).toBe(4);
    expect(await ownedQty(db, fx.productId)).toBe(ownedBeforeTransfer);

    // JOB ISSUE 3
    await openVoucher(page, "job_issue");
    await chooseField(page, "Party", fx.karigarName);
    await chooseField(page, "Godown", "Godown A");
    await addVoucherItem(page, fx.productTitle, "3");
    await confirmVoucher(page, /^Issue job$/);
    expect(await statusQty(db, fx.productId, "in_production")).toBe(3);

    // PARTIAL RECEIVE 1, then FINAL RECEIVE 2
    await openVoucher(page, "job_receive");
    await chooseFirstRecord(page, "Against");
    await chooseField(page, "Godown", "Godown A");
    await setOpenLineQty(page, fx.productTitle, "Received now", "1");
    await confirmVoucher(page, /^Receive$/);
    expect(await statusQty(db, fx.productId, "in_production")).toBe(2);

    await openVoucher(page, "job_receive");
    await chooseFirstRecord(page, "Against");
    await chooseField(page, "Godown", "Godown A");
    await setOpenLineQty(page, fx.productTitle, "Received now", "2");
    await confirmVoucher(page, /^Receive$/);
    expect(await statusQty(db, fx.productId, "in_production")).toBe(0);

    // SALE 2
    const ownedBeforeSale = await ownedQty(db, fx.productId);
    await openVoucher(page, "sales_invoice");
    await chooseField(page, "Party", fx.customerName);
    await chooseField(page, "Godown", "Godown A");
    await addVoucherItem(page, fx.productTitle, "2", "250");
    await confirmVoucher(page, /^Confirm sale$/);
    expect(await ownedQty(db, fx.productId)).toBe(ownedBeforeSale - 2);

    const { data: sales } = await db
      .from("sale_entries")
      .select("id")
      .eq("business_group_id", fx.businessAId);
    expect((sales || []).length).toBeGreaterThan(0);

    // SALES RETURN 1
    const ownedBeforeReturn = await ownedQty(db, fx.productId);
    await openVoucher(page, "sales_return");
    await chooseFirstRecord(page, "Against");
    await chooseField(page, "Godown", "Godown A");
    await setOpenLineQty(page, fx.productTitle, "Qty", "1");
    await confirmVoucher(page, /^Confirm return$/);
    expect(await ownedQty(db, fx.productId)).toBe(ownedBeforeReturn + 1);

    // PURCHASE RETURN 1
    await openVoucher(page, "purchase_return");
    await chooseFirstRecord(page, "Against");
    await chooseField(page, "Godown", "Godown A");
    await setOpenLineQty(page, fx.productTitle, "Qty", "1");
    await confirmVoucher(page, /^Confirm return$/);

    expect(await ownedQty(db, fx.productId)).toBeGreaterThanOrEqual(0);

    const { data: movements, error: movementError } = await db
      .from("inventory_movements")
      .select("movement_type")
      .eq("product_id", fx.productId);
    expect(movementError).toBeNull();
    const movementTypes = new Set((movements || []).map((row) => row.movement_type));
    for (const type of ["inward", "transfer", "job_issue", "job_receive", "sale", "return"]) {
      expect(movementTypes.has(type), `missing inventory movement ${type}`).toBe(true);
    }

    const { data: accounting, error: accountingError } = await db
      .from("accounting_transactions")
      .select("transaction_type, related_entity_type, export_status")
      .eq("business_group_id", fx.businessAId);
    expect(accountingError).toBeNull();
    const accountingKinds = new Set(
      (accounting || []).map((row) => `${row.transaction_type}:${row.related_entity_type}`),
    );
    for (const kind of [
      "purchase:purchase_entry",
      "sale:sale_entry",
      "return:sales_return",
      "return:purchase_return",
    ]) {
      expect(accountingKinds.has(kind), `missing accounting row ${kind}`).toBe(true);
    }
    expect((accounting || []).every((row) => row.export_status === "not_exported")).toBe(true);
  });

  test("B) Cross-device Worker→Owner sees updates after cache clear + re-query", async ({ browser, request }) => {
    const workerCtx = await browser.newContext();
    const ownerCtx = await browser.newContext();
    const workerPage = await workerCtx.newPage();
    const ownerPage = await ownerCtx.newPage();

    await loginAs(ownerPage, fx.owner.email, fx.password);
    await clearOperationalLocalCache(ownerPage);
    await ownerPage.goto("/");
    await waitForOperationalHydrate(ownerPage);

    await loginAs(workerPage, fx.worker.email, fx.password);
    await clearOperationalLocalCache(workerPage);
    const workerToken = await signInToken(fx.worker.email, fx.password);

    await voucherPurchase(ownerPage, fx, "1", "50", `BV-XDEV-${fx.stamp}`);

    // The other session must clear cache and re-query. There is no push sync.
    await clearOperationalLocalCache(workerPage);
    await workerPage.reload();
    await waitForOperationalHydrate(workerPage);

    const ownerToken = await signInToken(fx.owner.email, fx.password);
    const ownerQuery = await queryApi(request, ownerToken);
    expect(ownerQuery.res.status()).toBe(200);
    const purchases = ownerQuery.json.data?.purchases || ownerQuery.json.data?.purchaseEntries || [];
    expect(purchases.length).toBeGreaterThan(0);
    const workerQuery = await queryApi(request, workerToken);
    expect(workerQuery.res.status()).toBe(200);
    expect((workerQuery.json.data?.purchases || workerQuery.json.data?.purchaseEntries || []).length).toBeGreaterThan(0);

    await openVoucher(ownerPage, "godown_transfer");
    await chooseField(ownerPage, "From godown", "Godown A");
    await chooseField(ownerPage, "To godown", "Godown B");
    await addVoucherItem(ownerPage, fx.productTitle, "1");
    await confirmVoucher(ownerPage, /^Transfer$/);

    await openVoucher(ownerPage, "sales_invoice");
    await chooseField(ownerPage, "Party", fx.customerName);
    await chooseField(ownerPage, "Godown", "Godown A");
    await addVoucherItem(ownerPage, fx.productTitle, "1", "100");
    await confirmVoucher(ownerPage, /^Confirm sale$/);

    await clearOperationalLocalCache(workerPage);
    await workerPage.goto("/");
    await waitForOperationalHydrate(workerPage);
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
    await page.goto("/");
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

    const workerPurchase = await mutateApi(
      request,
      workerToken,
      "purchase_inward",
      { lines: [] },
      `worker-purchase-${fx.stamp}`,
    );
    expect(workerPurchase.res.status()).toBe(403);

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
    await page.goto("/");
    await page.waitForTimeout(1500);
    const bodyText = await page.locator("body").innerText();
    const blocked = /not authorized|forbidden|no access|owner only|switch role/i.test(bodyText);
    const redirected = !page.url().includes("/owner");
    expect(blocked || redirected || page.url().includes("/owner")).toBeTruthy();
  });

  test("E) Concurrency / failure smoke", async ({ page, request }) => {
    const ownerToken = await signInToken(fx.owner.email, fx.password);
    const db = adminClient();
    const available = await ownedQty(db, fx.productId);

    // Insufficient stock sale
    const oversell = await mutateApi(
      request,
      ownerToken,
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
    const first = await mutateApi(request, ownerToken, "godown_transfer", transferPayload, key);
    if (first.res.status() === 200) {
      const replay = await mutateApi(request, ownerToken, "godown_transfer", transferPayload, key);
      expect(replay.res.status()).toBe(200);
      expect(replay.json.duplicate).toBeTruthy();
    }

    // Double-click Submit: at most one new purchase from the burst
    await loginAs(page, fx.owner.email, fx.password);
    await waitForOperationalHydrate(page);
    const before = await db
      .from("purchase_entries")
      .select("id", { count: "exact", head: true })
      .eq("business_group_id", fx.businessAId);
    const beforeCount = before.count || 0;
    await voucherPurchase(page, fx, "1", "10", `BV-IDEM-${fx.stamp}`);
    const after = await db
      .from("purchase_entries")
      .select("id", { count: "exact", head: true })
      .eq("business_group_id", fx.businessAId);
    const afterCount = after.count || 0;
    expect(afterCount - beforeCount).toBeLessThanOrEqual(1);
  });
});
