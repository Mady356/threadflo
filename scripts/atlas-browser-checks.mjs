// Shared with the founder fixture browser suite. Only reads and unsaved form interactions.
import assert from "node:assert/strict";
import { expect } from "@playwright/test";

export async function checkExplorer(page) {
  const opened = id => expect(page.locator('[data-atlas-id="' + id + '"]')).toBeVisible();
  const content = page.getByRole("article", { name: "Component overview" });
  const click = name => content.getByRole("link", { name }).click();
  const checkLayout = async () => assert(await page.evaluate(() =>
    document.documentElement.scrollWidth <= window.innerWidth), "Explorer must fit its viewport");
  await page.locator('[data-component="module:purchase"]').click();
  await opened("module:purchase");
  await expect(content).toContainText("Record supplier purchases and returns.");
  await checkLayout();
  await click(/Purchase Orders/);
  await opened("workflow:purchase.orders");
  await expect(content).toContainText("Proposed goal");
  await expect(content).toContainText("No exact Figma frame linked");
  await expect(page.getByRole("link", { name: /Propose assessment/ })).toHaveCount(0);
  await click(/Create a supplier order/);
  await opened("step:purchase.order-create");
  await page.goBack();
  await opened("workflow:purchase.orders");
  await page.goBack();
  await opened("module:purchase");
  await click(/Purchase Returns/);
  await opened("workflow:purchase.return");
  await click(/Return from two locations/);
  const child = "step:purchase.return-two-locations";
  await opened(child);
  await checkLayout();
  await expect(page.getByRole("navigation", { name: "Component path" })).toContainText("Purchase Returns");
  const links = content.getByRole("link", { name: /Open in Figma/ });
  await expect(links).toHaveCount(3);
  await expect(links.nth(1)).toHaveAttribute("href", /figma\.com\/design\/.*node-id=\d+-\d+$/);
  await page.getByRole("button", { name: /Rating guide/ }).click();
  await expect(page.getByRole("dialog", { name: "Goal progress" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByPlaceholder(/remember/)).toBeVisible();
  await page.getByRole("button", { name: "Close note" }).click();
  const aside = page.getByRole("complementary", { name: "Progress and discussion" });
  const discussion = aside.getByRole("link", { name: /^(Start|Resume) session$/ });
  const href = new URL(await discussion.getAttribute("href"), page.url());
  assert.equal(href.searchParams.get("component"), child);
  if (href.searchParams.get("session") === "new") {
    await discussion.click();
    const draft = page.getByRole("dialog", { name: "Start session" });
    await expect(draft).toBeVisible();
    await draft.getByRole("button", { name: "Cancel" }).click();
    await opened(child);
  }
  await aside.getByRole("link", { name: /History/ }).click();
  await expect(page.getByLabel("Filter by component")).toHaveValue(child);
  await page.goBack();
  await opened(child);
  await click(/Browse linked designs/);
  const designs = page.getByRole("region", { name: "Design index" });
  await expect(designs).toContainText("Return from two locations designs");
  await checkLayout();
  await page.getByRole("navigation", { name: "Map directories" }).getByRole("link", { name: "Audit" }).click();
  await page.getByRole("link", { name: /Inspect .* pages and handlers/ }).click();
  await page.getByLabel("Find a route").fill("living-map/atlas");
  await expect(page.getByRole("region", { name: "Page and handler index" })).toContainText("/api/internal/living-map/atlas");
  await checkLayout();
}
