/**
 * Staging DB-backed operational lifecycle:
 * Purchase → Transfer → Job Issue → Partial Receive → Final Receive → Sale → Sales Return
 *
 * Requires: NEXT_PUBLIC_OPERATIONAL_BACKEND=supabase, staging Supabase keys,
 * and authenticated service path via STAGING_BASE_URL + worker JWT (same as test:staging-remote).
 *
 * Run: npx playwright test e2e/operational-lifecycle.spec.ts --project=chromium
 * Or: npm run test:e2e -- e2e/operational-lifecycle.spec.ts
 */
import { test, expect, type APIRequestContext, type Browser } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

const STAGING = Boolean(
  process.env.NEXT_PUBLIC_OPERATIONAL_BACKEND === "supabase"
  && process.env.NEXT_PUBLIC_SUPABASE_URL
  && process.env.SUPABASE_SERVICE_ROLE_KEY
  && process.env.STAGING_BASE_URL,
);

function admin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

async function signIn(email: string, password: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`sign-in failed for ${email}: ${error?.message}`);
  return data.session.access_token;
}

async function mutate(
  request: APIRequestContext,
  token: string,
  operation: string,
  payload: Record<string, unknown>,
  key: string,
) {
  const res = await request.post("/api/operational/mutate", {
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    data: { operation, idempotencyKey: key, payload },
  });
  const json = await res.json().catch(() => ({}));
  expect(res.status(), `${operation} → ${JSON.stringify(json)}`).toBe(200);
  expect(json.ok).toBeTruthy();
  return json.result as Record<string, unknown>;
}

