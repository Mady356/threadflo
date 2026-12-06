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
  const product = (await db.query(
    "select title from products where id=$1", [original.product_id],
  )).rows[0];
  assert(product?.title);
  assert(piece.size, "The purchased variant has a recorded size");
  const saved = async () => (
    await db.query(
      "select document from sales_visits where id=$1 and company_entity_id=$2",
      [visit, branch],
    )
  ).rows[0]?.document?.document?.lines || [];
  await page.goto(base + "/sales?visit=" + visit);
  const enter = page.getByRole("button", { name: "Scan sales item", exact: true });
  const scanner = page.getByRole("dialog", { name: "Scan for Sales", exact: true });
  const field = scanner.getByRole("textbox", { name: "Label or item code", exact: true });
  const action = name => scanner.getByRole("button", { name, exact: true });
  const add = action("Add to sale");
  const cartBar = page.getByRole("button", { name: /View cart/i });
  const find = async value => {
    await field.fill(value);
    await action("Find").click();
  };
  await enter.click();
  const unknown = "UNMATCHED-" + randomUUID();
  await find(unknown);
  await expect(scanner).toContainText(/code not found|unknown code/i);
  await expect(field).toHaveValue(unknown);
  await expect(add).toHaveCount(0);
  await find(original.barcode);
  await expect(add).toBeEnabled();
  await expect(scanner).toContainText(product.title);
  await expect(scanner).toContainText(original.barcode);
  await expect(scanner).toContainText("CK18-NV-L");
  await expect(scanner.getByText(
    `Piece · ${original.barcode} · Size ${piece.size}`, { exact: true },
  )).toBeVisible();
  await expect(scanner).toContainText(/camera paused/i);
  await capture(
    "3022:1507",
    "Eligible permanent piece from a posted Purchase, reviewed before adding",
    add,
  );
  await action("Close scanner").click();
  await expect(scanner).toHaveCount(0);
  await expect(cartBar).toHaveCount(0);
  assert.deepEqual(await saved(), []);

  await enter.click();
  await find(original.barcode);
  await expect(add).toBeEnabled();
  await field.fill(before[1].barcode);
  await expect(add).toHaveCount(0);
  assert.deepEqual(await saved(), []);
  await find(original.barcode);
  await add.click();
  await expect(scanner).toContainText(/added to sale/i);
  await expect(scanner).toContainText(original.barcode);
  await find(original.barcode);
  await expect(scanner).toContainText(/already in (?:this |the )?sale/i);
  await expect(add).toHaveCount(0);
  await action("Close scanner").click();
  await expect(cartBar.first()).toBeVisible();
  const persistedLines = async () => (await saved()).map(line => ({
    stock: line.stockId, barcode: line.stockBarcode, product: line.pid, quantity: Number(line.qty),
  }));
  const expected = [{ stock: original.id, barcode: original.barcode, product: original.product_id, quantity: 1 }];
  await expect.poll(persistedLines, { timeout: 30000 }).toEqual(expected);
  await page.reload();
  await expect(cartBar.first()).toBeVisible();
  assert.deepEqual(await persistedLines(), expected);
  assert.deepEqual(await rows(), before);
  console.log(
    "PASS reviewed and added one original purchased barcode to a saved Sales cart. Changing labels and cancellation cleared the review, duplicate add was refused, and original stock was unchanged.",
  );
};
