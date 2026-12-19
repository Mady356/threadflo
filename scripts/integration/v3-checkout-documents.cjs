const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { expect: assertions } = require("@playwright/test");
const expect = assertions.configure({ timeout: 20000 });

// Each sale receives independent inventory from this run's isolated branch.
exports.verify = async function verify({
  page,
  base,
  db,
  branch,
  group,
  context,
  reviewCarts,
  capture,
}) {
  for (const original of reviewCarts) {
    const visit = structuredClone(original);
    visit.id = visit.document.id = randomUUID();
    for (const line of visit.document.lines) {
      const id = randomUUID(),
        barcode = "ISSUE-" + id;
      const copy = await db.query(
        `insert into inventory_units
        (id,product_id,quantity,company_entity_id,location_id,status,sku,barcode,selling_price,metadata)
        select $1,product_id,quantity,company_entity_id,location_id,status,sku,$2,selling_price,metadata
        from inventory_units where id=$3 and company_entity_id=$4 and status='in_stock'`,
        [id, barcode, line.stockId, branch],
      );
      assert.equal(copy.rowCount, 1);
      Object.assign(line, {
        id: randomUUID(),
        stockId: id,
        stockBarcode: barcode,
      });
    }
    const saved = await context.request.post(base + "/api/sales/visits", {
      data: {
        id: visit.id,
        revision: 0,
        eventId: randomUUID(),
        action: "save",
        document: visit,
      },
    });
    assert(saved.ok(), "Save independent checkout fixture");
    await page.goto(base + "/sales?visit=" + visit.id + "&checkout=1");
    await page
      .getByRole("region", { name: "Invoice checkout" })
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Review invoice" })
      .getByRole("button", { name: "Finalize invoice", exact: true })
      .click();
    const paper = page.getByRole("region", {
      name: "Issued invoice",
      exact: true,
    });
    await expect(
      paper.getByRole("heading", { name: "Sales invoice", exact: true }),
    ).toBeVisible();
    const retail = visit.document.h.sale_type === "Retail";
    const total = retail ? 2100 : 32000,
      paid = visit.payments.reduce((sum, p) => sum + p.amount, 0);
    const amount = (value) => "₹" + value.toLocaleString("en-IN");
    const row = (name) =>
      paper
        .locator("dl > div")
        .filter({ has: page.getByText(name, { exact: true }) });
    await expect(row("Invoice total")).toContainText(amount(total));
    await expect(row("Outstanding")).toContainText(amount(total - paid));
    await expect(row(retail ? "Received · UPI" : "Received")).toContainText(
      amount(paid),
    );
    await expect(
      paper.getByText("Cotton kurta", { exact: false }).first(),
    ).toBeVisible();
    if (!retail) await expect(row("Bill discount")).toContainText("−₹600");
    if (!paid)
      await expect(paper.locator("article")).toContainText(
        "No receipt at issue",
      );
    await expect(
      paper.getByRole("button", { name: "Done", exact: true }),
    ).toBeInViewport();
    await capture(retail ? "2956:28861" : paid ? "2956:28924" : "2956:29006");
    const effects = async () =>
      (
        await db.query(
          `select status,total,paid,revision
      from sales_visits where id=$1 and business_group_id=$2`,
          [visit.id, group],
        )
      ).rows[0];
    const posted = await effects();
    assert.equal(posted.status, "confirmed");
    assert.equal(Number(posted.total), total);
    assert.equal(Number(posted.paid), paid);
    await paper
      .getByRole("button", { name: "Share invoice", exact: true })
      .click();
    const share = page.getByRole("dialog", {
      name: "Share invoice",
      exact: true,
    });
    await expect(
      share.getByRole("button", { name: /Save invoice PDF/ }),
    ).toBeVisible();
    await share.getByRole("button", { name: "Close", exact: true }).click();
    await paper.getByRole("button", { name: "Done", exact: true }).click();
    await expect(page).toHaveURL(/\/sales\/history/);
    assert.deepEqual(await effects(), posted);
  }
  const retail = reviewCarts.find(
    (visit) => visit.document.h.sale_type === "Retail",
  );
  for (const missingTax of [true, false]) {
    const visit = structuredClone(retail);
    visit.id = visit.document.id = randomUUID();
    const line = visit.document.lines[0],
      unit = randomUUID(),
      barcode = "EXCEPTION-" + unit;
    const copied = await db.query(
      `insert into inventory_units
      (id,product_id,quantity,company_entity_id,location_id,status,sku,barcode,selling_price,metadata)
      select $1,product_id,$2,company_entity_id,location_id,status,sku,$3,selling_price,metadata
      from inventory_units where id=$4 and company_entity_id=$5 and status='in_stock'`,
      [unit, missingTax ? 2 : 1, barcode, line.stockId, branch],
    );
    assert.equal(copied.rowCount, 1);
    Object.assign(line, {
      id: randomUUID(),
      stockId: unit,
      stockBarcode: barcode,
    });
    if (missingTax) delete line.tax_profile;
    const saved = await context.request.post(base + "/api/sales/visits", {
      data: {
        id: visit.id,
        revision: 0,
        eventId: randomUUID(),
        action: "save",
        document: visit,
      },
    });
    assert(saved.ok(), "Save exception draft");
    await page.goto(base + "/sales?visit=" + visit.id + "&checkout=1");
    await page
      .getByRole("region", { name: "Invoice checkout" })
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    if (missingTax) {
      const ex = page.getByRole("region", { name: "Invoice needs details" });
      await expect(
        ex.getByRole("heading", { name: "Review tax details" }),
      ).toBeVisible();
      await expect(ex).toContainText("HSN or SAC not verified");
      await expect(
        ex.getByRole("button", { name: "Save and review", exact: true }),
      ).toBeDisabled();
      await capture("2956:29118");
      await ex
        .getByRole("button", { name: "Back to checkout", exact: true })
        .click();
    } else {
      await page
        .getByRole("dialog", { name: "Review invoice" })
        .getByRole("button", { name: "Finalize invoice", exact: true })
        .click();
      const ex = page.getByRole("region", { name: "Checkout needs review" });
      await expect(ex).toContainText("1 of 2 available at Main Godown");
      await capture("2956:29088");
      await ex
        .getByRole("button", { name: "Choose available pieces", exact: true })
        .click();
      await expect(
        page.getByRole("button", {
          name: "Continue with 1 piece",
          exact: true,
        }),
      ).toBeEnabled();
    }
    const result = (
      await db.query(
        `select status,sale_id,(select quantity from inventory_units where id=$2) as available
      from sales_visits where id=$1 and business_group_id=$3`,
        [visit.id, unit, group],
      )
    ).rows[0];
    assert.equal(result.status, "active");
    assert.equal(result.sale_id, null);
    assert.equal(Number(result.available), missingTax ? 2 : 1);
  }
  console.log(
    "PASS missing tax prevents issue and short exact stock leaves its draft and inventory intact.",
  );
  console.log(
    "PASS three independently posted checkout documents, exact settled and outstanding amounts, Share and Done read-only.",
  );
};
