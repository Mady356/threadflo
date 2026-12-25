/** Counter sale from a Sales Order: "Invoice ready pieces" opens checkout directly and the handover is saved with the invoice unless staff choose "Customer collects later". */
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
    "CounterHandover",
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
    const later = process.argv[4] === "later";
    const overviewURL = base + "/sales/orders/fulfilment?" + new URLSearchParams({ id: orderId, entity: branch });
    await page.goto(overviewURL);
    await expect(page.getByRole("heading", { name: "Sales Order", exact: true })).toBeVisible({ timeout: 60000 });
    await page.getByRole("button", { name: /Delivery preference: Deliver together/ }).click();
    await page.getByRole("radio", { name: /Allow partial delivery/ }).click();
    await page.getByRole("button", { name: "Save preference", exact: true }).click();
    const invoice = page.getByRole("button", { name: "Invoice 3 ready pieces", exact: true });
    await capture("order", invoice);
    await invoice.click();
    // No piece list and no extra review: checkout opens with the three ready pieces.
    await page.waitForURL(/\/sales\?visit=[0-9a-f-]{36}&checkout=1/, { timeout: 60000 });
    const visitId = new URL(page.url()).searchParams.get("visit");
    const checkout = page.getByRole("region", { name: "Invoice checkout" });
    await expect(checkout.getByText("3 pcs ·")).toBeVisible({ timeout: 60000 });
    const handover = checkout.getByRole("button", { name: /^Handover/ });
    await expect(handover).toHaveAttribute("aria-pressed", "true");
    await expect(handover).toContainText("Handing over now");
    // "Choose pieces" reopens the order's own piece list and drops this unissued draft.
    if (process.argv[4] === "choose") {
      await checkout.getByRole("button", { name: /Choose pieces/ }).first().click();
      await page.waitForURL(/\/sales\/orders\/fulfilment\?.*choose=1/, { timeout: 60000 });
      await expect(page.getByRole("heading", { name: "Choose pieces", exact: true })).toBeVisible({ timeout: 60000 });
      await capture("choose", page.getByRole("button", { name: "Done", exact: true }));
      assert.equal((await db.query("select status from sales_visits where id=$1", [visitId])).rows[0]?.status ?? "none" , "discarded");
      assert.equal((await db.query("select count(*)::int n from sales_order_invoice_allocations where order_id=$1", [orderId])).rows[0].n, 0);
      console.log("PASS choose pieces from checkout: draft discarded, piece list reopened, nothing invoiced.");
      return;
    }
    if (later) {
      await handover.click();
      await expect(handover).toHaveAttribute("aria-pressed", "false");
      await expect(handover).toContainText("Customer collects later");
    }
    await capture("checkout", handover);
    await checkout.getByRole("button", { name: "Review invoice", exact: true }).click();
    const review = page.getByRole("dialog", { name: "Review invoice" }).or(page.locator(".tf-order-invoice-review"));
    await expect(page.getByText(later ? "The pieces stay here until the customer collects them." : "The pieces will be marked as handed over to Aditi Sharma.")).toBeVisible();
    await capture("review", page.getByRole("button", { name: "Issue invoice", exact: true }));
    await page.getByRole("button", { name: "Issue invoice", exact: true }).click();
    await page.waitForURL(/issued=1$/, { timeout: 90000 });
    let rows = [];
    for (let n = 0; n < 60; n++) {
      rows = (await db.query("select quantity::float q, handed::float h from sales_visit_lines where visit_id=$1", [visitId])).rows;
      if (rows.length === 3 && (later || rows.every((row) => row.h === row.q))) break;
      await page.waitForTimeout(500);
    }
    assert.equal(rows.length, 3);
    for (const row of rows) assert.equal(row.h, later ? 0 : row.q);
    await page.waitForTimeout(1500);
    await capture("issued", page.getByRole("heading", { name: "Invoice", exact: true }));
    await page.goto(overviewURL);
    await capture("order-after", page.getByRole("heading", { name: "Sales Order", exact: true }));
    // Sales home: the order sits in its group and the unpaid invoice is under Invoices › To collect.
    await page.goto(base + "/sales/orders");
    await capture("orders", page.getByRole("link", { name: /Aditi Sharma/ }).first());
    await expect(page.getByRole("heading", { name: /^(Late|Ready to invoice|In progress)$/ }).first()).toBeVisible();
    await page.goto(base + "/sales/invoices");
    await expect(page.getByRole("heading", { name: "To collect", exact: true })).toBeVisible({ timeout: 30000 });
    await capture("invoices", page.getByRole("link", { name: /Aditi Sharma/ }).first());
    console.log(later
      ? "PASS order invoice from one tap, customer collects later: three pieces invoiced, none handed over."
      : "PASS order invoice from one tap, handing over now: three pieces invoiced and all three handed over once.");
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
