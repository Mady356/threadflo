/** Actual operational routes, fictional API fixtures; SQL/races have separate tests. */
const { chromium, expect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  { mkdirSync, writeFileSync } = require("node:fs"),
  { randomUUID } = require("node:crypto");
const base = process.env.RETAIL_TEST_URL || "http://localhost:3194",
  out =
    process.env.RETAIL_TEST_OUTPUT ||
    "/private/tmp/threadflo-purchase-consolidated-qa";
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname))
  throw Error("Local isolated app required");
mkdirSync(out, { recursive: true });
let browser;
(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  await context.addCookies([
    { name: "satvaseekr_dev_auth", value: "1", url: base },
  ]);
  await context.addInitScript(() => {
    localStorage.setItem("threadflo:purchase-source", "server");
    localStorage.setItem(
      "satvaseekr-dev-auth-user",
      JSON.stringify({
        id: "u-owner",
        email: "qa@example.test",
        name: "QA Owner",
        businessId: "bg-main",
        role: "owner",
        source: "development",
      }),
    );
  });
  const page = await context.newPage(),
    errors = [];
  const screenshot = page.screenshot.bind(page);
  page.screenshot = async (options) => {
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(
        [...document.images]
          .filter((img) =>
            new URL(img.src, location.href).pathname.startsWith("/approved/"),
          )
          .map((img) => img.decode()),
      );
      if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur();
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
    });
    return screenshot(options);
  };
  page.setDefaultTimeout(30000);
  page.setDefaultNavigationTimeout(120000);
  page.on("pageerror", (error) => errors.push(error.message));
  const entity = randomUUID(),
    main = randomUUID(),
    showroom = randomUUID(),
    supplier = randomUUID(),
    purchase = randomUUID(),
    correctionPurchase = randomUUID(),
    lineA = randomUUID(),
    lineB = randomUUID(),
    productA = randomUUID(),
    productB = randomUUID(),
    sourceA = randomUUID(),
    sourceB = randomUUID();
  const locations = [
      { id: main, name: "Main Godown", company_entity_id: entity },
      { id: showroom, name: "Showroom", company_entity_id: entity },
    ],
    rule = {
      version: 2,
      fields: ["who", "product", "design"],
      separator: "/",
      supplierLabels: {},
      productLabels: { kurta: "Kurta" },
      colourLabels: {},
    };
  const document = {
    id: randomUUID(),
    recordId: correctionPurchase,
    form: "pe",
    h: {
      item_identity_version: 3,
      purchase_receiving_version: 1,
      company_entity_id: entity,
      godown: main,
      party: supplier,
      supplier_name: "Example Textiles · QA fixture",
      purchase_supplier_state: "matched",
      bill_no: "EX-1042-FIXTURE",
      date: "2026-10-01",
      tax_treatment: "cgst_sgst",
      reverse: false,
      physical_receipt_confirmed: true,
      purchase_manual_entry: true,
      item_naming_rule: JSON.stringify(rule),
    },
    lines: [
      {
        id: lineA,
        pid: productA,
        name: "Cotton kurta",
        code: "Fixture/CK18",
        supplierCode: "CK18-NV-M",
        qty: 12,
        receivedQty: 12,
        unit: "pcs",
        rate: 500,
        gst: 5,
        hsn: "6204",
        receiptPartitions: JSON.stringify([
          {
            id: "navy",
            colour: "Navy",
            size: "M",
            quantity: 12,
            location: main,
          },
        ]),
      },
      {
        id: lineB,
        pid: productB,
        name: "Kids shirt",
        code: "Fixture/KS07",
        supplierCode: "KS07-WH-6Y",
        qty: 8,
        receivedQty: 8,
        unit: "pcs",
        rate: 350,
        gst: 5,
        hsn: "6205",
        receiptPartitions: JSON.stringify([
          {
            id: "white",
            colour: "White",
            size: "6Y",
            quantity: 8,
            location: main,
          },
        ]),
      },
    ],
    conf: {},
    history: [],
    sourceTotal: 9240,
  };
  const items = [
    {
      id: JSON.stringify([sourceA, "Navy", "M"]),
      sourceLine: sourceA,
      productId: productA,
      name: "Cotton kurta",
      code: "Fixture/CK18",
      supplierCode: "CK18-NV-M",
      unit: "pcs",
      colour: "Navy",
      size: "M",
      quantity: 12,
      returned: 0,
      basis: {
        quantity: 12,
        base: 6000,
        cgst: 150,
        sgst: 150,
        igst: 0,
        other: 0,
        total: 6300,
        hsn: "6204",
        rate: 5,
      },
      availability: [
        { locationId: main, quantity: 8 },
        { locationId: showroom, quantity: 4 },
      ],
    },
    {
      id: JSON.stringify([sourceB, "White", "6Y"]),
      sourceLine: sourceB,
      productId: productB,
      name: "Kids shirt",
      code: "Fixture/KS07",
      supplierCode: "KS07-WH-6Y",
      unit: "pcs",
      colour: "White",
      size: "6Y",
      quantity: 8,
      returned: 0,
      basis: {
        quantity: 8,
        base: 2800,
        cgst: 70,
        sgst: 70,
        igst: 0,
        other: 0,
        total: 2940,
        hsn: "6205",
        rate: 5,
      },
      availability: [{ locationId: main, quantity: 8 }],
    },
  ];
  const plan = {
    purchaseId: purchase,
    entity,
    supplierId: supplier,
    supplier: document.h.supplier_name,
    invoice: document.h.bill_no,
    date: "2026-10-01",
    total: 9240,
    items,
    locations,
  };
  const drafts = [0, 1].map((index) => ({
    draft_key: "fixture-" + index,
    saved_at: Date.now() - index * 60000,
    document: {
      ...structuredClone(document),
      id: randomUUID(),
      recordId: undefined,
      confirmed: false,
      h: { ...document.h, purchase_stage: "draft" },
    },
  }));
  const receipt = {
    draft_id: randomUUID(),
    purchase_id: purchase,
    stage: "posted",
    received_at: new Date().toISOString(),
    document: {
      ...document,
      recordId: purchase,
      confirmed: true,
      h: { ...document.h, purchase_stage: "posted" },
    },
  };
  let returnIntent = null,
    returnCalls = 0,
    credit = null,
    adjustments = [],
    correctionCalls = 0,
    correctionIntent = null;
  const retainedDrafts = new Map();
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== new URL(base).origin || u.pathname.startsWith("/api/"))
      return route.fulfill({
        status: 503,
        json: { error: "Unmocked test request blocked" },
      });
    return route.continue();
  });
  await page.route("**/api/workspace/bootstrap", (r) =>
    r.fulfill({
      json: {
        user: { id: "u-owner", role: "owner" },
        business: { id: "bg-main", name: "QA fixture", is_demo: true },
        entities: [{ id: entity, name: "QA store" }],
        locations,
        activeEntityId: entity,
      },
    }),
  );
  await page.route("**/api/purchase-invoices/worklist", (r) => {
    const body = r.request().postDataJSON();
    return r.fulfill({
      json: {
        drafts: body.stage === "draft" ? drafts : [],
        receipts: body.stage === "posted" ? [receipt] : [],
        discarded: [],
        resolved: [],
        next: null,
      },
    });
  });
  await page.route("**/api/purchase-invoices/source?**", (r) =>
    r.fulfill({
      json: {
        suppliers: [
          {
            id: supplier,
            name: plan.supplier,
            party_type: "supplier",
            business_group_id: "bg-main",
          },
        ],
        codes: [],
        slice: {
          supplierId: supplier,
          products: [],
          itemMasters: [],
          lines: {},
          codes: [],
        },
      },
    }),
  );
  await page.route("**/api/item-naming**", (r) =>
    r.fulfill({ json: { rule, revision: 0, editable: true } }),
  );
  await page.route("**/api/capture/profiles**", (r) =>
    r.fulfill({ json: { profiles: [] } }),
  );
  await page.route("**/api/visual-decomposition/session", (r) =>
    r.fulfill({ json: {} }),
  );
  await page.route("**/api/visual-decomposition/catalog", (r) =>
    r.fulfill({ json: { masters: [] } }),
  );
  await page.route("**/api/visual-decomposition/draft**", (r) => {
    const req = r.request(),
      u = new URL(req.url());
    if (req.method() === "GET")
      return r.fulfill({
        json: retainedDrafts.get(u.searchParams.get("key")) || { doc: null },
      });
    if (req.method() === "DELETE")
      return r.fulfill({ json: { deleted: true } });
    const body = req.postDataJSON();
    retainedDrafts.set(body.key, { savedAt: body.savedAt, doc: body.doc });
    return r.fulfill({ json: { saved: true } });
  });
  await page.route("**/api/purchase-invoices/identity", (r) => {
    const d = r.request().postDataJSON().document;
    return r.fulfill({
      json: {
        document: {
          ...d,
          h: { ...d.h, item_naming_rule: JSON.stringify(rule) },
          lines: d.lines.map((line) => {
            if (line.supplierCode === "RTS10") {
              const choices = [
                  {
                    id: productA,
                    name: "Existing RTS10 kurta",
                    code: "Fixture/RTS10",
                  },
                  {
                    id: productB,
                    name: "Historical duplicate RTS10",
                    code: "Legacy/RTS10",
                  },
                ],
                chosen = choices.find(
                  (item) => item.id === line.selectedProductId,
                );
              return {
                ...line,
                pid: chosen?.id || "",
                code: chosen?.code || "Fixture/RTS10",
                purchaseMatch: chosen ? "exact" : "ambiguous",
                purchaseNewItem: false,
                needsSetup: !chosen,
                matchCandidates: JSON.stringify(choices),
              };
            }
            return {
              ...line,
              code:
                line.code ||
                "Fixture/Kurta/" + (line.supplierCode || "Pending"),
              purchaseMatch: "new",
              purchaseNewItem: true,
              needsSetup: false,
            };
          }),
        },
      },
    });
  });
  await page.route("**/api/purchase-invoices/masters?**", (r) =>
    r.fulfill({
      json: {
        records: [{ id: supplier, name: plan.supplier, location: "Kolkata" }],
        hasMore: false,
      },
    }),
  );
  await page.route("**/api/purchase-invoices/reversal?**", (r) =>
    r.fulfill({ json: plan }),
  );
  await page.route("**/api/purchase-invoices/return-batch**", (r) => {
    if (r.request().method() === "GET")
      return r.fulfill({
        json: {
          id: returnIntent.id,
          purchase_id: purchase,
          display: { plan, intent: returnIntent },
          creditNote: credit,
          accounting: "Not queued",
        },
      });
    const body = r.request().postDataJSON();
    returnCalls++;
    if (!returnIntent) {
      returnIntent = body;
      return r.fulfill({
        status: 503,
        json: {
          error: "Simulated lost acknowledgment. Retry original return.",
        },
      });
    }
    assert.deepEqual(
      body,
      returnIntent,
      "Return retry retains the original complete request",
    );
    return r.fulfill({
      json: {
        id: body.id,
        purchaseId: purchase,
        returns: body.lines.map((line) => ({
          returnId: line.operationId,
          accountingBlocked: true,
        })),
      },
    });
  });
  await page.route("**/api/purchase-invoices/supplier-credit", (r) => {
    const body = r.request().postDataJSON();
    credit = {
      ...body,
      reference: body.reference,
      amount: body.amount,
      accounting_date: body.date,
    };
    return r.fulfill({ json: credit });
  });
  await page.route("**/api/purchase-invoices/adjustments**", (r) => {
    if (r.request().method() === "GET")
      return r.fulfill({
        json: { document, total: 9240, adjustments, hasReturns: false },
      });
    const body = r.request().postDataJSON();
    correctionCalls++;
    if (correctionIntent)
      assert.deepEqual(
        body,
        correctionIntent,
        "Correction retry retains original event and reviewed financials",
      );
    else correctionIntent = body;
    const record = {
      id: body.id,
      revision: 1,
      target: body.target,
      original_value: 500,
      corrected_value: 480,
      total_delta: -252,
      tax_snapshot: {
        target: body.target,
        originalValue: 500,
        correctedValue: 480,
        base: -240,
        cgst: -6,
        sgst: -6,
        igst: 0,
        other: 0,
        total: -252,
        before: 9240,
        after: 8988,
      },
      reason: body.reason,
      accounting_date: body.date,
      accounting_status: "needs_attention",
    };
    adjustments = [record];
    if (correctionCalls === 1)
      return r.fulfill({
        status: 503,
        json: { error: "Simulated lost correction acknowledgment." },
      });
    return r.fulfill({ json: record });
  });
  await page.goto(base + "/purchase");
  await page.getByRole("heading", { name: "Purchase", exact: true }).waitFor();
  await expect(page.locator(".purchase-home-records article")).toHaveCount(2);
  assert.equal(await page.locator(".tf-tabbar .tf-tab").count(), 4);
  await page.screenshot({ path: out + "/home-populated-390.png" });
  await page.getByPlaceholder("Search supplier or invoice").fill("not-present");
  await expect(page.locator(".purchase-home-records article")).toHaveCount(0);
  await page.screenshot({ path: out + "/home-no-matches-390.png" });
  await page.getByPlaceholder("Search supplier or invoice").fill("");
  await page
    .getByRole("button", { name: "Purchase return", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Continue", exact: true }),
  ).toBeDisabled();
  await expect(page.locator(".purchase-home-records article")).toHaveCount(1);
  await page.screenshot({ path: out + "/return-picker-none-390.png" });
  await page.locator(".purchase-home-records article button").click();
  await expect(
    page.getByRole("button", { name: "Continue", exact: true }),
  ).toBeEnabled();
  await page.locator(".purchase-home-records article button").click();
  await expect(
    page.getByRole("button", { name: "Continue", exact: true }),
  ).toBeDisabled();
  await page.locator(".purchase-home-records article button").click();
  await page.screenshot({ path: out + "/return-picker-selected-390.png" });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page
    .getByRole("heading", { name: "Return goods", exact: true })
    .waitFor();
  assert(new URL(page.url()).searchParams.get("purchase") === purchase);
  await page
    .getByRole("button", { name: "+ Add", exact: true })
    .first()
    .click();
  await page
    .getByLabel("Return Cotton kurta Navy M", { exact: true })
    .fill("99");
  await expect(
    page.getByRole("button", { name: "Review return", exact: true }),
  ).toBeDisabled();
  await expect(
    page.locator('.purchase-return-workspace [role="alert"]'),
  ).toContainText("cannot exceed");
  assert.equal(returnCalls, 0);
  await page.screenshot({ path: out + "/return-invalid-390.png" });
  await page
    .getByLabel("Return Cotton kurta Navy M", { exact: true })
    .fill("2");
  await page.getByRole("button", { name: "Add location", exact: true }).click();
  await page
    .getByLabel("Cotton kurta return allocation 1", { exact: true })
    .fill("1");
  await page
    .getByLabel("Cotton kurta return allocation 2", { exact: true })
    .fill("1");
  await page.getByRole("button", { name: "+ Add", exact: true }).click();
  await page.screenshot({
    path: out + "/return-multiple-items-locations-390.png",
  });
  await page
    .getByRole("button", { name: "Review return", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Confirm return?", exact: true })
    .waitFor();
  await page.screenshot({ path: out + "/return-review-390.png" });
  await page
    .getByRole("button", { name: "Confirm return · 3 pcs", exact: true })
    .click();
  await expect(
    page.locator('.purchase-return-workspace [role="alert"]'),
  ).toContainText("lost acknowledgment");
  assert.equal(returnIntent.lines.length, 3);
  assert.equal(
    returnIntent.lines.reduce((sum, line) => sum + line.credit, 0),
    1417.5,
  );
  await page.reload();
  await page
    .getByRole("heading", { name: "Confirm return?", exact: true })
    .waitFor();
  await page
    .getByRole("button", { name: "Check / retry saved return", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Purchase return recorded", exact: true })
    .waitFor();
  assert.equal(returnCalls, 2);
  await page.screenshot({ path: out + "/return-recorded-390.png" });
  await page
    .getByRole("button", { name: "Supplier credit note Awaiting", exact: true })
    .click();
  await page.getByLabel("Credit note number", { exact: true }).fill("CN-QA-1");
  await page.screenshot({ path: out + "/supplier-credit-note-390.png" });
  await page
    .getByRole("button", { name: "Link credit note", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Supplier credit note Linked", exact: true })
    .waitFor();
  assert.equal(credit.amount, 1417.5);
  await page
    .getByRole("button", { name: "Share return record", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Share return", exact: true })
    .getByRole("button", { name: "Share selected files", exact: true })
    .waitFor();
  await expect(
    page
      .getByRole("dialog", { name: "Share return", exact: true })
      .getByRole("button", { name: "Share selected files", exact: true }),
  ).toBeEnabled();
  await page.screenshot({ path: out + "/share-return-390.png" });
  await page
    .getByRole("dialog", { name: "Share return", exact: true })
    .getByRole("button", { name: "Back", exact: true })
    .click();
  await page.goto(
    base +
      `/purchase/purchase-returns?purchase=${correctionPurchase}&mode=correction`,
  );
  await page
    .getByRole("heading", { name: "Amount correction", exact: true })
    .waitFor();
  await page.getByLabel("Corrected rate", { exact: true }).fill("480");
  await expect(
    page.getByRole("button", { name: "Review correction", exact: true }),
  ).toBeEnabled();
  await page.screenshot({ path: out + "/amount-correction-390.png" });
  await page
    .getByRole("button", { name: "Review correction", exact: true })
    .click();
  await page.screenshot({ path: out + "/correction-review-390.png" });
  await page
    .getByRole("button", { name: "Confirm amount correction", exact: true })
    .click();
  await expect(
    page.locator('.purchase-return-workspace [role="alert"]'),
  ).toContainText("lost correction");
  await page.reload();
  await page
    .getByRole("button", {
      name: "Check / retry saved correction",
      exact: true,
    })
    .click();
  await page
    .getByRole("heading", { name: "Amount correction recorded", exact: true })
    .waitFor();
  assert.equal(correctionCalls, 2);
  await page.screenshot({ path: out + "/correction-recorded-390.png" });
  for (const width of [320, 360, 390, 430, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(150);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
      "No horizontal overflow " + width,
    );
    await page.screenshot({ path: out + `/correction-recorded-${width}.png` });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const manual = {
    ...structuredClone(document),
    id: randomUUID(),
    recordId: undefined,
    confirmed: false,
    sourceTotal: undefined,
    lines: [],
    h: {
      ...document.h,
      bill_no: "",
      physical_receipt_confirmed: false,
      purchase_manual_entry: true,
      party: "",
      supplier_name: "",
    },
  };
  await page.evaluate(
    (doc) =>
      localStorage.setItem(
        `threadflo:draft:v1:bg-main:u-owner:${doc.h.company_entity_id}:pe:${doc.id}`,
        JSON.stringify({ savedAt: Date.now(), doc }),
      ),
    manual,
  );
  await page.goto(base + "/purchase/purchase-entry?draft=" + manual.id);
  await page
    .getByRole("heading", { name: "Purchase details", exact: true })
    .waitFor();
  await page.getByLabel("Invoice number", { exact: true }).fill("MANUAL-QA-1");
  await page.screenshot({ path: out + "/manual-details-390.png" });
  await page
    .getByRole("button", { name: "Choose supplier", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Supplier", exact: true })
    .getByRole("button", { name: /Example Textiles/ })
    .click();
  await page
    .getByRole("button", { name: "Add invoice item", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Select saved item", exact: true })
    .waitFor();
  await page.screenshot({ path: out + "/saved-item-picker-empty-390.png" });
  await page
    .getByRole("button", { name: "+ Add new item", exact: true })
    .click();
  await page
    .getByLabel("Item name · suggested", { exact: true })
    .fill("Manual kurta");
  await page.getByLabel("Product type *", { exact: true }).fill("kurta");
  await page.getByLabel("Supplier article *", { exact: true }).fill("MANUAL-1");
  await page.getByLabel("HSN *", { exact: true }).fill("6204");
  await page.getByLabel("Quantity (pcs) *", { exact: true }).fill("3");
  await page
    .getByRole("button", { name: "More item details", exact: true })
    .click();
  await page.getByLabel("Fabric / material", { exact: true }).fill("Cotton");
  await page.screenshot({ path: out + "/more-item-details-390.png" });
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.screenshot({ path: out + "/manual-new-item-390.png" });
  await page
    .getByRole("button", { name: "Add item to purchase", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Review purchase", exact: true })
    .waitFor();
  await expect(
    page.getByRole("button", { name: "Edit Manual kurta", exact: true }),
  ).toBeVisible();
  assert.equal(
    returnCalls,
    2,
    "Manual item preparation never posts a return or purchase",
  );
  await page.screenshot({ path: out + "/review-collapsed-items-390.png" });
  await page
    .getByRole("button", { name: "Edit Manual kurta", exact: true })
    .click();
  await page
    .getByLabel("Manual kurta Rate · ₹/pcs", { exact: true })
    .fill("500");
  await page.getByLabel("Manual kurta GST rate %", { exact: true }).fill("5");
  await page.screenshot({ path: out + "/review-expanded-item-390.png" });
  await page.getByRole("button", { name: "Add colour", exact: true }).click();
  await page.getByLabel("New colour", { exact: true }).fill("Red");
  await page.getByLabel("New size 1", { exact: true }).fill("M");
  await page.getByLabel("Variant 1 quantity", { exact: true }).fill("4");
  await expect(
    page
      .getByRole("dialog", { name: "Add colour", exact: true })
      .getByRole("button", { name: "Add colour", exact: true }),
  ).toBeDisabled();
  await page.getByLabel("Variant 1 quantity", { exact: true }).fill("3");
  await page.screenshot({ path: out + "/add-colour-390.png" });
  await page
    .getByRole("dialog", { name: "Add colour", exact: true })
    .getByRole("button", { name: "Add colour", exact: true })
    .click();
  await page.getByRole("button", { name: "+ Add note", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Item note", exact: true })
    .fill("Check stitching before display");
  await page.screenshot({ path: out + "/item-note-390.png" });
  await page.getByRole("button", { name: "Save note", exact: true }).click();
  await page.getByRole("button", { name: "Edit note", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Item note", exact: true }),
  ).toHaveValue("Check stitching before display");
  await page
    .getByRole("textbox", { name: "Item note", exact: true })
    .fill("This edit is cancelled");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Edit note", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Item note", exact: true }),
  ).toHaveValue("Check stitching before display");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page
    .getByRole("button", { name: "Add photo for Manual kurta", exact: true })
    .click();
  await page.getByRole("heading", { name: "Add photo", exact: true }).waitFor();
  await page.screenshot({ path: out + "/item-photo-camera-390.png" });
  const garmentBytes = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 640;
    c.height = 800;
    const g = c.getContext("2d");
    g.fillStyle = "#e2e7ef";
    g.fillRect(0, 0, 640, 800);
    g.fillStyle = "#1a1a2e";
    g.font = "24px sans-serif";
    g.fillText("Fictional item photo fixture", 60, 400);
    return c.toDataURL("image/png").split(",")[1];
  });
  await page.getByLabel("Item photo file", { exact: true }).setInputFiles({
    name: "fictional-item.png",
    mimeType: "image/png",
    buffer: Buffer.from(garmentBytes, "base64"),
  });
  await page
    .getByRole("heading", { name: "Item photo", exact: true })
    .waitFor();
  await page.screenshot({ path: out + "/item-photo-review-390.png" });
  await page
    .getByRole("button", { name: "Add detail / another angle", exact: true })
    .click();
  await page.getByRole("heading", { name: "Add photo", exact: true }).waitFor();
  await page.getByLabel("Item photo file", { exact: true }).setInputFiles({
    name: "fictional-detail.png",
    mimeType: "image/png",
    buffer: Buffer.from(garmentBytes, "base64"),
  });
  await page.getByRole("button", { name: "Use photo", exact: true }).click();
  await page
    .getByRole("heading", { name: "Review purchase", exact: true })
    .waitFor();
  const purposes = await page.evaluate(async (target) => {
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open("threadflo-purchase-photos-v1", 1);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const rows = await new Promise((resolve, reject) => {
      const r = db.transaction("photos").objectStore("photos").getAll();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    return rows
      .filter((row) => row.target.targetId === target)
      .map((row) => row.productPhoto?.capturePurpose)
      .sort();
  }, manual.id);
  assert.deepEqual(
    purposes,
    ["design_detail", "overview"],
    "A detail never overwrites the retained main photo",
  );
  // A reused supplier article links to one item; staff add colour variants, not a
  // second product. Historical ambiguity still requires an explicit selection.
  const matchingDraft = structuredClone(document);
  matchingDraft.id = randomUUID();
  delete matchingDraft.recordId;
  delete matchingDraft.sourceTotal;
  matchingDraft.confirmed = false;
  matchingDraft.h.purchase_stage = "draft";
  matchingDraft.lines = [
    {
      ...matchingDraft.lines[0],
      pid: "",
      supplierCode: "RTS10",
      name: "RTS10 in another colour",
      qty: 3,
      receivedQty: 3,
      receiptPartitions: JSON.stringify([
        {
          id: "blue-m",
          colour: "Blue",
          size: "M",
          quantity: 1,
          location: main,
        },
      ]),
    },
  ];
  const matchingKey = `threadflo:draft:v1:bg-main:u-owner:${entity}:pe:${matchingDraft.id}`;
  retainedDrafts.set(matchingKey, { savedAt: Date.now(), doc: matchingDraft });
  await page.evaluate(
    ({ key, doc }) =>
      localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), doc })),
    { key: matchingKey, doc: matchingDraft },
  );
  await page.goto(base + "/purchase/purchase-entry?draft=" + matchingDraft.id);
  await page
    .getByRole("button", { name: "Choose design", exact: true })
    .click();
  const matchSheet = page.getByRole("dialog", {
    name: "Possible item match",
    exact: true,
  });
  await expect(
    matchSheet.getByText(/The same supplier article is one item/),
  ).toBeVisible();
  await expect(
    matchSheet.getByRole("button", { name: /Create new item/ }),
  ).toHaveCount(0);
  await page.screenshot({ path: out + "/same-design-match-390.png" });
  await matchSheet
    .getByRole("button", { name: "Use existing item", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Choose design", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Add colour", exact: true }).click();
  await page.getByLabel("New colour", { exact: true }).fill("Red");
  await page.getByLabel("New size 1", { exact: true }).fill("M");
  await page.getByLabel("Variant 1 quantity", { exact: true }).fill("2");
  await page
    .getByRole("dialog", { name: "Add colour", exact: true })
    .getByRole("button", { name: "Add colour", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: /Blue M · 1 pcs/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Red M · 2 pcs/ }),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        (key) => JSON.parse(localStorage.getItem(key)).doc.lines[0].pid,
        matchingKey,
      ),
    )
    .toBe(productA);
  const matchedLine = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)).doc.lines[0],
    matchingKey,
  );
  assert.equal(matchedLine.supplierCode, "RTS10");
  assert.equal(matchedLine.code, "Fixture/RTS10");
  assert.deepEqual(
    JSON.parse(matchedLine.receiptPartitions).map(
      ({ colour, size, quantity }) => ({ colour, size, quantity }),
    ),
    [
      { colour: "Blue", size: "M", quantity: 1 },
      { colour: "Red", size: "M", quantity: 2 },
    ],
  );
  await page.screenshot({ path: out + "/same-design-colours-390.png" });
  // Saved receipts use a dedicated read-only refresh path, never the draft editor.
  const partial = structuredClone(document);
  partial.id = randomUUID();
  partial.recordId = randomUUID();
  partial.confirmed = true;
  partial.h.purchase_stage = "posted";
  partial.h.receipt_revision = 0;
  partial.lines[0].receivedQty = 8;
  partial.lines[0].receiptPartitions = JSON.stringify([
    { id: "navy", colour: "Navy", size: "M", quantity: 8, location: main },
  ]);
  const partialKey = `threadflo:draft:v1:bg-main:u-owner:${entity}:pe:${partial.id}`;
  retainedDrafts.set(partialKey, { savedAt: Date.now(), doc: partial });
  await page.evaluate(
    ({ key, doc }) =>
      localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), doc })),
    { key: partialKey, doc: partial },
  );
  let receivingRequest = null,
    receivingCalls = 0;
  await page.route("**/api/purchase-invoices/receiving", (r) => {
    const body = r.request().postDataJSON();
    receivingCalls++;
    if (!receivingRequest) {
      receivingRequest = body;
      return r.fulfill({
        status: 503,
        json: { error: "Simulated receipt acknowledgment lost." },
      });
    }
    assert.deepEqual(
      body,
      receivingRequest,
      "Later receipt retry retains exact original ID/revision/allocations",
    );
    const received = structuredClone(partial);
    received.h.receipt_revision = 1;
    received.lines = received.lines.map((line) => {
      const saved = body.lines.find((row) => row.id === line.id);
      return {
        ...line,
        receivedQty: saved.receivedQty,
        receiptPartitions: JSON.stringify(saved.partitions),
      };
    });
    return r.fulfill({ json: { document: received } });
  });
  await page.goto(base + "/purchase/purchase-entry?draft=" + partial.id);
  await page
    .getByRole("heading", { name: "Purchase recorded", exact: true })
    .waitFor();
  await expect(
    page.getByRole("button", { name: /^Received items/ }),
  ).toContainText("16 of 20");
  await page.getByRole("button", { name: /^Received items/ }).click();
  await page.screenshot({ path: out + "/received-existing-16-of-20-390.png" });
  await page.getByLabel("Received Cotton kurta", { exact: true }).fill("12");
  await page.screenshot({ path: out + "/received-existing-20-of-20-390.png" });
  await page
    .getByRole("button", { name: "Save received", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Received items", exact: true }),
  ).toContainText("acknowledgment lost");
  await page.reload();
  await page.getByRole("button", { name: /^Received items/ }).click();
  await page
    .getByRole("button", { name: "Retry saved receipt", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: /^Received items/ }),
  ).toContainText("20 of 20");
  assert.equal(receivingCalls, 2);
  assert.equal(receivingRequest.purchaseId, partial.recordId);
  await page.screenshot({
    path: out + "/same-record-received-complete-390.png",
  });
  // Camera capture is retained locally first. The reserve failure is fictional.
  const cameraId = randomUUID();
  await page.goto(
    base + "/purchase/purchase-entry?source=photo&draft=" + cameraId,
  );
  await page
    .getByRole("heading", { name: /^(Scan invoice|Camera unavailable)$/ })
    .waitFor();
  await page.screenshot({ path: out + "/camera-empty-390.png" });
  const imageBytes = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 1100;
    const g = canvas.getContext("2d");
    g.fillStyle = "white";
    g.fillRect(0, 0, 800, 1100);
    g.fillStyle = "black";
    g.font = "30px sans-serif";
    for (let i = 0; i < 14; i++)
      g.fillText("FICTIONAL QA INVOICE — LINE " + (i + 1), 40, 60 + i * 65);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await page
    .getByLabel("Invoice document file", { exact: true })
    .setInputFiles({
      name: "fictional-invoice.png",
      mimeType: "image/png",
      buffer: Buffer.from(imageBytes, "base64"),
    });
  if (
    await page
      .getByRole("button", { name: "Use photo anyway", exact: true })
      .isVisible()
      .catch(() => false)
  )
    await page
      .getByRole("button", { name: "Use photo anyway", exact: true })
      .click();
  await expect(
    page.getByRole("button", { name: "Read invoice", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Review captured page 1", exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: out + "/camera-one-page-390.png" });
  await page
    .getByLabel("Invoice document file", { exact: true })
    .setInputFiles({
      name: "fictional-page-two.png",
      mimeType: "image/png",
      buffer: Buffer.from(imageBytes, "base64"),
    });
  await expect(
    page.getByRole("button", { name: "Review captured page 2", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Remove", exact: true })
    .last()
    .click();
  await expect(
    page.getByRole("button", { name: "Review captured page 2", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Read invoice", exact: true }).click();
  await page
    .getByRole("heading", { name: "Invoice reading paused", exact: true })
    .waitFor();
  await page.screenshot({ path: out + "/reading-paused-390.png" });
  await page
    .getByRole("button", { name: "Review saved pages", exact: true })
    .click();
  await expect(
    page
      .getByRole("dialog", { name: "Saved invoice pages", exact: true })
      .getByText("Page 1 of 1", { exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: out + "/reading-original-retained-390.png" });
  assert.deepEqual(errors, []);
  writeFileSync(
    out + "/results.json",
    JSON.stringify(
      {
        result: "PASS",
        fictionalApiFixtures: true,
        returnCalls,
        correctionCalls,
        returnAllocations: returnIntent.lines.length,
        widths: [320, 360, 390, 430, 1440],
        errors,
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS actual Purchase Home/inline selection, return validation + multi-location + lost-ack replay, supplier credit, genuine prepared PDF, amount correction replay, manual supplier/item preparation and responsive layouts: " +
      out,
  );
})()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => browser?.close());
