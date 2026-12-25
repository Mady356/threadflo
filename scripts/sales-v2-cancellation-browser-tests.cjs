/* Actual operational order route, fictional HTTP. Native/API tests separately
 * prove persistence, scope and immutable source effects. */
const { chromium, expect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
const {
  id,
  entity,
  initialStore,
  locations,
} = require("./fixtures/design-fidelity.cjs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = process.env.SALES_CANCELLATION_TEST_OUT || "/private/tmp/threadflo-sales-v2-qa/order-cancellation";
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
    let order = {
      id: id(1900),
      entity,
      reference: "SO-2081",
      revision: 1,
      status: "open",
      customer: { id: id(1901), name: "Aditi Sharma", phone: "" },
      neededBy: "",
      lines: [
        {
          id: id(1902),
          kind: "custom",
          name: "Custom kurta",
          code: "REF-FICTIONAL",
          colour: "Navy",
          quantity: 4,
          unit: "pcs",
          estimatedRate: 1000,
          fulfilment: "Make",
          instructions: "Original instruction",
          instructionVersion: 1,
          invoiced: 3,
          cancelled: 0,
        },
        {
          id: id(1903),
          kind: "ready",
          productId: initialStore.products[0].id,
          name: "Ready kurta",
          code: "CK18",
          colour: "Navy",
          quantity: 1,
          unit: "pcs",
          estimatedRate: 1000,
          fulfilment: "Ready",
          instructions: "",
          instructionVersion: 1,
          invoiced: 0,
          cancelled: 0,
        },
      ],
    };
    const initial = structuredClone(order),
      overview = {
        version: 1,
        plans: [
          {
            lineId: id(1902),
            quantity: 4,
            productionOrderId: id(1904),
            reference: "PRD-330",
            issued: true,
          },
        ],
        reserved: 0,
        advanceReceived: 3000,
        impacts: [],
      };
    let failure = "",
      staleReview = false,
      custodyReview = false,
      advanceRemaining = 1000,
      reviewGate = null,
      lost = false,
      deny = false,
      originalRequest = null,
      result = null,
      cancelWrites = 0,
      posts = 0,
      reads = 0;
    const errors = [],
      captures = [],
      page = await context.newPage();
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (error) => errors.push(error.message));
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
      if (url.pathname === "/api/sales/orders") {
        if (req.method() === "GET") {
          if (url.searchParams.get("review") === "cancellation") {
            reads++;
            if (reviewGate) await reviewGate;
            if (failure)
              return route.fulfill({ status: 503, json: { error: failure } });
            return route.fulfill({
              json: {
                version: 1,
                order: staleReview ? { ...order, revision: order.revision + 1 } : order,
                overview: custodyReview ? { ...overview, custodyId: id(1990) } : overview,
                advanceRemaining,
                fulfilmentRevision: 1,
              },
            });
          }
          if (url.searchParams.get("worklist") === "1") return route.fulfill({ json: { orders: [], summaries: {}, next: null } });
          return route.fulfill({ json: { order, revisions: [], overview } });
        }
        posts++;
        const request = req.postDataJSON();
        assert.equal(request.action, "cancel");
        if (originalRequest)
          assert.deepEqual(
            request,
            originalRequest,
            "Recovery keeps the exact original cancellation identity and source",
          );
        else originalRequest = request;
        if (deny)
          return route.fulfill({
            status: 403,
            json: { error: "Store not authorised." },
          });
        if (!result) {
          cancelWrites++;
          order = {
            ...order,
            revision: 2,
            status: "cancelled",
            lines: order.lines.map((line) => ({
              ...line,
              cancelled: line.quantity - line.invoiced,
            })),
          };
          result = { order, operation: request.operation };
        }
        if (lost) {
          lost = false;
          return route.abort("failed");
        }
        return route.fulfill({ json: result });
      }
      return route.fulfill({ json: {} });
    });
    const url = `${base}/sales/orders?id=${order.id}&cancel=1`;
    async function shot(name) {
      await page.evaluate(() => document.fonts.ready);
      const screen = page.locator(".sales-v2-order-cancellation");
      const mixedReview = page.getByRole("dialog", { name: "Cancel order items" });
      if (await mixedReview.isVisible()) {
        const header = await mixedReview.locator("> header").boundingBox();
        const dock = await mixedReview.locator(".production-task-dock").boundingBox();
        assert.equal(header.y, 0);
        assert.equal(dock.y + dock.height, page.viewportSize().height);
        for (const action of await mixedReview.locator(".production-task-dock button").all())
          assert.equal((await action.boundingBox()).height, 48);
      } else {
        const h = await screen.locator("> header").boundingBox(),
          dock = await screen.locator("> footer").boundingBox();
        const banner = page.locator(".tf-environment");
        assert.equal(h.y, await banner.isVisible() ? (await banner.boundingBox()).height : 0);
        assert.equal(h.height, 76); // V3 shared task header 554:164, no context line
        assert.equal(dock.height, 123);
        assert.equal(dock.y, page.viewportSize().height - 123);
        for (const button of await screen.locator("footer > .tf-button").all())
          assert.equal((await button.boundingBox()).height, 48);
        await expect(screen.locator('footer > .tf-button').first()).toHaveCSS("background-color", "rgb(139, 158, 196)");
        assert.equal(
          (await screen.locator(".sales-v2-source-context").boundingBox())
            .width,
          page.viewportSize().width - 36,
        );
        assert.match(
          await screen.evaluate((el) => getComputedStyle(el).fontFamily),
          /Manrope/,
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
    await page.goto(`${base}/sales/orders?id=${order.id}&actions=1`);
    await page
      .getByRole("button", { name: "Cancel remaining", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Cancel order items", exact: true }),
    ).toBeVisible();
    const custom = page.getByRole("button", { name: /^Custom item 1 piece/ });
    await expect(custom).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: /^Ready-made item 1 piece/ })).toHaveAttribute("aria-pressed", "true");
    await custom.click();
    await expect(page.getByRole("button", { name: "Record cancellation" })).toBeDisabled();
    await custom.click();
    await expect(
      page.getByRole("link", { name: /Advance not yet used ₹1,000/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Record cancellation", exact: true }),
    ).toBeEnabled();
    await shot("2957-28847-mixed-review-390");
    assert.equal(posts, 0);
    const advance = page.getByRole("link", { name: /Advance not yet used/ });
    assert((await advance.boundingBox()).height >= 44);
    await expect(advance).toHaveAttribute(
      "href",
      `/sales/orders/fulfilment?id=${order.id}&entity=${entity}&view=advance`,
    );
    await page
      .getByRole("button", { name: "Keep order open", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Sales Order", exact: true }),
    ).toBeVisible();
    assert.deepEqual(order, initial);
    let releaseReview;
    reviewGate = new Promise(resolve => { releaseReview = resolve; });
    await page.goto(url);
    await expect(page.getByText("Checking production work and the advance…", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Record cancellation", exact: true })).toBeDisabled();
    await shot("review-loading-390");
    releaseReview(); reviewGate = null;
    await expect(page.getByRole("button", { name: "Record cancellation", exact: true })).toBeEnabled();
    staleReview = true;
    await page.reload();
    await expect(page.getByText("The order changed. Return to the order and reload before cancelling.", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Record cancellation", exact: true })).toBeDisabled();
    await shot("review-stale-390");
    staleReview = false; custodyReview = true;
    await page.reload();
    await expect(page.getByText(/This is a customer-owned garment/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Record cancellation", exact: true })).toBeDisabled();
    custodyReview = false; advanceRemaining = 0;
    await page.reload();
    await expect(page.getByRole("button", { name: /^Custom item 1 piece/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Advance not yet used/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Record cancellation", exact: true })).toBeEnabled();
    await shot("review-no-advance-390");
    assert.equal(posts, 0); advanceRemaining = 1000;
    failure = "Could not verify cancellation details. Nothing changed.";
    await page.goto(url);
    await expect(
      page.locator('.sales-v2-order-cancellation [role="alert"]'),
    ).toContainText("Could not verify cancellation details");
    await expect(
      page.getByRole("button", { name: "Record cancellation", exact: true }),
    ).toBeDisabled();
    await shot("review-unavailable-390");
    failure = "";
    await page
      .getByRole("button", { name: "Reload cancellation details", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Record cancellation", exact: true }),
    ).toBeEnabled();
    lost = true;
    await page
      .getByRole("button", { name: "Record cancellation", exact: true })
      .click();
    await expect(
      page.getByText(/Cancellation status is uncertain/),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Record cancellation", exact: true }),
    ).toBeDisabled();
    await shot("lost-response-390");
    await page.reload();
    await expect(
      page.getByRole("button", {
        name: "Check original cancellation",
        exact: true,
      }),
    ).toBeEnabled();
    deny = true;
    await page
      .getByRole("button", { name: "Check original cancellation", exact: true })
      .click();
    await expect(
      page.locator('.sales-v2-order-cancellation [role="alert"]'),
    ).toContainText("Store not authorised");
    assert.equal(cancelWrites, 1);
    await page.reload();
    deny = false;
    await page
      .getByRole("button", { name: "Check original cancellation", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Order cancellation", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("2 open pieces canceled", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("₹1,000 unapplied", { exact: true }),
    ).toBeVisible();
    assert.equal(cancelWrites, 1);
    assert.equal(posts, 3);
    assert.equal(order.lines[0].invoiced, 3);
    await shot("2464-14630-recorded-390");
    await page.reload();
    await expect(
      page.getByText("2 open pieces canceled", { exact: true }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Sales Orders list", exact: true }).click();
    await expect(page.getByText("No open Sales Orders.", { exact: true })).toBeVisible();
    await page.goto(url);
    await expect(page.getByText("2 open pieces canceled", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Back to order", exact: true }),
    ).toBeVisible();
    await page.setViewportSize({ width: 320, height: 568 });
    order.customer.name =
      "Fictional customer with a considerably longer name and preserved document history";
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Order cancellation", exact: true }),
    ).toBeVisible();
    await shot("recorded-short-long-name-320");
    await page
      .getByRole("button", { name: "Back to order", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Sales Order", exact: true }),
    ).toBeVisible();
    assert.deepEqual(errors, []);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          captures,
          reads,
          posts,
          cancelWrites,
          errors,
          evidence:
            "Operational React route with fictional HTTP responses; native and actual API persistence tests reported separately.",
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS cancellation browser: native O20/O21 geometry/Manrope, reviewed current advance not original receipts, 44px advance destination, Keep open, unavailable/retry, lost-response/reload/403/exact-operation recovery, one cancellation, recorded reload, short viewport and long name; no uncaught errors.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
