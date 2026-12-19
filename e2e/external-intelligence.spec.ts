import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";

/**
 * External Intelligence V1 end to end on the local synthetic demo:
 * operator access, the three decision cases, review persistence across refresh,
 * import replay and the agent read interface. Screenshots go to
 * docs/external-intelligence/screenshots.
 */
const token = process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN || "external-intelligence-local-demo";
const shots = "docs/external-intelligence/screenshots";
const MERCHANT_DEMO = "30000000-0000-4000-8000-0000000000c1";
const MERCHANT_OTHER = "30000000-0000-4000-8000-0000000000c2";
const dbUrl = "postgresql://postgres@127.0.0.1:55441/threadflo_intelligence_20261001";

test.describe.configure({ mode: "serial" });

test.beforeAll(() => {
  execFileSync("node", ["--import", "tsx", "scripts/external-intelligence-seed.ts"], { env: { ...process.env, THREADFLO_INTELLIGENCE_TEST_DATABASE_URL: dbUrl }, stdio: "inherit" });
});

async function signIn(page: Page) {
  // Ordinary local sign-in. Retried because a click before hydration does nothing.
  await expect(async () => {
    if (!page.url().includes("/login")) await page.goto("/login");
    await page.getByLabel("Email", { exact: true }).fill("founder@example.invalid");
    await page.locator('input[autocomplete="current-password"]').fill("local-demo-only");
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });
  }).toPass({ timeout: 120_000 });
}
async function as(page: Page, persona: "operator" | "merchant") {
  await page.goto(`/internal/intelligence/external/local-session?as=${persona}&token=${token}`);
}
/** app/loading.tsx streams first, so notFound() renders the 404 page inside a 200 response. */
async function expectNotFound(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByText("This page could not be found.")).toBeVisible();
  await expect(page.getByText("External Intelligence")).toHaveCount(0);
  await expect(page.getByTestId("investigations")).toHaveCount(0);
}
async function openCase(page: Page, decision: RegExp) {
  await page.goto("/internal/intelligence/external");
  await page.getByTestId("investigations").getByRole("link").filter({ hasText: decision }).click({ timeout: 30_000 });
  // The case route can compile for longer than the 5 s default under `next dev`.
  await expect(page.getByTestId("decision-support")).toBeVisible({ timeout: 30_000 });
}

test("signed-in users who are not operators get not found", async ({ page }) => {
  expect((await page.request.get("/api/internal/intelligence/external")).status()).toBe(401);
  await signIn(page);
  await expectNotFound(page, "/internal/intelligence/external");
  expect((await page.request.get("/api/internal/intelligence/external")).status()).toBe(404);
  await as(page, "merchant");
  await expectNotFound(page, "/internal/intelligence/external");
  expect((await page.request.get(`/api/internal/intelligence/external/findings?merchant=${MERCHANT_DEMO}`)).status()).toBe(404);
  const post = await page.request.post("/api/internal/intelligence/external", { data: { business_id: MERCHANT_DEMO, decision: "x", evidence_class: "observed" } });
  expect(post.status()).toBe(404);
  expect((await page.goto(`/internal/intelligence/external/local-session?as=operator&token=wrong-token`))!.status()).toBe(404);
});

