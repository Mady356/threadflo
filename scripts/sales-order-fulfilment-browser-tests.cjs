/** Actual routes/components, fictional HTTP fixtures. Not connected DB acceptance. */
const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync } = require("node:fs");
const {
  id,
  entity,
  location,
  initialStore,
  locations,
} = require("./fixtures/design-fidelity.cjs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3192";
const out = "/private/tmp/threadflo-completion-qa/screenshots";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
mkdirSync(out, { recursive: true });
const store = structuredClone(initialStore);
store.products[1].title = "Kids shirt";
store.products[2].title = "Festive kurta";
store.products[3].title = "Maroon lehenga";
store.products[3].business_product_code = "EX-LH48";
const line = (i, quantity, rate, custom = false) => ({
  id: id(600 + i),
  kind: custom ? "custom" : "ready",
  ...(custom ? {} : { productId: store.products[i].id }),
  name: custom ? "Custom lehenga" : store.products[i].title,
  code: custom ? "REF-LH12" : store.products[i].business_product_code,
  colour: custom ? "Maroon" : store.products[i].colour,
  quantity,
  unit: "pcs",
  estimatedRate: rate,
  fulfilment: custom ? "Source" : "Ready",
  instructions: custom ? "Altered neckline" : "",
  instructionVersion: 1,
  invoiced: 0,
  cancelled: 0,
});
let order = {
  id: id(610),
  entity,
  reference: "SO-2048",
  revision: 1,
  status: "open",
  customer: { id: id(620), name: "Aditi Sharma", phone: "0000001234" },
  neededBy: "2026-11-28",
  lines: [
    line(0, 2, 1050),
    line(1, 1, 630),
    line(2, 1, 1950),
    line(3, 1, 8000, true),
  ],
};
const makeMatch = (index, quantity) => ({
  id: id(630 + index),
  lineId: order.lines[index].id,
  productId: store.products[index].id,
  stockId: id(640 + index),
  locationId: location,
  location: "Main Godown",
  quantity,
  invoiced: 0,
  available: quantity,
  snapshot: {
    reference: order.lines[index],
    actual: {
      productId: store.products[index].id,
      name: store.products[index].title,
      code: store.products[index].business_product_code,
      stockId: id(640 + index),
      barcode: `LOT-${index + 1}`,
      locationId: location,
      pieceColour: "Maroon",
      metadata: { unit: "pcs" },
    },
  },
});
const fulfilment = {
  version: 1,
  matches: [makeMatch(0, 2), makeMatch(1, 1), makeMatch(2, 1)],
  invoices: [],
};
const catalogue = store.products.map((p, i) => ({
  product: p,
  line: {
    name: p.title,
    code: p.business_product_code,
    unit: "pcs",
    rate: order.lines[i].estimatedRate,
    priceKnown: true,
    hsn: "",
    taxReviewRequired: true,
    variant: i === 3 ? "Maroon" : p.colour,
    priceOrigin: "Order test",
  },
  stock: { here: 10, elsewhere: 0, reserved: 0, label: "Available" },
}));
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
            email: "fixture@example.invalid",
            name: "Fixture owner",
            businessId: "demo-palki-2026",
            role: "owner",
            source: "development",
          }),
        );
        if (!localStorage.getItem("satvaseekr_os_local_data_v1"))
          localStorage.setItem(
            "satvaseekr_os_local_data_v1",
            JSON.stringify(store),
          );
      },
      { store },
    );
    const page = await context.newPage(),
      errors = [],
      consoleErrors = [],
      writes = [],
      visits = new Map(),
      operations = new Map();
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error("Browser exception:", e.stack);
    });
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    let failMatch = true,
      failDraft = true,
      stateError = false,
      holdCatalogue = false,
      releaseCatalogue;
    const catalogueGate = new Promise((resolve) => {
      releaseCatalogue = resolve;
    });
    await page.route("**/*", async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (url.origin !== new URL(base).origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (url.pathname === "/api/workspace/bootstrap")
        return route.fulfill({
          json: {
            user: { id: "u-owner", role: "owner" },
            business: { id: "demo-palki-2026", name: "Fixture shop" },
            entities: store.companyEntities,
            locations: [locations[0]],
            activeEntityId: entity,
          },
        });
      if (url.pathname === "/api/sales/orders") {
        if (request.method() === "GET")
          return route.fulfill({
            json: url.searchParams.get("id")
              ? { order, revisions: [] }
              : { orders: [order], next: null },
          });
        writes.push(request.postDataJSON());
        return route.fulfill({
          status: 500,
          json: { error: "Unexpected order write" },
        });
      }
      if (url.pathname === "/api/sales/orders/matches") {
        if (request.method() === "GET")
          return stateError
            ? route.fulfill({
                status: 503,
                json: { error: "Fixture fulfilment unavailable." },
              })
            : route.fulfill({ json: fulfilment });
        const body = request.postDataJSON();
        writes.push(body);
        if (operations.has(body.operation))
          return route.fulfill({ json: operations.get(body.operation) });
        const match = makeMatch(3, 1);
        match.id = body.operation;
        fulfilment.matches.push(match);
        order = { ...order, revision: 2 };
        const result = { order, operation: body.operation };
        operations.set(body.operation, result);
        if (failMatch) {
          failMatch = false;
          return route.abort("connectionreset");
        }
        return route.fulfill({ json: result });
      }
      if (url.pathname === "/api/sales/catalogue") {
        if (holdCatalogue) {
          holdCatalogue = false;
          await catalogueGate;
        }
        const ids = url.searchParams.get("ids"),
          q = url.searchParams.get("q") || "";
        const items = catalogue.filter(
          (item) =>
            (!ids || ids.split(",").includes(item.product.id)) &&
            (!q ||
              q === "unavailable" ||
              `${item.line.code} ${item.line.name}`
                .toLowerCase()
                .includes(q.toLowerCase())),
        );
        return route.fulfill({
          json: {
            items:
              q === "unavailable"
                ? items.map((i) => ({ ...i, stock: { ...i.stock, here: 0 } }))
                : items,
            total: items.length,
            next: null,
          },
        });
      }
      if (url.pathname === "/api/sales/pieces") {
        const index = store.products.findIndex(
          (p) => p.id === url.searchParams.get("product"),
        );
        return route.fulfill({
          json: {
            pieces:
              index < 0
                ? []
                : [
                    {
                      id: id(640 + index),
                      productId: store.products[index].id,
                      barcode: `LOT-${index + 1}`,
                      quantity: index === 0 ? 2 : 1,
                      colour: "Maroon",
                      revision: 0,
                      unit: "pcs",
                      serialized: false,
                    },
                  ],
            hasMore: false,
          },
        });
      }
      if (url.pathname === "/api/sales/visits") {
        if (request.method() === "GET") {
          const found = visits.get(url.searchParams.get("id"));
          return route.fulfill({
            status: found ? 200 : 404,
            json: found || { error: "Not found" },
          });
        }
        const body = request.postDataJSON();
        writes.push(body);
        let result = operations.get(body.eventId);
        if (!result) {
          const revision = (visits.get(body.id)?.revision || 0) + 1;
          result = {
            id: body.id,
            company_entity_id: entity,
            revision,
            status: "active",
            document: { ...body.document, revision },
            events: [
              {
                id: body.eventId,
                kind: "save",
                created_at: new Date().toISOString(),
              },
            ],
            updated_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
            total: 0,
            paid: 0,
            returned: 0,
            fulfilled: false,
          };
          operations.set(body.eventId, result);
          visits.set(body.id, result);
        }
        if (failDraft) {
          failDraft = false;
          return route.abort("connectionreset");
        }
        return route.fulfill({ json: result });
      }
      return route.fulfill({
        json: {
          ok: true,
          rows: [],
          items: [],
          customers: [],
          visits: [],
          permissions: [],
          grants: [],
        },
      });
    });
    await page.goto(`${base}/sales/orders?id=${order.id}`);
    await expect(
      page.getByRole("heading", { name: "Order details", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("4 pieces can be selected")).toBeVisible();
    assert.equal(writes.length, 0);
    await page.screenshot({ path: `${out}/order-before-match-390.png` });
    holdCatalogue = true;
    await page
      .getByRole("button")
      .filter({ hasText: "Custom lehenga" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Item master", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Checking received items…")).toBeVisible();
    await page.screenshot({ path: `${out}/order-item-picker-loading-390.png` });
    releaseCatalogue();
    await expect(page.locator(".so-master-choice").first()).toBeVisible();
    await page
      .getByRole("textbox", { name: "Search items or code" })
      .fill("unavailable");
    await expect(
      page.getByText("No matching items.", { exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: `${out}/order-item-picker-unavailable-390.png`,
    });
    await page
      .getByRole("textbox", { name: "Search items or code" })
      .fill("missing-query");
    await expect(
      page.getByText("No matching items.", { exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: `${out}/order-item-picker-empty-390.png` });
    await page
      .getByRole("textbox", { name: "Search items or code" })
      .fill("EX-LH48");
    await expect(page.locator(".so-master-choice")).toHaveCount(1);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `${out}/order-item-picker-390.png` });
    await page
      .getByRole("button")
      .filter({ hasText: "EX-LH48 · Maroon lehenga" })
      .click();
    await page.getByRole("button", { name: /LOT-4/ }).click();
    await expect(
      page.getByRole("heading", { name: "Finished item", exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: `${out}/order-match-review-390.png` });
    assert.equal(writes.length, 0, "Review cannot match or move stock.");
    await page
      .getByRole("button", { name: "Choose another item", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Item master", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button")
      .filter({ hasText: "EX-LH48 · Maroon lehenga" })
      .click();
    await page.getByRole("button", { name: /LOT-4/ }).click();
    assert.equal(writes.length, 0, "Choosing another item has no side effect.");
    await page
      .getByRole("button", { name: "Use this item", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Check original request", exact: true }),
    ).toBeVisible();
    const original = structuredClone(writes[0]);
    await page.reload();
    await page
      .getByRole("button", { name: "Check original request", exact: true })
      .click();
    await expect(page.getByText("5 pieces can be selected")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Check original request", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Create invoice", exact: true }),
    ).toBeEnabled();
    assert.deepEqual(writes[1], original);
    assert.equal(fulfilment.matches.length, 4);
    await page.screenshot({ path: `${out}/order-matched-390.png` });
    await page
      .getByRole("button", { name: "Create invoice", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Invoice from order", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("spinbutton", {
        name: "Invoice quantity for Cotton kurta",
        exact: true,
      })
      .fill("2");
    await page
      .getByRole("checkbox", { name: "Select Custom lehenga", exact: true })
      .check();
    const keyboardChoice = page.getByRole("checkbox", {
      name: "Select Custom lehenga",
      exact: true,
    });
    await page.keyboard.press("Tab");
    await keyboardChoice.focus();
    assert.equal(
      await keyboardChoice.evaluate(
        (input) => getComputedStyle(input.nextElementSibling).outlineStyle,
      ),
      "solid",
    );
    await page.keyboard.press("Space");
    await expect(keyboardChoice).not.toBeChecked();
    await page.keyboard.press("Space");
    await expect(keyboardChoice).toBeChecked();
    await page
      .getByRole("spinbutton", {
        name: "Invoice quantity for Cotton kurta",
        exact: true,
      })
      .click();
    await page.screenshot({ path: `${out}/order-invoice-selection-390.png` });
    assert.equal(writes.length, 2, "Selection has no database write.");
    await page.reload();
    await page
      .getByRole("button", { name: "Create invoice", exact: true })
      .click();
    await expect(
      page.getByRole("spinbutton", {
        name: "Invoice quantity for Cotton kurta",
        exact: true,
      }),
    ).toHaveValue("2");
    await expect(
      page.getByRole("checkbox", {
        name: "Select Custom lehenga",
        exact: true,
      }),
    ).toBeChecked();
    await page
      .getByRole("button", { name: "Continue to checkout", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Check original request", exact: true }),
    ).toBeVisible();
    const draft = structuredClone(writes[2]);
    assert.equal(draft.action, "save");
    assert.equal(draft.document.document.lines.length, 2);
    assert.equal(draft.document.document.h.sourceOrderId, order.id);
    assert.equal(
      draft.document.document.lines[1].sourceOrderReferenceCode,
      "REF-LH12",
    );
    await page.reload();
    await page
      .getByRole("button", { name: "Check original request", exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`/sales\\?visit=${draft.id}`), {
      timeout: 45000,
    });
    assert.deepEqual(writes[3], draft);
    assert.equal(visits.size, 1);
    await expect(
      page.getByRole("heading", { name: "Cart", exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: `${out}/order-checkout-draft-390.png` });
    assert(
      !writes.some((w) => w.action === "confirm"),
      "Preparing a draft never issues an invoice.",
    );
    await page.goto(`${base}/sales/orders?id=${order.id}`);
    stateError = true;
    await page.reload();
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "Fixture fulfilment unavailable." }),
    ).toBeVisible();
    await page.screenshot({ path: `${out}/order-error-390.png` });
    await expect(
      page.getByRole("button", { name: "Order actions", exact: true }),
    ).toHaveCount(0);
    stateError = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(page.getByText("5 pieces can be selected")).toBeVisible();
    order = {
      ...order,
      revision: 3,
      lines: order.lines.map((line, index) => ({
        ...line,
        invoiced: index === 0 ? 2 : index === 3 ? 1 : 0,
      })),
    };
    fulfilment.matches = fulfilment.matches.map((match) => ({
      ...match,
      invoiced: order.lines.find((line) => line.id === match.lineId).invoiced,
      available: [order.lines[0].id, order.lines[3].id].includes(match.lineId)
        ? 0
        : 1,
    }));
    fulfilment.invoices = [
      {
        id: draft.id,
        reference: "SI-0091",
        total: 10100,
        paid: 10100,
        createdAt: new Date().toISOString(),
        items: [
          {
            id: id(700),
            lineId: order.lines[0].id,
            quantity: 2,
            unit: "pcs",
            name: "Cotton kurta",
            code: "EX-1",
            kind: "ready",
          },
          {
            id: id(701),
            lineId: order.lines[3].id,
            quantity: 1,
            unit: "pcs",
            name: "Custom lehenga",
            code: "EX-LH48",
            kind: "custom",
          },
        ],
      },
    ];
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Order progress", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("SI-0091 · 3 pieces invoiced", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Remaining · 2 pieces", { exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: `${out}/order-partially-invoiced-390.png` });
    await page
      .getByRole("button", { name: "Invoice remaining items", exact: true })
      .click();
    await expect(page.getByRole("checkbox")).toHaveCount(2);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    assert.equal(
      writes.length,
      4,
      "Progress review and choosing remaining quantities have no new write.",
    );
    const issuedFixture = visits.get(draft.id);
    visits.set(draft.id, {
      ...issuedFixture,
      status: "confirmed",
      revision: 2,
      total: 10100,
      paid: 10100,
      invoice_number: "SI-0091",
      document: {
        ...issuedFixture.document,
        status: "confirmed",
        revision: 2,
        document: {
          ...issuedFixture.document.document,
          h: {
            ...issuedFixture.document.document.h,
            issued_invoice_number: "SI-0091",
          },
        },
      },
    });
    await page.locator(".so-progress-invoice").click();
    await expect(page).toHaveURL(new RegExp(`/sales\\?visit=${draft.id}`));
    await expect(page.locator(".wf-issued-invoice")).toBeVisible();
    assert.equal(
      writes.length,
      4,
      "Opening a prior invoice must not create a new invoice or save a new proposal.",
    );
    await page.goto(`${base}/sales/orders?id=${order.id}`);
    await expect(
      page.getByRole("heading", { name: "Order progress", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Order actions", exact: true }),
    ).toHaveCount(0);
    await page.goto(`${base}/sales/orders?id=${order.id}&editor=1`);
    await expect(
      page.getByRole("button", { name: "Edit sales order", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "Edit sales order", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Save sales order", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: "Cancel remaining demand",
        exact: true,
      }),
    ).toBeEnabled();
    assert.equal(
      writes.length,
      4,
      "Existing technical editor can open without changing the order.",
    );
    await page.goto(`${base}/sales/orders?id=${order.id}`);
    await expect(
      page.getByRole("heading", { name: "Order progress", exact: true }),
    ).toBeVisible();
    for (const width of [360, 412, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      );
      assert.equal(overflow, false);
    }
    assert.deepEqual(errors, []);
    writeFileSync(
      `${out}/order-browser-results.json`,
      JSON.stringify(
        {
          referenceViewport: "390x844",
          otherWidths: [360, 412, 1280],
          mode: "fictional HTTP fixtures",
          consoleErrors,
          consoleNote:
            "Connection-reset and 503 errors are deliberate recovery fixtures; list retained verbatim for inspection.",
          checks: [
            "matching review has zero writes",
            "lost matching acknowledgement refresh exact replay",
            "distinct reference and actual codes",
            "quantity selection has zero writes",
            "keyboard selection and visible focus use the canonical checkbox",
            "checkout saves one draft, never confirms",
            "lost draft acknowledgement refresh exact replay",
            "error retry clears state",
            "populated, loading, empty and unavailable item states",
            "choose another item does not save a match",
            "partial invoice progress retains prior invoice and selects only remaining quantities",
            "prior invoice link opens the actual read-only issued record",
            "no overflow control; original editor preserved at technical destination without writes",
            "no page exceptions or overflow",
          ],
          writes: writes.length,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS Sales Order actual-item browser flow: review → match → lost acknowledgement/refresh/original retry → select quantities → durable invoice draft/checkout; no premature invoice; error/retry and responsive bounds.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
