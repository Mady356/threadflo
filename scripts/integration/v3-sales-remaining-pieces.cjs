const assert = require("node:assert/strict");
const { randomUUID: id } = require("node:crypto");
const { expect: assertions } = require("@playwright/test");
const { issueOrderMaterial } = require("./v3-issue-order-material.cjs");
const expect = assertions.configure({ timeout: 30000 });

exports.finishRemaining = async function ({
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
}) {
  const custom = demand.at(-1);
  const planName = cancellation
    ? "Aditi · custom lehenga"
    : "Aditi · 2 custom lehengas";
  const orderURL = base + "/sales/orders?id=" + orderId;
  const button = (scope, name) =>
    scope.getByRole("button", { name, exact: true });
  const progressState = async () =>
    (await context.request.get(stateURL)).json();
  const invoiceCount = async () =>
    Number(
      (
        await db.query(
          "select count(distinct visit_id) as n from sales_order_invoice_allocations where order_id=$1",
          [orderId],
        )
      ).rows[0].n,
    );
  await page.goto(orderURL);
  const create = page.getByRole("link", {
    name: "Create Production Order",
    exact: true,
  });
  await create.click();
  const plan = page.getByRole("dialog", {
    name: "Production Order",
    exact: true,
  });
  await plan.getByLabel("Order name").fill(planName);
  await plan.getByLabel("Work type").fill("Stitching");
  await expect(plan.getByLabel("Planned quantity")).toHaveValue(
    String(custom.quantity),
  );
  await plan.getByLabel("Planned quantity").fill("3");
  const confirm = plan.getByRole("button", {
    name: /^Create production order$/i,
  });
  await expect(confirm).toBeDisabled();
  await plan.getByLabel("Planned quantity").fill(String(custom.quantity));
  const instructions = plan.getByRole("button", {
    name: /Instructions and reference files/,
  });
  await instructions.click();
  await expect(
    page.getByText(custom.instructions, { exact: true }).last(),
  ).toBeVisible();
  await page
    .getByRole("dialog")
    .last()
    .getByRole("button", { name: /Close/i })
    .click();
  if (!cancellation) await capture("2960:32907", confirm);
  await button(plan, "Save draft").click();
  await page.goto(orderURL);
  await create.click();
  await expect(plan.getByLabel("Work type")).toHaveValue("Stitching");
  await expect(plan.getByLabel("Order name")).toHaveValue(planName);
  await confirm.click();
  await expect(
    page.getByRole("button", { name: /Create Job Issue/i }),
  ).toBeVisible();
  const allocations = (
    await db.query(
      "select production_order_id,production_item_id,sales_order_line_id,quantity from production_plan_allocations where sales_order_id=$1",
      [orderId],
    )
  ).rows;
  assert.equal(allocations.length, 1);
  const allocation = allocations[0],
    planId = allocation.production_order_id;
  assert.equal(allocation.sales_order_line_id, custom.id);
  assert.equal(Number(allocation.quantity), custom.quantity);
  assert.equal(await invoiceCount(), 1);

  const { issued, planned } = await issueOrderMaterial({
    page,
    db,
    group,
    branch,
    location,
    planId,
    worker: "Workshop",
  });
  if (!cancellation) {
    const slip = (await db.query("select id, slip_number from job_issue_slips where job_id=$1", [issued.id])).rows[0];
    const history = "/more/production/source/issue/" + slip.id + "?" + new URLSearchParams({return:"/more/production?tab=issues",plan:planned.id});
    await page.goto(base + history);
    const original = page.locator(`a[href="/sales/orders?id=${orderId}&entity=${branch}"]`);
    await expect(original).toBeVisible();
    await expect(page.getByRole("heading",{name:"Production Order",exact:true})).toBeVisible();
    await capture("2967:39915",page.getByRole("link",{name:new RegExp(slip.slip_number)}));
  }
  if (cancellation) {
    const { verifyCancellation } = require("./v3-sales-cancel-outstanding.cjs");
    await verifyCancellation({
      page,
      db,
      base,
      orderId,
      branch,
      issued,
      planId,
      capture,
      invoiceCount,
      progressState,
    });
    return;
  }
  await page.goto(orderURL);
  await page
    .getByRole("link", { name: "Open Production Order", exact: true })
    .click();
  const detail = page.getByRole("dialog", {
    name: "Production Order",
    exact: true,
  });
  const receiveLink = detail.getByRole("link", { name: "View Job Receive" });
  await expect(receiveLink).toHaveAttribute(
    "href",
    "/production/job-receive?" +
      new URLSearchParams({ entity: branch, job: issued.id }),
  );
  await expect(detail.getByRole("link", { name: /Job Issue/ })).toContainText(
    issued.reference,
  );
  await expect(detail).toContainText("Workshop");
  await capture("2960:32952", receiveLink);
  await button(detail, "Done").click();
  await expect(create).toHaveCount(0);
  await page
    .getByRole("link", { name: "Open Production Order", exact: true })
    .click();

  const product = id(),
    code = "REF-LH12";
  const profile = {
    ...JSON.parse(command.document.document.lines[0].tax_profile),
    id: id(),
  };
  await db.query(
    "insert into products(id,business_group_id,current_entity_id,sku,title,status,price,metadata) values($1,$2,$3,$4,$5,'active',4000,$6)",
    [
      product,
      group,
      branch,
      code + "-" + product,
      custom.name,
      { unit: "pcs", business_product_code: code, colour: "Maroon", size: "M" },
    ],
  );
  await db.query("select append_item_tax_profile($1,$2,$3,null)", [
    group,
    product,
    profile,
  ]);
  await receiveLink.click();
  const receive = page.getByRole("dialog", {
    name: "Job Receive",
    exact: true,
  });
  await button(receive, "Add finished item").click();
  const picker = page.getByRole("dialog", {
    name: "Add finished item",
    exact: true,
  });
  await picker
    .getByLabel("Original planned item")
    .selectOption(planned.id + ":" + allocation.production_item_id);
  await picker.getByPlaceholder("Search Item Master variant").fill(custom.name);
  await picker.getByRole("button", { name: new RegExp(custom.name) }).click();
  await button(picker, "Add finished item").click();
  await receive
    .getByLabel(custom.name + " received quantity", { exact: true })
    .fill("2");
  await receive.getByLabel("Cotton lining used", { exact: true }).fill("1");
  await button(receive, "Review Job Receive").click();
  const review = page.getByRole("dialog", {
    name: "Review Job Receive",
    exact: true,
  });
  await button(review, "Confirm Job Receive").click();
  await expect(
    page.getByRole("dialog", { name: "Job receipt", exact: true }),
  ).toBeVisible();
  const output = (
    await db.query(
      "select id,barcode,metadata from inventory_units where product_id=$1 and company_entity_id=$2 and status='reserved' and metadata->>'salesOrder'=$3 and metadata->>'salesOrderLine'=$4 order by barcode",
      [product, branch, orderId, custom.id],
    )
  ).rows;
  assert.equal(output.length, 2);
  assert.equal(new Set(output.map((row) => row.barcode)).size, 2);
  for (const row of output) {
    assert.equal(row.metadata.productionOrder, planId);
    assert.equal(
      row.metadata.productionOrderItem,
      allocation.production_item_id,
    );
    assert.equal(row.metadata.productionJob, issued.id);
    assert(row.metadata.receiptId);
  }
  const before = await progressState();
  const finalId = id(),
    final = structuredClone(command);
  final.id = finalId;
  final.eventId = id();
  final.document.id = finalId;
  final.document.document.id = finalId;
  final.document.document.lines = output.map((row) => ({
    id: id(),
    pid: product,
    name: custom.name,
    code,
    qty: 1,
    unit: "pcs",
    rate: 4000,
    stockId: row.id,
    stockBarcode: row.barcode,
    stockRevision: Number(row.metadata.pieceRevision || 0),
    pieceSerialized: true,
    pieceColour: row.metadata.pieceColour || "Maroon",
    handover: "Collect later",
    handoverExplicit: true,
    tax_profile: JSON.stringify(profile),
    sourceSalesOrderId: orderId,
    sourceSalesOrderLineId: custom.id,
    sourceSalesOrderRevision: before.order.revision,
    sourceMatchAcknowledged: true,
  }));
  final.document.advanceAllocations = [
    { id: before.advances[0].id, amount: 1000 },
  ];
  final.document.payments = [{ id: id(), mode: "UPI", amount: 7000 }];
  const last = await post("/api/sales/visits", final);
  assert.equal(Number(last.total), 8000);
  assert.equal(
    (await post("/api/sales/visits", final)).invoice_number,
    last.invoice_number,
  );
  assert.equal(await invoiceCount(), 2);
  const after = await progressState();
  assert.equal(after.advances[0].remaining, 0);
  assert.deepEqual(
    after.order.lines.map((l) => l.invoiced),
    [2, 1, 2],
  );
  await page.goto(base + progress);
  await page
    .getByRole("link", { name: new RegExp(last.invoice_number) })
    .click();
  const document = page.locator('[data-figma-node="2960:32666"]');
  await expect(document).toContainText(customer.name);
  for (const [label, value] of [
    ["Finished custom lehengas", "₹8,000"],
    ["Advance applied", "₹1,000"],
    ["UPI received", "₹7,000"],
    ["Outstanding", "₹0"],
  ]) {
    await expect(
      document
        .locator("dl > div")
        .filter({ has: page.locator("dt", { hasText: label }) })
        .locator("dd"),
    ).toHaveText(value);
  }
  await capture("2960:32666", document.getByText("Handover pending."));
  await button(document, "Done").click();
  await expect(
    page.getByRole("link", { name: new RegExp(last.invoice_number) }),
  ).toBeVisible();
  await page.locator('a[href*="visit=' + saleId + '"]').click();
  await expect(page.locator('[data-figma-node="2960:32404"]')).toContainText(
    "₹2,730",
  );
  console.log(
    "PASS remaining demand saved and restored, one linked production issue, two original received pieces invoiced once for ₹8,000. Both documents retain their independent amounts and handovers.",
  );
};
