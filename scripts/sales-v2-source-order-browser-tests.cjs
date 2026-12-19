/* Actual operational source-order routes with fictional intercepted HTTP.
 * Native DB/HTTP provenance is tested separately, not inferred from these mocks. */
const { chromium, expect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
const f = require("./fixtures/design-fidelity.cjs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = process.env.SOURCE_ORDER_TEST_OUT || "/private/tmp/threadflo-sales-v2-qa/source-orders";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
fs.mkdirSync(out, { recursive: true });
const nativeFrames = JSON.parse(
  fs.readFileSync("docs/sales-v2/figma-registry.json", "utf8"),
).sections.flatMap((section) => section.frames);
const order = {
  id: f.id(26000),
  entity: f.entity,
  reference: "SO-2048",
  revision: 1,
  status: "open",
  customer: { id: f.id(26001), name: "Aditi Sharma", phone: "987656641" },
  neededBy: "",
  lines: [
    {
      id: f.id(26002),
      kind: "custom",
      name: "Maroon lehenga",
      code: "REF-LH12",
      colour: "Maroon",
      quantity: 1,
      unit: "pcs",
      estimatedRate: 8000,
      fulfilment: "Source",
      instructions: "Maroon · full sleeves · floor-length",
      instructionVersion: 1,
      invoiced: 0,
      cancelled: 0,
      referenceAssets: [f.id(26003)],
    },
  ],
};
const piece = {
  id: f.id(26004),
  product_id: f.initialStore.products[0].id,
  location_id: f.location,
  quantity: 1,
  barcode: "EXACT-EX-LH48",
  revision: 0,
  colour: "Maroon",
  name: "Maroon lehenga",
  code: "EX-LH48",
  unit: "pcs",
  allocated_line: order.lines[0].id,
};
const match = {
  id: f.id(26005),
  lineId: order.lines[0].id,
  stockId: piece.id,
  purchaseId: f.id(26006),
  purchaseLineId: f.id(26007),
  source: {
    id: order.lines[0].id,
    name: "Maroon custom lehenga",
    code: "REF-LH12",
    instructions: order.lines[0].instructions,
    quantity: 1,
    unit: "pcs",
  },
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
      { store: f.initialStore },
    );
    const page = await context.newPage(),
      captures = [],
      errors = [],
      consoleErrors = [],
      writes = [];
    page.setDefaultNavigationTimeout(120000);
    page.setDefaultTimeout(30000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (m) => {
      if (["error", "warning"].includes(m.type())) consoleErrors.push(m.text());
    });
    let mode = "ready",
      candidateMode = "ready",
      matched = false,
      unavailable = false,
      readDelay = false;
    function state() {
      return {
        version: 1,
        order,
        revision: matched ? 1 : 0,
        preference: "together",
        pieces: matched && !unavailable ? [piece] : [],
        sourceMatches: matched ? [match] : [],
        hasMore: false,
        reservations: [],
        invoices: [],
        advances: [],
        advanceUsage: [],
      };
    }
    await page.route("**/*", async (route) => {
      const request = route.request(),
        url = new URL(request.url());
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
        if (request.method() === "POST") {
          const body = request.postDataJSON();
          writes.push(body);
          assert.equal(body.request.action, "matchPurchase");
          assert.equal(body.request.stockId, piece.id);
          assert.equal(body.request.stockRevision, piece.revision);
          assert.equal(body.request.acknowledged, true);
          matched = true;
          return route.fulfill({ json: state() });
        }
        if (url.searchParams.get("unavailable") === "1")
          return route.fulfill({
            json: {
              version: 1,
              pieces: [
                { ...piece, id: f.id(26008), quantity: 0, code: "EX-LH47" },
              ],
              hasMore: false,
              nextCursor: null,
            },
          });
        if (url.searchParams.has("candidates")) {
          if (candidateMode === "loading")
            await new Promise((resolve) => setTimeout(resolve, 1500));
          if (candidateMode === "error")
            return route.fulfill({
              status: 503,
              json: { error: "Fictional candidate read unavailable" },
            });
          return route.fulfill({
            json: {
              version: 1,
              pieces:
                candidateMode === "empty"
                  ? []
                  : candidateMode === "malformed"
                    ? [{ ...piece, product_id: "guessed" }]
                    : [piece],
              hasMore: false,
              nextCursor: null,
            },
          });
        }
        if (readDelay)
          await new Promise((resolve) => setTimeout(resolve, 1500));
        if (mode === "error")
          return route.fulfill({
            status: 503,
            json: { error: "Original source unavailable" },
          });
        if (mode === "foreign")
          return route.fulfill({
            json: {
              ...state(),
              sourceMatches: [{ ...match, lineId: f.id(26999) }],
            },
          });
        return route.fulfill({ json: state() });
      }
      if (url.pathname === "/api/sales/orders")
        return route.fulfill({
          json: {
            order,
            revisions: [],
            overview: {
              version: 1,
              plans: [],
              impacts: [],
              reserved: 0,
              advanceReceived: 0,
            },
          },
        });
      return route.fulfill({ json: {} });
    });
    const path = `${base}/sales/orders/fulfilment?id=${order.id}&entity=${f.entity}&view=source&line=${order.lines[0].id}`;
    async function open() {
      await page.goto(path);
    }
    async function shot(stateName) {
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
        return document.fonts.ready;
      });
      await page
        .locator('.tf-app img[src^="/approved/"]')
        .evaluateAll((images) =>
          Promise.all(images.map((image) => image.decode())),
        );
      assert.deepEqual(
        await page
          .locator('.tf-app img[src^="/approved/"]')
          .evaluateAll((images) =>
            images
              .filter((image) => !image.complete || image.naturalWidth <= 0)
              .map((image) => image.getAttribute("src")),
          ),
        [],
      );
      await page.screenshot({
        path: `${out}/${stateName}.png`,
        animations: "disabled",
      });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      const stateCode = stateName.match(/^([A-Z]+\d{2})(?:-|$)/)?.[1];
      captures.push({
        state: stateName,
        node:
          nativeFrames.find((frame) => frame.name.includes(`· ${stateCode} ·`))
            ?.id || null,
        path: `${out}/${stateName}.png`,
        url: page.url(),
        viewport: page.viewportSize(),
      });
    }
    await page.goto(`${base}/sales/orders?id=${order.id}&saved=1`);
    await page
      .getByRole("link", { name: "View sourcing details", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Choose received item", exact: true }),
    ).toBeVisible();
    await shot("O24-saved-source-entry");
    await open();
    const root = page.locator(".source-order-native");
    await expect(
      root.getByRole("button", { name: "Choose received item", exact: true }),
    ).toBeVisible();
    await shot("O13");
    await expect(
      root.getByRole("link", { name: "View original request", exact: true }),
    ).toHaveAttribute("href", `/sales/orders?id=${order.id}`);
    await root
      .getByRole("button", { name: "Choose received item", exact: true })
      .click();
    await expect(
      root.getByRole("heading", { name: "Choose an item", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: /EX-LH48 · Maroon lehenga/ })
      .click();
    await expect(
      root.getByText("0 available · not selectable", { exact: true }),
    ).toBeVisible();
    await expect(root.getByRole("button", { name: /EX-LH47/ })).toHaveCount(0);
    const selectedItem = root.getByRole("button", {
      name: /EX-LH48 · Maroon lehenga/,
    });
    await expect(selectedItem).toHaveAttribute("aria-pressed", "true");
    assert.equal(
      await selectedItem.evaluate(
        (element) => getComputedStyle(element).borderColor,
      ),
      "rgb(229, 222, 231)",
      "Exact native selected candidate retains neutral border, not an invented blue variant",
    );
    const selectedBox = await selectedItem.boundingBox();
    assert(
      selectedBox && Math.abs(selectedBox.height - 74) <= 1,
      "Exact native74px candidate height must not inherit obsolete margin14",
    );
    assert.equal(
      await root
        .getByPlaceholder("Code, design or barcode")
        .evaluate(
          (element) => getComputedStyle(element, "::placeholder").color,
        ),
      "rgb(26, 26, 46)",
    );
    await shot("O14");
    await root
      .getByRole("button", { name: "Use EX-LH48", exact: true })
      .click();
    await expect(
      root.getByRole("heading", { name: "Confirm actual item", exact: true }),
    ).toBeVisible();
    await shot("O15");
    assert.equal(
      writes.length,
      0,
      "Reference and actual item review are read-only",
    );
    await root
      .getByRole("button", { name: "Choose another", exact: true })
      .click();
    await expect(
      root.getByRole("heading", { name: "Choose an item", exact: true }),
    ).toBeVisible();
    await root
      .getByRole("button", { name: "Use EX-LH48", exact: true })
      .click();
    await root
      .getByRole("button", { name: "Confirm item for order", exact: true })
      .click();
    await expect(
      root.getByText("Independent Purchase receipt", { exact: true }),
    ).toBeVisible();
    await expect(
      root.getByRole("button", {
        name: "Select invoice quantities",
        exact: true,
      }),
    ).toBeEnabled();
    await shot("O16");
    assert.equal(writes.length, 1);
    await expect(
      root.getByRole("link", { name: "View article details", exact: true }),
    ).toHaveAttribute("href", `/more/products/${piece.product_id}`);
    await page.reload();
    await expect(root).toContainText("Ready to invoice");
    await shot("O16-reload-actual-source");
    assert.equal(
      writes.length,
      1,
      "Reload never matches again or reserves stock",
    );
    unavailable = true;
    await open();
    await expect(root).toContainText("Matched item unavailable");
    await expect(root).not.toContainText("Ready to invoice");
    await shot("O16-now-unavailable");
    unavailable = false;
    matched = false;
    for (const candidate of ["loading", "error", "empty", "malformed"]) {
      candidateMode = candidate;
      await open();
      await root
        .getByRole("button", { name: "Choose received item", exact: true })
        .click();
      if (candidate === "loading") {
        await expect(root.getByRole("status")).toContainText(
          "Opening received items",
        );
        await shot("O14-loading");
        await expect(
          root.getByRole("button", { name: /EX-LH48 · Maroon lehenga/ }),
        ).toBeVisible();
      } else if (candidate === "empty") {
        await expect(root).toContainText("No eligible Purchase receipts yet.");
        await shot("O14-empty");
      } else {
        await expect(root.getByRole("alert")).toBeVisible();
        await expect(
          root.getByRole("button", {
            name: "Choose a received item",
            exact: true,
          }),
        ).toBeDisabled();
        await shot("O14-" + candidate);
        candidateMode = "ready";
        await root.getByRole("button", { name: "Retry", exact: true }).click();
        await expect(
          root.getByRole("button", { name: /EX-LH48 · Maroon lehenga/ }),
        ).toBeVisible();
      }
    }
    candidateMode = "ready";
    for (const source of ["loading", "error", "foreign"]) {
      mode = source === "loading" ? "ready" : source;
      readDelay = source === "loading";
      await open();
      if (source === "loading") {
        await expect(root.getByRole("status")).toContainText(
          "Reading original",
        );
        await shot("O13-source-loading");
        await expect(
          root.getByRole("button", {
            name: "Choose received item",
            exact: true,
          }),
        ).toBeVisible();
      } else {
        await expect(root.getByRole("alert")).toBeVisible();
        await expect(
          root.getByRole("button", {
            name: "Choose received item",
            exact: true,
          }),
        ).toHaveCount(0);
        await shot("O13-source-" + source);
      }
    }
    readDelay = false;
    mode = "ready";
    await open();
    await expect(
      root.getByRole("button", { name: "Choose received item", exact: true }),
    ).toBeVisible();
    await page.setViewportSize({ width: 320, height: 600 });
    await shot("O13-320-short");
    assert.deepEqual(errors, []);
    const unexpected = consoleErrors.filter(
      (value) => !value.includes("503 (Service Unavailable)"),
    );
    assert.deepEqual(unexpected, []);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          source:
            "Actual operational routes with fictional HTTP, not DB persistence",
          captures,
          writes: writes.length,
          pageErrors: errors,
          unexpectedConsole: unexpected,
          unresolved: [
            "O13 says no received item matched, not that a supplier item is physically unreceived when this is not established.",
          ],
        },
        null,
        2,
      ),
    );
    console.log(
      `PASS source order ${captures.length} captures: O13–O16, saved source reload, unavailable/empty/loading/malformed/error/320, exact explicit match only.`,
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
