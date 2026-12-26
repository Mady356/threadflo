const assert = require("node:assert/strict");
const { issueOrderMaterial } = require("./v3-issue-order-material.cjs");
const { expect } = require("@playwright/test");

exports.verify = async function ({
  base,
  page,
  context,
  db,
  group,
  branch,
  location,
  orderId,
  sourceLine,
  planId,
  capture,
}) {
  const { material, issued, planned, readJob } = await issueOrderMaterial({
    page,
    db,
    group,
    branch,
    location,
    planId,
  });
  const button = (scope, name) =>
    scope.getByRole("button", { name, exact: true });
  const original = planned.snapshot.items[0].instructions;
  assert.match(original.text, /full sleeves/);
  assert.equal(original.version, 1);
  const snapshots = async () =>
    (
      await db.query(
        "select (select count(*)::int from inventory_movements where product_id=$1) movements,(select count(*)::int from job_issue_slips where job_id=$2) slips,(select count(*)::int from job_receive_records where job_id=$2) receipts",
        [material, issued.id],
      )
    ).rows[0];
  const before = await snapshots();
  assert.equal(before.slips, 1);
  assert.equal(before.receipts, 0);
  await page.goto(base + "/sales/orders?id=" + orderId + "&actions=1");
  await page.getByRole("button", { name: /Change instructions/i }).click();
  const instruction = page.getByLabel("New instructions", { exact: true });
  await instruction.fill("3/4 sleeves");
  // The work is already with a karigar, so "Save change" first shows what is affected.
  await button(page, "Save change").click();
  await expect(
    page.getByRole("heading", { name: "Change order", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".sales-v2-order-revision")).toContainText(
    "JI-" + issued.reference.slice(-6),
  );
  await expect(page.locator(".sales-v2-order-revision")).toContainText(
    "3/4 sleeves",
  );
  const save = button(page, "Save change");
  const issueLink = page.getByRole("link", {
    name: new RegExp("JI-" + issued.reference.slice(-6)),
  });
  await expect(issueLink).toHaveAttribute("target", "_blank");
  const linkedURL = new URL(await issueLink.getAttribute("href"), base);
  assert.equal(linkedURL.searchParams.get("job"), issued.id);
  assert.equal(linkedURL.searchParams.get("entity"), branch);
  const linked = await context.request.get(
    base +
      "/api/production/workspace?" +
      new URLSearchParams({ entity: branch, id: issued.id }),
  );
  assert.equal(linked.status(), 200);
  assert.equal((await linked.json()).job.id, issued.id);
  await capture("2957:28805", save);
  await button(page, "Back to edit").click();
  await expect(instruction).toHaveValue("3/4 sleeves");
  await button(page, "Save change").click();
  await expect(
    page.getByRole("heading", { name: "Change order", exact: true }),
  ).toBeVisible();
  await save.click();
  // A saved change goes straight back to the Sales Order.
  await expect(
    page.getByRole("heading", { name: "Sales Order", exact: true }),
  ).toBeVisible();
  const changed = (
    await db.query(
      "select document from sales_orders where id=$1 and company_entity_id=$2",
      [orderId, branch],
    )
  ).rows[0].document.lines.find((l) => l.id === sourceLine);
  assert.equal(changed.instructionVersion, 2);
  assert.equal(changed.instructions, "3/4 sleeves");
  assert.deepEqual(
    (await readJob()).orderGroups.find((g) => g.orderId === planId).snapshot,
    planned.snapshot,
  );
  assert.deepEqual(await snapshots(), before);
  console.log(
    "PASS the requested sleeve revision reached version two, while the issued worker still has version one and stock, receipts and issue slips retain their original counts.",
  );
};
