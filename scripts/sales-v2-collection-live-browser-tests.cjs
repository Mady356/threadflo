/* Actual browser -> Next Sales API -> native PG. Only development bootstrap,
 * optional catalogue profiles and ERP connection-status reads are fixtures. */
const { chromium, expect } = require("@playwright/test");
const { Pool } = require("pg");
const { randomUUID } = require("node:crypto");
const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync } = require("node:fs");
const { PDFDocument } = require("pdf-lib");
const { initialStore } = require("./fixtures/design-fidelity.cjs");
const { collectionToday } = require("../lib/threadflo/sales-collection.ts");
const database = process.env.THREADFLO_SALES_TEST_DATABASE_URL,
  token = process.env.THREADFLO_SALES_TEST_TOKEN,
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3199";
const url = new URL(database);
assert(
  ["localhost", "127.0.0.1"].includes(url.hostname) &&
    url.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname),
);
assert(token);
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const id = (n) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  actor = id(1),
  business = id(2),
  group = id(3),
  entity = id(4),
  location = id(5),
  customer = id(6),
  product = id(7);
const out = process.env.THREADFLO_COLLECTION_OUTPUT || "/private/tmp/threadflo-sales-v2-qa/collections-live";
mkdirSync(out, { recursive: true });
(async () => {
  const db = new Pool({ connectionString: database });
  let browser;
  try {
    assert(
      (await db.query("select to_regclass('sales_collection_documents') t"))
        .rows[0].t,
    );
    const stock = randomUUID(),
      visitId = randomUUID(),
      lineId = randomUUID(),
      now = new Date().toISOString(),
      barcode = `FICTIONAL-COLLECTION-${stock}`;
    await db.query(
      `insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,selling_price,metadata) values($1,$2,1,$3,$4,'in_stock',$5,1050,'{"unit":"pcs","physicalIdentityVersion":1,"pieceColour":"Navy","pieceRevision":0}')`,
      [stock, product, entity, location, barcode],
    );
    const profile = (
      await db.query(
        "select profile from item_tax_profiles where item_master_id=$1 and business_group_id=$2 order by created_at desc limit 1",
        [product, group],
      )
    ).rows[0].profile;
    const customerSource = (
      await db.query(
        "select name,phone from customers where id=$1 and business_group_id=$2",
        [customer, group],
      )
    ).rows[0];
    const document = {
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
          date: collectionToday(),
          acc_date: collectionToday(),
          company_entity_id: entity,
          godown: location,
          seller_gstin: "27AAACF1234A1Z3",
          tax_inclusive: true,
          supply_mode: "pickup",
          sale_type: "Wholesale",
          retail_workflow_version: 1,
          gst_reviewed: true,
          party: customer,
          customer_name: "Aditi API fixture",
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
            stockId: stock,
            stockBarcode: barcode,
            stockRevision: 0,
            pieceColour: "Navy",
            handover: "Take now",
            handoverExplicit: true,
            tax_profile: JSON.stringify(profile),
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
      payments: [{ id: randomUUID(), mode: "UPI", amount: 200 }],
      noPurchaseReason: "",
    };
    const headers = {
      "content-type": "application/json",
      "x-sales-test-token": token,
      cookie: "satvaseekr_dev_auth=1",
    };
    document.document.h.customer_name = customerSource.name;
    document.document.h.mobile = customerSource.phone;
    const issuedResponse = await fetch(`${base}/api/sales/visits`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          id: visitId,
          revision: 0,
          eventId: randomUUID(),
          action: "confirm",
          document,
          payload: {},
        }),
      }),
      issued = await issuedResponse.json();
    assert.equal(issuedResponse.status, 200, JSON.stringify(issued));
    assert.equal(Number(issued.balance_due), 850);
    const original = (
      await db.query(
        "select total,document,sale_id from sales_visits where id=$1",
        [visitId],
      )
    ).rows[0];
    const quantity = Number(
      (
        await db.query("select quantity from inventory_units where id=$1", [
          stock,
        ])
      ).rows[0].quantity,
    );
    assert.equal(quantity, 0);
    const store = structuredClone(initialStore);
    store.businessGroup = {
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
    store.users = [
      {
        id: actor,
        name: "Fictional API owner",
        role: "owner",
        default_company_entity_id: entity,
      },
    ];
    store.activeUserId = actor;
    store.products = [];
    store.inventoryUnits = [];
    store.itemMasters = [];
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
      consoleErrors = [],
      commands = [];
    let lose = true;
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (message) => {
      if (
        message.type() === "error" &&
        !/Failed to load resource: net::ERR_CONNECTION_RESET/.test(
          message.text(),
        )
      )
        consoleErrors.push(message.text());
    });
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
      if (u.pathname === "/api/visual-decomposition/profiles")
        return route.fulfill({ json: { profiles: [] } });
      // The global naming hook is unrelated to immutable invoice/receipt codes.
      // This minimal Sales database does not host Capture's naming-rule API.
      if (u.pathname === "/api/item-naming" && req.method() === "GET")
        return route.fulfill({
          json: {
            rule: {
              version: 2,
              fields: ["who", "product", "design", "colour", "size"],
              separator: "-",
              supplierLabels: {},
              productLabels: {},
              colourLabels: {},
            },
            revision: 0,
            editable: false,
          },
        });
      if (u.pathname === "/api/bridge/erp/financial-status")
        return route.fulfill({ json: { configured: false, items: [] } });
      if (
        u.pathname === "/api/sales/visits" &&
        req.method() === "POST" &&
        req.postDataJSON().action === "payment"
      ) {
        commands.push(req.postDataJSON());
        const response = await route.fetch();
        assert.equal(response.status(), 200, await response.text());
        if (lose) {
          lose = false;
          return route.abort("connectionreset");
        }
        return route.fulfill({ response });
      }
      return route.continue();
    });
    await page.goto(
      `${base}/sales/record-sale?visit=${visitId}&action=payment`,
    );
    await expect(
      page.getByRole("heading", { name: "Record payment", exact: true }),
    ).toBeVisible();
    await page.getByLabel("Amount received", { exact: true }).fill("300");
    await page
      .getByRole("button", { name: "Split payment", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Bank", exact: true })
      .last()
      .click();
    await page.getByLabel("Bank amount received", { exact: true }).fill("300");
    await page
      .getByLabel("Bank payment reference")
      .fill("FICTIONAL-LOCAL-BANK-300");
    await page
      .getByRole("button", { name: "Review ₹600 payment", exact: true })
      .click();
    await page.screenshot({ path: `${out}/split-review-390.png` });
    assert.equal(commands.length, 0);
    await page
      .getByRole("button", { name: "Confirm payment", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Check recorded payments", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Check recorded payments", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Payment recorded",
        exact: true,
        level: 1,
      }),
    ).toBeVisible();
    let receipt = (
      await db.query(
        "select * from sales_collection_documents where visit_id=$1 and event_id=$2",
        [visitId,commands[0].eventId],
      )
    ).rows[0];
    assert.equal(Number(receipt.amount), 600);
    assert.equal(Number(receipt.due_after), 250);
    assert.equal(
      receipt.snapshot.methods.find((p) => p.mode === "Bank transfer")
        .reference,
      "FICTIONAL-LOCAL-BANK-300",
    );
    await page.screenshot({ path: `${out}/recovered-receipt-390.png` });
    const replay = await fetch(`${base}/api/sales/visits`, {
      method: "POST",
      headers,
      body: JSON.stringify(commands[0]),
    });
    assert.equal(replay.status, 200, await replay.text());
    const pdfResponse = await fetch(
      `${base}/api/sales/visits/${visitId}/receipts/${receipt.event_id}`,
      { headers },
    );
    assert.equal(pdfResponse.status, 200, await pdfResponse.clone().text());
    assert.match(pdfResponse.headers.get("content-type"), /application\/pdf/);
    const pdfBytes = Buffer.from(await pdfResponse.arrayBuffer());
    writeFileSync(`${out}/receipt.pdf`, pdfBytes);
    const pdf = await PDFDocument.load(pdfBytes);
    assert.equal(pdf.getPageCount(), 1);
    assert.equal(pdf.getTitle(), `Payment receipt ${receipt.reference}`);
    const absent = await fetch(
      `${base}/api/sales/visits/${visitId}/receipts/${randomUUID()}`,
      { headers },
    );
    assert.equal(absent.status, 404);
    const unauthorised = await fetch(
      `${base}/api/sales/visits/${visitId}/receipts/${receipt.event_id}`,
      { headers: { cookie: headers.cookie } },
    );
    assert.equal(unauthorised.status, 401);
    await page
      .getByRole("button", { name: /View invoice · ₹250 due/, exact: true })
      .click();
    await page
      .getByRole("button", { name: "Record remaining payment", exact: true })
      .click();
    await page.getByLabel("Amount received", { exact: true }).fill("250");
    await page.getByRole("button", { name: "Bank", exact: true }).click();
    await page.getByLabel("Bank payment reference").fill("FICTIONAL-FINAL-250");
    await page.getByLabel("Bank payment reference").blur();
    await page.screenshot({ path: `${out}/final-bank-entry-390.png` });
    await page
      .getByRole("button", { name: "Review final payment", exact: true })
      .click();
    await page.screenshot({ path: `${out}/final-bank-review-390.png` });
    await page
      .getByRole("button", { name: "Confirm payment", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Payment recorded",
        exact: true,
        level: 1,
      }),
    ).toBeVisible();
    await page.screenshot({ path: `${out}/final-payment-390.png` });
    const result = (
      await db.query(
        "select total,paid,document,sale_id from sales_visits where id=$1",
        [visitId],
      )
    ).rows[0];
    assert.equal(Number(result.total), 1050);
    assert.equal(Number(result.paid), 1050);
    assert.deepEqual(
      result.document.document,
      original.document.document,
      "Original issued tax invoice unchanged",
    );
    assert.equal(result.sale_id, original.sale_id);
    assert.equal(
      Number(
        (
          await db.query("select quantity from inventory_units where id=$1", [
            stock,
          ])
        ).rows[0].quantity,
      ),
      quantity,
    );
    assert.equal(
      Number(
        (
          await db.query(
            "select count(*) n from sales_collection_documents where visit_id=$1",
            [visitId],
          )
        ).rows[0].n,
      ),
      3,
    );
    assert.equal(
      Number(
        (
          await db.query(
            "select count(*) n from sales_receipts where visit_id=$1",
            [visitId],
          )
        ).rows[0].n,
      ),
      4,
      "One original UPI + split cash/bank + final bank; replay creates none",
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(consoleErrors, []);
    writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          realSalesAPI: true,
          realNativePostgres: true,
          visitId,
          collectionCommands: commands.length,
          receipts: 4,
          collectionDocuments: 2,
          payable: 1050,
          actualReceived: 1050,
          due: 0,
          pdfAuthorised: true,
          errors,
          consoleErrors,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS real browser/API/Postgres: original named 1050 invoice, actual 200 UPI, split 600 Cash/Bank collection + final 250 Bank, immutable numbered receipt snapshots/references, dropped committed response and exact replay, one source invoice/stock effect, authorised actual PDF, missing/unauthorised receipt denied. No hosted or external-accounting writes.",
    );
  } finally {
    await browser?.close();
    await db.end();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
