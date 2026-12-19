const assert = require("node:assert/strict");
const { expect } = require("@playwright/test");

exports.verifyCancellation = async function ({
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
}) {
  const readLedger = async () =>
    (
      await db.query(
        "select (select count(*)::int from job_issue_slips where job_id=$1) slips, (select count(*)::int from job_receive_records where job_id=$1) receipts, (select count(*)::int from inventory_movements where from_entity_id=$2 or to_entity_id=$2) movements",
        [issued.id, branch],
      )
    ).rows[0];
  const orderURL = base + "/sales/orders?id=" + orderId;
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.goto(orderURL + "&actions=1");
  await page
    .getByRole("button", { name: "Cancel remaining", exact: true })
    .click();
  const task = page.getByRole("dialog", {
    name: "Cancel order items",
    exact: true,
  });
  const ready = task.getByRole("button", { name: /Ready-made item/ });
  const custom = task.getByRole("button", { name: /Custom item/ });
  await expect(ready).toHaveAttribute("aria-pressed", "true");
  await expect(custom).toHaveAttribute("aria-pressed", "true");
  await expect(task.getByText("3 pcs · unaffected")).toBeVisible();
  await expect(
    task.getByRole("link", { name: /Linked Production/ }),
  ).toHaveAttribute("href", new RegExp(planId));
  await expect(
    task.getByRole("link", { name: /Unapplied advance/ }),
  ).toContainText("₹1,000");
  await capture("2957:28847", button("Record cancellation"));
  await ready.click();
  await expect(button("Record cancellation")).toBeDisabled();
  await button("Keep order open").click();
  const before = await progressState();
  assert.equal(before.order.status, "open");
  assert.equal(before.advances[0].remaining, 1000);
  const ledger = await readLedger();
  assert.equal(ledger.slips, 1);
  await page.goto(orderURL + "&cancel=1");
  await expect(task).toBeVisible();
  await button("Record cancellation").click();
  await expect(
    page.getByRole("heading", { name: "Order cancellation", exact: true }),
  ).toBeVisible();
  const after = await progressState();
  assert.equal(after.order.status, "cancelled");
  assert.deepEqual(
    after.order.lines.map((l) => l.invoiced),
    [2, 1, 0],
  );
  assert.deepEqual(
    after.order.lines.map((l) => l.cancelled),
    [1, 0, 1],
  );
  assert.equal(after.advances[0].remaining, 1000);
  assert.equal(await invoiceCount(), 1);
  assert.deepEqual(await readLedger(), ledger);
  assert.equal(
    (
      await db.query("select status from production_jobs where id=$1", [
        issued.id,
      ])
    ).rows[0].status,
    "active",
  );
  console.log(
    "PASS cancelled one custom and one ready-made outstanding piece. The three invoiced pieces, unapplied advance, active job, issue slip and stock history were preserved.",
  );
};
