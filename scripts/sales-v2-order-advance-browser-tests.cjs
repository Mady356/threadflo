/* Original receipt and linked invoice history on the current order-advance route. */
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
    const fixture = fulfilmentFixture("complete");
    let mode = "normal",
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
        invoiceOrdinal: 0,
        sourceOrderId: fixture.state.order.id,
        sourceOrderReference: fixture.state.order.reference,
        targetOrderId: null,
        targetOrderReference: null,
        payableId: null,
        payableRemaining: null,
        remainingAfter: 3000,
        quantities: {},
        ready: 0,
        custom: 0,
      },
      applied = (n, amount, remaining) => ({
        ...received,
        id: id(2600 + n),
        kind: "applied",
        amount,
        recordedAt: `2026-11-${n === 1 ? "10" : "11"}T10:00:00Z`,
        date: `2026-11-${n === 1 ? "10" : "11"}`,
        method: null,
        reference: `SI-010${n}`,
        visitId: id(2410 + n),
        invoiceOrdinal: n,
        remainingAfter: remaining,
        quantities: { pcs: n === 1 ? 3 : 2 },
        ready: n === 1 ? 3 : 0,
        custom: n === 1 ? 0 : 2,
      });
    function funding(event, remaining) {
      return {
        id: event.id,
        rootAdvanceId: event.id,
        kind: "receipt",
        amount: event.amount,
        remaining,
        method: event.method,
        reference: event.reference,
        date: event.date,
        sourceOrderId: event.sourceOrderId,
        sourceOrderReference: event.sourceOrderReference,
      };
    }
    let ledger = {
      version: 2,
      entity,
      orderId: fixture.state.order.id,
      orderRevision: fixture.state.order.revision,
      offset: 0,
      resolved: 0,
      refundDue: 0,
      refunded: 0,
      converted: 0,
      transferIn: 0,
      transferOut: 0,
      payables: [],
      funding: [funding(received, 0)],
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
      if (req.method() !== "GET") {
        posts.push({ path: u.pathname, body: req.postDataJSON() });
        return route.fulfill({
          status: 405,
          json: { error: "Read-only history fixture" },
        });
      }
      if (u.pathname === "/api/sales/fulfilment")
        return route.fulfill({ json: fixture.state });
      if (u.pathname === "/api/sales/advance-aftercare") {
        if (held) await held;
        if (mode === "unavailable")
          return route.fulfill({
            status: 503,
            json: { error: "Fictional original ledger unavailable" },
          });
        if (mode === "malformed")
          return route.fulfill({ json: { ...ledger, remaining: -1 } });
        if (["paging", "changed", "overlap"].includes(mode)) {
          const offset = Number(u.searchParams.get("offset") || 0);
          const receipts = Array.from({ length: 43 }, (_, i) => ({
            ...received,
            id: id(2700 + i),
            amount: 1,
            remainingAfter: i + 1,
            date: "2026-11-23",
            recordedAt: `2026-11-23T10:00:${String(i).padStart(2, "0")}Z`,
          }));
          const events = receipts.slice(offset, offset + 40);
          if (mode === "overlap" && offset) events[0] = receipts[offset - 1];
          return route.fulfill({
            json: {
              ...ledger,
              received: 43,
              applied: 0,
              remaining: 43,
              funding: receipts.map((e) => funding(e, 1)),
              snapshot:
                mode === "changed" && offset ? "b".repeat(32) : ledger.snapshot,
              events,
              offset,
              next: offset ? null : 40,
            },
          });
        }
        return route.fulfill({ json: ledger });
      }
      return route.fulfill({ json: {} });
    });
    const url = () =>
        `${base}/sales/orders/fulfilment?id=${fixture.state.order.id}&entity=${entity}&view=advance`,
      screen = page.locator(".tf-advance-management");
    async function open() {
      await page.goto(url(), { waitUntil: "domcontentloaded" });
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
        await expect(screen).toHaveAttribute("data-figma-node", "2959:31931");
        assert.equal(
          (await screen.locator(">header").boundingBox()).height,
          81,
        );
        const footer = await screen.locator(">footer").boundingBox();
        assert.equal(footer.y + footer.height, page.viewportSize().height);
        for (const row of await screen
          .locator(".advance-ledger-entry .tf-directory-row")
          .all())
          assert.equal((await row.boundingBox()).height, 61);
        const value = screen.locator(".advance-ledger-summary dd").first();
        await expect(value).toHaveCSS("font-size", "13px");
        await expect(value).toHaveCSS("font-weight", "400");
        await expect(
          screen.getByRole("button", { name: "Done", exact: true }),
        ).toBeVisible();
      }
      await page.screenshot({
        path: `${out}/${name}.png`,
        animations: "disabled",
      });
      captures.push(name);
    }
    await open();
    await expect(screen.locator(".advance-ledger-entry")).toHaveCount(3);
    const firstAllocation = screen.getByRole("button", {
      name: "Applied to SI-0101",
      exact: true,
    });
    await firstAllocation.click();
    await expect(screen.locator(".advance-allocation").first()).toContainText(
      "₹1,000 still available",
    );
    await firstAllocation.click();
    await expect(
      screen.getByRole("button", { name: "Record advance actually received" }),
    ).toHaveCount(0);
    await shot("I32-native-3000-applied-once-390");
    assert.equal(posts.length, 0);
    await expect(
      screen.getByRole("link", { name: /Applied to SI-0101/ }),
    ).toHaveAttribute("href", "/sales?visit=" + id(2411));
    await expect(
      screen.getByRole("link", { name: /Applied to SI-0102/ }),
    ).toHaveAttribute("href", "/sales?visit=" + id(2412));
    await expect(screen.locator(".advance-ledger-entry").first()).toContainText(
      "+₹3,000",
    );
    await expect(screen.locator(".advance-ledger-entry").nth(1)).toContainText(
      "−₹2,000",
    );
    await screen
      .getByRole("button", { name: "Applied to SI-0102", exact: true })
      .click();
    await expect(screen.locator(".advance-allocation").nth(1)).toContainText(
      "₹0 still available",
    );
    await screen.getByRole("button", { name: "Done", exact: true }).click();
    await expect(page).toHaveURL(
      new RegExp("id=" + fixture.state.order.id + ".*view=progress"),
    );
    mode = "unavailable";
    await open();
    await expect(screen.getByRole("alert")).toContainText(
      "original ledger unavailable",
    );
    await expect(screen.locator(".advance-ledger-summary")).toHaveCount(0);
    await shot("I32-unavailable-not-zero-390", false);
    mode = "normal";
    await screen
      .getByRole("button", { name: "Reload original balance" })
      .click();
    await expect(screen.locator(".advance-ledger-entry")).toHaveCount(3);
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
      "Opening original order advance",
    );
    await shot("I32-loading-390", false);
    held = null;
    release();
    await expect(screen.locator(".advance-ledger-entry")).toHaveCount(3);
    mode = "paging";
    await open();
    await expect(screen.locator(".advance-ledger-entry")).toHaveCount(40);
    await screen
      .getByRole("button", { name: "Show more advance events" })
      .click();
    await expect(screen.locator(".advance-ledger-entry")).toHaveCount(43);
    await shot("I32-paged-source-history-390", false);
    mode = "changed";
    await open();
    await expect(screen.locator(".advance-ledger-entry")).toHaveCount(40);
    await screen
      .getByRole("button", { name: "Show more advance events" })
      .click();
    await expect(screen.getByRole("alert")).toContainText(
      "Advance history changed",
    );
    await expect(screen.locator(".advance-ledger-entry")).toHaveCount(40);
    await shot("I32-concurrent-page-preserved-390", false);
    mode = "overlap";
    await open();
    await expect(screen.locator(".advance-ledger-entry")).toHaveCount(40);
    await screen
      .getByRole("button", { name: "Show more advance events" })
      .click();
    await expect(screen.getByRole("alert")).toContainText(
      "Advance history changed",
    );
    await expect(screen.locator(".advance-ledger-entry")).toHaveCount(40);
    mode = "normal";
    ledger = {
      ...ledger,
      received: 0,
      applied: 0,
      remaining: 0,
      funding: [],
      events: [],
    };
    await open();
    await expect(
      screen.getByText("No advance activity recorded for this order."),
    ).toBeVisible();
    await expect(
      screen.getByRole("button", { name: "Record advance actually received" }),
    ).toHaveCount(0);
    await shot("I32-empty-source-390");
    // ADV01–29 offers refund or transfer of existing funding. Dismissing it must preserve the receipt.
    ledger = {
      ...ledger,
      received: 3000,
      remaining: 3000,
      funding: [funding(received, 3000)],
      events: [received],
    };
    await open();
    await screen.getByRole("button", { name: "Manage advance" }).click();
    const chooser = page.getByRole("dialog", { name: "Manage advance" });
    await expect(
      chooser.getByRole("button", { name: /Refund advance/ }),
    ).toBeVisible();
    await expect(
      chooser.getByRole("button", { name: /Transfer advance/ }),
    ).toBeVisible();
    await chooser.getByRole("button", { name: "Back", exact: true }).click();
    await expect(chooser).toHaveCount(0);
    await expect(
      screen.locator(".advance-ledger-summary dd").first(),
    ).toHaveText("₹3,000");
    await expect(screen.locator(".advance-ledger-entry")).toHaveCount(1);
    assert.deepEqual(posts, []);
    ledger.order.customer.name =
      "Fictional customer with a very long name that must wrap safely";
    await page.setViewportSize({ width: 320, height: 568 });
    await open();
    await expect(screen.locator(".advance-ledger-summary")).toBeVisible();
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
          browser: "Playwright Chromium",
        },
        null,
        2,
      ),
    );
    console.log(
      `PASS original order advance: ${captures.length} captures, chronological receipt and both linked invoices, loading, empty, error recovery, pagination, changed and overlapping pages, narrow layout, original order navigation and cancellation without writes.`,
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
