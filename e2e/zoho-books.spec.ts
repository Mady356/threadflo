import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
const base = process.env.PLAYWRIGHT_BASE_URL || "";
test.skip(
  process.env.THREADFLO_ZOHO_BROWSER_TEST !== "1" ||
    !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base),
  "Requires the credential-free isolated local server",
);
const evidence = process.env.THREADFLO_ZOHO_SCREENSHOT_DIR;
async function signIn(page: import("@playwright/test").Page) {
  await page.goto("/login");
  await page.waitForLoadState("networkidle");
  // A cold dev build may paint the SSR form before React owns its inputs.
  // Prove an ordinary UI control responds before filling controlled values.
  const password = page.locator('input[autocomplete="current-password"]');
  await expect
    .poll(
      async () => {
        if ((await password.getAttribute("type")) === "password")
          await page
            .getByRole("button", { name: "Show password", exact: true })
            .click();
        return password.getAttribute("type");
      },
      { timeout: 30000 },
    )
    .toBe("text");
  await page
    .getByRole("button", { name: "Hide password", exact: true })
    .click();
  await expect(password).toHaveAttribute("type", "password");
  await page
    .getByLabel("Email", { exact: true })
    .fill("zoho-ui-fixture@example.invalid");
  await page
    .locator('input[autocomplete="current-password"]')
    .fill("local-fixture-password");
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page).toHaveURL(/\/$/, { timeout: 30_000 });
}
const state = {
  configured: true,
  setupRequired: false,
  connection: {
    id: "99110000-0000-4000-8000-000000000001",
    status: "connected",
    organizationId: "100",
    organizationName: "Isolated QA Books (simulated)",
  },
  settings: {
    company_entity_id: "99110000-0000-4000-8000-000000000002",
    enabled: false,
  },
  branches: [
    { id: "99110000-0000-4000-8000-000000000002", name: "Isolated QA branch" },
  ],
  jobs: [
    {
      id: "99110000-0000-4000-8000-000000000003",
      kind: "purchase",
      record_id: "existing-purchase-id",
      status: "uncertain",
      error: "Earlier write outcome unknown. No second bill was sent.",
    },
  ],
  links: [],
  mappings: [
    {
      mapping_kind: "account",
      local_key: "sales",
      remote_id: "201",
      remote_label: "Reviewed sales account",
    },
  ],
  receipts: [],
};
test("unconfigured setup is honest, responsive and does not start OAuth or posting", async ({
  page,
  request,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/more/settings/bridge/zoho");
  await expect(
    page.getByRole("heading", { name: "Zoho Books", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/setup is not enabled for this workspace/),
  ).toBeVisible({ timeout: 30000 });
  await expect(
    page.getByRole("link", { name: "Connect Zoho Books", exact: true }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
  const unauthorized = await request.get("/api/bridge/cloud/worker", {
    maxRedirects: 0,
  });
  expect(unauthorized.status()).toBe(401);
  if (evidence) {
    await mkdir(evidence, { recursive: true });
    await page.screenshot({ path: `${evidence}/unconfigured.png` });
  }
});
test("review is paginated independently, automation needs approval and uncertain jobs only recheck original identity", async ({
  page,
}) => {
  const errors: string[] = [],
    writes: Record<string, any>[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page);
  await page.route("**/api/bridge/zoho**", async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      writes.push(body);
      return route.fulfill({ json: { saved: true } });
    }
    if (url.searchParams.get("local") === "1")
      return route.fulfill({
        json: {
          rows: [
            {
              id: "99110000-0000-4000-8000-000000000010",
              name: "Fixture local identity",
            },
          ],
          nextPage: null,
        },
      });
    const resource = url.searchParams.get("resource");
    if (resource === "customers")
      return route.fulfill({
        json: {
          rows: [
            {
              contact_id: url.searchParams.get("page") === "2" ? "102" : "101",
              contact_name:
                url.searchParams.get("page") === "2"
                  ? "Fixture Zoho identity on page two"
                  : "Other fixture identity",
            },
          ],
          nextPage: url.searchParams.get("page") === "2" ? null : 2,
        },
      });
    if (resource === "accounts")
      return route.fulfill({
        json: {
          rows: [{ account_id: "201", account_name: "Reviewed account" }],
          nextPage: null,
        },
      });
    if (resource === "items")
      return route.fulfill({
        json: {
          rows: [
            {
              item_id: "301",
              name: "Fixture existing item",
              sku: "UNCHANGED-CODE",
              unit: "pcs",
              stock_on_hand: 1,
            },
          ],
          nextPage: null,
        },
      });
    if (resource) return route.fulfill({ json: { rows: [], nextPage: null } });
    return route.fulfill({ json: state });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/more/settings/bridge/zoho");
  await expect(page.getByText("Isolated QA Books (simulated)")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Enable automatic posting", exact: true }),
  ).toBeDisabled();
  await page
    .getByLabel("Threadflo record", { exact: true })
    .selectOption("99110000-0000-4000-8000-000000000010");
  await page
    .getByRole("button", { name: "Next Zoho records", exact: true })
    .click();
  await expect(page.getByLabel("Zoho record", { exact: true })).toContainText(
    "page two",
  );
  await expect(
    page.getByLabel("Threadflo record", { exact: true }),
  ).toHaveValue("99110000-0000-4000-8000-000000000010");
  await page.getByLabel("Zoho record", { exact: true }).selectOption("102");
  await page
    .getByRole("button", { name: "Save reviewed link", exact: true })
    .click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toEqual({
    action: "link",
    kind: "customer",
    localId: "99110000-0000-4000-8000-000000000010",
    remoteId: "102",
  });
  await page
    .getByRole("button", { name: "Check existing Zoho record", exact: true })
    .click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1]).toEqual({ action: "retry", jobId: state.jobs[0].id });
  await page
    .getByRole("button", { name: "Read shop data", exact: true })
    .click();
  await expect(page.getByText("stock on hand: 1")).toBeVisible();
  await expect(page.getByText("UNCHANGED-CODE")).toBeVisible();
  for (const width of [360, 390, 430, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  }
  expect(errors).toEqual([]);
  expect(
    writes.some((w) =>
      ["configure", "capture_receipt", "apply_receipt"].includes(w.action),
    ),
  ).toBe(false);
  if (evidence) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: `${evidence}/connected-review-simulated.png`,
      fullPage: true,
    });
  }
});
test("load failure shows a recoverable state", async ({ page }) => {
  await signIn(page);
  let attempts = 0,
    fail = true;
  await page.route("**/api/bridge/zoho", async (route) => {
    attempts++;
    await route.fulfill(
      fail
        ? { status: 503, json: { error: "Fixture temporary backend failure" } }
        : { json: { ...state, configured: false, connection: null } },
    );
  });
  await page.goto("/more/settings/bridge/zoho");
  await expect(
    page.getByText("Fixture temporary backend failure", { exact: true }),
  ).toBeVisible();
  fail = false;
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(
    page.getByText(/setup is not enabled for this workspace/),
  ).toBeVisible({ timeout: 30000 });
  expect(attempts).toBeGreaterThanOrEqual(2);
});
