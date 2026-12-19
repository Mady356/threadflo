const assert = require("node:assert/strict");
const { expect: assertions } = require("@playwright/test");
const expect = assertions.configure({ timeout: 20000 });

/** Drop only the acknowledgement after the actual local checkout has run. */
exports.verify = async function verify({
  page,
  base,
  db,
  cart,
  stock,
  capture,
}) {
  const button = (scope, name) =>
    scope.getByRole("button", { name, exact: true });
  await page.goto(base + "/sales?visit=" + cart + "&checkout=1");
  await button(
    page.getByRole("region", { name: "Invoice checkout" }),
    "Review invoice",
  ).click();
  const review = page.getByRole("dialog", {
    name: "Review invoice",
    exact: true,
  });
  await expect(review).toContainText("₹2,100");
  let original, responseStatus, responseError;
  const pattern = "**/api/sales/visits";
  const loseAck = async (route) => {
    const req = route.request();
    const payload = req.method() === "POST" ? req.postDataJSON() : null;
    if (payload?.action !== "confirm" || payload.id !== cart)
      return route.continue();
    assert(!original, "Only one submission may be made");
    original = payload.eventId;
    const result = await route.fetch();
    responseStatus = result.status();
    if (!result.ok()) responseError = (await result.json()).error;
    await route.abort("connectionreset");
  };
  await page.route(pattern, loseAck);
  try {
    await button(review, "Finalize invoice").click();
    const safeguard = page.locator(".tf-invoice-safeguard");
    await expect(safeguard).toBeVisible();
    assert.equal(responseStatus, 200, responseError || "Local invoice commit");
    await expect(safeguard.locator("header")).toContainText(
      "Original checkout · ₹2,100",
    );
    await expect(safeguard).toContainText("2 Cotton kurtas");
    await capture("2956:29151");
    await button(safeguard, "Check invoice status").click();
    await expect(safeguard).toHaveCount(0);
  } finally {
    await page.unroute(pattern, loseAck);
  }
  async function effects() {
    return (
      await db.query(
        "select v.document #>> '{document,h,issued_invoice_number}' as invoice_number,v.status,v.total,v.paid,(select count(*)::int from sales_visit_events e where e.visit_id=v.id and e.id=$2) as original,(select quantity from inventory_units where id=$3) as remaining from sales_visits v where v.id=$1",
        [cart, original, stock],
      )
    ).rows[0];
  }
  const before = await effects();
  assert.equal(before.status, "confirmed");
  assert.equal(before.original, 1);
  assert.equal(Number(before.total), 2100);
  assert.equal(Number(before.paid), 2100);
  assert.equal(Number(before.remaining), 0);
  await page.goto(base + "/more");
  await page.getByRole("link", { name: "Sales invoices", exact: true }).click();
  await page
    .locator(".sales-v2-index-row")
    .filter({ hasText: before.invoice_number })
    .click();
  const record = page.getByRole("dialog", {
    name: "Invoice record",
    exact: true,
  });
  await expect(record).toContainText("Cotton kurta");
  await expect(record).toContainText("₹2,100");
  await expect(
    record.getByRole("link", { name: /Return goods/ }),
  ).toHaveAttribute("href", new RegExp(cart));
  await expect(
    record.getByRole("link", { name: /Exchange item/ }),
  ).toHaveAttribute("href", new RegExp(cart));
  await capture("2960:33102");
  await record.getByRole("button", { name: /^View invoice/ }).click();
  await expect(
    page.getByRole("heading", { name: "Invoice", exact: true }),
  ).toBeVisible();
  assert.deepEqual(await effects(), before);
  console.log(
    "PASS acknowledged loss after genuine ₹2,100 local checkout. The read reconciled the original event, retained the single stock issue and opened the linked invoice and return actions.",
  );
};
