/* Browser -> real Next Sales API -> isolated native PostgreSQL. Only the
 * development workspace bootstrap/optional photo-profile reads are fixtures.
 * No financial Sales endpoint is mocked. Browser plugin is unavailable. */
const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { mkdirSync, writeFileSync } = require("node:fs");
const { Pool } = require("pg");
const { initialStore } = require("./fixtures/design-fidelity.cjs");
const { accountingToday } = require("../lib/threadflo/accounting-date.ts");
const database = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  parsed = new URL(database),
  token = process.env.THREADFLO_SALES_TEST_TOKEN;
assert(
  ["127.0.0.1", "localhost"].includes(parsed.hostname) &&
    parsed.port === (process.env.THREADFLO_SALES_TEST_PORT || "55498") &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(parsed.pathname),
);
assert(token);
const base = process.env.SALES_API_TEST_BASE || "http://localhost:3199",
  out = "/private/tmp/threadflo-sales-v2-qa/live-browser";
assert(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
mkdirSync(out, { recursive: true });
const id = (n) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  actor = id(1),
  business = id(2),
  group = id(3),
  entity = id(4),
  location = id(5),
  product = id(7);
(async () => {
  const db = new Pool({ connectionString: database });
  let browser;
  try {
    assert.equal(
      (
        await db.query(
          "select name from company_entities where id=$1 and business_group_id=$2",
          [entity, group],
        )
      ).rows[0]?.name,
      "API fixture shop",
    );
    const stock = randomUUID(),
      visitId = randomUUID(),
      lineId = randomUUID(),
      now = new Date().toISOString(),
      barcode = `FICTIONAL-LIVE-${stock}`;
    const profile = (
      await db.query(
        "select profile from item_tax_profiles where item_master_id=$1 and business_group_id=$2 order by created_at desc limit 1",
        [product, group],
      )
    ).rows[0].profile;
    await db.query(
      'insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,selling_price,metadata) values($1,$2,1,$3,$4,\'in_stock\',$5,1050,\'{"unit":"pcs","physicalIdentityVersion":1,"pieceColour":"Navy","pieceSize":"M","pieceRevision":0}\')',
      [stock, product, entity, location, barcode],
    );
    const visit = {
      id: visitId,
      revision: 0,
      status: "active",
      createdAt: now,
      updatedAt: now,
      operator: actor,
      document: {
        id: visitId,
        form: "si",
        h: {
          date: accountingToday(),
          acc_date: accountingToday(),
          company_entity_id: entity,
          godown: location,
          seller_gstin: "27AAACF1234A1Z3",
          tax_inclusive: true,
          supply_mode: "pickup",
          sale_type: "Retail",
          retail_workflow_version: 1,
          gst_reviewed: true,
          customer_name: "Walk-in",
        },
        lines: [
          {
            id: lineId,
            pid: product,
            name: "API cotton kurta",
            code: "API-CK18",
            qty: 1,
            unit: "pcs",
            rate: 1050,
            disc: 0,
            stockId: stock,
            stockBarcode: barcode,
            stockRevision: 0,
            pieceSerialized: true,
            pieceColour: "Navy",
            pieceSize: "M",
            tax_profile: JSON.stringify(profile),
            handover: "Take now",
            handoverExplicit: true,
          },
        ],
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
      payments: [],
      noPurchaseReason: "",
    };
    const headers = {
      "Content-Type": "application/json",
      "x-sales-test-token": token,
      cookie: "satvaseekr_dev_auth=1",
    };
    const savedResponse = await fetch(base + "/api/sales/visits", {
        method: "POST",
        headers,
        body: JSON.stringify({
          id: visitId,
          revision: 0,
          eventId: randomUUID(),
          action: "save",
          document: visit,
          payload: {},
        }),
      }),
      saved = await savedResponse.json();
    assert.equal(savedResponse.status, 200, JSON.stringify(saved));
    const store = structuredClone(initialStore);
    store.businessGroup = {
      // Development OS store only accepts explicitly synthetic demo workspaces.
      // Sales API still uses its real isolated actor/business/group, never this ID.
      id: "demo-palki-2026",
      name: "API fixture shop",
      is_demo: true,
    };
    store.companyEntities = [
      {
        id: entity,
        name: "API fixture shop",
        business_group_id: group,
        gstin: "27AAACF1234A1Z3",
      },
    ];
    store.locations = [
      {
        id: location,
        name: "API Godown",
        company_entity_id: entity,
        location_type: "store",
      },
    ];
    store.activeEntityId = entity;
    store.activeUserId = actor;
    store.users = [
      {
        id: actor,
        name: "Fictional API owner",
        role: "owner",
        default_company_entity_id: entity,
      },
    ];
    store.products = [
      {
        ...store.products[0],
        id: product,
        item_master_id: undefined,
        title: "API cotton kurta",
        business_product_code: "API-CK18",
        current_entity_id: entity,
        origin_entity_id: entity,
        price: 1050,
      },
    ];
    store.itemMasters = [];
    store.inventoryUnits = [
      {
        id: stock,
        product_id: product,
        company_entity_id: entity,
        location_id: location,
        barcode,
        quantity: 1,
        status: "in_stock",
        selling_price: 1050,
        metadata: { pieceColour: "Navy", pieceSize: "M", unit: "pcs" },
      },
    ];
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH,
    });
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      extraHTTPHeaders: { "x-sales-test-token": token },
      reducedMotion: "reduce",
    });
    await context.addCookies([
      { name: "satvaseekr_dev_auth", value: "1", url: base },
    ]);
    await context.addInitScript(
      ({ store, actor, business }) => {
        localStorage.setItem(
          "satvaseekr-dev-auth-user",
          JSON.stringify({
            id: actor,
            businessId: business,
            name: "Fictional API owner",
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
      { store, actor, business },
    );
    const page = await context.newPage(),
      errors = [],
      issues = [];
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", async (route) => {
      const req = route.request(),
        u = new URL(req.url());
      if (u.origin !== base) return route.abort();
      if (u.pathname === "/api/workspace/bootstrap")
        return route.fulfill({
          json: {
            user: { id: actor, role: "owner" },
            business: store.businessGroup,
            entities: store.companyEntities,
            locations: store.locations,
            activeEntityId: entity,
          },
        });
      if (u.pathname.startsWith("/api/visual-decomposition/"))
        return route.fulfill({ json: { profiles: [] } });
      // Optional external-ERP connection status is out of this local financial
      // fixture; invoice/receipt/balance/stock endpoints below stay real.
      if (u.pathname === "/api/bridge/erp/financial-status")
        return route.fulfill({ json: { configured: false, items: [] } });
      if (
        u.pathname === "/api/sales/visits" &&
        req.method() === "POST" &&
        req.postDataJSON().action === "confirm"
      ) {
        const body = req.postDataJSON();
        issues.push(body);
        const response = await route.fetch();
        assert.equal(response.status(), 200, await response.text());
        return route.abort("connectionreset");
      }
      return route.continue();
    });
    async function shot(name) {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: `${out}/${name}.png`,
        animations: "disabled",
      });
    }
    await page.goto(`${base}/sales?visit=${visitId}&checkout=1`);
    await expect(
      page.getByRole("heading", { name: "Checkout", exact: true }),
    ).toBeVisible({ timeout: 60000 });
    await shot("real-checkout-initial-390");
    await expect(
      page.getByRole("button", { name: "Review invoice", exact: true }),
    ).toBeEnabled({ timeout: 30000 });
    await shot("real-checkout-390");
    await expect(
      page.getByText("Received · ₹0", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Finalize invoice", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByText(
        /Record the actual payment, or choose an identified customer/,
      ),
    ).toBeVisible();
    await shot("real-anonymous-unpaid-blocked-390");
    await page
      .getByRole("dialog", { name: "Review retail invoice", exact: true })
      .getByRole("button", { name: "Close", exact: true })
      .click();
    await page.getByRole("button", { name: "UPI", exact: true }).click();
    await expect(
      page.getByText("Received · ₹1,050", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Finalize invoice", exact: true }),
    ).toBeEnabled();
    await shot("real-reviewed-invoice-390");
    await page
      .getByRole("button", { name: "Finalize invoice", exact: true })
      .click();
    await expect(
      page
        .getByRole("region", { name: "Invoice checkout" })
        .getByRole("button", { name: "Check saved result", exact: true }),
    ).toBeVisible();
    await shot("real-response-lost-recovery-390");
    await page
      .getByRole("region", { name: "Invoice checkout" })
      .getByRole("button", { name: "Check saved result", exact: true })
      .click();
    await expect(page.locator(".sales-v2-checkout")).toHaveCount(0);
    await shot("real-original-invoice-recovered-390");
    const record = (
      await db.query(
        "select id,status,total,paid,document,sale_id from sales_visits where id=$1",
        [visitId],
      )
    ).rows[0];
    assert.equal(record.status, "confirmed");
    assert.equal(Number(record.total), 1050);
    assert.equal(Number(record.paid), 1050);
    assert.equal(issues.length, 1);
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from sale_entries where sales_visit_id=$1",
          [visitId],
        )
      ).rows[0].n,
      1,
    );
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from sales_receipts where visit_id=$1 and mode='UPI' and status='staff_recorded'",
          [visitId],
        )
      ).rows[0].n,
      1,
    );
    assert.equal(
      Number(
        (
          await db.query("select quantity from inventory_units where id=$1", [
            stock,
          ])
        ).rows[0].quantity,
      ),
      0,
    );
    assert.deepEqual(errors, []);
    const replayResponse = await fetch(base + "/api/sales/visits", {
        method: "POST",
        headers,
        body: JSON.stringify(issues[0]),
      }),
      replay = await replayResponse.json();
    assert.equal(replayResponse.status, 200, JSON.stringify(replay));
    assert.equal(replay.sale_id, record.sale_id);
    // Real read API and native index UI, not a mocked list of this write.
    await page.goto(`${base}/sales/history`);
    await expect(
      page.getByRole("heading", { name: "Invoices", level: 1, exact: true }),
    ).toBeVisible({ timeout: 30000 });
    await page
      .getByRole("textbox", {
        name: "Search invoice, customer or reference",
        exact: true,
      })
      .fill(visitId);
    await expect(
      page.locator(
        `.sales-v2-index-row[href="/sales/record-sale?visit=${visitId}"]`,
      ),
    ).toBeVisible({ timeout: 30000 });
    await shot("real-source-invoice-index-390");
    await page.getByRole("button", { name: "Paid", exact: true }).click();
    await expect(page.locator(".sales-v2-index-row")).toHaveCount(1);
    await page
      .getByRole("button", { name: "Outstanding", exact: true })
      .click();
    await expect(
      page.getByText(
        "No matching invoices. Try another invoice, customer or reference.",
        { exact: true },
      ),
    ).toBeVisible();
    await shot("real-source-invoice-not-outstanding-390");
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from sale_entries where sales_visit_id=$1",
          [visitId],
        )
      ).rows[0].n,
      1,
    );
    writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          scope:
            "Real browser -> real Next Sales write/recovery -> isolated native PostgreSQL; bootstrap/optional profile reads only are fictional fixtures",
          visit: visitId,
          stock,
          sale: record.sale_id,
          issues: issues.length,
          actualUpi: 1050,
          errors,
          screenshots: 8,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS live browser: anonymous reviewed exact-piece 1050 UPI invoice, committed response lost, authoritative same-SI recovery, original-op replay, one SI/one receipt/stock exhausted once. " +
        out,
    );
  } finally {
    await browser?.close();
    await db.end();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
