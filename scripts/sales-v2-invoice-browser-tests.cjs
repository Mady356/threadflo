/* Actual issued route with fictional HTTP sources. SQL/API money and replay
 * persistence are tested separately; this suite never claims mocked writes as DB evidence.
 * Browser plugin not available; regular Playwright and installed Chrome. */
const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync } = require("node:fs");
const {
  id,
  entity,
  location,
  initialStore,
  locations,
} = require("./fixtures/design-fidelity.cjs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const out = "/private/tmp/threadflo-sales-v2-qa/invoices";
mkdirSync(out, { recursive: true });
const now = "2026-11-20T10:00:00Z";
const { saleTax } = require("tsx/cjs/api").require(
  "../lib/tax/sales.ts",
  __filename,
);
const profile = {
  id: id(1700),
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
  reference: "Fictional review",
  evidence: "Mocked HTTP test only",
};
const line = (n, name, qty, rate) => ({
  id: id(n),
  pid: initialStore.products[0].id,
  name,
  code: `CK-F${n}`,
  qty,
  rate,
  unit: "pcs",
  variant: "Navy / M",
  gst: 5,
  tax_profile: JSON.stringify(profile),
});
function record(n, wholesale) {
  const visitId = id(n),
    lines = wholesale
      ? [
          line(n + 1, "Cotton kurta", 20, 1000),
          line(n + 2, "Kids shirt", 20, 630),
        ]
      : [line(n + 1, "Cotton kurta", 2, 1050)];
  const h = {
    company_entity_id: entity,
    godown: location,
    date: "2026-11-20",
    due_date: "2026-11-30",
    sale_type: wholesale ? "Wholesale" : "Retail",
    customer_name: wholesale ? "Meera Textiles" : "Aditi Sharma",
    mobile: wholesale ? "0000007788" : "0000001234",
    party: id(980),
    discount_ch: wholesale ? 600 : 0,
    tax_inclusive: true,
    supply_mode: "pickup",
    seller_gstin: "27AAACF1234A1Z3",
    issued_invoice_number: wholesale ? "SI-2056" : "SI-1125",
  };
  const document = { id: visitId, form: "si", h, lines, conf: {}, history: [] };
  const tax = saleTax(document);
  assert.deepEqual(tax.issues, []);
  assert(tax.snapshot);
  document.taxSnapshot = tax.snapshot;
  return {
    id: visitId,
    company_entity_id: entity,
    customer_id: id(980),
    status: "confirmed",
    revision: 2,
    sale_id: id(n + 5),
    invoice_number: h.issued_invoice_number,
    total: wholesale ? 32000 : 2100,
    paid: wholesale ? 12000 : 2100,
    returned: 0,
    balance_due: wholesale ? 20000 : 0,
    created_at: now,
    updated_at: now,
    fulfilled: true,
    document: {
      id: visitId,
      revision: 2,
      status: "confirmed",
      createdAt: now,
      updatedAt: now,
      operator: "u-owner",
      document,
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
      view: "bill",
      scroll: 0,
      payments: [],
      noPurchaseReason: "",
    },
    lines: lines.map((row) => ({
      id: row.id,
      snapshot: row,
      quantity: row.qty,
      handed: row.qty,
      returned: 0,
      total: tax.snapshot.lines.find((item) => item.id === row.id).amount / 100,
      task_id: null,
      readiness: "Ready",
    })),
    receipts: wholesale
      ? [
          {
            id: id(n + 6),
            event_id: id(n + 7),
            mode: "UPI",
            amount: 10000,
            status: "staff_recorded",
            created_at: now,
          },
          {
            id: id(n + 8),
            event_id: id(n + 7),
            mode: "Bank transfer",
            amount: 2000,
            status: "staff_recorded",
            created_at: now,
          },
        ]
      : [
          {
            id: id(n + 6),
            mode: "UPI",
            amount: 2100,
            status: "staff_recorded",
            created_at: now,
          },
        ],
    events: [],
  };
}
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const store = structuredClone(initialStore),
      records = new Map(),
      wholesale = record(1400, true),
      retail = record(1500, false);
    records.set(wholesale.id, wholesale);
    records.set(retail.id, retail);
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
            name: "Fictional operator",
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
      consoleErrors = [],
      writes = [],
      measurements = {};
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (
        m.type() === "error" &&
        !/Failed to load resource: the server responded with a status of 503/.test(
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
      if (req.method() !== "GET") {
        writes.push({ url: url.pathname, body: req.postDataJSON() });
        return route.fulfill({
          status: 503,
          json: { error: "Fictional interrupted receipt response" },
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
      if (url.pathname === "/api/sales/visits") {
        const r = records.get(url.searchParams.get("id"));
        return route.fulfill({
          status: r ? 200 : 404,
          json: r || { error: "Not found" },
        });
      }
      if (url.pathname === "/api/sales/credits")
        return route.fulfill({ json: { version: 1, credits: [] } });
      if (url.pathname === "/api/sales/customers")
        return route.fulfill({ json: { customers: [], next: null } });
      if (url.pathname.startsWith("/api/erp/"))
        return route.fulfill({ json: { configured: false, items: [] } });
      return route.fulfill({ json: {} });
    });
    async function shot(name) {
      await page.evaluate(() => document.fonts.ready);
      await page
        .locator(".tf-app img")
        .evaluateAll((images) =>
          Promise.all(images.map((img) => img.decode())),
        );
      await page.screenshot({
        path: `${out}/${name}.png`,
        animations: "disabled",
      });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      measurements[name] = await page.evaluate(() =>
        Object.fromEntries(
          [
            ".tf-task-header",
            ".sv-bill-scroll",
            ".sales-v2-service-record-heading",
            ".sales-v2-invoice-balance",
            ".sales-v2-service-record-items",
            ".sales-v2-receipt-event",
            ".sales-v2-service-record-footer",
            ".tf-back img",
          ].flatMap((s) => {
            const e = document.querySelector(s);
            if (!e) return [];
            const b = e.getBoundingClientRect();
            return [
              [
                s,
                {
                  x: b.x,
                  y: b.y,
                  width: b.width,
                  height: b.height,
                  font: getComputedStyle(e).font,
                },
              ],
            ];
          }),
        ),
      );
    }
    await page.goto(`${base}/sales/record-sale?visit=${wholesale.id}`);
    await expect(
      page.getByRole("region", { name: "Issued invoice", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Partially paid", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("−₹600 bill discount", { exact: true }),
    ).toBeVisible();
    assert.equal(
      await page.locator(".sales-v2-receipt-event").count(),
      1,
      "Split methods form one persisted event",
    );
    await shot("wholesale-issued-390");
    assert.equal(
      await page.locator(".tf-tabbar:visible").count(),
      0,
      "Task footer is not overlapped by module navigation",
    );
    const asset = await page.locator(".tf-back img").evaluate((img) => ({
      w: img.naturalWidth,
      h: img.naturalHeight,
      width: img.getBoundingClientRect().width,
      height: img.getBoundingClientRect().height,
      src: img.getAttribute("src"),
    }));
    assert.equal(asset.src, "/approved/icons/invoice-wholesale-back.svg");
    assert.equal(asset.w, 22);
    assert.equal(asset.width, 22);
    assert.equal(asset.height, 22);
    await page
      .getByRole("button", { name: "View payment history ›", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Payment history",
        exact: true,
        level: 1,
      }),
    ).toBeVisible();
    await expect(
      page.getByText("Partially paid · 1 receipt event", { exact: true }),
    ).toBeVisible();
    await shot("payment-history-390");
    await page
      .getByRole("button", { name: "Back to invoice", exact: true })
      .click();
    await page.getByRole("button", { name: "Share ›", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Preview invoice ›", exact: true }),
    ).toHaveAttribute("href", `/print/sales-visit/${wholesale.id}`);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Details ›", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Tax details", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    assert.equal(
      writes.length,
      0,
      "Open, details, history and Share never post money/stock/invoice",
    );
    await page
      .getByRole("button", { name: "Record payment", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Record payment", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    assert.equal(
      writes.length,
      0,
      "Opening a payment draft does not attest or post a receipt",
    );
    const adjusted = structuredClone(wholesale);
    adjusted.adjusted = 100;
    adjusted.balance_due = 19900;
    adjusted.amountCorrections = [
      {
        id: id(1600),
        reference: "ADJ-2056",
        amount: 100,
        date: "2026-11-21",
        reason: "Fictional corrected price",
        settlement: "Balance reduced",
      },
    ];
    records.set(adjusted.id, adjusted);
    await page.reload();
    await expect(
      page.getByText("₹19,900 due · 30 Nov 2026", { exact: true }),
    ).toBeVisible();
    await expect(
      page
        .locator(".sales-v2-invoice-balance")
        .getByText("₹12,000", { exact: true }),
    ).toBeVisible();
    await shot("wholesale-adjusted-390");
    const withAdvance = structuredClone(adjusted);
    withAdvance.paid = 15000;
    withAdvance.balance_due = 16900;
    withAdvance.receipts.push({
      id: id(1601),
      mode: "Advance applied",
      amount: 3000,
      status: "allocated",
      created_at: now,
    });
    records.set(withAdvance.id, withAdvance);
    await page.reload();
    await expect(
      page.getByText("Applied · Advance applied", { exact: true }),
    ).toBeAttached();
    await expect(
      page
        .locator(".sales-v2-invoice-balance")
        .getByText("₹12,000", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("₹16,900 due · 30 Nov 2026", { exact: true }),
    ).toBeVisible();
    const onCredit = structuredClone(wholesale);
    onCredit.paid = 0;
    onCredit.balance_due = 32000;
    onCredit.receipts = [];
    onCredit.document.document.h.customer_name =
      "Fictional wholesale customer with a long business name for narrow-screen wrapping";
    records.set(onCredit.id, onCredit);
    await page.reload();
    await expect(page.getByText("Unpaid", { exact: true })).toBeVisible();
    await expect(
      page.getByText("No payment received yet.", { exact: true }),
    ).toBeVisible();
    await page.setViewportSize({ width: 320, height: 720 });
    await shot("wholesale-credit-long-name-320");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/sales/record-sale?visit=${retail.id}`);
    await expect(
      page.getByText("Received · UPI", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Paid", { exact: true })).toBeVisible();
    await shot("retail-issued-390");
    await page.getByText("Invoice actions", { exact: true }).click();
    await expect(
      page.getByRole("link", { name: "Return goods ›", exact: true }),
    ).toHaveAttribute("href", `/sales/sales-returns?visit=${retail.id}`);
    await expect(
      page.getByRole("link", { name: "Correct amount ›", exact: true }),
    ).toHaveAttribute("href", `/sales/corrections?visit=${retail.id}`);
    await page.getByText("Invoice actions", { exact: true }).click();
    await page.getByRole("button", { name: "Share", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    const missing = structuredClone(retail);
    missing.lines = [];
    delete missing.document.document.taxSnapshot;
    records.set(missing.id, missing);
    await page.reload();
    await expect(page.locator(".sales-v2-service-record-line b")).toHaveText(
      "—",
    );
    await page.setViewportSize({ width: 320, height: 720 });
    await shot("retail-missing-original-320");
    assert.equal(writes.length, 0);
    assert.deepEqual(errors, []);
    assert.deepEqual(consoleErrors, []);
    writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          scope: "Fictional HTTP contract UI; not DB persistence",
          viewport: ["390x844", "320x720"],
          errors,
          consoleErrors,
          writes,
          measurements,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS issued retail/wholesale native layouts, immutable amount source, real split receipt grouping, credit/advance separate from cash, corrected due, share/history/details/payment draft no writes, original missing amount stays unknown, native assets, narrow viewport.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
