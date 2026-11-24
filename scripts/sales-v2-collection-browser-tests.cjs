/* Real operational routes, explicitly mocked HTTP financial fixtures. Database
 * correctness is independently exercised in the native finance/API suites.
 * Browser plugin not available; installed Chrome + Playwright fallback. */
const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync } = require("node:fs");
const {
  id,
  entity,
  location,
  locations,
  initialStore,
} = require("./fixtures/design-fidelity.cjs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = "/private/tmp/threadflo-sales-v2-qa/collections";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
mkdirSync(out, { recursive: true });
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
            role: "owner",
            source: "development",
            email: "fixture@example.invalid",
          }),
        );
        localStorage.setItem(
          "satvaseekr_os_local_data_v1",
          JSON.stringify(store),
        );
        window.fixtureShares = [];
        navigator.canShare = () => true;
        navigator.share = async (data) => {
          window.fixtureShares.push(data.title);
          throw new DOMException("Cancelled", "AbortError");
        };
      },
      { store: initialStore },
    );
    const visitId = id(2700),
      now = "2026-11-21T10:00:00Z",
      customer = id(980),
      reference = "SI-2056";
    const lines = [
      {
        id: id(2701),
        pid: initialStore.products[0].id,
        name: "Cotton kurta",
        code: "CK18",
        qty: 20,
        unit: "pcs",
        rate: 1000,
      },
      {
        id: id(2702),
        pid: initialStore.products[0].id,
        name: "Kids shirt",
        code: "KS10",
        qty: 20,
        unit: "pcs",
        rate: 630,
      },
    ];
    const doc = {
      id: visitId,
      revision: 1,
      status: "confirmed",
      createdAt: now,
      updatedAt: now,
      operator: "Fictional owner",
      document: {
        id: visitId,
        form: "si",
        h: {
          company_entity_id: entity,
          godown: location,
          date: "2026-11-21",
          customer_name: "Meera Textiles",
          party: customer,
          sale_type: "Wholesale",
          issued_invoice_number: reference,
          discount_ch: 600,
        },
        lines,
        history: [],
        conf: {},
      },
      context: {},
      reactions: {},
      requests: [],
      filters: {
        query: "",
        category: "",
        occasion: "",
        liked: false,
        maxPrice: "",
      },
      view: "bill",
      scroll: 0,
      payments: [],
      noPurchaseReason: "",
    };
    let record = {
      id: visitId,
      company_entity_id: entity,
      customer_id: customer,
      revision: 1,
      status: "confirmed",
      document: doc,
      sale_id: id(2750),
      invoice_number: reference,
      total: 32000,
      paid: 12000,
      adjusted: 100,
      balance_due: 19900,
      returned: 0,
      fulfilled: true,
      created_at: now,
      updated_at: now,
      lines: lines.map((snapshot, i) => ({
        id: snapshot.id,
        snapshot,
        quantity: 20,
        handed: 20,
        returned: 0,
        total: i ? 12000 : 20000,
        readiness: "Ready",
      })),
      receipts: [
        {
          id: id(2710),
          event_id: id(2711),
          amount: 12000,
          mode: "UPI",
          status: "staff_recorded",
          created_at: now,
        },
      ],
      events: [],
      collections: [],
      collectionDocumentsAvailable: true,
    };
    const page = await context.newPage(),
      errors = [],
      consoleErrors = [],
      writes = [],
      prints = [],
      geometry = {};
    let lost = true,
      printLost = true;
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (message) => {
      if (
        message.type() === "error" &&
        !/Failed to load resource: the server responded with a status of 503/.test(
          message.text(),
        )
      )
        consoleErrors.push(message.text());
    });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (req.method() === "POST" && url.pathname === "/api/sales/visits") {
        const body = req.postDataJSON();
        writes.push(body);
        assert.equal(body.action, "payment");
        if (!record.events.some((e) => e.id === body.eventId)) {
          const amount = body.payload.payments.reduce(
              (s, p) => s + p.amount,
              0,
            ),
            before = record.balance_due,
            number = record.collections.length + 1;
          assert(amount <= before);
          record = structuredClone(record);
          record.paid += amount;
          record.balance_due -= amount;
          record.revision++;
          record.document.revision = record.revision;
          record.events.push({
            id: body.eventId,
            kind: "payment",
            created_at: now,
          });
          for (const p of body.payload.payments)
            record.receipts.push({
              id: id(2720 + record.receipts.length),
              event_id: body.eventId,
              amount: p.amount,
              mode: p.mode,
              status: "staff_recorded",
              created_at: now,
            });
          record.collections.push({
            event_id: body.eventId,
            reference: `RC/2627/00000${number}`,
            accounting_date: body.payload.accountingDate,
            amount,
            due_before: before,
            due_after: record.balance_due,
            actual_received_total: record.paid,
            created_at: now,
            snapshot: {
              invoice: reference,
              customer: "Meera Textiles",
              customerPhone: "0000007788",
              issuer: "Fictional Studio",
              recordedBy: "Fictional owner",
              locationId: location,
              location: "Main Godown",
              methods: body.payload.payments.map((p) => ({
                mode: p.mode,
                amount: p.amount,
                reference: p.reference || "",
              })),
              verification: "staff_recorded",
            },
          });
        }
        if (lost) {
          lost = false;
          return route.fulfill({
            status: 503,
            json: { error: "Fictional response lost after commit" },
          });
        }
        return route.fulfill({ json: record });
      }
      if (url.pathname === "/api/bridge/documents" && req.method() === "POST") {
        prints.push(req.postDataJSON());
        if (printLost) {
          printLost = false;
          return route.fulfill({
            status: 503,
            json: { error: "Fictional print queue response lost" },
          });
        }
        return route.fulfill({
          json: { id: id(2780), status: "queued", duplicate: true },
        });
      }
      if (req.method() !== "GET")
        throw Error(`Unexpected write ${url.pathname}`);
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
      if (url.pathname === "/api/sales/visits")
        return route.fulfill({ json: record });
      if (url.pathname.includes("/receipts/"))
        return route.fulfill({
          contentType: "application/pdf",
          body: "%PDF-1.7\nFictional UI only",
        });
      if (url.pathname === "/api/sales/credits")
        return route.fulfill({ json: { version: 1, credits: [] } });
      if (url.pathname === "/api/sales/customers")
        return route.fulfill({ json: { customers: [] } });
      if (url.pathname.startsWith("/api/erp/"))
        return route.fulfill({ json: { configured: false, items: [] } });
      return route.fulfill({ json: {} });
    });
    async function shot(name) {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: `${out}/${name}.png` });
      assert.equal(await page.locator(".nextjs-error-overlay").count(), 0);
    }
    await page.goto(
      `${base}/sales/record-sale?visit=${visitId}&action=payment`,
    );
    await expect(
      page.getByRole("heading", { name: "Record payment", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByLabel("Amount received", { exact: true }),
    ).toHaveValue("");
    assert.equal(writes.length, 0);
    await expect(
      page.getByRole("button", { name: "Review ₹0 payment", exact: true }),
    ).toBeDisabled();
    await page.getByLabel("Amount received", { exact: true }).fill("20000");
    await expect(
      page.getByText("Amount received cannot exceed the current outstanding.", {
        exact: true,
      }),
    ).toBeVisible();
    await page.getByLabel("Amount received", { exact: true }).fill("8000");
    await page
      .getByRole("button", { name: "Change received date", exact: true })
      .click();
    await page.getByLabel("Customer payment date").fill("2026-11-21");
    await page.getByLabel("Customer payment date").blur();
    await expect(
      page.getByText("Projected outstanding · ₹11,900", { exact: true }),
    ).toBeVisible();
    geometry.amount = await page
      .locator(".sales-v2-collection-amount > span")
      .boundingBox();
    geometry.header = await page.locator(".tf-task-header").boundingBox();
    geometry.footer = await page.locator("footer").boundingBox();
    assert.equal(geometry.amount.x, 18);
    assert.equal(geometry.amount.width, 354);
    assert.equal(geometry.amount.height, 52);
    assert.equal(geometry.amount.y, 299);
    assert.equal(geometry.header.height, 74);
    assert.equal(geometry.footer.height, 123);
    assert.equal(
      await page
        .locator(".tf-task-header h1")
        .evaluate((el) => getComputedStyle(el).fontSize),
      "18px",
    );
    assert(
      await page.evaluate(() =>
        [...document.fonts].some(
          (f) => f.family === "Manrope" && f.status === "loaded",
        ),
      ),
    );
    await shot("entry-390");
    await page
      .getByRole("button", { name: "Split payment", exact: true })
      .click();
    await page.getByLabel("Cash amount received", { exact: true }).fill("6000");
    await page.getByLabel("UPI amount received", { exact: true }).fill("2000");
    await page.getByLabel("UPI payment reference").fill("FICTIONAL-UPI-123");
    await page.reload();
    await expect(page.getByLabel("UPI payment reference")).toHaveValue(
      "FICTIONAL-UPI-123",
    );
    assert.equal(writes.length, 0);
    await page
      .getByRole("button", { name: "Review ₹8,000 payment", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(
      page.getByText("Cash + UPI · FICTIONAL-UPI-123", { exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    assert.equal(writes.length, 0);
    await expect(
      page.getByLabel("Cash amount received", { exact: true }),
    ).toHaveValue("6,000");
    await page
      .getByRole("button", { name: "Remove UPI split", exact: true })
      .click();
    await page.getByLabel("Amount received", { exact: true }).fill("8000");
    await page
      .getByRole("button", { name: "Review ₹8,000 payment", exact: true })
      .click();
    geometry.review = await page.getByRole("dialog").boundingBox();
    assert.equal(geometry.review.y, 414);
    assert.equal(geometry.review.height, 430);
    const close = page.getByRole("dialog").locator("img");
    await expect(close).toHaveAttribute(
      "src",
      "/approved/icons/collection-close.svg",
    );
    const closeBox = await close.boundingBox();
    assert.equal(closeBox.width, 20);
    assert.equal(closeBox.height, 20);
    await shot("review-390");
    await page
      .getByRole("button", { name: "Confirm ₹8,000 received", exact: true })
      .dblclick();
    await expect(
      page.getByRole("button", { name: "Check saved result", exact: true }),
    ).toBeVisible();
    assert.equal(writes.length, 1, "Double tap creates one original command");
    assert.equal(
      await page
        .getByRole("heading", { name: "Payment recorded", exact: true })
        .count(),
      0,
    );
    // Closing/reloading after a lost committed response must reopen this exact
    // receipt, not a blank form inviting a second collection.
    await page.reload();
    await expect(
      page
        .getByRole("heading", { name: "Payment recorded", exact: true })
        .first(),
    ).toBeVisible();
    assert.equal(record.collections.length, 1);
    await shot("recorded-390");
    await page
      .getByRole("button", {
        name: "View payment receipt · RC/2627/000001",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("heading", { name: "Payment receipt", exact: true }),
    ).toBeVisible();
    await shot("receipt-detail-390");
    await page
      .getByRole("button", { name: "Share payment receipt", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Share receipt", exact: true }),
    ).toBeVisible();
    assert.equal(prints.length, 0);
    await shot("receipt-share-390");
    await expect(
      page.getByRole("link", { name: "Save receipt PDF", exact: true }),
    ).toHaveAttribute(
      "href",
      `/api/sales/visits/${visitId}/receipts/${record.collections[0].event_id}?download=1`,
    );
    await page
      .getByRole("button", { name: "Share with customer", exact: true })
      .click();
    await expect(
      page.getByText("Share cancelled.", { exact: true }),
    ).toBeVisible();
    assert.equal(await page.evaluate(() => window.fixtureShares.length), 1);
    await page
      .getByRole("button", { name: "Print via Bridge", exact: true })
      .click();
    await expect(
      page.getByText("Fictional print queue response lost", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Print via Bridge", exact: true })
      .click();
    await expect(
      page.getByText(
        "Queued in Bridge. Check the queue before requesting another copy.",
        { exact: true },
      ),
    ).toBeVisible();
    assert.equal(prints[0].requestId, prints[1].requestId);
    assert.equal(prints[0].receiptId, record.collections[0].event_id);
    await page
      .getByRole("button", { name: "Preview receipt", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Receipt preview", exact: true }),
    ).toBeVisible();
    await shot("receipt-preview-390");
    assert.equal(writes.length, 1);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page
      .getByRole("button", {
        name: "View all payments on SI-2056",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Payment history",
        exact: true,
        level: 1,
      }),
    ).toBeVisible();
    await page.getByRole("button", { name: /RC\/2627\/000001/ }).click();
    await expect(
      page.getByRole("heading", { name: "Payment receipt", exact: true }),
    ).toBeVisible();
    await page.setViewportSize({ width: 320, height: 720 });
    await shot("receipt-detail-320");
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(consoleErrors, []);
    writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          mockedHTTP: true,
          financialWrites: writes.length,
          printRequests: prints.length,
          geometry,
          errors,
          consoleErrors,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS native collection entry/review/result/receipt/share/preview, corrected balance, no inferred cash, overcollection gate, split/ref draft recovery, cancelled review no write, lost committed response recovery, one original financial operation, linked immutable receipt, explicit stable print request, native share cancellation, 390/320 Manrope and geometry. HTTP fixture only.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
