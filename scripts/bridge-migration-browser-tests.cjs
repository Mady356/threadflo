/** Actual local review UI, synthetic API fixtures. PostgreSQL effects are verified separately. */
const { chromium, expect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  { mkdirSync, writeFileSync } = require("node:fs"),
  { randomUUID } = require("node:crypto");
const base = process.env.MIGRATION_TEST_URL || "http://localhost:3167",
  out =
    process.env.MIGRATION_TEST_OUTPUT ||
    "/private/tmp/threadflo-brg007-browser";
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname))
  throw Error("Only a loopback test server is allowed");
mkdirSync(out, { recursive: true });
let browser;
(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  await ctx.addCookies([
    { name: "satvaseekr_dev_auth", value: "1", url: base },
  ]);
  await ctx.addInitScript(() =>
    localStorage.setItem(
      "satvaseekr-dev-auth-user",
      JSON.stringify({
        id: "u-owner",
        name: "Synthetic owner",
        email: "qa@example.invalid",
        businessId: "bg-main",
        role: "owner",
        source: "development",
      }),
    ),
  );
  const page = await ctx.newPage(),
    errors = [],
    consoleErrors = [];
  page.setDefaultTimeout(30000);
  page.setDefaultNavigationTimeout(120000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (e) => {
    if (
      e.type() === "error" &&
      !/Failed to load resource|Unmocked/.test(e.text())
    )
      consoleErrors.push(e.text());
  });
  let quantity = 20,
    printJobs = 0,
    conversions = 0,
    payments = 0;
  const plans = new Map(),
    operations = new Set(),
    stockLine = randomUUID(),
    review = randomUUID(),
    company = randomUUID(),
    capture = randomUUID(),
    entity = randomUUID(),
    doc = randomUUID(),
    party = "native-party";
  const state = {
    companies: [
      {
        id: company,
        provider: "tally",
        native_company_id: "synthetic-company",
        head_capture: capture,
      },
    ],
    company: {
      id: company,
      provider: "tally",
      connection_id: randomUUID(),
      native_company_id: "synthetic-company",
      head_capture: capture,
    },
    sources: [],
    branches: [{ id: entity, name: "Synthetic branch" }],
    documents: [
      {
        id: doc,
        dataset: "vouchers",
        native_type: "Sales",
        name: "ORIGINAL-1",
        source_id: "native-guid-1",
        review_state: "reference",
      },
    ],
    changes: [],
    openings: [
      {
        id: review,
        status: "active",
        company_entity_id: entity,
        cutover_at: "2026-10-20T00:00:00Z",
        bridge_opening_lines: [
          {
            id: stockLine,
            kind: "stock",
            state: "verified",
            note: "Counted the actual twenty pieces",
            facts: {
              productName: "Opening garment",
              classification: "garment",
              tracking: "aggregate",
              quantity: 20,
              unit: "pcs",
              ownership: "business",
            },
          },
        ],
      },
    ],
    bills: [
      {
        line_id: randomUUID(),
        side: "receivable",
        party_source_id: party,
        party_name: "Original customer",
        bill_reference: "ORIGINAL-1",
        verified_due_minor: 3000000,
        reserved_minor: 0,
        revision: 1,
      },
    ],
    events: [],
    applications: [],
    advances: [],
    captures: [],
    next: null,
    billNext: null,
    detail: null,
    coverage: {
      published_at: "2026-10-20T00:00:00Z",
      manifest: { unavailable: ["unrecorded_workflows"] },
    },
  };
  const original = {
    id: doc,
    name: "ORIGINAL-1",
    source_id: "native-guid-1",
    source_version: "2",
    aliases: ["Earlier name"],
    record: {
      payload: { GUID: "native-guid-1", custom_native_field: "retained" },
    },
    bridge_history_versions: [{}, {}],
  };
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== new URL(base).origin || u.pathname.startsWith("/api/"))
      return route.fulfill({
        status: 503,
        json: { error: "Unmocked test request blocked" },
      });
    return route.continue();
  });
  await page.route("**/api/workspace/bootstrap", (r) =>
    r.fulfill({
      json: {
        user: { id: "u-owner", role: "owner" },
        business: { id: "bg-main", name: "Synthetic branch", is_demo: true },
        entities: [{ id: entity, name: "Synthetic branch" }],
        locations: [],
        activeEntityId: entity,
      },
    }),
  );
  await page.route("**/api/bridge/migration**", (r) => {
    if (r.request().method() === "GET") {
      const u = new URL(r.request().url());
      return r.fulfill({
        json: {
          ...state,
          detail: u.searchParams.get("document") ? original : null,
        },
      });
    }
    const b = r.request().postDataJSON();
    assert.equal(b.confirm, true);
    if (b.action === "prepare_identity") {
      if (!plans.has(b.operationId))
        plans.set(b.operationId, {
          id: b.operationId,
          status: "prepared",
          pieces: Array.from({ length: b.quantity }, () => ({
            id: randomUUID(),
            barcode: "UF-" + randomUUID(),
          })),
        });
      return r.fulfill({ json: plans.get(b.operationId) });
    }
    if (b.action === "print_identity") {
      if (!operations.has("print:" + b.operationId)) {
        operations.add("print:" + b.operationId);
        printJobs++;
      }
      return r.fulfill({ json: { job: { status: "queued" } } });
    }
    if (b.action === "identify") {
      assert.equal(b.labelsAttached, true);
      assert.equal(plans.get(b.operationId).pieces.length, b.quantity);
      if (!operations.has(b.operationId)) {
        operations.add(b.operationId);
        quantity -= b.quantity;
        conversions++;
      }
      return r.fulfill({ json: plans.get(b.operationId).pieces });
    }
    if (b.action === "payment") {
      assert.equal(b.allocations.length, 1);
      assert.equal(b.allocations[0].amountMinor, 1000000);
      if (!operations.has(b.eventId)) {
        operations.add(b.eventId);
        payments++;
        state.events.push({
          id: b.eventId,
          kind: "receipt",
          status: "pending",
          amount_minor: 1000000,
          accounting_date: b.date,
        });
      }
      return r.fulfill({ json: { id: b.eventId, status: "pending" } });
    }
    if (b.action === "read_schedule") return r.fulfill({ json: {} });
    return r.fulfill({
      status: 409,
      json: { error: "Synthetic unavailable source fields; review required" },
    });
  });
  await page.goto(base + "/more/settings/bridge/migration", {
    waitUntil: "domcontentloaded",
  });
  await page
    .getByRole("button", { name: "Historical reference", exact: true })
    .waitFor();
  await expect(page.locator("h1")).toContainText("Existing business migration");
  await expect(
    page.getByText("unrecorded workflows", { exact: false }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: "ORIGINAL-1 · Sales · Reference",
      exact: true,
    })
    .click();
  await expect(page.locator("pre")).toContainText("custom_native_field");
  await expect(page.locator("body")).toContainText("Earlier name");
  await page
    .getByRole("button", { name: "Verified opening", exact: true })
    .click();
  await page.getByLabel("Pieces to identify", { exact: true }).fill("3");
  await page
    .getByRole("button", { name: "Prepare permanent labels", exact: true })
    .click();
  await expect(page.locator("code")).toHaveCount(3);
  assert.equal(quantity, 20);
  assert.equal(conversions, 0);
  await page
    .getByRole("button", { name: "Print prepared labels", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Print prepared labels", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "Print prepared labels", exact: true })
    .click();
  assert.equal(printJobs, 1);
  await expect(
    page.getByRole("button", { name: "Confirm attached pieces", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("checkbox", {
      name: "I attached each prepared label to its actual garment",
      exact: true,
    })
    .check();
  await page
    .getByRole("button", { name: "Confirm attached pieces", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Total stock is unchanged",
  );
  assert.equal(quantity, 17);
  assert.equal(conversions, 1);
  await page.screenshot({ path: out + "/opening-labels-390.png" });
  await page
    .getByRole("button", { name: "Balances and payments", exact: true })
    .click();
  await page
    .getByLabel("Historical payment party", { exact: true })
    .selectOption(party);
  await page.getByLabel("Allocate ORIGINAL-1", { exact: true }).fill("10000");
  await page
    .getByLabel("Historical payment method", { exact: true })
    .fill("Bank");
  await page
    .getByRole("checkbox", {
      name: "One actual new payment, allocated to the selected original bills",
      exact: true,
    })
    .check();
  await page
    .getByRole("button", {
      name: "Record payment against original bills",
      exact: true,
    })
    .click();
  await expect(page.getByText("pending ·", { exact: false })).toBeVisible();
  assert.equal(payments, 1);
  await page.screenshot({ path: out + "/original-payment-390.png" });
  for (const [width, height] of [
    [360, 844],
    [390, 490],
    [1440, 1000],
  ]) {
    await page.setViewportSize({ width, height });
    await page
      .getByRole("button", { name: "Historical reference", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Historical reference", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(250);
    await page.screenshot({ path: out + `/history-${width}x${height}.png` });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
      "horizontal overflow " + width,
    );
    assert.equal(
      await page.locator("[data-nextjs-dialog-overlay]").count(),
      0,
      "runtime error overlay",
    );
    assert(
      (await page.locator("body").innerText()).length > 200,
      "nonblank screen",
    );
  }
  console.log(JSON.stringify({ pageErrors: errors, consoleErrors }));
  assert.deepEqual(errors, []);
  assert.deepEqual(consoleErrors, []);
  writeFileSync(
    out + "/results.json",
    JSON.stringify(
      {
        result: "PASS",
        syntheticApiFixtures: true,
        quantity,
        conversions,
        payments,
        printJobs,
        pageErrors: errors,
        consoleErrors,
        viewports: ["360x844", "390x844", "390x490", "1440x1000"],
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS actual migration UI: original native fields, prepared/printed/attached label sequence, stable print request, original bill payment, mobile/desktop layouts. Evidence: " +
      out,
  );
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => browser?.close());
