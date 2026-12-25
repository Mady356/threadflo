/* Actual browser -> Next Sales APIs -> native PostgreSQL. Only development
 * bootstrap, optional profile/naming/ERP reads are fixtures; all advance
 * reads/writes and original-operation recovery use the real local server. */
const { chromium, expect } = require("@playwright/test");
const { Pool } = require("pg");
const { randomUUID } = require("node:crypto");
const assert = require("node:assert/strict");
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { initialStore } = require("./fixtures/design-fidelity.cjs");
const { accountingToday } = require("../lib/threadflo/accounting-date.ts");
const database = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  url = new URL(database),
  token = process.env.THREADFLO_SALES_TEST_TOKEN,
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3201",
  out = "/private/tmp/threadflo-sales-v2-qa/advance/live";
assert(
  ["localhost", "127.0.0.1"].includes(url.hostname) &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname) &&
    token,
);
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const id = (n) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
(async () => {
  const db = new Pool({ connectionString: database });
  let browser;
  try {
    mkdirSync(out, { recursive: true });
    const headers = {
      "Content-Type": "application/json",
      "x-sales-test-token": token,
      cookie: "satvaseekr_dev_auth=1",
    };
    const create = async (advance) => {
      const r = await fetch(base + "/api/sales/orders", {
        method: "POST",
        headers,
        body: JSON.stringify({
          entity: id(4),
          action: "save",
          operation: randomUUID(),
          order: {
            id: randomUUID(),
            entity: id(4),
            revision: 0,
            reference: "",
            status: "open",
            customer: {
              id: id(6),
              name: "Fictional advance customer",
              phone: "9999991234",
            },
            neededBy: "",
            ...(advance
              ? {
                  initialAdvance: {
                    amount: 100,
                    method: "UPI",
                    reference: "LIVE-ORIGINAL-100",
                    date: accountingToday(),
                    received: true,
                  },
                }
              : {}),
            lines: [
              {
                id: randomUUID(),
                kind: "ready",
                productId: id(7),
                name: "Fictional native kurta",
                code: "CK18",
                colour: "Navy",
                quantity: 1,
                unit: "pcs",
                estimatedRate: 1050,
                fulfilment: "Ready",
                instructions: "",
                instructionVersion: 1,
                invoiced: 0,
                cancelled: 0,
              },
            ],
          },
        }),
      });
      const body = await r.json();
      assert.equal(r.status, 200, JSON.stringify(body));
      return body.order;
    };
    const source = await create(true),
      target = await create(false),
      read = async (orderId = source.id) => {
        const r = await fetch(
          base +
            `/api/sales/advance-aftercare?management=1&entity=${id(4)}&order=${orderId}`,
          { headers },
        );
        const body = await r.json();
        assert.equal(r.status, 200, JSON.stringify(body));
        return body;
      };
    const original = (
      await db.query(
        "select to_jsonb(a) row from sales_order_advances a where order_id=$1 order by id",
        [source.id],
      )
    ).rows;
    const before = (
      await db.query(
        "select (select count(*) from inventory_units)::int stock,(select count(*) from inventory_movements)::int movements,(select count(*) from sale_entries)::int invoices",
      )
    ).rows[0];
    const store = structuredClone(initialStore);
    store.businessGroup = {
      id: "demo-palki-2026",
      name: "Fictional advance shop",
      is_demo: true,
    };
    store.companyEntities = [
      {
        id: id(4),
        name: "Fictional advance shop",
        business_group_id: id(3),
        gstin: "27AAACF1234A1Z3",
      },
    ];
    store.locations = [
      {
        id: id(5),
        name: "Fictional Godown",
        company_entity_id: id(4),
        location_type: "store",
      },
    ];
    store.users = [
      {
        id: id(1),
        name: "Fictional API owner",
        role: "owner",
        default_company_entity_id: id(4),
      },
    ];
    store.activeEntityId = id(4);
    store.activeUserId = id(1);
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
      { store, actor: id(1), business: id(2) },
    );
    const page = await context.newPage(),
      errors = [],
      commands = [];
    let lose = true;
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
            user: { id: id(1), role: "owner" },
            business: store.businessGroup,
            entities: store.companyEntities,
            locations: store.locations,
            activeEntityId: id(4),
          },
        });
      if (u.pathname === "/api/visual-decomposition/profiles")
        return route.fulfill({ json: { profiles: [] } });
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
        u.pathname === "/api/sales/advance-aftercare" &&
        req.method() === "POST"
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
    const href = `${base}/sales/orders/fulfilment?id=${source.id}&entity=${id(4)}&view=advance`;
    await page.goto(href);
    await expect(
      page.getByRole("heading", { name: "Order advance", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Manage advance", exact: true })
      .click();
    await page.getByRole("button", { name: /Refund advance/ }).click();
    await page.getByLabel("Amount to refund", { exact: true }).fill("50");
    await page
      .getByRole("button", { name: "Confirm refund", exact: true })
      .click();
    await page.screenshot({ path: `${out}/actual-due-review-390.png` });
    assert.equal(commands.length, 0);
    await page
      .getByRole("button", { name: "Confirm refund due", exact: true })
      .click();
    await expect(
      page.getByText("Original advance request retained", { exact: true }),
    ).toBeVisible();
    await expect
      .poll(async () => (await read()).refundDue, { timeout: 30000 })
      .toBe(50);
    assert.equal((await read()).refunded, 0);
    await page.reload();
    await page
      .getByRole("button", {
        name: "Check original advance request",
        exact: true,
      })
      .click();
    await expect(
      page.getByText("Original advance request retained", { exact: true }),
    ).toBeHidden();
    assert.equal(
      commands.length,
      1,
      "Recovery reads the saved operation, never posts a second due",
    );
    // A partial payable must remain reachable while another50 is unapplied.
    await page
      .getByRole("button", { name: /Refund due · pending payout/ })
      .click();
    await expect(
      page.getByRole("heading", { name: "Record payout", exact: true }),
    ).toBeVisible();
    await page
      .getByLabel("Payout reference", { exact: true })
      .fill("LIVE-ACTUAL-CASH-50");
    await page
      .getByRole("button", { name: "Confirm payout", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Confirm payout", exact: true })
      .click();
    await expect.poll(async () => (await read()).refunded).toBe(50);
    assert.equal((await read()).refundDue, 0);
    assert.equal((await read()).remaining, 50);
    await expect(page.getByRole("heading",{name:"Advance refund receipt",exact:true})).toBeVisible();
    await expect(page.locator(".invoice-receipt-body article")).toContainText("Cash");
    await page.getByRole("button", { name: "Share receipt", exact: true }).click();
    const share = page.getByRole("dialog", { name: "Share receipt", exact: true });
    const downloadReady = page.waitForEvent("download");
    await share.getByRole("button", { name: "Download PDF", exact: true }).click();
    const download = await downloadReady;
    const receiptPath = out + "/advance-payout-original.pdf";
    await download.saveAs(receiptPath);
    assert.equal(readFileSync(receiptPath).subarray(0, 5).toString(), "%PDF-");
    await page.keyboard.press("Escape");
    await page.getByRole("button",{name:"Done",exact:true}).click();
    await page
      .getByRole("button", { name: "Manage advance", exact: true })
      .click();
    await page
      .getByRole("button", { name: /Transfer advance/ })
      .click();
    await page.getByRole("button", { name: /To Sales Order/ }).click();
    await page.getByRole("button", { name: /Search eligible orders/ }).click();
    await page
      .getByRole("textbox", { name: "Search eligible Sales Orders" })
      .fill(target.reference);
    await page
      .getByRole("button", {
        name: new RegExp(
          target.reference.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        ),
      })
      .click();
    await page
      .getByRole("button", { name: "Confirm transfer", exact: true })
      .click();
    await page.screenshot({ path: `${out}/actual-transfer-review-390.png` });
    await page
      .getByRole("button", { name: "Confirm transfer", exact: true })
      .click();
    await expect.poll(async () => (await read()).remaining).toBe(0);
    assert.equal((await read(target.id)).remaining, 50);
    assert.equal((await read(target.id)).received, 0);
    await page.screenshot({ path: `${out}/actual-transfer-recorded-390.png` });
    assert.deepEqual(
      commands.map((c) => c.request.action),
      ["refund_due", "refund_payment", "transfer"],
    );
    assert.deepEqual(
      (
        await db.query(
          "select to_jsonb(a) row from sales_order_advances a where order_id=$1 order by id",
          [source.id],
        )
      ).rows,
      original,
    );
    assert.deepEqual(
      (
        await db.query(
          "select (select count(*) from inventory_units)::int stock,(select count(*) from inventory_movements)::int movements,(select count(*) from sale_entries)::int invoices",
        )
      ).rows[0],
      before,
    );
    assert.deepEqual(errors, []);
    writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          status: "PASS",
          scope:
            "Actual browser/API/native PG; bootstrap and optional profile/naming/ERP reads mocked; advance reads/writes/recovery real",
          source: source.id,
          target: target.id,
          commands: commands.map((c) => ({
            operation: c.operation,
            action: c.request.action,
            amount: c.request.amount,
          })),
          actualRefunded: 50,
          transferred: 50,
          originalReceiptUnchanged: true,
          stockAndInvoicesUnchanged: true,
          errors,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS actual Manage Advance browser/API/native:100originalUPI;50due/lost-response/reload/same-operation recovery; partial-due entry; actual50Cash payout;50same-customer transfer; original receipt unchanged, no SI/stock effects, no duplicate command or page errors.",
    );
  } finally {
    await browser?.close();
    await db.end();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
