/* O44 actual Source Order entry. Fictional intercepted HTTP proves rendered
 * selection behavior, not persistence; native/API stock proofs are separate. */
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
    const screen = page.locator(".order-invoice-quantities"),
      continueButton = screen.getByRole("button", {
        name: "Continue to checkout",
        exact: true,
      });
    async function open() {
      await page.goto(
        `${base}/sales/orders/fulfilment?id=${data.state.order.id}&entity=${f.entity}&view=source&line=${data.state.order.lines[3].id}`,
      );
      await page
        .getByRole("button", { name: "Select invoice quantities", exact: true })
        .click();
      await expect(screen).toBeVisible();
    }
    const row = (name) =>
      screen.getByRole("button", { name: new RegExp(name) });
    async function nativeSelection() {
      await row("Kids shirt").click();
      await row("Festive kurta").click();
      await expect(screen.locator("footer>strong")).toHaveText(
        "3 selected · quoted ₹10,100",
      );
    }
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
    await open();
    await nativeSelection();
    await expect(continueButton).toBeEnabled();
    assert.equal((await screen.locator(">header").boundingBox()).height, 76); // V3 554:164
    assert.equal((await screen.locator(">footer").boundingBox()).y, 721);
    assert.equal((await screen.locator(">footer").boundingBox()).height, 123);
    assert.equal((await continueButton.boundingBox()).height, 48);
    for (const r of await screen.locator(".sales-v2-exact-selection").all())
      assert.equal((await r.boundingBox()).height, 76);
    const geometry = await screen.evaluate((root) =>
      Object.fromEntries(
        [
          ".order-invoice-quantities-source",
          ".order-invoice-quantities-title",
          ".sales-v2-exact-selection",
          ".order-invoice-quantities-note",
          "footer>strong",
          "footer>.tf-primary",
        ].map((sel) => {
          const b = root.querySelector(sel).getBoundingClientRect();
          return [sel, { x: b.x, y: b.y, width: b.width, height: b.height }];
        }),
      ),
    );
    await shot("O44");
    assert.equal(writes.length, 0);
    await row("Cotton kurta").focus();
    await page.keyboard.press("Space");
    await expect(row("Cotton kurta")).toHaveAttribute("aria-pressed", "false");
    await expect(screen.locator("footer>strong")).toHaveText(
      "1 selected · quoted ₹8,000",
    );
    await page.keyboard.press("Enter");
    await expect(row("Cotton kurta")).toHaveAttribute("aria-pressed", "true");
    await screen.getByRole("button", { name: "Back", exact: true }).click();
    await expect(
      page.getByRole("button", {
        name: "Select invoice quantities",
        exact: true,
      }),
    ).toBeVisible();
    assert.equal(
      writes.length,
      0,
      "Back to the original Source Order does not save or invoice",
    );
    await page
      .getByRole("button", { name: "Select invoice quantities", exact: true })
      .click();
    await nativeSelection();
    await page.setViewportSize({ width: 320, height: 844 });
    await shot("O44-320");
    await expect(continueButton).toBeInViewport();
    await page.setViewportSize({ width: 390, height: 844 });
    data = fixture();
    data.state.preference = "together";
    await open();
    await nativeSelection();
    await expect(continueButton).toBeDisabled();
    await shot("O44-together-partial-blocked");
    await row("Kids shirt").click();
    await row("Festive kurta").click();
    await expect(continueButton).toBeEnabled();
    data = fixture();
    data.state.pieces[0].location_id = f.retail;
    await open();
    await expect(continueButton).toBeDisabled();
    await expect(screen.getByRole("alert")).toHaveText(
      "Choose items from one selling godown for each invoice.",
    );
    await shot("O44-mixed-locations-blocked");
    data = fixture();
    data.state.pieces = data.state.pieces.filter(
      (p) => p.name !== "Kids shirt",
    );
    await open();
    await expect(row("Kids shirt")).toBeDisabled();
    await expect(row("Kids shirt")).toContainText("Not physically available");
    await expect(row("Kids shirt")).toContainText("Quoted ₹630");
    await shot("O44-unavailable");
    data = fixture();
    data.state.order.lines[0].name =
      "Long actual cotton kurta name with an exceptionally detailed description that staff must still be able to read";
    data.state.order.lines[0].size = "M";
    data.state.pieces[0].size = "L";
    await open();
    await expect(row("Long actual cotton")).toContainText("1 of 1");
    await shot("O44-long-name-exact-variant");
    data = fixture();
    data.state.pieces[0].quantity = 4;
    data.state.pieces = data.state.pieces.filter((p) => p.id !== f.id(29431));
    await open();
    const lot = screen.getByRole("spinbutton", {
      name: "Invoice quantity for Cotton kurta",
    });
    await expect(lot).toHaveValue("2");
    await lot.fill("1");
    await expect(continueButton).toBeEnabled();
    await lot.fill("3");
    await expect(continueButton).toBeDisabled();
    await shot("O44-lot-over-order-blocked");
    await lot.fill("1");
    await shot("O44-partial-actual-lot");
    data = fixture();
    data.state.piecePagingVersion = 1;
    pageDelay = true;
    await open();
    await expect(screen.getByRole("status")).toHaveText(
      "Checking original order stock…",
    );
    await expect(continueButton).toBeDisabled();
    await shot("O44-loading");
    pageDelay = false;
    await expect(continueButton).toBeEnabled();
    data = fixture();
    piecePool = [
      ...data.state.pieces,
      ...Array.from({ length: 200 }, (_, n) => ({
        ...data.state.pieces[0],
        id: f.id(29500 + n),
        barcode: `UF-O44-PAGE-${n + 1}`,
      })),
    ];
    data.state.piecePagingVersion = 1;
    data.state.hasMore = true;
    data.state.pieces = piecePool.slice(0, 201);
    await open();
    await nativeSelection();
    const more = screen.getByRole("button", {
      name: "Load more eligible pieces",
      exact: true,
    });
    await more.click();
    await expect(more).toBeEnabled();
    await more.click();
    await expect(more).toHaveCount(0);
    await expect(row("Kids shirt")).toHaveAttribute("aria-pressed", "false");
    await expect(screen.locator("footer>strong")).toHaveText(
      "3 selected · quoted ₹10,100",
    );
    await expect(continueButton).toBeEnabled();
    await shot("O44-paged205-retains-explicit-quantities");
    piecePool = null;
    data = fixture();
    data.state.piecePagingVersion = 1;
    pageMode = "empty";
    await open();
    await expect(screen.getByRole("status")).toHaveText(
      "No eligible exact pieces loaded for this order.",
    );
    await expect(continueButton).toBeDisabled();
    await shot("O44-empty");
    pageMode = "error";
    await open();
    await expect(screen.getByRole("alert")).toContainText(
      "Fictional original stock unavailable",
    );
    await expect(continueButton).toBeDisabled();
    await shot("O44-error");
    pageMode = "ready";
    await screen
      .getByRole("button", { name: "Reload original stock", exact: true })
      .click();
    await expect(continueButton).toBeEnabled();
    pageMode = "malformed";
    await open();
    await expect(screen.getByRole("alert")).toBeVisible();
    await expect(continueButton).toBeDisabled();
    await shot("O44-foreign-page-blocked");
    pageMode = "ready";
    data = fixture();
    await open();
    await nativeSelection();
    await continueButton.click();
    await page.waitForURL(/\/sales\?visit=.*checkout=1/);
    await expect.poll(() => writes.length).toBeGreaterThan(0);
    const visit = writes[0].document,
      lines = visit.document.lines;
    assert.equal(lines.length, 3);
    assert.deepEqual(
      lines.map((l) => l.stockId).sort(),
      [f.id(29430), f.id(29431), f.id(29434)].sort(),
    );
    for (const line of lines) {
      const stock = data.state.pieces.find((p) => p.id === line.stockId);
      assert.equal(line.stockBarcode, stock.barcode);
      assert.equal(line.stockRevision, stock.revision);
      assert.equal(line.pieceColour, stock.colour);
      assert.equal(line.pieceSize, stock.size);
      assert.equal(
        line.rate,
        stock.retailPreset,
        "Checkout binds actual receipt price, not SO quote or master preview",
      );
      assert.equal(line.sourceSalesOrderId, data.state.order.id);
      assert.equal(line.sourceSalesOrderRevision, 1);
      assert.equal(line.qty, 1);
    }
    assert.equal(visit.document.h.godown, f.location);
    assert(writes.every((w) => w.action === "save"));
    assert.deepEqual(errors, []);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          captures,
          geometry,
          pageErrors: errors,
          consoleHealth,
          draftWrites: writes.length,
          financialWrites: 0,
          actualSelectedStockIds: lines.map((l) => l.stockId),
        },
        null,
        2,
      ),
    );
    console.log(
      `PASS O44 + ${captures.length - 1} supplemental states via actual Source Order entry; exact stock/variant/location and receipt-price draft bindings preserved; no financial commands.`,
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
