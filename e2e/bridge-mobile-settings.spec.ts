import { expect, test } from "@playwright/test";

test.skip(process.env.BRIDGE_MOBILE_LOCAL_TEST !== "1", "Requires isolated database-free local test mode");

async function signIn(page: import("@playwright/test").Page) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("bridge-mobile@example.test");
  await page.locator('input[autocomplete="current-password"]').fill("local-test-password");
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page).toHaveURL(/\/$/, { timeout: 20_000 });
}

test("owner reaches Bridge pairing through current mobile Settings", async ({ page }) => {
  const runtimeErrors: string[] = [];
  page.on("pageerror", (error) => runtimeErrors.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400 && !response.url().includes("/api/workspace/bootstrap")) {
      runtimeErrors.push(`${response.status()} ${response.url()}`);
    }
  });
  await signIn(page);
  await page.goto("/more/settings");
  const bridgeRow = page.getByRole("link", { name: /Threadflo Bridge/ });
  await expect(bridgeRow).toContainText("Printers, barcodes and accounting software");
  await bridgeRow.click();
  await expect(page).toHaveURL(/\/more\/settings\/bridge$/);
  await expect(page.getByRole("heading", { name: "Threadflo Bridge" })).toBeVisible();
  await expect(page.getByText("Connected computers", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: /Connect (a|another) computer/, exact: true }).click();
  await expect(page.getByText("Install and open Threadflo Bridge on the computer.")).toBeVisible();
  await page.getByRole("button", { name: "Create pairing code", exact: true }).click();
  await expect(page.locator(".tf-bridge-code strong")).toHaveText(/^TF-[2-9A-HJKMNP-Z]{3}-[2-9A-HJKMNP-Z]{3}$/);
  await expect(page.getByText("This code can be used once and expires shortly.")).toBeVisible();
  expect(runtimeErrors).toEqual([]);
});

test("legacy Bridge URL redirects to the canonical mobile route", async ({ page }) => {
  await signIn(page);
  await page.goto("/settings/bridge");
  await expect(page).toHaveURL(/\/more\/settings\/bridge$/);
});

test("Bridge Settings has no horizontal overflow at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.goto("/more/settings/bridge");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
