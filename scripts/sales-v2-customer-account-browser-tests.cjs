/** Actual operational account route with fictional intercepted read sources.
 * Browser plugin not available; Playwright fallback. No merchant API writes. */
const { chromium, expect: pwExpect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  fixture = require("./fixtures/design-fidelity.cjs");
const expect = pwExpect.configure({ timeout: 30000 });
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = "/private/tmp/threadflo-sales-v2-qa/customer-accounts";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
fs.mkdirSync(out, { recursive: true });
const { id, entity } = fixture,
  customer = id(8900),
  invoice = id(8901),
  sale = id(8902),
  rc1 = id(8903),
  rc2 = id(8904),
  rc3 = id(8905);
const contact = {
  id: customer,
  name: "Meera Textiles",
  phone: "987657788",
  type: "Wholesale",
  revision: 1,
  code: "",
  address: "",
  contactNote: "",
  gstin: "",
  state: "",
};
const receipt = (
  event,
  reference,
  date,
  amount,
  before,
  after,
  methods,
  initial = false,
) => ({
  event_id: event,
  reference,
  accounting_date: date,
  amount,
  due_before: before,
  due_after: after,
  actual_received_total: 32000 - after,
  created_at: date + "T10:00:00Z",
  snapshot: {
    invoice: "SI-2056",
    customer: contact.name,
    locationId: fixture.locations[0].id,
    location: "Main Godown",
    methods,
    verification: "staff_recorded",
    ...(initial ? { origin: "invoice_issue" } : {}),
  },
});
const receipts = [
  receipt(
    rc1,
    "RC-8198",
    "2026-11-20",
    12000,
    32000,
    20000,
    [
      { mode: "UPI", amount: 10000, reference: "" },
      { mode: "Bank transfer", amount: 2000, reference: "" },
    ],
    true,
  ),
  receipt(rc2, "RC-8201", "2026-11-21", 8000, 20000, 12000, [
    { mode: "Cash", amount: 8000, reference: "" },
  ]),
  receipt(rc3, "RC-8202", "2026-11-22", 12000, 12000, 0, [
    { mode: "Bank transfer", amount: 12000, reference: "UTR 7281" },
  ]),
];
function account(due = 20000) {
  const entries = [
    {
      key: "invoice:" + invoice,
      kind: "invoice",
      source_id: invoice,
      invoice_id: invoice,
      reference: "SI-2056",
      date: "2026-11-20",
      amount: 32000,
      mode: "",
      balance: due,
      due_date: null,
      status: "Issued",
      invoiceSource: { quantity: 40, units: ["pcs"], saleType: "Wholesale" },
    },
  ];
  for (const rc of receipts.slice(0, due === 20000 ? 1 : due === 12000 ? 2 : 3))
    for (const [n, method] of rc.snapshot.methods.entries())
      entries.push({
        key: `receipt:${rc.event_id}:${n}`,
        kind: "receipt",
        source_id: id(8910 + entries.length),
        invoice_id: invoice,
        reference: "SI-2056",
        date: rc.accounting_date,
        recorded_at: rc.created_at,
        amount: method.amount,
        mode: method.mode,
        balance: null,
        status: "staff_recorded",
        event_id: rc.event_id,
        collectionDocument: rc,
      });
  return {
    contact,
    summary: {
      balanceDue: due,
      originalInvoiced: 32000,
      actualCollected: 32000 - due,
      outstandingInvoices: due ? 1 : 0,
      invoices: 1,
      legacyInvoices: 0,
      spendableCredit: 0,
      returnCredit: 0,
      refundRecorded: 0,
      refundDue: 0,
      amountCorrections: 0,
      unappliedAdvance: 0,
    },
    entries,
    next: null,
    sourceProjectionVersion: 1,
    linkedSourcesAvailable: true,
    collectionDocumentsAvailable: true,
    outstandingInvoice: due ? { id: invoice, reference: "SI-2056" } : null,
    focusInvoice: { id: invoice, reference: "SI-2056" },
  };
}
function corrected(due) {
  const value = structuredClone(
    account(due === 19900 ? 20000 : due === 11900 ? 12000 : 0),
  );
  value.summary.balanceDue = due;
  value.summary.actualCollected = 31900 - due;
  value.summary.amountCorrections = 100;
  value.summary.outstandingInvoices = due ? 1 : 0;
  value.outstandingInvoice = due ? { id: invoice, reference: "SI-2056" } : null;
  value.entries[0].balance = due;
  for (const row of value.entries) {
    const rc = row.collectionDocument;
    if (!rc) continue;
    if (rc.event_id === rc2) {
      rc.due_before = 19900;
      rc.due_after = 11900;
    }
    if (rc.event_id === rc3) {
      rc.amount = 11900;
      rc.due_before = 11900;
      rc.due_after = 0;
      rc.actual_received_total = 31900;
      rc.snapshot.methods[0].amount = 11900;
      row.amount = 11900;
    }
  }
  value.amountCorrections = [
    {
      key: "adjustment:" + id(8920),
      kind: "amount_correction",
      source_id: id(8920),
      invoice_id: invoice,
      reference: "ADJ-2056",
      date: "2026-11-20",
      recorded_at: "2026-11-20T10:30:00Z",
      amount: 100,
      mode: "Balance adjustment",
      status: "Posted",
      correctionSource: {
        lines: [
          { lineId: id(8921), quantity: 20, unit: "pieces", name: "kurta" },
        ],
      },
    },
  ];
  return value;
}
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
            email: "fixture@example.invalid",
            name: "Fictional owner",
            role: "owner",
            source: "development",
          }),
        );
        localStorage.setItem(
          "satvaseekr_os_local_data_v1",
          JSON.stringify(store),
        );
      },
      { store: fixture.initialStore },
    );
    const page = await context.newPage(),
      errors = [],
      consoleErrors = [],
      captures = [],
      captureDetails = [];
    let mode = "ready",
      data = account(),
      posts = 0;
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (["error", "warning"].includes(m.type())) consoleErrors.push(m.text());
    });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (req.method() !== "GET") posts++;
      if (url.pathname === "/api/workspace/bootstrap")
        return route.fulfill({
          json: {
            user: { id: "u-owner", role: "owner" },
            business: fixture.initialStore.businessGroup,
            entities: fixture.initialStore.companyEntities,
            locations: fixture.locations,
            activeEntityId: entity,
          },
        });
      if (url.pathname === "/api/workspace/party-account") {
        if (mode === "loading") await new Promise((r) => setTimeout(r, 1800));
        if (
          mode === "error" ||
          (mode === "older-error" && url.searchParams.get("offset") !== "0")
        )
          return route.fulfill({
            status: 503,
            json: { error: "Original account temporarily unavailable" },
          });
        if (mode === "malformed")
          return route.fulfill({
            json: { ...data, contact: { ...contact, id: id(8999) } },
          });
        if (mode === "paged" && url.searchParams.get("offset") === "30")
          return route.fulfill({
            json: { ...data, next: null, entries: [data.entries[2]] },
          });
        return route.fulfill({ json: data });
      }
      return route.fulfill({ json: {} });
    });
    const path = (query = "") =>
      `${base}/more/customers/${customer}/account?${query}`;
    async function shot(name) {
      await page.evaluate(async () => {
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
        await document.fonts.ready;
        await Promise.all(
          [...document.images]
            .filter((i) => i.getBoundingClientRect().width)
            .map((i) => i.decode()),
        );
        await new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        );
      });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      );
      await page.screenshot({
        path: out + "/" + name + ".png",
        animations: "disabled",
      });
      captures.push(name);
      const state = name.match(/^([A-Z]+\d{2})(?:-|$)/)?.[1];
      const frame = state
        ? JSON.parse(
            fs.readFileSync("docs/sales-v2/figma-registry.json", "utf8"),
          )
            .sections.flatMap((section) => section.frames)
            .find(
              (candidate) =>
                !candidate.reviewerOnly &&
                candidate.name.match(/·\s*([A-Z]+\d{2})\s*·/)?.[1] === state,
            )
        : null;
      captureDetails.push({
        name,
        ...(frame ? { state, node: frame.id } : {}),
        path: out + "/" + name + ".png",
        url: page.url(),
        viewport: page.viewportSize(),
      });
    }
    async function open(query = "") {
      await page.goto(path(query));
      await expect(page.locator(".tf-customer-account-summary")).toBeVisible();
    }
    for (const [state, due, query, label] of [
      ["I20", 12000, `source=${invoice}`, "View SI-2056"],
      ["N04", 20000, `sale=${sale}&entry=sale`, "Record payment"],
      ["N06", 12000, `sale=${sale}&entry=sale`, "Record remaining payment"],
      ["N08", 0, `sale=${sale}&entry=sale`, "Continue current sale"],
      ["N17", 20000, "", "Open outstanding invoice"],
      ["N35", 20000, `sale=${sale}&entry=empty-sale`, "Continue selling"],
    ]) {
      data = account(due);
      await open(query);
      await expect(
        page
          .locator(".tf-customer-account-dock")
          .getByRole("link", { name: label, exact: true }),
      ).toBeVisible();
      await expect(page.locator(".tf-customer-account-event")).toHaveCount(
        due === 20000 ? 2 : due === 12000 ? 3 : 4,
      );
      await shot(state);
      const primary = page.locator(".tf-customer-account-dock > .tf-primary");
      assert.equal(Math.round((await primary.boundingBox()).height), 48);
      await expect(
        page.getByRole("link", { name: "Back from customer account" }),
      ).toHaveAttribute(
        "href",
        query.includes("sale=")
          ? `/sales?visit=${sale}`
          : query.includes("source=")
            ? `/sales?visit=${invoice}`
            : new RegExp(`/more/customers/${customer}`),
      );
    }
    for (const [state, due] of [
      ["T04", 19900],
      ["T39", 11900],
      ["T44", 0],
    ]) {
      data = corrected(due);
      await open(`source=${invoice}`);
      await expect(page.locator(".tf-customer-account-summary")).toContainText(
        due.toLocaleString("en-IN"),
      );
      await expect(page.locator(".tf-customer-account-summary")).toContainText(
        "₹100 adjusted",
      );
      await expect(
        page.locator(".tf-customer-account-correction-event"),
      ).toContainText("−₹100");
      await expect(
        page.locator(".tf-customer-account-dock > .tf-primary"),
      ).toHaveText(due ? "Record payment" : "View issued invoice");
      if (!due) {
        await expect(
          page.locator(".tf-customer-account-receipt-group"),
        ).toContainText("3 payment receipts");
        await expect(
          page.locator(".tf-customer-account-receipt-group"),
        ).toContainText("₹31,900");
        await expect(
          page.locator(".tf-customer-account-receipt-group").getByRole("link"),
        ).toHaveCount(3);
        await expect(
          page.locator(".tf-customer-account-receipt-group"),
        ).toContainText(/RC-8198.*RC-8201.*RC-8202/);
      } else if (due === 19900)
        await expect(
          page.locator(".tf-customer-account-correction-event"),
        ).toContainText("20 pieces · kurta");
      await shot(state);
    }
    data = { ...corrected(0), next: 30 };
    await open(`source=${invoice}`);
    await expect(
      page.locator(".tf-customer-account-receipt-group"),
    ).toHaveCount(0);
    await shot("unloaded-corrected-history-not-grouped");
    data = corrected(19900);
    delete data.amountCorrections[0].correctionSource;
    await open(`source=${invoice}`);
    await expect(
      page.locator(".tf-customer-account-correction-event"),
    ).toContainText("Original invoice unchanged");
    await expect(
      page.locator(".tf-customer-account-correction-event"),
    ).not.toContainText("20 pieces");
    await shot("legacy-correction-quantity-not-invented");
    data = account(12000);
    await open(`sale=${sale}&entry=sale`);
    await expect(
      page.getByRole("link", { name: /RC-8201 · Cash received/ }),
    ).toHaveAttribute("href", `/sales?visit=${invoice}&receipt=${rc2}`);
    const paymentURL = new URL(
      await page
        .locator(".tf-customer-account-dock > .tf-primary")
        .getAttribute("href"),
      base,
    );
    assert.equal(paymentURL.searchParams.get("visit"), invoice);
    assert.equal(paymentURL.searchParams.get("action"), "payment");
    assert.equal(
      paymentURL.searchParams.get("accountReturn"),
      `/more/customers/${customer}/account?${new URLSearchParams({ entity, sale, entry: "sale" })}`,
    );
    const invoiceURL = new URL(
      await page
        .getByRole("link", { name: /SI-2056 · Sales invoice/ })
        .getAttribute("href"),
      base,
    );
    assert.equal(invoiceURL.searchParams.get("visit"), invoice);
    assert.equal(invoiceURL.searchParams.get("action"), null);
    assert.equal(
      invoiceURL.searchParams.get("accountReturn"),
      `/more/customers/${customer}/account?${new URLSearchParams({ entity, sale, entry: "sale" })}`,
    );
    await open(`source=${invoice}`);
    const focusedInvoiceURL = new URL(
      await page
        .getByRole("link", { name: /SI-2056 · Sales invoice/ })
        .getAttribute("href"),
      base,
    );
    assert.equal(focusedInvoiceURL.searchParams.get("action"), null);
    assert.equal(
      focusedInvoiceURL.searchParams.get("accountReturn"),
      `/more/customers/${customer}/account?${new URLSearchParams({ entity, source: invoice })}`,
    );
    assert.equal(
      new URL(
        await page
          .locator(".tf-customer-account-dock > .tf-primary")
          .getAttribute("href"),
        base,
      ).searchParams.get("accountReturn"),
      focusedInvoiceURL.searchParams.get("accountReturn"),
    );
    await shot("invoice-retains-scoped-account-return");
    data = { ...account(), next: 30 };
    data.entries = [data.entries[0], data.entries[1], data.entries[2]];
    mode = "paged";
    await open();
    await page
      .getByRole("button", { name: "Load earlier transactions", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Load earlier transactions",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: /RC-8198 · Split collection/ }),
    ).toHaveCount(1);
    await shot("split-page-retained-once");
    data = { ...account(), next: 30 };
    mode = "older-error";
    await open();
    await page
      .getByRole("button", { name: "Load earlier transactions", exact: true })
      .click();
    await expect(
      page.locator(".tf-customer-account-events").getByRole("alert"),
    ).toContainText("Previously verified");
    await expect(
      page.getByRole("link", { name: /SI-2056 · Sales invoice/ }),
    ).toBeVisible();
    await shot("earlier-error-retains-history");
    mode = "error";
    await page.goto(path());
    await expect(
      page.locator(".tf-customer-account-scroll").getByRole("alert"),
    ).toContainText("Balances are not confirmed");
    await expect(page.locator(".tf-customer-account-summary")).toHaveCount(0);
    await shot("read-error-no-zero");
    mode = "ready";
    data = account();
    await page
      .getByRole("button", { name: "Retry account", exact: true })
      .click();
    await expect(page.locator(".tf-customer-account-summary")).toBeVisible();
    mode = "malformed";
    await page.reload();
    await expect(
      page.locator(".tf-customer-account-scroll").getByRole("alert"),
    ).toContainText("could not be verified");
    await shot("cross-customer-response-rejected");
    mode = "loading";
    await page.goto(path());
    await expect(
      page
        .getByRole("status", { name: "" })
        .filter({ hasText: "Loading customer account" }),
    ).toBeVisible();
    await shot("loading");
    await expect(page.locator(".tf-customer-account-summary")).toBeVisible();
    mode = "ready";
    data = {
      ...account(0),
      entries: [],
      summary: {
        ...account(0).summary,
        originalInvoiced: 0,
        actualCollected: 0,
        invoices: 0,
      },
    };
    await open();
    await expect(
      page.getByText("No recorded transactions in this branch.", {
        exact: true,
      }),
    ).toBeVisible();
    await shot("empty");
    data = account();
    data.contact = {
      ...contact,
      name: "A deliberately very long wholesale customer business name for wrapping and legible source records",
    };
    data.entries[0].reference =
      "SI-WITH-A-LONG-REFERENCE-THAT-MUST-NOT-OVERLAP";
    data.entries[0].invoiceSource.quantity = 1234;
    await open();
    await shot("long-name");
    await page.setViewportSize({ width: 320, height: 844 });
    await shot("supplemental-320");
    await page.setViewportSize({ width: 390, height: 640 });
    await shot("supplemental-short");
    assert.equal(
      posts,
      0,
      "Account navigation/reading never posts transactions",
    );
    assert.deepEqual(errors, []);
    const unexpected = consoleErrors.filter(
      (m) =>
        !/Failed to load resource: the server responded with a status of (403|503)/.test(
          m,
        ),
    );
    assert.deepEqual(unexpected, []);
    assert.match(await page.title(), /Threadflo/i);
    await expect(page.getByText("Runtime Error", { exact: true })).toHaveCount(
      0,
    );
    fs.writeFileSync(
      out + "/results.json",
      JSON.stringify(
        {
          scope:
            "Actual operational account route, fictional intercepted read sources; real database/API verified separately",
          captures,
          captureDetails,
          posts,
          pageErrors: errors,
          unexpectedConsole: unexpected,
        },
        null,
        2,
      ),
    );
    console.log(
      `PASS customer linked account ${captures.length} captures: all9 native I20/N04/N06/N08/N17/N35/T04/T39/T44, genuine split source links/one-event paging and kept-unit corrections, retained old history on failure, current-sale/source back identity, empty/loading/read-error/cross-customer/long-name/320/short; no writes or runtime/unexpected console errors.`,
    );
  } catch (error) {
    for (const ctx of browser.contexts())
      for (const page of ctx.pages()) {
        await page.screenshot({ path: out + "/failure.png" });
        console.error(await page.locator("body").innerText());
      }
    throw error;
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
