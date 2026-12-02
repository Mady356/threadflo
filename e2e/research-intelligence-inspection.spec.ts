import { expect, test } from "@playwright/test";

const path = "/internal/research/intelligence";
test("research access opens the synthetic source-to-report inspection", async ({ page, context }) => {
  const base = process.env.PLAYWRIGHT_BASE_URL;
  test.skip(!base, "Run against the local Research Explorer fixture stack");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await context.addCookies([{ name: "research_dev_user", value: "user-nobody", url: base! }]);
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "This page could not be found." })).toBeVisible();
  await expect(page.getByText("Synthetic sample data")).toHaveCount(0);

  await context.addCookies([{ name: "research_dev_user", value: "user-alice", url: base! }]);
  await page.goto(path);
  await expect(page).toHaveTitle(/Intelligence inspection/);
  await expect(page.getByText("Synthetic sample data", { exact: false })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Datasets, fields and collection coverage" })).toBeVisible();
  await page.locator("summary").filter({ hasText: /\d+ fields/ }).first().click();
  await expect(page.locator("details[open] code").first()).toBeVisible();

  await page.getByRole("link", { name: "Normalized entities" }).click();
  await expect(page.getByRole("heading", { name: "Normalized entities" })).toBeVisible();
  await page.locator("summary").first().click();
  await page.getByRole("link", { name: "Open original record" }).click();
  await expect(page.getByRole("heading", { name: "Original provider records" })).toBeVisible();
  const source = page.locator(`[id="${new URL(page.url()).hash.slice(1)}"]`);
  await expect(source).toBeVisible();
  await source.locator("summary").click();
  await expect(source.locator("pre")).toContainText("payloadHash");

  await page.getByRole("link", { name: "Relationships" }).click();
  await expect(page.getByRole("heading", { name: "Verified relationships" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Candidate relationships" })).toBeVisible();
  await page.getByRole("link", { name: "Missing information" }).click();
  await expect(page.getByText(/bank statement evidence/)).toBeVisible();

  await page.getByRole("link", { name: "Reports" }).click();
  await expect(page.getByText(/Product sales · [1-9]\d* rows/)).toBeVisible();
  await expect(page.getByText(/Inventory health · [1-9]\d* rows/)).toBeVisible();
  await expect(page.getByText(/Order and payment reconciliation · [1-9]\d* rows/)).toBeVisible();
  await expect(page.getByText(/Courier delivery performance · [1-9]\d* rows/)).toBeVisible();
  await page.getByLabel("From (UTC)").fill("2026-10-01");
  await page.getByLabel("Before (UTC)").fill("2026-10-02");
  await page.getByRole("button", { name: "Apply window" }).click();
  await expect(page.getByText(/Product sales · 0 rows/)).toBeVisible();
  expect(errors).toEqual([]);
});
