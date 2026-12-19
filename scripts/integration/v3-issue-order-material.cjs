const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { expect } = require("@playwright/test");

exports.issueOrderMaterial = async function ({
  page,
  db,
  group,
  branch,
  location,
  planId,
  worker = "Ramesh",
}) {
  const material = randomUUID(),
    stock = randomUUID();
  await db.query(
    "insert into external_parties(id,name,party_type,metadata,business_group_id) values($1,$4,'karigar',$2,$3)",
    [
      randomUUID(),
      { workerType: "Individual", workTypes: ["Stitching"] },
      group,
      worker,
    ],
  );
  await db.query(
    "insert into products(id,business_group_id,current_entity_id,title,sku,status,category) values($1,$2,$3,'Cotton lining',$4,'active','Material')",
    [material, group, branch, "LIN-" + material],
  );
  await db.query(
    "insert into inventory_units(id,product_id,sku,quantity,status,location_id,company_entity_id,metadata) values($1,$2,$3,5,'in_stock',$4,$5,$6)",
    [stock, material, "LIN-" + material, location, branch, { unit: "m" }],
  );
  const button = (scope, name) =>
    scope.getByRole("button", { name, exact: true });
  await page.getByRole("button", { name: /Create Job Issue/i }).click();
  const job = page.getByRole("dialog", { name: "Job Issue", exact: true });
  await job.getByRole("button", { name: /^Edit issue details for/ }).click();
  await job
    .getByLabel("Issue name", { exact: true })
    .fill("Aditi · lehenga stitching");
  await job
    .getByRole("button", { name: /Karigar Search name or phone/ })
    .click();
  const people = page.getByRole("dialog", { name: "Select karigar" });
  await people.getByRole("button", { name: new RegExp(worker) }).click();
  await button(people, "Use selected karigar").click();
  await job.getByLabel("Issue date", { exact: true }).fill("2026-11-03");
  await job.getByLabel("Due date", { exact: true }).fill("2026-12-03");
  await job.getByLabel("Issue source location").selectOption(location);
  await button(job, "Done editing").click();
  await button(job, "Add material").click();
  const picker = page.getByRole("dialog", {
    name: "Add material",
    exact: true,
  });
  await picker.getByRole("button", { name: /Cotton lining/ }).click();
  await picker
    .getByRole("spinbutton", { name: "Send material quantity" })
    .fill("1");
  await button(picker, "Add to Job Issue").click();
  await button(job, "Confirm Job Issue").click();
  await expect(
    page.getByRole("dialog", { name: "Job Issue recorded" }),
  ).toBeVisible();
  const readJob = async () =>
    (
      await db.query(
        "select workspace from production_jobs where company_entity_id=$1 and status='active'",
        [branch],
      )
    ).rows[0].workspace;
  const issued = await readJob();
  const planned = issued.orderGroups.find((g) => g.orderId === planId);
  assert(planned);
  return { material, issued, planned, readJob };
};
