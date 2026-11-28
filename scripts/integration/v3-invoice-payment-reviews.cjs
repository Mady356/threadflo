/** Two invoice collections through GoTrue, the normal app and scoped Postgres. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { randomUUID } = require("node:crypto");
const { Client } = require("pg");
const { expect } = require("@playwright/test");
const { createClient } = require("@supabase/supabase-js");
const { base, data, openLocalOwner } = require("./v3-local-owner.cjs");

async function main() {
  const [statusFile, output] = process.argv.slice(2);
  assert(
    statusFile && output,
    "Supply the isolated Supabase status and screenshot directory",
  );
  const config = JSON.parse(await fs.readFile(statusFile));
  assert.equal(new URL(config.DB_URL).host, "127.0.0.1:55722");
  const { branch, browser, context } = await openLocalOwner(
    statusFile,
    "Collections",
  );
  const db = new Client({ connectionString: config.DB_URL });
  try {
    await db.connect();
    await fs.mkdir(output, { recursive: true });
    const user = (
      await (await context.request.get(base + "/api/auth/me")).json()
    ).user;
    const actor = user.id,
      group = user.businessId;
    const location = (
      await db.query(
        "select id from inventory_locations where company_entity_id=$1 and business_group_id=$2 order by id limit 1",
        [branch, group],
      )
    ).rows[0].id;
    const customer = randomUUID(),
      product = randomUUID(),
      stock = randomUUID(),
      visit = randomUUID();
    const barcode = "REVIEW-" + stock;
    const now = new Date().toISOString();
    const calendar = (
      await db.query(`
      select (business_day - 1)::text as invoice, (business_day + 1)::text as tomorrow,
             business_day::text as today
      from (select (now() at time zone 'Asia/Kolkata')::date as business_day) d
    `)
    ).rows[0];
    const date = calendar.invoice;
    const gstin = "27AAACF1234A1Z3";
    const profile = {
      id: randomUUID(),
      effectiveFrom: "2025-09-22",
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
      reference: "Fictional local review",
      evidence: "Acceptance fixture",
    };
    await db.query("begin");
    await db.query(
      "update company_entities set legal_name='Example Studio',address='1 Fictional Road, Mumbai',gstin=$3,gst_registration_review=$4 where id=$1 and business_group_id=$2",
      [
        branch,
        group,
        gstin,
        { gstin, kind: "regular", reviewedOn: date, turnoverByYear: {} },
      ],
    );
    await db.query(
      "update inventory_locations set name='Main Godown' where id=$1 and company_entity_id=$2",
      [location, branch],
    );
    await db.query(
      "insert into customers(id,business_group_id,name,phone) values($1,$2,'Meera Textiles','9999991234')",
      [customer, group],
    );
    await db.query(
      "insert into products(id,business_group_id,title,sku,internal_code,status,current_entity_id,price,metadata) values($1,$2,'Cotton kurta',$3,$3,'active',$4,32000,$5)",
      [product, group, "REVIEW-" + product, branch, { unit: "pcs" }],
    );
    await db.query("select append_item_tax_profile($1,$2,$3,null)", [
      group,
      product,
      profile,
    ]);
    await db.query(
      "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,sku,barcode,selling_price,metadata) values($1,$2,1,$3,$4,'in_stock',$5,$6,32000,$7)",
      [
        stock,
        product,
        branch,
        location,
        "REVIEW-" + product,
        barcode,
        {
          unit: "pcs",
          physicalIdentityVersion: 1,
          pieceColour: "Navy",
          pieceRevision: 0,
        },
      ],
    );
    await db.query("commit");
    const doc = {
      id: visit,
      revision: 0,
      status: "active",
      createdAt: now,
      updatedAt: now,
      operator: actor,
      document: {
        id: visit,
        form: "si",
        h: {
          date,
          acc_date: date,
          company_entity_id: branch,
          godown: location,
          seller_gstin: gstin,
          tax_inclusive: true,
          supply_mode: "pickup",
          sale_type: "Wholesale",
          retail_workflow_version: 1,
          gst_reviewed: true,
          party: customer,
          customer_name: "Meera Textiles",
          mobile: "9999991234",
        },
        lines: [
          {
            id: randomUUID(),
            pid: product,
            name: "Cotton kurta",
            code: "REVIEW-" + product,
            qty: 1,
            unit: "pcs",
            rate: 32000,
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
        minPrice: "",
        maxPrice: "",
      },
      view: "items",
      scroll: 0,
      payments: [{ id: randomUUID(), mode: "UPI", amount: 12000 }],
      noPurchaseReason: "",
    };
    const res = await context.request.post(base + "/api/sales/visits", {
      data: {
        id: visit,
        revision: 0,
        eventId: randomUUID(),
        action: "confirm",
        document: doc,
        payload: {},
      },
      timeout: 120000,
    });
    const issued = await res.json();
    assert(res.ok(), "Invoice issue: " + (issued.error || res.status()));
    assert.equal(Number(issued.total), 32000);
    const localAdmin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const staff = data(
      await localAdmin.auth.admin.createUser({
        email: "receipt-staff-" + randomUUID() + "@combined.threadflo.test",
        email_confirm: true,
      }),
    ).user;
    const issuedScope = (
      await db.query(
        "select business_id, business_group_id, revision from sales_visits where id=$1",
        [visit],
      )
    ).rows[0];
    await db.query(
      "insert into user_profiles(user_id,business_id,full_name,role) values($1,$2,'Fictional collection staff','sales')",
      [staff.id, issuedScope.business_id],
    );
    await db.query(
      "insert into entity_access(user_id,company_entity_id,permissions) values($1,$2,$3)",
      [staff.id, branch, { view: true, sales_entry: true }],
    );
    for (const [operator, day, expected] of [
      [actor, calendar.tomorrow, /invalid_receipt_date/],
      [staff.id, calendar.invoice, /backdated_receipt_requires_owner/],
    ]) {
      const event = randomUUID();
      await assert.rejects(
        db.query(
          "select sales_visit_command($1,$2,$3,$4,$5,$6,'payment','{}',$7,'{}',false)",
          [
            issuedScope.business_id,
            issuedScope.business_group_id,
            operator,
            visit,
            issuedScope.revision,
            event,
            {
              accountingDate: day,
              requestHash: event,
              payments: [{ mode: "Cash", amount: 1 }],
            },
          ],
        ),
        expected,
      );
      assert.equal(
        (
          await db.query("select 1 from sales_visit_events where id=$1", [
            event,
          ])
        ).rowCount,
        0,
      );
    }
    const page = await context.newPage();
    const captures = [];
    async function capture(node) {
      await page.evaluate(() => document.fonts.ready);
      const file = node.replace(":", "-") + ".png";
      await page.screenshot({
        path: output + "/" + file,
        animations: "disabled",
      });
      captures.push({ node, file, route: new URL(page.url()).pathname });
    }
    const button = (scope, name) =>
      scope.getByRole("button", { name, exact: true });
    await page.goto(
      base + "/sales/record-sale?visit=" + visit + "&action=payment",
    );
    for (const [index, mode, amount, after, entry, review, result] of [
      [0, "Cash", 8000, 12000, "2959:31335", "2959:31393", "2959:31444"],
      [1, "Bank", 12000, 0, "2959:31586", "2959:31644", "2959:31695"],
    ]) {
      await page
        .getByRole("heading", { name: "Record payment", exact: true })
        .waitFor({ timeout: 120000 });
      if (!index) {
        const input = page.getByLabel("Amount received", { exact: true });
        await input.fill("25000");
        await input.blur();
        await expect(button(page, "Review payment")).toBeDisabled();
        await expect(page.locator(".invoice-payment-entry").getByRole("alert")).toContainText(
          "Amount exceeds outstanding balance",
        );
        await capture("2959:31846");
        await button(page, "Edit payment amount").click();
        await expect(input).toBeFocused();
        await page.getByRole("button", { name: /Cash counter/ }).click();
        await expect(
          page.getByRole("dialog", { name: "Cash counter" }),
        ).toContainText("Main Godown");
        await button(page, "Done").click();
      }
      await button(page, mode).click();
      await page
        .getByLabel("Amount received", { exact: true })
        .fill(String(amount));
      if (index)
        await page.getByLabel("Bank payment reference").fill("UTR 7281");
      await page.getByLabel("Amount received", { exact: true }).blur();
      await capture(entry);
      await page
        .getByRole("button", {
          name: "Review payment",
          exact: true,
        })
        .click();
      const task = page.getByRole("dialog", {
        name: "Review payment",
        exact: true,
      });
      await expect(task).toBeVisible();
      await expect(
        task
          .locator("dl > div")
          .filter({ has: page.getByText("After", { exact: true }) })
          .locator("dd"),
      ).toHaveText("₹" + after.toLocaleString("en-IN"));
      await capture(review);
      const count = async () =>
        Number(
          (
            await db.query(
              "select count(*) as n from sales_collection_documents where visit_id=$1",
              [visit],
            )
          ).rows[0].n,
        );
      const before = await count();
      await button(task, "Back").click();
      assert.equal(await count(), before);
      await page
        .getByRole("button", {
          name: "Review payment",
          exact: true,
        })
        .click();
      const posting = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/sales/visits" &&
          response.request().method() === "POST" &&
          response.request().postDataJSON()?.action === "payment",
        { timeout: 120000 },
      );
      await button(task, "Confirm payment").click();
      const posted = await posting;
      if (!posted.ok())
        throw Error(
          "Collecting " +
            mode +
            " payment: " +
            posted.status() +
            " " +
            (await posted.json()).error,
        );

      await page
        .getByRole("heading", { name: "Payment receipt", exact: true })
        .last()
        .waitFor({ timeout: 120000 });
      assert.equal(await count(), before + 1);
      const receiptDay = (
        await db.query(
          "select accounting_date::text as day from sales_collection_documents where visit_id=$1 order by created_at desc limit 1",
          [visit],
        )
      ).rows[0].day;
      assert.equal(receiptDay, calendar.today);
      const receipt = page.locator(".invoice-receipt-body");
      await expect(receipt).toContainText("Example Studio");
      await expect(receipt).toContainText("Meera Textiles");
      await expect(receipt).toContainText(
        mode === "Cash" ? "Cash · Main Godown" : "Bank · UTR 7281",
      );
      await expect(button(page, "Share receipt")).toBeEnabled();
      await capture(result);
      if (!index) {
        await page.getByRole("button", { name: "Done", exact: true }).click();
        await button(page, "Record remaining payment").click();
      }
    }
    const final = (
      await db.query("select total,paid from sales_visits where id=$1", [visit])
    ).rows[0];
    assert.equal(Number(final.total), 32000);
    assert.equal(Number(final.paid), 32000);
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
    await page.goto(base + "/more/customers/" + customer);
    await page.getByRole("link",{name:/Transactions/}).click();
    await expect(page.getByRole("heading",{name:"Transactions",exact:true})).toBeVisible();
    const invoiceLink=page.locator(".tf-directory-list a").filter({hasText:"Sales invoice"});
    await expect(invoiceLink).toHaveCount(1);
    assert.equal(new URL(await invoiceLink.getAttribute("href"),base).searchParams.get("visit"),visit);
    await expect(page.locator(".tf-directory-list")).toContainText("₹32,000");
    await expect(page.locator(".tf-directory-list")).toContainText("₹12,000");
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({path:output+"/customer-transactions.png",animations:"disabled"});
    await fs.writeFile(
      output + "/captures.json",
      JSON.stringify(captures, null, 2),
    );
    console.log(
      "PASS real owner collected ₹8,000 cash and ₹12,000 bank on the same ₹32,000 invoice. Back created no receipt. Both confirmations created one correctly dated receipt each and the original stock remained issued. Future and unauthorized backdated collections created no event.",
    );
  } finally {
    await db.end();
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
