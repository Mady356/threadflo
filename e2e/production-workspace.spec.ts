import { test, expect } from "@playwright/test";
const entity = "00000000-0000-4000-8000-000000000004";
test("isolated database: mobile overview, contextual worker creation, autosave, receipt and reconciliation", async ({
  page,
  context,
  baseURL,
}) => {
  page.setDefaultTimeout(15000);
  page.setDefaultNavigationTimeout(45000);
  test.skip(
    !process.env.THREADFLO_PRODUCTION_TEST_TOKEN,
    "Requires an explicitly configured isolated Production server",
  );
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  await context.setExtraHTTPHeaders({
    "x-production-test-token": process.env.THREADFLO_PRODUCTION_TEST_TOKEN!,
  });
  await context.addCookies([
    { name: "satvaseekr_dev_auth", value: "1", url: baseURL! },
  ]);
  await context.addInitScript(() =>
    localStorage.setItem(
      "satvaseekr-dev-auth-user",
      JSON.stringify({
        id: "00000000-0000-4000-8000-000000000001",
        email: "production-fixture@example.invalid",
        name: "Fixture owner",
        businessId: "00000000-0000-4000-8000-000000000002",
        businessName: "Isolated Production fixture",
        role: "owner",
        source: "development",
      }),
    ),
  );
  const errors: string[] = [];
  const productionRequests: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/production/"))
      productionRequests.push(`${request.method()} ${url.pathname}`);
  });
  await page.setViewportSize({ width: 390, height: 844 });
  let releaseLoading!: () => void;
  const loadingGate = new Promise<void>((resolve) => {
    releaseLoading = resolve;
  });
  await page.route("**/api/production/home?*", async (route) => {
    await loadingGate;
    await route.continue();
  });
  await page.goto(`/production?entity=${entity}`);
  await expect(
    page.getByRole("status").filter({hasText:/Loading/}),
  ).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/production-loading-390.png",
    animations: "disabled",
  });
  releaseLoading();
  await expect(page.locator(".pr-job-row").first()).toBeVisible({timeout:15000});
  await expect(
    page.getByRole("button", { name: "New job", exact: true }),
  ).toBeVisible({ timeout: 15000 });
  await page.unroute("**/api/production/home?*");
  await page.screenshot({ path: "/private/tmp/production-overview-390.png" });
  await page
    .getByPlaceholder("Search job no., worker or item")
    .fill("no-such-fictional-worker");
  await expect(
    page.getByRole("heading", { name: /No jobs match/ }),
  ).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/production-no-match-390.png",
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Clear search" }).click();
  await page.getByRole("button", { name: "New job", exact: true }).click();
  await page.getByLabel("Worker", { exact: true }).click();
  const dialog = page.getByRole("dialog");
  const name = `UI Worker ${Date.now()}`;
  await dialog.getByPlaceholder("Worker name or mobile").fill(name);
  await page.screenshot({
    path: "/private/tmp/production-worker-390.png",
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: "Create and select" }).click();
  await expect(page.getByLabel("Worker", { exact: true })).toContainText(name);
  await expect(page.locator(".pr-header")).toContainText("Saved");
  await page.getByLabel("Production step").selectOption("Embroidery");
  await expect(page.locator(".pr-header")).toContainText("Saved");
  await page.screenshot({ path: "/private/tmp/production-draft-390.png" });
  await page
    .getByRole("button", { name: "Back to Production", exact: true })
    .click();
  await page.getByPlaceholder("Search job no., worker or item").fill(name); // Draft is independent of job search.
  await page.reload();
  await expect(
    page.getByRole("button", { name: "New job", exact: true }),
  ).toBeVisible();
  const data = await page.evaluate(
    async (e) => (await fetch(`/api/production/workspace?entity=${e}`)).json(),
    entity,
  );
  expect(
    data.jobs.some(
      (j: any) =>
        j.status === "draft" &&
        data.workers.find((w: any) => w.id === j.worker)?.name === name,
    ),
  ).toBe(true);
  const emptyEntity = data.entities.find(
    (e: any) => e.name === "Empty Production fixture",
  );
  if (emptyEntity) {
    await page.goto(`/production?entity=${emptyEntity.id}`);
    await expect(
      page.getByRole("button", { name: "New job", exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: "/private/tmp/production-empty-390.png" });
  }
  const partial = data.jobs.find(
    (j: any) =>
      j.mode === "same" &&
      j.outputs.reduce((sum: number, o: any) => sum + o.returned, 0) === 17 &&
      j.status === "active",
  );
  if (partial) {
    await page.goto(`/production?entity=${entity}&job=${partial.id}`);
    await expect(
      page.getByRole("button", { name: "Receive items", exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: "/private/tmp/production-partial-390.png" });
  }
  const active = data.jobs.find(
    (j: any) =>
      j.status === "active" &&
      j.mode === "same" &&
      j.inputs.some((i:any)=>i.name==="KUR-001 M") && j.outputs.some((o: any) => o.returned < o.quantity),
  );
  expect(active).toBeTruthy();
  await page.goto(`/production?entity=${entity}&job=${active.id}`);
  await expect(
    page.getByRole("button", { name: "Receive items", exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: "/private/tmp/production-issued-390.png" });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole("button", { name: "Receive items", exact: true })
    .click();
  await expect(
    dialog.getByRole("heading", { name: "Receive items" }),
  ).toBeVisible();
  const qty = dialog.getByRole("spinbutton").first();
  await expect(qty).toHaveValue("");
  await dialog.getByRole("button", { name: /Receive all remaining/ }).click();
  await page.screenshot({
    path: "/private/tmp/production-ordinary-receipt-390.png",
  });
  await dialog
    .getByRole("button", { name: "Hold some", exact: true })
    .first()
    .click();
  await dialog.getByRole("button", { name: "Hold all", exact: true }).click();
  await expect(
    dialog.getByRole("button", { name: /Accept all.*clears/ }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: /Accept all/ }).click();
  await expect(dialog.getByLabel("Hold KUR-001 M")).toHaveValue("0");
  await page.screenshot({ path: "/private/tmp/production-receipt-390.png" });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page
    .getByRole("button", { name: "Receive items", exact: true })
    .click();
  await expect(dialog.getByRole("spinbutton").first()).toHaveValue("");
  await dialog.getByRole("button", { name: /Receive all remaining/ }).click();
  productionRequests.length = 0;
  await dialog.getByRole("button", { name: /Record receipt/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText("Receipt recorded.", { exact: true }),
  ).toBeVisible();
  expect(productionRequests.filter((request) => request === "POST /api/production/workspace")).toHaveLength(1);
  // Older isolated fixture RPCs omit stockChanges and use one authoritative refresh.
  expect(productionRequests.filter((request) => request.startsWith("GET /api/production/")).length).toBeLessThanOrEqual(1);
  await page.screenshot({
    path: "/private/tmp/production-completed-390.png",
    animations: "disabled",
  });
  const different = data.jobs.find(
    (j: any) => j.mode === "different" && j.status === "active",
  );
  await page.goto(`/production?entity=${entity}&job=${different.id}`);
  await expect(
    page.getByRole("button", { name: "Reconcile materials", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/production-transformation-390.png",
  });
  await page
    .getByRole("button", { name: "Reconcile materials", exact: true })
    .click();
  await expect(
    dialog.getByText(
      "Cumulative totals to date. Only new differences are recorded.",
    ),
  ).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/production-materials-390.png",
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  const heldJob = data.jobs.find(
    (j: any) =>
      j.mode === "same" &&
      j.status === "active" &&
      j.outputs.every((o: any) => o.returned === o.quantity) &&
      data.stocks.some(
        (s: any) =>
          s.metadata.productionJob === j.id &&
          s.quantity > 0 &&
          s.metadata.condition === "held" &&
          !s.metadata.rework,
      ),
  );
  expect(heldJob).toBeTruthy();
  await page.goto(`/production?entity=${entity}&job=${heldJob.id}`);
  await expect(
    page.getByRole("button", { name: "Review held item", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/production-held-only-390.png",
    animations: "disabled",
  });
  await page
    .getByRole("button", { name: "Review held item", exact: true })
    .click();
  await expect(dialog.getByText(/Current location:/)).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/production-held-review-390.png",
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await page.goto(`/production?entity=${entity}`);
  await expect(page.locator(".pr-actions")).toHaveCount(0);
  await page.goto(`/more/products/stock-move?entity=${entity}`);
  await expect(page.getByText(/Record goods already moved/)).toBeVisible({timeout:30000});
  await page
    .getByLabel("From", { exact: true })
    .selectOption(data.locations[0].id);
  await page
    .getByLabel("To", { exact: true })
    .selectOption(data.locations[0].id);
  await expect(page.getByText(/Pick a different destination/)).toBeVisible();
  await page.screenshot({ path: "/private/tmp/item-master-move-390.png" });
  await page.goto(`/production?entity=${entity}`);
  for (const viewport of [
    { width: 360, height: 640 },
    { width: 1440, height: 1000 },
  ]) {
    await page.setViewportSize(viewport);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `/private/tmp/production-overview-${viewport.width}.png`,
    });
  }
  await expect(page.locator("[data-nextjs-dialog]")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  // Fault injection wraps the real API: commit succeeds, only the response is lost.
  let lostOperation = "";
  let dropped = false;
  await page.route("**/api/production/workspace", async (route) => {
    if (
      route.request().method() === "POST" &&
      !dropped &&
      route.request().postDataJSON().command.action === "save"
    ) {
      dropped = true;
      lostOperation = route.request().postDataJSON().command.operationId;
      await route.fetch();
      await route.abort("failed");
    } else await route.continue();
  });
  await page.getByRole("button", { name: "New job", exact: true }).click();
  await page.getByLabel("Worker", { exact: true }).click();
  await dialog
    .getByRole("button")
    .filter({ hasText: "Ramesh" })
    .first()
    .click();
  await expect(
    page.getByRole("button", { name: "Check save status", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/production-uncertain-390.png",
    animations: "disabled",
  });
  await page
    .getByRole("button", { name: "Check save status", exact: true })
    .click();
  await expect(page.locator(".pr-header")).toContainText("Saved");
  expect(lostOperation).toBeTruthy();
  const recovered = await page.evaluate(
    async ({ entity, id }) =>
      (
        await fetch(
          `/api/production/workspace?entity=${entity}&operation=${id}`,
        )
      ).json(),
    { entity, id: lostOperation },
  );
  expect(recovered.status).toBe("committed");
  await page.unroute("**/api/production/workspace");
  await page
    .getByRole("button", { name: "Back to Production", exact: true })
    .click();
  await page.getByRole("button", { name: "New job", exact: true }).click();
  await page.getByLabel("Worker", { exact: true }).click();
  await context.setOffline(true);
  await dialog
    .getByRole("button")
    .filter({ hasText: "Ramesh" })
    .first()
    .click();
  await expect(page.getByText(/Not sent. Reconnect/)).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/production-not-sent-390.png",
    animations: "disabled",
  });
  await context.setOffline(false);
  await page.getByRole("button", { name: "Try saving draft again" }).click();
  await expect(page.locator(".pr-header")).toContainText("Saved");
  expect(errors).toEqual([]);
});
