const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { expect: assertions } = require("@playwright/test");
const expect = assertions.configure({ timeout: 30000 });

exports.verify = async function ({
  context,
  base,
  db,
  group,
  branch,
  location,
  page,
  job,
  refs,
  receive,
  capture,
}) {
  const showroom = randomUUID();
  const added = await context.request.post(base + "/api/workspace/locations", {
    data: { id: showroom, entity: branch, name: "Showroom", note: "" },
  });
  assert(added.ok(), (await added.json()).error);
  const origin = (
    await db.query(
      "select name from inventory_locations where id=$1 and company_entity_id=$2",
      [location, branch],
    )
  ).rows[0].name;
  const outputs = [];
  for (const [i, row] of refs.entries()) {
    const product = randomUUID(),
      code = "FG-" + product.slice(0, 8);
    await db.query(
      "insert into products(id,business_group_id,current_entity_id,sku,title,status,metadata) values($1,$2,$3,$4,$5,'active',$6)",
      [
        product,
        group,
        branch,
        code,
        row.planned.description,
        {
          unit: "pcs",
          business_product_code: code,
          colour: i ? "Red" : "Navy",
          size: i ? "Free size" : "M",
        },
      ],
    );
    outputs.push(product);
  }
  // Reload the same saved issue so its receiving-location options include Showroom.
  await page.goto(base + "/production");
  await page
    .getByRole("button", { name: /^Receive from / })
    .first()
    .click();
  for (const row of refs) {
    // Quantities are filled in; only the finished item still has to be chosen.
    const card = receive.locator(".purchase-receipt-card").filter({ has: page.getByLabel(row.planned.description + " received quantity", { exact: true }) });
    await expect(card.getByLabel(row.planned.description + " received quantity", { exact: true })).toHaveValue(String(row.qty));
    await card.getByRole("button", { name: "+ Choose item", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Choose item", exact: true });
    await picker.getByPlaceholder("Search Item Master variant").fill(row.planned.description);
    await picker.getByRole("button", { name: new RegExp(row.planned.description) }).click();
    await picker.getByRole("button", { name: "Use this item", exact: true }).click();
    await expect(receive.getByLabel(row.item + " used", { exact: true })).toHaveValue(String(row.qty));
  }
  async function check(editNode, status) {
    await receive.locator(".production-task-content").evaluate(async (el) => {
      document.activeElement?.blur();
      el.scrollTop = 0;
      await new Promise(requestAnimationFrame);
    });
    await expect(receive.locator(".production-footer-summary")).toHaveText(status);
    await capture(editNode, receive.getByRole("button", { name: "Confirm Job Receive" }));
  }
  const received = (row, qty) => receive.getByLabel(row.planned.description + " received quantity", { exact: true }).fill(String(qty));
  await check("2940:23256", "10 of 10 pcs received · job complete");
  for (const row of refs) await received(row, row.qty / 2);
  await check("2940:23405", "5 of 10 pcs received · 5 still with karigar");
  for (const row of refs) await received(row, row.qty);
  const split = receive.locator(".purchase-receipt-card").filter({
    has: page.getByLabel("Embroidered kurta received quantity", {
      exact: true,
    }),
  });
  await split
    .getByRole("button", { name: "Add location", exact: true })
    .click();
  await split
    .getByLabel("Embroidered kurta receiving location 1", { exact: true })
    .selectOption(location);
  await split
    .getByLabel("Embroidered kurta receiving location 2", { exact: true })
    .selectOption(showroom);
  await split.getByLabel("Embroidered kurta received at location 1", { exact: true }).fill("4");
  await split.getByLabel("Embroidered kurta received at location 2", { exact: true }).fill("2");
  const stock = async () =>
    (
      await db.query(
        "select product_id,location_id,barcode,quantity,status from inventory_units where company_entity_id=$1 and product_id=any($2::uuid[]) order by id",
        [branch, outputs],
      )
    ).rows;
  assert.equal((await stock()).length, 0);
  await check("2941:25852", "10 of 10 pcs received · job complete");
  await receive.getByRole("button", { name: "Confirm Job Receive" }).click();
  const receipt = page.getByRole("dialog", {
    name: "Job receipt",
    exact: true,
  });
  await capture(
    "2941:26816",
    receipt.getByRole("button", { name: "Done", exact: true }),
  );
  await expect(receipt.locator(".production-record-status")).toHaveText("Job complete");
  await expect(receipt.locator(".tf-review-value").filter({ hasText: "Showroom" })).toHaveText("Embroidered kurta2 pcs · Showroom");
  await expect(receipt.getByRole("link", { name: /^Production Order PRD/ })).toHaveCount(2);
  await receipt.getByText("Material used", { exact: true }).click();
  const detail = receipt.locator(".production-material-details");
  await expect(detail).toContainText("Cotton kurta6 pcs");
  await expect(detail).toContainText("Red dupatta4 pcs");
  await receipt.getByRole("button", { name: /Print labels/ }).click();
  const labels = page.getByRole("dialog", { name: "Print labels", exact: true });
  const rows = await stock();
  for (const row of rows) await expect(labels).toContainText(row.barcode);
  await page.keyboard.press("Escape");
  assert.equal(rows.length, 10);
  assert.equal(new Set(rows.map((row) => row.barcode)).size, 10);
  assert(
    rows.every(
      (row) =>
        row.barcode && Number(row.quantity) === 1 && row.status === "in_stock",
    ),
  );
  for (const [index, id] of outputs.entries()) {
    assert.equal(
      rows.filter(
        (row) => row.product_id === id && row.location_id === location,
      ).length,
      4,
    );
    assert.equal(
      rows.filter(
        (row) => row.product_id === id && row.location_id === showroom,
      ).length,
      index ? 0 : 2,
    );
  }
  const saved = (
    await db.query(
      "select workspace from production_jobs where id=$1 and company_entity_id=$2",
      [job.id, branch],
    )
  ).rows[0].workspace;
  assert.equal(saved.status, "completed");
  assert(saved.inputs.every((i) => i.used === i.quantity && i.unused === 0));
  console.log(
    "PASS signed-in partial and full previews plus split receipt. Ten permanent barcodes verified across " +
      origin +
      " and Showroom.",
  );
};
