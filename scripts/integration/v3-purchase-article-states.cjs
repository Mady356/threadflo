/** One isolated owner, genuine saved purchase drafts and the application's normal photo and receipt flows. */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { checkInvoiceShare } = require("./purchase-invoice-share.cjs");
const { checkCapturedPurchase } = require("./v3-captured-purchase.cjs");
const { Client } = require("pg");
const { expect: assertions } = require("@playwright/test");
const { base, openLocalOwner, assertLocalTestBackend } = require("./v3-local-owner.cjs");

const expect = assertions.configure({ timeout: 15000 });
async function main() {
  const [configPath, out] = process.argv.slice(2);
  const config = JSON.parse(await fs.readFile(configPath));
  assertLocalTestBackend(config);
  const { auth, branch, browser, context } = await openLocalOwner(
    configPath,
    "PurchaseArticles",
  );
  const db = new Client({ connectionString: config.DB_URL });
  await fs.mkdir(out, { recursive: true });
  const page = await context.newPage();
  const captures = [],
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const button = (scope, name) =>
    scope.getByRole("button", { name, exact: true });
  async function openCharges() {
    const action = page.getByRole("button", {name:/Discounts, charges.*GST/});
    if (!await action.isVisible()) await page.getByText("Invoice and delivery details", {exact:true}).click();
    await action.click();
  }
  const article = (name) =>
    page
      .locator(".purchase-product-card")
      .filter({
        has: page.getByRole("button", {
          name: "Edit Article " + name,
          exact: true,
        }),
      });
  async function capture(node, target, surface = page) {
    await expect(target).toBeVisible();
    await page.evaluate(async () => {
      await document.fonts.ready;
      if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur();
    });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    const file = node.replace(":", "-") + ".png";
    await surface.screenshot({
      path: path.join(out, file),
      animations: "disabled",
    });
    captures.push({ node, file, route: new URL(page.url()).pathname });
    await fs.writeFile(
      path.join(out, "captures.json"),
      JSON.stringify(captures, null, 2),
    );
  }
  try {
    await db.connect();
    const actor = (
      await (await context.request.get(base + "/api/auth/me")).json()
    ).user;
    const location = (
      await db.query(
        "select id from inventory_locations where company_entity_id=$1 and business_group_id=$2 order by created_at limit 1",
        [branch, actor.businessId],
      )
    ).rows[0].id;
    await db.query(
      "update inventory_locations set name='Main Godown' where id=$1 and company_entity_id=$2",
      [location, branch],
    );
    const showroom = randomUUID();
    await db.query(
      "insert into inventory_locations(id,name,company_entity_id,business_group_id) values($1,'Showroom',$2,$3)",
      [showroom, branch, actor.businessId],
    );
    const supplier = randomUUID();
    const savedSupplier = await context.request.post(
      base + "/api/workspace/contacts",
      {
        headers: { origin: base },
        data: {
          entity: branch,
          id: supplier,
          operationId: randomUUID(),
          type: "supplier",
          name: "Example Textiles",
          phone: "9000003021",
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
      savedSupplier.ok(),
      "Save the branch supplier: " + savedSupplier.status(),
    );
    async function draft(items, { billNo = "EX-1042", voucher = "", missingHsn = "", names = {}, manual = true, chooseSupplier = false } = {}) {
      const d = {
        id: randomUUID(),
        form: "pe",
        conf: {},
        history: [],
        h: {
          item_identity_version: 3,
          purchase_receiving_version: 1,
          company_entity_id: branch,
          godown: location,
          party: chooseSupplier ? "" : supplier,
          supplier_name: chooseSupplier ? "" : "Example Textiles",
          purchase_supplier_state: "matched",
          bill_no: billNo,
          ...(voucher ? { vchr: voucher } : {}),
          date: "2026-11-02",
          purchase_manual_entry: manual,
          physical_receipt_confirmed: false,
          tax_treatment: "cgst_sgst",
          reverse: false,
        },
        lines: items.map(([code, qty, rate, parts, receivedQty = qty, invoicedSizes]) => ({
          id: randomUUID(),
          pid: "",
          name: names[code] || "Article " + code,
          supplierCode: code,
          code: "",
          category: code === "KS-07" ? "shirt" : "kurta",
          qty,
          receivedQty,
          unit: "pcs",
          rate,
          gst: 5,
          hsn: code === missingHsn ? "" : "6205",
          ...(invoicedSizes ? {receiptVariantPlan: JSON.stringify(invoicedSizes.map(([size, quantity]) => ({colour: "", size, quantity})))} : {}),
          ...(parts
            ? {
                receiptPartitions: JSON.stringify(
                  parts.map(([colour, size, quantity, place = location]) => ({
                    id: randomUUID(),
                    colour,
                    size,
                    quantity,
                    location: place,
                  })),
                ),
              }
            : {}),
        })),
      };
      let prepared = d;
      if (items.length) {
        const response = await context.request.post(base + "/api/purchase-invoices/identity", { data: { document: d } });
        assert(response.ok(), "Resolve purchase identity: " + response.status());
        prepared = (await response.json()).document;
      }
      const key = `threadflo:draft:v1:${actor.businessId}:${actor.id}:${branch}:pe:${d.id}`;
      const write = await context.request.put(
        base + "/api/visual-decomposition/draft",
        {
          data: {
            key,
            businessId: actor.businessId,
            savedAt: Date.now(),
            doc: prepared,
          },
        },
      );
      assert(write.ok(), "Persist the actual draft: " + write.status());
      await page.goto(base + "/purchase/purchase-entry?draft=" + d.id);
      await expect(
        page.getByRole("heading", { name: !items.length && manual ? "Purchase details" : "Review purchase", exact: true }),
      ).toBeVisible();
      return d.id;
    }
    const ck = ["CK-18", 12, 500],
      sg = ["SG-25", 10, 480],
      ks = ["KS-07", 8, 350];
    async function received(qty) {
      await page.getByRole("button", { name: "Continue to receive", exact: true }).click();
      const screen = page.getByRole("dialog", {
        name: "Received items",
        exact: true,
      });
      await expect(screen).toContainText(qty + " pcs invoiced");
      return screen;
    }
    async function photo(nodeCapture, nodeReview, detail) {
      const camera = page.locator(".purchase-product-camera");
      const choose = button(camera, "Choose from gallery");
      await expect(choose).toBeEnabled();
      await expect(camera).not.toContainText("Opening camera…");
      await capture(nodeCapture, choose);
      const file = path.resolve("public/visual-decomposition/kurta_front.png");
      async function upload() {
        const prompt = page.waitForEvent("filechooser");
        await choose.click();
        await (await prompt).setFiles(file);
        const img = camera.getByRole("img", { name: "Item photo to check" });
        await expect(img).toBeVisible();
        assert(
          await img.evaluate(async (img) => {
            await img.decode();
            return img.naturalWidth > 0;
          }),
        );
      }
      await upload();
      await expect(
        camera.getByRole("button", { name: "Add detail / another angle" }),
      ).toHaveCount(detail ? 1 : 0);
      await capture(nodeReview, button(camera, "Use photo"));
      await button(camera, "Retake").click();
      await expect(choose).toBeVisible();
      await upload();
      await button(camera, "Use photo").click();
      await expect(camera).toHaveCount(0);
    }
    async function attachCotton(screen, reviewNode) {
      await button(screen, "Add photo for Article CK-18").click();
      const camera = page.locator(".purchase-product-camera");
      const chooser = page.waitForEvent("filechooser");
      await button(camera, "Choose from gallery").click();
      await (
        await chooser
      ).setFiles(path.join(__dirname, "../fixtures/v3-item-photos/cotton.png"));
      if (reviewNode) {
        await camera.getByRole("img", {name: "Item photo to check"}).evaluate(img => img.decode());
        await capture(reviewNode, button(camera, "Use photo"));
      }
      await button(camera, "Use photo").click();
      await expect(screen).toBeVisible();
      const img = button(screen, "View photo for Article CK-18").locator("img");
      await expect(img).toBeVisible();
      assert(
        await img.evaluate(async (img) => {
          await img.decode();
          return img.naturalWidth > 0;
        }),
      );
    }
    async function checkMissingHsn() {
      await draft([["CK-18",12,500,[["Navy","M",8],["Navy","L",4]]],["KS-07",8,350,[["White","6Y",8]]]], {
        billNo: "EX-1042-REVIEW", missingHsn: "CK-18", names: {"CK-18":"Cotton kurta","KS-07":"Kids shirt"},
      });
      const validation = page.locator(".purchase-product-card").filter({hasText:"Cotton kurta"});
      await expect(validation).toContainText("HSN needs checking");
      await expect(button(page,"Continue to receive")).toBeDisabled();
      await expect(validation.getByText("Item Master tax classification needs review.", {exact:true})).toHaveCount(0);
      await capture("2873:92892",validation.getByText("HSN needs checking",{exact:false}).first());
      await page.getByRole("button",{name:/Discounts, charges.*GST/}).click();
      const tax = page.getByRole("dialog",{name:"Purchase needs details",exact:true});
      await expect(tax).toContainText("Cotton kurta");
      await capture("2873:91227",button(tax,"Review item tax details"));
      await button(tax,"Review item tax details").click();
      await expect(button(page,"Confirm item details")).toBeDisabled();
      await page.getByLabel("Cotton kurta HSN",{exact:true}).fill("6205");
      await expect(button(page,"Confirm item details")).toBeEnabled();
      await button(page,"Confirm item details").click();
      await expect(validation).not.toContainText("HSN needs checking");
    }
    if (process.env.V3_PURCHASE_MANUAL === "1") {
      const { checkManualPurchase } = require("./v3-purchase-manual.cjs");
      await checkManualPurchase({page, context, actor, branch, supplier, base, draft, button, capture, db});
      assert.deepEqual(errors, []);
      return;
    }
    if (process.env.V3_PURCHASE_HSN === "1") {
      await checkMissingHsn();
      assert.deepEqual(errors, []);
      console.log("PASS authenticated HSN validation, native review and explicit tax confirmation.");
      return;
    }
    if (process.env.V3_PURCHASE_REVIEW === "1") {
      await draft([ck, sg, ks]);
      const first = article("CK-18");
      const charges = page.getByRole("dialog", {name:"Discounts, charges & GST", exact:true});
      await openCharges();
      await capture("2877:59099", button(charges, "Save changes"), charges);
      const options = button(charges, "Additional invoice details");
      await options.click();
      await charges.getByLabel("Invoice discount basis").selectOption("amount");
      await charges.getByLabel("Freight GST · %", {exact:true}).fill("12");
      await options.click();
      await charges.getByLabel("Invoice discount · ₹", {exact:true}).fill("20");
      await button(charges, "Cancel").click();
      await openCharges();
      await expect(charges.getByLabel("Invoice discount · %", {exact:true})).toBeVisible();
      await options.click();
      await expect(charges.getByLabel("Freight GST · %", {exact:true})).not.toHaveValue("12");
      await options.click();
      await charges.getByLabel("Freight · ₹", {exact:true}).fill("15");
      await button(charges,"Save changes").click();
      await openCharges();
      await expect(charges.getByLabel("Freight · ₹", {exact:true})).toHaveValue("15");
      await charges.getByLabel("Freight · ₹", {exact:true}).fill("0");
      await button(charges,"Save changes").click();
      await attachCotton(first, "2873:91057");
      await button(await received(30), "Back to purchase").click();
      await expect(button(page, "Continue to receive")).toBeEnabled();
      await button(first, "Add sizes").click();
      const sizes = first.getByRole("region", {name: "Article CK-18 sizes"});
      await expect(sizes.getByLabel("Article CK-18 size quantity 1")).toHaveValue("12");
      await capture("2873:92615", button(sizes, "Add size"));
      await sizes.getByLabel("Article CK-18 size 1", {exact:true}).fill("M");
      await sizes.getByLabel("Article CK-18 size quantity 1").fill("8");
      await button(sizes, "Add size").click();
      await expect(sizes.getByLabel("Article CK-18 size quantity 2")).toHaveValue("4");
      await expect(sizes).toContainText("4 of 12 pcs remaining");
      await expect(button(sizes, "Done")).toBeDisabled();
      await capture("2873:92630", button(sizes, "Add size"));
      await sizes.getByLabel("Article CK-18 size 2", {exact:true}).fill("L");
      await button(sizes, "Done").click();
      await expect(first.getByRole("button",{name:/M · 8.*L · 4.*Edit/})).toBeVisible();
      await button(await received(30), "Back to purchase").click();
      await expect(button(page, "Continue to receive")).toBeEnabled();
      await page.locator(".purchase-review-content").evaluate(el => el.scrollTo(0,0));
      await capture("2873:92600", button(first, "Edit Article CK-18"));
      await button(first,"Add colour").click();
      const colour = page.getByRole("dialog", {name:"Add colour", exact:true});
      await colour.getByLabel("New colour").fill("Red");
      await colour.getByLabel("New size 1", {exact:true}).fill("M");
      await expect(button(colour,"Add colour")).toBeDisabled();
      await capture("2873:90954", button(colour,"Cancel"));
      await colour.getByLabel("Variant 1 quantity", {exact:true}).fill("1");
      await expect(button(colour,"Add colour")).toBeDisabled();
      await colour.getByLabel("Existing variant 1 quantity").fill("7");
      await expect(button(colour,"Add colour")).toBeEnabled();
      await button(colour,"Cancel").click();
      await expect(first.getByRole("button",{name:/M · 8.*L · 4.*Edit/})).toBeVisible();
      await button(first, "Edit Article CK-18").click();
      await button(first, "+ Add note").click();
      const note = page.getByRole("dialog", {name:"Item note",exact:true});
      await note.getByRole("textbox").fill("Check stitching before display");
      await capture("2873:91133", button(note, "Save note"));
      await button(note, "Save note").click();
      await button(first, "Edit note").click();
      await expect(note.getByRole("textbox")).toHaveValue("Check stitching before display");
      await button(note, "Cancel").click();
      for (const [node, secondQty, place] of [["2873:92163",4,showroom], ["2873:92178",2,location]]) {
        await draft([["CK-18",12,500,[["","M",8,location],["","L",secondQty,place]],8+secondQty,[["M",8],["L",4]]],sg,ks]);
        const receipt = await received(30);
        await expect(receipt.getByLabel("Received Article CK-18", {exact:true})).toHaveValue(String(8+secondQty));
        await button(receipt,"Back to purchase").click();
        await expect(first.getByRole("button",{name:/M · 8.*L · 4.*Edit/})).toBeVisible();
        await page.locator(".purchase-review-content").evaluate(el => el.scrollTo(0,0));
        await capture(node,button(first,"Edit Article CK-18"));
      }
      assert.deepEqual(errors, []);
      console.log("PASS nine signed-in Purchase review states, advanced charge save and cancel, colour reallocation, saved original photo, two size allocations, item note persistence, split locations and partial receipt. No purchase was posted.");
      return;
    }
    if (process.env.V3_SELECTED_RETURN === "1" || process.env.V3_SUPPLIER_ACCOUNT === "1") {
      await draft([["CK-18", 30, 500, [["", "M", 24, location], ["", "M", 6, showroom]], 30, [["M", 30]]]], { voucher: "PUR-1042" });
      const receiving = await received(30);
      if (process.env.V3_SELECTED_RETURN === "1") await attachCotton(receiving);
      const posted = page.waitForResponse(res => res.request().method() === "POST" && new URL(res.url()).pathname === "/api/purchase-invoices/share-post");
      await button(receiving, "Confirm purchase").click();
      const reply = await posted;
      assert(reply.ok(), "Record original purchase for selected returns: " + (reply.ok() ? reply.status() : await reply.text()));
      const purchase = (await reply.json()).purchaseId;
      await button(page.getByRole("dialog", { name: "Purchase invoice", exact: true }), "Done").click();
      await expect(page.getByRole("heading", { name: "Purchase recorded", exact: true })).toBeVisible();
      if (process.env.V3_SUPPLIER_ACCOUNT === "1") {
        const supplierPath = "/more/parties/" + supplier;
        const accountUrl = base + "/api/workspace/party-account?" + new URLSearchParams({ entity: branch, party: supplier, kind: "supplier", offset: "0" });
        const initial = await (await context.request.get(accountUrl)).json();
        const entry = initial.entries.find(row => row.kind === "purchase" && row.invoice_id === purchase);
        assert(entry && entry.amount > 0);
        assert.equal(initial.summary.balanceDue, entry.balance);
        await page.goto(base + supplierPath);
        const purchaseRow = page.getByRole("button", { name: /^Purchases/ });
        await expect(purchaseRow).toContainText(entry.reference);
        await capture("2965:34998", page.getByText("•••• 3021", {exact:true}));
        await purchaseRow.click();
        const original = page.getByRole("link", { name: new RegExp(entry.reference) });
        await expect(original).toHaveAttribute("href", new RegExp("/r/" + purchase));
        await expect(original).toContainText("PUR-1042");
        await expect(original).toContainText(/30 (pcs|pieces)/);
        await capture("2965:35011", original);
        await button(page, "Back").click();
        await button(page, "Edit").click();
        const edit = page.getByRole("dialog", {name: "Edit supplier", exact:true});
        const replacement = edit.getByLabel("Replace GSTIN (optional)", {exact:true});
        await expect(replacement).toBeEnabled();
        await replacement.focus();
        await expect(replacement).toBeFocused();
        await expect(edit.getByText(/Current GSTIN: 19ABCDE1234F1Z5/)).toBeVisible();
        await edit.getByLabel("Contact note (optional)", {exact:true}).fill("Call before dispatch");
        await capture("2965:35136", button(edit, "Save changes"));
        await button(edit, "Save changes").click();
        await capture("2965:35150", page.getByText("Call before dispatch", {exact:true}));
        await page.getByRole("link", {name:/Supplier account/}).click();
        const invoice = page.getByRole("button", {name:/^Purchase invoice/});
        await capture("2965:35019", invoice);
        await invoice.click();
        const originalInvoice = page.getByRole("link", {name:"Open original invoice"});
        await expect(originalInvoice).toHaveAttribute("href", new RegExp("/r/" + purchase));
        await originalInvoice.click();
        await expect(page).toHaveURL(new RegExp("/r/" + purchase));
        await expect(button(page,"View ›")).toBeVisible();
        const final = await (await context.request.get(accountUrl)).json();
        assert.deepEqual(final.summary, initial.summary);
        assert.deepEqual(final.entries, initial.entries);
        assert.deepEqual(errors, []);
        console.log("PASS supplier purchase, saved contact note, original invoice and unchanged account totals in five authenticated states.");
        return;
      }
      await require("./v3-purchase-selected-pieces.cjs").verifySelectedReturn({base, page, context, capture, db, purchase, location, showroom, group:actor.businessId});
      assert.deepEqual(errors, []);
      return;
    }
    await checkCapturedPurchase({base, branch, location, supplier, actor, auth, page, context, capture, db});
    if (process.env.V3_CAPTURED_PURCHASE_ONLY === "1") {
      assert.deepEqual(errors, []);
      console.log("PASS: signed-in captured invoice and staged line corrections; original bytes and values preserved.");
      return;
    }
    await draft([ck, sg, ks]);
    let screen = await received(30);
    await expect(screen.locator(".purchase-receipt-card")).toHaveCount(3);
    await attachCotton(screen);
    await expect(screen.getByText("Size not set", { exact: true })).toHaveCount(
      3,
    );
    await capture(
      "2873:92193",
      screen.getByLabel("Received Article CK-18", { exact: true }),
    );
    await button(screen, "Back to purchase").click();
    await button(article("KS-07"), "Add photo for Article KS-07").click();
    await photo("2873:91077", "2873:91091", true);
    await draft([
      [
        "CK-18",
        12,
        500,
        [
          ["", "M", 8],
          ["", "", 4],
        ],
      ],
      sg,
      ks,
    ]);
    screen = await received(30);
    await expect(
      screen.locator(".purchase-receipt-card").first(),
    ).toContainText("M");
    await attachCotton(screen);
    await expect(
      screen.locator(".purchase-received-sizes").first(),
    ).toContainText("4 pcs size not set");
    await capture(
      "2873:92203",
      screen.getByLabel("Received Article CK-18", { exact: true }),
    );
    await draft([
      [
        "CK-18",
        12,
        500,
        [
          ["Navy", "M", 8],
          ["Navy", "L", 4],
        ],
      ],
    ]);
    await article("CK-18")
      .getByRole("button", { name: /Navy.*M.*8/ })
      .click();
    await page
      .getByRole("button", { name: "Photo for Navy M", exact: true })
      .click();
    await photo("2873:91111", "2873:91121", false);
    const manualId = await draft([ck]);
    await openCharges();
    const charges = page.getByRole("dialog",{name:"Discounts, charges & GST",exact:true});
    const freight = charges.getByLabel("Freight · ₹",{exact:true});
    await capture("2877:59099",button(charges,"Save changes"));
    await freight.fill("200");
    await button(charges,"Cancel").click();
    await openCharges();
    await expect(freight).not.toHaveValue("200");
    await freight.fill("50");
    await button(charges,"Save changes").click();
    await openCharges();
    await expect(freight).toHaveValue("50");
    await freight.fill("0");
    await button(charges,"Save changes").click();
    const details = page.locator("details[open]").filter({ has: page.getByText("Invoice and delivery details", {exact:true}) });
    if (await details.count()) await details.locator("summary").first().click();
    const card = article("CK-18");
    await button(card, "Add sizes").click();
    const sizes = card.getByRole("region", { name: "Article CK-18 sizes" });
    const size = (n) =>
      sizes.getByLabel("Article CK-18 size " + n, { exact: true });
    const quantity = (n) =>
      sizes.getByLabel("Article CK-18 size quantity " + n, { exact: true });
    await size(1).fill("M");
    await quantity(1).fill("8");
    await expect(button(sizes, "Done")).toBeDisabled();
    await button(sizes, "Add size").click();
    await size(2).fill("L");
    await expect(quantity(2)).toHaveValue("4");
    await expect(sizes.getByText("0 of 12 pcs remaining")).toBeVisible();
    await capture("2880:19976", button(sizes, "Done"));
    await button(sizes, "Done").click();
    screen = await received(12);
    await expect(
      screen.getByLabel("Received Article CK-18", { exact: true }),
    ).toHaveValue("12");
    await capture(
      "2880:19874",
      screen.getByText("Main Godown", { exact: true }).first().locator(".."),
    );
    const step = page.getByRole("dialog", { name: "Received items", exact: true }),
      preview = page.getByRole("dialog", { name: "Purchase invoice", exact: true });
    await expect(step.locator(".purchase-receiving-total")).toContainText("incl. ₹300 GST₹6,300");
    await expect(button(step, "Confirm purchase")).toBeEnabled();
    const untouched = await db.query(
      "select count(*)::int as n from inventory_units where company_entity_id=$1",
      [branch],
    );
    assert.equal(untouched.rows[0].n, 0);
    await button(step, "Back to purchase").click();
    await expect(button(page, "Continue to receive")).toBeEnabled();
    await capture("2873:91580", button(page, "Continue to receive"));
    for (const [state, parts, n] of [
      [
        "2873:92863",
        [
          ["", "M", 8],
          ["", "L", 4],
        ],
        12,
      ],
      [
        "2882:62664",
        [
          ["", "M", 8],
          ["", "L", 2],
        ],
        10,
      ],
      [
        "2882:62693",
        [
          ["", "M", 8],
          ["", "L", 4, showroom],
        ],
        12,
      ],
    ]) {
      await draft([["CK-18", 12, 500, parts, n, [["M",8],["L",4]]], sg, ks]);
      screen = await received(30);
      await attachCotton(screen);
      const firstReceipt = screen.locator(".purchase-receipt-card").first();
      await expect(firstReceipt.getByLabel("Received Article CK-18", {exact:true})).toHaveValue(String(n));
      if (n === 10) {
        const pending = firstReceipt.locator(".purchase-pending-sizes");
        await expect(pending.locator("summary")).toHaveText("2 L pending");
        await pending.locator("summary").click();
        await expect(pending).toContainText("Invoiced sizes · M 8 · L 4");
        await pending.locator("summary").click();
      }
      if (state === "2882:62693") {
        await expect(firstReceipt.getByRole("combobox", { name: "Article CK-18 location 1", exact: true })).toHaveValue(location);
        await expect(firstReceipt.getByRole("combobox", { name: "Article CK-18 location 2", exact: true })).toHaveValue(showroom);
      }
      const receiptNode = state === "2882:62693" ? "2873:92655" : n === 10 ? "2873:92665" : "2873:92645";
      await expect(step.locator(".purchase-receiving-total")).toContainText("incl. ₹680 GST₹14,280");
      if (n < 12) await expect(step.locator(".purchase-receiving-summary")).toContainText(18 + n + " received · " + (12 - n) + " pending");
      await capture(receiptNode, button(screen, "Confirm purchase"));
      await button(screen, "Back to purchase").click();
      await expect(screen).toHaveCount(0);
      if (state === "2882:62693") {
        await page
          .locator(".purchase-review-content")
          .evaluate((el) => el.scrollTo(0, 0));
        await capture(
          "2873:92163",
          button(article("CK-18"), "Edit Article CK-18"),
        );
      }
    }
    assert.equal(
      (
        await db.query(
          "select count(*)::int as n from inventory_units where company_entity_id=$1",
          [branch],
        )
      ).rows[0].n,
      0,
    );
    await page.goto(base + "/purchase/purchase-entry?draft=" + manualId);
    await button(page, "Continue to receive").click();
    const posted = page.waitForResponse(
      (res) =>
        res.request().method() === "POST" &&
        new URL(res.url()).pathname === "/api/purchase-invoices/share-post",
    );
    await button(step, "Confirm purchase").click();
    const res = await posted;
    assert(
      res.ok(),
      "Post manual purchase: " +
        res.status() +
        " " +
        (!res.ok() ? await res.text() : ""),
    );
    const purchase = (await res.json()).purchaseId;
    await button(preview, "Done").click();
    await expect(
      page.getByRole("heading", { name: "Purchase recorded", exact: true }),
    ).toBeVisible();
    const saved = await db.query(
      "select total from purchase_entries where id=$1 and company_entity_id=$2",
      [purchase, branch],
    );
    assert.equal(Number(saved.rows[0].total), 6300);
    await page.goto(base + "/r/" + purchase);
    await button(page, "View ›").click();
    await expect(preview.locator(".pi-net strong")).toContainText("6,300");
    await expect(preview.locator(".pi-preview-paper")).toContainText("CK-18");
    await expect(button(preview, "Share invoice")).toBeEnabled();
    await capture("2880:19913", button(preview, "Share invoice"));
    await checkInvoiceShare(page, preview, dialog => capture("2873:92213", dialog.getByRole("link"), dialog));
    await button(preview, "Done").click();
    await button(page, "Share purchase files").click();
    const sharing = page.getByRole("dialog", { name: "Share purchase", exact: true });
    await expect(sharing.getByRole("button", { name: "Share selected files", exact: true })).toBeEnabled();
    await expect(sharing.getByRole("checkbox")).toHaveCount(1);
    assert.equal(
      (
        await db.query(
          "select count(*)::int as n from inventory_units where metadata->>'purchaseId'=$1 and company_entity_id=$2",
          [purchase, branch],
        )
      ).rows[0].n,
      12,
    );
    await checkMissingHsn();

    await draft([["CK-18",12,500,[["","M",8],["","L",4]]],sg,ks],{billNo:"EX-1043"});
    const allReceived=await received(30);
    const confirmed=page.waitForResponse(res=>res.request().method()==="POST" && new URL(res.url()).pathname==="/api/purchase-invoices/share-post");
    await button(allReceived,"Confirm purchase").click();
    const reply=await confirmed;
    assert(reply.ok(), "Three-article Purchase: "+ (reply.ok()?reply.status():await reply.text()));
    const full=(await reply.json()).purchaseId;
    await button(preview,"Done").click();
    await expect(page.getByRole("heading",{name:"Purchase recorded",exact:true})).toBeVisible();
    await page.goto(base + "/r/" + full);
    await button(page,"View ›").click();
    await expect(preview.locator(".pi-net strong")).toContainText("14,280");
    for (const code of ["CK-18","SG-25","KS-07"])
      await expect(preview.locator(".pi-preview-paper")).toContainText(code);
    await expect(button(preview, "Share invoice")).toBeEnabled();
    await capture("2873:92712",button(preview,"Share invoice"));
    await button(preview,"Done").click();
    assert.equal((await db.query("select count(*)::int as n from inventory_units where metadata->>'purchaseId'=$1 and company_entity_id=$2", [full,branch])).rows[0].n,30);
    // Goods still to arrive: only the short receipt is on Home, and its row receives the rest.
    await draft([["CK-18",12,500,[["","M",8],["","L",4]]],sg,ks],{billNo:"EX-1044"});
    const short=await received(30);
    await short.getByLabel("Received Article KS-07",{exact:true}).fill("6");
    await expect(short.locator(".purchase-receiving-summary")).toContainText("28 received · 2 pending");
    const shortReply=page.waitForResponse(res=>res.request().method()==="POST" && new URL(res.url()).pathname==="/api/purchase-invoices/share-post");
    await button(short,"Confirm purchase").click();
    const shortPurchase=(await (await shortReply).json()).purchaseId;
    await button(preview,"Done").click();
    const waiting=async()=>(await (await context.request.post(base+"/api/purchase-invoices/worklist",{data:{entity:branch,stage:"posted",toReceive:true}})).json()).toReceive;
    assert.deepEqual((await waiting()).map(row=>[row.purchaseId,row.quantities]),[[shortPurchase,[{unit:"pcs",received:28,invoiced:30}]]]);
    const refused=await context.request.post(base+"/api/purchase-invoices/worklist",{data:{entity:randomUUID(),stage:"posted",toReceive:true}});
    assert(refused.status()>=400 && refused.status()<500, "Another store's purchases are refused: "+refused.status());
    await page.goto(base+"/purchase");
    await expect(page.getByRole("list",{name:"Purchases",exact:true})).toContainText("EX-1042 · 3 items · ₹14,280 · edited today");
    const toReceive=page.getByRole("list",{name:"Purchases to receive",exact:true});
    await expect(toReceive.getByRole("button")).toHaveCount(1);
    await expect(toReceive).toContainText("28 of 30 received · 2 pcs to arrive");
    await page.screenshot({path:path.join(out,"home-to-receive.png")});
    await toReceive.getByRole("button").click();
    const rest=page.getByRole("dialog",{name:"Received items",exact:true});
    await rest.getByLabel("Received Article KS-07",{exact:true}).fill("8");
    await button(rest,"Save received").click();
    await expect(rest).toHaveCount(0);
    assert.deepEqual(await waiting(),[]);
    assert.equal((await db.query("select count(*)::int as n from inventory_units where metadata->>'purchaseId'=$1 and company_entity_id=$2",[shortPurchase,branch])).rows[0].n,30);
    assert.deepEqual(errors, []);
    console.log(
      "PASS " +
        captures.length +
        " authenticated Purchase states. Verified real draft identities, article photos, retake, allocation limits and the 12-piece receipt, original ₹6,300 invoice, generated file selector and exactly 12 posted pieces.",
    );
  } catch (error) {
    await page
      .screenshot({ path: path.join(out, "diagnostic.png") })
      .catch(() => {});
    throw error;
  } finally {
    await db.end();
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
