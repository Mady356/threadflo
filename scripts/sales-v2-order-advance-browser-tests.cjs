/* Actual I32 route, fictional source responses. Browser plugin not available;
 * installed Playwright/Chrome. Native PG chronology is a separate test. */
const { chromium, expect: baseExpect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
const {
    id,
    entity,
    initialStore,
    locations,
  } = require("./fixtures/design-fidelity.cjs"),
  { fulfilmentFixture } = require("./fixtures/sales-fulfilment-v2.cjs");
const expect = baseExpect.configure({ timeout: 30000 }),
  base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = "/private/tmp/threadflo-sales-v2-qa/order-advance";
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
      posts = [];
    let fixture = fulfilmentFixture("complete"),
      mode = "normal",
      held = null;
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error("UI runtime:", e.stack || e.message);
    });
    const received = {
        id: id(2600),
        kind: "received",
        amount: 3000,
        recordedAt: "2026-11-03T10:00:00Z",
        date: "2026-11-03",
        method: "UPI",
        reference: "",
        visitId: null,
      invoiceOrdinal:0,
        remainingAfter: 3000,
        balanceExact: true,
        quantities: {},
        ready: 0,
        custom: 0,
      },
      applied = (n, amount, remaining) => ({
        id: id(2600 + n),
        kind: "applied",
        amount,
        recordedAt: `2026-11-${n === 1 ? "10" : "11"}T10:00:00Z`,
        date: `2026-11-${n === 1 ? "10" : "11"}`,
        method: null,
        reference: `SI-010${n}`,
        visitId: id(2410 + n),
      invoiceOrdinal:n,
        remainingAfter: remaining,
        balanceExact: true,
        quantities: { pcs: n === 1 ? 3 : 2 },
        ready: n === 1 ? 3 : 0,
        custom: n === 1 ? 0 : 2,
      });
    let ledger = {
      version: 1,
      fulfilmentRevision: fixture.state.revision,
      order: fixture.state.order,
      received: 3000,
      applied: 3000,
      remaining: 0,
      snapshot: "a".repeat(32),
      events: [received, applied(1, 2000, 1000), applied(2, 1000, 0)],
      next: null,
    };
    await page.route("**/*", async (route) => {
      const req = route.request(),
        u = new URL(req.url());
      if (u.origin !== base) return route.abort();
      if (!u.pathname.startsWith("/api/")) return route.continue();
      if (u.pathname === "/api/workspace/bootstrap")
        return route.fulfill({
          json: {
            user: { id: "u-owner", role: "owner" },
            business: initialStore.businessGroup,
            entities: initialStore.companyEntities,
            locations,
            activeEntityId: entity,
          },
        });
      if (u.pathname === "/api/sales/fulfilment") {
        if (req.method() === "GET") {
          if (u.searchParams.get("view") === "advance") {
            if (held) await held;
            if (mode === "unavailable")
              return route.fulfill({
                status: 503,
                json: { error: "Fictional original ledger unavailable" },
              });
            if (mode === "malformed")
              return route.fulfill({ json: { ...ledger, remaining: -1 } });
            if (mode === "paging" || mode === "changed") {
              const offset = Number(u.searchParams.get("offset") || 0);
              return route.fulfill({
                json: {
                  ...ledger,
                  received: 43,
                  applied: 0,
                  remaining: 43,
                  snapshot:
                    mode === "changed" && offset
                      ? "b".repeat(32)
                      : "a".repeat(32),
                  events: Array.from({ length: offset ? 3 : 40 }, (_, n) => ({
                    ...received,
                    id: id(2700 + offset + n),
                    amount: 1,
                    remainingAfter: offset + n + 1,
                    recordedAt: `2026-11-23T10:00:${String(offset + n).padStart(2, "0")}Z`,
                  })),
                  next: offset ? null : 40,
                },
              });
            }
            return route.fulfill({ json: ledger });
          }
          return route.fulfill({ json: fixture.state });
        }
        const b = req.postDataJSON();
        posts.push(b);
        assert.equal(b.request.action, "advance");
        assert.equal(b.request.received, true);
        assert.equal(b.request.reference, "");
        fixture.state.revision++;
        ledger = {
          ...ledger,
          fulfilmentRevision: fixture.state.revision,
          received: ledger.received + b.request.amount,
          remaining: ledger.remaining + b.request.amount,
          snapshot: "b".repeat(32),
          events: [
            ...ledger.events,
            {
              ...received,
              id: b.operation,
              amount: b.request.amount,
              remainingAfter: ledger.remaining + b.request.amount,
              recordedAt: "2026-11-24T10:00:00Z",
              date: b.request.date,
              method: b.request.method,
            },
          ],
        };
        return route.fulfill({ json: fixture.state });
      }
      assert.equal(req.method(), "GET", `Unexpected mutation ${u.pathname}`);
      return route.fulfill({ json: {} });
    });
    const url = () =>
        `${base}/sales/orders/fulfilment?id=${fixture.state.order.id}&entity=${entity}&view=advance`,
      screen = page.locator(".sales-v2-order-advance");
    async function open() {
      await page.goto(url());
      await expect(
        page.getByRole("heading", { name: "Order advance", exact: true }),
      ).toBeVisible();
    }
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
        assert.equal(
          (await screen.locator(">header").boundingBox()).height,
          74,
        );
        assert.equal(
          (await screen.locator(">footer").boundingBox()).height,
          123,
        );
        assert.equal(
          (await screen.locator(">footer").boundingBox()).y,
          page.viewportSize().height - 123,
        );
        for (const e of await screen
          .locator(".sales-v2-order-invoice-event")
          .all())
          assert.equal((await e.boundingBox()).height, 83);
        assert.equal(
          await screen
            .locator(".sales-v2-order-invoices-summary>strong")
            .evaluate((e) => getComputedStyle(e).fontSize),
          "23px",
        );
      }
      await page.screenshot({
        path: `${out}/${name}.png`,
        animations: "disabled",
      });
      captures.push(name);
    }
    await open();
    await expect(screen.locator(".sales-v2-order-invoice-event")).toHaveCount(
      3,
    );
    await expect(
      screen.locator(".sales-v2-order-invoice-event").nth(1),
    ).toContainText("Remaining available · ₹1,000");
    await expect(
      screen.getByRole("button", { name: "Record advance actually received" }),
    ).toHaveCount(0);
    await shot("I32-native-3000-applied-once-390");
    assert.equal(posts.length, 0);
    await expect(
      screen.getByRole("link", { name: /Applied to SI-0101/ }),
    ).toHaveAttribute("href", "/sales?visit=" + id(2411));
    await expect(
      screen.getByRole("link", { name: "View linked invoices", exact: true }),
    ).toHaveAttribute("href", /view=progress/);
    mode = "unavailable";
    await open();
    await expect(screen.getByRole("alert")).toContainText(
      "original ledger unavailable",
    );
    await expect(
      screen.locator(".sales-v2-order-invoices-summary"),
    ).toHaveCount(0);
    await shot("I32-unavailable-not-zero-390", false);
    mode = "normal";
    await screen
      .getByRole("button", { name: "Reload original advance ledger" })
      .click();
    await expect(screen.locator(".sales-v2-order-invoice-event")).toHaveCount(
      3,
    );
    mode = "malformed";
    await open();
    await expect(screen.getByRole("alert")).toContainText(
      "could not be verified",
    );
    await shot("I32-malformed-source-390", false);
    mode = "normal";
    let release;
    held = new Promise((resolve) => (release = resolve));
    await open();
    await expect(screen.getByRole("status")).toContainText(
      "Opening original advance ledger",
    );
    await shot("I32-loading-390", false);
    held = null;
    release();
    await expect(screen.locator(".sales-v2-order-invoice-event")).toHaveCount(
      3,
    );
    mode = "paging";
    await open();
    await expect(screen.locator(".sales-v2-order-invoice-event")).toHaveCount(
      40,
    );
    await screen
      .getByRole("button", { name: "Show more advance events" })
      .click();
    await expect(screen.locator(".sales-v2-order-invoice-event")).toHaveCount(
      43,
    );
    await shot("I32-paged-source-history-390", false);
    mode = "changed";
    await open();
    await expect(screen.locator(".sales-v2-order-invoice-event")).toHaveCount(
      40,
    );
    await screen
      .getByRole("button", { name: "Show more advance events" })
      .click();
    await expect(screen.getByRole("alert")).toContainText(
      "changed while loading",
    );
    await expect(screen.locator(".sales-v2-order-invoice-event")).toHaveCount(
      40,
    );
    await shot("I32-concurrent-page-preserved-390", false);
    mode = "normal";
    ledger = {
      ...ledger,
      received: 0,
      applied: 0,
      remaining: 0,
      events: [],
      order: fixture.state.order,
    };
    await open();
    await expect(
      screen.getByText("No advance receipts recorded for this order."),
    ).toBeVisible();
    await shot("I32-empty-source-390");
    assert.equal(posts.length, 0);
    fixture = fulfilmentFixture();
    ledger.order = fixture.state.order;
    await open();
    await screen
      .getByRole("button", { name: "Record advance actually received" })
      .click();
    await page.getByLabel("Advance received", { exact: true }).fill("25.50");
    await expect(
      page.getByRole("button", { name: "Confirm advance receipt" }),
    ).toBeDisabled();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    assert.equal(posts.length, 0);
    await screen
      .getByRole("button", { name: "Record advance actually received" })
      .click();
    await page
      .getByLabel("I confirm this money was actually received.")
      .check();
    await page.getByRole("button", { name: "Confirm advance receipt" }).click();
    await expect.poll(() => posts.length).toBe(1);
    await expect(
      screen.locator(".sales-v2-order-invoices-summary"),
    ).toContainText("₹25.5");
    assert.equal(posts[0].request.amount, 25.5);
    assert.equal(posts[0].request.method, "UPI");
    await shot("I32-explicit-actual-receipt-no-reference-390", false);
    ledger.order.customer.name =
      "Fictional customer with a very long name that must wrap safely";
    await page.setViewportSize({ width: 320, height: 568 });
    await open();
    await expect(
      screen.locator(".sales-v2-order-invoices-summary"),
    ).toBeVisible();
    await shot("I32-short-long-customer-320", false);
    assert.deepEqual(errors, []);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          captures,
          posts: posts.length,
          errors,
          source: "fictional HTTP; actual operational route",
          browser: "Browser plugin unavailable; installed Playwright/Chrome",
        },
        null,
        2,
      ),
    );
    console.log(
      `PASS I32: ${captures.length} captures; native74/83/123 and23px Manrope amount, chronological original balances, loading/empty/unavailable/malformed/paged/concurrent-snapshot/short-long states, original SI navigation, cancelled receipt edits no writes, one explicit actual25.50 receipt with optional blank reference, zero runtime errors. Fictional HTTP is not persistence proof.`,
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
