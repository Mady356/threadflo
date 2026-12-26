/* Browser plugin not available; installed Playwright/Chrome, operational UI,
 * fictional HTTP. Native SQL tests separately prove transaction rollback. */
const { chromium, expect: baseExpect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
const {
    id,
    entity,
    location,
    initialStore,
    locations,
  } = require("./fixtures/design-fidelity.cjs"),
  { fulfilmentFixture } = require("./fixtures/sales-fulfilment-v2.cjs");
const {
  fictionalOrderPiecePage,
} = require("./fixtures/sales-order-piece-page.cjs");
const expect = baseExpect.configure({ timeout: 30000 }),
  base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = "/private/tmp/threadflo-sales-v2-qa/fulfilment-conflicts";
const store = structuredClone(initialStore);
// These SO-held saved choices are intentionally not general free stock. The
// current master rate also differs from both the old receipt and negotiated
// agreement: browsing a saved draft must never silently reprice that document.
store.inventoryUnits[0].quantity = 0;
store.inventoryUnits[0].selling_price = 9999;
store.itemMasters[0].gst_inclusive_retail_rate = 9999;
store.products[0].price = 9999;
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
      { store },
    );
    const page = await context.newPage(),
      errors = [],
      captures = [],
      posts = [],
      pieceReads = [],
      consoleHealth = [],
      visits = new Map();
    let fixture = fulfilmentFixture(),
      conflict = false,
      readError = false,
      holdRead = null,
      unknown = false,
      denied = false,
      extraSourcePieces = [],
      piecePageFault = false;
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (message) => {
      if (!["warning", "error"].includes(message.type())) return;
      const text = message.text(),
        url = message.location().url;
      const expected =
        url.startsWith(`${base}/api/sales/`) &&
        /^Failed to load resource: (?:the server responded with a status of (?:403|404|409|503)\b|net::ERR_FAILED)/.test(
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
    const record = (v) => ({
      id: v.id,
      company_entity_id: entity,
      revision: v.revision,
      status: v.status,
      document: structuredClone(v),
      created_at: v.createdAt,
      updated_at: v.updatedAt,
      total: 2730,
      paid: 0,
      returned: 0,
      lines: [],
      events: [],
      receipts: [],
    });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (url.pathname === "/api/scanner/resolve") {
        const code = String(url.searchParams.get("code") || "").toUpperCase(),
          piece = [...fixture.state.pieces, ...(extraSourcePieces || [])].find(
            (row) => row.barcode === code,
          );
        return route.fulfill({
          json: piece
            ? {
                kind: "match",
                record: {
                  kind: "piece",
                  id: piece.id,
                  productId: piece.product_id,
                  code: piece.barcode,
                  name: piece.name,
                  itemCode: piece.code || "",
                  status: "in_stock",
                  location: "",
                  reason: "",
                },
              }
            : { kind: "unknown" },
        });
      }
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
      if (url.pathname === "/api/sales/fulfilment") {
        if (req.method() === "GET") {
          if (holdRead) await holdRead;
          if (readError)
            return route.fulfill({
              status: 503,
              json: { error: "Fictional scoped stock unavailable" },
            });
          if (url.searchParams.get("pieces") === "1") {
            pieceReads.push(Object.fromEntries(url.searchParams));
            const page = fictionalOrderPiecePage(fixture.state, url, [
              ...fixture.state.pieces,
              ...extraSourcePieces,
            ]);
            if (piecePageFault) page.fulfilmentRevision++;
            return route.fulfill({
              json: page,
            });
          }
          const projection = fixture.state.hasMore
            ? {
                ...fixture.state,
                pieces: [...fixture.state.pieces, ...extraSourcePieces]
                  .sort((a, b) => a.id.localeCompare(b.id))
                  .slice(0, 201),
              }
            : fixture.state;
          return route.fulfill({ json: projection });
        }
        const b = req.postDataJSON();
        posts.push(b);
        assert.equal(b.request.action, "reserve");
        if (!conflict) {
          conflict = true;
          fixture.state.pieces.splice(1, 1);
          const replacement = {
            ...fixture.state.pieces[0],
            id: id(2579),
            barcode: "TF-REPLACEMENT",
          };
          fixture.state.pieces.push(replacement);
          return route.fulfill({
            status: 409,
            json: {
              error: "exact piece changed or reserved",
              outcome: "not_applied",
            },
          });
        }
        fixture.state.reservations = b.request.pieces.map((p) => ({
          stock_id: p.stockId,
          line_id: p.lineId,
          quantity: p.quantity,
        }));
        fixture.state.revision++;
        return route.fulfill({ json: fixture.state });
      }
      if (url.pathname === "/api/sales/visits") {
        if (req.method() === "GET") {
          const v = visits.get(url.searchParams.get("id"));
          return route.fulfill(
            v
              ? { json: v }
              : { status: 404, json: { error: "No fictional saved visit" } },
          );
        }
        const b = req.postDataJSON();
        posts.push(b);
        if (b.action === "confirm") {
          if (!unknown && !denied) {
            fixture.state.pieces = fixture.state.pieces.filter(
              (p) => p.id !== b.document.document.lines[1].stockId,
            );
            if (!fixture.state.pieces.some((piece) => piece.id === id(7000)))
              fixture.state.pieces.push({
                ...fixture.state.pieces[0],
                id: id(7000),
                barcode: "TF-INVOICE-REPLACEMENT",
                serialized: true,
              });
          }
          return route.fulfill({
            status: denied ? 403 : unknown ? 503 : 409,
            json: {
              error: denied
                ? "Fictional store denied"
                : unknown
                  ? "Original result uncertain"
                  : "exact_order_piece_changed",
            },
          });
        }
        assert.equal(b.action, "save");
        const v = {
          ...b.document,
          revision: (visits.get(b.id)?.revision || 0) + 1,
        };
        visits.set(b.id, record(v));
        return route.fulfill({ json: visits.get(b.id) });
      }
      if (url.pathname === "/api/sales/credits")
        return route.fulfill({ json: { version: 1, credits: [] } });
      if (url.pathname === "/api/sales/drafts") {
        assert.equal(req.method(), "GET");
        assert.equal(url.searchParams.get("entity"), entity);
        const rows =
          url.searchParams.get("discarded") === "1"
            ? []
            : [...visits.values()].filter(
                (saved) =>
                  saved.id !== url.searchParams.get("exclude") &&
                  saved.status === "active" &&
                  saved.document.document.h.draft_state === "parked",
              );
        return route.fulfill({
          json: {
            drafts: url.searchParams.get("exists") === "1" ? [] : rows,
            count: rows.length,
            next: null,
            retained: [],
          },
        });
      }
      if (url.pathname === "/api/sales/pieces")
        return route.fulfill({
          json: {
            pieces: fixture.state.pieces.map((p) => ({
              ...p,
              unit: "pcs",
              serialized: false,
            })),
            hasMore: false,
          },
        });
      assert.equal(req.method(), "GET", `Unexpected mutation ${url.pathname}`);
      return route.fulfill({ json: {} });
    });
    const screen = page.locator(".sales-v2-stock-conflict"),
      url = () =>
        `${base}/sales/orders/fulfilment?id=${fixture.state.order.id}&entity=${entity}`;
    async function shot(name, geometry = true) {
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveTitle(/Threadflo/i);
      assert.equal(
        await page
          .locator("nextjs-portal [data-nextjs-dialog-overlay]")
          .count(),
        0,
      );
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      if (geometry) {
        const header = await screen.locator(">header").boundingBox();
        const footer = await screen.locator(">footer").boundingBox();
        const hold =
          (await screen.getAttribute("data-figma-node")) === "2957:29760";
        assert.equal(header.height, hold ? 81 : 76);
        assert.equal(footer.y + footer.height, page.viewportSize().height);
        if (hold) {
          await expect(
            screen.getByRole("heading", { name: "Select pieces to hold" }),
          ).toBeVisible();
          await expect(
            screen.getByText(fixture.state.order.reference, { exact: true }),
          ).toBeVisible();
          const review = await screen
            .locator(">footer")
            .getByRole("button", { name: /^Hold/ })
            .boundingBox();
          const back = await screen
            .locator(">footer")
            .getByRole("button", { name: "Back", exact: true })
            .boundingBox();
          assert.equal(review.height, 48);
          assert.equal(back.height, 48);
          assert.equal(back.y - review.y - review.height, 8);
        } else {
          assert.equal(footer.height, 123);
        }
        for (const r of await screen
          .locator(".sales-v2-exact-selection")
          .all()) {
          assert.equal((await r.boundingBox()).height, hold ? 61 : 79);
        }
      }
      await page.screenshot({
        path: `${out}/${name}.png`,
        animations: "disabled",
      });
      captures.push(name);
    }
    await page.goto(url());
    await page
      .getByRole("button", { name: "Hold 3 ready pieces", exact: true })
      .click();
    await expect(page.getByRole("button", { name: /^Hold \d+ (piece|pieces|items)$/ })).toBeEnabled();
    readError = true;
    await page.getByRole("button", { name: /^Hold \d+ (piece|pieces|items)$/ }).click();
    await expect(screen.getByRole("alert")).toContainText(
      "Fictional scoped stock unavailable",
    );
    await expect(
      screen.getByRole("heading", { name: "Current availability unverified" }),
    ).toBeVisible();
    await expect(
      screen.getByRole("button", { name: "Hold pieces", exact: true }),
    ).toBeDisabled();
    await shot("F28-unavailable-is-not-zero-stock-390");
    readError = false;
    let release;
    holdRead = new Promise((resolve) => (release = resolve));
    await screen.getByRole("button", { name: "Retry stock recheck" }).click();
    await expect(screen.getByRole("status")).toContainText(
      "Checking the current eligible stock",
    );
    await shot("F28-rechecking-original-pieces-390");
    holdRead = null;
    release();
    await expect(
      screen.getByText("One piece is no longer available", { exact: true }),
    ).toBeVisible();
    await shot("F28-native-known-rollback-390");
    assert.equal(posts.length, 1);
    await expect(screen.locator(".sales-v2-exact-mark").nth(1)).toHaveText("!");
    await expect(
      screen.getByText("No longer available · choose another", { exact: true }),
    ).toBeVisible();
    // The pieces that are still available can be held straight from this page.
    await expect(
      screen.getByRole("button", { name: "Hold 2 pieces", exact: true }),
    ).toBeEnabled();
    await screen
      .getByRole("textbox", { name: "Search available pieces" })
      .fill("TF-REPLACEMENT");
    const select = page.locator(".sales-v2-piece-task");
    await expect(
      select.getByRole("heading", { name: "2 of 3 selected" }),
    ).toBeVisible();
    await select
      .locator(".sales-v2-exact-selection")
      .filter({ hasText: "TF-REPLACEMENT" })
      .click();
    await select.getByRole("button", { name: "Hold" }).click();
    await expect(
      page.getByRole("link", { name: "Create Production Order", exact: true }),
    ).toBeVisible();
    assert.equal(posts.length, 2);
    assert.notEqual(
      posts[0].operation,
      posts[1].operation,
      "Only explicit reviewed replacement starts a new operation",
    );
    assert(posts[1].request.pieces.some((p) => p.barcode === "TF-REPLACEMENT"));
    assert(!posts[1].request.pieces.some((p) => p.barcode === "TF-001B"));
    // A retained order-linked draft reaches F29 after a known rejected confirm.
    fixture = fulfilmentFixture("partial");
    // The original SO-owned held piece is absent from the bounded 201-row
    // overview. Its actual source barcode must be verified before a false
    // unavailable state can be shown; paging capability remains explicit.
    fixture.state.pieces[0].id = id(6000);
    fixture.state.hasMore = true;
    fixture.state.piecePagingVersion = 1;
    extraSourcePieces = Array.from({ length: 202 }, (_, n) => ({
      ...fixture.state.pieces[0],
      id: id(4000 + n),
      barcode: `TF-ELIGIBLE-${String(n + 1).padStart(3, "0")}`,
      serialized: true,
    }));
    const source = fixture.state.order,
      profile = {
        id: id(5000),
        effectiveFrom: "2017-07-01",
        status: "approved",
        hsn: "620442",
        description: "Fictional reviewed garment",
        category: "dress",
        form: "finished garment",
        construction: "woven",
        fibre: "cotton",
        rule: "apparel",
        treatment: "standard",
        source: "manual",
        reference: "Local UI fixture",
        evidence: "Fictional only",
      },
      visitId = id(2590),
      lines = fixture.state.pieces.map((p, n) => {
        const l = source.lines.find((l) => l.productId === p.product_id);
        return {
          id: id(2591 + n),
          pid: p.product_id,
          name: p.name,
          code: p.code,
          qty: 1,
          unit: "pcs",
          rate: n === 0 ? 1000 : l.estimatedRate,
          presetRate: l.estimatedRate,
          stockId: p.id,
          stockBarcode: p.barcode,
          stockRevision: p.revision,
          pieceColour: p.colour,
          handover: "Collect later",
          handoverExplicit: true,
          tax_profile: JSON.stringify(profile),
          sourceSalesOrderId: source.id,
          sourceSalesOrderLineId: l.id,
          sourceSalesOrderRevision: source.revision,
        };
      }),
      now = "2026-11-23T10:00:00Z",
      v = {
        id: visitId,
        status: "active",
        revision: 1,
        createdAt: now,
        updatedAt: now,
        operator: "u-owner",
        document: {
          id: visitId,
          form: "si",
          h: {
            company_entity_id: entity,
            godown: location,
            party: source.customer.id,
            customer_name: source.customer.name,
            mobile: "",
            sale_type: "Retail",
            tax_inclusive: true,
            seller_gstin: "27AAACF1234A1Z3",
            supply_mode: "pickup",
            date: "2026-11-23",
            acc_date: "2026-11-23",
            retail_workflow_version: 1,
            draft_state: "parked",
          },
          lines,
          conf: {},
          history: [],
        },
        context: { buyingFor: "", age: "", occasion: "", budget: "" },
        reactions: {},
        requests: [],
        filters: {
          query: "",
          category: "",
          occasion: "",
          liked: false,
          maxPrice: "",
        },
        view: "items",
        scroll: 0,
        payments: [{ id: id(2598), mode: "UPI", amount: 680 }],
        advanceAllocations: [{ id: id(2589), amount: 2000 }],
        noPurchaseReason: "",
      };
    fixture.state.advances = [
      {
        id: id(2589),
        amount: 3000,
        remaining: 3000,
        method: "UPI",
        reference: "",
        date: "2026-11-03",
      },
    ];
    fixture.state.reservations = [
      {
        stock_id: fixture.state.pieces[0].id,
        line_id: source.lines[0].id,
        quantity: 1,
      },
    ];
    visits.set(v.id, record(v));
    await page.goto(`${base}/sales/drafts`);
    await page
      .getByRole("button", { name: "Open Aditi Sharma", exact: true })
      .click();
    await expect(page.getByRole("button", { name: /View cart/ })).toContainText(
      "3",
    );
    await page.getByRole("button", { name: /View cart/ }).click();
    await page
      .getByRole("button", {
        name: "Go to checkout",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("region", { name: "Invoice checkout", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Invoice checkout" }).locator(".tf-task-header").getByText(fixture.state.order.reference + " · " + fixture.state.order.customer.name, { exact: true }),
    ).toBeInViewport();
    const resumed = await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)),
      `threadflo:sales:v3:demo-palki-2026:u-owner:${entity}:${v.id}`,
    );
    assert.deepEqual(
      resumed.document.lines.map((line) => ({
        stockId: line.stockId,
        rate: line.rate,
        source: line.sourceSalesOrderLineId,
      })),
      lines.map((line) => ({
        stockId: line.stockId,
        rate: line.rate,
        source: line.sourceSalesOrderLineId,
      })),
      "Actual Drafts→Resume→Cart→Checkout preserves SO own holds, receipt prices and the negotiated invoice rate despite zero general stock/current master9999",
    );
    assert.deepEqual(resumed.advanceAllocations, v.advanceAllocations);
    assert.deepEqual(resumed.payments, v.payments);
    assert.equal(
      posts.filter((post) => post.action === "confirm").length,
      0,
      "Resume and checkout navigation do not issue an invoice",
    );
    await shot("F29-saved-source-resumed-checkout-390", false);
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Issue invoice", exact: true }),
    ).toBeEnabled();
    piecePageFault = true;
    await page
      .getByRole("button", { name: "Issue invoice", exact: true })
      .click();
    await expect(screen.getByRole("alert")).toContainText(
      "Original order stock could not be verified",
    );
    await expect(
      screen.getByRole("button", {
        name: "Recheck eligible pieces",
        exact: true,
      }),
    ).toBeDisabled();
    await shot("F29-stale-source-page-blocks-replacement-390");
    piecePageFault = false;
    await screen.getByRole("button", { name: "Retry stock recheck" }).click();
    await expect(
      screen.getByRole("heading", {
        name: "3 pieces were requested for invoice",
      }),
    ).toBeVisible();
    await expect(
      screen.getByText("1 piece failed final check", { exact: true }),
    ).toBeVisible();
    await expect(screen.getByText("Available", { exact: true })).toBeVisible();
    assert(
      pieceReads.some(
        (read) =>
          read.barcode === "TF-001A" &&
          Number(read.fulfilmentRevision) === fixture.state.revision,
      ),
      "The original own-held identity beyond the overview is checked through the exact scoped source",
    );
    await shot("F29-native-known-rollback-390");
    const confirm = posts.filter((p) => p.action === "confirm");
    assert.equal(confirm.length, 1);
    assert.equal(confirm[0].document.document.lines[0].rate, 1000);
    assert.equal(
      confirm[0].document.document.lines[0].stockId,
      lines[0].stockId,
    );
    // Keep the SO's own hold visible, but place the real replacement after
    // 202 other eligible source rows. Exact barcode lookup must filter at the
    // source, not scan only the first retail page or add an unrelated item.
    await screen
      .getByRole("button", { name: "Recheck eligible pieces" })
      .click();
    const picker = page.getByRole("dialog", {
      name: "Select piece or lot",
      exact: true,
    });
    await expect(picker).toBeVisible();
    await expect(
      picker.locator(".retail-row").filter({ hasText: "TF-001A" }),
    ).toHaveCount(0);
    await expect(picker.locator(".retail-row")).toHaveCount(100);
    await expect(
      picker
        .locator(".retail-row")
        .filter({ hasText: "TF-INVOICE-REPLACEMENT" }),
    ).toHaveCount(0);
    await shot("F29-source-picker-first100-390", false);
    await picker
      .getByRole("button", { name: "Load more pieces", exact: true })
      .click();
    await expect(picker.locator(".retail-row")).toHaveCount(200);
    await picker
      .getByRole("button", { name: "Load more pieces", exact: true })
      .click();
    await expect(picker.locator(".retail-row")).toHaveCount(204);
    await expect(
      picker.locator(".retail-row").filter({ hasText: "TF-001A" }),
    ).toBeDisabled();
    await expect(
      picker
        .locator(".retail-row")
        .filter({ hasText: "TF-INVOICE-REPLACEMENT" }),
    ).toBeEnabled();
    await expect(
      picker.getByRole("button", {
        name: "Load more pieces",
        exact: true,
      }),
    ).toHaveCount(0);
    assert(
      pieceReads.some(
        (read) =>
          read.after &&
          read.snapshot &&
          Number(read.fulfilmentRevision) === fixture.state.revision,
      ),
      "Checkout picker retains the strict original cursor, snapshot and fulfilment revision",
    );
    await shot("F29-source-picker-paged204-390", false);
    await picker
      .getByRole("button", { name: "Scan exact barcode", exact: true })
      .click();
    const scanner = page.getByRole("dialog", {
      name: "Scan for Sales",
      exact: true,
    });
    await expect(scanner).toBeVisible();
    await scanner
      .getByLabel("Label or item code")
      .fill("TF-INVOICE-REPLACEMENT");
    await shot("F29-source-barcode-beyond100-390", false);
    await scanner.getByRole("button", { name: "Find", exact: true }).click();
    await scanner.getByRole("button", { name: "Add to sale", exact: true }).click();
    // The scanner stays open for the next label, so staff close it when they are done.
    await expect(scanner.getByRole("button", { name: "Scan next item", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(scanner).toHaveCount(0);
    await expect(picker).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "Invoice checkout", exact: true }),
    ).toBeVisible();
    assert.equal(
      posts.filter((p) => p.action === "confirm").length,
      1,
      "Recheck never issues another SI",
    );
    const retained = await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)),
      `threadflo:sales:v3:demo-palki-2026:u-owner:${entity}:${v.id}`,
    );
    assert.equal(retained.document.lines[0].rate, 1000);
    assert.deepEqual(retained.advanceAllocations, [
      { id: id(2589), amount: 2000 },
    ]);
    assert.equal(retained.document.lines[1].stockId, id(7000));
    assert.equal(retained.document.lines[1].rate, lines[1].rate);
    assert.equal(
      retained.document.lines[1].sourceSalesOrderLineId,
      lines[1].sourceSalesOrderLineId,
    );
    const exactSourceRead = pieceReads.find(
      (read) => read.barcode === "TF-INVOICE-REPLACEMENT",
    );
    assert(
      exactSourceRead,
      "Barcode beyond the first 100 uses the actual scoped source endpoint",
    );
    assert.equal(exactSourceRead.order, source.id);
    assert.equal(exactSourceRead.line, lines[1].sourceSalesOrderLineId);
    assert.equal(exactSourceRead.location, location);
    assert.equal(exactSourceRead.product, lines[1].pid);
    assert.equal(Number(exactSourceRead.orderRevision), source.revision);
    // A separately opened fictional saved draft reaches the same known409
    // recovery with an incomplete overview but no paging capability. Nothing
    // may infer that absent preview rows vanished or unlock a replacement.
    const withoutCapability = structuredClone(v);
    withoutCapability.id = id(2587);
    withoutCapability.document.id = withoutCapability.id;
    visits.set(withoutCapability.id, record(withoutCapability));
    delete fixture.state.piecePagingVersion;
    const beforeCapabilityReads = pieceReads.length;
    await page.goto(`${base}/sales?visit=${withoutCapability.id}&checkout=1`);
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Issue invoice", exact: true })
      .click();
    await expect(
      screen.getByText("Availability not verified", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      screen.getByRole("button", {
        name: "Recheck eligible pieces",
        exact: true,
      }),
    ).toBeDisabled();
    assert.equal(
      pieceReads.length,
      beforeCapabilityReads,
      "Missing page capability cannot invoke a fabricated complete-source fallback",
    );
    await shot("F29-incomplete-without-paging-capability-390");
    fixture.state.piecePagingVersion = 1;
    unknown = true;
    const u = structuredClone(v);
    u.id = id(2588);
    u.document.id = u.id;
    visits.set(u.id, record(u));
    await page.goto(`${base}/sales?visit=${u.id}&checkout=1`);
    await expect(
      page.getByRole("region", { name: "Invoice checkout", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Issue invoice", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Check invoice status" }),
    ).toBeVisible();
    await expect(screen).toHaveCount(0);
    const uncertain = posts.filter((p) => p.action === "confirm").at(-1);
    const priorAttempts = posts.filter(p => p.action === "confirm").length;
    await page.getByRole("button", { name: "Check invoice status", exact:true }).click();
    assert.equal(posts.filter(p => p.action === "confirm").length, priorAttempts);
    denied = true;
    await page.getByRole("button", { name: "Review invoice", exact:true }).click();
    await page.getByRole("button", { name: "Issue invoice", exact:true }).click();
    await expect.poll(()=>posts.filter(p => p.action === "confirm").length).toBe(priorAttempts + 1);
    await expect(
      page.getByRole("button", { name: "Check invoice status" }),
    ).toBeVisible();
    assert.deepEqual(
      posts.filter((p) => p.action === "confirm").at(-1),
      uncertain,
    );
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Check invoice status" }),
    ).toBeVisible();
    await expect(screen).toHaveCount(0);
    await page.setViewportSize({ width: 320, height: 568 });
    await shot("F29-unknown-commit-denial-reload-320", false);
    assert.deepEqual(errors, []);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          captures,
          posts: posts.length,
          pieceReads,
          consoleHealth,
          errors,
          source:
            "Fictional HTTP; actual operational routes; not persistence proof",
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
      "PASS F28/F29: actual Drafts→Resume→Cart→Checkout retains SO own holds/receipt and negotiated rates against zero generic stock and changed current master; original held identity beyond201-row overview verified through exact source; stale revision and missing paging capability fail closed; original selection kept, explicit replacement review creates one new operation;100/100/4 picker paging and manual barcode beyond200 bind the same SO line; unknown503→403→reload retains original operation; approved reservation conflict header, exact-piece rows and two-action dock, zero runtime errors, only simulated resource console failures. Fictional HTTP is not persistence proof.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
