/** Two ready articles and a custom production order, posted through the local authenticated sales API. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID: id } = require("node:crypto");
const { Client } = require("pg");
const { expect } = require("@playwright/test");
const { base, openLocalOwner } = require("./v3-local-owner.cjs");

async function main() {
  const [configFile, output] = process.argv.slice(2);
  const config = JSON.parse(await fs.readFile(configFile));
  assert(["127.0.0.1:55722", "127.0.0.1:56072"].includes(new URL(config.DB_URL).host));
  const { branch, context, browser } = await openLocalOwner(
    configFile,
    "PartialOrder",
  );
  const db = new Client({ connectionString: config.DB_URL });
  const page = await context.newPage(),
    captures = [];
  await fs.mkdir(output, { recursive: true });
  async function post(route, data) {
    const response = await context.request.post(base + route, {
      data,
      timeout: 90000,
    });
    const body = await response.json();
    assert(
      response.ok(),
      route + " " + response.status() + " " + (body.error || ""),
    );
    return body;
  }
  async function capture(node, target) {
    await expect(target).toBeVisible();
    await page.evaluate(async () => {
      await document.fonts.ready;
      document.activeElement?.blur();
    });
    const file = node.replace(":", "-") + ".png";
    await page.screenshot({
      path: path.join(output, file),
      animations: "disabled",
    });
    captures.push({ node, file, route: page.url().slice(base.length) });
    await fs.writeFile(
      path.join(output, "captures.json"),
      JSON.stringify(captures, null, 2),
    );
  }
  try {
    await db.connect();
    const { user } = await (
        await context.request.get(base + "/api/auth/me")
      ).json(),
      group = user.businessId;
    const date = (
      await db.query(
        "select (now() at time zone 'Asia/Kolkata')::date::text as today",
      )
    ).rows[0].today;
    const location = (
      await db.query(
        "select id from inventory_locations where company_entity_id=$1 order by created_at,id limit 1",
        [branch],
      )
    ).rows[0].id;
    const customer = { id: id(), name: "Aditi Sharma", phone: "9000001234" },
      orderId = id(),
      saleId = id(),
      gstin = "27AAACF1234A1Z3";
    await db.query(
      "update company_entities set name='Example Studio',legal_name='Example Studio',address='Fictional test store, Mumbai',gstin=$2,gst_registration_review=$3 where id=$1 and business_group_id=$4",
      [
        branch,
        gstin,
        { gstin, kind: "regular", reviewedOn: date, turnoverByYear: {} },
        group,
      ],
    );
    await db.query(
      "insert into customers(id,business_group_id,name,phone) values($1,$2,$3,$4)",
      [customer.id, group, customer.name, customer.phone],
    );
    const cancellation = process.argv[4] === "cancel";
    const demand = [],
      pieces = [];
    for (const [name, code, quantity, rate] of [
      ["Cotton kurta", "CK-18", 2, 1050],
      ["Kids shirt", "KS-14", 1, 630],
    ]) {
      const product = id(),
        lineId = id();
      const profile = {
        id: id(),
        effectiveFrom: "2025-09-22",
        status: "approved",
        hsn: "620442",
        description: "Reviewed woven garment",
        category: "dress",
        form: "finished garment",
        construction: "woven",
        fibre: "cotton",
        rule: "apparel",
        treatment: "standard",
        source: "manual",
        reference: "Fictional tax review",
        evidence: "Local acceptance",
      };
      await db.query(
        "insert into products(id,business_group_id,title,sku,internal_code,status,current_entity_id,price,metadata) values($1,$2,$3,$4,$4,'active',$5,$6,$7)",
        [
          product,
          group,
          name,
          code + "-" + product,
          branch,
          rate,
          { unit: "pcs", business_product_code: code },
        ],
      );
      await db.query("select append_item_tax_profile($1,$2,$3,null)", [
        group,
        product,
        profile,
      ]);
      demand.push({
        id: lineId,
        kind: "ready",
        productId: product,
        name,
        code,
        colour: "Navy",
        quantity: quantity + (cancellation && code === "CK-18" ? 1 : 0),
        unit: "pcs",
        estimatedRate: rate,
        fulfilment: "Ready",
        instructions: "",
        instructionVersion: 1,
        invoiced: 0,
        cancelled: 0,
      });
      for (let n = 0; n < quantity; n++) {
        const stock = id(),
          barcode = "UF-" + stock;
        await db.query(
          "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,sku,barcode,selling_price,metadata) values($1,$2,1,$3,$4,'in_stock',$5,$6,$7,$8)",
          [
            stock,
            product,
            branch,
            location,
            code,
            barcode,
            rate,
            {
              unit: "pcs",
              physicalIdentityVersion: 1,
              pieceColour: "Navy",
              pieceRevision: 0,
            },
          ],
        );
        pieces.push({
          id: id(),
          pid: product,
          name,
          code,
          qty: 1,
          unit: "pcs",
          rate,
          stockId: stock,
          stockBarcode: barcode,
          stockRevision: 0,
          pieceSerialized: true,
          pieceColour: "Navy",
          handover: "Collect later",
          handoverExplicit: true,
          tax_profile: JSON.stringify(profile),
          sourceSalesOrderId: orderId,
          sourceSalesOrderLineId: lineId,
          sourceMatchAcknowledged: true,
        });
      }
    }
    demand.push({
      id: id(),
      kind: "custom",
      name: "Custom lehengas",
      code: "REF-LH12",
      colour: "Maroon",
      quantity: cancellation ? 1 : 2,
      unit: "pcs",
      estimatedRate: 4000,
      fulfilment: "Make",
      instructions: "3/4 sleeves",
      instructionVersion: 1,
      invoiced: 0,
      cancelled: 0,
    });
    const { order } = await post("/api/sales/orders", {
      entity: branch,
      operation: id(),
      action: "save",
      order: {
        id: orderId,
        entity: branch,
        reference: "",
        revision: 0,
        status: "open",
        customer,
        neededBy: date,
        lines: demand,
        initialAdvance: {
          amount: 3000,
          method: "UPI",
          reference: "LOCAL-INITIAL",
          date,
          received: true,
        },
      },
    });
    const stateURL =
      base +
      "/api/sales/fulfilment?" +
      new URLSearchParams({ entity: branch, order: orderId });
    const state = await (await context.request.get(stateURL)).json();
    assert.equal(state.advances[0].remaining, 3000);
    const reviewFulfilment = process.argv[4] === "fulfilment";
    const overviewURL = base + "/sales/orders/fulfilment?" + new URLSearchParams({id:orderId,entity:branch});
    if (reviewFulfilment) {
      await page.goto(overviewURL);
      const preference = page.getByRole("button",{name:/Delivery preference: Deliver together/});
      await capture("2957:28911", preference);
      await preference.click();
      await capture("2957:28975", page.getByRole("radio",{name:/Deliver together/}));
      await page.getByRole("radio",{name:/Allow partial delivery/}).click();
      await page.getByRole("button",{name:"Save preference",exact:true}).click();
      const select = page.getByRole("button",{name:"Invoice 3 ready pieces",exact:true});
      await expect(select).toBeVisible();
      assert.equal((await (await context.request.get(stateURL)).json()).preference,"partial");
      await capture("2960:32199", select);
      // The piece list now opens from checkout with "Choose pieces" (choose=1).
      await page.goto(overviewURL + "&choose=1");
      const exact = page.locator(".sales-v2-piece-task .sales-v2-exact-selection");
      await expect(exact).toHaveCount(3);
      for (const piece of pieces) await expect(exact.filter({hasText:piece.stockBarcode})).toHaveAttribute("aria-pressed","true");
      await capture("2960:32251",page.getByRole("heading",{name:"3 ready pieces"}));
      await page.getByRole("button",{name:"Back",exact:true}).click();
    } else await post("/api/sales/fulfilment", {
      entity: branch,
      order: orderId,
      operation: id(),
      request: {
        action: "preference",
        preference: "partial",
        revision: state.revision,
        orderRevision: order.revision,
      },
    });
    const now = new Date().toISOString();
    const doc = {
      id: saleId,
      revision: 0,
      status: "active",
      createdAt: now,
      updatedAt: now,
      operator: user.id,
      document: {
        id: saleId,
        form: "si",
        h: {
          date,
          acc_date: date,
          company_entity_id: branch,
          godown: location,
          seller_gstin: gstin,
          tax_inclusive: true,
          supply_mode: "pickup",
          sale_type: "Retail",
          retail_workflow_version: 1,
          gst_reviewed: true,
          party: customer.id,
          customer_name: customer.name,
          mobile: customer.phone,
        },
        conf: {},
        history: [],
        lines: pieces.map((row) => ({
          ...row,
          sourceSalesOrderRevision: order.revision,
        })),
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
      payments: [{ id: id(), mode: "UPI", amount: 730 }],
      advanceAllocations: [{ id: state.advances[0].id, amount: 2000 }],
      noPurchaseReason: "",
    };
    const command = {
      id: saleId,
      revision: 0,
      eventId: id(),
      action: "confirm",
      document: doc,
      payload: {},
    };
    const issued = await post("/api/sales/visits", command);
    assert.equal(Number(issued.total), 2730);
    const original = await post("/api/sales/visits", command);
    assert.equal(original.invoice_number, issued.invoice_number);
    const current = await (await context.request.get(stateURL)).json();
    assert.equal(current.advances[0].remaining, 1000);
    assert.deepEqual(
      current.order.lines.map((line) => line.invoiced),
      [2, 1, 0],
    );
    const progress =
      "/sales/orders/fulfilment?" +
      new URLSearchParams({ id: orderId, entity: branch, view: "progress" });
    await page.goto(base + progress);
    const link = page.getByRole("link", {
      name: new RegExp(issued.invoice_number),
    });
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(new RegExp("/sales\\?visit=" + saleId));
    const document = page.locator('[data-figma-node="2960:32404"]');
    await expect(
      document.getByRole("heading", { name: "Sales invoice", exact: true }),
    ).toBeVisible();
    await expect(
      document.getByText("Example Studio", { exact: true }),
    ).toBeVisible();
    await expect(
      document.getByText("SO-" + order.reference.slice(-6), { exact: true }),
    ).toBeVisible();
    for (const [label, value] of [
      ["Ready-made pieces", "₹2,730"],
      ["Advance applied", "₹2,000"],
      ["UPI received", "₹730"],
      ["Outstanding", "₹0"],
    ]) {
      await expect(
        document
          .locator("dl > div")
          .filter({ has: page.locator("dt", { hasText: label }) })
          .locator("dd"),
      ).toHaveText(value);
    }
    await capture("2960:32404", document.getByText("The customer will collect the pieces later."));
    await document
      .getByRole("button", { name: "Share invoice", exact: true })
      .click();
    const share = page.getByRole("dialog", { name: "Share invoice" });
    await expect(share).toBeVisible();
    await share.getByRole("button", { name: /close/i }).click();
    await document.getByRole("button", { name: "Done", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Order invoices", exact: true }),
    ).toBeVisible();
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from sales_order_invoice_allocations where order_id=$1 and visit_id=$2",
          [orderId, saleId],
        )
      ).rows[0].n,
      3,
    );
    if (reviewFulfilment) {
      await page.goto(overviewURL);
      await page.getByRole("link",{name:"Hand over 3 pieces"}).click();
      const handover=page.locator(".sales-v2-physical-handover");
      await expect(handover.locator(".sales-v2-exact-selection")).toHaveCount(3);
      for (const piece of pieces) await expect(handover.getByRole("button",{name:new RegExp(piece.stockBarcode)})).toHaveAttribute("aria-pressed","true");
      await expect(handover.getByLabel("Received by")).toHaveValue(customer.name);
      const confirm=handover.getByRole("button",{name:"Confirm 3 pieces handed over"});
      await capture("2960:32460",confirm);
      await confirm.click();
      const source=page.locator(`a[href^="/sales?visit=${saleId}&"]`);
      await expect(source).toContainText("₹2,730");
      const after=await (await context.request.get(stateURL)).json();
      assert.equal(after.handoverCount,1);
      assert.equal(after.invoices.reduce((n,line)=>n+line.handed,0),3);
      assert.equal(after.advances[0].remaining,1000);
      assert.deepEqual(after.order.lines.map(line=>line.invoiced),[2,1,0]);
      await capture("2957:29605",source);
      console.log("PASS physical fulfilment from order preference through per-piece selections, posted original invoice and single three-piece handover. Original invoice and advance balances verified.");
    }
    if (process.argv[4] === "remaining" || cancellation) {
      await require("./v3-sales-remaining-pieces.cjs").finishRemaining({
        base,
        page,
        context,
        db,
        group,
        branch,
        location,
        orderId,
        saleId,
        customer,
        demand,
        command,
        post,
        capture,
        progress,
        stateURL,
        cancellation,
      });
    }
    console.log(
      "PASS one actual order invoice posted for three ready pieces. UPI paid ₹730 and the advance supplied ₹2,000. The posted invoice left two pieces and ₹1,000 in advance on its original order.",
    );
  } catch (error) {
    console.error("Local diagnostic route", page.url().slice(base.length));
    await page
      .screenshot({ path: path.join(output, "diagnostic.png") })
      .catch(() => {});
    throw error;
  } finally {
    await db.end();
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
