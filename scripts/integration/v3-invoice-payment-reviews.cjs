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
    const page = await context.newPage();
    const captures = [];
    async function capture(node) {
      await page.evaluate(async () => {await document.fonts.ready; if(document.activeElement instanceof HTMLElement) document.activeElement.blur();});
      const file = node.replace(":", "-") + ".png";
      await page.screenshot({
        path: output + "/" + file,
        animations: "disabled",
      });
      captures.push({ node, file, route: new URL(page.url()).pathname });
    }
    if (process.argv.includes("--custody-only")) {
      await require("./v3-garment-custody.cjs").verify({page, base, context, db, branch, group, location, doc, capture});
      await fs.writeFile(output + "/captures.json", JSON.stringify(captures,null,2));
      return;
    }
    const button = (scope, name) =>
      scope.getByRole("button", { name, exact: true });
    const retailCustomer = randomUUID();
    await db.query("insert into customers(id,business_group_id,name,phone) values($1,$2,'Aditi Sharma','9811111234'),($3,$2,'Aditi Sharma','9811119821')",
      [retailCustomer, group, randomUUID()]);
    const reviewItems = [];
    for (const [name, price, quantity] of [["Cotton kurta",1050,2],["Cotton kurta",1000,20],["Kids shirt",630,20]]) {
      const pid=randomUUID(), stockId=randomUUID(), code="REVIEW-"+pid, garment=name==="Cotton kurta";
      const tax={...profile,id:randomUUID()};
      await db.query("insert into products(id,business_group_id,title,sku,internal_code,status,current_entity_id,price,metadata) values($1,$2,$3,$4,$4,'active',$5,$6,$7)",
        [pid,group,name,code,branch,price,{unit:"pcs"}]);
      await db.query("select append_item_tax_profile($1,$2,$3,null)",[group,pid,tax]);
      await db.query("insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,sku,barcode,selling_price,metadata) values($1,$2,$3,$4,$5,'in_stock',$6,$7,$8,$9)",
        [stockId,pid,quantity,branch,location,code,"REVIEW-"+stockId,price,garment?{pieceColour:"Navy",pieceSize:"M"}:{}]);
      reviewItems.push({...doc.document.lines[0],id:randomUUID(),pid,name,code,qty:quantity,rate:price,stockId,stockBarcode:"REVIEW-"+stockId,pieceColour:garment?"Navy":"",pieceSize:garment?"M":"",tax_profile:JSON.stringify(tax)});
    }
    if (process.argv.includes("--customer-return-only")) {
      await require("./v3-more-invoice-returns.cjs").verify({page, base, context, db, branch, group, location, doc, item:reviewItems[0], capture, customerHistory:true});
      await fs.writeFile(output + "/captures.json",JSON.stringify(captures,null,2));
      return;
    }
    const wholesaleCustomer = randomUUID();
    await db.query("insert into customers(id,business_group_id,name,phone) values($1,$2,'Meera Textiles','9820007788')", [wholesaleCustomer,group]);
    let retailCart, splitCart;
    const reviewCarts = [];
    // Review independent active carts before the collection fixture issues its invoice.
    for (const [channel, paid, node] of [["Retail",2100,"2956:28630"],["Wholesale",12000,"2956:28694"],["Wholesale",0,"2956:28777"]]) {
      const cart = structuredClone(doc);
      cart.id = cart.document.id = randomUUID();
      if (channel === "Retail") retailCart = cart.id;
      if (channel === "Wholesale" && paid) {
        splitCart = cart.id;
        Object.assign(cart.document.h, {party:wholesaleCustomer,mobile:"9820007788"});
      }
      cart.document.h.sale_type = channel;
      cart.document.h.due_date = calendar.tomorrow;
      cart.document.lines = channel === "Retail" ? reviewItems.slice(0,1) : reviewItems.slice(1);
      cart.document.h.discount_ch = channel === "Retail" ? 0 : 600;
      if(channel === "Retail") Object.assign(cart.document.h,{party:retailCustomer,customer_name:"Aditi Sharma",mobile:"9811111234"});
      cart.payments = !paid ? [] : channel === "Retail" ? [{id:randomUUID(),mode:"UPI",amount:paid}] : [
        {id:randomUUID(),mode:"UPI",amount:10000},{id:randomUUID(),mode:"Bank transfer",amount:2000,reference:"Fixture transfer"},
      ];
      reviewCarts.push(cart);
      const saved = await context.request.post(base + "/api/sales/visits", {data:{
        id:cart.id,revision:0,eventId:randomUUID(),action:"save",document:cart,
      }});
      assert(saved.ok(), "Save the active checkout fixture");
      await page.goto(base + "/sales?visit=" + cart.id + "&checkout=1");
      const checkout = page.getByRole("region", {name:"Invoice checkout"});
      await expect(checkout).toBeVisible({timeout:30000});
      const invoiceTotal = channel === "Retail" ? "₹2,100" : "₹32,000";
      await expect(checkout.getByRole("button", {name:/^Bill · GST inclusive/})).toContainText(invoiceTotal);
      await expect(checkout.getByRole("heading", {name:"Items", exact:true})).toBeVisible();
      await expect(button(checkout,channel)).toHaveAttribute("aria-pressed","true");
      if (channel === "Wholesale") {
        const amounts = checkout.locator(".checkout-payment-lines > div");
        await expect(amounts.last()).toContainText("Outstanding");
        await expect(amounts.last()).toContainText(paid ? "₹20,000" : invoiceTotal);
        await expect(amounts.first()).toContainText(paid ? "₹10,000" : "₹0");
        if (paid) await expect(amounts.nth(1)).toContainText("₹2,000");
      } else {
        await expect(checkout.getByRole("group",{name:"Payment method"}).getByRole("button",{name:"UPI"})).toHaveAttribute("aria-pressed","true");
        await expect(checkout.locator(".sales-v2-payment")).toContainText("Received · UPI");
      }
      await expect(checkout.getByText("Checking customer credit…",{exact:true})).toHaveCount(0);
      await capture(channel === "Retail" ? "2956:28127" : paid ? "2956:28217" : "2956:28328");
      if (channel === "Wholesale" && paid) {
        await button(checkout,"Edit payment").click();
        const editor = page.getByRole("dialog", {name:"Payment",exact:true});
        await expect(editor.getByLabel("Amount received 1",{exact:true})).toHaveValue("10,000");
        await expect(editor.getByLabel("Amount received 2",{exact:true})).toHaveValue("2,000");
        await capture("2956:28511");
        await editor.getByLabel("Amount received 2",{exact:true}).fill("1500");
        await button(editor,"Cancel").click();
        await expect(checkout.locator(".checkout-payment-lines")).toContainText("₹2,000");
      }
      if (channel === "Retail") {
        await checkout.getByRole("button", {name:/^Change customer/}).click();
        const choose = page.getByRole("dialog",{name:"Choose customer",exact:true});
        await choose.getByLabel("Search by name or phone").fill("Aditi");
        await expect(choose.locator(".checkout-contact-results button")).toHaveCount(2);
        await choose.getByRole("button",{name:/Aditi Sharma.*1234/}).click();
        await capture("2956:28555");
        await choose.getByRole("button",{name:"Add new customer"}).click();
        const create = page.getByRole("dialog",{name:"New customer",exact:true});
        await create.getByLabel("Name",{exact:true}).fill("Aditi Sharma");
        const phone = create.getByLabel("Phone (optional)",{exact:true});
        await phone.fill("9811111234");
        await expect(create.getByRole("button",{name:/Use Aditi Sharma/})).toBeVisible();
        await phone.fill("9899991234");
        await phone.blur();
        await expect(phone).toHaveValue("•••• 1234");
        await expect(create.getByRole("button",{name:/Use Aditi Sharma/})).toHaveCount(0);
        await expect(button(create,"Save customer")).toBeEnabled();
        await capture("2956:28606");
        await button(create,"Cancel").click();
        await button(choose,"Use selected customer").click();
      }
      await button(checkout,"Review invoice").click();
      const review = page.getByRole("dialog",{name:"Review invoice",exact:true});
      await expect(button(review,"Finalize invoice")).toBeEnabled();
      await expect(review).toContainText("Cotton kurta");
      await expect(review).toContainText(channel === "Retail" ? "2 × ₹1,050" : "20 × ₹1,000");
      await expect(review).toContainText(channel === "Retail" ? "₹2,100" : "₹32,000");
      if (channel === "Wholesale") await expect(review).toContainText("20 × ₹630");
      await capture(node);
      await button(review,"Back to checkout").click();
      await expect(checkout).toBeVisible();
      assert.equal(Number((await db.query("select quantity from inventory_units where id=$1",[stock])).rows[0].quantity),1);
    }
    const verifyRecovery = () => require("./v3-invoice-recovery-review.cjs").verify({
      page, base, db, cart:retailCart, stock:reviewItems[0].stockId, capture,
    });
    if (process.env.V3_CHECKOUT_DOCUMENTS === "1") {
      await require("./v3-checkout-documents.cjs").verify({page, base, db, branch, group, context, reviewCarts, capture});
      if (process.argv.includes("--checkout-only")) {
        if (process.env.V3_CHECKOUT_RECOVERY === "1") await verifyRecovery();
        await fs.writeFile(output + "/captures.json", JSON.stringify(captures,null,2));
        return;
      }
    }
    const accounting = process.env.V3_ACCOUNTING_REVIEW === "1"
      ? await require("./v3-accounting-states.cjs").prepare({ db, page, base, group, actor, branch, capture }) : null;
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
    async function openRecord(node, received, balance) {
      await page.goto(base + "/more");
      await page.getByRole("link",{name:"Sales invoices",exact:true}).click();
      await page.locator(".sales-v2-index-row").filter({hasText:"Meera Textiles"}).click();
      const record = page.getByRole("dialog",{name:"Invoice record",exact:true});
      await expect(record.locator(".tf-review-value").filter({has:page.getByText("Received",{exact:true})})).toContainText("₹"+received.toLocaleString("en-IN"));
      await expect(record.locator(".tf-review-value").filter({has:page.getByText("Outstanding",{exact:true})})).toContainText("₹"+balance.toLocaleString("en-IN"));
      await expect(record.getByRole("heading",{name:"Linked payments",exact:true})).toBeVisible();
      const links = record.locator("button.tf-directory-row");
      const amounts = balance === 20000 ? [12000] : balance === 12000 ? [12000,8000] : [12000,8000,12000];
      await expect(links.locator(".tf-directory-value")).toHaveText(amounts.map(amount => "₹" + amount.toLocaleString("en-IN")));
      await capture(node);
      return record;
    }
    const initialRecord = await openRecord("2959:31253",12000,20000);
    await button(initialRecord,"Record payment").click();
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
        const updatedRecord = await openRecord("2959:31495",20000,12000);
        await button(updatedRecord,"Record payment").click();
      }
    }
    const paidRecord = await openRecord("2959:31746",32000,0);
    await expect(button(paidRecord,"View invoice")).toBeEnabled();
    await button(paidRecord,"View invoice").click();
    await expect(page.getByRole("heading",{name:"Invoice",exact:true})).toBeVisible();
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
    await page.goto(base + "/more");
    await page.getByRole("link", {name: "Sales invoices", exact: true}).click();
    const register = page.locator('[data-figma-node="2959:31143"]');
    await expect(register.getByRole("heading", {name: "Recent invoices"})).toBeVisible();
    await expect(register.getByText("Meera Textiles", {exact:false}).first()).toBeVisible();
    await expect(register.getByRole("button", {name:"Outstanding",exact:true})).toBeVisible();
    await expect(register.getByRole("button", {name:"Show outstanding",exact:true})).toHaveCount(0);
    await expect(register.getByRole("button", {name:"Scan invoice reference"})).toBeEnabled();
    await capture("2959:31143");
    await register.getByRole("link", {name:"Done"}).click();
    await expect(page.getByRole("heading", {name:"More",exact:true})).toBeVisible();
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
    if (accounting) await accounting(visit);
    if (process.env.V3_CHECKOUT_RECOVERY === "1") await verifyRecovery();
    if (process.env.V3_WHOLESALE_RECEIPT === "1")
      await require("./v3-wholesale-receipt-review.cjs").verify({
        page, base, db, cart: splitCart, customer: wholesaleCustomer, items: reviewItems.slice(1), capture,
      });
    if (process.env.V3_MORE_SALE_RETURN === "1")
      await require("./v3-more-invoice-returns.cjs").verify({page, base, context, db, branch, group, location, doc, item:reviewItems[0], capture});
    if (process.env.V3_GARMENT_CUSTODY === "1")
      await require("./v3-garment-custody.cjs").verify({page, base, context, db, branch, group, location, doc, capture});
    if (process.env.V3_SOLD_PIECES === "1")
      await require("./v3-sold-piece-selection.cjs").verify({
        page, base, db, context, doc, customer:retailCustomer, branch, location, item:reviewItems[0], capture,
      });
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
