/* Actual operational Sales/customer-account routes with fictional HTTP only.
 * Native PostgreSQL/API credit consumption is proved separately, not here.
 * Browser plugin absent; installed Playwright/Chrome is the fallback. */
const { chromium, expect: pwExpect } = require("@playwright/test");
const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync } = require("node:fs");
const {
  id,
  entity,
  location,
  initialStore,
  locations,
} = require("./fixtures/design-fidelity.cjs");
const { source } = require("./fixtures/sales-return-source.cjs");
const {
  original,
  target,
  accountPacket,
  grants,
} = require("./fixtures/sales-store-credit.cjs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = process.env.STORE_CREDIT_TEST_OUT || "/private/tmp/threadflo-sales-v2-qa/store-credit";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
mkdirSync(out, { recursive: true });
const expect = pwExpect.configure({ timeout: 30000 });
const nodes = {
  SC01: "2527:12227",
  SC02: "2527:12232",
  SC03: "2527:12243",
  SC08: "2527:12381",
  SC09: "2527:12386",
  SC10: "2527:12410",
  SC11: "2527:12467",
  SC12: "2527:12524",
  SC13: "2527:12581",
  SC14: "2527:12638",
  SC15: "2527:12640",
  SC16: "2527:12664",
  SC21: "2529:12615",
  SC22: "2529:12785",
  SC23: "2529:12863",
};
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  const captures = [],
    measurements = {},
    errors = [],
    consoleErrors = [],
    posts = [];
  try {
    const savedRecords = new Map();
    let record = source(),
      used = false,
      held = false,
      historyMode = "ok",
      creditMode = "ok",
      historyWait = [],
      grantWait = [];
    const store = structuredClone(initialStore);
    store.products[0].title = "Festive kurta";
    store.products[0].price = 1950;
    store.products[0].metadata.colour = "Rust";
    store.products[0].colour = "Rust";
    store.inventoryUnits[0].selling_price = 1950;
    store.inventoryUnits[0].metadata.pieceColour = "Rust";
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
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (
        m.type() === "error" &&
        !/Failed to load resource: the server responded with a status of (503|403|404)/.test(
          m.text(),
        )
      )
        consoleErrors.push(m.text());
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
            business: store.businessGroup,
            entities: store.companyEntities,
            locations,
            activeEntityId: entity,
          },
        });
      if (url.pathname === "/api/sales/visits") {
        if (req.method() === "GET") {
          const requested = url.searchParams.get("id"),
            row =
              requested === record.id ? record : savedRecords.get(requested);
          return route.fulfill({
            status: row ? 200 : 404,
            json: row || { error: "Fictional new empty draft" },
          });
        }
        const body = req.postDataJSON();
        posts.push(body);
        if (body.action === "confirm") {
          assert.equal(body.id, record.id);
          const applied = Boolean(body.document.credits?.length);
          assert.deepEqual(
            body.document.credits || [],
            applied
              ? [{ id: grants().credits[0].id, kind: "return", amount: 1050 }]
              : [],
          );
          assert.deepEqual(
            body.document.payments.map(({ mode, amount }) => ({
              mode,
              amount,
            })),
            [{ mode: "UPI", amount: applied ? 900 : 1950 }],
          );
          const previous = record;
          record = target(false, applied, applied ? 25000 : 26000);
          assert.equal(record.id, body.id);
          record.revision = previous.revision + 1;
          record.document.revision = record.revision;
          used = applied;
          record.events = [
            ...(previous.events || []),
            { id: body.eventId, kind: "confirm" },
          ];
          savedRecords.set(record.id, record);
          return route.fulfill({ json: record });
        }
        assert.equal(
          body.action,
          "save",
          "Only explicit invoice issue may change a transactional state",
        );
        const previous =
          record.id === body.id
            ? record
            : savedRecords.get(body.id) || {
                ...target(),
                id: body.id,
                revision: 0,
              };
        record = {
          ...previous,
          revision: previous.revision + 1,
          document: { ...body.document, revision: previous.revision + 1 },
          updated_at: new Date().toISOString(),
          events: [
            ...(previous.events || []),
            { id: body.eventId, kind: "save" },
          ],
        };
        savedRecords.set(record.id, record);
        return route.fulfill({ json: record });
      }
      if (req.method() !== "GET")
        throw Error("Unexpected write " + url.pathname);
      if (url.pathname === "/api/sales/credit-history") {
        if (historyMode === "loading")
          await new Promise((resolve) => historyWait.push(resolve));
        if (historyMode === "error")
          return route.fulfill({
            status: 503,
            json: { error: "Fictional unavailable history" },
          });
        const packet = accountPacket(url.searchParams.get("visit"), used, held);
        if (historyMode === "scope") packet.customer = id(999);
        if (historyMode === "legacy") {
          packet.documents = [];
          packet.allocations = [];
        }
        if (historyMode === "empty") {
          packet.available = 0;
          packet.documents = [];
          packet.allocations = [];
        }
        if (historyMode === "paging") {
          if (!Number(url.searchParams.get("offset"))) packet.next = 30;
          else {
            const doc = packet.documents[0];
            packet.documents = [
              {
                ...doc,
                event_id: id(25500),
                reference: "SC-1100",
                created_at: "2026-11-10T12:00:00Z",
                amount: 250,
                remaining: 0,
                snapshot: {
                  ...doc.snapshot,
                  grants: [{ id: id(25501), kind: "return", amount: 250 }],
                },
              },
            ];
            packet.allocations = [];
            packet.next = null;
          }
        }
        return route.fulfill({ json: packet });
      }
      if (url.pathname === "/api/sales/credits") {
        if (creditMode === "loading")
          await new Promise((resolve) => grantWait.push(resolve));
        if (creditMode === "error")
          return route.fulfill({
            status: 503,
            json: { error: "Fictional unavailable credit" },
          });
        return route.fulfill({
          json: creditMode === "malformed" ? { credits: [] } : grants(used),
        });
      }
      if (url.pathname === "/api/sales/customer-profile")
        return route.fulfill({
          json: {
            customer: {
              id: id(980),
              name: "Aditi Sharma",
              phone: "0000001234",
            },
          },
        });
      if (url.pathname === "/api/sales/pieces")
        return route.fulfill({
          json: {
            pieces: [
              {
                id: store.inventoryUnits[0].id,
                barcode: store.inventoryUnits[0].barcode,
                quantity: 10,
                colour: "Rust",
                size: "M",
                revision: 0,
                unit: "pcs",
                serialized: false,
                retailPreset: 1950,
              },
            ],
            hasMore: false,
          },
        });
      if (url.pathname === "/api/sales/refunds")
        return route.fulfill({
          json: { next: null, payables: [], payments: [] },
        });
      if (url.pathname === "/api/sales/amount-corrections")
        return route.fulfill({
          json: {
            record,
            finance: {
              version: 1,
              adjusted: 0,
              balanceDue: 0,
              adjustments: [],
              adjustmentCredits: [],
            },
            canCorrect: true,
          },
        });
      if (url.pathname === "/api/sales/orders")
        return route.fulfill({ json: { orders: [], next: null } });
      if (url.pathname === "/api/sales/customers")
        return route.fulfill({ json: { customers: [], next: null } });
      if (url.pathname === "/api/operational/query")
        return route.fulfill({ json: { rows: [], next: null } });
      return route.fulfill({ json: {} });
    });
    async function shot(state) {
      await page.evaluate(() => document.fonts.ready);
      await expect
        .poll(() =>
          page
            .locator(".tf-app img")
            .evaluateAll((images) =>
              images.every((img) => img.complete && img.naturalWidth > 0),
            ),
        )
        .toBe(true);
      await page
        .locator(".tf-app img")
        .evaluateAll((images) =>
          Promise.all(images.map((img) => img.decode())),
        );
      await page.screenshot({
        path: `${out}/${state}.png`,
        animations: "disabled",
      });
      measurements[state] = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth > innerWidth,
        elements: Object.fromEntries(
          [
            ".tf-credit-account > .tf-task-header",
            ".tf-credit-account-summary",
            ".tf-credit-account-entry",
            ".tf-credit-account-footer",
            ".tf-store-credit-entry",
            ".sales-v2-checkout-scroll",
            ".sales-v2-channel",
            ".sales-v2-customer-record",
            ".sales-v2-checkout-line",
            ".sales-v2-source-location",
            ".sales-v2-price-row",
            ".sales-v2-payment-title",
            ".sales-v2-payment",
            ".sales-v2-payment > .sales-v2-inline-row",
            ".sales-v2-service-record-source",
            ".tf-store-credit-sheet .tf-sheet",
            ".tf-credit-chooser-source",
            ".tf-credit-chooser-available",
            ".tf-credit-chooser-amount",
            ".tf-credit-chooser-remaining",
            ".tf-credit-review-card",
            ".tf-store-credit-sheet .tf-primary",
            ".tf-credit-sheet-caption",
            ".tf-store-credit-return-link",
            ".tf-store-credit-applied-link",
          ].flatMap((s) => {
            const el = document.querySelector(s);
            return el
              ? [
                  [
                    s,
                    {
                      rect: el.getBoundingClientRect().toJSON(),
                      font: getComputedStyle(el).font,
                    },
                  ],
                ]
              : [];
          }),
        ),
      }));
      assert.equal(measurements[state].overflow, false);
      writeFileSync(
        out + "/measurements.json",
        JSON.stringify(measurements, null, 2),
      );
      captures.push({
        state,
        node: nodes[state] || null,
        url: page.url(),
        viewport: page.viewportSize(),
      });
      console.log("Captured", state);
    }
    async function reset(next) {
      await page.goto(base + "/sales/customer-account"); // Unmount previous visit before installing another source.
      await page.evaluate(() => {
        for (const k of Object.keys(localStorage))
          if (k.startsWith("threadflo:sales:")) localStorage.removeItem(k);
      });
      record = next;
      savedRecords.set(record.id, record);
    }
    async function openOriginal() {
      await page.goto(`${base}/sales?visit=${record.id}&context=return`);
      await expect(
        page.getByRole("heading", { name: "Invoice", exact: true }),
      ).toBeVisible();
    }
    async function openAccount() {
      await page.goto(
        `${base}/sales/customer-account?entity=${entity}&customer=${id(980)}&from=${original().id}`,
      );
      await expect(
        page.getByRole("heading", { name: "Customer account", exact: true }),
      ).toBeVisible();
    }
    async function openCheckout(next = target()) {
      await reset(next);
      await page.goto(`${base}/sales?visit=${record.id}&checkout=1`);
      await expect(
        page.getByRole("heading", { name: "Checkout", exact: true }),
      ).toBeVisible();
      await expect(page.locator(".tf-store-credit-entry")).toBeVisible();
    }
    await openOriginal();
    await expect(page.locator(".sales-v2-invoice-actions")).toHaveCount(0);
    await shot("SC01");
    await page.getByRole("link", { name: "Return goods" }).click();
    await expect(
      page.getByRole("button", { name: /Add to return/ }),
    ).toBeVisible();
    await shot("SC02");
    await page.getByRole("button", { name: /Add to return/ }).click();
    await expect(
      page.getByRole("group", {
        name: "Condition · Cotton kurta",
        exact: true,
      }),
    ).toBeVisible();
    await shot("SC03");
    await reset(original());
    await openOriginal();
    await expect(page.locator(".tf-store-credit-return-link")).toBeVisible();
    await shot("SC08");
    await page.locator(".tf-store-credit-return-link").click();
    await expect(page.locator(".tf-credit-account-summary strong")).toHaveText(
      "₹1,050",
    );
    await shot("SC09");
    await openCheckout();
    await expect(
      page.locator(".tf-review-value").filter({ hasText: "To collect" }).getByText("₹1,950", { exact: true }),
    ).toBeVisible();
    assert.equal(record.document.payments.length, 0);
    await shot("SC10");
    await page.locator(".tf-store-credit-entry").click();
    await expect(
      page.getByRole("dialog", { name: "Use store credit" }),
    ).toBeVisible();
    await shot("SC11");
    await page
      .getByLabel("Store credit amount", { exact: true })
      .fill("1050.001");
    await expect(
      page.getByRole("button", { name: "Apply to checkout", exact: true }),
    ).toBeDisabled();
    await page.getByLabel("Store credit amount", { exact: true }).fill("1051");
    await expect(
      page.getByRole("button", { name: "Apply to checkout", exact: true }),
    ).toBeDisabled();
    await page.getByLabel("Store credit amount", { exact: true }).fill("1050");
    await page
      .getByRole("button", { name: "Apply to checkout", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: "UPI", exact: true }).click();
    await expect(
      page.getByRole("button", { name: /UPI received.*₹900/ }),
    ).toBeVisible();
    await shot("SC12");
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Review invoice" }),
    ).toBeVisible();
    await shot("SC13");
    assert.equal(
      posts.filter((b) => b.action === "confirm").length,
      0,
      "Selection and review cannot consume credit",
    );
    await page
      .getByRole("button", { name: "Finalize invoice", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Sales invoice", level: 1, exact: true }),
    ).toBeVisible();
    await expect(page.locator(".tf-store-credit-applied-link")).toBeVisible();
    await shot("SC14");
    await expect(page.locator(".sales-v2-invoice-actions")).toHaveCount(0);
    assert.equal(posts.filter((b) => b.action === "confirm").length, 1);
    await page.locator(".tf-store-credit-applied-link").click();
    await expect(page.locator(".tf-credit-account-summary strong")).toHaveText(
      "₹0",
    );
    await shot("SC15");
    used = false;
    await openCheckout();
    await page.locator(".tf-store-credit-entry").click();
    used = true;
    await page
      .getByRole("button", { name: "Apply to checkout", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Checkout" }),
    ).toBeVisible();
    await expect(
      page.getByText("The credit has already been used on SI-1140.", {
        exact: true,
      }),
    ).toBeVisible();
    await shot("SC16");
    await page
      .getByRole("button", { name: "Update payment", exact: true })
      .click();
    assert.deepEqual(record.document.credits, []);
    used = false;
    held = true;
    await reset(original(true));
    await openOriginal();
    await expect(page.locator(".tf-store-credit-return-link")).toContainText(
      "QC hold",
    );
    await shot("SC21");
    held = false;
    await openCheckout(target(true, false, 26000));
    await page.getByRole("button", { name: "UPI", exact: true }).click();
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Review invoice" }),
    ).toBeVisible();
    await shot("SC22");
    await page
      .getByRole("button", { name: "Finalize invoice", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Sales invoice", level: 1, exact: true }),
    ).toBeVisible();
    await expect(page.locator(".tf-store-credit-applied-link")).toHaveCount(0);
    const issuedPaper = page.locator(".invoice-receipt-body article");
    await expect(issuedPaper).toContainText("Festive kurta");
    await expect(issuedPaper).toContainText("Received · UPI");
    await expect(issuedPaper).toContainText("₹1,950");
    await expect(issuedPaper).not.toContainText("Credit applied");
    await shot("SC23");
    await expect(page.locator(".sales-v2-invoice-actions")).toHaveCount(0);
    assert.equal(posts.filter((p) => p.action === "confirm").length, 2);
    assert.equal(
      accountPacket(null, used).available,
      1050,
      "Issuing without selecting credit leaves its genuine balance unchanged",
    );
    // Existing actual receipts are never auto-reduced by a later credit selection.
    const prepaid = target();
    prepaid.document.payments = [{ id: id(25010), mode: "UPI", amount: 1950 }];
    await openCheckout(prepaid);
    await page.locator(".tf-store-credit-entry").click();
    await page
      .getByRole("button", { name: "Apply to checkout", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Review invoice", exact: true }),
    ).toBeDisabled();
    await shot("payment-received-preserved");
    await expect(
      page.locator(".sales-v2-checkout").getByRole("alert"),
    ).toContainText(
      "Credit has not changed the money you recorded as received.",
    );
    await expect.poll(() => record.document.credits?.length).toBe(1);
    assert.equal(record.document.payments[0].amount, 1950);
    // Account loading, recovery, scope rejection and genuine legacy balances.
    historyMode = "loading";
    await openAccount();
    await expect(
      page.getByText("Opening the original customer account…", { exact: true }),
    ).toBeVisible();
    await shot("account-loading");
    historyMode = "ok";
    historyWait.splice(0).forEach((resolve) => resolve());
    await expect(page.locator(".tf-credit-account-summary strong")).toHaveText(
      "₹1,050",
    );
    historyMode = "error";
    await openAccount();
    await expect(
      page.locator(".tf-credit-account").getByRole("alert"),
    ).toBeVisible();
    await shot("account-error");
    historyMode = "ok";
    await page
      .getByRole("button", { name: "Reload customer credit", exact: true })
      .click();
    await expect(page.locator(".tf-credit-account-summary strong")).toHaveText(
      "₹1,050",
    );
    historyMode = "scope";
    await openAccount();
    await expect(
      page.locator(".tf-credit-account").getByRole("alert"),
    ).toContainText("could not be verified");
    await expect(page.locator(".tf-credit-account-summary")).toHaveCount(0);
    await shot("account-scope-denied");
    historyMode = "legacy";
    await openAccount();
    await expect(page.locator(".tf-credit-account-summary strong")).toHaveText(
      "₹1,050",
    );
    await expect(page.locator(".tf-credit-account-entry")).toHaveCount(0);
    await shot("historical-credit-no-fake-reference");
    historyMode = "empty";
    await openAccount();
    await expect(page.locator(".tf-credit-account-summary strong")).toHaveText(
      "₹0",
    );
    await expect(
      page.getByRole("button", { name: "View issued invoice", exact: true }),
    ).toBeDisabled();
    await shot("account-empty");
    historyMode = "paging";
    await openAccount();
    await expect(page.locator(".tf-credit-account-entry")).toHaveCount(1);
    await page
      .getByRole("button", { name: "Older credit activity", exact: true })
      .click();
    await expect(page.locator(".tf-credit-account-entry")).toHaveCount(2);
    await expect(
      page.getByRole("button", { name: "Older credit activity", exact: true }),
    ).toHaveCount(0);
    await shot("account-older-source-page");
    historyMode = "scope";
    await reset(original());
    await openOriginal();
    await expect(page.locator(".tf-store-credit-return-link")).toHaveCount(0);
    await expect(page.locator(".tf-return-source-card")).toContainText(
      "Store credit recorded",
    );
    await expect(
      page.getByText(
        "Store credit history could not be verified. No source, balance or document number is inferred.",
        { exact: true },
      ),
    ).toBeVisible();
    await shot("source-credit-scope-rejected-original-retained");
    historyMode = "ok";
    creditMode = "malformed";
    await reset(target());
    await page.goto(`${base}/sales?visit=${record.id}&checkout=1`);
    await expect(page.locator(".tf-credit-notice")).toContainText(
      "Customer credit could not be verified. No credit has been applied.",
    );
    await shot("credit-invalid-response");
    creditMode = "ok";
    await page
      .getByRole("button", { name: "Retry credit check", exact: true })
      .click();
    await expect(page.locator(".tf-store-credit-entry")).toBeVisible();
    await page.locator(".tf-store-credit-entry").click();
    creditMode = "error";
    await page
      .getByRole("button", { name: "Apply to checkout", exact: true })
      .click();
    await expect(
      page
        .getByRole("dialog", { name: "Use store credit", exact: true })
        .getByRole("alert"),
    ).toContainText("unavailable");
    await shot("credit-chooser-current-read-error");
    await page
      .getByRole("dialog", { name: "Use store credit", exact: true })
      .getByRole("button", { name: "Close", exact: true })
      .click();
    creditMode = "ok";
    await page
      .getByRole("button", { name: "Retry credit check", exact: true })
      .click();
    await expect(page.locator(".tf-store-credit-entry")).toBeVisible();
    creditMode = "loading";
    await reset(target());
    await page.goto(`${base}/sales?visit=${record.id}&checkout=1`);
    await expect(
      page.getByText("Checking customer credit…", { exact: true }),
    ).toBeVisible();
    await shot("credit-loading");
    creditMode = "ok";
    grantWait.splice(0).forEach((resolve) => resolve());
    await expect(page.locator(".tf-store-credit-entry")).toBeVisible();
    await page.locator(".tf-store-credit-entry").click();
    await page
      .getByRole("button", { name: "Apply to checkout", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: "UPI", exact: true }).click();
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    creditMode = "error";
    await page
      .getByRole("button", { name: "Finalize invoice", exact: true })
      .click();
    await expect(
      page
        .getByRole("dialog", { name: "Review invoice", exact: true })
        .getByRole("alert"),
    ).toContainText("unavailable");
    await shot("credit-review-current-read-error");
    creditMode = "ok";
    used = true;
    await page
      .getByRole("button", { name: "Finalize invoice", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", {
        name: "Checkout",
        exact: true,
      }),
    ).toBeVisible();
    await shot("credit-spent-before-issue");
    assert.equal(
      posts.filter((p) => p.action === "confirm").length,
      2,
      "Fresh credit preflight must stop an already-spent grant before a second issue command",
    );
    used = false;
    const parked = target();
    parked.document.payments = [{ id: id(25020), mode: "UPI", amount: 900 }];
    parked.document.credits = [
      { id: grants().credits[0].id, kind: "return", amount: 1050 },
    ];
    await openCheckout(parked);
    const parkedId = parked.id;
    await openAccount();
    await page
      .getByRole("button", { name: "Review next sale", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Start a new sale?", exact: true }),
    ).toBeVisible();
    await shot("next-sale-preserves-current-guard");
    await page
      .getByRole("button", { name: "Keep current sale", exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp("visit=" + parkedId));
    await openAccount();
    await page
      .getByRole("button", { name: "Review next sale", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Save draft & start new sale", exact: true })
      .click();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("visit"))
      .not.toBe(parkedId);
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const visit = new URL(location.href).searchParams.get("visit"),
            key = `threadflo:sales:v3:demo-palki-2026:u-owner:75000000-0000-4000-8000-000000000001:${visit}`;
          try {
            const draft = JSON.parse(localStorage.getItem(key) || "null");
            return draft?.document?.h?.party;
          } catch {
            return null;
          }
        }),
      )
      .toBe(id(980));
    assert.equal(
      savedRecords.get(parkedId).document.document.h.draft_state,
      "parked",
    );
    assert.equal(savedRecords.get(parkedId).document.document.lines.length, 1);
    assert.deepEqual(
      savedRecords
        .get(parkedId)
        .document.payments.map(({ mode, amount }) => ({ mode, amount })),
      [{ mode: "UPI", amount: 900 }],
    );
    assert.deepEqual(
      savedRecords.get(parkedId).document.credits,
      parked.document.credits,
    );
    await shot("next-sale-empty-customer-no-receipt");
    const nextDraft = await page.evaluate(() => {
      const visit = new URL(location.href).searchParams.get("visit");
      return JSON.parse(
        localStorage.getItem(
          `threadflo:sales:v3:demo-palki-2026:u-owner:75000000-0000-4000-8000-000000000001:${visit}`,
        ),
      );
    });
    assert.deepEqual(nextDraft.document.lines, []);
    assert.deepEqual(nextDraft.payments, []);
    assert.equal(nextDraft.credits?.length || 0, 0);
    assert.equal(
      JSON.parse(nextDraft.document.h.customer_contact_permission).allowed,
      false,
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(consoleErrors, []);
    writeFileSync(
      out + "/measurements.json",
      JSON.stringify(measurements, null, 2),
    );
    writeFileSync(
      out + "/evidence.json",
      JSON.stringify(
        {
          captures,
          posts: posts.map((p) => ({ action: p.action, id: p.id })),
          pageErrors: errors,
          consoleErrors,
          assertions: [
            "all15 remaining native SC states on actual operational routes",
            "8 core SC states covered by minimal-return suite",
            "strict scoped original SC/SR/SI links",
            "no command before explicit issue",
            "exact grant and actual UPI900 issue request",
            "no-credit issue sends actual UPI1950 and preserves available credit",
            "chooser and review expose failed current credit reads without a command",
            "explicit next-sale continuation parks exact prior lines, receipts and credit allocations",
            "pre-recorded UPI1950 remains unchanged after credit selection",
            "spent credit blocks issue and preserves checkout",
            "loading/error/reload/cross-scope/historic no-fake-number",
            "all local icons decoded before capture",
            "no horizontal overflow",
          ],
        },
        null,
        2,
      ),
    );
    console.log(
      JSON.stringify({
        passed: captures.length,
        native: captures.filter((c) => c.node).length,
        errors,
        commands: posts.filter((p) => p.action !== "save").length,
      }),
    );
    await context.close();
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
