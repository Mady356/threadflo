import { expect, test } from "@playwright/test";

// Run against npm run dev:test, never against a production account/database:
// BRIDGE_ROUTING_LOCAL_TEST=1 PLAYWRIGHT_SKIP_WEBSERVER=1
// PLAYWRIGHT_BASE_URL=http://127.0.0.1:3000 npx playwright test e2e/bridge-routing.spec.ts --project=chromium
test.skip(process.env.BRIDGE_ROUTING_LOCAL_TEST !== "1", "Requires database-free local test mode");

for (const width of [1440, 390]) {
  test(`Bridge keeps its own layout from login through navigation (${width}px)`, async ({ page, baseURL }) => {
    expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
    await page.setViewportSize({ width, height: 1000 });
    const errors: string[] = [];
    const workspaceRequests: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => {
      if (request.url().includes("/api/workspace/bootstrap")) workspaceRequests.push(request.url());
    });
    await page.goto("/login", { waitUntil: "networkidle" });
    await expect(page).toHaveTitle("Threadflo Bridge");
    await page.getByLabel("Email", { exact: true }).fill("bridge-routing@example.test");
    await page.locator('input[autocomplete="current-password"]').fill("local-test-password");
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await expect(page.locator(".br-root")).toBeVisible();
    await expect(page.locator(".tf-app")).toHaveCount(0);
    const printerLink = width > 600
      ? page.locator(".br-side").getByRole("link", { name: "Printers & Barcodes", exact: true })
      : page.locator(".br-mobile-tabbar").getByRole("link", { name: "Printers", exact: true });
    await printerLink.click();
    await expect(page).toHaveURL(/\/printers$/);
    await expect(page.locator(".br-root")).toBeVisible();
    await expect(page.getByText("This page is unavailable", { exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.locator(".br-root")).toBeVisible();
    await expect(page).toHaveTitle("Threadflo Bridge");
    expect(errors).toEqual([]);
    expect(workspaceRequests).toEqual([]);
  });
}
