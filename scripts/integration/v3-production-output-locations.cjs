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
    .getByRole("button", { name: "Receive", exact: true })
    .first()
    .click();
  for (const [i, row] of refs.entries()) {
    await receive
      .getByRole("button", { name: "Add finished item", exact: true })
      .click();
    const picker = page.getByRole("dialog", {
      name: "Add finished item",
      exact: true,
    });
    const group = job.orderGroups.find((g) =>
      g.snapshot.items.some((item) => item.id === row.planned.id),
    );
    await picker
      .getByLabel("Original planned item")
      .selectOption(group.id + ":" + row.planned.id);
    await picker
      .getByPlaceholder("Search Item Master variant")
      .fill(row.planned.description);
    const option = picker.getByRole("button", {
      name: new RegExp(row.planned.description),
    });
    await option.click();
    await picker
      .getByRole("button", { name: "Add finished item", exact: true })
      .click();
    await receive
      .getByLabel(row.planned.description + " received quantity", {
        exact: true,
      })
      .fill(String(row.qty));
    await receive
      .getByLabel(row.item + " used", { exact: true })
      .fill(String(row.qty));
  }
  const review = page.getByRole("dialog", {
    name: "Review Job Receive",
    exact: true,
  });
  async function check(editNode, reviewNode, status) {
    await receive.locator(".production-task-content").evaluate(async (el) => {
      document.activeElement?.blur();
      el.scrollTop = 0;
      await new Promise(requestAnimationFrame);
    });
    await capture(
      editNode,
      receive.getByRole("button", { name: "Review Job Receive" }),
    );
    await receive.getByRole("button", { name: "Review Job Receive" }).click();
    await expect(review).toContainText(status);
    await capture(
      reviewNode,
      review.getByRole("button", { name: "Confirm Job Receive" }),
    );
  }
  await check("2940:23256", "2940:23810", "10 finished pieces · job complete");
  await review.getByRole("button", { name: "Back to receipt" }).click();
  for (const row of refs) {
    await receive
      .getByLabel(row.planned.description + " received quantity", {
        exact: true,
      })
      .fill(String(row.qty / 2));
    await receive
      .getByLabel(row.item + " used", { exact: true })
      .fill(String(row.qty / 2));
  }
  await check(
    "2940:23405",
    "2940:23857",
    "5 finished pieces · job stays active",
  );
  await review.getByRole("button", { name: "Back to receipt" }).click();
  for (const row of refs) {
    await receive
      .getByLabel(row.planned.description + " received quantity", {
        exact: true,
      })
      .fill(String(row.qty));
    await receive
      .getByLabel(row.item + " used", { exact: true })
      .fill(String(row.qty));
  }
  const split = receive.locator(".production-receive-card").filter({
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
  await split.getByLabel("Received at location 1", { exact: true }).fill("4");
  await split.getByLabel("Received at location 2", { exact: true }).fill("2");
  const stock = async () =>
    (
      await db.query(
        "select product_id,location_id,barcode,quantity,status from inventory_units where company_entity_id=$1 and product_id=any($2::uuid[]) order by id",
        [branch, outputs],
      )
    ).rows;
  assert.equal((await stock()).length, 0);
  await check("2941:25852", "2941:26762", "10 finished pieces · job complete");
  await expect(
    review.getByRole("heading", { name: "Embroidered kurta · 6 pcs" }),
  ).toBeVisible();
  await expect(
    review.getByRole("heading", { name: "Tasselled dupatta · 4 pcs" }),
  ).toBeVisible();
  await expect(
    review.locator(".receipt-review-line").filter({ hasText: "Showroom" }),
  ).toHaveText("Showroom2 pcs");
  assert.equal((await stock()).length, 0);
  await review.getByRole("button", { name: "Confirm Job Receive" }).click();
  const receipt = page.getByRole("dialog", {
    name: "Job receipt",
    exact: true,
  });
  await capture(
    "2941:26816",
    receipt.getByRole("button", { name: "Done", exact: true }),
  );
  await expect(receipt.locator(".production-receipt-status")).toHaveText(
    "Complete · 10 finished pieces",
  );
  await expect(
    receipt.getByRole("heading", { name: "Source materials" }),
  ).toBeVisible();
  const materials = receipt
    .getByRole("heading", { name: "Source materials" })
    .locator("+ dl");
  await expect(materials.locator("div")).toHaveText([
    "Used10 pcs",
    "Returned0 pcs",
  ]);
  await expect(
    receipt.getByRole("link", { name: /Original Job Issue/ }),
  ).toHaveAttribute("href", new RegExp(job.id));
  await receipt.getByText("Production orders", { exact: true }).click();
  await expect(
    receipt.getByRole("link", { name: /Production order PRD-/ }),
  ).toHaveCount(2);
  await receipt
    .getByText("Material details and output barcodes", { exact: true })
    .click();
  const detail = receipt.locator(".production-receipt-detail");
  await expect(detail).toContainText("Cotton kurta6 pcs used");
  await expect(detail).toContainText("Red dupatta4 pcs used");
  const rows = await stock();
  for (const row of rows) await expect(detail).toContainText(row.barcode);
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
