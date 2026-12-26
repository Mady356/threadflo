/** Scoped GoTrue owner and the real transfer API, including physical pieces and a measured lot. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { Client } = require("pg");
const { expect: assertions } = require("@playwright/test");
const { base, openLocalOwner } = require("./v3-local-owner.cjs");
const expect = assertions.configure({ timeout: 45000 });

async function main() {
  const [configPath, output] = process.argv.slice(2);
  assert(
    configPath && output,
    "Supply local Supabase status and an output directory",
  );
  const config = JSON.parse(await fs.readFile(configPath));
  assert(["127.0.0.1:55722", "127.0.0.1:56072"].includes(new URL(config.DB_URL).host));
  const { branch, browser, context } = await openLocalOwner(
    configPath,
    "Transfers",
  );
  const db = new Client({ connectionString: config.DB_URL });
  try {
    await db.connect();
    await fs.mkdir(output, { recursive: true });
    const actor = (
      await (await context.request.get(base + "/api/auth/me")).json()
    ).user;
    const locations = (
      await (
        await context.request.get(
          base + "/api/workspace/locations?entity=" + branch,
        )
      ).json()
    ).locations;
    const origin = locations.find(
      (row) => !["transit", "external_party"].includes(row.location_type),
    );
    assert(origin);
    const to = randomUUID();
    for (const [method, body] of [
      [
        "patch",
        {
          id: origin.id,
          revision: origin.detail_revision,
          name: "Main Godown",
        },
      ],
      ["post", { id: to, name: "Showroom" }],
    ]) {
      const response = await context.request[method](
        base + "/api/workspace/locations",
        { data: { ...body, entity: branch, note: "" } },
      );
      assert(response.ok(), (await response.json()).error);
    }
    const garment = randomUUID(),
      lining = randomUUID(),
      lot = randomUUID(),
      tag = randomUUID().slice(0, 8);
    const codes = Array.from({ length: 6 }, (_, i) => `CK-${tag}-${i + 1}`);
    await db.query("begin");
    for (const [product, name, code, unit] of [
      [garment, "Cotton kurta · Navy M", "CK18-NV-M", "pcs"],
      [lining, "Cotton lining · Natural", "EX-LN01", "m"],
    ]) {
      await db.query(
        "insert into products(id,business_group_id,current_entity_id,sku,internal_code,title,status,metadata) values($1,$2,$3,$4,$5,$6,'active',$7)",
        [
          product,
          actor.businessId,
          branch,
          tag + "-" + code,
          tag + "-" + code,
          name,
          { unit, business_product_code: code },
        ],
      );
    }
    for (const code of codes)
      await db.query(
        "insert into inventory_units(product_id,sku,barcode,status,quantity,company_entity_id,location_id,cost_price,metadata) values($1,'CK18-NV-M',$2,'in_stock',1,$3,$4,200,$5)",
        [
          garment,
          code,
          branch,
          origin.id,
          {
            unit: "pcs",
            physicalIdentityVersion: 1,
            pieceRevision: 0,
            pieceColour: "Navy",
            pieceSize: "M",
          },
        ],
      );
    await db.query(
      "insert into inventory_units(id,product_id,sku,barcode,status,quantity,company_entity_id,location_id,cost_price,metadata) values($1,$2,'EX-LN01',$3,'in_stock',40,$4,$5,50,$6)",
      [lot, lining, "LOT-" + tag, branch, origin.id, { unit: "m" }],
    );
    await db.query("commit");
    const rows = async (sql, args) => (await db.query(sql, args)).rows;
    const documents = () =>
      rows("select document from godown_transfers where company_entity_id=$1", [
        branch,
      ]);
    const counts = async (product) =>
      rows(
        "select location_id,status,sum(quantity)::float quantity from inventory_units where product_id=$1 group by location_id,status order by location_id,status",
        [product],
      );
    const before = await counts(garment),
      page = await context.newPage(),
      shots = [],
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const exact = (name) => page.getByRole("button", { name, exact: true });
    const capture = async (node, visible) => {
      await expect(visible).toBeVisible();
      if (node === "2941:25684") await expect(exact("Done")).toBeEnabled();
      if (node === "2941:24362")
        await expect(exact("Receive transfer")).toBeEnabled();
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
      const route = node === "2941:25596" ? "/production?records=1&recordType=transfers" : "/production?section=transfer";
      shots.push({ node, file, route });
      await fs.writeFile(path.join(output, "captures.json"), JSON.stringify(shots, null, 2));
    };
    async function compose(barcodes, amount, dispatch = false) {
      await exact("New Transfer").click();
      const task = page.getByRole("dialog", {
        name: "New Transfer",
        exact: true,
      });
      await task.getByLabel("Transfer from").selectOption(origin.id);
      await task.getByLabel("Transfer to").selectOption(to);
      await task.getByRole("button", { name: /Add item/ }).click();
      const picker = task.getByRole("dialog", { name: "Add transfer item" });
      for (const code of barcodes)
        await picker
          .locator("label")
          .filter({ hasText: code })
          .getByRole("checkbox")
          .check();
      await picker
        .getByRole("button", {
          name: `Use selected items (${barcodes.length})`,
          exact: true,
        })
        .click();
      await task.getByRole("spinbutton").fill(String(amount));
      if (dispatch)
        await task.getByRole("button", { name: /Dispatch now/ }).click();
      return task;
    }
    async function verifyArrival(arrival, code) {
      await arrival
        .getByRole("button", { name: /Scan arrived piece/ })
        .click();
      const scan = arrival.getByRole("dialog", {
        name: "Scan arrived piece",
        exact: true,
      });
      await scan
        .getByLabel("Label or item code")
        .fill(code);
      await scan.getByRole("button", { name: "Find", exact: true }).click();
      await scan
        .getByRole("button", { name: "Close scanner", exact: true })
        .click();
    }
    await page.goto(base + "/production?section=transfer&entity=" + branch);
    const first = await compose(codes.slice(0, 2), 8);
    await expect(exact("Complete transfer")).toBeDisabled();
    await expect(first.getByRole("alert")).toContainText("Only 6 pcs are available");
    await capture("2941:24844", first.getByRole("alert"));
    assert.deepEqual(await counts(garment), before);
    assert.equal((await documents()).length, 0);
    await first.getByRole("spinbutton").fill("2");
    await capture("2941:24015", exact("Save draft"));
    await first.getByRole("button",{name:/Select barcodes/}).click();
    const pieces = page.getByRole("dialog",{name:"Select pieces",exact:true});
    await expect(pieces.getByRole("checkbox")).toHaveCount(6);
    await expect(pieces.getByRole("checkbox",{checked:true})).toHaveCount(2);
    await capture("2941:26924", pieces.getByRole("button",{name:"Done · 2 pieces",exact:true}));
    await pieces.getByRole("textbox",{name:"Search or scan barcode"}).fill(codes[2]);
    await expect(pieces.getByRole("checkbox")).toHaveCount(1);
    await pieces.getByRole("checkbox").check();
    await pieces.getByRole("button",{name:"Cancel",exact:true}).click();
    await expect(first.getByRole("button",{name:/Select barcodes/})).toContainText("2 of 2 scanned");

    await expect(first.locator(".production-footer-summary")).toContainText("6 → 4");
    await expect(first.locator(".production-footer-summary")).toContainText("0 → 2");
    assert.deepEqual(await counts(garment), before);
    assert.equal((await documents()).length, 0);
    await exact("Complete transfer").click();
    await capture("2941:24303", page.getByText("Completed", { exact: true }));
    assert.equal(
      (await counts(garment)).find(
        (r) => r.location_id === to && r.status === "in_stock",
      ).quantity,
      2,
    );
    await page.getByRole("button", { name: /Stock movement/ }).click();
    await expect(
      page.getByText("Verified immediate transfer receipt").first(),
    ).toBeVisible();
    await exact("Close").click();
    await exact("Done").click();
    await compose(codes.slice(2, 4), 2, true);
    await expect(page.locator(".production-footer-summary")).toContainText("4 → 2 pcs · 2 pcs on the way");
    await capture("2941:24112", exact("Dispatch transfer"));
    let committed;
    await page.route("**/api/production/transfers", async (route) => {
      const request = route.request();
      if (request.method() !== "POST" || request.postDataJSON().action !== "dispatch") return route.continue();
      const response = await route.fetch();
      assert(response.ok(), "The original dispatch must commit before its acknowledgement is lost");
      committed = (await response.json()).document;
      await route.abort("failed");
    }, { times: 1 });
    await exact("Dispatch transfer").click();
    const recovery = exact("Check transfer status");
    await expect(recovery).toBeEnabled();
    await capture("2941:24942", page.getByText("Connection lost · not sure if it was sent", { exact: true }));
    await page.getByRole("dialog", { name: "Check transfer status", exact: true }).getByRole("button", { name: "Back", exact: true }).last().click();
    await expect(exact("New Transfer")).toBeDisabled();
    await exact("Check transfer status").click();
    await expect(page.getByRole("dialog", { name: "Check transfer status", exact: true })).toBeVisible();
    assert(committed?.id);
    const movementRows = (id) => rows(
      "select id from inventory_movements where related_entity_id=$1 order by id", [id],
    );
    const firstDispatch = await movementRows(committed.id);
    assert(firstDispatch.length > 0);
    await page.reload();
    await recovery.click();
    await capture(
      "2941:24362",
      page.getByText(/^On the way ·/),
    );
    assert.equal(
      (await counts(garment)).find(
        (r) => r.location_id === to && r.status === "in_stock",
      ).quantity,
      2,
    );
    assert.deepEqual(await movementRows(committed.id), firstDispatch);
    assert.deepEqual((await documents()).find(row => row.document.id === committed.id).document, committed);
    await exact("Receive transfer").click();
    const arrival = page.getByRole("dialog", {
      name: "Receive transfer",
      exact: true,
    });
    for (const code of codes.slice(2, 4)) await verifyArrival(arrival, code);
    await expect(exact("Confirm arrival")).toBeEnabled();
    await capture("2941:24424", exact("Confirm arrival"));
    await exact("Confirm arrival").click();
    await capture(
      "2941:26703",
      page.getByText(/^Received at /),
    );
    const arrivals = await rows(
      "select barcode from inventory_units where product_id=$1 and location_id=$2 and status='in_stock'",
      [garment, to],
    );
    assert.deepEqual(
      arrivals.map((r) => r.barcode).sort(),
      codes.slice(0, 4).sort(),
    );
    await exact("Done").click();
    // The last pair arrives on different receipts, with a discrepancy in between.
    const last = codes.slice(4);
    const custody = () => rows(
      "select barcode, status, location_id, cost_price from inventory_units where product_id=$1 and quantity>0 and barcode=any($2) order by barcode",
      [garment, last],
    );
    await compose(last, 2, true);
    await exact("Dispatch transfer").click();
    await exact("Receive transfer").click();
    await verifyArrival(arrival, last[0]);
    await expect(exact("Confirm 1 piece")).toBeEnabled();
    await capture("2941:24493", arrival.getByText("1 of 2 pcs", {exact:true}));
    await exact("Confirm 1 piece").click();
    await expect(page.getByText("1 pc still to receive", {exact:true})).toBeVisible();
    await expect(exact("Receive remaining piece")).toBeEnabled();
    await capture("2941:24562", page.getByRole("heading", {name:"Transfer",exact:true}));
    const split = await custody();
    assert.deepEqual(split.map(row => row.status), ["in_stock", "in_transit"]);
    assert.equal(split[0].location_id, to);
    const active = (await documents()).find(row => row.document.status === "in_transit").document;
    assert.deepEqual(active.lines.map(line => line.received).sort(), [0, 1]);
    const linked = await movementRows(active.id);
    await exact("Done").click();
    const openRecord = page.locator(".production-transfer-home .tf-directory-row[data-attention]").filter({hasText:active.reference});
    await expect(openRecord).toContainText("Receive");
    await expect(openRecord).toContainText("1 of 2 received");
    await capture("2940:22698", openRecord);
    await openRecord.click();
    await page.getByRole("button", {name:/Report missing piece/}).click();
    const report = page.getByRole("dialog", {name:"Report missing piece",exact:true});
    await expect(report.getByRole("checkbox", {name:"Not received " + last[1], exact:true})).toBeChecked();
    await report.getByLabel("Reason", {exact:true}).fill("Not found on delivery");
    await capture("2941:24632", exact("Save report"));
    await exact("Save report").click();
    await expect(page.getByText("1 pc missing · not found on delivery", {exact:true})).toBeVisible();
    await expect(page.getByText(new RegExp(last[1])).first()).toBeVisible();
    await capture("2941:24683", page.getByText(/not found on delivery/));
    assert.deepEqual(await custody(), split);
    assert.deepEqual(await movementRows(active.id), linked);
    const reported = (await documents()).find(row => row.document.id === active.id).document;
    assert.equal(reported.discrepancies.length, 1);
    assert.deepEqual(reported.discrepancies[0].lines.filter(line => line.quantity > 0).map(line => line.id),
      active.lines.filter(line => line.received === 0).map(line => line.id));
    await exact("Done").click();
    await openRecord.click();
    await exact("Receive piece if found").click();
    const remaining = page.getByRole("dialog", {name:"Receive transfer",exact:true});
    await verifyArrival(remaining, last[1]);
    await expect(remaining.getByRole("heading", {name:"Piece still to arrive"})).toBeVisible();
    await expect(remaining.getByText("Previously received", {exact:true})).toBeVisible();
    await capture("2941:25744", exact("Confirm arrival"));
    await exact("Confirm arrival").click();
    await capture("2941:26125", exact("Done"));
    const received = await custody();
    assert.deepEqual(received.map(row => row.barcode), last);
    assert(received.every(row => row.status === "in_stock" && row.location_id === to && Number(row.cost_price) === 200));
    await exact("Done").click();
    await compose(["LOT-" + tag], 8, true);
    await capture("2941:24756", exact("Save draft"));
    await expect(page.locator(".production-footer-summary")).toContainText("40 → 32 m · 8 m on the way");
    await exact("Dispatch transfer").click();
    await capture(
      "2941:25684",
      page.getByText(/^On the way ·/),
    );
    assert.equal(
      (await counts(lining)).find(
        (r) => r.location_id === origin.id && r.status === "in_stock",
      ).quantity,
      32,
    );
    // Part of the material never arrives: receive 5 m, report 3 m, write it off.
    await exact("Receive transfer").click();
    const metres = page.getByRole("dialog", { name: "Receive transfer", exact: true });
    await expect(metres.getByRole("spinbutton")).toHaveValue("8");
    await metres.getByRole("spinbutton").fill("5");
    await capture("3127:41549", exact("Confirm arrival"));
    await exact("Confirm arrival").click();
    await page.getByRole("button", { name: /Report missing piece/ }).click();
    await page.getByRole("spinbutton").fill("3");
    await page.getByLabel("Reason", { exact: true }).fill("Roll was short");
    await exact("Save report").click();
    await page.getByRole("button", { name: /Write off missing piece/ }).click();
    await capture("3127:41198", exact("Write off 3 m"));
    await exact("Write off 3 m").click();
    await expect(page.getByText("5 m received · 3 m written off", { exact: true })).toBeVisible();
    await capture("3127:41436", page.getByText(/^Recorded by /));
    const cloth = await counts(lining);
    assert.equal(cloth.find((r) => r.location_id === to && r.status === "in_stock").quantity, 5);
    assert.equal(cloth.filter((r) => r.status === "in_transit" && r.quantity > 0).length, 0);
    await exact("Done").click();
    const saved = (await documents()).map((r) => r.document);
    assert.equal(saved.length, 4);
    assert.deepEqual(saved.map((d) => d.status).sort(), [
      "arrived",
      "arrived",
      "arrived",
      "arrived",
    ]);
    assert.equal(
      saved.find((d) => d.lines[0].unit === "m").lines[0].quantity,
      8,
    );
    await page.goto(base + "/production?records=1&recordType=transfers&entity=" + branch);
    const completedRows = page.locator(".production-transfer-home .tf-directory-row");
    await expect(completedRows).toHaveCount(4);
    for (const transfer of saved.filter(doc => doc.status === "arrived")) {
      await expect(completedRows.filter({hasText:transfer.reference})).toBeVisible();
    }
    await capture("2941:25596", page.getByRole("heading", {name:"Completed transfers",exact:true}));
    await exact("Done").click();
    await expect(page.getByRole("navigation", { name: "Production record categories" })).toBeVisible();
    assert.deepEqual(errors, []);
    console.log("PASS", shots.length, "authenticated transfer states. Verified split and final barcode receipts, original dispatch recovery, discrepancy without stock effects, completed records, measured material and disabled over-quantity review.");
  } finally {
    await db.end();
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
