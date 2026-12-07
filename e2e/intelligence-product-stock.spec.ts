import { test, expect } from "@playwright/test";

const OWNER = "30000000-0000-4000-8000-000000000001";
const BUSINESS = "30000000-0000-4000-8000-000000000002";
const BRANCH = "50000000-0000-4000-8000-000000000004";
const LOCATION = "50000000-0000-4000-8000-000000000005";
const OUTSIDE = "50000000-0000-4000-8000-000000000094";

test("owner checks boutique stock, reviews the evidence and retains an Advertising request", async ({ page, baseURL, playwright }) => {
  const noSession = await playwright.request.newContext({ baseURL });
  expect((await noSession.get(`/api/intelligence/product-stock?view=choices&entity=${BRANCH}`)).status()).toBe(401);
  await noSession.dispose();
  await page.context().setExtraHTTPHeaders({ "x-intelligence-test-token": process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN || "intelligence-local-test-only" });
  await page.context().addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: baseURL! }]);
  await page.addInitScript(({ owner, business, branch }) => {
    localStorage.setItem("satvaseekr-dev-auth-user", JSON.stringify({ id: owner, businessId: business, name: "Fixture owner", email: "fixture@example.invalid", role: "owner", source: "development" }));
    sessionStorage.setItem(`threadflo:active-entity:${owner}:${business}`, branch);
  }, { owner: OWNER, business: BUSINESS, branch: BRANCH });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/intelligence");
  await page.getByRole("button", { name: "Product & Stock", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Product & Stock", exact: true })).toBeVisible({ timeout: 90_000 });
  await page.getByRole("combobox", { name: "Inventory location" }).selectOption(LOCATION, { timeout: 15_000 });
  await page.getByText("Inspect selected products", { exact: true }).click();
  await page.getByRole("listbox", { name: "Products to check" }).selectOption({ label: "Slow cotton kurta · pcs" }, { timeout: 15_000 });
  await page.getByRole("button", { name: "Investigate evidence" }).click();
  await expect(page.getByRole("status")).toContainText("Review older stock");
  await page.getByRole("button", { name: "Check stock" }).click();
  const card = page.getByRole("article").filter({ hasText: "Review older stock" });
  await expect(card).toContainText("Slow cotton kurta");
  await card.getByText("Calculations and source records").click();
  await expect(card).toContainText("Historical availability is unavailable");
  await expect(card.getByRole("link", { name: "Open product", exact: true })).toHaveAttribute("href", /\/more\/products\//);
  await card.getByRole("button", { name: "Approve recommendation" }).click();
  await card.getByRole("button", { name: "Request Advertising review" }).click();
  await expect(page.getByRole("status")).toHaveText("Advertising review request saved.");
  await page.reload();
  await card.getByText("Case history", { exact: true }).click();
  await expect(card.getByText(/Advertising review requested/)).toBeVisible();
  for (const width of [360, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  expect((await page.request.get(`/api/intelligence/product-stock?view=cases&entity=${OUTSIDE}&location=${LOCATION}`)).status()).toBe(403);
  expect((await page.request.post("/api/intelligence/product-stock", { headers: { origin: "https://invalid.example" }, data: { action: "monitor", scopes: [] } })).status()).toBe(403);
  await page.getByText("Review branch monitoring policy", { exact: true }).click();
  await page.getByLabel("Recorded unit", { exact: true }).fill("pcs");
  await page.getByLabel("Stock age in days", { exact: true }).fill("45");
  await page.getByLabel("Minimum available quantity", { exact: true }).fill("3");
  await page.getByLabel("Maximum recorded sales", { exact: true }).fill("2");
  await page.getByRole("button", { name: "Approve branch policy" }).click();
  await expect(page.getByText("Policy revision 1 recorded.")).toBeVisible();
  await page.getByRole("button", { name: "Review location catalogue" }).click();
  await expect(page.getByText(/Catalogue review (queued|complete) · [1-4] scopes checked/)).toBeVisible({ timeout: 40_000 });
  expect(errors).toEqual([]);
});