test("fit question worth testing: propose a test and it survives refresh", async ({ page }) => {
  await signIn(page);
  await as(page, "operator");
  await expect(page.getByTestId("investigations").getByRole("link")).toHaveCount(3);
  await page.screenshot({ path: `${shots}/01-investigations.png`, fullPage: true });

  await openCase(page, /Washed denim cap/);
  await expect(page.getByTestId("synthetic-banner")).toBeVisible();
  await expect(page.getByTestId("decision-support")).toContainText("2 dated independent buyer voices and a verified page gap support proposing a test");
  await expect(page.getByTestId("buyer-voices")).toHaveText("2");
  await expect(page.getByTestId("people-said")).toContainText("4 buyer mentions → 2 dated independent voices · 1 undated (not counted)");
  await expect(page.getByTestId("people-said")).toContainText("Counted once. Also seen as 1 copy");
  await expect(page.getByTestId("people-said").locator('[data-undated="true"]')).toContainText("Undated: not counted");
  await expect(page.getByTestId("discarded")).toContainText("Cleveland Indians");
  await expect(page.getByTestId("contrary")).toContainText("strap adjusts");
  await expect(page.getByTestId("catalogue-vs-external")).toContainText("fit: page does not answer it (verified); research adds 2 dated independent buyer voices (plus 1 undated, not counted)");
  await expect(page.getByTestId("source-comparison").locator('tr[data-source="youtube"]')).toContainText("10 of 20");

  await page.getByLabel("Finding").selectOption("fit");
  await page.getByLabel("Propose a test").check();
  await page.getByLabel("Reason").fill("Two independent buyers ask about head size and the verified page omits it. One buyer disagrees because the strap adjusts.");
  await page.getByLabel("Primary outcome to measure").fill("Fit-related inquiries per 100 product-page visits");
  await page.getByLabel("Comparison").fill("Classic cotton cap with a verified head-size range vs its current page");
  await page.getByRole("button", { name: "Save review" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Review saved." })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("current-verdicts")).toContainText("Propose a test");
  await expect(page.getByTestId("current-verdicts")).toContainText("Fit-related inquiries per 100 product-page visits");
  await expect(page.getByTestId("current-verdicts")).toContainText("Commercial impact: unmeasured");
  await page.screenshot({ path: `${shots}/02-fit-question-worth-testing.png`, fullPage: true });

  // Replaying the researcher's file through the screen changes nothing.
  await page.getByLabel("Run file").setInputFiles("fixtures/external-intelligence/fit-question-worth-testing.json");
  await expect(page.getByTestId("import-status")).toContainText("already imported. Nothing changed.");
  await page.reload();
  await expect(page.getByTestId("buyer-voices")).toHaveText("2");
  await expect(page.getByTestId("scope")).toContainText("1 run imported");

  const findings = await (await page.request.get(`/api/internal/intelligence/external/findings?merchant=${MERCHANT_DEMO}`)).json();
  expect(findings.findings).toHaveLength(1);
  expect(findings.findings[0]).toMatchObject({ finding: { theme: "fit", verdict: "propose_test", rule_outcome: "supports_test" }, commercial_impact: "unmeasured" });
  expect((await (await page.request.get(`/api/internal/intelligence/external/findings?merchant=${MERCHANT_OTHER}`)).json()).findings).toEqual([]);
});

test("promising-looking finding is dismissed after deduplication", async ({ page }) => {
  await signIn(page);
  await as(page, "operator");
  await openCase(page, /colour fastness/);
  await expect(page.getByTestId("people-said")).toContainText("4 buyer mentions → 1 dated independent voice");
  await expect(page.getByTestId("decision-support")).toContainText("A lead worth more evidence (1 dated independent buyer voice)");
  await page.getByLabel("Finding").selectOption("colour_fastness");
  await page.getByLabel("Dismiss").check();
  await page.getByLabel("Reason").fill("Four mentions are one buyer: her comment, a repost, a Reddit link to it, and her repeating it. Not enough to act on.");
  await page.getByRole("button", { name: "Save review" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Review saved." })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("current-verdicts")).toContainText("Dismiss");
  await page.screenshot({ path: `${shots}/03-dismissed-after-dedup.png`, fullPage: true });
});

test("too little evidence: coverage unknown, no decision", async ({ page }) => {
  await signIn(page);
  await as(page, "operator");
  await openCase(page, /thin run/);
  await expect(page.getByTestId("decision-support")).toContainText("Too little evidence to decide, and coverage is unknown.");
  await expect(page.getByTestId("coverage")).toHaveAttribute("data-status", "unknown");
  await expect(page.getByTestId("independence")).toContainText("youtube “baseball caps India”: retrieval failed");
  await expect(page.getByTestId("catalogue")).toContainText("Unverified");
  await page.getByLabel("Investigate further").check();
  await page.getByLabel("Reason").fill("Retry YouTube within the free call budget and verify the storefront before judging.");
  await page.getByRole("button", { name: "Save review" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Review saved." })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("current-verdicts")).toContainText("Investigate further");
  await page.screenshot({ path: `${shots}/04-too-little-evidence.png`, fullPage: true });
});

test("open an investigation for a merchant with no connected apps", async ({ page }) => {
  await signIn(page);
  await as(page, "operator");
  await page.goto("/internal/intelligence/external");
  await page.getByLabel("Merchant").selectOption(MERCHANT_OTHER);
  await page.getByLabel("Products in scope").fill("Trucker cap https://example.com/synthetic/shop/trucker-cap");
  await page.getByLabel("Evidence").selectOption("synthetic_demo");
  await page.getByRole("button", { name: "Open investigation" }).click();
  await page.waitForURL(/\/internal\/intelligence\/external\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("scope")).toContainText("Second Merchant (synthetic)");
  await expect(page.getByTestId("scope")).toContainText("Works without Shopify, Meta or chat connections");
  await expect(page.getByTestId("decision-support")).toContainText("Too little evidence to decide.");
  await page.getByLabel("Run file").setInputFiles("fixtures/external-intelligence/fit-question-worth-testing.json");
  await expect(page.getByTestId("import-status")).toContainText("Imported run demo-fit-2026-12-10 (8 items)");
  await page.reload();
  await expect(page.getByTestId("buyer-voices")).toHaveText("2");
});
