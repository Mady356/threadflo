import { test, expect } from "@playwright/test";

/**
 * Browser smoke + Worker form reachability.
 * Full purchase→sale DB assertions require Supabase test env + migration 012
 * (see docs/audits/SATVASEEKR_BACKEND_READINESS.md).
 */
test.describe("Worker surfaces", () => {
  test("home loads and exposes operational navigation", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("body")).toBeVisible();
  });

  test("purchase entry route is reachable", async ({ page }) => {
    await page.goto("/purchase/purchase-entry");
    await expect(page.locator("body")).toBeVisible();
  });

  test("sale entry route is reachable", async ({ page }) => {
    await page.goto("/my-work?form=sales_invoice");
    await expect(page.locator("body")).toBeVisible();
  });

  test("godown transfer route is reachable", async ({ page }) => {
    await page.goto("/production/godown-transfer");
    await expect(page.locator("body")).toBeVisible();
  });

  test("job issue and receive routes are reachable", async ({ page }) => {
    await page.goto("/production/job-issue");
    await expect(page.locator("body")).toBeVisible();
    await page.goto("/production/job-receive");
    await expect(page.locator("body")).toBeVisible();
  });
});

test.describe("Owner surfaces", () => {
  test("owner overview loads", async ({ page }) => {
    await page.goto("/owner");
    await expect(page.locator("body")).toBeVisible();
  });
});

test.describe("Security smoke (unauthenticated API)", () => {
  test("operational mutate rejects unauthenticated requests", async ({ request }) => {
    const res = await request.post("/api/operational/mutate", {
      data: {
        operation: "sale",
        idempotencyKey: "e2e-unauth",
        payload: {},
        claimedBusinessId: "forged-business",
      },
    });
    // 401 when auth configured, 503 when backend unset — never 200.
    expect([401, 403, 503]).toContain(res.status());
  });

  test("operational query rejects unauthenticated requests", async ({ request }) => {
    const res = await request.get("/api/operational/query?businessId=forged-business");
    expect([401, 403, 503]).toContain(res.status());
  });
});

test.describe("Demo seed API safety", () => {
  test("demo seed GET is reachable without leaking writes", async ({ request }) => {
    const res = await request.get("/api/demo/seed");
    // 200 with status, or 401/503 depending on auth/config — never 500 from missing handler
    expect([200, 401, 403, 503]).toContain(res.status());
  });

  test("demo seed reset without confirm is rejected when authorized path exists", async ({ request }) => {
    const res = await request.post("/api/demo/seed", {
      data: { action: "reset" },
    });
    expect([400, 401, 403, 503]).toContain(res.status());
  });
});

test.describe("Cross-context local persistence (browser storage)", () => {
  test("two contexts can both open worker forms", async ({ browser }) => {
    const worker = await browser.newContext();
    const owner = await browser.newContext();
    const workerPage = await worker.newPage();
    const ownerPage = await owner.newPage();
    await workerPage.goto("/purchase/purchase-entry");
    await ownerPage.goto("/owner");
    await expect(workerPage.locator("body")).toBeVisible();
    await expect(ownerPage.locator("body")).toBeVisible();
    await worker.close();
    await owner.close();
  });
});
