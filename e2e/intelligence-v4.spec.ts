import { test, expect, type Page } from "@playwright/test";

/**
 * Intelligence v4 in a real browser against the isolated local API + PostgreSQL
 * fixture (see playwright.intelligence.config.ts). Only deliberate network
 * faults are injected; the planner is the labelled deterministic fixture.
 */
const OWNER = "30000000-0000-4000-8000-000000000001";
const BUSINESS = "30000000-0000-4000-8000-000000000002";
const BRANCH = "50000000-0000-4000-8000-000000000004";
const DOC_THREAD = "50000000-0000-4000-8000-000000000700";
const shots = process.env.INTELLIGENCE_SCREENSHOT_DIR || "/private/tmp";

async function setup(page: Page, baseURL: string) {
  const context = page.context();
  await context.setExtraHTTPHeaders({ "x-intelligence-test-token": process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN || "intelligence-local-test-only" });
  await context.addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: baseURL }]);
  await context.addInitScript(
    ([user, business, branch]) => {
      localStorage.setItem("satvaseekr-dev-auth-user", JSON.stringify({ id: user, businessId: business, name: "Test operator", email: "intelligence@example.invalid", role: "owner", source: "development" }));
      sessionStorage.setItem(`threadflo:active-entity:${user}:${business}`, branch);
    },
    [OWNER, BUSINESS, BRANCH],
  );
}
async function ask(page: Page, question: string) {
  const composer = page.getByRole("textbox", { name: "Ask about your business" });
  await composer.fill(question);
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.locator(".in-question").filter({ hasText: question }).last()).toBeVisible();
  await expect(page.getByText("Working…")).toHaveCount(0, { timeout: 30000 });
  return page.locator(".in-turn").last();
}
const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("Intelligence v4: attention, follow-ups, documents, due-date action, report findings and export", async ({ page, baseURL }) => {
  await setup(page, baseURL!);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(20000);

  // Landing: compact attention cards from deterministic rules, at three widths.
  for (const width of [390, 360, 1440]) {
    await page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 });
    await page.goto("/intelligence");
    await expect(page.getByRole("heading", { name: "Ask Threadflo" })).toBeVisible({ timeout: 60000 });
    await expect(page.getByLabel("Intelligence sections").getByRole("button")).toHaveText(["Ask","Explore","Map"]);
    const attention = page.getByRole("region", { name: "Needs attention" });
    await expect(attention.locator(".in-insight").first()).toBeVisible({ timeout: 30000 });
    expect(await noHorizontalScroll(page)).toBe(true);
    await page.screenshot({ path: `${shots}/intelligence-v4-landing-${width}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const attention = page.getByRole("region", { name: "Needs attention" });
  await expect(attention.locator(".in-insight").filter({ hasText: "past its due date" })).toBeVisible();
  // "See all" asks in the conversation, where each card shows how it was found.
  await attention.getByRole("button", { name: /See all/ }).click();
  await page.getByRole("button", { name: "Send question" }).click();
  const all = page.locator(".in-turn").last();
  const overdue = all.locator(".in-insight").filter({ hasText: "past its due date" });
  await overdue.getByText("How this was found").click();
  await expect(overdue.getByText("jobs-overdue-v1", { exact: false })).toBeVisible();
  await expect(all.locator(".in-insight").filter({ hasText: "unsold for 60 days" })).toContainText("newer product");
  await page.screenshot({ path: `${shots}/intelligence-v4-attention-390.png`, fullPage: true });
  await page.getByRole("button", { name: "New chat" }).click();

  // Questions and structured follow-ups.
  let turn = await ask(page, "Which sarees haven't sold in the last 60 days?");
  await expect(turn.locator(".in-product-row").first()).toBeVisible();
  await expect(turn.locator(".in-product-row .in-chip", { hasText: "Newer stock" }).first()).toBeVisible();
  await expect(turn.locator(".in-findings")).toContainText("arrived during it");
  await page.screenshot({ path: `${shots}/intelligence-v4-unsold-390.png`, fullPage: true });
  turn = await ask(page, "What about last month?");
  await expect(turn.locator(".in-answer > p").first()).toContainText("Category: Sarees");
  // The two ambiguous category spellings are seeded in a fixed October window.
  turn = await ask(page, "How are suites sales from 2026-10-01 to 2026-10-12?");
  await expect(turn.getByRole("button", { name: "Suits", exact: true })).toBeVisible();
  await turn.getByRole("button", { name: "Suits", exact: true }).click();
  await expect(page.locator(".in-turn").last().locator(".in-answer > p").first()).toContainText("Category: Suits");
  turn = await ask(page, "What should I pay attention to today?");
  await expect(turn.locator(".in-insight").first()).toBeVisible();
  turn = await ask(page, "Prepare a production job for these selected items.");
  await expect(turn).toContainText("isn’t available in Ask");

  // Due-date action: attach a sent job, prepare, apply through the secure control.
  await page.getByRole("button", { name: "New chat" }).click();
  await page.getByRole("button", { name: "Attach to this conversation" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Production job/ }).click();
  await page.getByRole("dialog").getByLabel("Search records").fill("V4-401");
  await page.getByRole("dialog").getByRole("button", { name: "Search records" }).click();
  await page.getByRole("dialog").locator(".in-row").filter({ hasText: "JI/V4-401" }).click();
  await page.getByRole("button", { name: "Change due date" }).click();
  const due = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
  await page.getByRole("dialog").getByLabel("New due date").fill(due);
  await page.getByRole("dialog").getByRole("button", { name: "Review change" }).click();
  const card = page.locator(".in-proposal").last();
  await expect(card).toContainText("Change job due date");
  await expect(card).toContainText("no message is sent to the karigar");
  await page.screenshot({ path: `${shots}/intelligence-v4-due-proposal-390.png`, fullPage: true });
  // Deliberately lose the apply response after the server commits.
  let dropped = false;
  await page.route("**/api/intelligence/workspace?*", async (route) => {
    const body = route.request().postDataJSON();
    if (body?.action === "proposal" && body.command === "apply" && !dropped) {
      dropped = true;
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      await route.abort("failed");
      return;
    }
    await route.continue();
  });
  page.once("dialog", (dialog) => dialog.accept());
  await card.getByRole("button", { name: "Apply change", exact: true }).click();
  await expect(card.getByText("Outcome not yet confirmed", { exact: false })).toBeVisible();
  await expect(card.getByRole("button", { name: "Edit date" })).toHaveCount(0);
  await card.getByRole("button", { name: "Check status" }).click();
  await expect(card.getByRole("status").filter({ hasText: /^Applied/ })).toBeVisible();
  await page.unroute("**/api/intelligence/workspace?*");
  await page.screenshot({ path: `${shots}/intelligence-v4-due-applied-390.png`, fullPage: true });

  // Document understanding on an analysed invoice; injected text stays inert.
  await page.goto(`/intelligence?chat=${DOC_THREAD}`);
  await expect(page.locator(".in-context")).toContainText("SB-77 invoice.pdf");
  turn = await ask(page, "What is the delivery charge on this invoice?");
  await expect(turn.locator(".in-doc")).toContainText("Page 2");
  await expect(turn.locator(".in-chip").first()).toContainText("needs review");
  turn = await ask(page, "Does this invoice total match the recorded purchase?");
  await expect(turn.locator(".in-compare tr[data-status='differs']").filter({ hasText: "Delivery charge" })).toContainText("₹450");
  await expect(page.locator(".in-proposal")).toHaveCount(0);
  await page.screenshot({ path: `${shots}/intelligence-v4-document-390.png`, fullPage: true });

  // Reports: findings, provenance and CSV export from the same snapshot.
  await page.getByRole("button",{name:"Chat history",exact:true}).click();
  await page.getByRole("dialog").getByRole("button", { name: "Reports",exact:true }).click();
  await page.locator(".in-reports .in-row").filter({ hasText: "Slow-moving stock" }).click();
  await expect(page.locator(".in-findings")).toContainText("at least 10 available");
  await page.getByText("How we counted").click();
  await expect(page.locator(".in-provenance")).toContainText("recorded-v2.1");
  // The fixture API needs a test header that browser-initiated downloads do not send; fetch the same URL.
  const href = await page.getByRole("link", { name: "Export CSV" }).getAttribute("href");
  const exported = await page.request.get(href!);
  expect(exported.status()).toBe(200);
  expect(exported.headers()["content-type"]).toContain("text/csv");
  expect(exported.headers()["content-disposition"]).toContain("attachment");
  const csv = await exported.text();
  expect(csv).toContain('"Calculation rules","recorded-v2.1"');
  expect(csv).toContain('"Slow cotton kurta"');
  await page.screenshot({ path: `${shots}/intelligence-v4-report-390.png`, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  expect(await noHorizontalScroll(page)).toBe(true);
  await page.screenshot({ path: `${shots}/intelligence-v4-report-1440.png`, fullPage: true });
  expect(errors).toEqual([]);
});
