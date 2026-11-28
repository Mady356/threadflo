/* Operational F03/F04/F08/F15/F22, fictional HTTP. Browser plugin unavailable;
 * installed Chrome/Playwright. Native/API stock effects remain separate. */
const { chromium, expect: baseExpect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
const {
    id,
    entity,
    location,
    initialStore,
    locations,
    products,
  } = require("./fixtures/design-fidelity.cjs"),
  { fulfilmentFixture } = require("./fixtures/sales-fulfilment-v2.cjs");
const {
  fictionalOrderPiecePage,
} = require("./fixtures/sales-order-piece-page.cjs");
const expect = baseExpect.configure({ timeout: 30000 }),
  base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = "/private/tmp/threadflo-sales-v2-qa/piece-selection";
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
    const page = await context.newPage(),
      errors = [],
      captures = [],
      requests = [],
      pieceReads = [],
      consoleHealth = [],
      drafts = new Map();
    let fixture = fulfilmentFixture(),
      lost = false,
      deny = false,
      absent = false,
      piecePool = null,
      piecePageFault = false,
      commits = 0;
    const results = new Map();
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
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
          if (url.searchParams.get("pieces") === "1") {
            const body = fictionalOrderPiecePage(
              fixture.state,
              url,
              piecePool || fixture.state.pieces,
            );
            if (piecePageFault && url.searchParams.has("after"))
              body.snapshot = "b".repeat(32);
            pieceReads.push({
              ...Object.fromEntries(url.searchParams),
              count: body.pieces.length,
              next: body.next,
            });
            return route.fulfill({ json: body });
          }
          if (url.searchParams.has("operation"))
            return route.fulfill({
              json: {
                result: absent
                  ? null
                  : results.get(url.searchParams.get("operation")) || null,
                confirmedAbsent: true,
              },
            });
          return route.fulfill({ json: fixture.state });
        }
        const body = req.postDataJSON();
        requests.push(body);
        assert.equal(body.request.action, "reserve");
        if (deny)
          return route.fulfill({
            status: 403,
            json: { error: "Store temporarily denied", outcome: "not_applied" },
          });
        if (!results.has(body.operation)) {
          commits++;
          fixture.state.reservations = body.request.pieces.map((p) => ({
            stock_id: p.stockId,
            line_id: p.lineId,
            quantity: p.quantity,
          }));
          fixture.state.revision++;
          results.set(body.operation, structuredClone(fixture.state));
        }
        if (lost) {
          lost = false;
          return route.abort("failed");
        }
        return route.fulfill({ json: results.get(body.operation) });
      }
      if (url.pathname === "/api/sales/catalogue")
        return route.fulfill({
          json: {
            items: products.map((p) => ({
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
      if (url.pathname === "/api/sales/visits") {
        if (req.method() === "GET") {
          const d = drafts.get(url.searchParams.get("id"));
          return route.fulfill(
            d
              ? { json: d }
              : { status: 404, json: { error: "No fictional saved draft" } },
          );
        }
        const body = req.postDataJSON();
        assert.equal(
          body.action,
          "save",
          "Selection must not issue/pay/hand over",
        );
        const d = {
          id: body.id,
          company_entity_id: entity,
          revision: 1,
          status: "active",
          document: { ...body.document, revision: 1 },
          lines: [],
          receipts: [],
          events: [],
          total: 0,
          paid: 0,
          returned: 0,
          fulfilled: false,
        };
        drafts.set(body.id, d);
        return route.fulfill({ json: d });
      }
      if (url.pathname === "/api/sales/pieces")
        return route.fulfill({ json: { pieces: [], next: null } });
      assert.equal(req.method(), "GET", `Unexpected mutation: ${url.pathname}`);
      return route.fulfill({ json: {} });
    });
    const url = () =>
        `${base}/sales/orders/fulfilment?id=${fixture.state.order.id}&entity=${entity}`,
      screen = page.locator(".sales-v2-piece-task");
    async function open(stage, action) {
      fixture = fulfilmentFixture(stage);
      await page.goto(url());
      await page.getByRole("button", { name: action, exact: true }).click();
      await expect(screen).toBeVisible();
    }
    async function shot(name, geometry = true) {
      await page.evaluate(() => document.fonts.ready);
      if (geometry) {
        assert.equal((await screen.locator(">header").boundingBox()).height, 81);
        const reserve = await screen.locator('.tf-search').count() > 0;
        const dock = await screen.locator(">footer").boundingBox();
        assert.equal(dock.y + dock.height, page.viewportSize().height);
        if (!reserve) assert.equal(dock.height, 123);
        for (const row of await screen.locator(".sales-v2-exact-selection").all()) {
          assert.equal((await row.boundingBox()).height, reserve ? 61 : 79);
        }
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
    await open("default", "Reserve 3 ready pieces");
    await expect(
      screen.getByRole("heading", { name: "3 of 3 selected" }),
    ).toBeVisible();
    await shot("F03-native-reserve-three-390");
    const search = screen.getByRole('textbox', {name: 'Search or scan piece'});
    await search.fill('TF-001A');
    await expect(screen.locator('.sales-v2-exact-selection')).toHaveCount(1);
    await expect(screen.getByRole('heading', {name:'3 of 3 selected'})).toBeVisible();
    await search.fill('no-such-label');
    await expect(screen.getByText('No matching pieces in the loaded stock.')).toBeVisible();
    await search.fill('');
    const first = screen.locator(".sales-v2-exact-selection").first();
    await first.focus();
    await page.keyboard.press("Space");
    await expect(
      screen.getByRole("heading", { name: "2 of 3 selected" }),
    ).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await screen
      .getByRole("button", { name: "Review reservation", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: "Review reservation" }),
    ).toBeVisible();
    assert.equal((await dialog.boundingBox()).height, page.viewportSize().height);
    assert.equal(
      (
        await dialog
          .getByRole("button", { name: "Confirm reservation", exact: true })
          .boundingBox()
      ).height,
      48,
    );
    await shot("F04-native-reservation-review-390");
    assert.equal(requests.length, 0);
    await dialog
      .locator("footer").getByRole("button", { name: "Back", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    assert.equal(requests.length, 0);
    await screen
      .getByRole("button", { name: "Review reservation", exact: true })
      .click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    assert.equal(requests.length, 0);
    await screen
      .getByRole("button", { name: "Review reservation", exact: true })
      .click();
    await dialog
      .getByRole("button", { name: "Confirm reservation", exact: true })
      .click();
    await expect(
      page.getByRole("link", { name: "Plan production for 2", exact: true }),
    ).toBeVisible();
    assert.equal(commits, 1);
    assert.equal(requests[0].request.pieces.length, 3);
    assert.equal(
      new Set(requests[0].request.pieces.map((p) => p.stockId)).size,
      3,
    );
    // All eligible source candidates remain selectable, not only the initial
    // demand-bounded suggestion. The replacement must keep the original SO line.
    fixture = fulfilmentFixture();
    const alternate = {
      ...fixture.state.pieces[0],
      id: id(2590),
      barcode: "TF-ALTERNATE",
    };
    fixture.state.pieces.push(alternate);
    await page.goto(url());
    await page
      .getByRole("button", { name: "Reserve 3 ready pieces", exact: true })
      .click();
    await expect(screen.locator(".sales-v2-exact-selection")).toHaveCount(4);
    const originalA = screen.getByRole("button", { name: /TF-001A/ }),
      alternative = screen.getByRole("button", { name: /TF-ALTERNATE/ });
    await expect(alternative).toHaveAttribute("aria-pressed", "false");
    await originalA.click();
    await alternative.click();
    await expect(
      screen.getByRole("heading", { name: "3 of 3 selected" }),
    ).toBeVisible();
    await expect(originalA).toHaveAttribute("aria-pressed", "false");
    await expect(alternative).toHaveAttribute("aria-pressed", "true");
    await shot("F03-explicit-alternative-source-390");
    await screen
      .getByRole("button", { name: "Review reservation", exact: true })
      .click();
    await expect(dialog.locator(".production-task-content")).toContainText(
      "TF-ALTERNATE",
    );
    await expect(
      dialog.locator(".production-task-content"),
    ).not.toContainText("TF-001A");
    await dialog
      .getByRole("button", { name: "Confirm reservation", exact: true })
      .click();
    await expect(
      page.getByRole("link", { name: "Plan production for 2", exact: true }),
    ).toBeVisible();
    const replacement = requests.at(-1).request.pieces;
    assert(
      replacement.some(
        (p) =>
          p.stockId === alternate.id &&
          p.lineId === fixture.state.order.lines[0].id &&
          p.quantity === 1,
      ),
    );
    assert(!replacement.some((p) => p.stockId === id(2450)));
    assert.equal(replacement.length, 3);
    // The main fulfilment preview remains bounded. Stock after its first 201
    // rows is selectable through strict cursor pages, not a fabricated pool.
    fixture = fulfilmentFixture();
    piecePool = [
      ...fixture.state.pieces,
      ...Array.from({ length: 202 }, (_, n) => ({
        ...fixture.state.pieces[0],
        id: id(4000 + n),
        barcode: `TF-PAGED-${String(n + 1).padStart(3, "0")}`,
        serialized: true,
      })),
    ];
    fixture.state.pieces = piecePool.slice(0, 201);
    fixture.state.hasMore = true;
    fixture.state.piecePagingVersion = 1;
    const pagedReadStart = pieceReads.length;
    await page.goto(url());
    await page
      .getByRole("button", { name: "Reserve 3 ready pieces", exact: true })
      .click();
    await expect(screen.locator(".sales-v2-exact-selection")).toHaveCount(100);
    const pagedA = screen.getByRole("button", { name: /TF-001A/ });
    await pagedA.click();
    await expect(pagedA).toHaveAttribute("aria-pressed", "false");
    await shot("F03-paged-original-first100-390");
    piecePageFault = true;
    await screen
      .getByRole("button", { name: "Load more eligible pieces", exact: true })
      .click();
    await expect(screen.getByRole("alert")).toContainText(
      "could not be verified",
    );
    await expect(screen.getByRole("alert")).toBeInViewport({ ratio: 1 });
    await expect(screen.locator(".sales-v2-exact-selection")).toHaveCount(100);
    await expect(pagedA).toHaveAttribute("aria-pressed", "false");
    await expect(
      screen.getByRole("button", { name: "Review reservation", exact: true }),
    ).toBeDisabled();
    await shot("F03-page-race-preserves-loaded-390", false);
    await page.setViewportSize({ width: 320, height: 568 });
    await expect(screen.getByRole("alert")).toBeInViewport({ ratio: 1 });
    await expect(
      screen.getByRole("button", {
        name: "Reload original stock",
        exact: true,
      }),
    ).toBeInViewport({ ratio: 1 });
    await shot("F03-page-race-visible-recovery-320", false);
    await page.setViewportSize({ width: 390, height: 844 });
    piecePageFault = false;
    await screen
      .getByRole("button", { name: "Reload original stock", exact: true })
      .click();
    await expect(screen.getByRole("alert")).toHaveCount(0);
    await expect(pagedA).toHaveAttribute("aria-pressed", "true");
    await pagedA.click();
    await screen
      .getByRole("button", { name: "Load more eligible pieces", exact: true })
      .click();
    await expect(screen.locator(".sales-v2-exact-selection")).toHaveCount(200);
    await expect(pagedA).toHaveAttribute("aria-pressed", "false");
    await screen
      .getByRole("button", { name: "Load more eligible pieces", exact: true })
      .click();
    await expect(screen.locator(".sales-v2-exact-selection")).toHaveCount(205);
    await expect(
      screen.getByRole("button", {
        name: "Load more eligible pieces",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(pagedA).toHaveAttribute("aria-pressed", "false");
    const lastSource = screen.getByRole("button", { name: /TF-PAGED-202/ });
    await expect(lastSource).toHaveAttribute("aria-pressed", "false");
    await lastSource.click();
    await expect(
      screen.getByRole("heading", { name: "3 of 3 selected" }),
    ).toBeVisible();
    await shot("F03-paged-explicit-last-source-390");
    const pagedReads = pieceReads.slice(pagedReadStart);
    assert(pagedReads.some((r) => r.count === 100 && r.after));
    assert(pagedReads.some((r) => r.count === 5 && r.after));
    assert(
      pagedReads.every(
        (r) =>
          Number(r.orderRevision) === fixture.state.order.revision &&
          Number(r.fulfilmentRevision) === fixture.state.revision,
      ),
    );
    assert(
      pagedReads
        .filter((r) => r.after)
        .every((r) => r.snapshot && r.snapshot.length === 32),
    );
    await screen
      .getByRole("button", { name: "Review reservation", exact: true })
      .click();
    await expect(dialog.locator(".production-task-content")).toContainText(
      "TF-PAGED-202",
    );
    await expect(
      dialog.locator(".production-task-content"),
    ).not.toContainText("TF-001A");
    await dialog
      .getByRole("button", { name: "Confirm reservation", exact: true })
      .click();
    await expect(
      page.getByRole("link", { name: "Plan production for 2", exact: true }),
    ).toBeVisible();
    const pagedSelection = requests.at(-1).request.pieces;
    assert.equal(pagedSelection.length, 3);
    assert(
      pagedSelection.some(
        (p) =>
          p.stockId === id(4201) &&
          p.lineId === fixture.state.order.lines[0].id,
      ),
    );
    assert(!pagedSelection.some((p) => p.stockId === id(2450)));
    piecePool = null;
    // Supplemental quantity form is staged against one actual aggregate lot.
    // This verifies UI bounds/review/Cancel only; native tests prove splitting
    // and physical quantity conservation, not this fictional HTTP fixture.
    fixture = fulfilmentFixture();
    fixture.state.reservationBalanceVersion = 1;
    const lot = {
      ...fixture.state.pieces[0],
      barcode: "TF-LOT-10",
      quantity: 10,
      serialized: false,
    };
    fixture.state.pieces = [lot, fixture.state.pieces[2]];
    await page.goto(url());
    await page
      .getByRole("button", { name: "Reserve 3 ready pieces", exact: true })
      .click();
    const lotQuantity = screen.getByRole("spinbutton", {
        name: "Quantity to hold from TF-LOT-10",
      }),
      reviewLot = screen.getByRole("button", {
        name: "Review reservation",
        exact: true,
      });
    await expect(lotQuantity).toHaveValue("2");
    await expect(lotQuantity).toHaveAttribute("max", "2");
    await expect(lotQuantity).toHaveAttribute("step", "1");
    for (const invalid of ["0", "-1", "2.5", "11"]) {
      await lotQuantity.fill(invalid);
      await expect(reviewLot).toBeDisabled();
    }
    await lotQuantity.fill("1");
    await expect(reviewLot).toBeEnabled();
    await expect(
      screen.getByRole("heading", { name: "2 of 3 selected" }),
    ).toBeVisible();
    await shot("F03-staged-partial-ready-lot-390", false);
    const beforeLot = requests.length;
    await reviewLot.click();
    await expect(
      dialog.getByText("2 pcs · ₹1,680", { exact: true }),
    ).toBeVisible();
    await expect(dialog.locator(".production-task-content")).toContainText(
      "TF-LOT-10",
    );
    await shot("F04-staged-partial-ready-lot-390");
    assert.equal(requests.length, beforeLot);
    await dialog
      .locator("footer").getByRole("button", { name: "Back", exact: true })
      .click();
    await expect(lotQuantity).toHaveValue("1");
    await screen.getByRole("button", { name: "Back", exact: true }).click();
    assert.equal(requests.length, beforeLot);
    await open("ready", "Invoice all five pieces");
    await expect(
      screen.locator(".sales-v2-exact-selection").first(),
    ).toContainText("TF-001A · TF-001B · reserved");
    await expect(
      screen.locator(".sales-v2-exact-selection").first(),
    ).toContainText("2 exact pieces eligible");
    await expect(
      screen.locator(".sales-v2-exact-selection").nth(1),
    ).toContainText("1 exact piece eligible");
    await expect(
      screen.locator(".sales-v2-exact-selection").last(),
    ).toContainText("2 received and matched");
    await shot("F08-native-select-five-390");
    await expect(
      screen.getByRole("heading", { name: "5 of 5 pieces selected" }),
    ).toBeVisible();
    await screen.locator(".sales-v2-exact-selection").last().click();
    await expect(
      screen.getByRole("button", { name: "Continue to checkout" }),
    ).toBeDisabled();
    await shot("F08-together-deselected-blocked-390");
    await screen.getByRole("button", { name: "Back", exact: true }).click();
    await expect(screen).toHaveCount(0);
    await open("partial", "Invoice 3 ready pieces");
    await expect(
      screen.locator(".sales-v2-exact-selection").last(),
    ).toBeDisabled();
    await shot("F15-native-partial-three-390");
    await open("lastready", "Invoice remaining two");
    await expect(
      screen.locator(".sales-v2-exact-selection").first(),
    ).toBeDisabled();
    await shot("F22-native-remaining-two-390");
    await open("partial", "Invoice 3 ready pieces");
    fixture.state.pieces[0].unit = null;
    await page.reload();
    await page
      .getByRole("button", { name: "Invoice 3 ready pieces", exact: true })
      .click();
    await screen.getByRole("button", { name: "Continue to checkout" }).click();
    await expect(
      page.locator('.sales-v2-fulfilment-overview [role="alert"]'),
    ).toContainText("verify the original received quantity unit");
    assert.equal(drafts.size, 0);
    await open("partial", "Invoice 3 ready pieces");
    fixture.state.pieces[1].location_id = id(999);
    await page.reload();
    await page
      .getByRole("button", { name: "Invoice 3 ready pieces", exact: true })
      .click();
    await screen.getByRole("button", { name: "Continue to checkout" }).click();
    await expect(
      page.locator('.sales-v2-fulfilment-overview [role="alert"]'),
    ).toContainText("separate invoices for different selling godowns");
    assert.equal(drafts.size, 0);
    await open("partial", "Invoice 3 ready pieces");
    fixture.state.pieces[0].retailPreset = 1234;
    await page.reload();
    await page
      .getByRole("button", { name: "Invoice 3 ready pieces", exact: true })
      .click();
    await screen.getByRole("button", { name: "Continue to checkout" }).click();
    await expect(page).toHaveURL(/\/sales\?visit=.*checkout=1/);
    const visitId = new URL(page.url()).searchParams.get("visit"),
      cached = await page.evaluate(
        (key) => JSON.parse(localStorage.getItem(key)),
        `threadflo:sales:v3:demo-palki-2026:u-owner:${entity}:${visitId}`,
      );
    assert(cached);
    assert.equal(cached.document.lines.length, 3);
    assert.equal(
      cached.document.lines.find(
        (l) => l.stockId === fixture.state.pieces[0].id,
      ).rate,
      1234,
      "Actual receipt preset, never neighbouring/master9999",
    );
    assert(
      cached.document.lines.every(
        (l) =>
          l.sourceSalesOrderId === fixture.state.order.id &&
          l.handover === "Collect later",
      ),
    );
    await open("default", "Reserve 3 ready pieces");
    fixture.state.order.customer.name =
      "Fictional customer name long enough to need a second line";
    fixture.state.pieces[0].name =
      "Fictional very long original garment description for this actual piece";
    await page.setViewportSize({ width: 320, height: 568 });
    await page.reload();
    await page
      .getByRole("button", { name: "Reserve 3 ready pieces", exact: true })
      .click();
    await shot("F03-short-long-sources-320", false);
    await screen
      .getByRole("button", { name: "Review reservation", exact: true })
      .click();
    await shot("F04-short-long-review-320", false);
    await dialog
      .locator("footer").getByRole("button", { name: "Back", exact: true })
      .click();
    await page.setViewportSize({ width: 390, height: 844 });
    await open("default", "Reserve 3 ready pieces");
    lost = true;
    absent = true;
    const baseline = commits;
    await screen
      .getByRole("button", { name: "Review reservation", exact: true })
      .click();
    await dialog
      .getByRole("button", { name: "Confirm reservation", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Check saved result" }),
    ).toBeVisible();
    const original = requests.at(-1);
    deny = true;
    await page.getByRole("button", { name: "Retry same operation" }).click();
    await expect(
      page.locator('.sales-v2-fulfilment-overview [role="alert"]'),
    ).toContainText("Store temporarily denied");
    assert.deepEqual(requests.at(-1), original);
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Check saved result" }),
    ).toBeVisible();
    await shot("F04-lost-response-denial-reload-390", false);
    absent = false;
    deny = false;
    await page.getByRole("button", { name: "Check saved result" }).click();
    await expect(
      page.getByRole("button", { name: "Check saved result" }),
    ).toHaveCount(0);
    assert.equal(commits, baseline + 1);
    assert.deepEqual(errors, []);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          captures,
          reservations: commits,
          requests: requests.length,
          pieceReads,
          retainedDrafts: drafts.size,
          errors,
          consoleHealth,
          source: "fictional HTTP / operational routes",
          browser: "Browser plugin not available; installed Playwright/Chrome",
        },
        null,
        2,
      ),
    );
    assert.deepEqual(
      consoleHealth.filter((m) => m.classification === "review-required"),
      [],
    );
    console.log(
      `PASS native exact selection: ${captures.length} captures, F03/F04/F08/F15/F22, default exact selection/deselection/keyboard, explicit alternative source barcode,205-source100/100/5 cursor pages preserve deselection and source identity, changed snapshot retains loaded rows and blocks confirmation until reload, staged partial ready-lot quantity bounds/review/Cancel, staged reservation/Cancel/Escape/confirmation, full-order subset blocked, previously invoiced excluded, unreceived unavailable, receipt-price/actual-unit/location safety, retained original SO draft, short/long layout, lost-response-denial-reload same operation. Browser console collected; only explicitly simulated resource failures allowed. Fictional HTTP is not persistence or lot-splitting proof.`,
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
