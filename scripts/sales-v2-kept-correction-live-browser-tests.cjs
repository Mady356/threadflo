/* Actual browser -> local test HTTP transport -> real scoped Next routes ->
 * native Postgres. Bootstrap alone is fictional; no Sales response is mocked.
 * Synthetic source issuance is SQL setup, not a claimed checkout UI journey. */
const { chromium, expect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  { randomUUID } = require("node:crypto"),
  { mkdirSync, writeFileSync } = require("node:fs"),
  { Pool } = require("pg");
const { saleTax, voucherTotalsFromTax } = require("../lib/tax/sales.ts"),
  { accountingToday } = require("../lib/threadflo/accounting-date.ts"),
  { initialStore } = require("./fixtures/design-fidelity.cjs");
const database = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  url = new URL(database),
  token = process.env.THREADFLO_SALES_TEST_TOKEN,
  api = process.env.SALES_API_TEST_BASE || "http://localhost:3201",
  base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = "/private/tmp/threadflo-sales-v2-qa/kept-correction-live";
assert(
  ["localhost", "127.0.0.1"].includes(url.hostname) &&
    url.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname) &&
    token,
);
assert(
  [base, api].every((value) =>
    ["localhost", "127.0.0.1"].includes(new URL(value).hostname),
  ),
);
const id = (n) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
(async () => {
  const db = new Pool({ connectionString: database });
  let browser, activePage;
  try {
    mkdirSync(out, { recursive: true });
    const visit = randomUUID(),
      line = randomUUID(),
      stock = randomUUID(),
      event = randomUUID(),
      today = accountingToday(),
      profile = (
        await db.query(
          "select profile from item_tax_profiles where item_master_id=$1 and business_group_id=$2 order by created_at desc limit 1",
          [id(7), id(3)],
        )
      ).rows[0].profile;
    await db.query(
      "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,selling_price,metadata) values($1,$2,3,$3,$4,'in_stock',1050,'{}')",
      [stock, id(7), id(4), id(5)],
    );
    const document = {
      id: visit,
      form: "si",
      h: {
        date: today,
        acc_date: today,
        seller_gstin: "27AAACF1234A1Z3",
        tax_inclusive: true,
        supply_mode: "pickup",
        company_entity_id: id(4),
        godown: id(5),
        party: id(6),
        customer_name: "Fictional retained customer",
      },
      conf: {},
      history: [],
      lines: [
        {
          id: line,
          pid: id(7),
          name: "Fictional retained-unit kurta",
          code: "RETAINED-UI",
          qty: 3,
          rate: 1050,
          unit: "pcs",
          stockId: stock,
          tax_profile: JSON.stringify(profile),
          handover: "Take now",
        },
      ],
    };
    document.taxSnapshot = saleTax(document).snapshot;
    assert(document.taxSnapshot);
    const totals = voucherTotalsFromTax(document, document.taxSnapshot);
    await db.query(
      "select sales_visit_command($1,$2,$3,$4,0,$5,'confirm',$6,$7,$8,true)",
      [
        id(2),
        id(3),
        id(1),
        visit,
        event,
        { id: visit, revision: 0, status: "active", document },
        {
          requestHash: event,
          payments: [{ id: event, mode: "UPI", amount: 3150 }],
          allowCredit: false,
        },
        {
          ...totals,
          lines: totals.lines.map((row) => ({
            ...row,
            settledAmount: row.amount + totals.round,
          })),
        },
      ],
    );
    const original = (
      await db.query("select document from sales_visits where id=$1", [visit])
    ).rows[0].document;
    const headers = {
      "Content-Type": "application/json",
      "x-sales-test-token": token,
      cookie: "satvaseekr_dev_auth=1",
    };
    const read = async () => {
      const response = await fetch(`${api}/api/sales/visits?id=${visit}`, {
        headers,
      });
      assert.equal(response.status, 200);
      return response.json();
    };
    const record = await read(),
      returned = await fetch(api + "/api/sales/visits", {
        method: "POST",
        headers,
        body: JSON.stringify({
          id: visit,
          revision: record.revision,
          eventId: randomUUID(),
          action: "return",
          payload: {
            refundPayableVersion: 1,
            outcome: "Refund",
            refundMethod: "UPI",
            accountingDate: today,
            lines: [
              {
                id: line,
                quantity: 1,
                condition: "Sellable",
                disposition: "Back to sale",
                checked: true,
              },
            ],
          },
        }),
      });
    assert.equal(returned.status, 200, await returned.clone().text());
    const store = structuredClone(initialStore);
    store.businessGroup = {
      id: "demo-palki-2026",
      name: "API fixture business",
      is_demo: true,
    };
    store.companyEntities = [
      {
        id: id(4),
        business_group_id: id(3),
        name: "API fixture shop",
        gstin: "27AAACF1234A1Z3",
      },
    ];
    store.locations = [
      {
        id: id(5),
        company_entity_id: id(4),
        name: "API fixture floor",
        location_type: "store",
      },
    ];
    store.activeEntityId = id(4);
    store.activeUserId = id(1);
    store.users = [
      {
        id: id(1),
        name: "Fictional owner",
        role: "owner",
        default_company_entity_id: id(4),
      },
    ];
    store.products = [];
    store.itemMasters = [];
    store.inventoryUnits = [];
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH,
    });
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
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
      { store, actor: id(1), business: id(2) },
    );
    const page = (activePage = await context.newPage()),
      errors = [],
      consoleErrors = [],
      operations = [],
      transportErrors = [];
    let dropped = false;
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (["error", "warning"].includes(message.type()))
        consoleErrors.push(message.text());
    });
    await page.route("**/*", async (route) => {
      const request = route.request(),
        address = new URL(request.url());
      if (address.origin !== base) return route.abort();
      if (!address.pathname.startsWith("/api/")) return route.continue();
      if (address.pathname.startsWith("/api/sales/")) {
        const payload =
          request.method() === "POST" ? request.postDataJSON() : null;
        const response = await route
          .fetch({
            url: api + address.pathname + address.search,
            headers: {
              ...request.headers(),
              "x-sales-test-token": token,
              origin: api,
              cookie: "satvaseekr_dev_auth=1",
            },
            maxRedirects: 0,
          })
          .catch((error) => {
            transportErrors.push(error.message);
            return null;
          });
        if (!response) return route.abort().catch(() => {});
        if (
          address.pathname === "/api/sales/amount-corrections" &&
          payload?.action === "commit"
        ) {
          operations.push(payload);
          assert.equal(response.status(), 200, await response.text());
          if (!dropped) {
            dropped = true;
            return route.abort("failed");
          }
        }
        return route.fulfill({ response });
      }
      if (address.pathname === "/api/workspace/bootstrap")
        return route.fulfill({
          json: {
            user: { id: id(1), role: "owner" },
            business: { id: id(2), name: "Fictional API business" },
            entities: [
              {
                id: id(4),
                name: "API fixture shop",
                type: "retail",
                business_group_id: id(3),
              },
            ],
            locations: [
              {
                id: id(5),
                name: "API fixture floor",
                company_entity_id: id(4),
                type: "shop",
              },
            ],
            activeEntityId: id(4),
          },
        });
      return route.fulfill({
        json: { rules: [], profiles: [], connected: false },
      });
    });
    async function shot(name) {
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
        return document.fonts.ready;
      });
      await page.screenshot({
        path: `${out}/${name}.png`,
        animations: "disabled",
      });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    await page.goto(`${base}/sales/corrections?visit=${visit}`);
    await expect(
      page.getByRole("heading", { name: "Correct amount", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("1 returned · 2 kept. Only kept units can be corrected.", {
        exact: true,
      }),
    ).toBeVisible();
    await page.getByLabel("Corrected unit price", { exact: true }).fill("1000");
    await expect(page.locator(".sales-v2-correction-footer")).toContainText(
      "₹100",
    );
    await shot("retained-editor-390");
    await page
      .getByRole("button", { name: "Confirm correction", exact: true })
      .click();
    const review = page.getByRole("dialog", {
      name: "Confirm correction",
      exact: true,
    });
    await expect(review).toContainText("2 kept pieces");
    await expect(review).toContainText("₹2,100");
    await expect(review).toContainText("₹2,000");
    await expect(
      review.getByRole("button", { name: "Confirm correction", exact: true }),
    ).toBeDisabled();
    await shot("retained-review-390");
    await review
      .getByText("Credit-note eligibility review", { exact: true })
      .click();
    await review.getByRole("checkbox").check();
    await review
      .getByRole("button", { name: "Confirm correction", exact: true })
      .click();
    await expect.poll(() => dropped).toBe(true);
    await expect(
      page.getByRole("button", { name: "Check saved result", exact: true }),
    ).toBeVisible();
    assert.equal(operations.length, 1);
    await shot("retained-lost-response-390");
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Check saved result", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Check saved result", exact: true })
      .click();
    await expect(page).toHaveURL(url => url.pathname === "/sales" &&
      url.searchParams.get("visit") === visit && url.searchParams.get("context") === "correction");
    const after = await read();
    assert.equal(Number(after.adjusted), 100);
    assert.equal(after.remainingLineBasis[0].kept, 2);
    assert.equal(after.remainingLineBasis[0].components.amount, 200000);
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from sales_visit_events where visit_id=$1 and kind='amount_correction'",
          [visit],
        )
      ).rows[0].n,
      1,
    );
    assert.deepEqual(
      (await db.query("select document from sales_visits where id=$1", [visit]))
        .rows[0].document,
      original,
    );
    // A second explicit correction fully credits the kept goods. Their later
    // physical return must still work, without zero-cash or another payable.
    const freeResponse = await fetch(api + "/api/sales/amount-corrections", {
      method: "POST",
      headers,
      body: JSON.stringify({
        action: "commit",
        visit,
        operation: randomUUID(),
        request: {
          revision: after.revision,
          date: today,
          reason: "Fictional full retained credit",
          settlement: "Refund later",
          lines: [{ lineId: line, unitPrice: 0 }],
          legalReview: {
            annualReturnNotFiled: true,
            taxEligibilityReviewed: true,
            recipientTaxReviewed: true,
          },
        },
      }),
    });
    assert.equal(freeResponse.status, 200, await freeResponse.clone().text());
    const beforeFree = (
      await db.query(
        "select (select count(*) from sales_refund_payables where visit_id=$1)::int payables,(select count(*) from sales_receipts where visit_id=$1)::int receipts",
        [visit],
      )
    ).rows[0];
    await page.goto(`${base}/sales/sales-returns?visit=${visit}`);
    await page
      .getByRole("button", { name: "+ Add to return", exact: true })
      .click();
    await page
      .getByLabel("Return quantity · Fictional retained-unit kurta", {
        exact: true,
      })
      .fill("2");
    await page.getByRole("button", { name: "Good to sell", exact: true }).click();
    await expect(
      page.getByText(
        "These units have already been credited. Their physical return creates no new refund or credit.",
        { exact: true },
      ),
    ).toBeVisible();
    await shot("zero-value-physical-return-390");
    await page
      .getByRole("button", { name: "Confirm return", exact: true })
      .click();
    const returnReview = page.getByRole("dialog", {
      name: "Confirm return",
      exact: true,
    });
    await expect(returnReview).toContainText(
      "Physical return only. No new refund or credit.",
    );
    await shot("zero-value-return-review-390");
    await returnReview
      .getByRole("button", { name: "Confirm return", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Return recorded", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Physical return recorded. No payment or new refund payable was created; earlier corrections remain on the original account.",
        { exact: true },
      ),
    ).toBeVisible();
    await shot("zero-value-return-recorded-390");
    const consumed = await read();
    assert.equal(consumed.remainingLineBasis[0].kept, 0);
    assert.equal(consumed.remainingLineBasis[0].components.amount, 0);
    assert.deepEqual(
      (
        await db.query(
          "select (select count(*) from sales_refund_payables where visit_id=$1)::int payables,(select count(*) from sales_receipts where visit_id=$1)::int receipts",
          [visit],
        )
      ).rows[0],
      beforeFree,
    );
    assert.equal(
      Number(
        (
          await db.query(
            "select sum(quantity) quantity from sales_return_resolutions where visit_id=$1",
            [visit],
          )
        ).rows[0].quantity,
      ),
      3,
    );
    assert.deepEqual(
      (await db.query("select document from sales_visits where id=$1", [visit]))
        .rows[0].document,
      original,
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(
      consoleErrors.filter((message) => !message.includes("net::ERR_FAILED")),
      [],
    );
    assert.deepEqual(transportErrors, []);
    writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          scope:
            "Real browser / local HTTP transport / actual Sales routes / native PostgreSQL; original invoice SQL setup; bootstrap and optional non-Sales reads fictional",
          viewport: "390x844",
          correction: 100,
          kept: 2,
          commitPosts: operations.length,
          screenshots: 6,
          zeroValuePhysicalReturn: true,
          errors,
          consoleErrors,
          transportErrors,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS actual browser/API/native PG retained-unit correction and zero-value physical return: corrected2100 ->2000 on two kept units only; explicit eligibility, dropped response/reload recovery, then full credit and both goods returned with no new payment/payable, no render crash and unchanged original SI.",
    );
  } finally {
    if (activePage) await activePage.unrouteAll({ behavior: "wait" });
    if (browser) await browser.close();
    await db.end();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
