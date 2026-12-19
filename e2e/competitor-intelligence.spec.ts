import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";

/**
 * Competitor intelligence V2 in the External Intelligence review screen:
 * the three observed studies (caps, sarees, T-shirts), the caps study's two
 * collection dates, and a founder verdict on the caps hypothesis.
 * Screenshots go to docs/competitor-intelligence/screenshots.
 */
const token = process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN || "external-intelligence-local-demo";
const shots = "docs/competitor-intelligence/screenshots";
const dbUrl = "postgresql://postgres@127.0.0.1:55441/threadflo_intelligence_20261001";

test.describe.configure({ mode: "serial" });

test.beforeAll(() => {
  const env = { ...process.env, THREADFLO_INTELLIGENCE_TEST_DATABASE_URL: dbUrl };
  execFileSync("node", ["--import", "tsx", "scripts/external-intelligence-seed.ts"], { env, stdio: "inherit" });
  execFileSync("node", ["--import", "tsx", "scripts/competitor-intelligence-seed.ts"], { env, stdio: "inherit" });
});

test.afterAll(() => {
  execFileSync("node", ["--import", "tsx", "scripts/competitor-intelligence-seed.ts", "--reset"], { env: { ...process.env, THREADFLO_INTELLIGENCE_TEST_DATABASE_URL: dbUrl }, stdio: "inherit" });
});

async function signInAsOperator(page: Page) {
  await expect(async () => {
    if (!page.url().includes("/login")) await page.goto("/login");
    await page.getByLabel("Email", { exact: true }).fill("founder@example.invalid");
    await page.locator('input[autocomplete="current-password"]').fill("local-demo-only");
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });
  }).toPass({ timeout: 120_000 });
  await page.goto(`/internal/intelligence/external/local-session?as=operator&token=${token}`);
}
async function openStudy(page: Page, decision: RegExp) {
  await page.goto("/internal/intelligence/external");
  await page.getByTestId("investigations").getByRole("link").filter({ hasText: decision }).click({ timeout: 30_000 });
  await expect(page.getByTestId("decision-support")).toBeVisible();
}

test("caps study: anchor gap, competitor statements, contrary buyer sample, two collection dates", async ({ page }) => {
  await signInAsOperator(page);
  await page.goto("/internal/intelligence/external");
  await expect(page.getByTestId("investigations")).toContainText("Bonkers Corner");
  await page.screenshot({ path: `${shots}/01-investigations.png`, fullPage: true });

  await openStudy(page, /Webcode Cap page change/);
  const catalogue = page.getByTestId("catalogue");
  await expect(catalogue).toContainText("Webcode Cap");
  await expect(catalogue).toContainText(/sizing: Not stated/i);
  await expect(catalogue).toContainText("size chart opens empty");
  // Competitor pages are seller statements: shown per theme, never counted as buyer demand.
  await expect(page.getByTestId("people-said").locator('[data-theme="sizing"]')).toContainText("circumfrence 54 cm");
  await expect(page.getByTestId("buyer-voices")).toHaveText("0");
  await expect(page.getByTestId("contrary")).toContainText("2 positive and 0 negative mentions of sizing");
  await expect(page.getByTestId("discarded")).toContainText("Snippets are never used as evidence");
  // The recollection left two competitors unread, so coverage is unknown rather than complete.
  await expect(page.getByTestId("coverage")).toHaveAttribute("data-status", "unknown");
  await page.screenshot({ path: `${shots}/02-caps-review.png`, fullPage: true });

  await page.getByLabel("Finding").selectOption("sizing");
  await page.getByLabel("Investigate further").check();
  await page.getByLabel("Reason").fill("Two of two qualifying competitors state measurements and the anchor's size chart is empty, but the only buyer sample says fit was fine. Run the measurement test before rollout.");
  await page.getByRole("button", { name: "Save review" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Review saved." })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("current-verdicts")).toContainText("Investigate further");
  await page.screenshot({ path: `${shots}/03-caps-verdict.png`, fullPage: true });
});

test("saree and T-shirt studies import as observed evidence with their rejected matches", async ({ page }) => {
  await signInAsOperator(page);
  await openStudy(page, /Sonchampa/);
  await expect(page.getByTestId("catalogue")).toContainText(/returns: Partly/i);
  await expect(page.getByTestId("people-said").locator('[data-theme="returns"]')).toContainText("7-day returns");
  await expect(page.getByTestId("discarded")).toContainText("a different market tier");
  await page.screenshot({ path: `${shots}/04-sarees-review.png`, fullPage: true });

  await openStudy(page, /black basic tee/);
  await expect(page.getByTestId("catalogue")).toContainText("Black Basic T-Shirt");
  await page.screenshot({ path: `${shots}/05-tshirts-review.png`, fullPage: true });
});

test("automatic V3 study: competitors chosen by the pipeline, unseen sections left unknown", async ({ page }) => {
  await signInAsOperator(page);
  await openStudy(page, /Turbo Blaze Cap/);
  await expect(page.getByTestId("catalogue")).toContainText("Turbo Blaze Cap");
  // Static HTML cannot see delivery widgets: unknown, not "does not state".
  await expect(page.getByTestId("catalogue")).toContainText(/delivery: Not checked/i);
  await expect(page.getByTestId("people-said").locator('[data-theme="sizing"]')).toContainText("Bluorng");
  await expect(page.getByTestId("discarded")).toContainText("a different market tier");
  await expect(page.getByTestId("evidence-kinds")).toBeVisible();
  await expect(page.getByTestId("kind-measured")).toContainText("0");
  await page.screenshot({ path: `${shots}/06-auto-cap-review.png`, fullPage: true });
});
