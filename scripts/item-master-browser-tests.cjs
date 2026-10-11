// Real loopback PostgreSQL/API persistence. Only workspace bootstrap and the
// optional catalogue thumbnail batch are fixture adapters, explicitly below.
const { chromium, expect: baseExpect } = require("@playwright/test");
const expect = baseExpect.configure({ timeout: 30000 });
const { createHash, randomUUID } = require("node:crypto");
const base = "http://localhost:3143",
  id = (n) => `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    extraHTTPHeaders: {
      "x-passport-test-token": "item-master-local-test-only",
    },
  });
  await context.addCookies([
    { name: "satvaseekr_dev_auth", value: "1", url: base },
  ]);
  await context.addInitScript(
    ({ entity }) =>
      localStorage.setItem(
        "satvaseekr_os_local_data_v1",
        JSON.stringify({ activeEntityId: entity }),
      ),
    { entity: id(4) },
  );
  await context.addInitScript(
    ({ u, b }) =>
      localStorage.setItem(
        "satvaseekr-dev-auth-user",
        JSON.stringify({
          id: u,
          businessId: b,
          name: "Isolated QA",
          email: "qa@example.invalid",
          role: "owner",
          source: "development",
        }),
      ),
    { u: id(1), b: id(2) },
  );
  const page = await context.newPage(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/workspace/bootstrap", (r) =>
    r.fulfill({
      json: {
        user: { id: id(1), role: "owner" },
        business: { id: id(3), name: "Isolated Item Master QA" },
        entities: [{ id: id(4), name: "Main Store branch" }],
        locations: [
          { id: id(5), company_entity_id: id(4), name: "Main Store" },
        ],
        activeEntityId: id(4),
      },
    }),
  );
  await page.route("**/api/capture/profiles?*", async (route) => {
    const data = await (
      await context.request.get(`${base}/api/products/${id(6)}/passport`)
    ).json();
    await route.fulfill({
      json: {
        rows: [
          {
            productId: id(6),
            profileId: id(7),
            selected: [],
            photoUrl: `/api/products/${id(6)}/passport/photo/overview?profile=${id(7)}`,
          },
        ],
        next: null,
      },
    });
  });
  const api = `${base}/api/products/${id(6)}/passport`;
  await page.goto(`${base}/more/products/${id(6)}`);
  await expect(
    page.getByRole("heading", { name: "Kanjivaram Saree — isolated fixture" }),
  ).toBeVisible({ timeout: 60000 });
  await expect(
    page.getByRole("button", { name: "Overview", exact: true }),
  ).toBeVisible();
  const original = await (
    await context.request.get(`${api}/photo/overview?profile=${id(7)}`)
  ).body();
  const hash = (b) => createHash("sha256").update(b).digest("hex");
  for (const width of [360, 390, 412, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator(".im-hero img")).toBeVisible();
    await page.locator(".im-hero img").evaluate((img) => img.decode());
    expect(
      await page
        .locator(".im-product")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await page.screenshot({
      path: `/private/tmp/item-master-overview-${width}.png`,
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Stock", exact: true }).click();
  await expect(page.getByText("With Ravi", { exact: false })).toBeVisible();
  await expect(page.getByText("12 on hand · pcs")).toBeVisible();
  await page.screenshot({ path: "/private/tmp/item-master-stock-390.png" });
  await page.getByRole("button", { name: "Pricing", exact: true }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const priceSheet = page.getByRole("dialog", { name: "Edit selling price" });
  await priceSheet.getByRole("spinbutton").fill("10100");
  await priceSheet
    .getByRole("button", { name: "Save price", exact: true })
    .click();
  await expect(priceSheet).toHaveCount(0);
  await expect(page.getByText("₹10,100.00").first()).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Pricing", exact: true }).click();
  await expect(page.getByText("₹10,100.00").first()).toBeVisible();
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await page.getByRole("button", { name: /Codes & labels Stable/ }).click();
  await expect(
    page.getByRole("img", { name: "Barcode KS-1023-MR" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Print / reprint labels" }).click();
  await expect(
    page.getByRole("dialog", { name: "Print labels" }),
  ).toBeVisible();
  await page.screenshot({ path: "/private/tmp/item-master-print-390.png" });
  await page
    .getByRole("dialog", { name: "Print labels" })
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Code correction safeguards" })
    .click();
  await expect(
    page.getByText(
      "This code may appear on printed labels and historical records. Direct editing is disabled.",
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Keep existing code" }).click();
  await page.getByRole("button", { name: "Back to previous view" }).click();
  await page
    .getByRole("button", { name: /Colour/ })
    .first()
    .click();
  await page.getByRole("button", { name: "More colours", exact: true }).click();
  await page.getByRole("button", { name: "Red", exact: true }).click();
  await page.getByRole("button", { name: "Save colour", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /Colour Red Reviewed/ }),
  ).toBeVisible();
  expect(
    hash(
      await (
        await context.request.get(`${api}/photo/overview?profile=${id(7)}`)
      ).body(),
    ),
  ).toBe(hash(original));
  const current = await (await context.request.get(api)).json();
  const denied = await context.request.post(`${base}/api/item-master`, {
    headers: { "x-passport-test-role": "sales" },
    data: {
      action: "price",
      product: id(6),
      amount: 1,
      revision: 0,
      operationId: randomUUID(),
    },
  });
  expect(denied.status()).toBe(403);
  expect(
    (
      await context.request.get(`${base}/api/item-master?product=${id(99)}`)
    ).status(),
  ).toBe(404);
  expect(
    (
      await context.request.get(`${api}/photo/supplier_doc?profile=${id(7)}`)
    ).status(),
  ).toBe(404);
  await page.goto(`${base}/more/products`);
  await expect(
    page.getByRole("button", { name: /Kanjivaram Saree/ }),
  ).toBeVisible({ timeout: 60000 });
  await page.getByPlaceholder("Search by name, code or category").fill("RTS10");
  await expect(
    page.getByRole("button", { name: /Kanjivaram Saree/ }),
  ).toBeVisible();
  await page.screenshot({ path: "/private/tmp/item-master-directory-390.png" });
  await page.getByRole("button", { name: /Kanjivaram Saree/ }).click();
  await expect(page.locator("dialog .im-product")).toBeVisible();
  await page
    .locator("dialog")
    .getByRole("button", { name: "Back to previous view" })
    .click();
  await expect(page.locator("dialog")).toHaveCount(0);
  await expect(
    page.getByPlaceholder("Search by name, code or category"),
  ).toHaveValue("RTS10");
  await page.goto(`${base}/more/products/new`);
  await page
    .getByLabel("Product name", { exact: true })
    .fill("New catalogue QA " + Date.now());
  await page.getByRole("button", { name: "Create basic item" }).click();
  await expect(page.getByText("Code pending", { exact: true })).toBeVisible({
    timeout: 30000,
  });
  await expect(
    page.getByRole("button", { name: "Add first photo" }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByText("Code pending", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
  console.log(
    "PASS real API/browser create/reload, price edit/reload, colour review and unchanged source bytes, scoped denial, valid barcode preview (not printer proof), directory search/modal return, 360/390/412/768/1440 layouts, no page errors.",
  );
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
