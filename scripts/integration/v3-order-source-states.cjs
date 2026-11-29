/** Actual local owner, original order photo, posted purchase, and explicit source match. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID: id } = require("node:crypto");
const { Client } = require("pg");
const { expect: assertions } = require("@playwright/test");
const { base, openLocalOwner } = require("./v3-local-owner.cjs");
const expect = assertions.configure({ timeout: 30000 });

async function main() {
  const [configFile, output, fulfilment = "Source"] = process.argv.slice(2);
  assert(["Source", "Make"].includes(fulfilment));
  assert(configFile && output);
  const config = JSON.parse(await fs.readFile(configFile));
  assert.equal(new URL(config.DB_URL).host, "127.0.0.1:55722");
  const { auth, branch, context, browser } = await openLocalOwner(
    configFile,
    "SourceOrder",
  );
  const db = new Client({ connectionString: config.DB_URL });
  try {
    await db.connect();
    const me = (await (await context.request.get(base + "/api/auth/me")).json())
      .user;
    const group = me.businessId;
    const post = async (route, data) => {
      const result = await context.request.post(base + route, { data });
      const body = await result.json();
      assert(
        result.ok(),
        route + " " + result.status() + " " + (body.error || ""),
      );
      return body;
    };
    const customer = id(),
      orderId = id(),
      sourceLine = id(),
      supplier = id(),
      showroom = id();
    const date = (
      await db.query(
        "select (now() at time zone 'Asia/Kolkata')::date::text as date",
      )
    ).rows[0].date;
    const location = (
      await db.query(
        "select id from inventory_locations where company_entity_id=$1 order by created_at limit 1",
        [branch],
      )
    ).rows[0].id;
    await db.query(
      "update inventory_locations set name='Main Godown' where company_entity_id=$1 and id=$2",
      [branch, location],
    );
    await post("/api/workspace/locations", {
      entity: branch,
      id: showroom,
      name: "Showroom",
      note: "",
    });
    await post("/api/workspace/contacts", {
      entity: branch,
      id: supplier,
      operationId: id(),
      type: "supplier",
      name: "Example Textiles",
      phone: "",
      state: "19",
      gstStatus: "Registered",
      gstin: "19ABCDE1234F1Z5",
      location: "",
      note: "",
      customerType: "Retail",
      workerType: "Individual",
      workTypes: [],
    });
    await db.query(
      "insert into customers(id,business_group_id,name,phone) values($1,$2,'Aditi Sharma','9000001234')",
      [customer, group],
    );
    const lines = [];
    for (const [code, name, quantity, rate] of [
      ["CK-18", "Cotton kurta", 2, 1050],
      ["SG-12", "Scarf", 1, 630],
      ["KS-07", "Kurta set", 1, 1950],
    ]) {
      const product = id();
      await db.query(
        "insert into products(id,business_group_id,title,sku,status,current_entity_id,price) values($1,$2,$3,$4,'active',$5,$6)",
        [product, group, name, code + "-" + product, branch, rate],
      );
      lines.push({
        id: id(),
        kind: "ready",
        productId: product,
        name,
        code,
        colour: "Navy",
        quantity,
        unit: "pcs",
        estimatedRate: rate,
        fulfilment: "Ready",
        instructions: "",
        invoiced: 0,
        cancelled: 0,
        instructionVersion: 1,
      });
    }
    const image = await fs.readFile("public/marketing/products/p1.jpg");
    const media = {
      entity: branch,
      order: orderId,
      line: sourceLine,
      asset: id(),
      mime: "image/jpeg",
      size: image.length,
    };
    const session = await post("/api/sales/order-media", {
      ...media,
      action: "reserve",
    });
    const stored = await auth.storage
      .from(session.bucket)
      .uploadToSignedUrl(session.path, session.token, image, {
        contentType: media.mime,
        upsert: false,
      });
    assert.ifError(stored.error);
    const saved = await post("/api/sales/order-media", {
      ...media,
      action: "finish",
    });
    assert.equal(saved.id, media.asset);
    lines.push({
      id: sourceLine,
      kind: "custom",
      name: "Custom lehenga",
      code: "REF-LH12",
      colour: "Maroon",
      quantity: 1,
      unit: "pcs",
      estimatedRate: 8000,
      fulfilment,
      instructions: "full sleeves · floor-length",
      referenceAssets: [media.asset],
      invoiced: 0,
      cancelled: 0,
      instructionVersion: 1,
    });
    const order = {
      id: orderId,
      entity: branch,
      reference: "",
      revision: 0,
      status: "open",
      customer: { id: customer, name: "Aditi Sharma", phone: "9000001234" },
      neededBy: "2026-11-28",
      lines,
      initialAdvance: {
        amount: 3000,
        method: "UPI",
        reference: "LOCAL-SOURCE-ORDER",
        date,
        received: true,
      },
    };
    await fs.mkdir(output, { recursive: true });
    const page = await context.newPage(),
      errors = [],
      captures = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const button = (name) => page.getByRole("button", { name, exact: true });
    async function capture(node, target) {
      await expect(target).toBeVisible();
      await page.evaluate(async () => {
        await document.fonts.ready;
        document.activeElement?.blur();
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
      captures.push({
        node,
        file,
        route: page.url().slice(base.length),
      });
      await fs.writeFile(
        path.join(output, "captures.json"),
        JSON.stringify(captures, null, 2),
      );
    }
    // Exercise the normal restore-and-save route using a draft belonging to this new local owner.
    await page.goto(base + "/sales/orders?new=1");
    await expect(page.locator(".so-footer")).toBeVisible();
    await page.evaluate(
      ({ key, order }) =>
        localStorage.setItem(key, JSON.stringify({ draft: order })),
      {
        key: `threadflo:sales-order:v1:${group}:${me.id}:${branch}:new`,
        order,
      },
    );
    await page.reload();
    await expect(page.locator(".so-footer")).toContainText("₹12,680");
    await page.getByRole("button", { name: "Expand ready-made items" }).click();
    await expect(
      page.getByRole("button", { name: /Cotton kurta/ }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Collapse ready-made items" })
      .click();
    await capture(
      fulfilment === "Make" ? "2957:28163" : "2957:28234",
      button("Save sales order"),
    );
    if (fulfilment === "Make") {
      await page.getByRole("button",{name:/Custom lehenga.*Make/}).click();
      const custom=page.getByRole("dialog",{name:"Custom item",exact:true});
      await expect(custom.getByRole("button",{name:/Reference design/})).toContainText("1 photo attached");
      await capture("2957:28305",custom.getByRole("button",{name:"Save custom item",exact:true}));
      await custom.getByRole("button",{name:"Source",exact:true}).click();
      await expect(custom.getByRole("button",{name:"Source",exact:true})).toHaveAttribute("aria-pressed","true");
      await capture("2957:28362",custom.getByRole("button",{name:"Cancel"}));
      await custom.getByRole("button",{name:"Cancel"}).click();
      await expect(page.getByRole("button",{name:/Custom lehenga.*Make/})).toBeVisible();
    }
    const confirmed = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/sales/orders" &&
        r.request().method() === "POST",
    );
    await button("Save sales order").click();
    const response = await confirmed;
    assert(
      response.ok(),
      "Save order " + response.status() + " " + (await response.json()).error,
    );
    if (fulfilment === "Make") {
      const detailPath = base + "/sales/orders?id=" + orderId;
      await page.goto(detailPath);
      const create = page.getByRole("link", {
        name: "Create Production Order",
        exact: true,
      });
      await expect(create).toBeVisible();
      await expect(
        page.getByRole("link", { name: /Order advance/ }),
      ).toContainText("₹3,000 collected");
      await expect(
        page
          .locator(".source-mixed-value")
          .filter({ hasText: "Custom pieces planned" }),
      ).toHaveText("Custom pieces planned0 of 1");
      await capture("2957:28419", create);
      await page.getByRole("button", { name: /Custom lehenga/ }).click();
      const original = page.getByRole("link", {
        name: "Open reference photo 1",
      });
      assert.deepEqual(
        await (
          await context.request.get(
            base + (await original.getAttribute("href")),
          )
        ).body(),
        image,
      );
      const destination = new URL(
        await create.getAttribute("href"),
        base,
      ).toString();
      await create.click();
      const plan = page.getByRole("dialog", {
        name: "Production Order",
        exact: true,
      });
      await expect(plan.getByLabel("Order name")).toBeVisible();
      await plan.getByLabel("Order name").fill("Aditi · custom lehenga");
      await plan.getByLabel("Work type").fill("Stitching");
      await plan.getByLabel("Planned quantity").fill("2");
      await expect(
        plan.getByRole("button", { name: /^Create production order$/i }),
      ).toBeDisabled();
      await plan.getByLabel("Planned quantity").fill("1");
      await expect(
        plan.getByRole("button", { name: /^Create production order$/i }),
      ).toBeEnabled();
      await capture(
        "2957:28688",
        plan.getByRole("button", { name: "Save draft", exact: true }),
      );
      await plan
        .getByRole("button", { name: "Save draft", exact: true })
        .click();
      await page.goto(destination);
      await expect(plan.getByLabel("Order name")).toHaveValue(
        "Aditi · custom lehenga",
      );
      await expect(plan.getByLabel("Work type")).toHaveValue("Stitching");
      await plan
        .getByRole("button", { name: /^Create production order$/i })
        .click();
      await expect(
        page.getByRole("button", { name: /Create Job Issue/i }),
      ).toBeVisible();
      const savedOrder = (await response.json()).order;
      assert(savedOrder.reference);
      await expect(plan.locator("header")).toContainText("From " + savedOrder.reference);
      await expect(plan.locator(".demand-created-item")).toContainText("1 pc");
      await capture("2957:28754",plan.getByRole("button",{name:/Create Job Issue/i}));
      const allocations = (
        await db.query(
          "select production_order_id,sales_order_line_id,quantity,source_snapshot from production_plan_allocations where sales_order_id=$1",
          [orderId],
        )
      ).rows;
      assert.equal(allocations.length, 1);
      assert.equal(allocations[0].sales_order_line_id, sourceLine);
      assert.equal(Number(allocations[0].quantity), 1);
      assert(
        allocations[0].source_snapshot.referenceAssets.includes(media.asset),
      );
      assert.equal(
        (
          await db.query(
            "select count(*)::int n from inventory_units where company_entity_id=$1",
            [branch],
          )
        ).rows[0].n,
        0,
      );
      if (process.argv[5] === "wip") {
        await require("./v3-sales-work-revision.cjs").verify({
          base, page, context, db, group, branch, location, orderId, sourceLine,
          planId: allocations[0].production_order_id, capture,
        });
      }
      assert.deepEqual(errors, []);
      console.log(
        "PASS three signed-in made-to-order states, original reference photo, edited and recovered draft, one linked custom piece and no inventory movement at planning.",
      );
      return;
    }
    const sourceRoute =
      base +
      "/sales/orders/fulfilment?" +
      new URLSearchParams({
        id: orderId,
        entity: branch,
        view: "source",
        line: sourceLine,
      });
    await page.goto(sourceRoute);
    await expect(
      page.getByText("Awaiting supplier receipt", { exact: true }),
    ).toBeVisible();
    await capture("2957:28492", button("Choose received item"));
    const doc = {
      id: id(),
      form: "pe",
      conf: {},
      history: [],
      h: {
        item_identity_version: 3,
        purchase_receiving_version: 1,
        company_entity_id: branch,
        godown: location,
        party: supplier,
        supplier_name: "Example Textiles",
        purchase_supplier_state: "matched",
        bill_no: "EX-1042",
        date,
        purchase_manual_entry: true,
        physical_receipt_confirmed: true,
        tax_treatment: "cgst_sgst",
        reverse: false,
      },
      lines: [
        ["LH48", location],
        ["LH49", showroom],
      ].map(([code, place]) => ({
        id: id(),
        pid: "",
        name: "Lehenga " + code,
        supplierCode: code,
        code: "",
        category: "lehenga",
        qty: 1,
        receivedQty: 1,
        unit: "pcs",
        rate: 500,
        gst: 5,
        hsn: "6204",
        receiptPartitions: JSON.stringify([
          {
            id: id(),
            colour: "Maroon",
            size: "M",
            quantity: 1,
            location: place,
          },
        ]),
      })),
    };
    const prepared = (
      await post("/api/purchase-invoices/identity", { document: doc })
    ).document;
    const write = await context.request.put(
      base + "/api/visual-decomposition/draft",
      {
        data: {
          key: `threadflo:draft:v1:${group}:${me.id}:${branch}:pe:${doc.id}`,
          businessId: group,
          savedAt: Date.now(),
          doc: prepared,
        },
      },
    );
    assert(write.ok(), "Persist original purchase draft " + write.status());
    const purchase = await post("/api/purchase-invoices/share-post", {
      document: prepared,
    });
    const stock = async () =>
      (
        await db.query(
          "select u.id,u.location_id,u.status,u.quantity,u.barcode,u.metadata->>'purchaseId' purchase,p.metadata->>'business_product_code' code,p.sku from inventory_units u join products p on p.id=u.product_id where u.company_entity_id=$1 and u.metadata->>'purchaseId'=$2 order by u.id",
          [branch, purchase.purchaseId],
        )
      ).rows;
    const before = await stock();
    assert.equal(before.length, 2);
    const target = before.find((row) => row.location_id === location);
    assert(
      target &&
        target.barcode &&
        before.some((row) => row.location_id === showroom),
    );
    await page.reload();
    await button("Choose received item").click();
    const options = page.locator(".source-mixed-option");
    await expect(options).toHaveCount(2);
    await expect(button("Review match")).toBeDisabled();
    const search = page.getByRole("textbox", {
      name: "Search or scan received item",
    });
    assert.match(target.code, /LH48$/);
    for (const term of [target.code, target.sku, target.barcode]) {
      const searched = page.waitForResponse((r) => {
        const url = new URL(r.url());
        return (
          url.pathname === "/api/sales/fulfilment" &&
          url.searchParams.get("query") === term &&
          !url.searchParams.has("unavailable")
        );
      });
      await search.fill(term);
      assert((await searched).ok());
      await expect(options).toHaveCount(1);
      await expect(options.first()).toContainText(target.code);
    }
    await page
      .getByRole("textbox", { name: "Search or scan received item" })
      .fill("");
    await expect(options).toHaveCount(2);
    await options.filter({ hasText: target.code }).click();
    await capture("2957:28539", button("Review match"));
    await button("Review match").click();
    await expect(
      page.getByRole("heading", { name: "Customer instructions" }),
    ).toBeVisible();
    const reference = page.getByRole("link", { name: /REF-LH12/ });
    const asset = await context.request.get(
      base + (await reference.getAttribute("href")),
    );
    assert(asset.ok());
    assert.deepEqual(await asset.body(), image);
    const original = new URL(await reference.getAttribute("href"), base);
    original.searchParams.set("line", lines[0].id);
    assert.equal(
      (await context.request.get(original.toString())).status(),
      404,
    );
    const provenance = (
      await db.query(
        "select target_type, source_line_identity from capture_assets where id=$1 and entity_id=$2",
        [media.asset, branch],
      )
    ).rows[0];
    assert.equal(provenance.target_type, "sales_order_reference");
    assert.equal(provenance.source_line_identity, null);
    await capture("2957:28587", button("Confirm item for order"));
    const commit = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/sales/fulfilment" &&
        r.request().method() === "POST",
    );
    await button("Confirm item for order").click();
    const match = await commit;
    assert(
      match.ok(),
      "Explicit match " + match.status() + " " + (await match.json()).error,
    );
    await expect(
      page.getByText("Actual sourced item matched", { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: /Advance/ })).toContainText(
      "₹3,000 collected",
    );
    await capture("2957:28633", button("Select eligible pieces"));
    await page.reload();
    await expect(button("Select eligible pieces")).toBeVisible();
    const matches = (
      await db.query(
        "select line_id,source_snapshot,stock_id,purchase_id from sales_order_source_matches where order_id=$1",
        [orderId],
      )
    ).rows;
    assert.equal(matches.length, 1);
    assert.equal(matches[0].line_id, sourceLine);
    assert.equal(matches[0].stock_id, target.id);
    assert.equal(matches[0].purchase_id, purchase.purchaseId);
    assert.equal(matches[0].source_snapshot.code, "REF-LH12");
    assert.deepEqual(await stock(), before);
    assert.deepEqual(errors, []);
    console.log(
      "PASS five signed-in mixed source-order states. Real purchase at two destinations, original attachment byte-for-byte, one explicit match, original stock unchanged.",
    );
  } finally {
    await db.end();
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
