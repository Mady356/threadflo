/* Actual operational I31 route, fictional HTTP sources. Browser plugin not
 * available; installed Playwright/Chrome. Native/API source proof is separate. */
const { chromium, expect: baseExpect } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {
  fictionalOrderPiecePage,
} = require("./fixtures/sales-order-piece-page.cjs");
const {
  id,
  entity,
  initialStore,
  locations,
} = require("./fixtures/design-fidelity.cjs");
const expect = baseExpect.configure({ timeout: 30000 });
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = "/private/tmp/threadflo-sales-v2-qa/order-invoices";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
fs.mkdirSync(out, { recursive: true });
const order = {
  id: id(2200),
  entity,
  reference: "SO-2072",
  revision: 3,
  status: "open",
  customer: { id: id(2201), name: "Aditi Sharma", phone: "" },
  neededBy: "",
  lines: [
    {
      id: id(2202),
      kind: "ready",
      productId: initialStore.products[0].id,
      name: "Cotton kurta",
      code: "CK18",
      colour: "Navy",
      quantity: 3,
      unit: "pcs",
      estimatedRate: 910,
      fulfilment: "Ready",
      instructions: "",
      instructionVersion: 1,
      invoiced: 3,
      cancelled: 0,
    },
    {
      id: id(2203),
      kind: "custom",
      name: "Custom lehenga",
      code: "REF-LH12",
      colour: "Maroon",
      quantity: 2,
      unit: "pcs",
      estimatedRate: 4000,
      fulfilment: "Make",
      instructions: "Original",
      instructionVersion: 1,
      invoiced: 2,
      cancelled: 0,
    },
  ],
};
const invoices = [
  {
    id: id(2210),
    reference: "SI-0101",
    amount: 2730,
    invoiceTotal: 2730,
    quantity: 3,
    ready: 3,
    custom: 0,
    handed: 3,
    returned: 0,
    paid: 2730,
    due: 0,
    date: "2026-11-20T10:00:00Z",
    advance: 2000,
    invoiceAdvance: 2000,
    invoiceCredit: 0,
    methods: [{ method: "UPI", amount: 730 }],
  },
  {
    id: id(2211),
    reference: "SI-0102",
    amount: 8000,
    invoiceTotal: 8000,
    quantity: 2,
    ready: 0,
    custom: 2,
    handed: 0,
    returned: 0,
    paid: 8000,
    due: 0,
    date: "2026-11-21T10:00:00Z",
    advance: 1000,
    invoiceAdvance: 1000,
    invoiceCredit: 0,
    methods: [{ method: "UPI", amount: 7000 }],
  },
];
const canonical = {
  version: 1,
  snapshot: "a".repeat(32),
  order,
  total: 10730,
  quantity: 5,
  handed: 3,
  returned: 0,
  containsUnrelatedItems: false,
  next: null,
  invoices,
};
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
      { store: initialStore },
    );
    const page = await context.newPage(),
      errors = [],
      captures = [],
      consoleHealth = [],
      reads = [];
    const alert = page.locator('.sales-v2-order-invoices [role="alert"]');
    let data = structuredClone(canonical),
      failure = "",
      gate = null,
      writes = 0,
      pageTwo = null;
    page.setDefaultNavigationTimeout(120000);
    page.setDefaultTimeout(30000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (message) => {
      if (!["warning", "error"].includes(message.type())) return;
      const text = message.text(),
        url = message.location().url,
        expected =
          url.startsWith(`${base}/api/sales/`) &&
          /^Failed to load resource: (?:the server responded with a status of (?:403|404|503)\b|net::ERR_FAILED)/.test(
            text,
          );
      consoleHealth.push({
        level: message.type(),
        text,
        url,
        classification: expected
          ? "expected-fictional-resource-failure"
          : "review-required",
      });
    });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (req.method() !== "GET") {
        writes++;
        return route.fulfill({
          status: 400,
          json: { error: "Unexpected write in read-only progress" },
        });
      }
      if (url.pathname === "/api/workspace/bootstrap")
        return route.fulfill({
          json: {
            user: { id: "u-owner", role: "owner" },
            business: initialStore.businessGroup,
            entities: initialStore.companyEntities,
            locations,
            activeEntityId: entity,
          },
        });
      if (url.pathname === "/api/sales/advance-aftercare") {
        assert.equal(url.searchParams.get("order"), order.id);
        assert.equal(url.searchParams.get("entity"), entity);
        return route.fulfill({
          json: {
            version: 2,
            orderId: order.id,
            entity,
            orderRevision: order.revision,
            offset: 0,
            resolved: 0,
            refundDue: 0,
            refunded: 0,
            converted: 0,
            transferIn: 0,
            transferOut: 0,
            payables: [],
            funding: [
              {
                id: id(2220),
                kind: "receipt",
                amount: 3000,
                remaining: 0,
                method: "UPI",
                reference: "",
                date: "2026-11-19",
                rootAdvanceId: id(2220),
                sourceOrderId: order.id,
                sourceOrderReference: order.reference,
              },
            ],
            fulfilmentRevision: 1,
            order,
            received: 3000,
            applied: 3000,
            remaining: 0,
            snapshot: "a".repeat(32),
            next: null,
            events: [
              {
                id: id(2220),
                kind: "received",
                amount: 3000,
                recordedAt: "2026-11-19T10:00:00Z",
                date: "2026-11-19",
                method: "UPI",
                reference: "",
                visitId: null,
                invoiceOrdinal: 0,
                remainingAfter: 3000,
                sourceOrderId: order.id,
                sourceOrderReference: order.reference,
                targetOrderId: null,
                targetOrderReference: null,
                payableId: null,
                payableRemaining: null,
                quantities: {},
                ready: 0,
                custom: 0,
              },
              ...invoices.map((invoice, index) => ({
                id: id(2221 + index),
                kind: "applied",
                amount: invoice.advance,
                recordedAt: invoice.date,
                date: invoice.date.slice(0, 10),
                method: null,
                reference: invoice.reference,
                visitId: invoice.id,
                invoiceOrdinal: index + 1,
                remainingAfter: index ? 0 : 1000,
                sourceOrderId: order.id,
                sourceOrderReference: order.reference,
                targetOrderId: null,
                targetOrderReference: null,
                payableId: null,
                payableRemaining: null,
                quantities: { pcs: invoice.quantity },
                ready: invoice.ready,
                custom: invoice.custom,
              })),
            ],
          },
        });
      }
      if (url.pathname === "/api/sales/fulfilment") {
        if (url.searchParams.get("pieces") === "1")
          return route.fulfill({
            json: fictionalOrderPiecePage(
              { order, revision: 1, pieces: [], reservations: [] },
              url,
            ),
          });
        if (url.searchParams.get("view") === "progress") {
          reads.push(Number(url.searchParams.get("offset")));
          if (gate) await gate;
          if (failure)
            return route.fulfill({ status: 503, json: { error: failure } });
          return route.fulfill({
            json:
              Number(url.searchParams.get("offset")) && pageTwo
                ? pageTwo
                : data,
          });
        }
        return route.fulfill({
          json: {
            version: 1,
            sourceProjectionVersion: 1,
            order,
            preference: "partial",
            revision: 1,
            pieces: [],
            hasMore: false,
            reservations: [],
            invoices: [],
            advances: [],
            advanceUsage: [],
          },
        });
      }
      if (url.pathname === "/api/sales/visits")
        return route.fulfill({
          status: 503,
          json: { error: "Fictional invoice source deliberately unavailable" },
        });
      return route.fulfill({ json: {} });
    });
    const url = `${base}/sales/orders/fulfilment?id=${order.id}&entity=${entity}&view=progress`;
    async function shot(name, geometry = true) {
      await page.evaluate(() => document.fonts.ready);
      const screen = page.locator(".sales-v2-order-invoices");
      if (geometry) {
        assert.equal(
          (await screen.locator("> header").boundingBox()).height,
          76,
        );
        const dock = await screen.locator("> footer").boundingBox();
        assert.equal(dock.height, 123);
        assert.equal(dock.y, page.viewportSize().height - 123);
        assert.equal(
          (await screen.locator("footer > a").boundingBox()).height,
          48,
        );
        assert.equal(
          (
            await screen
              .locator(".sales-v2-order-invoices-summary")
              .boundingBox()
          ).width,
          page.viewportSize().width - 36,
        );
        await expect(screen.locator("footer > a")).toHaveCSS(
          "background-color",
          "rgb(139, 158, 196)",
        );
      }
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await page.screenshot({
        path: `${out}/${name}.png`,
        animations: "disabled",
      });
      captures.push(name);
    }
    await page.goto(url);
    await expect(
      page.getByRole("heading", { name: "Order invoices" }),
    ).toBeVisible();
    await expect(page.locator(".sales-v2-order-invoice-event")).toHaveCount(2);
    await expect(
      page.getByText("5 invoiced · 3 handed over · 2 awaiting handover"),
    ).toBeVisible();
    await shot("I31-native-linked-invoices-390");
    await page.getByRole("link", { name: "SI-0101 · First delivery" }).click();
    await expect(page).toHaveURL(new RegExp(`visit=${invoices[0].id}`));
    await page.goto(url);
    await page
      .getByRole("link", { name: "View original advance and allocations" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Order advance" }),
    ).toBeVisible();
    await expect(
      page.locator(".tf-advance-management .advance-ledger-entry"),
    ).toHaveCount(3);
    await expect(
      page.locator(".tf-advance-management .advance-ledger-summary dd").first(),
    ).toHaveText("₹0");
    await expect(page.locator(".tf-advance-management header")).toContainText("SO-2072");
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await expect(page.locator(".sales-v2-order-invoices")).toBeVisible();
    await page.getByRole("link", { name: "View order fulfillment" }).click();
    await expect(page).not.toHaveURL(/view=progress/);
    let release;
    gate = new Promise((r) => (release = r));
    await page.goto(url);
    await expect(page.getByRole("status")).toHaveText(
      "Opening original linked invoices…",
    );
    await shot("I31-loading-390", false);
    gate = null;
    release();
    await expect(page.locator(".sales-v2-order-invoice-event")).toHaveCount(2);
    failure = "Original linked records temporarily unavailable";
    await page.reload();
    await expect(alert).toContainText(failure);
    await shot("I31-unavailable-390", false);
    failure = "";
    await page.getByRole("button", { name: "Reload linked invoices" }).click();
    await expect(page.locator(".sales-v2-order-invoice-event")).toHaveCount(2);
    data = {
      ...canonical,
      order: {
        ...order,
        lines: order.lines.map((l) => ({ ...l, invoiced: 0 })),
      },
      total: 0,
      quantity: 0,
      handed: 0,
      invoices: [],
    };
    await page.reload();
    await expect(page.getByText("No linked issued invoices.")).toBeVisible();
    await shot("I31-empty-390");
    data = { ...canonical, invoices: [null] };
    await page.reload();
    await expect(alert).toContainText("could not be verified");
    await expect(page.locator(".sales-v2-order-invoices-summary")).toHaveCount(
      0,
    );
    await shot("I31-malformed-fails-closed-390", false);
    data = {
      ...canonical,
      quantity: 5,
      handed: 3,
      returned: 1,
      invoices: invoices.map((r, n) => ({ ...r, returned: n === 0 ? 1 : 0 })),
    };
    await page.reload();
    await expect(
      page.getByText("5 invoiced · 3 handed over · 2 awaiting handover"),
    ).toBeVisible();
    await shot("I31-returned-handover-retained-390");
    data = {
      ...canonical,
      containsUnrelatedItems: true,
      invoices: invoices.map((r, n) =>
        n ? r : { ...r, invoiceTotal: 3230, invoiceCredit: 500 },
      ),
    };
    await page.reload();
    await expect(
      page.getByText("Includes other items · ₹2,730 allocated to this order"),
    ).toBeVisible();
    await expect(page.getByText(/Credit ₹500/)).toBeVisible();
    await shot("I31-extra-items-and-credit-390");
    data = {
      ...canonical,
      order: {
        ...order,
        customer: {
          ...order.customer,
          name: "Fictional customer with a particularly long account name that must wrap without hiding actions",
        },
      },
      invoices: invoices.map((r) => ({
        ...r,
        reference: r.reference + "-FICTITIOUS-LONG-SOURCE-REFERENCE",
      })),
    };
    await page.setViewportSize({ width: 320, height: 568 });
    await page.reload();
    await expect(page.locator(".sales-v2-order-invoice-event")).toHaveCount(2);
    await shot("I31-short-long-names-320", false);
    await page
      .getByRole("link", { name: "View original advance and allocations" })
      .scrollIntoViewIfNeeded();
    await expect(
      page.getByRole("link", { name: "View original advance and allocations" }),
    ).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    const many = Array.from({ length: 42 }, (_, n) => ({
      ...invoices[0],
      id: id(2250 + n),
      reference: `SI-PAGE-${n}`,
      amount: 100,
      invoiceTotal: 100,
      quantity: 1,
      ready: n < 40 ? 1 : 0,
      custom: n < 40 ? 0 : 1,
      handed: 0,
      paid: 0,
      due: 100,
      advance: 0,
      invoiceAdvance: 0,
      methods: [],
    }));
    data = {
      ...canonical,
      order: {
        ...order,
        lines: order.lines.map((l, n) => ({
          ...l,
          quantity: n ? 2 : 40,
          invoiced: n ? 2 : 40,
        })),
      },
      total: 4200,
      quantity: 42,
      handed: 0,
      invoices: many.slice(0, 40),
      next: 40,
    };
    pageTwo = { ...data, invoices: many.slice(40), next: null };
    await page.reload();
    await expect(page.locator(".sales-v2-order-invoice-event")).toHaveCount(40);
    await page
      .getByRole("button", { name: "Show more linked invoices" })
      .click();
    await expect(page.locator(".sales-v2-order-invoice-event")).toHaveCount(42);
    assert(reads.includes(40));
    await page.reload();
    await expect(page.locator(".sales-v2-order-invoice-event")).toHaveCount(40);
    pageTwo = { ...pageTwo, snapshot: "b".repeat(32) };
    await page
      .getByRole("button", { name: "Show more linked invoices" })
      .click();
    await expect(alert).toContainText("changed while loading");
    assert.equal(
      await page.locator(".sales-v2-order-invoice-event").count(),
      40,
    );
    await shot("I31-page-race-retains-original-390");
    data = structuredClone(canonical);
    pageTwo = null;
    await page.getByRole("button", { name: "Reload linked invoices" }).click();
    await expect(page.locator(".sales-v2-order-invoice-event")).toHaveCount(2);
    assert.equal(writes, 0);
    assert.deepEqual(errors, []);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          captures,
          writes,
          errors,
          consoleHealth,
          reads,
          browser:
            "Browser plugin not available; Playwright / installed Chrome",
          source: "fictional HTTP / actual operational route",
        },
        null,
        2,
      ),
    );
    assert.deepEqual(
      consoleHealth.filter(
        (message) => message.classification === "review-required",
      ),
      [],
    );
    console.log(
      `PASS I31 actual-route browser: ${captures.length} captures, native 390 geometry, loading/empty/unavailable/retry/malformed/returned/extra-items-credit/short-long/paging-race states, source/advance/fulfilment navigation, no writes or runtime errors. Browser console collected; only explicitly simulated resource failures allowed. Fictional HTTP is not DB evidence.`,
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
