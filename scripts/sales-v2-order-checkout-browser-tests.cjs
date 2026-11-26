/* F09/10/16/17/23/24/40 actual routes, fictional HTTP only. Browser plugin
 * absent: installed Playwright/Chrome. Separate SQL/API suites prove writes. */
const assert = require("node:assert/strict"),
  fs = require("node:fs");
const { chromium, expect: baseExpect } = require("@playwright/test");
const {
  id,
  entity,
  locations,
  initialStore,
} = require("./fixtures/design-fidelity.cjs");
const {
  orderCheckoutFixture,
} = require("./fixtures/order-invoice-checkout.cjs");
const {
  fictionalOrderPiecePage,
} = require("./fixtures/sales-order-piece-page.cjs");
const expect = baseExpect.configure({ timeout: 30000 }),
  base = process.env.FINAL_TEST_BASE || "http://localhost:3199";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const out = "/private/tmp/threadflo-sales-v2-qa/fulfilment-checkout";
fs.mkdirSync(out, { recursive: true });
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  let page;
  const captures = [],
    errors = [],
    health = [],
    writes = [];
  let f,
    sourceMode = "",
    delay = 0,
    creditMode = "",
    denyConfirm = false,
    knownStock = false;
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
    page = await context.newPage();
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (["error", "warning"].includes(m.type()))
        health.push({
          text: m.text(),
          url: m.location().url,
          expected:
            /Failed to load resource.*(?:403|404|409|503|ERR_FAILED)/.test(
              m.text(),
            ),
        });
    });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      if (url.pathname === "/fixture-reset")
        return route.fulfill({
          contentType: "text/html",
          body: "<!doctype html><title>Fictional reset</title>",
        });
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (url.pathname === "/api/observability/client-error") {
        errors.push(JSON.stringify(req.postDataJSON()));
        return route.fulfill({ json: { ok: true } });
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
      if (url.pathname === "/api/sales/fulfilment") {
        assert.equal(req.method(), "GET");
        assert.equal(url.searchParams.get("entity"), entity);
        assert.equal(url.searchParams.get("order"), f.state.order.id);
        if (delay) await new Promise((r) => setTimeout(r, delay));
        if (sourceMode === "error")
          return route.fulfill({
            status: 503,
            json: { error: "Fictional original source unavailable" },
          });
        const state = structuredClone(f.state);
        if (sourceMode === "foreign") state.order.id = id(1);
        if (sourceMode === "stale") state.order.revision++;
        if (url.searchParams.get("pieces") === "1")
          return route.fulfill({ json: fictionalOrderPiecePage(state, url) });
        return route.fulfill({ json: state });
      }
      if (url.pathname === "/api/sales/credits")
        return route.fulfill(
          creditMode === "error"
            ? { status: 503, json: { error: "Fictional credit unavailable" } }
            : { json: { version: 1, credits: [] } },
        );
      if (url.pathname === "/api/sales/catalogue")
        return route.fulfill({
          json: {
            items: initialStore.products
              .filter((product) =>
                f.state.pieces.some((piece) => piece.product_id === product.id),
              )
              .map((product) => ({
                product,
                line: {
                  name: product.title,
                  code: product.business_product_code,
                  rate: 9999,
                  unit: "pcs",
                  priceKnown: true,
                  priceOrigin:
                    "Fictional master preview; actual received preset remains authoritative",
                  tax_profile: f.visit.document.lines[0].tax_profile,
                },
                stock: {
                  here: 3,
                  elsewhere: 0,
                  reserved: 3,
                  label: "Fictional held pieces",
                },
              })),
          },
        });
      if (url.pathname === "/api/sales/visits") {
        if (req.method() === "GET")
          return route.fulfill(
            url.searchParams.get("id") === f.record.id
              ? { json: f.record }
              : {
                  status: 404,
                  json: { error: "No fictional visit at that ID" },
                },
          );
        const body = req.postDataJSON();
        writes.push(structuredClone(body));
        if (body.action === "confirm") {
          assert.equal(body.id, f.visit.id);
          assert.equal(body.revision, 3);
          assert.equal(
            body.document.document.lines.length,
            f.visit.document.lines.length,
          );
          if (knownStock)
            return route.fulfill({
              status: 409,
              json: {
                error: "selected_piece_unavailable",
                outcome: "not_applied",
              },
            });
          if (denyConfirm) {
            await new Promise((resolve) => setTimeout(resolve, 1500));
            return route.fulfill({
              status: 503,
              json: { error: "Fictional response lost" },
            });
          }
          return route.fulfill({
            status: 403,
            json: { error: "Fictional not applied", outcome: "not_applied" },
          });
        }
        assert.equal(body.action, "save");
        if (body.id !== f.record.id)
          f.record = { ...f.record, id: body.id, revision: 1 };
        f.record.document = { ...body.document, revision: f.record.revision };
        return route.fulfill({ json: f.record });
      }
      if (url.pathname === "/api/sales/drafts")
        return route.fulfill({
          json: {
            count: 0,
            retained: [],
            drafts: [],
            next: null,
            hasDrafts: false,
          },
        });
      if (url.pathname === "/api/operational/query")
        return route.fulfill({ json: { data: [] } });
      if (url.pathname === "/api/sales/customers")
        return route.fulfill({ json: { customers: [], next: null } });
      assert.equal(req.method(), "GET", `Unexpected write ${url.pathname}`);
      return route.fulfill({ json: {} });
    });
    async function reset(kind, query = "checkout=1") {
      f = orderCheckoutFixture(kind);
      sourceMode = "";
      delay = 0;
      creditMode = "";
      denyConfirm = false;
      knownStock = false;
      await page.goto(base + "/fixture-reset");
      await page.evaluate(() => {
        for (const key of Object.keys(localStorage))
          if (key.startsWith("threadflo:sales:")) localStorage.removeItem(key);
      });
      await page.goto(`${base}/sales?visit=${f.visit.id}&${query}`);
    }
    async function shot(name, node) {
      await page.evaluate(() => document.fonts.ready);
      for (const image of await page
        .locator('img[src^="/approved/"]:visible')
        .all()) {
        await expect
          .poll(() =>
            image.evaluate((img) => img.complete && img.naturalWidth > 0),
          )
          .toBe(true);
      }
      await page.screenshot({ path: `${out}/${name}.png` });
      captures.push({
        name,
        node: node || null,
        path: `${out}/${name}.png`,
        url: page.url(),
        geometry: await page.evaluate(() =>
          Object.fromEntries(
            [
              ".tf-order-checkout-source",
              ".tf-order-checkout-title",
              ".tf-order-checkout-groups",
              ".tf-order-checkout-quote",
              ".tf-order-checkout-payment-title",
              ".tf-order-checkout-advance",
              ".tf-order-checkout-new-payment",
              ".tf-order-checkout-footer",
              ".tf-order-checkout-tax-note",
              ".tf-order-checkout .tf-task-header h1",
              ".tf-order-review-items > section > strong",
              ".tf-order-invoice-review .tf-sheet",
              ".tf-order-review-context",
              ".tf-order-review-items",
              ".tf-order-review-tax",
              ".tf-order-review-payment",
              ".tf-order-review-note",
            ].map((selector) => {
              const el = document.querySelector(selector);
              if (!el) return [selector, null];
              const r = el.getBoundingClientRect(),
                s = getComputedStyle(el);
              return [
                selector,
                {
                  x: r.x,
                  y: r.y,
                  width: r.width,
                  height: r.height,
                  font: s.font,
                  margin: s.margin,
                },
              ];
            }),
          ),
        ),
      });
    }
    for (const [kind, checkout, review] of [
      ["combined", "F09", "F10"],
      ["partial", "F16", "F17"],
      ["remaining", "F23", "F24"],
    ]) {
      await reset(kind);
      const task = page.locator(".tf-order-checkout");
      await expect(
        task.getByRole("button", { name: "Review invoice", exact: true }),
      ).toBeEnabled();
      await expect(task).toContainText("SO-2072 · Aditi Sharma");
      await expect(task).toContainText(`₹${f.total.toLocaleString("en-IN")}`);
      assert.equal(writes.filter((w) => w.action === "confirm").length, 0);
      const financial = (visit) =>
        JSON.stringify({
          document: visit.document,
          payments: visit.payments,
          advanceAllocations: visit.advanceAllocations,
        });
      const before = financial(f.record.document);
      await shot(
        checkout,
        checkout === "F09"
          ? "2470:8831"
          : checkout === "F16"
            ? "2470:9097"
            : "2470:9363",
      );
      const taxNote = await task
        .locator(".tf-order-checkout-tax-note")
        .boundingBox();
      assert.equal(
        taxNote.y,
        kind === "combined" ? 668 : 605,
        "Exact native tax-note gap after the payment card",
      );
      assert.equal(
        await task
          .locator(".tf-task-header h1")
          .evaluate((el) => getComputedStyle(el).fontWeight),
        "600",
      );
      await task
        .getByRole("button", { name: "Review invoice", exact: true })
        .click();
      const dialog = page.getByRole("dialog", { name: "Review invoice" });
      await expect(dialog).toBeVisible();
      if (kind === "partial")
        await expect(dialog.locator(".tf-order-review-note")).toHaveText(
          "2 custom pieces stay uninvoiced. Advance ₹1,000 remains for the second invoice.",
        );
      if (kind === "remaining")
        await expect(dialog.locator(".tf-order-review-note")).toHaveText(
          "Prior SI-0101 and its ₹2,000 advance allocation remain unchanged.",
        );
      await expect(
        dialog.getByRole("button", { name: "Finalize invoice" }),
      ).toBeEnabled();
      assert.equal(
        await dialog
          .locator(".tf-order-review-items > section > strong")
          .first()
          .evaluate((el) => getComputedStyle(el).fontWeight),
        "600",
      );
      await shot(
        review,
        review === "F10"
          ? "2470:8869"
          : review === "F17"
            ? "2470:9135"
            : "2470:9401",
      );
      const box = await dialog.boundingBox();
      assert(Math.abs(box.height - 594) <= 1, JSON.stringify(box));
      assert.equal(
        financial(f.record.document),
        before,
        "Review cannot allocate advance/payment",
      );
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await expect(dialog).toBeHidden();
    }
    // Existing advance editor, explicit reviewed allocation; opening/cancelling no writes.
    await reset("partial");
    await expect(
      page
        .locator(".tf-order-checkout")
        .getByRole("button", { name: "Review invoice", exact: true }),
    ).toBeEnabled();
    await page
      .locator(".tf-order-checkout-advance")
      .getByRole("button", { name: /Apply to this invoice/ })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Apply order advance" }),
    ).toBeVisible();
    await shot("explicit-existing-advance-editor");
    await page
      .getByRole("dialog", { name: "Apply order advance" })
      .getByRole("button", { name: "Close", exact: true })
      .click();
    assert.equal(writes.filter((w) => w.action === "confirm").length, 0);
    await page
      .locator(".tf-order-checkout-advance")
      .getByRole("button", { name: /Apply to this invoice/ })
      .click();
    await page
      .getByRole("dialog", { name: "Apply order advance" })
      .getByLabel("Advance amount")
      .fill("1000");
    await page
      .getByRole("button", { name: "Apply to checkout", exact: true })
      .click();
    await expect(page.locator(".tf-order-checkout-new-payment")).toContainText(
      "₹1,730",
    );
    await expect
      .poll(() => f.record.document.advanceAllocations?.[0]?.amount)
      .toBe(1000);
    assert.equal(
      f.state.advances[0].remaining,
      3000,
      "Draft allocation cannot consume original advance",
    );
    await page.locator(".tf-order-checkout-new-payment").click();
    const paymentEditor = page.getByRole("dialog", {
      name: "Payment breakdown",
    });
    await expect(paymentEditor).toBeVisible();
    await paymentEditor.getByLabel("Payment method 1").selectOption("Cash");
    await paymentEditor
      .getByRole("button", { name: "Save allocations", exact: true })
      .click();
    await expect(page.locator(".tf-order-checkout-new-payment")).toContainText(
      "New payment · Cash",
    );
    await expect.poll(() => f.record.document.payments?.[0]?.mode).toBe("Cash");
    assert.equal(f.record.document.payments[0].amount, 1730);
    await shot("explicit-advance-and-payment-draft-edits");
    assert.equal(writes.filter((w) => w.action === "confirm").length, 0);
    // Source read failures never fall through to issue; valid retry retains original.
    for (const mode of ["error", "foreign", "stale"]) {
      await reset("partial");
      sourceMode = mode;
      await page.reload();
      await expect(
        page
          .locator(".tf-order-checkout")
          .getByRole("button", { name: "Reload original order" }),
      ).toBeVisible();
      await expect(
        page
          .locator(".tf-order-checkout")
          .getByRole("button", { name: "Review invoice", exact: true }),
      ).toBeDisabled();
      await shot("source-" + mode);
      sourceMode = "";
      await page.getByRole("button", { name: "Reload original order" }).click();
      await expect(
        page
          .locator(".tf-order-checkout")
          .getByRole("button", { name: "Review invoice", exact: true }),
      ).toBeEnabled();
    }
    await reset("partial");
    delay = 1500;
    await page.reload();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Loading original Sales Order" }),
    ).toBeVisible();
    await shot("source-loading");
    await expect(
      page
        .locator(".tf-order-checkout")
        .getByRole("button", { name: "Review invoice", exact: true }),
    ).toBeEnabled();
    delay = 0;
    // Failed credit discovery retains the complete established checkout and its retry.
    await reset("partial");
    creditMode = "error";
    await page.reload();
    await expect(page.locator(".sales-v2-checkout")).toBeVisible();
    await expect(page.locator(".tf-order-checkout")).toHaveCount(0);
    await shot("complex-credit-complete-checkout");
    await reset("partial");
    f.record.document.document.h.supply_mode = "";
    f.record.document.document.taxSnapshot = null;
    await page.reload();
    await expect(
      page
        .locator(".tf-order-checkout")
        .getByRole("button", { name: "Review invoice", exact: true }),
    ).toBeEnabled();
    const originalTaxDraft = structuredClone(f.record.document);
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Invoice needs details", exact: true }),
    ).toBeVisible();
    await shot("actual-order-tax-guard");
    assert.deepEqual(f.record.document.payments, originalTaxDraft.payments);
    assert.deepEqual(
      f.record.document.advanceAllocations,
      originalTaxDraft.advanceAllocations,
    );
    await page
      .getByRole("button", { name: "Review item tax details", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Review tax details", exact: true })
      .click();
    await page.getByRole("button", { name: /Seller and supply state/ }).click();
    const gstEditor = page.getByRole("dialog", {
      name: "Tax details",
      exact: true,
    });
    await expect(gstEditor).toBeVisible();
    await gstEditor
      .getByRole("combobox", { name: /^Supply/ })
      .selectOption("pickup");
    await gstEditor.getByRole("button", { name: "Close", exact: true }).click();
    await page
      .getByRole("button", { name: "Save and review invoice", exact: true })
      .click();
    await expect(
      page
        .getByRole("dialog", { name: "Review invoice", exact: true })
        .getByRole("button", { name: "Finalize invoice", exact: true }),
    ).toBeEnabled();
    await shot("actual-order-tax-return-opens-native-review");
    assert.deepEqual(f.record.document.payments, originalTaxDraft.payments);
    assert.deepEqual(
      f.record.document.advanceAllocations,
      originalTaxDraft.advanceAllocations,
    );
    // A genuine ambiguous write keeps the original event/document, never resubmits by navigation.
    await reset("partial");
    await expect(
      page
        .locator(".tf-order-checkout")
        .getByRole("button", { name: "Review invoice", exact: true }),
    ).toBeEnabled();
    denyConfirm = true;
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await page.getByRole("button", { name: "Finalize invoice" }).click();
    const pendingReview = page.getByRole("dialog", { name: "Review invoice" });
    await expect(
      pendingReview.getByRole("button", { name: "Recording…" }),
    ).toBeDisabled();
    await expect(
      pendingReview.getByRole("button", { name: "Close", exact: true }),
    ).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(pendingReview).toBeVisible();
    await shot("confirm-in-flight-paused");
    await expect(
      page.getByRole("heading", { name: "Check invoice status", exact: true }),
    ).toBeVisible();
    await shot("unknown-original-preserved");
    assert.equal(writes.filter((w) => w.action === "confirm").length, 1);
    const retained = await page.evaluate(() =>
      Object.entries(localStorage).filter(([key]) =>
        key.endsWith(":operation"),
      ),
    );
    assert.equal(retained.length, 1);
    const pending = JSON.parse(retained[0][1]);
    assert.equal(pending.action, "confirm");
    assert.deepEqual(
      pending.document.advanceAllocations,
      f.visit.advanceAllocations,
    );
    assert.deepEqual(pending.document.payments, f.visit.payments);
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Check invoice status", exact: true }),
    ).toBeVisible();
    assert.equal(writes.filter((w) => w.action === "confirm").length, 1);
    assert.deepEqual(
      await page.evaluate(() =>
        Object.entries(localStorage).filter(([key]) =>
          key.endsWith(":operation"),
        ),
      ),
      retained,
    );
    await reset("held");
    await page.goto(
      `${base}/sales/orders/fulfilment?id=${f.state.order.id}&entity=${entity}`,
    );
    await expect(
      page.getByRole("button", {
        name: "Invoice 3 reserved pieces",
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Invoice 3 reserved pieces", exact: true })
      .click();
    await expect(page.locator('[data-figma-node="2472:9040"]')).toBeVisible();
    await expect(page.getByText("Reserved for SO-2072 · eligible")).toHaveCount(
      2,
    );
    await shot("F40", "2472:9040");
    await page
      .getByRole("button", { name: "Continue to checkout", exact: true })
      .click();
    await expect(page.locator(".tf-order-checkout")).toBeVisible();
    assert.equal(
      writes.filter((w) => w.action === "confirm").length,
      1,
      "held draft navigation cannot confirm",
    );
    await page.setViewportSize({ width: 320, height: 844 });
    await expect(
      page
        .locator(".tf-order-checkout")
        .getByRole("button", { name: "Review invoice", exact: true }),
    ).toBeEnabled();
    await shot("compact-320");
    await page.setViewportSize({ width: 1024, height: 844 });
    const shell = await page.locator(".tf-app").boundingBox(),
      nativeCheckout = await page.locator(".tf-order-checkout").boundingBox();
    assert.equal(nativeCheckout.x, shell.x);
    assert.equal(nativeCheckout.width, shell.width);
    assert(
      nativeCheckout.width < 1024,
      "Native checkout must remain in the canonical capped app shell",
    );
    await shot("canonical-shell-desktop-1024");
    await page.setViewportSize({ width: 390, height: 844 });
    await reset("partial");
    await expect(
      page
        .locator(".tf-order-checkout")
        .getByRole("button", { name: "Review invoice", exact: true }),
    ).toBeEnabled();
    knownStock = true;
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Finalize invoice", exact: true })
      .click();
    await expect(page.locator('[data-figma-node="2470:9591"]')).toBeVisible();
    await shot("actual-order-known-stock-guard");
    assert.equal(
      writes.filter((w) => w.action === "confirm").length,
      2,
      "One unknown original and one distinct known-rejected attempt only",
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(
      health.filter((row) => !row.expected),
      [],
    );
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          captures,
          writes,
          errors,
          health,
          scope:
            "Actual operational UI with fictional intercepted HTTP; not persistence proof",
          differences: [
            "Native device status strip excluded",
            "Finalize invoice does not fabricate future SI number",
            "Full real source barcodes/names are not abbreviated",
            "Complex credit/adjustments use established complete checkout",
          ],
        },
        null,
        2,
      ),
    );
    console.log(
      `PASS F checkout ${captures.length} captures; seven exact native states, source loading/error/foreign/stale, explicit advance, complete-credit fallback and retained unknown original.`,
    );
  } catch (error) {
    if (page) {
      fs.writeFileSync(
        `${out}/failure.json`,
        JSON.stringify(
          {
            error: String(error),
            captures,
            errors,
            health,
            body: await page
              .locator("body")
              .innerText()
              .catch(() => ""),
            writes,
          },
          null,
          2,
        ),
      );
      await page.screenshot({ path: out + "/failure.png" }).catch(() => {});
    }
    throw error;
  } finally {
    await browser.close();
  }
})();
