const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const base = process.env.THREADFLO_PACKAGE_TEST_BASE || "http://localhost:3184",
  out =
    process.env.THREADFLO_PACKAGE_QA_DIR || "/private/tmp/threadflo-package-qa";
assert(
  ["localhost", "127.0.0.1"].includes(new URL(base).hostname),
  "Use only the credential-free loopback dev:test server.",
);
require("node:fs").mkdirSync(out, { recursive: true });
const entity = "10000000-0000-4000-8000-000000000001",
  location = "20000000-0000-4000-8000-000000000001";
const fixture = {
  user: { id: "u-owner", role: "owner" },
  business: { id: "bg-main", name: "Fixture shop", is_demo: true },
  entities: [{ id: entity, name: "Fixture shop" }],
  locations: [{ id: location, name: "Main Godown", company_entity_id: entity }],
  activeEntityId: entity,
};
const doc = {
  id: "40000000-0000-4000-8000-000000000001",
  form: "pe",
  h: {
    item_identity_version: 3,
    company_entity_id: entity,
    godown: location,
    supplier_name: "Example Textiles",
    party: "50000000-0000-4000-8000-000000000001",
    bill_no: "EX-1042",
    date: "2026-11-02",
  },
  lines: [
    {
      id: "60000000-0000-4000-8000-000000000001",
      name: "Cotton kurta",
      qty: 20,
      unit: "pcs",
      rate: 100,
    },
  ],
  conf: {},
  history: [],
  sourceTotal: 420,
};
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath:process.env.CHROMIUM_PATH });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    await context.addCookies([
      { name: "satvaseekr_dev_auth", value: "1", url: base },
    ]);
    await context.addInitScript(() =>
      localStorage.setItem(
        "satvaseekr-dev-auth-user",
        JSON.stringify({
          id: "u-owner",
          email: "fixture@example.invalid",
          name: "Fixture owner",
          businessId: "bg-main",
          role: "owner",
          source: "development",
        }),
      ),
    );
    const page = await context.newPage(),
      errors = [];
    page.setDefaultTimeout(45000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (route) => {
      const u = new URL(route.request().url());
      if (u.origin !== base) return route.abort();
      if (u.pathname.startsWith("/api/")) return route.fulfill({ json: {} });
      return route.continue();
    });
    await page.route("**/api/workspace/bootstrap", (r) =>
      r.fulfill({ json: fixture }),
    );
    const worker = {
      id: "30000000-0000-4000-8000-000000000001",
      name: "Ramesh",
      phone: "9999999999",
      party_type: "tailor",
      metadata: { workTypes: ["Stitching"] },
    };
    const job = {
      id: "70000000-0000-4000-8000-000000000001",
      revision: 1,
      entity,
      reference: "JI-501",
      worker: worker.id,
      process: "Stitching",
      source: location,
      due: "2026-11-28",
      instructions: "Keep original instruction",
      references: [],
      notes: "",
      mode: "different",
      receiptMode: "grouped",
      receiptReconciliation: "closed",
      inputs: [
        {
          id: "70000000-0000-4000-8000-000000000002",
          stockId: "70000000-0000-4000-8000-000000000003",
          productId: "70000000-0000-4000-8000-000000000004",
          name: "Cotton lining",
          code: "FAB/001",
          unit: "m",
          quantity: 20,
          used: 0,
          unused: 0,
          scrap: 0,
          loss: 0,
          orderGroupId: "70000000-0000-4000-8000-000000000005",
        },
      ],
      outputs: [],
      rate: {
        status: "to_agree",
        rate: null,
        basis: "accepted",
        due: "approval",
        approved: 0,
        version: 1,
      },
      paid: 0,
      status: "active",
      createdAt: "2026-11-18T00:00:00Z",
      completedAt: null,
      orderGroups: [
        {
          id: "70000000-0000-4000-8000-000000000005",
          orderId: "70000000-0000-4000-8000-000000000006",
          orderRevision: 1,
          snapshot: {
            id: "70000000-0000-4000-8000-000000000006",
            reference: "PRD-101",
            entity,
            name: "Panels",
            workType: "Stitching",
            due: "",
            revision: 1,
            status: "planned",
            items: [],
          },
        },
      ],
    };
    const production = {
      directoryAvailable: true,
      directoryWorkers: [worker],
      workers: [worker],
      workTypes: ["Stitching"],
      jobs: [job],
      legacy: [],
      stocks: [],
      products: [],
      locations: fixture.locations,
      entities: fixture.entities,
      events: [],
      moves: [],
      receipts: [],
      issues: [],
      permissions: {
        issue: true,
        receive: true,
        createWorker: true,
        account: true,
      },
    };
    await page.route("**/api/production/home?**", (r) =>
      r.fulfill({ json: production }),
    );
    await page.route("**/api/production/jobs/**", (r) =>
      r.fulfill({ json: { ...production, job } }),
    );
    await page.route("**/api/sales/catalogue?**", (r) =>
      r.fulfill({
        json: { items: [], counts: {}, next: null, total: 0, catalogueSize: 0 },
      }),
    );
    await page.route("**/api/sales/visits?**", (r) =>
      r.fulfill({ status: 404, json: { error: "Not saved" } }),
    );
    await page.route(/\/api\/(?:sales|workspace)\/customers\?/, (r) =>
      r.fulfill({
        json: {
          customers: [
            {
              id: "80000000-0000-4000-8000-000000000001",
              name: "No-phone customer",
              code: "C-001",
              type: "Retail",
              phone: "",
            },
          ],
          next: null,
        },
      }),
    );
    await page.route("**/api/purchase-invoices/worklist", (r) => {
      const stage = r.request().postDataJSON().stage;
      return r.fulfill({
        json: {
          drafts:
            stage === "draft"
              ? [
                  {
                    document: doc,
                    draft_key: "fixture-draft",
                    saved_at: Date.now(),
                    item_count: 1,
                  },
                ]
              : [],
          receipts: [],
          discarded: [],
          resolved: [],
          cleanup: [],
          next: null,
        },
      });
    });
    await page.goto(base + "/purchase");
    await expect(
      page.getByRole("heading", { name: "Purchase", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Example Textiles", { exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: out + "/purchase-render.png" });
    await page.goto(base + "/more");
    await page.getByRole("link", { name: "Purchase records", exact: true }).click();
    await expect(page).toHaveURL(/\/more\/purchases$/);
    await expect(
      page.getByText("Example Textiles", { exact: true }),
    ).toHaveCount(0);
    await page.goto(base + "/purchase");
    await expect(
      page.getByText("Example Textiles", { exact: true }),
    ).toBeVisible();
    assert.equal(
      await page
        .locator(".tf-approved-home-header h1")
        .evaluate((e) => getComputedStyle(e).fontFamily)
        .then((s) => s.startsWith("Manrope")),
      true,
    );
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "More", exact: true })
      .click();
    for (const name of [
      "Records",
      "Masters",
      "Inventory & locations",
      "Settings & connections",
    ])
      await expect(
        page.getByRole("heading", { name, exact: true }),
      ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Sales invoices", exact: true }),
    ).toHaveAttribute("href", "/sales/history?issued=1&from=more");
    await page.screenshot({ path: out + "/more-render.png" });
    const metrics = await page.evaluate(() => ({
      width: innerWidth,
      scroll: document.documentElement.scrollWidth,
      nav: document
        .querySelector(".tf-tabbar")
        .getBoundingClientRect()
        .toJSON(),
      header: document
        .querySelector(".tf-approved-home-header")
        .getBoundingClientRect()
        .toJSON(),
    }));
    console.log(metrics);
    assert.equal(metrics.width, metrics.scroll);
    assert.deepEqual(errors, []);
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Production", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Production", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("tab", { name: "Jobs", exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: out + "/production-render.png" });
    await page.getByRole("button", { name: "Receive", exact: true }).click();
    const receive = page.getByRole("dialog", {
      name: "Job Receive",
      exact: true,
    });
    await expect(receive).toBeVisible();
    await expect(
      receive.getByRole("button", { name: "Review received items", exact: true }),
    ).toBeDisabled();
    await receive
      .getByRole("spinbutton", { name: "Came back Cotton lining", exact: true })
      .fill("3");
    await expect(receive.locator("output")).toHaveText("17");
    await expect(
      receive.getByText("Waste / loss", { exact: true }),
    ).toHaveCount(0);
    await receive
      .getByRole("button", { name: "Receive all", exact: true })
      .click();
    await expect(receive.locator("output")).toHaveText("0");
    await page.screenshot({ path: out + "/receive-render.png" });
    await receive
      .getByRole("button", { name: "Save draft", exact: true })
      .click();
    await expect(receive).toHaveCount(0);
    await page.goto(base + "/sales");
    await page.getByRole("button", { name: "Walk-in", exact: true }).click();
    await expect(
      page.getByRole("dialog", { name: "Choose customer", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Send code", exact: true }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: /No-phone customer/ }).click();
    await page
      .getByRole("button", { name: "Use No-phone customer", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "No-phone customer", exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: out + "/customer-render.png" });
    assert.deepEqual(errors, []);
    // Separate Sales Order demand: customer with no phone, custom instructions,
    // durable uncertain-save recovery and explicit cancellation.
    let savedOrder = null;
    const orderRequests = [];
    await page.route("**/api/sales/orders?**", (r) => {
      const params = new URL(r.request().url()).searchParams;
      const requested = params.get("id");
      const overview = { version: 1, plans: [], impacts: [], reserved: 0, advanceReceived: 0 };
      if (params.get("review") === "cancellation") {
        return r.fulfill({ json: { version: 1, order: savedOrder, overview, advanceRemaining: 0, fulfilmentRevision: 1 } });
      }
      return r.fulfill({
        json: requested
          ? {
              order: savedOrder,
              overview,
              revisions: [
                {
                  revision: savedOrder.revision,
                  action: "save",
                  document: savedOrder,
                },
              ],
            }
          : {
              orders: savedOrder?.status === "open" ? [savedOrder] : [],
              summaries: {},
              next: null,
            },
      });
    });
    await page.route("**/api/sales/orders", (r) => {
      const request = r.request().postDataJSON();
      orderRequests.push(request);
      savedOrder = {
        ...request.order,
        reference: "SO/TEST-1042",
        revision: request.order.revision + 1,
        status: request.action === "cancel" ? "cancelled" : "open",
        lines: request.order.lines.map((line) => ({
          ...line,
          invoiced: 0,
          cancelled: request.action === "cancel" ? line.quantity : 0,
          instructionVersion: 1,
        })),
      };
      return r.fulfill({
        status: orderRequests.length === 1 ? 503 : 200,
        json:
          orderRequests.length === 1
            ? { error: "Order acknowledgement interrupted" }
            : { order: savedOrder },
      });
    });
    await page.goto(base + "/sales/orders?new=1");
    await expect(
      page.getByRole("heading", { name: "Sales order", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Change ›", exact: true }).click();
    await page.getByRole("button", { name: /No-phone customer/ }).click();
    await page
      .getByRole("button", { name: "Use this customer", exact: true })
      .click();
    await page
      .getByRole("button", { name: "＋ Custom item", exact: true })
      .click();
    const custom = page.getByRole("dialog", {
      name: "Custom item",
      exact: true,
    });
    await expect(custom).toBeVisible();
    await custom.getByLabel("Custom item name", { exact: true }).fill("Requested lehenga");
    await custom.getByRole("button", { name: /^Reference design/ }).click();
    const reference = page.getByRole("dialog", { name: "Reference design", exact: true });
    await reference.getByLabel("Reference code", { exact: true }).fill("REF-LH12");
    await reference.getByLabel("Requested colour", { exact: true }).fill("Maroon");
    await reference.getByRole("button", { name: "Done", exact: true }).click();
    await custom.getByLabel("Custom quantity", { exact: true }).fill("2");
    await custom.getByLabel("Quoted price", { exact: true }).fill("8000");
    await custom.getByRole("button", { name: "Source", exact: true }).click();
    await custom.getByLabel("Requested changes", { exact: true }).fill("Use original reference border");
    await custom.getByRole("button", { name: "Save custom item", exact: true }).click();
    await page
      .getByRole("button", { name: "Save sales order", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Check original order save",
        exact: true,
      }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("button", {
        name: "Check original order save",
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Check original order save", exact: true })
      .click();
    await expect(page).toHaveURL((url) => url.searchParams.has("id"));
    await expect(
      page.getByRole("heading", { name: "SO/TEST-1042", exact: true }),
    ).toBeVisible();
    assert.deepEqual(orderRequests[0], orderRequests[1]);
    await page.screenshot({ path: out + "/sales-order-render.png" });
    assert.equal(savedOrder.revision, 1);
    assert.equal(savedOrder.status, "open");
    await page.goto(base + "/sales/orders?id=" + savedOrder.id + "&actions=1");
    await page
      .getByRole("button", { name: "Cancel remaining", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Record cancellation", exact: true })
      .click();
    await expect(page.getByRole("heading", { name: "2 open pieces canceled" })).toBeVisible();
    assert.equal(savedOrder.revision, 2);
    assert.equal(savedOrder.status, "cancelled");
    await page.goto(base + "/sales/orders");
    await expect(
      page.getByText("No open Sales Orders.", { exact: true }),
    ).toBeVisible();
    assert.deepEqual(errors, []);
    // Owner approval recovery: an uncertain request survives reload and replays
    // the exact identity, while the next held page remains reachable.
    const heldId = "90000000-0000-4000-8000-000000000001",
      heldNext = "90000000-0000-4000-8000-000000000002";
    let approved = false;
    const approvals = [];
    await page.route("**/api/sales/return-disposition?**", (r) => {
      const after = new URL(r.request().url()).searchParams.get("after");
      return r.fulfill({
        json: {
          rows: approved
            ? []
            : [
                {
                  id: after ? heldNext : heldId,
                  sku: after ? "Held second" : "Held first",
                  barcode: after ? "KEEP-2" : "KEEP-1",
                  quantity: 1,
                  metadata: { pieceRevision: 0, returnCondition: "Damaged" },
                },
              ],
          next: approved || after ? null : heldNext,
        },
      });
    });
    await page.route("**/api/sales/return-disposition", (r) => {
      approvals.push(r.request().postDataJSON());
      if (approvals.length === 1)
        return r.fulfill({
          status: 503,
          json: { error: "Uncertain approval — check original" },
        });
      approved = true;
      return r.fulfill({ json: { stock: { id: heldId, status: "in_stock" } } });
    });
    await page.goto(base + "/more/return-approvals");
    await expect(page.getByText("Held first", { exact: true })).toBeVisible();
    await page
      .getByRole("button", { name: "Load more held returns", exact: true })
      .click();
    await expect(page.getByText("Held second", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /Held first/ }).click();
    await page
      .getByRole("textbox", { name: "Approval reason", exact: true })
      .fill("Owner inspected and repaired");
    await page
      .getByRole("button", { name: "Approve for availability", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Check original approval",
        exact: true,
      }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("button", {
        name: "Check original approval",
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Check original approval", exact: true })
      .click();
    await expect(
      page.getByText("No held returns awaiting approval.", { exact: true }),
    ).toBeVisible();
    assert.equal(approvals.length, 2);
    assert.deepEqual(approvals[0], approvals[1]);
    await page.screenshot({ path: out + "/owner-approval-render.png" });
    assert.deepEqual(errors, []);
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(base + "/more");
      await expect(
        page.getByRole("heading", { name: "More", exact: true }),
      ).toBeVisible();
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width,
      );
      assert.equal(
        (await page.locator(".tf-app").boundingBox()).width,
        Math.min(width, 390),
      );
      await page.screenshot({ path: out + `/more-${width}.png` });
    }
    console.log(
      "PASS mocked browser: Purchase filters, More records, closed Receive + explicit quantities/draft, no-OTP optional-phone customer, Sales Order interrupted-save recovery/cancellation, owner approval pagination/replay, Manrope, no runtime errors, mobile/desktop overflow.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
