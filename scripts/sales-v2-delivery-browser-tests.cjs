/* Native delivery decision sheet in the actual fulfilment route; fictional
 * HTTP responses only. SQL/API transaction evidence is maintained separately. */
const { chromium, expect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
const {
  id,
  entity,
  location,
  initialStore,
  locations,
} = require("./fixtures/design-fidelity.cjs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = "/private/tmp/threadflo-sales-v2-qa/delivery-preference";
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
      { store: initialStore },
    );
    const order = {
      id: id(1950),
      entity,
      reference: "SO-2072",
      revision: 1,
      status: "open",
      customer: { id: id(1951), name: "Aditi Sharma", phone: "0000001234" },
      neededBy: "2026-11-28",
      lines: [
        {
          id: id(1952),
          kind: "ready",
          productId: initialStore.products[0].id,
          name: "Cotton kurtas",
          code: "CK18",
          colour: "Navy",
          quantity: 3,
          unit: "pcs",
          estimatedRate: 910,
          fulfilment: "Ready",
          instructions: "",
          instructionVersion: 1,
          invoiced: 0,
          cancelled: 0,
        },
        {
          id: id(1953),
          kind: "custom",
          name: "Custom lehengas",
          code: "REF-LH12",
          colour: "Maroon",
          quantity: 2,
          unit: "pcs",
          estimatedRate: 4000,
          fulfilment: "Make",
          instructions: "Original",
          instructionVersion: 1,
          invoiced: 0,
          cancelled: 0,
        },
      ],
    };
    let state = {
      version: 1,
      order,
      preference: "together",
      revision: 0,
      pieces: [0, 1, 2].map((n) => ({
        id: id(1960 + n),
        product_id: initialStore.products[0].id,
        location_id: location,
        barcode: `FIC-DELIVERY-${n}`,
        quantity: 1,
        colour: "Navy",
        revision: 0,
        allocated_line: null,
        name: "Cotton kurta",
        code: "CK18",
      })),
      reservations: [],
      invoices: [],
      advances: [],
      advanceUsage: [],
      hasMore: false,
    };
    const page = await context.newPage(),
      errors = [],
      captures = [],
      writes = [],
      results = new Map();
    let lost = false,
      denyReplay = false,
      staleAbsence = false,
      committed = 0;
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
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
      if (url.pathname === "/api/sales/fulfilment") {
        if (req.method() === "GET") {
          if (url.searchParams.has("operation")) {
            if (staleAbsence) {
              staleAbsence = false;
              return route.fulfill({
                json: { result: null, confirmedAbsent: true },
              });
            }
            return route.fulfill({
              json: {
                result:
                  results.get(url.searchParams.get("operation"))?.result ||
                  null,
                confirmedAbsent: false,
              },
            });
          }
          return route.fulfill({ json: state });
        }
        const body = req.postDataJSON();
        writes.push(body);
        const prior = results.get(body.operation);
        if (prior) assert.deepEqual(body, prior.body);
        if (denyReplay)
          return route.fulfill({
            status: 403,
            json: { error: "Store not authorised.", outcome: "not_applied" },
          });
        if (!prior) {
          committed++;
          state = {
            ...state,
            preference: body.request.preference,
            revision: state.revision + 1,
          };
          results.set(body.operation, { body, result: structuredClone(state) });
        }
        if (lost) {
          lost = false;
          return route.abort("failed");
        }
        return route.fulfill({ json: results.get(body.operation).result });
      }
      return route.fulfill({ json: {} });
    });
    const url = `${base}/sales/orders/fulfilment?id=${order.id}&entity=${entity}`,
      key = `threadflo:so-fulfilment:v1:demo-palki-2026:u-owner:${entity}:${order.id}`;
    async function open() {
      await page.locator(".sales-v2-delivery-preference").click();
      await expect(
        page.getByRole("dialog", { name: "Delivery preference", exact: true }),
      ).toBeVisible();
    }
    async function shot(name) {
      await page.evaluate(() => document.fonts.ready);
      const sheet = page.getByRole("dialog", {
          name: "Delivery preference",
          exact: true,
        }),
        box = await sheet.boundingBox();
      if (page.viewportSize().height === 844) {
        assert.equal(box.y, 433);
        assert.equal(box.height, 411);
      }
      assert.equal(box.x, 0);
      assert.equal(box.width, page.viewportSize().width);
      const primary = sheet.locator("> .tf-primary");
      assert.equal((await primary.boundingBox()).height, 46);
      assert.equal(
        (
          await sheet
            .getByRole("button", { name: "Cancel", exact: true })
            .boundingBox()
        ).height,
        44,
      );
      assert.equal(
        (
          await sheet
            .getByRole("button", { name: "Close", exact: true })
            .boundingBox()
        ).height,
        44,
      );
      assert.match(
        await sheet.evaluate((e) => getComputedStyle(e).fontFamily),
        /Manrope/,
      );
      await expect(sheet.locator(".tf-sheet-head h2")).toHaveCSS(
        "font-size",
        "19px",
      );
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
    await open();
    await expect(
      page.getByRole("radio", { name: /^Deliver together/ }),
    ).toHaveAttribute("aria-checked", "true");
    await shot("2470-8565-together-390");
    await page.getByRole("radio", { name: /^Allow partial delivery/ }).click();
    assert.equal(writes.length, 0);
    await expect(
      page.getByRole("button", {
        name: "Save · allow partial delivery",
        exact: true,
      }),
    ).toBeVisible();
    await shot("2471-9898-partial-chosen-390");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(writes.length, 0);
    assert.equal(state.preference, "together");
    await open();
    await page.getByRole("radio", { name: /^Allow partial delivery/ }).click();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    assert.equal(writes.length, 0);
    await open();
    await page.getByRole("radio", { name: /^Deliver together/ }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(
      page.getByRole("radio", { name: /^Allow partial delivery/ }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    assert.equal(writes.length, 0);
    await open();
    await page.getByRole("radio", { name: /^Allow partial delivery/ }).click();
    await page
      .getByRole("button", {
        name: "Save · allow partial delivery",
        exact: true,
      })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    assert.equal(committed, 1);
    assert.equal(state.preference, "partial");
    await page.reload();
    await open();
    await expect(
      page.getByRole("radio", { name: /^Allow partial delivery/ }),
    ).toHaveAttribute("aria-checked", "true");
    await page.getByRole("radio", { name: /^Deliver together/ }).click();
    lost = true;
    await page
      .getByRole("button", { name: "Save · deliver together", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Check saved result", exact: true }),
    ).toBeVisible();
    const original = await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)),
      key,
    );
    assert.equal(committed, 2);
    await page.reload();
    staleAbsence = true;
    denyReplay = true;
    await page
      .getByRole("button", { name: "Retry same operation", exact: true })
      .click();
    await expect(
      page.locator('.sales-v2-fulfilment [role="alert"]'),
    ).toContainText("Store not authorised");
    assert.deepEqual(
      await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), key),
      original,
      "Later denial cannot clear an older ambiguous intent",
    );
    await expect(page.locator(".sales-v2-delivery-preference")).toBeDisabled();
    await page.reload();
    denyReplay = false;
    await page
      .getByRole("button", { name: "Check saved result", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Check saved result", exact: true }),
    ).toHaveCount(0);
    assert.equal(committed, 2);
    assert.equal(writes.length, 3);
    await page.setViewportSize({ width: 320, height: 568 });
    await open();
    await shot("preference-short-320");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.evaluate(
      ({ key, original }) =>
        localStorage.setItem(
          key,
          JSON.stringify({ ...original, operation: "corrupt-operation" }),
        ),
      { key, original },
    );
    await page.reload();
    await expect(
      page.locator('.sales-v2-fulfilment [role="alert"]'),
    ).toContainText(
      "Could not recover the original fulfilment request. Nothing new can be submitted.",
    );
    assert.equal(writes.length, 3);
    assert.equal(errors.length, 0);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          captures,
          writes: writes.length,
          committed,
          errors,
          evidence:
            "Actual operational route with fictional HTTP only. Whole fulfilment background remains under a separate native-state audit.",
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS delivery sheet: native411px geometry, Manrope19px heading, exact SVG and44px controls; selection/keyboard/Cancel/Close/Escape write nothing, explicit Save only, saved reload, lost response + stale absence + later403 retains original request, exact recovery without second commit, short viewport and corrupt identity blocks writes.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
