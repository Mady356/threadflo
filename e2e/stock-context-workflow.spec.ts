import { test, expect } from "@playwright/test";
test("Item Master stock context records one durable transfer", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(
    !process.env.THREADFLO_PRODUCTION_TEST_TOKEN,
    "Requires isolated local fixture server",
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
        businessId: "00000000-0000-4000-8000-000000000002",
        email: "fixture@example.invalid",
        name: "Fixture owner",
        role: "owner",
        source: "development",
      }),
    ),
  );
  const entity = "00000000-0000-4000-8000-000000000004";
  const before = await (
    await context.request.get(`/api/production/workspace?entity=${entity}`)
  ).json();
  const stock = before.stocks.find(
    (s: any) =>
      s.sku === "KURTA-TEST" &&
      s.status === "in_stock" &&
      s.quantity >= 2 &&
      s.metadata.condition !== "held",
  );
  expect(stock).toBeTruthy();
  const destination = before.locations.find(
    (l: any) => l.id !== stock.location_id && l.company_entity_id === entity,
  );
  expect(destination).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    `/more/products/stock-move?entity=${entity}&product=${stock.product_id}&location=${stock.location_id}`,
  );
  await expect(page.getByText(/Record goods already moved/)).toBeVisible({
    timeout: 45000,
  });
  await page
    .getByLabel("From", { exact: true })
    .selectOption(stock.location_id);
  await page.getByLabel("To", { exact: true }).selectOption(destination.id);
  // When quality/lot partitions coexist, explicitly select a single eligible source.
  if ((await page.getByLabel("Physical quantity moved").count()) === 0) {
    await page
      .getByPlaceholder("Search item name, code or barcode")
      .fill("KURTA-TEST");
    await page.locator(`button[data-stock-id="${stock.id}"]`).click();
  }
  await page.getByLabel("Physical quantity moved").fill("1");
  await page.screenshot({ path: "/private/tmp/item-master-transfer-390.png" });
  const saved = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/production/workspace") &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: /Record move/ }).click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  const body = await response.json();
  expect(body.action).toBe("move");
  await expect(page.getByText(/Stock move recorded/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Record move/ })).toHaveCount(
    0,
  );
  const after = await (
    await context.request.get(`/api/production/workspace?entity=${entity}`)
  ).json();
  const total = (data: any, location: string) =>
    data.stocks
      .filter(
        (s: any) =>
          s.product_id === stock.product_id && s.location_id === location,
      )
      .reduce((n: number, s: any) => n + Number(s.quantity), 0);
  expect(total(after, stock.location_id)).toBe(
    total(before, stock.location_id) - 1,
  );
  expect(total(after, destination.id)).toBe(total(before, destination.id) + 1);
  await page.reload();
  const persisted = await (
    await context.request.get(`/api/production/workspace?entity=${entity}`)
  ).json();
  expect(total(persisted, destination.id)).toBe(total(after, destination.id));
});
