const { chromium, expect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
const fixture = require("./fixtures/design-fidelity.cjs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = "/private/tmp/threadflo-sales-v2-qa/plan-list";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
fs.mkdirSync(out, { recursive: true });
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    await context.addCookies([
      { name: "satvaseekr_dev_auth", value: "1", url: base },
    ]);
    await context.addInitScript(
      ({ store }) => {
        localStorage.setItem(
          "satvaseekr-dev-auth-user",
          JSON.stringify({
            id: "u-owner",
            businessId: "demo-palki-2026",
            name: "Fictional owner",
            email: "fixture@example.invalid",
            role: "owner",
            source: "development",
          }),
        );
        localStorage.setItem(
          "satvaseekr_os_local_data_v1",
          JSON.stringify(store),
        );
      },
      { store: fixture.initialStore },
    );
    const plans = ["planned", "planned", "active", "unavailable", "closed"].map(
      (workState, index) => ({
        id: fixture.id(2200 + index),
        entity: fixture.entity,
        reference: [
          "PRD-310",
          "PRD-108",
          "PRD-101",
          "PRD-unknown",
          "PRD-closed",
        ][index],
        name: [
          "Aditi · custom lehenga",
          "Arjun · embroidered kurtas",
          "Meera · festive order",
          "Actual history unavailable",
          "Closed original plan",
        ][index],
        sourceReference: [
          "SO-2048",
          "SO-2055",
          "SO-212",
          "SO-unknown",
          "SO-closed",
        ][index],
        workType: "Embroidery",
        due: "",
        revision: 1,
        status: index === 4 ? "closed" : "planned",
        workState: index === 4 ? "issued" : workState,
        items: [
          {
            id: fixture.id(2210 + index),
            description: "Actual requested kurta",
            quantity: index ? 4 : 1,
            unit: "pcs",
            instructions: {
              text: "Original saved specifications",
              version: 1,
              attachmentIds: [],
            },
          },
        ],
      }),
    );
    const page = await context.newPage(),
      errors = [],
      consoleErrors = [],
      captures = [];
    let mode = "ready",
      posts = 0;
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (["error", "warning"].includes(m.type())) consoleErrors.push(m.text());
    });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (req.method() !== "GET") posts++;
      if (url.pathname === "/api/workspace/bootstrap")
        return route.fulfill({
          json: {
            user: { id: "u-owner", role: "owner" },
            business: fixture.initialStore.businessGroup,
            entities: fixture.initialStore.companyEntities,
            locations: fixture.locations,
            activeEntityId: fixture.entity,
          },
        });
      if (url.pathname === "/api/production/home")
        return route.fulfill({ json: fixture.production });
      if (url.pathname === "/api/production/orders") {
        if (mode === "loading") await new Promise((r) => setTimeout(r, 1200));
        if (mode === "error")
          return route.fulfill({
            status: 503,
            json: { error: "Plans unavailable, no balance is inferred" },
          });
        if (mode === "malformed")
          return route.fulfill({ json: { orders: [null], pending: [] } });
        if (url.searchParams.has("id"))
          return route.fulfill({
            json: {
              orders: plans.filter((p) => p.id === url.searchParams.get("id")),
              pending: [],
            },
          });
        return route.fulfill({
          json: {
            orders: mode === "empty" ? [] : plans,
            pending: [],
            next: null,
          },
        });
      }
      if (url.pathname === "/api/production/orders/history")
        return route.fulfill({ json: { jobs: [], next: null } });
      return route.fulfill({ json: {} });
    });
    async function shot(name) {
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
        return document.fonts.ready;
      });
      await page
        .locator(".tf-app img")
        .evaluateAll((images) =>
          Promise.all(images.map((image) => image.decode())),
        );
      await page.screenshot({
        path: `${out}/${name}.png`,
        animations: "disabled",
      });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      captures.push(name);
    }
    await page.goto(base + "/production?section=orders");
    await expect(
      page.getByRole("heading", {
        name: "Active Production Orders",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator(".pr-plan-record-card")).toHaveCount(4);
    await expect(page.locator(".pr-plan-record-card").nth(2)).toContainText(
      "In progress",
    );
    await expect(page.locator(".pr-plan-record-card").nth(3)).toContainText(
      "Work status unavailable",
    );
    await shot("O42-populated");
    await page
      .getByRole("textbox", {
        name: "Search active production orders",
        exact: true,
      })
      .fill("SO-2055");
    await expect(page.locator(".pr-plan-record-card")).toHaveCount(1);
    await expect(page.locator(".pr-plan-record-card")).toContainText("PRD-108");
    await shot("source-reference-search");
    await page
      .getByRole("textbox", {
        name: "Search active production orders",
        exact: true,
      })
      .fill("not a match");
    await expect(
      page.getByText("No matching Production Orders.", { exact: true }),
    ).toBeVisible();
    await shot("search-empty");
    await page
      .getByRole("button", {
        name: "Scan Production Order reference",
        exact: true,
      })
      .click();
    await page
      .getByPlaceholder("Type the Production Order reference", { exact: true })
      .fill("PRD-310");
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await expect(page.locator(".pr-plan-record-card")).toHaveCount(1);
    assert.equal(
      posts,
      0,
      "Scanning only narrows scope; it never plans or moves stock",
    );
    await page.locator(".pr-plan-record-card").click();
    await expect(
      page.getByRole("dialog", { name: "Production Order", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Back to Production Orders", exact: true })
      .first()
      .click();
    await page.goto(base + "/production?section=orders&records=1");
    await expect(
      page.getByRole("heading", {
        name: "Recorded Production Orders",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator(".pr-plan-record-card")).toHaveCount(1);
    await expect(page.locator(".pr-plan-record-card")).toContainText("Closed");
    await shot("closed-originals-records");
    for (const state of ["empty", "loading", "error", "malformed"]) {
      mode = state;
      await page.goto(base + "/production?section=orders");
      if (state === "loading")
        await expect(
          page.getByText("Loading production plans…", { exact: true }),
        ).toBeVisible();
      else if (state === "empty")
        await expect(
          page.getByText("No active Production Orders.", { exact: true }),
        ).toBeVisible();
      else {
        await expect(
          page.locator(".production-plan-list [role=alert]"),
        ).toBeVisible();
        await expect(
          page.getByText("No active Production Orders.", { exact: true }),
        ).toHaveCount(0);
      }
      await shot("supplemental-" + state);
    }
    mode = "ready";
    await page
      .getByRole("button", { name: "Retry Production Orders", exact: true })
      .click();
    await expect(page.locator(".pr-plan-record-card")).toHaveCount(4);
    await page.setViewportSize({ width: 320, height: 844 });
    await shot("supplemental-320");
    await page.setViewportSize({ width: 390, height: 600 });
    await shot("supplemental-short");
    assert.equal(posts, 0);
    assert.deepEqual(errors, []);
    const unexpected = consoleErrors.filter(
      (message) => !message.includes("503 (Service Unavailable)"),
    );
    assert.deepEqual(unexpected, []);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          scope:
            "Operational actual Production route with fictional intercepted HTTP; actual-work projection SQL/API tested separately",
          captures,
          posts,
          pageErrors: errors,
          unexpectedConsole: unexpected,
        },
        null,
        2,
      ),
    );
    console.log(
      `PASS O42 plan list ${captures.length} captures: actual observed-work labels, source-reference search/scan no writes, original detail, closed Records, empty/loading/unavailable/malformed/retry,320/short, no page or unexpected console errors.`,
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
