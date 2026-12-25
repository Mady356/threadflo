const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { expect: assertions } = require("@playwright/test");
const { BitArray, Code128Reader } = require("@zxing/library");
const expect = assertions.configure({ timeout: 30000 });

exports.issuedLabel = async function ({
  base,
  page,
  context,
  purchaseId,
  before,
  db,
  actor,
  location,
  output,
}) {
  const response = await context.request.get(
    base + "/api/retail/purchase-labels?scope=all&purchase=" + purchaseId,
  );
  assert.equal(response.status(), 200);
  const { units } = await response.json();
  assert.deepEqual(
    units.map((u) => u.barcode).sort(),
    before.map((u) => u.barcode).sort(),
  );
  const device = randomUUID(),
    printer = randomUUID();
  await db.query(
    "insert into bridge_devices(id,business_id,location_id,name,os,secret_hash) values($1,$2,$3,'Isolated offline label fixture','macos',$4)",
    [device, actor.businessId, location.id, randomUUID()],
  );
  await db.query(
    "insert into printers(id,business_id,location_id,device_id,system_name,display_name,purpose,language,status) values($1,$2,$3,$4,$5,'Offline fixture','labels','tspl','offline')",
    [printer, actor.businessId, location.id, device, "FIXTURE-" + printer],
  );
  await page.goto(base + "/r/" + purchaseId);
  await page.getByRole("button", { name: /Print labels Choose/ }).click();
  await page
    .getByRole("combobox", { name: "Printer / size", exact: true })
    .selectOption(printer + ":100x50");
  await page
    .getByRole("button", { name: "Print 4 labels", exact: true })
    .click();
  const label = page.getByRole("img", { name: /^Piece code / }).first();
  await expect(label).toBeVisible();
  // Sample the actual preview ink. Its accessibility label and printed text are not decoder inputs.
  const pixels = await label.evaluate(async (svg) => {
    const copy = svg.cloneNode(true);
    const width = Math.ceil(svg.viewBox.baseVal.width) * 3;
    copy.setAttribute("width", width);
    copy.setAttribute("height", "120");
    copy.setAttribute("color", "black");
    const image = new Image();
    image.src =
      "data:image/svg+xml;charset=utf-8," +
      encodeURIComponent(new XMLSerializer().serializeToString(copy));
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = 120;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, width, 120);
    ctx.drawImage(image, 0, 0, width, 120);
    const row = ctx.getImageData(0, 60, width, 1).data;
    return Array.from({ length: width }, (_, i) => row[i * 4] < 128);
  });
  const row = new BitArray(pixels.length);
  pixels.forEach((black, x) => {
    if (black) row.set(x);
  });
  const code = new Code128Reader().decodeRow(0, row).getText();
  assert.equal(code, (await db.query("select code from piece_codes where barcode=$1", [units[0].barcode])).rows[0].code);
  await page.screenshot({
    path: path.join(output, "purchase-label-preview.png"),
  });
  const queued = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === "/api/retail/purchase-labels" &&
      r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Print labels", exact: true }).click();
  const receipt = await queued;
  assert(
    receipt.ok(),
    "Queue the four issued labels on the isolated offline printer",
  );
  await expect(page.getByText("Labels queued", { exact: true })).toBeVisible();
  const jobs = (
    await db.query(
      "select id,status,payload from print_jobs where entity_id=$1 and printer_id=$2",
      [purchaseId, printer],
    )
  ).rows;
  assert.equal(jobs.length, 1);
  const codes = jobs[0].payload.map((row) => row.fields.barcode).sort();
  assert.deepEqual(codes, before.map((row) => row.barcode).sort());
  await fs.writeFile(
    path.join(output, "issued-labels.json"),
    JSON.stringify(
      {
        paper: "100x50",
        printer: "isolated offline",
        purchaseId,
        job: jobs[0].id,
        status: jobs[0].status,
        barcodes: codes,
        decodedPreview: code,
        physicalOutput: "NOT_RUN",
      },
      null,
      2,
    ) + "\n",
  );
  return before.find((item) => item.barcode === code);
};

