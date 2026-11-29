const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { expect } = require("@playwright/test");

exports.verify = async function ({
  base,
  page,
  capture,
  db,
  context,
  purchaseId,
  branch,
  location,
}) {
  const rows = async () =>
    (
      await db.query(
        "select id,barcode,product_id,status,quantity from inventory_units where company_entity_id=$1 and location_id=$2 and metadata->>'purchaseId'=$3 order by id",
        [branch, location.id, purchaseId],
      )
    ).rows;
  const before = await rows();
  assert.equal(before.length, 4);
  const original = before[0],
    visit = randomUUID();
  const authorized = await context.request.get(
    base +
      "/api/sales/pieces?" +
      new URLSearchParams({
        entity: branch,
        location: location.id,
        barcode: original.barcode,
      }),
  );
  assert.equal(authorized.status(), 200);
  const [piece] = (await authorized.json()).pieces;
  assert.equal(piece.id, original.id);
  assert.equal(piece.serialized, true);
  assert.equal(piece.colour, "Navy");
  const gotoSales = () => page.goto(base + "/sales?visit=" + visit);
  await gotoSales();
  const enter = page.getByRole("button", {
    name: "Scan sales item",
    exact: true,
  });
  await enter.click();
  const scanner = page.getByRole("dialog", { name: "Scan piece", exact: true });
  const field = scanner.getByLabel("Type permanent ID instead", {
    exact: true,
  });
  const action = (name) => scanner.getByRole("button", { name, exact: true });
  const cartBar = page.getByRole("button", { name: /View cart/i });
  const status = scanner.locator(".sales-scanner-notice");
  const find = async (value) => {
    await field.fill(value);
    await action("Find label").click();
  };
  await find("UNMATCHED-" + randomUUID());
  await expect(status).toContainText("No item added");
  await find(original.barcode);
  await expect(status).toContainText("Matched " + original.barcode);
  await expect(status).toContainText("CK18-NV-L");
  await expect(status).toContainText("Size " + piece.size);
  await expect(scanner.getByRole("img", {name:"Barcode " + original.barcode,exact:true})).toBeVisible();
  await expect(action("Start camera")).toBeVisible();
  await capture(
    "2956:28109",
    "Verified permanent label on a posted Purchase piece",
    action("Add piece"),
  );
  await action("Back to catalogue").click();
  await expect(cartBar).toHaveCount(0);
  await enter.click();
  await find(original.barcode);
  await expect(action("Add piece")).toBeVisible();
  await field.fill(before[1].barcode);
  await expect(action("Add piece")).toHaveCount(0);
  await find(original.barcode);
  await action("Add piece").click();
  await expect(status).toContainText("Added " + original.barcode);
  await find(original.barcode);
  await expect(status).toContainText("already in the cart");
  await action("Done scanning").click();
  await expect(cartBar.first()).toBeVisible();
  const saved = async () =>
    (
      await db.query(
        "select document from sales_visits where id=$1 and company_entity_id=$2",
        [visit, branch],
      )
    ).rows[0]?.document?.document?.lines || [];
  await expect
    .poll(async () => (await saved()).map((line) => line.stockId), {
      timeout: 30000,
    })
    .toEqual([original.id]);
  assert.equal((await saved())[0].stockBarcode, original.barcode);
  await page.reload();
  await expect(cartBar.first()).toBeVisible();
  assert.deepEqual(await rows(), before);
  console.log(
    "PASS reviewed and added one original purchased barcode to a saved Sales cart. Changing labels and cancellation cleared the review, duplicate add was refused, and original stock was unchanged.",
  );
};
