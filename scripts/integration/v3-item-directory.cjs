/** Authenticated design directory and variant creation through the local application. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { Client } = require("pg");
const { expect: assertions } = require("@playwright/test");
const { base, data, openLocalOwner } = require("./v3-local-owner.cjs");
const expect = assertions.configure({ timeout: 30000 });

async function recordVariantPurchase({
  context,
  db,
  actor,
  branch,
  location,
  variantId,
}) {
  const supplierId = randomUUID();
  const supplierSave = await context.request.post(
    base + "/api/workspace/contacts",
    {
      data: {
        entity: branch,
        id: supplierId,
        operationId: randomUUID(),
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
      },
    },
  );
  assert(
    supplierSave.ok(),
    "Create the supplier for the local Navy L purchase",
  );
  // The matching service checks the retailer's actual supplier/article association.
  await db.query(
    "update products set supplier_id=$1,metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('supplier_item_code','CK18-NV-L') where id=$2 and business_group_id=$3",
    [supplierId, variantId, actor.businessId],
  );
  const document = {
    id: randomUUID(),
    form: "pe",
    conf: {},
    history: [],
    h: {
      item_identity_version: 3,
      purchase_receiving_version: 1,
      company_entity_id: branch,
      godown: location.id,
      party: supplierId,
      supplier_name: "Example Textiles",
      purchase_supplier_state: "matched",
      bill_no: "PUR-1042",
      date: "2026-11-03",
      purchase_manual_entry: true,
      physical_receipt_confirmed: true,
      tax_treatment: "cgst_sgst",
      reverse: false,
    },
    lines: [
      {
        id: randomUUID(),
        pid: variantId,
        selectedProductId: variantId,
        name: "Cotton kurta · Navy / L",
        code: "CK18-NV-L",
        supplierCode: "CK18-NV-L",
        category: "kurta",
        qty: 4,
        receivedQty: 4,
        unit: "pcs",
        rate: 500,
        gst: 5,
        hsn: "6205",
        receiptPartitions: JSON.stringify([
          {
            id: randomUUID(),
            colour: "Navy",
            size: "L",
            quantity: 4,
            location: location.id,
          },
        ]),
      },
    ],
  };
  const draftWrite = await context.request.put(
    base + "/api/visual-decomposition/draft",
    {
      data: {
        key: `threadflo:draft:v1:${actor.businessId}:${actor.id}:${branch}:pe:${document.id}`,
        businessId: actor.businessId,
        savedAt: Date.now(),
        doc: document,
      },
    },
  );
  assert(draftWrite.ok(), "Persist original variant purchase");
  const purchaseSave = await context.request.post(
    base + "/api/purchase-invoices/share-post",
    { data: { document } },
  );
  const result = await purchaseSave.json();
  assert(purchaseSave.ok(), result.error);
  const purchased = (
    await db.query(
      "select product_id,quantity,barcode from inventory_units where company_entity_id=$1 and metadata->>'purchaseId'=$2",
      [branch, result.purchaseId],
    )
  ).rows;
  assert.equal(purchased.length, 4);
  assert(
    purchased.every(
      (row) =>
        row.product_id === variantId &&
        row.barcode &&
        Number(row.quantity) === 1,
    ),
  );
  assert.equal(new Set(purchased.map((row) => row.barcode)).size, 4);
  return result.purchaseId;
}

async function main() {
  const [configFile, output] = process.argv.slice(2);
  assert(
    configFile && output,
    "Supply the isolated status and screenshot directory",
  );
  await fs.mkdir(output, { recursive: true });
  const { auth, branch, browser, context, signIn } = await openLocalOwner(configFile, "Catalogue");
  const config = JSON.parse(await fs.readFile(configFile));
  assert(["127.0.0.1:55722", "127.0.0.1:56072"].includes(new URL(config.DB_URL).host));
  const db = new Client({connectionString: config.DB_URL});
  try {
    await db.connect();
    async function seed(title, code, extra = {}) {
      const r = await context.request.post(base + "/api/item-master", {
        headers: { origin: base },
        data: {
          action: "create",
          entity: branch,
          operationId: randomUUID(),
          title,
          code,
          category: "finished_garment",
          unit: "pcs",
          ...extra,
        },
      });
      assert(
        r.ok(),
        "Create a source design through Item Master: " + r.status(),
      );
      return r.json();
    }
    // Canonical photo slots exported from 2965:35861; all reads still go through private storage.
    async function design(title, code, photo) {
      const item = await seed(title, code);
      const bytes = await fs.readFile(
        path.join(__dirname, "../fixtures/v3-item-photos", photo + ".png"),
      );
      async function post(route, data) {
        const response = await context.request.post(base + route, {
          headers: { origin: base },
          data,
        });
        assert(response.ok(), route + " returned " + response.status());
        return response.json();
      }
      const asset = await post("/api/capture/assets", {
        entity: branch,
        mode: "product",
        targetType: "product",
        targetId: item.id,
        lineId: "main",
        size: bytes.length,
        mime: "image/png",
        method: "upload",
      });
      data(
        await auth.storage
          .from(asset.bucket)
          .uploadToSignedUrl(asset.path, asset.token, bytes, {
            contentType: "image/png",
            upsert: false,
          }),
      );
      await post("/api/capture/assets/" + asset.id, {});
      await post("/api/capture/assets/" + asset.id + "/finalize", {
        operationId: randomUUID(),
        role: "overview",
        makeMain: true,
      });
      return item;
    }
    await design("Printed dupatta", "DP09", "dupatta");
    const ivory = await design("Chikankari kurta", "CH24", "chikankari");
    const ivoryM = await seed("Chikankari kurta · Ivory / M", "CH24-IV-M", {parent:ivory.id, colour:"Ivory", size:"M"});
    const maroon = await design("Maroon lehenga", "EX-LH48", "lehenga");
    const one = await seed("Maroon lehenga · One size", "EX-LH48-OS", {parent:maroon.id, size:"One size"});
    const cotton = await design("Cotton kurta", "CK18", "cotton");
    const navyM = await seed("Cotton kurta · Navy / M", "CK18-NV-M", {
      parent: cotton.id,
      colour: "Navy",
      size: "M",
    });
    const navyL = await seed("Cotton kurta · Navy / L", "CK18-NV-L", {parent:cotton.id, colour:"Navy", size:"L"});
    const actor = (await (await context.request.get(base + "/api/auth/me")).json()).user;
    const response = await context.request.get(base + "/api/workspace/locations?entity=" + branch);
    assert(response.ok());
    const location = (await response.json()).locations.find(row => !["transit","external_party"].includes(row.location_type));
    assert(location);
    for (const [product, amount] of [[one.id, 8000], [ivoryM.id, 1950], [navyM.id,1050], [navyL.id,1050]]) {
      const details = await context.request.get(base + "/api/item-master?product=" + product);
      assert(details.ok());
      const revision = (await details.json()).price.revision;
      const price = await context.request.post(base + "/api/item-master", {headers:{origin:base},
        data:{action:"price",product,amount,revision,operationId:randomUUID()}});
      if (!price.ok()) throw Error("Saving the default price returned " + price.status() + ": " + (await price.json()).error);
    }
    await db.query("select append_item_tax_profile($1,$2,$3,null)",[actor.businessId,cotton.id,{
      id:randomUUID(),effectiveFrom:"2025-09-22",status:"suggested",hsn:"620520",description:"Fictional supplier classification",
      category:"Finished apparel",form:"finished garment",construction:"woven",fibre:"cotton",rule:"apparel",treatment:"standard",
      source:"supplier invoice",reference:"Local catalogue fixture",evidence:"Suggested supplier classification awaiting review.",
    }]);
    await db.query("begin");
    for (const [product, code, qty] of [[one.id,"EX-LH48-OS",1],[navyM.id,"CK18-NV-M",4]]) {
      await db.query("insert into inventory_units(product_id,quantity,company_entity_id,location_id,status,sku) values($1,$2,$3,$4,'in_stock',$5)",
        [product,qty,branch,location.id,code]);
      await db.query("insert into inventory_movements(business_group_id,product_id,to_entity_id,to_location_id,movement_type,quantity,reason) values($1,$2,$3,$4,'inward',$5,'Fictional opening stock')",
        [actor.businessId,product,branch,location.id,qty]);
    }
    await db.query("commit");
    const purchaseId = await recordVariantPurchase({ context, db, actor, branch, location, variantId: navyL.id });
    const page = await context.newPage(),
      errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.setDefaultTimeout(30000);
    const go = (pathname) =>
      page.goto(base + pathname, {
        waitUntil: "domcontentloaded",
        timeout: 90000,
      });
    const btn = (name) => page.getByRole("button", { name, exact: true });
    const heading = (name) =>
      page.getByRole("heading", { name, exact: true }).first();
    const search = page.getByPlaceholder("Search design or code");
    const rows = page.locator(".im-directory-row");
    const shots = [];
    async function capture(node, name, landmark) {
      await expect(landmark).toBeVisible();
      if (await page.locator(".im-directory-list").count()) {
        const expectedPhotos = await rows.evaluateAll(
          (el) =>
            el.filter((x) => !x.textContent.includes("Sage green kurta"))
              .length,
        );
        await expect(rows.locator(".im-directory-photo img")).toHaveCount(expectedPhotos);
      }
      if (await page.locator("input:focus,select:focus").count())
        await page
          .locator("input:focus,select:focus")
          .evaluate((el) => el.blur());
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          Array.from(document.images).map((image) =>
            image.decode().catch(() => {}),
          ),
        );
      });
      assert.deepEqual(errors, []);
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      const file = node.replace(":", "-") + ".png";
      await page.screenshot({
        path: path.join(output, file),
        animations: "disabled",
      });
      shots.push({ node, file, route: page.url().slice(base.length), name });
      await fs.writeFile(
        path.join(output, "captures.json"),
        JSON.stringify(shots, null, 2),
      );
      console.log("Captured " + node + " " + name);
    }
    if (process.argv.includes("--stock-only")) {
      const workerLocation = randomUUID();
      await db.query("insert into inventory_locations(id,company_entity_id,business_group_id,name,location_type) values($1,$2,$3,'Ramesh','external_party'),($4,$2,$3,'North Store','warehouse')",
        [workerLocation, branch, actor.businessId, randomUUID()]);
      await db.query("insert into inventory_units(product_id,quantity,company_entity_id,location_id,status,sku) values($1,6,$2,$3,'in_production','CK18-NV-M')",
        [navyM.id, branch, workerLocation]);
      async function quantities() {
        return (await db.query("select product_id, location_id, status, sum(quantity) as quantity from inventory_units where company_entity_id=$1 and product_id=any($2::uuid[]) group by product_id,location_id,status order by product_id,location_id,status",
          [branch, [navyM.id, navyL.id]])).rows;
      }
      const initial = await quantities();
      await go("/more/products/" + navyM.id + "?section=stock");
      const custody = page.locator(".more-stock-fact").filter({hasText:"Ramesh"});
      await expect(page.getByRole("link",{name:"View original design"}).locator("img")).toBeVisible();
      await expect(custody).toContainText("6 pcs");
      await expect(page.locator(".more-stock-total")).toContainText("4 pieces available");
      await expect(page.getByRole("link",{name:/North Store.*0 pcs/})).toBeVisible();
      await capture("2965:38324","Variant stock with six pieces held by a worker",page.getByRole("link",{name:/Purchase/}).first());
      await go("/more/products/" + cotton.id + "?section=stock");
      await expect(page.locator(".more-product-identity")).toContainText("2 variants");
      await expect(custody).toContainText("Navy / M");
      for (const size of ["M","L"]) {
        const item = page.getByRole("link",{name:new RegExp("Navy / " + size + " CK18-NV-" + size)});
        await expect(item).toContainText(location.name);
        await expect(item).toContainText("4 pcs");
      }
      await capture("2965:38377","Family stock by variant with separate custody",custody);
      await page.getByRole("link",{name:/Navy \/ L CK18-NV-L/}).click();
      const purchase = page.locator('a[href*="/r/' + purchaseId + '"]');
      await expect(purchase).toContainText("Purchase");
      await expect(page.getByRole("link",{name:/North Store.*0 pcs/})).toBeVisible();
      await expect(custody).toHaveCount(0);
      await expect(page.locator(".more-stock-total")).toHaveCount(0);
      await expect(page.getByRole("link",{name:"View original design"}).locator("img")).toBeVisible();
      await capture("2965:38401","Purchased variant with its numbered source",purchase);
      await purchase.click();
      await expect(page).toHaveURL(new RegExp("/r/" + purchaseId));
      await expect(page.getByText("PUR-1042",{exact:false}).first()).toBeVisible();
      assert.deepEqual(await quantities(), initial);
      console.log("PASS available and held stock, scoped family locations, and original purchase with unchanged quantities.");
      return;
    }
    async function editItems() {
      const post = data => context.request.post(base + "/api/item-master", {headers:{origin:base},data});
      const catalogue = async id => {
        const response = await context.request.get(base + "/api/item-master?product=" + id);
        assert(response.ok());
        return response.json();
      };
      async function immutableFacts() {
        const ids = [cotton.id,navyM.id,navyL.id];
        return (await db.query(`select
          (select jsonb_agg(to_jsonb(u) order by u.id) from inventory_units u where u.product_id=any($1)) as units,
          (select jsonb_agg(to_jsonb(m) order by m.id) from inventory_movements m where m.product_id=any($1)) as movements,
          (select jsonb_agg(jsonb_build_array(id,barcode,internal_code,metadata->>'business_product_code') order by id) from products where id=any($1)) as codes,
          (select jsonb_agg(document order by id) from clothing_profiles where target_id=any($1::uuid[]::text[])) as original_photos,
          (select document from purchase_invoice_receipts where purchase_id=$2) as receipt`, [ids,purchaseId])).rows[0];
      }
      const before = await immutableFacts();
      assert(before.units.length && before.movements.length && before.original_photos.length && before.receipt);
      await go("/more/products/" + cotton.id);
      await expect(btn("Edit")).toBeEnabled();
      await btn("Edit").click();
      await expect(heading("Edit design")).toBeVisible();
      await expect(page.getByLabel("Business code", {exact:true})).toHaveAttribute("readonly","");
      await expect(page.getByLabel("Design name")).toHaveValue("Cotton kurta");
      await expect(page.getByLabel("Category")).toHaveValue("finished_garment");
      await capture("2965:35384","Edit the stored Cotton kurta design",page.getByRole("button", {name:/^Replace design photo/}));
      await page.getByRole("button", {name:/^Replace design photo/}).click();
      await expect(page.getByText("Replace selected photo", {exact:false}).first()).toBeVisible();
      await go("/more/products/" + cotton.id);
      await btn("Edit").click();
      await page.getByLabel("Design name").fill("Cotton kurta revised");
      await page.getByLabel("Category").selectOption("accessory");
      // Drop just the browser acknowledgement of a successful commit. Reopen the
      // editor after refresh and resubmit the same saved operation.
      let sent;
      await page.route("**/api/item-master", async route => {
        sent = route.request().postDataJSON();
        const committed = await route.fetch(); assert.equal(committed.status(),200, await committed.text());
        await route.abort("failed");
      },{times:1});
      await btn("Save changes").click();
      await expect(btn("Retry save")).toBeVisible();
      await page.reload();
      await btn("Edit").click();
      await btn("Retry save").click();
      await expect(heading("Cotton kurta revised")).toBeVisible();
      const revised = await catalogue(cotton.id);
      assert.equal(revised.price.revision,sent.revision+1);
      assert.equal((await db.query("select category from products where id=$1",[cotton.id])).rows[0].category,"accessory");
      assert.equal((await post({...sent,title:"Another title"})).status(),409);
      assert.equal((await post({...sent,operationId:randomUUID()})).status(),409);
      const restore = await post({...sent,operationId:randomUUID(),revision:revised.price.revision,title:"Cotton kurta",category:"finished_garment"});
      assert(restore.ok());
      await go("/more/products/" + navyM.id);
      await btn("Item options").click();
      await btn("Edit variant").click();
      await expect(heading("Edit variant")).toBeVisible();
      await expect(page.getByText("Design photo", {exact:true})).toBeVisible();
      const retail = page.getByLabel("Selling price",{exact:true});
      await expect(retail).toHaveValue("₹1,050");
      await expect(page.getByLabel("Business item code")).toHaveValue("CK18-NV-M");
      await capture("2965:35448","Edit the saved Navy M variant",btn("Save changes"));
      await page.getByLabel("Size", {exact:true}).fill("L");
      await expect(retail).toHaveAttribute("readonly","");
      await btn("Save changes").click();
      await expect(page.locator(".more-catalogue-edit").getByRole("alert")).toContainText("already has a variant");
      const original = await catalogue(navyM.id);
      assert.equal(original.price.amount,1050);
      const protectedPrice = await post({action:"edit_variant",product:navyM.id,operationId:randomUUID(),
        revision:original.price.revision,colour:"Indigo",size:"M",amount:1100});
      assert.equal(protectedPrice.status(),409);
      const protectedRow = (await catalogue(navyM.id)).variants.find(x=>x.id===navyM.id);
      assert.equal(protectedRow.colour,"Navy");
      await page.getByLabel("Colour",{exact:true}).fill("Indigo");
      await page.getByLabel("Size",{exact:true}).fill("M");
      await btn("Save changes").click();
      await expect(heading("Variant details")).toBeVisible();
      const changed = await catalogue(navyM.id);
      const row = changed.variants.find(x => x.id===navyM.id);
      assert.deepEqual([row.colour,row.size,changed.price.amount,changed.price.revision],["Indigo","M",1050,original.price.revision+1]);
      const extra = await seed("Cotton kurta · Navy / XS","CK18-NV-XS",{parent:cotton.id,colour:"Navy",size:"XS"});
      await go("/more/products/" + extra.id);
      await btn("Item options").click();
      await btn("Edit variant").click();
      await page.getByLabel("Colour",{exact:true}).fill("Teal");
      await page.getByLabel("Selling price",{exact:true}).fill("1100");
      await btn("Save changes").click();
      await expect(heading("Variant details")).toBeVisible();
      const priced = await catalogue(extra.id);
      assert.equal(priced.variants.find(x => x.id === extra.id).colour,"Teal");
      assert.equal(priced.price.amount,1100);
      assert(priced.defaultHistory.some(x=>x.action==="price" && x.after===1100));
      const scope = {action:"edit_variant",product:navyM.id,operationId:randomUUID(),revision:changed.price.revision,colour:"Navy",size:"M"};
      assert.equal((await post({...scope,quantity:99})).status(),400);
      assert.equal((await post({...scope,code:"REASSIGN"})).status(),400);
      assert.equal((await post({...scope,product:cotton.id,revision:(await catalogue(cotton.id)).price.revision})).status(),400);
      assert.deepEqual(await immutableFacts(),before);
      console.log("PASS authenticated catalogue edits, photo replacement entry, duplicate variant rejection, atomic default price, lost-response replay, immutable stock, photos, codes and receipt.");
    }
    if (process.argv[4] === "edit") { await editItems(); assert.deepEqual(errors, []); return; }
    if (process.argv[4] === "scan") {
      try {
        await require("./v3-sales-piece-scanner.cjs").verify({
          base, page, capture, db, context, purchaseId, branch, location, output, signIn, actor,
        });
        assert.deepEqual(errors, []);
      } catch (error) {
        // Only the disposable synthetic screen is stored. Cookies and request headers are excluded.
        await page.screenshot({path:path.join(output,"last-connected-screen.png")}).catch(() => {});
        await fs.writeFile(path.join(output,"connected-failure.txt"), [
          new URL(page.url()).pathname,
          error.message.split("Call log:")[0],
          ...(error.stack?.match(/^    at .*scripts\/integration\/.*$/gm) ?? []),
          await page.locator("body").innerText().catch(() => ""),
        ].join("\n").slice(0,6000));
        throw error;
      }
      return;
    }
    async function directory(node, title, count) {
      await go("/more/products");
      await expect(rows).toHaveCount(count);
      await capture(node, title, rows.first());
    }
    async function filter(node, query, title) {
      await search.fill(query);
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText(title);
      for (const [control, weight, size] of [
        [search, "400", "12px"], [rows.locator("b"), "600", "15px"],
        [rows.locator("small"), "400", "12px"], [btn("Clear search"), "500", "13px"],
      ]) {
        await expect(control).toHaveCSS("font-family", /Manrope/);
        await expect(control).toHaveCSS("font-weight", weight);
        await expect(control).toHaveCSS("font-size", size);
      }
      await expect(page.locator(".wf-item-search-icon")).toHaveAttribute("src", "/approved/icons/catalogue-search.svg");
      await expect(rows.locator(".wf-item-chevron")).toHaveAttribute("src", "/approved/icons/catalogue-chevron.svg");
      await capture(node, "Search " + query, btn("Clear search"));
      await btn("Clear search").click();
      await expect(search).toHaveValue("");
    }
    async function variant(parent, colour, size, code, price, node) {
      await go("/more/products/new?parent=" + parent);
      await expect(page.locator(".wf-master-caption")).toContainText(
        parent === cotton.id ? "Cotton kurta" : "Sage green kurta",
      );
      await page.getByLabel("Colour", { exact: true }).fill(colour);
      await page.getByLabel("Size", { exact: true }).fill(size);
      await page.getByLabel("Business item code", { exact: true }).fill(code);
      await page
        .getByLabel("Selling price", { exact: true })
        .fill(String(price));
      await capture(
        node,
        "Add variant " + colour + " / " + size,
        btn("Save variant"),
      );
      await btn("Save variant").click();
      await expect(heading("Variant created")).toBeVisible();
      await expect(page.locator(".wf-review-row dd").first()).toContainText(
        String(price).replace(/\B(?=(\d{3})+(?!\d))/g, ","),
      );
      const jump = page.getByRole("link", {
        name: new RegExp(colour + " / " + size),
      });
      const id = (await jump.getAttribute("href")).split("/").at(-1);
      const r = await context.request.get(
        base + "/api/item-master?product=" + id,
      );
      assert(r.ok());
      const details = await r.json();
      assert.equal(details.parentId, parent);
      assert.equal(details.price.amount, price);
      const specific = details.variants.find((v) => v.id === id);
      assert.equal(specific.available, 0);
      assert.equal(specific.code, code);
      await expect(page.locator(".wf-variant-stock strong")).toHaveText(
        "0 pcs",
      );
      await expect(page.locator(".wf-variant-activity")).toContainText(
        "No receipt yet",
      );
      if (parent === cotton.id)
        await capture("2965:35622", "Navy XL created at zero stock", jump);
      await page.getByRole("link", { name: "View items", exact: true }).click();
    }
    await directory("2965:34130", "Design directory", 4);
    await filter("2965:35303", "Cotton", "Cotton kurta");
    for (const [item, node, title, variantLabel] of [
      [maroon, "2965:35318", "Maroon lehenga", /One size.*1 pcs?/],
      [ivory, "2965:35351", "Chikankari kurta", /Ivory \/ M.*0 pcs/],
    ]) {
      await go("/more/products/" + item.id);
      await expect(page.getByText("Needs review", {exact:true})).toBeVisible();
      await expect(page.getByRole("button",{name:/Selling price/})).toContainText(item === maroon ? "₹8,000" : "₹1,950");
      await capture(node, title, page.getByRole("link", {name:variantLabel}));
      const photo = page.locator(".more-identity-media img").first();
      await expect(photo).toBeVisible();
      assert(await photo.evaluate(img => img.complete && img.naturalWidth > 0));
    }
    await go("/more/products/" + navyL.id);
    await expect(heading("Variant details")).toBeVisible();
    await expect(page.getByRole("button",{name:/Selling price/})).toContainText("₹1,050");
    const availability = page.getByRole("button", {name: /Available stock/});
    await expect(availability).toContainText("4 pcs");
    await expect(availability).toContainText(location.name);
    await expect(availability).toHaveCSS("background-color", "rgb(226, 231, 239)");
    await expect(page.getByText("CK18-NV-L", {exact:false}).first()).toBeVisible();
    const purchaseLink = page.getByRole("link", {name: /Purchase/}).first();
    await expect(purchaseLink).toContainText("PUR-1042");
    await expect(purchaseLink).toHaveAttribute("href", new RegExp("/r/" + purchaseId));
    await capture("2965:35438","Purchased Navy L variant",purchaseLink);
    await purchaseLink.click();
    await expect(page).toHaveURL(new RegExp("/r/" + purchaseId));
    await expect(page.getByText("PUR-1042", {exact:false}).first()).toBeVisible();
    await variant(cotton.id, "Navy", "XL", "CK18-NV-XL", 1050, "2965:35410");
    await go("/more/products/" + cotton.id);
    for (const [size, qty] of [["M",4],["L",4],["XL",0]]) {
      await expect(page.getByRole("link",{name:new RegExp("Navy / " + size + ".*" + qty + " pcs")})).toBeVisible();
    }
    await expect(page.locator(".more-variant-row strong")).toHaveText(["Navy / M", "Navy / L", "Navy / XL"]);
    await expect(page.getByRole("status").filter({hasText:"XL variant added"})).toBeVisible();
    await capture("2965:35712", "Cotton design after XL added", page.getByRole("link",{name:/Navy \/ XL/}));
    await page.getByRole("button",{name:/Pricing & tax/}).click();
    await page.locator(".more-tax-classification > summary").click();
    const tax = page.getByRole("dialog",{name:"Tax details",exact:true});
    await expect(tax.getByText("620520",{exact:true})).toBeVisible();
    await expect(tax.getByText("Not yet verified",{exact:true})).toBeVisible();
    await capture("2965:35930","Suggested HSN for CK18, awaiting verification",tax.getByRole("button",{name:"Save for review",exact:true}));
    await tax.getByRole("button",{name:"Save for review",exact:true}).click();
    await expect(tax.getByRole("combobox",{name:/^Status\b/})).toHaveValue("needs review").catch(async error => {
      await page.screenshot({path:path.join(output,"tax-editor-diagnostic.png")});
      throw error;
    });
    await tax.getByLabel("Review reason and evidence").fill("Fictional buyer requested a review of the supplier classification before sale.");
    await tax.getByRole("button",{name:"Save review",exact:true}).click();
    await expect(tax.getByText("Tax review saved.",{exact:false})).toBeVisible();
    const taxRead = await context.request.get(base+"/api/products/"+cotton.id+"/tax-profile");
    assert.equal((await taxRead.json()).profiles[0].status,"needs review");
    await directory("2965:35819", "Designs after Navy XL", 4);
    await filter("2965:35900", "Cotton", "Cotton kurta");
    await page.getByRole("link", { name: "New item", exact: true }).click();
    await page
      .getByLabel("Design name", { exact: true })
      .fill("Sage green kurta");
    await page.getByLabel("Business code", { exact: true }).fill("SG25");
    await page
      .getByLabel("Category", { exact: true })
      .selectOption("finished_garment");
    await capture("2965:35277", "New Sage design", btn("Save item"));
    await btn("Save item").click();
    const add = page.getByRole("link", { name: /Add the first variant/ });
    await capture("2965:35589", "New design persisted", add);
    const sage = new URL(await add.getAttribute("href"), base).searchParams.get(
      "parent",
    );
    await page.getByRole("link", { name: "View items", exact: true }).click();
    await directory("2965:35645", "Directory after creating Sage", 5);
    await filter("2965:35771", "Sage", "Sage green kurta");
    await variant(sage, "Sage", "M", "SG25-SG-M", 1200, "2965:35684");
    await directory("2965:35861", "Directory after Sage M", 5);
    await filter("2965:35915", "Sage", "Sage green kurta");
    await search.fill("SG25-SG-M");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Sage green kurta");
    await rows.first().click();
    await capture(
      "2965:35786",
      "Sage design with saved variant and stock",
      page.getByRole("link", { name: /Sage \/ M.*0 pcs/ }),
    );
    await editItems();
    assert.deepEqual(errors, []);
    console.log(
      "PASS authenticated design creation, a purchased variant and its original receipt, zero-stock variants, family counts, variant-code search and clear across " +
        shots.length +
        " approved states.",
    );
  } finally {
    await db.end();
    await browser.close();
  }
}
main().catch((err) => {
  console.error(err.message.split("Call log:")[0]);
  for (const frame of err.stack?.match(/^    at .*scripts\/integration\/.*$/gm) ?? []) console.error(frame);
  process.exitCode = 1;
});
