const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { expect } = require("@playwright/test");

exports.verify = async function ({
  page,
  context,
  db,
  base,
  branch,
  job,
  capture,
}) {
  const [issue] = (
    await db.query(
      "select id,slip_number from job_issue_slips where job_id=$1",
      [job.id],
    )
  ).rows;
  const [receipt] = (
    await db.query(
      "select id,workspace_lines from job_receive_records where job_id=$1 order by created_at desc",
      [job.id],
    )
  ).rows;
  const consumed = receipt.workspace_lines.filter((l) => l.kind === "consumed");
  assert.deepEqual(
    consumed.map((row) => [row.name, row.quantity]),
    [
      ["Cotton kurta", 6],
      ["Red dupatta", 4],
    ],
  );
  const register = base + "/more/production?tab=issues";
  await page.goto(register);
  await expect(
    page.getByRole("heading", { name: "Production records", exact: true }),
  ).toBeVisible();
  const link = page
    .locator(".tf-directory-row")
    .filter({ hasText: /Receipt ·/i })
    .first();
  await expect(link).toHaveAttribute("href", new RegExp(receipt.id));
  const request =
    "/api/workspace/production-records?" +
    new URLSearchParams({ entity: branch, kind: "receipt", id: receipt.id });
  const response = await context.request.get(base + request);
  assert.equal(
    response.status(),
    200,
    "Read receipt through its scoped register",
  );
  const record = await response.json();
  assert.equal(record.job.id, job.id);
  assert.equal(record.issue.id, issue.id);
  assert.deepEqual(
    record.receiptLines.map((l) => [l.name, l.quantity]),
    receipt.workspace_lines.map((l) => [l.name, l.quantity]),
  );
  const other = await context.request.get(
    base + request.replace("entity=" + branch, "entity=" + randomUUID()),
  );
  assert([400, 403, 404].includes(other.status()));
  const foreign = await db.query(
    "select r.id from job_receive_records r join production_jobs j on j.id=r.job_id where j.business_group_id <> (select business_group_id from production_jobs where id=$1) limit 1",
    [job.id],
  );
  if (foreign.rows.length) {
    const outside = await context.request.get(base + request.replace(receipt.id, foreign.rows[0].id));
    assert.equal(outside.status(), 404, "Foreign receipt unavailable inside the active branch");
  }
  await link.click();
  const body = page.locator(".more-history-receipt");
  for (const line of consumed) {
    await expect(
      body
        .locator(".more-history-fact")
        .filter({ hasText: line.name + " used" }),
    ).toContainText(line.quantity + " pcs");
  }
  for (const item of ["Embroidered kurta", "Tasselled dupatta"])
    await expect(body).toContainText(item);
  await expect(body).toContainText("Showroom");
  await capture(
    "2967:39803",
    page.getByRole("button", { name: "Share receipt", exact: true }),
  );
  const sourcePdf = await context.request.get(
    base +
      "/api/share/production/jobs/" +
      job.id +
      "/receipt?" +
      new URLSearchParams({ entity: branch, receipt: receipt.id }),
  );
  assert.equal(sourcePdf.status(), 200);
  assert.equal((await sourcePdf.body()).subarray(0, 5).toString(), "%PDF-");
  await body.getByRole("link", { name: /Original issue/ }).click();
  await expect(
    page.getByRole("heading", { name: "Job details", exact: true }),
  ).toBeVisible();
  const lines = page.locator(".more-history-line");
  await expect(lines.filter({ hasText: "Cotton kurta" })).toContainText(
    "6 given · 0 returned · 6 consumed",
  );
  await expect(lines.filter({ hasText: "Red dupatta" })).toContainText(
    "4 given · 0 returned · 4 consumed",
  );
  const openSlip = page.getByRole("button", {
    name: "View issue slip",
    exact: true,
  });
  await capture("2967:39848", openSlip);
  await openSlip.click();
  const slip = page.getByRole("dialog", { name: "Issue slip", exact: true });
  const pdf = slip.getByRole("checkbox", { name: /Issue slip/ }),
    original = slip.getByRole("checkbox", { name: /Reference-front.png/ });
  await expect(pdf).toBeChecked();
  await expect(original).not.toBeChecked();
  const paper = slip.locator(".production-slip-document");
  await expect(paper).toContainText(issue.slip_number);
  await expect(paper).toContainText("Cotton kurta");
  await expect(paper).toContainText("Red dupatta");
  await expect(paper).toHaveCSS("border-radius", "12px");
  await expect(pdf).toHaveCSS("appearance", "none");
  await capture("2965:39342", original);
  await pdf.uncheck();
  await expect(
    slip.getByRole("button", { name: "Share selected files" }),
  ).toBeDisabled();
  await original.check();
  await expect(
    slip.getByRole("button", { name: "Share selected files" }),
  ).toBeEnabled();
  await slip.getByRole("button", { name: "Done", exact: true }).click();
  const planLink = page.getByRole("link", { name: /PRD-101/ });
  await planLink.click();
  const plan = record.groups.find((g) => g.snapshot.reference === "PRD-101");
  assert(plan);
  await expect(
    page.getByRole("heading", { name: "Production Order", exact: true }),
  ).toBeVisible();
  for (const item of plan.snapshot.items) {
    await expect(
      page.locator(".more-history-line").filter({ hasText: item.description }),
    ).toContainText(item.quantity + " " + item.unit);
  }
  await capture(
    "2967:39915",
    page.getByRole("heading", { name: "Issued work" }),
  );
  await page.getByRole("link", { name: new RegExp(issue.slip_number) }).click();
  await expect(openSlip).toBeVisible();
  assert.equal(
    (
      await db.query(
        "select count(*)::int n from job_receive_records where job_id=$1",
        [job.id],
      )
    ).rows[0].n,
    1,
  );
  console.log(
    "PASS historical receipt, completed issue, retained original slip and immutable plan; exactly one recorded receipt after navigation.",
  );
};