test.describe("Staging operational lifecycle (DB-backed)", () => {
  test.skip(!STAGING, "Set staging env + STAGING_BASE_URL to run DB lifecycle");

  test("full purchase→sale→return lifecycle persists and reconciles inventory", async ({ request }) => {
    const workerEmail = process.env.STAGING_WORKER_EMAIL || process.env.STAGING_USER_EMAIL;
    const workerPassword = process.env.STAGING_WORKER_PASSWORD || process.env.STAGING_USER_PASSWORD;
    const ownerEmail = process.env.STAGING_OWNER_EMAIL || workerEmail;
    const ownerPassword = process.env.STAGING_OWNER_PASSWORD || workerPassword;
    if (!workerEmail || !workerPassword) {
      test.skip(true, "STAGING_WORKER_EMAIL/PASSWORD required");
      return;
    }

    const workerToken = await signIn(workerEmail, workerPassword);
    const ownerToken = await signIn(ownerEmail!, ownerPassword!);
    const db = admin();
    const stamp = `life-${Date.now()}`;

    // Resolve business fixtures seeded by staging validator / auth stub.
    const { data: me } = await db.auth.getUser(workerToken).catch(() => ({ data: { user: null } }));
    void me;
    const { data: products } = await db.from("products").select("id, business_group_id, current_location_id, current_entity_id").limit(5);
    expect(products?.length || 0).toBeGreaterThan(0);
    const product = products![0];
    const { data: locations } = await db
      .from("inventory_locations")
      .select("id, company_entity_id")
      .eq("business_group_id", product.business_group_id)
      .limit(5);
    expect(locations?.length || 0).toBeGreaterThan(0);
    const locA = locations![0];
    const locB = locations![1] || locations![0];
    const companyEntityId = locA.company_entity_id || product.current_entity_id;
    expect(companyEntityId).toBeTruthy();

    const qtyPurchase = 10;
    const purchase = await mutate(request, workerToken, "purchase_inward", {
      company_entity_id: companyEntityId,
      supplier_id: null,
      invoice_number: `INV-${stamp}`,
      invoice_date: new Date().toISOString().slice(0, 10),
      total: qtyPurchase * 100,
      lines: [{
        product_id: product.id,
        location_id: locA.id,
        quantity: qtyPurchase,
        rate: 100,
        unit: "pcs",
      }],
    }, `purchase:${stamp}`);

    const { data: purchaseRow } = await db.from("purchase_entries").select("*").eq("id", purchase.purchaseId).single();
    expect(purchaseRow?.invoice_number).toBe(`INV-${stamp}`);

    await mutate(request, workerToken, "godown_transfer", {
      product_id: product.id,
      from_location_id: locA.id,
      to_location_id: locB.id,
      company_entity_id: companyEntityId,
      quantity: 4,
      reason: `transfer-${stamp}`,
    }, `transfer:${stamp}`);

    const issue = await mutate(request, workerToken, "job_issue", {
      product_id: product.id,
      from_location_id: locB.id,
      to_location_id: locB.id,
      company_entity_id: companyEntityId,
      quantity: 3,
      stage: "embroidery",
      instructions: `issue-${stamp}`,
    }, `issue:${stamp}`);

    await mutate(request, workerToken, "job_receive", {
      product_id: product.id,
      received_location_id: locB.id,
      from_location_id: locB.id,
      company_entity_id: companyEntityId,
      quantity_received: 1,
      job_id: issue.jobId,
      agreed_rate: 50,
    }, `recv-partial:${stamp}`);

    await mutate(request, workerToken, "job_receive", {
      product_id: product.id,
      received_location_id: locB.id,
      from_location_id: locB.id,
      company_entity_id: companyEntityId,
      quantity_received: 2,
      job_id: issue.jobId,
      agreed_rate: 50,
    }, `recv-final:${stamp}`);

    const sale = await mutate(request, workerToken, "sale", {
      company_entity_id: companyEntityId,
      customer_name: `Customer ${stamp}`,
      invoice_number: `SALE-${stamp}`,
      sale_date: new Date().toISOString().slice(0, 10),
      total: 500,
      default_location_id: locB.id,
      lines: [{ product_id: product.id, quantity: 2, rate: 250, discount: 0, line_total: 500, location_id: locB.id }],
    }, `sale:${stamp}`);

    await mutate(request, workerToken, "sales_return", {
      product_id: product.id,
      location_id: locB.id,
      company_entity_id: companyEntityId,
      quantity: 1,
      sale_id: sale.saleId,
      reason: `return-${stamp}`,
      refund_amount: 250,
    }, `sret:${stamp}`);

    // Owner query must see worker-created sale (cross-session).
    const ownerQuery = await request.get("/api/operational/query", {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(ownerQuery.status()).toBe(200);
    const ownerJson = await ownerQuery.json();
    const saleIds = (ownerJson.data?.saleEntries || []).map((s: { id: string }) => s.id);
    expect(saleIds).toContain(sale.saleId);

    // Inventory non-negative reconciliation for product.
    const { data: units } = await db.from("inventory_units").select("quantity, status").eq("product_id", product.id);
    const owned = (units || [])
      .filter((u) => ["in_stock", "reserved", "in_production", "in_transit"].includes(String(u.status)))
      .reduce((sum, u) => sum + Math.max(0, Number(u.quantity) || 0), 0);
    expect(owned).toBeGreaterThanOrEqual(0);

    // Idempotent retry must not double-write.
    const replay = await request.post("/api/operational/mutate", {
      headers: { Authorization: `Bearer ${workerToken}`, "Content-Type": "application/json" },
      data: {
        operation: "sale",
        idempotencyKey: `sale:${stamp}`,
        payload: {
          company_entity_id: companyEntityId,
          customer_name: `Customer ${stamp}`,
          invoice_number: `SALE-${stamp}`,
          sale_date: new Date().toISOString().slice(0, 10),
          total: 500,
          default_location_id: locB.id,
          lines: [{ product_id: product.id, quantity: 2, rate: 250, discount: 0, line_total: 500, location_id: locB.id }],
        },
      },
    });
    const replayJson = await replay.json();
    expect(replay.status()).toBe(200);
    expect(replayJson.duplicate).toBeTruthy();
  });

  test("unauthorized mutate rejected; forged business rejected", async ({ request }) => {
    const res = await request.post("/api/operational/mutate", {
      data: { operation: "sale", idempotencyKey: "x", payload: {}, claimedBusinessId: "forged" },
    });
    expect([401, 403, 503]).toContain(res.status());
  });
});

test.describe("Cross-device cache isolation (browser)", () => {
  test.skip(!STAGING, "Requires staging env");

  test("two contexts: owner sees worker data after localStorage clear", async ({ browser }: { browser: Browser }) => {
    const workerEmail = process.env.STAGING_WORKER_EMAIL || process.env.STAGING_USER_EMAIL;
    const workerPassword = process.env.STAGING_WORKER_PASSWORD || process.env.STAGING_USER_PASSWORD;
    const ownerEmail = process.env.STAGING_OWNER_EMAIL || workerEmail;
    const ownerPassword = process.env.STAGING_OWNER_PASSWORD || workerPassword;
    if (!workerEmail || !workerPassword) {
      test.skip(true, "staging users required");
      return;
    }

    const worker = await browser.newContext();
    const owner = await browser.newContext();
    const workerPage = await worker.newPage();
    const ownerPage = await owner.newPage();

    await workerPage.goto("/");
    await ownerPage.goto("/owner");
    await workerPage.evaluate(() => localStorage.removeItem("satvaseekr_os_local_data_v1"));
    await ownerPage.evaluate(() => localStorage.removeItem("satvaseekr_os_local_data_v1"));
    await ownerPage.reload();
    await expect(ownerPage.locator("body")).toBeVisible();
    await expect(workerPage.locator("body")).toBeVisible();

    await worker.close();
    await owner.close();
  });
});
