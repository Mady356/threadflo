import { expect, test, type Page } from "@playwright/test";

/** Combined decision investigations: founder-only, read-only. Runs with the External Intelligence e2e config. */
const token = process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN || "external-intelligence-local-demo";
const shots = process.env.DECISION_SCREENSHOTS; // set to a folder to refresh the docs screenshots
const SECTIONS = ["question", "internal-facts", "external-facts", "sources-card", "calculations", "assumptions", "explanations", "missing", "confidence", "action"];

test.describe.configure({ mode: "serial" });

async function signIn(page: Page) {
  await expect(async () => {
    if (!page.url().includes("/login")) await page.goto("/login");
    await page.getByLabel("Email", { exact: true }).fill("founder@example.invalid");
    await page.locator('input[autocomplete="current-password"]').fill("local-demo-only");
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });
  }).toPass({ timeout: 120_000 });
}
const as = (page: Page, persona: "operator" | "merchant") => page.goto(`/internal/intelligence/external/local-session?as=${persona}&token=${token}`);

test("a merchant cannot see decision investigations or their API", async ({ page }) => {
  await signIn(page);
  await as(page, "merchant");
  for (const path of ["/internal/intelligence/external/decisions", "/internal/intelligence/external/decisions/saffron-lane-pricing-webcode"]) {
    await page.goto(path);
    await expect(page.getByText("This page could not be found.")).toBeVisible();
    await expect(page.getByTestId("evidence-note")).toHaveCount(0);
  }
  expect((await page.request.get("/api/internal/intelligence/external/decisions")).status()).toBe(404);
});

test("the founder reaches the investigations from the External Intelligence screen", async ({ page }) => {
  await signIn(page);
  await as(page, "operator");
  await page.goto("/internal/intelligence/external");
  await page.getByTestId("decision-investigations-link").click();
  await expect(page).toHaveURL(/\/decisions$/);
  await expect(page.getByTestId("evidence-note")).toContainText("SYNTHETIC");
  await expect(page.locator('[data-testid^="case-saffron-lane-"]')).toHaveCount(8);
  await expect(page.locator('[data-testid^="case-kumaon-knits-"]')).toHaveCount(4);
  if (shots) await page.screenshot({ path: `${shots}/01-decision-list.png`, fullPage: true });
  const api = await page.request.get("/api/internal/intelligence/external/decisions?merchant=kumaon-knits");
  expect(api.status()).toBe(200);
  const body = await api.json();
  expect(body.cases).toHaveLength(4);
  expect(body.guard).toEqual([]);
});

const CASES = [
  ["saffron-lane-reorder-slc-cls-olv", "02-reorder"],
  ["saffron-lane-missing-inventory-slc-trk-blk-l", "03-missing-inventory"],
  ["saffron-lane-pricing-webcode", "04-pricing"],
  ["saffron-lane-colours-designs", "05-colours-designs"],
  ["saffron-lane-advertising", "06-advertising"],
  ["saffron-lane-presentation", "07-presentation"],
  ["saffron-lane-decline-trucker", "08-decline"],
  ["saffron-lane-cash-tied-up", "09-cash-tied-up"],
  ["kumaon-knits-advertising", "10-threadflo-only-advertising"],
] as const;

for (const [slug, shot] of CASES) {
  test(`every section is shown and evidence kinds stay apart: ${slug}`, async ({ page }) => {
    await signIn(page);
    await as(page, "operator");
    await page.goto(`/internal/intelligence/external/decisions/${slug}`);
    for (const s of SECTIONS) await expect(page.getByTestId(s)).toBeVisible();
    await expect(page.getByTestId("rule-problems")).toHaveCount(0); // no evidence-rule problems
    // Competitor listings only ever appear as competitive observations, on the external side.
    await expect(page.getByTestId("internal-facts").locator('[data-provenance="observed_public_listing"]')).toHaveCount(0);
    await expect(page.getByTestId("external-facts").locator('[data-provenance="observed_public_listing"]:not([data-basis="competitive_observation"])')).toHaveCount(0);
    await expect(page.getByTestId("external-facts").locator('[data-basis="customer_demand"]')).toHaveCount(0);
    // Read only: nothing on the page can act.
    await expect(page.locator("main button, article button, form")).toHaveCount(0);
    await expect(page.getByTestId("action")).toContainText(/not executed|No action/);
    if (shots) await page.screenshot({ path: `${shots}/${shot}.png`, fullPage: true });
  });
}
