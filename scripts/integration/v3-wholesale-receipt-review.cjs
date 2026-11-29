const assert = require("node:assert/strict");
const { expect: assertions } = require("@playwright/test");
const expect = assertions.configure({ timeout: 20000 });

exports.verify = async function verify({
  page,
  base,
  db,
  cart,
  customer,
  items,
  capture,
}) {
  const getButton = (scope, name) =>
    scope.getByRole("button", { name, exact: true });
  await page.goto(base + "/sales?visit=" + cart + "&checkout=1");
  await getButton(
    page.getByRole("region", { name: "Invoice checkout" }),
    "Review invoice",
  ).click();
  const review = page.getByRole("dialog", {
    name: "Review invoice",
    exact: true,
  });
  await expect(review).toContainText("₹32,000");
  await getButton(review, "Finalize invoice").click();
  const original = async () =>
    (
      await db.query(
        "select event_id,reference,snapshot,amount,due_after from sales_collection_documents where visit_id=$1",
        [cart],
      )
    ).rows;
  await expect.poll(async () => (await original()).length).toBe(1);
  const [receipt] = await original();
  assert.equal(receipt.snapshot.origin, "invoice_issue");
  assert.equal(Number(receipt.amount), 12000);
  assert.equal(Number(receipt.due_after), 20000);
  assert.deepEqual(
    Object.fromEntries(receipt.snapshot.methods.map((p) => [p.mode, p.amount])),
    { UPI: 10000, "Bank transfer": 2000 },
  );
  const stock = await db.query(
    "select quantity from inventory_units where id=any($1::uuid[])",
    [items.map((item) => item.stockId)],
  );
  assert.deepEqual(
    stock.rows.map((row) => Number(row.quantity)),
    [0, 0],
  );
  await page.goto(base + "/more/customers/" + customer);
  await page
    .getByRole("link", { name: /Customer account|View account|^Account/ })
    .first()
    .click();
  const account = page.locator('[data-figma-node="2959:31196"]');
  await expect(account).toContainText("₹32,000");
  await expect(account).toContainText("₹20,000");
  await expect(account).toContainText("₹12,000");
  await expect(account).toContainText("40 pcs");
  const link = account.getByRole("link", {
    name: new RegExp(receipt.reference),
  });
  await expect(link).toContainText("UPI ₹10,000 + Bank ₹2,000");
  await expect(link.locator(".tf-directory-value")).toHaveText("₹12,000");
  await expect(account.locator(".tf-directory-row").first()).toContainText(receipt.snapshot.invoice);
  await capture("2959:31196");
  await link.click();
  const doc = page.locator('[data-figma-node="2967:41471"]');
  await expect(doc).toContainText(receipt.reference);
  for (const [method, value] of [
    ["UPI", "₹10,000"],
    ["Bank", "₹2,000"],
    ["Outstanding after receipt", "₹20,000"],
  ]) {
    await expect(
      doc
        .locator("dl > div")
        .filter({ has: page.getByText(method, { exact: true }) }),
    ).toContainText(value);
  }
  await capture("2967:41471");
  await getButton(doc, "Share receipt").click();
  await expect(
    page.getByRole("dialog", { name: "Share receipt" }),
  ).toBeVisible();
  await page
    .getByRole("dialog", { name: "Share receipt" })
    .getByRole("button", { name: /Close/ })
    .click();
  await getButton(doc, "Done").click();
  await expect(account).toBeVisible();
  await page.getByRole("link", { name: "Record payment", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Record payment", exact: true }),
  ).toBeVisible();
  assert.deepEqual(await original(), [receipt]);
  console.log(
    "PASS forty issued pieces, one ₹12,000 original split receipt, ₹20,000 due and linked, read-only account navigation.",
  );
};
