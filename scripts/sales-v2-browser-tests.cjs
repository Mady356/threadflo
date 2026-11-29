/* Actual operational routes; browser-only fictional API fixtures. SQL money /
 * stock assertions are separate native-Postgres suites, not claimed here.
 * Browser plugin unavailable: regular Playwright is the documented fallback. */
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
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out =
    process.env.DESIGN_TEST_OUT ||
    "/private/tmp/threadflo-sales-v2-qa/new-flows";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
mkdirSync(out, { recursive: true });
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const store = structuredClone(initialStore);
    store.media = [
      {
        id: id(900),
        product_id: store.products[0].id,
        media_type: "image",
        purpose: "product_photo",
        media_url: "/visual-decomposition/kurta_front.png",
      },
    ];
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
            name: "Fictional operator",
            email: "fixture@example.invalid",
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
      visits = new Map(),
      writes = [],
      measurements = {};
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    const customer = { id: id(950), name: "Aditi Sharma", phone: "0000001234" },
      order = {
        id: id(960),
        entity,
        reference: "SO-FIXTURE",
        revision: 1,
        status: "open",
        customer,
        neededBy: "2026-11-28",
        lines: [
          {
            id: id(961),
            kind: "ready",
            productId: store.products[0].id,
            name: "Cotton kurta",
            code: "EX-1",
            colour: "Navy",
            quantity: 3,
            unit: "pcs",
            estimatedRate: 1050,
            fulfilment: "Ready",
            instructions: "",
            instructionVersion: 1,
            invoiced: 0,
            cancelled: 0,
          },
          {
            id: id(962),
            kind: "custom",
            name: "Custom kurta",
            code: "REF-LH12",
            colour: "Navy",
            quantity: 2,
            unit: "pcs",
            estimatedRate: 4000,
            fulfilment: "Make",
            instructions: "Long sleeves",
            instructionVersion: 1,
            invoiced: 0,
            cancelled: 0,
          },
        ],
      };
    let fulfilment = {
      version: 1,
      order,
      preference: "together",
      revision: 0,
      hasMore: false,
      pieces: [0, 1, 2].map((n) => ({
        id: id(970 + n),
        product_id: store.products[0].id,
        location_id: location,
        barcode: `FIC-${n}`,
        quantity: 1,
        status: "in_stock",
        colour: "Navy",
        revision: 0,
        allocated_line: null,
        name: "Cotton kurta",
        code: "EX-1",
      })),
      reservations: [],
      invoices: [],
      advances: [],
      advanceUsage: [],
    };
    await page.route("**/*", async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (request.method() !== "GET")
        writes.push({ url: url.pathname, body: request.postDataJSON() });
      if (url.pathname === "/api/workspace/bootstrap")
        return route.fulfill({
          json: {
            user: { id: "u-owner", role: "owner" },
            business: store.businessGroup,
            entities: store.companyEntities,
            locations,
            activeEntityId: entity,
          },
        });
      if (url.pathname === "/api/sales/visits") {
        if (request.method() === "GET") {
          const record = visits.get(url.searchParams.get("id"));
          return route.fulfill({
            status: record ? 200 : 404,
            json: record || { error: "Not found" },
          });
        }
        const body = request.postDataJSON(),
          old = visits.get(body.id),
          record = {
            id: body.id,
            company_entity_id: entity,
            document: body.document,
            revision: (old?.revision || 0) + 1,
            status: "active",
            updated_at: new Date().toISOString(),
            total: 0,
            paid: 0,
            returned: 0,
            events: [
              ...(old?.events || []),
              { id: body.eventId, kind: "save" },
            ],
          };
        visits.set(body.id, record);
        return route.fulfill({ json: record });
      }
      if (url.pathname === "/api/sales/pieces") {
        const stock = store.inventoryUnits.find(
          (u) => u.product_id === url.searchParams.get("product"),
        );
        return route.fulfill({
          json: {
            pieces: stock
              ? [
                  {
                    id: stock.id,
                    barcode: stock.barcode,
                    quantity: 10,
                    colour: stock.metadata.pieceColour,
                    size: stock.metadata.pieceSize,
                    revision: 0,
                    unit: "pcs",
                    serialized: false,
                    retailPreset: stock.selling_price,
                  },
                ]
              : [],
            hasMore: false,
          },
        });
      }
      if (url.pathname === "/api/sales/credits")
        return route.fulfill({ json: { version: 1, credits: [] } });
      if (url.pathname === "/api/sales/orders")
        return route.fulfill({
          json: url.searchParams.has("id")
            ? { order, revisions: [] }
            : { orders: [order], next: null },
        });
      if (url.pathname === "/api/sales/fulfilment") {
        if (request.method() === "GET")
          return route.fulfill({ json: fulfilment });
        const body = request.postDataJSON();
        if (body.request.action === "preference")
          fulfilment = {
            ...fulfilment,
            revision: fulfilment.revision + 1,
            preference: body.request.preference,
          };
        return route.fulfill({ json: fulfilment });
      }
      return route.fulfill({ json: {} });
    });
    async function shot(name) {
      await page.evaluate(() => document.fonts.ready);
      await page
        .locator(".tf-app img")
        .evaluateAll((images) =>
          Promise.all(images.map((img) => img.decode().catch(() => undefined))),
        );
      await page.screenshot({
        path: `${out}/${name}.png`,
        animations: "disabled",
      });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        "No horizontal page overflow",
      );
      measurements[name] = await page.evaluate(() =>
        Object.fromEntries(
          [
            ".sv-context",
            ".sv-customer",
            ".wf-catalogue-card",
            ".wf-product-name",
            ".sales-v2-checkout-scroll",
            ".sales-v2-channel",
            ".sales-v2-payment-title",
            ".sales-v2-cart .tf-icon-action img",
            ".sales-v2-task",
          ].flatMap((selector) => {
            const el = document.querySelector(selector);
            if (!el) return [];
            const r = el.getBoundingClientRect(),
              c = getComputedStyle(el);
            return [
              [
                selector,
                {
                  x: r.x,
                  y: r.y,
                  width: r.width,
                  height: r.height,
                  font: c.font,
                  fontSize: c.fontSize,
                  padding: c.padding,
                  margin: c.margin,
                  display: c.display,
                  visibility: c.visibility,
                  minHeight: c.minHeight,
                },
              ],
            ];
          }),
        ),
      );
    }
    await page.goto(base + "/sales");
    await expect(
      page.getByRole("button", { name: "Add Cotton kurta", exact: true }),
    ).toBeVisible();
    await shot("sell-390");
    await page
      .getByRole("button", { name: "Add Cotton kurta", exact: true })
      .click();
    await expect(
      page.getByRole("status").filter({ hasText: "Added to cart" }),
    ).toBeVisible();
    assert.equal(
      await page.getByRole("dialog").count(),
      0,
      "Add never opens a scrim/modal",
    );
    await page.locator('.sv-footer').getByRole("button", { name: /View cart/ }).click();
    await expect(
      page.getByRole("heading", { name: "Cart", exact: true }),
    ).toBeVisible();
    await shot("cart-one-390");
    await page
      .getByRole("button", { name: "Increase Cotton kurta", exact: true })
      .click();
    await expect(
      page.getByLabel("Cart quantity Cotton kurta", { exact: true }),
    ).toHaveText("2");
    await shot("cart-two-same-390");
    await page.getByRole("button", { name: "Close cart", exact: true }).click();
    await page
      .getByRole("button", { name: "Add Kids shirt", exact: true })
      .click();
    assert.equal(await page.getByRole("dialog").count(), 0);
    await page.locator('.sv-footer').getByRole("button", { name: /View cart/ }).click();
    await shot("cart-mixed-390");
    await page
      .getByRole("button", {
        name: "Continue to invoice checkout",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("heading", { name: "Checkout", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Review invoice", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByText("Received · ₹0", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Cash", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    await shot("checkout-exact-piece-required-390");
    for (const name of ["Cotton kurta", "Kids shirt"]) {
      await page
        .getByRole("button", {
          name: `Select exact piece · ${name}`,
          exact: true,
        })
        .click();
      await expect(
        page.getByRole("heading", { name: "Select piece or lot", exact: true }),
      ).toBeVisible();
      await page.locator(".retail-row").first().click();
    }
    await expect(
      page.getByRole("button", { name: "Review invoice", exact: true }),
    ).toBeEnabled();
    await page.getByRole("button", { name: "UPI", exact: true }).click();
    await expect(
      page.getByText("Received · UPI", { exact: true }).locator(".."),
    ).toContainText("₹2,730");
    await shot("checkout-retail-390");
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await expect(
      page.getByRole("region", { name: "Invoice needs details", exact: true }).getByRole("heading", { name: "Review tax details" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Finalize invoice", exact: true }),
    ).toHaveCount(0);
    await expect(page.getByText("Invoice not issued", {exact:true})).toBeVisible();
    await shot("review-missing-tax-blocked-390");
    measurements.checkout = await page
      .getByRole("region", {name: "Invoice needs details", exact: true})
      .evaluate((el) => {
        const c = getComputedStyle(el);
        return { width: el.getBoundingClientRect().width, font: c.fontFamily };
      });
    assert(measurements.checkout.font.includes("Manrope"));
    await page.goto(base + "/sales/orders");
    await expect(
      page
        .getByRole("navigation", { name: "Sales sections" })
        .getByRole("link", { name: "Sales Orders", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await shot("sales-orders-390");
    await page.goto(
      `${base}/sales/orders/fulfilment?id=${order.id}&entity=${entity}`,
    );
    await expect(
      page.getByRole("button", { name: "Reserve 3 ready pieces", exact: true }),
    ).toBeVisible();
    await shot("fulfilment-together-390");
    await page.getByRole("button", { name: /Deliver together/ }).click();
    await page
      .getByRole("radio", { name: /Allow partial delivery/ })
      .click();
    await page.getByRole("button", { name: "Save preference", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Invoice 3 ready pieces", exact: true }),
    ).toBeVisible();
    await shot("fulfilment-partial-390");
    await page.setViewportSize({ width: 320, height: 720 });
    await shot("fulfilment-partial-320");
    assert.deepEqual(errors, [], "No uncaught browser errors");
    assert(
      writes
        .filter((w) => w.url === "/api/sales/visits")
        .every((w) => w.body.action === "save"),
      "These component fixtures issue no accounting transaction",
    );
    writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          scope:
            "actual-route browser component tests with fictional API fixtures; not DB E2E",
          errors,
          measurements,
          writes: writes.map((w) => ({
            url: w.url,
            action: w.body.action || w.body.request?.action,
          })),
          screenshots: 11,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS Sales V2 actual-route browser: nonblocking add, cart one/same/mixed quantities, exact-piece gate, retail checkout, tax fail-closed review, Sales Orders navigation, together/partial fulfilment and 320px overflow. " +
        out,
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
