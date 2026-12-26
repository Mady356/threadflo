/* Invoicing from a sourced Sales Order once its item is matched. The older
 * "select quantities to bill" page is gone: "Invoice ready pieces" opens
 * checkout with the ready pieces, and pieces are changed on the standard
 * "Choose pieces" list. Fictional intercepted HTTP proves rendered behaviour,
 * not persistence; native/API stock proofs are separate. */
const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const f = require("./fixtures/design-fidelity.cjs");
const {
  fictionalOrderPiecePage,
} = require("./fixtures/sales-order-piece-page.cjs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198";
const out =
  process.env.FINAL_TEST_OUTPUT ||
  "/private/tmp/threadflo-sales-v2-qa/order-invoice-quantities";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
fs.mkdirSync(out, { recursive: true });
function fixture() {
  const order = {
    id: f.id(29400),
    entity: f.entity,
    reference: "SO-2048",
    revision: 1,
    status: "open",
    customer: { id: f.id(29401), name: "Aditi Sharma", phone: "0000001234" },
    neededBy: "",
    lines: [
      ["Cotton kurta", 2, 1050, "CK18", "Navy", "M"],
      ["Kids shirt", 1, 630, "KS14", "Navy", "S"],
      ["Festive kurta", 1, 1950, "FK18", "Rust", "L"],
      ["Custom lehenga", 1, 8000, "EX-LH48", "Maroon", "M"],
    ].map(([name, quantity, estimatedRate, code, colour, size], n) => ({
      id: f.id(29410 + n),
      kind: n === 3 ? "custom" : "ready",
      ...(n === 3 ? {} : { productId: f.id(29420 + n) }),
      name,
      quantity,
      estimatedRate,
      code,
      colour,
      size,
      unit: "pcs",
      fulfilment: n === 3 ? "Source" : "Ready",
      instructions: "",
      instructionVersion: 1,
      invoiced: 0,
      cancelled: 0,
    })),
  };
  const pieces = [0, 0, 1, 2, 3].map((n, i) => ({
    id: f.id(29430 + i),
    product_id: f.id(29420 + n),
    location_id: f.location,
    barcode: `UF-O44-${i + 1}`,
    quantity: 1,
    colour: order.lines[n].colour,
    size: order.lines[n].size,
    unit: "pcs",
    revision: 0,
    serialized: true,
    retailPreset: order.lines[n].estimatedRate + 50,
    allocated_line: n === 3 ? order.lines[3].id : null,
    name: order.lines[n].name,
    code: order.lines[n].code,
  }));
  const products = order.lines.map((line, n) => ({
    ...f.products[0],
    id: f.id(29420 + n),
    title: line.name,
    colour: line.colour,
    business_product_code: line.code,
    metadata: { size: line.size, colour: line.colour, unit: "pcs" },
  }));
  return {
    state: {
      version: 1,
      sourceProjectionVersion: 1,
      order,
      preference: "partial",
      revision: 0,
      pieces,
      hasMore: false,
      reservations: [],
      invoices: [],
      advances: [],
      advanceUsage: [],
      sourceMatches: [
        {
          id: f.id(29450),
          lineId: order.lines[3].id,
          stockId: pieces[4].id,
          purchaseId: f.id(29451),
          purchaseLineId: f.id(29452),
          source: {
            id: order.lines[3].id,
            name: order.lines[3].name,
            code: order.lines[3].code,
            instructions: "",
            quantity: 1,
            unit: "pcs",
          },
        },
      ],
    },
    products,
  };
}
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
      { store: f.initialStore },
    );
    const page = await context.newPage(),
      errors = [],
      consoleHealth = [],
      captures = [],
      writes = [],
      drafts = new Map();
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (["warning", "error"].includes(m.type())) {
        const url = m.location().url,
          text = m.text();
        consoleHealth.push({
          level: m.type(),
          url,
          text,
          classification:
            url.startsWith(`${base}/api/sales/`) &&
            /^Failed to load resource: (?:the server responded with a status of (?:403|404|503)\b|net::ERR_FAILED)/.test(
              text,
            )
              ? "expected-fictional-resource-failure"
              : "review-required",
        });
      }
    });
    let data = fixture(),
      piecePool = null,
      mode = "ready",
      pageMode = "ready",
      pageDelay = false;
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (url.pathname === "/api/workspace/bootstrap")
        return route.fulfill({
          json: {
            user: { id: "u-owner", role: "owner" },
            business: f.initialStore.businessGroup,
            entities: f.initialStore.companyEntities,
            locations: f.locations,
            activeEntityId: f.entity,
          },
        });
      if (url.pathname === "/api/sales/fulfilment") {
        assert.equal(
          req.method(),
          "GET",
          "O44 selection must never mutate allocation",
        );
        if (url.searchParams.get("pieces") === "1") {
          if (pageDelay) await new Promise((r) => setTimeout(r, 1200));
          if (pageMode === "error")
            return route.fulfill({
              status: 503,
              json: { error: "Fictional original stock unavailable" },
            });
          const body = fictionalOrderPiecePage(
            data.state,
            url,
            pageMode === "empty" ? [] : piecePool || data.state.pieces,
          );
          if (pageMode === "malformed") body.orderId = f.id(29999);
          return route.fulfill({ json: body });
        }
        if (mode === "error")
          return route.fulfill({
            status: 503,
            json: { error: "Original source unavailable" },
          });
        return route.fulfill({ json: data.state });
      }
      if (url.pathname === "/api/sales/catalogue") {
        assert.equal(url.searchParams.get("entity"), f.entity);
        return route.fulfill({
          json: {
            items: data.products.map((p) => ({
              product: p,
              line: {
                name: p.title,
                code: p.business_product_code,
                unit: "pcs",
                rate: 9999,
                priceKnown: true,
                priceOrigin: "Fictional master preview",
                taxReviewRequired: true,
                variant: p.colour,
              },
              stock: { here: 10, elsewhere: 0, reserved: 0, label: "Fixture" },
            })),
          },
        });
      }
      if (url.pathname === "/api/sales/visits") {
        if (req.method() === "GET") {
          const d = drafts.get(url.searchParams.get("id"));
          return route.fulfill(
            d
              ? { json: d }
              : { status: 404, json: { error: "No fictional saved draft" } },
          );
        }
        const b = req.postDataJSON();
        writes.push(b);
        assert.equal(
          b.action,
          "save",
          "O44 may create a draft only, never issue/payment/handover",
        );
        const d = {
          id: b.id,
          company_entity_id: f.entity,
          revision: (drafts.get(b.id)?.revision || 0) + 1,
          status: "active",
          document: {
            ...b.document,
            revision: (drafts.get(b.id)?.revision || 0) + 1,
          },
          lines: [],
          receipts: [],
          events: [],
          total: 0,
          paid: 0,
          returned: 0,
          fulfilled: false,
        };
        drafts.set(b.id, d);
        return route.fulfill({ json: d });
      }
      if (url.pathname === "/api/sales/pieces")
        return route.fulfill({ json: { pieces: [], next: null } });
      assert.equal(req.method(), "GET", `Unexpected mutation ${url.pathname}`);
      return route.fulfill({ json: {} });
    });
    const source = `${base}/sales/orders/fulfilment?id=${data.state.order.id}&entity=${f.entity}&view=source&line=${data.state.order.lines[3].id}`;
    const list = page.locator(".sales-v2-piece-task");
    const row = (barcode) => list.getByRole("button", { name: new RegExp(barcode) });
    const done = list.getByRole("button", { name: "Done", exact: true });
    async function shot(name) {
      await page.evaluate(() => {
        document.activeElement?.blur();
        return document.fonts.ready;
      });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        "No horizontal overflow",
      );
      await page.screenshot({
        path: `${out}/${name}.png`,
        animations: "disabled",
      });
      captures.push({ state: name, path: `${out}/${name}.png` });
    }
    // The sourced order page once the received item is matched.
    await page.goto(source);
    await expect(page.locator(".source-mixed-status")).toHaveText(
      "Item received and matched",
    );
    await expect(
      page.getByRole("link", { name: /^Ready-made items/ }),
    ).toContainText("4 pieces");
    await shot("source-matched");
    // Choosing pieces uses the same list as every other order invoice.
    await page.goto(source + "&choose=1");
    await expect(
      page.getByRole("heading", { name: "Choose pieces", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".order-invoice-quantities")).toHaveCount(0);
    await expect(list.getByRole("heading", { level: 2 })).toHaveText(
      "5 ready pieces",
    );
    for (const n of [1, 2, 3, 4, 5])
      await expect(row(`UF-O44-${n}`)).toHaveAttribute("aria-pressed", "true");
    await expect(list.locator("footer > strong")).toHaveText("5 pcs · ₹12,680");
    await shot("choose-pieces");
    await row("UF-O44-3").click();
    await expect(row("UF-O44-3")).toHaveAttribute("aria-pressed", "false");
    await expect(list.locator("footer > strong")).toHaveText("4 pcs · ₹12,050");
    await expect(done).toBeEnabled();
    assert.equal(writes.length, 0, "Choosing pieces saves nothing");
    // "Deliver together" cannot leave a ready piece behind.
    data = fixture();
    data.state.preference = "together";
    await page.goto(source + "&choose=1");
    await row("UF-O44-3").click();
    await expect(done).toBeDisabled();
    await shot("choose-pieces-together-blocked");
    await row("UF-O44-3").click();
    await expect(done).toBeEnabled();
    assert.equal(writes.length, 0);
    // "Invoice ready pieces" opens checkout directly with the ready pieces.
    data = fixture();
    await page.goto(source);
    await page
      .getByRole("button", { name: "Invoice ready pieces", exact: true })
      .click();
    await expect(page).toHaveURL(/\/sales\?visit=[0-9a-f-]+&checkout=1$/);
    await expect.poll(() => writes.length).toBeGreaterThan(0);
    assert(
      writes.every((write) => write.action === "save"),
      "Only a draft invoice is saved; nothing is issued",
    );
    assert.equal(
      writes[0].document.document.lines.reduce((n, line) => n + Number(line.qty), 0),
      5,
    );
    assert(
      writes[0].document.document.lines.every(
        (line) => line.sourceSalesOrderId === data.state.order.id,
      ),
      "Every draft line stays linked to the Sales Order",
    );
    await context.close();
    assert.deepEqual(errors, []);
    assert.deepEqual(
      consoleHealth.filter((row) => row.classification === "review-required"),
      [],
    );
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify({ captures, writes: writes.length, consoleHealth }, null, 2),
    );
    console.log(
      `PASS sourced order invoicing: matched page, standard piece list, together guard, direct checkout draft (${captures.length} captures).`,
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