exports.reviewDestinations = async function ({
  base,
  page,
  db,
  actor,
  branch,
  location,
  original,
  product,
  legacy,
  output,
}) {
  const { blankJob } = require("tsx/cjs/api").require(
    "../../lib/production/workspace.ts",
    __filename,
  );
  const job = blankJob(randomUUID(), branch, new Date().toISOString());
  // The slip belongs to issued work. A draft opens the Send work editor.
  job.status = "active";
  job.source = location.id;
  job.process = "Stitching";
  const slip = "ISSUE-047";
  await db.query(
    "insert into production_jobs(id,business_group_id,company_entity_id,product_id,stage,status,workspace,created_by) values($1,$2,$3,$4,'karigar','active',$5,$6)",
    [job.id, actor.businessId, branch, original.product_id, job, actor.id],
  );
  await db.query(
    "insert into job_issue_slips(job_id,slip_number,instructions) values($1,$2,'Synthetic scanner acceptance')",
    [job.id, slip],
  );
  const go = async (workflow) => {
    await page.goto(
      base + (workflow === "find" ? "/scan" : "/production?entity=" + branch),
    );
    if (workflow === "production")
      await page
        .getByRole("button", { name: "Scan job slip", exact: true })
        .click();
  };
  const find = async (code) => {
    const scanner = page.getByRole("dialog");
    await scanner
      .getByRole("textbox", { name: "Label or item code" })
      .fill(code);
    await scanner.getByRole("button", { name: "Find", exact: true }).click();
  };
  const destinations = [];
  const traffic = [];
  page.on("response", (response) => {
    const u = new URL(response.url());
    if (
      ["/api/workspace/bootstrap", "/api/scanner/resolve"].includes(u.pathname)
    )
      traffic.push({
        path: u.pathname,
        code: u.searchParams.get("code"),
        status: response.status(),
      });
  });
  for (const [workflow, code, id, name] of [
    ["find", legacy.barcode.toLowerCase(), legacy.id, legacy.name],
    ["find", "fic-a-01", legacy.productId, legacy.name],
    ["find", original.barcode, original.id, product.title],
    ["production", original.barcode, original.id, product.title],
  ]) {
    const proof = await page
      .context()
      .request.get(
        base +
          "/api/scanner/resolve?" +
          new URLSearchParams({ workflow, code, entity: branch }),
      );
    assert.equal(
      proof.status(),
      200,
      "Connected resolver HTTP status for " + workflow + " " + code,
    );
    const resolved = await proof.json();
    assert.equal(resolved.kind, "match", workflow + " " + code);
    assert.equal(resolved.record.id, id);
    await go(workflow);
    await find(code);
    const details = page.locator(".scan-record");
    try {
      await expect(
        details.getByRole("heading", { name, exact: true }),
      ).toBeVisible();
    } catch (error) {
      await fs.writeFile(
        path.join(output, "lookup-traffic.json"),
        JSON.stringify(traffic, null, 2),
      );
      throw error;
    }
    await expect(details).toContainText(
      code.toUpperCase() === original.barcode.toUpperCase()
        ? original.barcode
        : code.toUpperCase(),
    );
    assert.equal(new URL(page.url()).pathname, "/scan/item/" + id);
    destinations.push({ workflow, code, id });
    if (workflow === "production")
      await page.screenshot({
        path: path.join(output, "production-issued-piece.png"),
      });
  }
  await go("production");
  await find(slip);
  await expect(
    page.getByRole("heading", { name: job.reference, exact: true }),
  ).toBeVisible();
  assert.equal(new URL(page.url()).searchParams.get("job"), job.id);
  await fs.writeFile(
    path.join(output, "connected-labels.json"),
    JSON.stringify(
      {
        purchasePiece: original,
        location: location.id,
        destinations,
        slip,
        job: job.id,
      },
      null,
      2,
    ) + "\n",
  );
};
