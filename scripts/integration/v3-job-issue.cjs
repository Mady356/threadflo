/** Issue two real plan allocations and inspect the same worker slip and private reference. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { Client } = require("pg");
const { expect: assertions } = require("@playwright/test");
const { base, openLocalOwner } = require("./v3-local-owner.cjs");
const expect = assertions.configure({ timeout: 30000 });

async function main() {
  const [configPath, output, scenario = "two"] = process.argv.slice(2);
  assert(["one", "two", "finished", "history", "journey"].includes(scenario));
  const finished = ["finished", "history", "journey"].includes(scenario);
  const planCount = scenario === "one" ? 1 : 2;
  assert(configPath && output);
  const config = JSON.parse(await fs.readFile(configPath));
  assert(["127.0.0.1:55722", "127.0.0.1:56072"].includes(new URL(config.DB_URL).host));
  const { branch, browser, context } = await openLocalOwner(
    configPath,
    "JobIssue",
  );
  const db = new Client({ connectionString: config.DB_URL });
  try {
    await db.connect();
    const who = await context.request.get(base + "/api/auth/me");
    const group = (await who.json()).user.businessId;
    const location = (
      await db.query(
        "select id from inventory_locations where business_group_id=$1 and company_entity_id=$2 order by id limit 1",
        [group, branch],
      )
    ).rows[0].id;
    await db.query(
      "update company_entities set name='Palki Fashions' where id=$1 and business_group_id=$2",
      [branch, group],
    );
    const worker = randomUUID(),
      asset = randomUUID(),
      refs = [];
    await db.query(
      "insert into external_parties(id,name,party_type,metadata,business_group_id,phone,supplier_code) values($1,'Ramesh','karigar',$2,$3,'9899997319','KAR-021')",
      [worker, { workerType: "Individual", workTypes: ["Stitching & finishing", "Embroidery"] }, group],
    );
    const original = await fs.readFile(
      "public/visual-decomposition/kurta_front.png",
    );
    const inputRows = finished ? [
      ["Festive embroidery", "Cotton kurta", "CK18", 6, "pcs", 6, "Embroider front"],
      ["Tassel work", "Red dupatta", "RD14", 4, "pcs", 4, "Finish tassels"],
    ] : [
      [
        "Meera festive order",
        "Cotton kurta · Navy M",
        "CK18-NV-M",
        scenario === "one" ? 4 : 2,
        "pcs",
        6,
        "Embroidery and tassels",
      ],
      [
        "Stock finishing",
        "Cotton lining · White",
        "EX-LN01",
        2,
        "m",
        40,
        "Finish the lining",
      ],
    ].slice(0, planCount);
    for (const [name, item, code, qty, unit, opening, instructions] of inputRows) {
      const stock = randomUUID(),
        product = randomUUID(),
        plan = randomUUID();
      const sku = code + "-" + product.slice(0, 8);
      await db.query(
        "insert into products(id,business_group_id,sku,title,category,status,current_entity_id,metadata) values($1,$2,$3,$4,'Material','active',$5,$6)",
        [product, group, sku, item, branch, {business_product_code: code, unit}],
      );
      await db.query(
        "insert into inventory_units(id,product_id,sku,quantity,status,location_id,company_entity_id,metadata) values($1,$2,$3,$4,'in_stock',$5,$6,$7)",
        [stock, product, sku, opening, location, branch, { unit }],
      );
      if (!refs.length) {
        const staged = await context.request.post(
          base +
            "/api/production/orders/media?" +
            new URLSearchParams({ entity: branch, order: plan }),
          {
            multipart: {
              id: asset,
              file: {
                name: "Reference-front.png",
                mimeType: "image/png",
                buffer: original,
              },
            },
          },
        );
        assert(
          staged.ok(),
          "Stage order reference: " +
            (staged.ok() ? "" : (await staged.json()).error),
        );
      }
      const order = {
        id: plan,
        entity: branch,
        reference: "PRD-" + (101 + refs.length),
        name,
        workType: "Embroidery",
        due: "",
        revision: 0,
        status: "planned",
        items: [
          {
            id: randomUUID(),
            productId: product,
            description: finished ? (refs.length ? "Tasselled dupatta" : "Embroidered kurta") : item,
            quantity: qty,
            unit,
            instructions: {
              text: instructions,
              version: 1,
              attachmentIds: refs.length ? [] : [asset],
            },
          },
        ],
      };
      const saved = await context.request.post(
        base + "/api/production/orders",
        { data: { entity: branch, operationId: randomUUID(), order } },
      );
      assert(
        saved.ok(),
        "Save order: " + (saved.ok() ? "" : (await saved.json()).error),
      );
      refs.push({ name, item, stock, product, qty, unit, opening, plan, planned:order.items[0] });
    }
    const page = await context.newPage(),
      errors = [],
      captures = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const button = (scope, name) =>
      scope.getByRole("button", { name, exact: true });
    await fs.mkdir(output, { recursive: true });
    async function capture(node, target) {
      await expect(target).toBeVisible();
      await page.evaluate(async () => {
        await document.fonts.ready;
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
      });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      );
      const file = node.replace(":", "-") + ".png";
      await page.screenshot({
        path: path.join(output, file),
        animations: "disabled",
      });
      captures.push({ node, file, route: page.url().slice(base.length) });
    }
    if (scenario === "two") {
      await page.goto(base + "/production?section=orders");
      const orders = page.getByRole("region", { name: "Active orders" });
      for (const ref of refs) {
        const row = orders.getByRole("button").filter({ hasText: ref.name });
        await expect(row).toContainText("Planned");
      }
      await capture("2940:22624", button(page, "New Production Order"));
    }
    await page.goto(base + "/production");
    await button(page, "New Job Issue").click();
    const task = page.getByRole("dialog", { name: "Job Issue", exact: true });
    await task
      .getByLabel("Issue name", { exact: true })
      .fill("Ramesh · festive embroidery");
    await task
      .getByRole("button", { name: /Karigar Search name or phone/ })
      .click();
    const karigar = page.getByRole("dialog", { name: "Select karigar" });
    await capture("2940:22823", karigar.getByRole("button", { name: /Ramesh/ }));
    await karigar.getByRole("button", { name: /Ramesh/ }).click();
    await expect(karigar).toHaveCount(0);
    await task.getByLabel("Issue date", { exact: true }).fill("2026-11-03");
    await task.getByLabel("Due date", { exact: true }).fill("2026-11-08");
    await capture(
      "2940:22772",
      task.getByRole("button", { name: /Karigar Ramesh/ }),
    );
    if (scenario === "one") {
      await button(task,"Save draft").click();
      await expect(task).toHaveCount(0);
      await button(page,"New Job Issue").click();
      await expect(task.getByLabel("Issue name",{exact:true})).toHaveValue("Ramesh · festive embroidery");
      await expect(task.getByRole("button",{name:/Karigar Ramesh/})).toBeVisible();
      await expect(button(task,"Confirm Job Issue")).toBeDisabled();
    }
    const orderSearch = task.getByRole("textbox", { name: "Find Production Order", exact: true });
    await orderSearch.click();
    const orders = page.getByRole("dialog", { name: "Select Production Orders", exact: true });
    const add = button(orders, "Add selected orders");
    const first = orders.getByRole("button", { name: new RegExp(refs[0].name) });
    await expect(add).toBeDisabled();
    await first.click();
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await button(orders, "Cancel").click();
    await expect(button(task, "+ Add material")).toHaveCount(0);
    await orderSearch.click();
    await expect(add).toBeDisabled();
    for (const [i, row] of refs.entries()) {
      const option = orders.getByRole("button", { name: new RegExp(row.name) });
      await option.click();
      await expect(option).toHaveAttribute("aria-pressed", "true");
      if (refs.length === 2 && i === 0) await capture("2941:26876", add);
    }
    await add.click();
    await expect(button(task, "+ Add material")).toHaveCount(refs.length);
    for (const [i, row] of refs.entries()) {
      await button(task, "+ Add material").nth(i).click();
      const picker = page.getByRole("dialog", {
        name: "Add material",
        exact: true,
      });
      await picker.getByRole("button", { name: new RegExp(row.item) }).click();
      await picker
        .getByRole("spinbutton", { name: "Send material quantity" })
        .fill(String(row.qty));
      await button(picker, "Add to Job Issue").click();
      await capture(
        i === 0 ? "2941:26484" : "2940:22881",
        task.getByText(row.item, { exact: true }),
      );
    }
    await button(task, "Confirm Job Issue").click();
    const slip = page.getByRole("dialog", { name: "Issue slip", exact: true });
    const pdf = slip.getByRole("checkbox", { name: /Issue slip/ }),
      reference = slip.getByRole("checkbox", { name: /Reference-front.png/ });
    await expect(pdf).toBeChecked();
    await expect(reference).toBeChecked();
    await capture(
      planCount === 1 ? "2941:27090" : "2940:23017",
      slip.getByRole("heading", { name: "Send with the slip" }),
    );
    const printHref = await slip
      .getByRole("link", { name: /Open PDF/ })
      .getAttribute("href");
    const savedPdf = await context.request.get(base + printHref);
    assert.equal(savedPdf.status(), 200);
    assert.equal((await savedPdf.body()).subarray(0, 5).toString(), "%PDF-");
    const imageHref = await slip
      .getByRole("link", { name: "Open original Reference-front.png" })
      .getAttribute("href");
    const savedImage = await context.request.get(base + imageHref);
    assert.equal(savedImage.status(), 200);
    assert.deepEqual(await savedImage.body(), original);
    await pdf.uncheck();
    await reference.uncheck();
    await expect(button(slip, "Share")).toBeDisabled();
    await reference.check();
    await pdf.check();
    await button(slip, "Share").click();
    const sheet = page.getByRole("dialog", {
      name: "Share selected files",
      exact: true,
    });
    await expect(sheet).toBeVisible();
    const prepare = sheet.getByRole("button", { name: /^Prepare/ });
    if (await prepare.count()) await prepare.click();
    await expect(
      sheet.getByRole("button", { name: /Download files|Share files/ }).first(),
    ).toBeEnabled();
    await page.keyboard.press("Escape");
    await button(slip, "Done").click();
    await expect(slip).toHaveCount(0);
    for (const row of refs) {
      const stock = await db.query(
        "select quantity from inventory_units where id=$1 and company_entity_id=$2",
        [row.stock, branch],
      );
      assert.equal(Number(stock.rows[0].quantity), row.opening - row.qty);
    }
    const jobs = await db.query(
      "select workspace from production_jobs where company_entity_id=$1",
      [branch],
    );
    assert.equal(jobs.rowCount, 1);
    assert.equal(jobs.rows[0].workspace.status, "active");
    assert.equal(jobs.rows[0].workspace.orderGroups.length, planCount);
    if (scenario === "two") {
      const row = page.locator(".production-job-row").filter({ hasText: "JI-" + jobs.rows[0].workspace.reference.slice(-6) });
      await expect(row).toContainText("Ramesh");
      await expect(row.getByRole("button", { name: /^Receive from Ramesh/ })).toBeEnabled();
      await page.getByRole("button", { name: "Scan job slip" }).locator("img").evaluate(image => image.decode());
      await capture("2940:22547", row);
    }
    if (planCount === 2) {
      await page.goto(base + "/production?" + new URLSearchParams({section:"orders", entity:branch, order:refs[0].plan}));
      const active = page.getByRole("dialog", { name:"Production Order", exact:true });
      await expect(active.getByRole("heading",{name:"With karigars",exact:true})).toBeVisible();
      await expect(active.getByRole("link",{name:/Ramesh/})).toHaveAttribute("href",new RegExp(jobs.rows[0].workspace.id));
      await capture("2941:26054", button(active, "Edit order"));
      await page.goto(base + "/production");
    }
    await page.getByRole("button", { name: /^Receive from Ramesh/ }).first().click();
    const receive = page.getByRole("dialog", { name: "Job Receive", exact: true });
    if (finished) {
      await require("./v3-production-output-locations.cjs").verify({context,base,db,group,branch,location,page,job:jobs.rows[0].workspace,refs,receive,capture});
      if (scenario === "journey") {
        const job = jobs.rows[0].workspace;
        await page.goto(base + "/more/products/" + refs[0].product + "/journey");
        const outcome = page.locator(".more-journey-branch");
        await expect(outcome.getByText(refs[0].qty + " input units used",{exact:true})).toBeVisible();
        await expect(outcome.getByRole("link",{name:/Embroidered kurta/i})).toBeVisible();
        await expect(outcome.getByRole("link",{name:/Tasselled dupatta/i})).toBeVisible();
        const original = outcome.getByRole("link",{name:new RegExp("JI-" + job.reference.slice(-6))});
        await expect(original).toHaveAttribute("href",new RegExp(job.id));
        await capture("2965:38355",original);
        await original.click();
        await expect(page).toHaveURL(new RegExp(job.id));
        await page.goto(base + "/more/parties/" + worker);
        await page.getByRole("button",{name:/Work history.*1 completed job/}).click();
        const issue = page.locator(".more-record-row").filter({hasText:/· Issue/});
        const receiptLink = page.locator(".more-record-row").filter({hasText:/· Receipt/});
        const sources = (await db.query("select s.id as slip,r.id as receipt from job_issue_slips s join job_receive_records r on r.job_id=s.job_id where s.job_id=$1",[job.id])).rows;
        assert.equal(sources.length,1);
        await expect(issue).toHaveAttribute("href",new RegExp("/r/" + sources[0].slip));
        await expect(receiptLink).toHaveAttribute("href",new RegExp(sources[0].receipt));
        await expect(page.getByText("Loading linked work…",{exact:true})).toHaveCount(0);
        await expect(receiptLink).toContainText("JR-" + sources[0].receipt.slice(-6).toUpperCase());
        await capture("2965:34822",receiptLink);
        await receiptLink.click();
        await expect(page).toHaveURL(new RegExp(sources[0].receipt));
        console.log("PASS stock journey and worker work history open the recorded job and original receipt.");
      }
      if (scenario === "history") await require("./v3-more-job-history.cjs").verify({
        page, context, db, base, branch, job: jobs.rows[0].workspace, capture, output,
      });
      assert.deepEqual(errors, []);
      await fs.writeFile(path.join(output, "captures.json"), JSON.stringify(captures, null, 2));
      return;
    }
    const returned = planCount === 1 ? 1 : refs[0].qty;
    for (const [index, row] of refs.entries()) {
      await receive.getByRole("spinbutton", { name: row.item + " came back", exact: true }).fill(String(index ? row.qty : returned));
    }
    // Expected items are filled in; this delivery brings back material only.
    for (const input of await receive.getByRole("spinbutton", { name: /received quantity$/ }).all()) await input.fill("0");
    if (planCount === 1) {
      await receive.getByRole("button", { name: "+ Record lost or spoiled" }).click();
      await page.getByLabel("Lost or spoiled quantity").fill("1");
      await button(page, "Record 1 " + (refs[0].unit === "pcs" ? "pc" : refs[0].unit)).click();
    }
    if (planCount === 2) await capture("2940:23545", button(receive, "Confirm Job Receive"));
    await button(receive, "Confirm Job Receive").click();
    const receipt = page.getByRole("dialog", { name: "Job receipt", exact: true });
    await expect(receipt.locator(".production-record-status")).toBeVisible();
    await expect(receipt.getByText(refs[0].item + " came back", { exact: true })).toBeVisible();
    await capture(planCount === 1 ? "2941:25808" : "2940:24289", button(receipt, "Done"));
    await expect(receipt.getByRole("button", { name: new RegExp("Job JI-" + jobs.rows[0].workspace.reference.slice(-6)) })).toBeVisible();
    await button(receipt, "Share receipt").click();
    const receiptSheet = page.getByRole("dialog").last();
    const prepareReceipt = receiptSheet.getByRole("button", { name: /^Prepare/ });
    if (await prepareReceipt.count()) await prepareReceipt.click();
    await expect(receiptSheet.getByRole("button", { name: /Download|Share file/ }).first()).toBeEnabled();
    await page.keyboard.press("Escape");
    await button(receipt, "Done").click();
    await expect(button(page, "New Job Issue")).toBeVisible();
    for (const [index, row] of refs.entries()) {
      const returnedQuantity = index ? row.qty : returned;
      const stock = await db.query(
        "select coalesce(sum(quantity) filter (where status = 'in_stock'), 0) available, coalesce(sum(quantity) filter (where status = 'in_production'), 0) held from inventory_units where product_id=$1 and company_entity_id=$2 and location_id=$3",
        [row.product, branch, location],
      );
      assert.equal(Number(stock.rows[0].available), row.opening - row.qty + returnedQuantity);
      assert.equal(Number(stock.rows[0].held), row.qty - returnedQuantity - (planCount === 1 ? 1 : 0));
    }
    const after = await db.query("select workspace from production_jobs where company_entity_id=$1", [branch]);
    assert.equal(after.rowCount, 1);
    assert.equal(after.rows[0].workspace.status, planCount === 1 ? "active" : "completed");
    if (planCount === 1) {
      // The rest was lost: anyone records it, and the owner approves what the karigar asked for.
      await page.goto(base + "/production?" + new URLSearchParams({ job: after.rows[0].workspace.id, entity: branch }));
      const work = page.getByRole("dialog", { name: "Job", exact: true });
      await work.getByRole("button", { name: /Karigar’s rate/ }).click();
      await page.getByLabel("Karigar’s rate in rupees").fill("500");
      await page.getByLabel("Rate is for").selectOption("fixed");
      await button(page, "Save rate").click();
      const rate = work.getByRole("button", { name: /Karigar’s rate/ });
      await expect(rate).toContainText("Asked for ₹500 for the whole job");
      await rate.click();
      await button(page, "Approve ₹500").click();
      await expect(rate).toContainText("Approved · ₹500");
      await work.getByRole("button", { name: /Lost or spoiled material/ }).click();
      await page.getByLabel("Lost or spoiled quantity").fill(String(refs[0].qty - returned - 1));
      await page.getByRole("button", { name: /^Record \d/ }).click();
      await expect(work.locator(".production-record-status")).toHaveText("Completed · rate approved");
      const closed = (await db.query("select workspace from production_jobs where id=$1", [after.rows[0].workspace.id])).rows[0].workspace;
      assert.equal(closed.status, "completed");
      assert.equal(closed.inputs[0].loss, refs[0].qty - returned);
      assert.deepEqual(closed.writeOffs.map(row => [row.reason, row.quantity]), [["Spoiled in work", 1], ["Spoiled in work", refs[0].qty - returned - 1]]);
      assert(closed.writeOffs.every(row => row.by && row.byName), "The person's name is kept with each loss");
      for (const change of [
        "workspace-'writeOffs'",
        "jsonb_set(workspace,'{writeOffs,0,reason}','\"Edited\"')",
        "jsonb_set(workspace,'{writeOffs}',(workspace->'writeOffs')-0)",
        "jsonb_set(workspace,'{worker}','\"someone-else\"')",
      ]) await assert.rejects(db.query(`update production_jobs set workspace=${change} where id=$1`, [closed.id]), /recorded_loss_locked|issued_instructions_locked/);
      assert.deepEqual([closed.rate.rate, closed.rate.status, closed.quote], [500, "agreed", undefined]);
      const gone = (await db.query("select status,metadata->>'condition' condition,sum(quantity) n from inventory_units where product_id=$1 and company_entity_id=$2 and quantity>0 group by 1,2", [refs[0].product, branch])).rows;
      assert.equal(Number(gone.find(row => row.condition === "lost").n), refs[0].qty - returned);
      assert.equal(gone.filter(row => row.status === "in_production").length, 0);
      await expect(work.getByRole("link", { name: new RegExp("Pay Ramesh.*₹500") })).toBeVisible();
      console.log("PASS signed-in rate asked and approved, remaining material written off with a name, job closed.");
    }
    if (planCount === 2) {
      await page.goto(base + "/more/karigars");
      await page.getByRole("link", { name: /Ramesh/ }).click();
      const workerDetails = page.locator('[data-figma-node="2965:34809"]');
      await expect(workerDetails.getByRole("button", { name: /Work history.*1 completed job/ })).toBeVisible();
      await capture("2965:34809", workerDetails.getByRole("button", { name: /Charges & payments/ }));
      await button(workerDetails,"Edit").click();
      const edit = page.getByRole("dialog",{name:"Edit job worker",exact:true});
      await button(edit,"Work types").click();
      const selection = page.getByRole("dialog",{name:"Work types",exact:true});
      for (const box of await selection.getByRole("checkbox").all()) await box.uncheck();
      for (const work of ["Stitching","Finishing"]) await selection.getByLabel(work,{exact:true}).check();
      await capture("2965:34933",button(selection,"Apply"));
      await button(selection,"Apply").click();
      await edit.getByLabel(/Contact note/).fill("Call before sending work");
      await capture("2965:34893",button(edit,"Save changes"));
      await button(edit,"Save changes").click();
      await expect(workerDetails).toContainText("Stitching, Finishing");
      await expect(workerDetails).toContainText("Call before sending work");
      await capture("2965:34906",workerDetails.getByRole("button",{name:/Work history.*1 completed job/}));
      const persisted = await db.query("select notes,metadata,phone from external_parties where id=$1 and business_group_id=$2",[worker,group]);
      assert.equal(persisted.rows[0].notes,"Call before sending work");
      assert.deepEqual(persisted.rows[0].metadata.workTypes,["Stitching","Finishing"]);
      assert.equal(persisted.rows[0].phone,"9899997319");
    }
    assert.deepEqual(errors, []);
    await fs.writeFile(
      path.join(output, "captures.json"),
      JSON.stringify(captures, null, 2),
    );
    console.log(
      `PASS authenticated ${planCount}-plan material issue, original allocations, immutable slip PDF, byte-identical private reference, selected-file sharing and material-only return with verified source stock.`,
    );
  } finally {
    await db.end();
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
