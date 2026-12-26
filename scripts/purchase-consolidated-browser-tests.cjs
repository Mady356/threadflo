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
  require("./purchase-browser-evidence.cjs").installPurchaseEvidence(page, { out, fixtureIdentity: "purchase-consolidated-browser-tests · fictional API fixtures" });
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
  const returnReceipts = [receipt, ...[
    ["Kalpnaa Handicraft Sarees", "26-27/00184", "2026-10-15", 18500],
    ["Meera Fabrics", "MF-2381", "2026-11-01", 6800],
  ].map(([supplierName, invoice, date, total], index) => {
    const originalId = randomUUID();
    return { ...receipt, draft_id: randomUUID(), purchase_id: originalId,
      received_at: new Date(Date.now() - (index + 1) * 86400000).toISOString(),
      document: { ...receipt.document, id: randomUUID(), recordId: originalId, sourceTotal: total,
        h: { ...receipt.document.h, supplier_name: supplierName, bill_no: invoice, date } } };
  })];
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
  const openReceiptId = randomUUID();
  await page.route("**/api/share/authorize", route => route.fulfill({ json: { ok: true } }));
  await page.route("**/api/purchase-invoices/worklist", (r) => {
    const body = r.request().postDataJSON();
    if (body.toReceive) {
      assert.equal(body.stage, "posted"); assert.equal(body.entity, entity);
      return r.fulfill({ json: { toReceive: [{ purchaseId: openReceiptId, supplier: plan.supplier, reference: "PUR-1042", quantities: [{ unit: "pcs", received: 28, invoiced: 30 }] }] } });
    }
    return r.fulfill({
      json: {
        drafts: body.stage === "draft" ? drafts : [],
        receipts: body.stage === "posted" ? returnReceipts : [],
        discarded: [],
        resolved: [],
        next: null,
      },
    });
  });
  let supplierSlice = { supplierId: supplier, products: [], itemMasters: [], lines: {}, codes: [] };
  await page.route("**/api/bridge/erp/purchases?**", route => route.fulfill({ json: { status: "queued", automatic: true, state: "connected" } }));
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
        slice: supplierSlice,
      },
    }),
  );
  await page.route("**/api/item-naming**", (r) =>
    r.fulfill({ json: { rule, revision: 0, editable: true } }),
  );
  // This deterministic fixture explicitly uses matching reviewed master tax
  // values. Failure/uncertainty remains a separate production state.
  await page.route("**/api/purchase-invoices/tax-review", (r) => {
    const request = r.request().postDataJSON();
    assert.ok(request.entity && request.date && Array.isArray(request.lines));
    return r.fulfill({ json: { warnings: {} } });
  });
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
            const selectedSavedProduct = supplierSlice.products.some(product => product.id === line.selectedProductId && product.supplier_id === supplier);
            return {
              ...line,
              code:
                line.code ||
                "Fixture/Kurta/" + (line.supplierCode || "Pending"),
              purchaseMatch: selectedSavedProduct ? "exact" : "new",
              matchCandidates: JSON.stringify(supplierSlice.products.filter(product => product.supplier_id === d.h.party && product.supplier_item_code === line.supplierCode).map(product => ({id: product.id, name: product.title, code: product.business_product_code}))),
              purchaseNewItem: !selectedSavedProduct,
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
  await page.route("**/api/purchase-invoices/reversal?**", (r) => {
    const url = new URL(r.request().url()), code = url.searchParams.get("code");
    assert.equal(url.searchParams.get("id"), purchase, "Return lookup is scoped to the selected original Purchase");
    return r.fulfill({ json: code ? { ...plan, scanItemIds: code === "VALID-FIXTURE-BARCODE" ? [plan.items[0].id] : [] } : plan });
  });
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
  await page.route("**/api/purchase-invoices/supplier-credit?**", r => r.fulfill({json:{notes:[]}}));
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
  if (process.env.PURCHASE_FINAL_VARIANT_ONLY === "1") {
    await require("./purchase-final-state-scenarios.cjs").incrementalVariantState({ page, out, base, document, entity, main, retainedDrafts });
    assert.deepEqual(errors, []);
    console.log("PASS explicit multi-size allocation when pending stock becomes fully received");
    return;
  }
  if (process.env.PURCHASE_FINAL_CAMERA_ONLY === "1") {
    await require("./purchase-final-state-scenarios.cjs").cameraStates({ page, out, base, document, entity, retainedDrafts });
    assert.deepEqual(errors, []);
    console.log("PASS simulated-browser Purchase camera readiness, capture, Retake and saved-photo recovery; physical hardware NOT VERIFIED");
    return;
  }
  if (process.env.PURCHASE_FINAL_ENTRY_ONLY === "1" || process.env.PURCHASE_FINAL_CANCEL_ONLY === "1") {
    await page.goto(base + "/purchase");
    await require("./purchase-final-state-scenarios.cjs").entryAndReceivingStates({ page, out, base, document,
      manual: { ...structuredClone(document), lines: [], h: { ...document.h, purchase_manual_entry: true } },
      entity, supplier, main, showroom, retainedDrafts, setSupplierSlice: value => { supplierSlice = value; } });
    assert.deepEqual(errors, []);
    console.log("PASS additional populated-item, document and receiving states with fictional API fixtures");
    return;
  }
  await page.goto(base + "/purchase");
  if (process.env.PURCHASE_APPROVED_DECISIONS_ONLY === "1") {
    await require("./purchase-final-state-scenarios.cjs").approvedDecisionStates({ page, out, base, document, entity, supplier, main, retainedDrafts });
    assert.deepEqual(errors, []);
    console.log("PASS approved Purchase required-field decisions, whitespace refusal and D05 Draft-label removal");
    return;
  }
  await page.getByRole("heading", { name: "Purchase", exact: true }).waitFor();
  await expect(page.getByRole("list", { name: "Purchases", exact: true }).getByRole("listitem")).toHaveCount(2);
  assert.equal(await page.locator(".tf-tabbar .tf-tab").count(), 4);
  const toReceive = page.getByRole("list", { name: "Purchases to receive", exact: true });
  await expect(toReceive).toContainText("PUR-1042 · 28 of 30 received · 2 pcs to arrive");
  await page.screenshot({ path: out + "/home-populated-390.png" });
  await page.getByPlaceholder("Search supplier or invoice").fill("EX-1042");
  await expect(page.getByRole("list", { name: "Purchases", exact: true }).getByRole("listitem")).toHaveCount(2);
  await expect(toReceive).toHaveCount(0); // Search covers the purchase list only.
  await page.screenshot({ path: out + "/home-search-390.png" });
  await page.getByPlaceholder("Search supplier or invoice").fill("not-present");
  await expect(page.getByRole("list", { name: "Purchases", exact: true }).getByRole("listitem")).toHaveCount(0);
  await page.screenshot({ path: out + "/home-no-matches-390.png" });
  await page.getByPlaceholder("Search supplier or invoice").fill("");
  await page
    .getByRole("button", { name: "Purchase return", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Continue return", exact: true }),
  ).toBeDisabled();
  await expect(page.locator(".purchase-home-records article")).toHaveCount(3);
  await page.screenshot({ path: out + "/return-picker-none-390.png" });
  await page.getByPlaceholder("Search supplier, invoice or item code").fill("not-eligible");
  await expect(page.locator(".purchase-home-records article")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Continue return", exact: true })).toBeDisabled();
  await page.screenshot({ path: out + "/return-picker-empty-390.png" });
  await page.getByPlaceholder("Search supplier, invoice or item code").fill("");
  await expect(page.locator(".purchase-home-records article")).toHaveCount(3);
  await page.locator(".purchase-home-records article button").first().click();
  await expect(
    page.getByRole("button", { name: "Continue return", exact: true }),
  ).toBeEnabled();
  await page.locator(".purchase-home-records article button").first().click();
  await expect(
    page.getByRole("button", { name: "Continue return", exact: true }),
  ).toBeDisabled();
  for (const [index, state] of [[1, "second"], [2, "third"]]) {
    await page.locator(".purchase-home-records article button").nth(index).click();
    await expect(page.locator('.purchase-home-records button[aria-pressed="true"]')).toHaveCount(1);
    await page.screenshot({ path: out + `/return-picker-${state}-390.png` });
  }
  await page.locator(".purchase-home-records article button").first().click();
  const homeSelectionGeometry = await page.locator('.purchase-home-records button[aria-pressed="true"]').evaluate(row => {
    const circle = row.querySelector(".tf-selection-circle"), identity = circle?.nextElementSibling;
    const mode = document.querySelector(".purchase-return-mode[data-selecting=true]");
    const heading = mode?.querySelector("span"), close = mode?.querySelector("button");
    const style = getComputedStyle(row);
    return { circleWidth: circle?.getBoundingClientRect().width, identityLeft: identity?.getBoundingClientRect().left, headingLeft: heading?.getBoundingClientRect().left, closeRight: close?.getBoundingClientRect().right, background: style.backgroundColor, selectionFill: circle && getComputedStyle(circle).backgroundColor, border: style.borderBottomWidth };
  });
  // Approved return selection 2931:22299 uses a solid indicator in a flat white record.
  assert.equal(homeSelectionGeometry.circleWidth, 22);
  assert.equal(homeSelectionGeometry.identityLeft, 52);
  assert.equal(homeSelectionGeometry.headingLeft, 20);
  assert.equal(homeSelectionGeometry.closeRight, 370);
  assert.equal(homeSelectionGeometry.background, "rgb(255, 255, 255)");
  assert.equal(homeSelectionGeometry.selectionFill, "rgb(139, 158, 196)");
  assert.equal(homeSelectionGeometry.border, "1px");
  await page.screenshot({ path: out + "/return-picker-selected-390.png" });
  await page.getByRole("button", { name: "Continue return", exact: true }).click();
  await page
    .getByRole("heading", { name: "Return goods", exact: true })
    .waitFor();
  assert(new URL(page.url()).searchParams.get("purchase") === purchase);
  await expect(page.getByRole("button", { name: "Review return", exact: true })).toBeDisabled();
  await page.screenshot({ path: out + "/return-no-items-390.png" });
  if (process.env.PURCHASE_FINAL_STATES === "1") {
    await require("./purchase-final-state-scenarios.cjs").returnDraftStates({ page, out, plan, main, showroom });
  }
  const addItems = page.getByRole("button",{name:"+ Add items",exact:true});
  const selectedTotal = page.locator(".purchase-return-workspace > .tf-primary-action-bar .purchase-return-review-total");
  await expect(selectedTotal).toHaveText("0 pieces selected");
  await expect(page.getByRole("button",{name:"Change original purchase"})).toContainText(plan.invoice);
  await expect(page.locator(".purchase-return-composer")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(page.getByRole("button",{name:"+ Add",exact:true})).toHaveCount(0);
  await page.screenshot({ path: out + "/return-empty-restored-390.png" });
  await addItems.click();
  const unselectedCards=page.locator('.purchase-return-source').filter({has:page.getByRole('button',{name:'+ Add',exact:true})});
  await expect(unselectedCards).toHaveCount(2);
  writeFileSync(out + "/unselected-return-geometry.json", JSON.stringify(await unselectedCards.evaluateAll(elements => elements.map(element => ({ text: element.textContent, height: element.getBoundingClientRect().height, width: element.getBoundingClientRect().width, font: getComputedStyle(element).font, html: element.innerHTML }))), null, 2));
  assert.ok((await unselectedCards.evaluateAll(elements=>elements.map(element=>element.getBoundingClientRect().height))).every(height=>Math.abs(height-62)<=1),'Unselected return cards keep the source62px density and full44px Add target');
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
  await expect(page.locator('.purchase-return-workspace > .tf-primary-action-bar small')).toContainText('cannot exceed');
  await expect(page.locator('.purchase-return-review-total')).toContainText('99 pieces selected');
  await expect(page.getByRole("button", {name:"Cancel", exact:true})).toBeEnabled();
  assert.ok((await page.locator('.purchase-return-workspace > .tf-primary-action-bar small').boundingBox()).y < 844, 'Invalid quantity guidance remains in the visible bottom action area');
  await page
    .getByLabel("Return Cotton kurta Navy M", { exact: true })
    .fill("2");
  // A valid saved selection becomes unavailable between visits.
  await expect(page.getByRole("button", {name:"Review return",exact:true})).toBeEnabled();
  const priorEligible = plan.items[0].quantity;
  plan.items[0].quantity = 1;
  try {
    await page.reload();
    await expect(page.locator(".purchase-return-content [role=alert]")).toHaveText("One selected piece is no longer available. Update the selection.");
    await expect(page.getByRole("button", {name:"Review return",exact:true})).toBeDisabled();
    await expect(page.locator(".purchase-return-review-total")).toContainText("₹1,050");
    await page.screenshot({path:out+"/return-one-unavailable-390.png"});
    assert.equal(returnCalls,0);
  } finally {
    plan.items[0].quantity = priorEligible;
  }
  const firstItem = plan.items.shift();
  try {
    await page.reload();
    await expect(page.locator(".purchase-return-content").getByRole("alert")).toContainText("Selected goods are no longer available");
    await expect(page.getByRole("button", {name:"Review return",exact:true})).toBeDisabled();
    await page.screenshot({path:out+"/return-stale-selection-390.png"});
    await page.getByRole("button", {name:"Remove unavailable selection",exact:true}).click();
    await expect(page.getByRole("button", {name:"Remove unavailable selection",exact:true})).toHaveCount(0);
    assert.equal(returnCalls,0);
  } finally {
    plan.items.unshift(firstItem);
  }
  await page.reload();
  await addItems.click();
  await page.getByRole("button", {name:"+ Add",exact:true}).first().click();
  await page.getByLabel("Return Cotton kurta Navy M", {exact:true}).fill("2");
  await page.locator('.purchase-return-content').evaluate(element=>{element.scrollTop=0;});
  await page.locator(".purchase-return-quantity-editor").getByRole("button",{name:"Done",exact:true}).click();
  await page.screenshot({path:out+'/return-one-item-390.png'});
  await expect(selectedTotal).toHaveText("2 pieces selected₹1,050");
  await addItems.click();
  await page.getByRole('button',{name:'+ Add',exact:true}).click();
  await page.locator('.purchase-return-content').evaluate(element=>{element.scrollTop=0;});
  await page.locator(".purchase-return-quantity-editor").getByRole("button",{name:"Done",exact:true}).click();
  await page.screenshot({path:out+'/return-multiple-items-source-390.png'});
  await expect(selectedTotal).toContainText("3 pieces selected");
  await expect(page.locator(".purchase-return-selected")).toHaveCount(2);
  await page.getByRole('article',{name:'Kids shirt',exact:true}).getByRole('button',{name:'Remove',exact:true}).click();
  await page.getByRole("button", { name: "+ Add note", exact: true }).click();
  const returnNote = page.getByRole("dialog", { name: "Item note", exact: true });
  await returnNote.getByLabel("Return item note", { exact: true }).fill("Check stitching before display");
  await page.locator('.purchase-return-content').evaluate(element=>{element.scrollTop=0;});
  await page.screenshot({ path: out + "/return-item-note-390.png" });
  await expect(returnNote.getByLabel('Return item note', {exact:true})).toHaveCSS('font-size','14px');
  await expect(returnNote.getByLabel('Return item note', {exact:true})).toHaveCSS('font-weight','400');
  await expect(returnNote.getByRole('button',{name:'Cancel',exact:true})).toHaveCSS('min-height','44px');
  await expect(returnNote.getByRole('button',{name:'Cancel',exact:true})).toHaveCSS('background-color','rgb(226, 231, 239)');
  await returnNote.getByRole("button", { name: "Save note", exact: true }).click();
  await page.getByRole("button", { name: "Edit note", exact: true }).click();
  await expect(returnNote.getByLabel("Return item note", { exact: true })).toHaveValue("Check stitching before display");
  await returnNote.getByLabel("Return item note", { exact: true }).fill("This return note edit is cancelled");
  await returnNote.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Edit note", exact: true }).click();
  await expect(returnNote.getByLabel("Return item note", { exact: true })).toHaveValue("Check stitching before display");
  await returnNote.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.locator(".purchase-return-content").evaluate(element => { element.scrollTop = 0; });
  await page.screenshot({ path: out + "/return-one-item-saved-note-390.png" });
  await expect(selectedTotal).toHaveText("2 pieces selected₹1,050");
  await addItems.click();
  await page.getByRole("button", { name: "+ Add", exact: true }).click();
  await page.locator('.purchase-return-content').evaluate(element=>{element.scrollTop=0;});
  await expect(selectedTotal).toContainText("3 pieces selected");
  await expect(page.locator(".purchase-return-selected")).toHaveCount(2);
  await page.getByRole("button",{name:"Edit Cotton kurta return quantity",exact:true}).click();
  await page.getByRole("button", { name: "Add location", exact: true }).first().click();
  await page
    .getByLabel("Cotton kurta return allocation 1", { exact: true })
    .fill("1");
  await page
    .getByLabel("Cotton kurta return allocation 2", { exact: true })
    .fill("1");
  await page.locator(".purchase-return-content").evaluate(element => { element.scrollTop = 0; });
  await page.screenshot({
    path: out + "/return-multiple-items-locations-390.png",
  });
  await page
    .getByRole("button", { name: "Review return", exact: true })
    .click();
  await page
    .getByRole("heading", { name: "Review return", exact: true })
    .waitFor();
  await expect(page.locator(".purchase-return-review-total")).toContainText("3 pieces");
  await page.screenshot({ path: out + "/return-review-390.png" });
  await page
    .getByRole("button", { name: "Confirm return", exact: true })
    .click();
  await expect(
    page.locator('.purchase-return-workspace [role="alert"]'),
  ).toContainText("lost acknowledgment");
  assert.equal(returnIntent.lines.length, 3);
  assert.equal(returnIntent.lines.filter(line => line.itemId === items[0].id).length, 2, "The first item retains both explicitly reviewed return locations");
  assert.equal(returnIntent.lines.filter(line => line.itemId === items[0].id).every(line => line.note === "Check stitching before display"), true, "Saved item note belongs only to the intended returned item and survives the complete atomic request");
  assert.equal(
    returnIntent.lines.reduce((sum, line) => sum + line.credit, 0),
    1417.5,
  );
  await page.reload();
  await page
    .getByRole("heading", { name: "Review return", exact: true })
    .waitFor();
  await page
    .getByRole("button", { name: "Check / retry saved return", exact: true })
    .click();
  const generated = page.getByRole("dialog",{name:"Return document"});
  await expect(generated.locator("canvas")).toBeVisible({timeout:60000});
  await page.screenshot({path:out+"/return-document-three.png"});
  await expect(generated.locator(".purchase-document-summary")).toContainText("3 pcs · from EX-1042-FIXTURE");
  await expect(generated.locator(".purchase-document-summary")).toContainText("₹1,417.5");
  const previewUrl=await generated.getByRole("link",{name:"Open PDF"}).getAttribute("href");
  await page.evaluate(()=>{
    Object.defineProperty(navigator,"canShare",{configurable:true,value:()=>true});
    Object.defineProperty(navigator,"share",{configurable:true,value:async ({files})=>{
      window.returnHandoff=await Promise.all(files.map(async file=>({name:file.name,bytes:[...new Uint8Array(await file.arrayBuffer())]})));
    }});
  });
  await generated.getByRole("button",{name:"Share return",exact:true}).click();
  const sharePreview=generated.getByRole("dialog",{name:"Share return",exact:true});
  await expect(sharePreview.getByRole("link")).toHaveAttribute("href",previewUrl);
  await expect.poll(()=>page.evaluate(()=>window.returnHandoff?.length)).toBe(1);
  const identical=await page.evaluate(async url=>{
    const actual=new Uint8Array(await (await fetch(url)).arrayBuffer()), sent=window.returnHandoff[0].bytes;
    return actual.length===sent.length && actual.every((value,index)=>value===sent[index]);
  },previewUrl);
  assert(identical,"Native share handoff must receive the exact previewed PDF bytes");
  await sharePreview.screenshot({path:out+"/return-share-document-sheet.png"});
  await sharePreview.getByRole("button",{name:"Back to return",exact:true}).click();
  await generated.getByRole("button",{name:"Done",exact:true}).click();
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
  await page.screenshot({path:out+'/return-credit-linked-390.png'});
  if (process.env.PURCHASE_FINAL_STATES === "1") {
    await page.getByRole("button", { name: "Supplier credit note Linked", exact: true }).click();
    const view = page.getByRole("dialog", { name: "Supplier credit note", exact: true });
    await expect(view.getByLabel("Linked credit note number", { exact: true })).toHaveValue("CN-QA-1");
    await expect(view.getByLabel("Linked credit note number", { exact: true })).not.toBeEditable();
    await expect(view).toContainText("No document attached");
    await page.screenshot({ path: out + "/node-2387-10235-390.png" });
    await view.getByRole("button", { name: "Done", exact: true }).click();
    assert.equal(returnCalls, 2, "Opening documentary evidence never posts another return");
  }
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
  ).toBeEnabled({ timeout: 45000 });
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
    .getByRole("button", { name: "Confirm correction", exact: true })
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
  await page.getByRole("button", { name: "Share adjustment", exact: true }).click();
  const adjustmentShare = page.getByRole("dialog", { name: "Share adjustment", exact: true });
  await expect(adjustmentShare.getByRole("button", { name: "Share selected files", exact: true })).toBeEnabled({timeout:45000});
  await page.screenshot({ path: out + "/share-adjustment-390.png" });
  await adjustmentShare.getByRole("button", { name: "Back", exact: true }).click();
  // History includes only events on this correction's source Purchase.
  // The goods return above belongs to a different Purchase and cannot be linked here.
  await page.route("**/api/purchase-invoices/linked-records?**", route => {
    const id = new URL(route.request().url()).searchParams.get("purchase");
    assert.equal(id, correctionPurchase, "Linked history queries the correction's actual source Purchase");
    return route.fulfill({ json: { purchase: { id: correctionPurchase, invoice: document.h.bill_no, date: document.h.date, createdAt: "2026-10-01T10:00:00Z", total: 9240, supplierId: supplier, document, locations }, events: [
      { id: correctionIntent.id, at: "2026-11-23T10:00:00Z", title: "Amount correction", detail: "₹252 reduction · stock unchanged", href: `/purchase/purchase-returns?purchase=${correctionPurchase}&mode=correction&event=${correctionIntent.id}` },
    ] } });
  });
  await page.getByRole("button", { name: "History & linked records Open", exact: true }).click();
  const correctionHistory = page.getByRole("dialog", { name: "Purchase record", exact: true });
  await correctionHistory.getByText("Earlier activity & account details", {exact:true}).click();
  await expect(correctionHistory.getByRole("link")).toHaveCount(4);
  await expect(correctionHistory.locator(".purchase-history-summary")).toContainText("Purchase recorded");
  await expect(correctionHistory.locator(".purchase-history-summary")).toContainText(document.h.bill_no);
  await expect(correctionHistory.locator(".purchase-history-summary")).toContainText("Main Godown");
  await expect(correctionHistory.getByRole("link", { name: /Supplier ·/ })).toHaveAttribute("href", `/more/parties/${supplier}`);
  await expect(correctionHistory.getByRole("link", { name: /Amount correction/ })).toHaveAttribute("href", `/purchase/purchase-returns?purchase=${correctionPurchase}&mode=correction&event=${correctionIntent.id}`);
  await page.screenshot({ path: out + "/purchase-linked-history-390.png" });
  await correctionHistory.locator(".tf-primary-action-bar").getByRole("button", { name: "Done", exact: true }).click();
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
  await expect(page.getByLabel("Supplier name search", { exact: true })).toHaveValue("");
  await expect(page.getByRole("dialog", { name: "Supplier", exact: true }).getByRole("button", { name: /Example Textiles/ })).toHaveCount(1);
  await page.screenshot({ path: out + "/manual-supplier-search-390.png" });
  await page
    .getByRole("dialog", { name: "Supplier", exact: true })
    .getByRole("button", { name: /Example Textiles/ })
    .click();
  const selectedSupplier = page.getByRole("dialog", { name: "Supplier", exact: true });
  await expect(selectedSupplier).toHaveCount(0); // The row is the choice; there is no second step.
  await expect(page.getByRole("button", { name: "Choose supplier", exact: true })).toContainText(plan.supplier);
  await page.screenshot({ path: out + "/manual-supplier-selected-390.png" });
  await page
    .getByRole("button", { name: "Add invoice item", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Select saved item", exact: true })
    .waitFor();
  await page.screenshot({ path: out + "/saved-item-picker-empty-390.png" });
  await page
    .getByRole("button", { name: "Create new item", exact: true })
    .click();
  await expect(page.getByLabel("Supplier article *", { exact: true })).toHaveValue("");
  await expect(page.getByRole("button", { name: "Add item to purchase", exact: true })).toBeDisabled();
  await page.screenshot({ path: out + "/manual-new-item-empty-390.png" });
  await page.screenshot({ path: out + "/node-2387-2241-390.png" });
  assert.equal(await page.getByLabel('Product type *', {exact:true}).locator('..').evaluate(element => element.getBoundingClientRect().height),54,'Manual item field uses the consolidated54px density');
  await page
    .getByLabel("Item name *", { exact: true })
    .fill("Manual kurta");
  await page.getByLabel("Product type *", { exact: true }).fill("kurta");
  await page.getByLabel("Supplier article *", { exact: true }).fill("MANUAL-1");
  await page.getByLabel("HSN *", { exact: true }).fill("6204");
  await page.getByLabel("Quantity (pcs) *", { exact: true }).fill("3");
  await expect(page.getByRole("button", { name: "Add item to purchase", exact: true })).toBeDisabled();
  await page.getByLabel("Purchase rate (₹ / pc) *", { exact: true }).fill("500");
  await page.getByLabel("Item discount", { exact: true }).fill("0");
  await expect(page.getByRole("button", { name: "Add item to purchase", exact: true })).toBeEnabled();
  await page
    .getByRole("button", { name: "More item details · optional", exact: true })
    .click();
  await page.getByLabel("Fabric / material", { exact: true }).fill("Cotton");
  await page.screenshot({ path: out + "/more-item-details-390.png" });
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.locator(".purchase-return-content").evaluate(element => { element.scrollTop = 0; });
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
  await expect.poll(() => page.evaluate(id => {
    const key = Object.keys(localStorage).find(key => key.endsWith(`:pe:${id}`));
    return key ? JSON.parse(localStorage.getItem(key)).doc.lines[0]?.fabric : null;
  }, manual.id)).toBe("Cotton");
  await page
    .getByRole("button", { name: "Edit Manual kurta", exact: true })
    .click();
  await page
    .getByLabel("Manual kurta Rate · ₹/pcs", { exact: true })
    .fill("500");
  await page.getByLabel("Manual kurta GST rate %", { exact: true }).fill("5");
  await page.screenshot({ path: out + "/review-expanded-item-390.png" });
  await page.getByRole('button',{name:'Apply item details',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Review purchase',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Edit Manual kurta',exact:true})).toHaveAttribute('aria-expanded','false');
  await page.getByRole('button',{name:'Edit Manual kurta',exact:true}).click();
  await expect(page.getByLabel('Manual kurta Rate · ₹/pcs',{exact:true})).toHaveValue('500');
  await expect(page.getByLabel('Manual kurta GST rate %',{exact:true})).toHaveValue('5');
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
  await expect(page.getByRole('textbox',{name:'Item note',exact:true})).toHaveCSS('font-size','13px');
  await expect(page.getByRole('textbox',{name:'Item note',exact:true})).toHaveCSS('font-weight','500');
  await expect(page.locator('.purchase-item-note-overlay').getByRole('button',{name:'Cancel',exact:true})).toHaveAttribute('data-tf-action','secondary');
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
    page.getByRole("button", { name: "Blue M 1", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Red M 2", exact: true }),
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
  // Received cards retain the invoiced variants while staff explicitly allocate
  // partial stock or split the physical receipt between locations.
  let postAttempts = 0;
  await page.route("**/api/purchase-invoices/share-post", route => { postAttempts++; return route.abort(); });
  async function openDraftReceiving() {
    const receivingDraft = structuredClone(document);
    receivingDraft.id = randomUUID();
    delete receivingDraft.recordId;
    receivingDraft.confirmed = false;
    receivingDraft.h.purchase_stage = "draft";
    receivingDraft.h.physical_receipt_confirmed = false;
    receivingDraft.lines[0].receiptPartitions = JSON.stringify([
      { id: "navy-m", colour: "Navy", size: "M", quantity: 8, location: main },
      { id: "navy-l", colour: "Navy", size: "L", quantity: 4, location: main },
    ]);
    const key = `threadflo:draft:v1:bg-main:u-owner:${entity}:pe:${receivingDraft.id}`;
    retainedDrafts.set(key, { savedAt: Date.now(), doc: receivingDraft });
    await page.evaluate(({ key, doc }) => localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), doc })), { key, doc: receivingDraft });
    await page.goto(base + "/purchase/purchase-entry?draft=" + receivingDraft.id);
    await page.getByRole("heading", { name: "Review purchase", exact: true }).waitFor();
    await page.getByRole("button", { name: "Continue to receive", exact: true }).click();
    await page.getByRole("dialog", { name: "Received items", exact: true }).waitFor();
    return key;
  }
  await openDraftReceiving();
  await expect(page.locator(".purchase-receiving-count")).toHaveText("2 items · 20 pcs invoiced");
  await expect(page.locator(".purchase-invoiced-variants").first()).toHaveText("Invoiced sizes · Navy · M 8 · L 4");
  await expect(page.locator(".purchase-receiving-summary")).toContainText("20 of 20 pcs received");
  await page.screenshot({ path: out + "/received-full-390.png" });
  await page.getByLabel("Received Cotton kurta", { exact: true }).fill("8");
  await expect(page.getByLabel("Cotton kurta Navy M quantity at location 1", { exact: true })).toHaveValue("8");
  await expect(page.getByLabel("Cotton kurta Navy L quantity at location 1", { exact: true })).toHaveValue("4");
  await page.getByRole("dialog", {name:"Received items", exact:true}).getByRole("button", { name: "Confirm purchase", exact: true }).click();
  await expect(page.locator(".purchase-receiving-content [role=alert]")).toContainText("must equal received quantity");
  await page.getByLabel("Cotton kurta Navy L quantity at location 1", { exact: true }).fill("0");
  await expect(page.locator(".purchase-receiving-summary")).toContainText("16 received · 4 pending");
  await expect(page.locator(".purchase-invoiced-variants").first()).toHaveText("Invoiced sizes · Navy · M 8 · L 4");
  await page.screenshot({ path: out + "/received-partial-explicit-390.png" });
  await page.getByRole("button", { name: "Done allocating Cotton kurta at location 1", exact: true }).click();
  await page.screenshot({ path: out + "/node-2387-4286-390.png" });
  await page.getByRole("dialog", {name:"Received items", exact:true}).getByRole("button", { name: "Back to purchase", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Received items", exact: true })).toHaveCount(0);
  const multiLocationKey = await openDraftReceiving();
  await page.getByRole("button", { name: "Add location", exact: true }).first().click();
  await expect(page.getByLabel("Cotton kurta location 2", { exact: true })).toHaveValue("");
  await page.getByLabel("Cotton kurta location 2", { exact: true }).selectOption(showroom);
  await page.getByLabel("Cotton kurta Navy M quantity at location 2", { exact: true }).fill("5");
  await page.getByRole("dialog", {name:"Received items", exact:true}).getByRole("button", { name: "Confirm purchase", exact: true }).click();
  await expect(page.locator(".purchase-receiving-content [role=alert]")).toContainText("must equal received quantity");
  await page.getByLabel("Cotton kurta Navy M quantity at location 1", { exact: true }).fill("3");
  await expect(page.getByRole("button", { name: "Edit Cotton kurta variant allocations at location 1", exact: true })).toHaveText("7");
  await expect(page.getByRole("button", { name: "Edit Cotton kurta variant allocations at location 2", exact: true })).toHaveText("5");
  await expect(page.locator(".purchase-receiving-summary")).toContainText("20 of 20 pcs received");
  await page.screenshot({ path: out + "/received-extra-location-explicit-390.png" });
  await page.getByRole("button", { name: "Done allocating Cotton kurta at location 1", exact: true }).click();
  await page.getByRole("button", { name: "Done allocating Cotton kurta at location 2", exact: true }).click();
  await page.screenshot({ path: out + "/node-2387-4295-390.png" });
  await page.getByRole("dialog", {name:"Received items", exact:true}).getByRole("button", { name: "Back to purchase", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Received items", exact: true })).toHaveCount(0);
  await expect.poll(() => page.evaluate(({ key, location }) => JSON.parse(JSON.parse(localStorage.getItem(key)).doc.lines[0].receiptPartitions).find(row => row.location === location && row.size === "M")?.quantity, { key: multiLocationKey, location: showroom })).toBe(5);
  const allocatedLine = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).doc.lines[0], multiLocationKey);
  assert.equal(allocatedLine.qty, 12, "Receiving never changes the original invoiced quantity");
  assert.equal(allocatedLine.rate, 500, "Receiving never changes invoice liability");
  assert.deepEqual(JSON.parse(allocatedLine.receiptPartitions).filter(row => row.quantity > 0).map(({ colour, size, quantity, location }) => ({ colour, size, quantity, location })), [
    { colour: "Navy", size: "M", quantity: 3, location: main },
    { colour: "Navy", size: "L", quantity: 4, location: main },
    { colour: "Navy", size: "M", quantity: 5, location: showroom },
  ]);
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
  await page.screenshot({ path: out + "/recorded-partial-390.png" });
  await page.locator(".purchase-recorded-actions").getByRole("button", { name: "View ›", exact: true }).click();
  const recordedInvoice = page.getByRole("dialog", { name: "Purchase invoice", exact: true });
  await expect(recordedInvoice.locator(".purchase-document-summary")).toContainText("2 items · 20 pcs");
  await expect(recordedInvoice.locator(".purchase-document-summary")).toContainText("₹9,240");
  await expect(recordedInvoice.getByRole("link", { name: "Open PDF", exact: true })).toHaveAttribute("href", /^blob:/, { timeout: 60000 });
  await expect(recordedInvoice.locator(".purchase-preview-receiving-summary")).toHaveText("16 received · 4 pending · invoice unchanged");
  const recordedGeometry = await recordedInvoice.evaluate(element => {
    const paper = element.querySelector(".wf-document-fit").getBoundingClientRect();
    const summary = element.querySelector(".purchase-preview-receiving-summary").getBoundingClientRect();
    return { width: paper.width, height: paper.height, summaryGap: paper.top - summary.bottom };
  });
  assert.ok(Math.abs(recordedGeometry.width - 350) <= 1, "The recorded invoice keeps the350px document width");
  assert.ok(Math.abs(recordedGeometry.height - (350 * 842 / 595)) <= 2, "The complete two-item fit keeps the A4 aspect ratio");
  assert.ok(Math.abs(recordedGeometry.summaryGap - 12) <= 1, "The receipt summary has12px separation before the document");
  await page.screenshot({ path: out + "/recorded-invoice-390.png" });
  await recordedInvoice.getByRole("button", { name: "Full document · open to read all details", exact: true }).click();
  await page.screenshot({ path: out + "/recorded-invoice-full-390.png" });
  await recordedInvoice.getByRole("button", { name: "Close preview", exact: true }).click();
  await recordedInvoice.getByRole("button", { name: "Done", exact: true }).click();
  await expect(recordedInvoice).toHaveCount(0);
  await page.route("**/api/purchase-invoices/linked-records?**", route =>
    new URL(route.request().url()).searchParams.get("purchase") === partial.recordId ? route.fulfill({ json: { events: [], purchase: null } }) : route.fallback());
  await page.getByRole("button", { name: /^History & linked records/ }).click();
  const record = page.getByRole("dialog", { name: "Purchase record", exact: true });
  await expect(record.getByRole("link", { name: /^Return or correct/ })).toHaveAttribute("href", `/purchase/purchase-returns?purchase=${partial.recordId}`);
  await expect(record.getByRole("button", { name: /^Print labels/ })).toContainText("16 pieces · print again");
  await page.screenshot({ path: out + "/purchase-record-actions-390.png" });
  await record.getByRole("button", { name: /^Print labels/ }).click();
  await expect(record).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: /labels/i }).first()).toBeVisible();
  // Home's "To receive" row opens the same purchase straight on receiving.
  await page.goto(base + "/purchase/purchase-entry?draft=" + partial.id + "&receive=1");
  const receiveRest = page.getByRole("dialog", { name: "Received items", exact: true });
  await expect(receiveRest.getByLabel("Received Cotton kurta", { exact: true })).toHaveValue("8");
  assert.equal(receivingCalls, 0, "Opening receiving from Home records nothing");
  await receiveRest.getByRole("button", { name: "Back to purchase", exact: true }).click();
  await expect(receiveRest).toHaveCount(0);
  await page.goto(base + "/purchase/purchase-entry?draft=" + partial.id);
  await page.getByRole("button", { name: "Accounting Queued", exact: true }).click();
  const accountingDetails = page.getByRole("dialog", { name: "Accounting status", exact: true });
  await expect(accountingDetails).toContainText("Waiting for Bridge connection");
  await page.screenshot({ path: out + "/node-2387-8203-390.png" });
  await accountingDetails.getByRole("button", { name: "Done", exact: true }).click();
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
  // Permission denial has its own recovery choices before any page is saved.
  const deniedCameraDraft = randomUUID();
  await page.addInitScript((draft) => {
    if (new URL(location.href).searchParams.get("draft") !== draft) return;
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => {
        window.cameraDenials = (window.cameraDenials || 0) + 1;
        throw new DOMException("Camera permission denied", "NotAllowedError");
      },
    });
  }, deniedCameraDraft);
  await page.goto(base + "/purchase/purchase-entry?source=photo&draft=" + deniedCameraDraft);
  await expect(page.getByRole("heading", { name: "Camera unavailable" })).toBeVisible();
  const denials = await page.evaluate(() => window.cameraDenials);
  await page.getByRole("button", { name: "Try camera again" }).click();
  await expect.poll(() => page.evaluate(() => window.cameraDenials)).toBeGreaterThan(denials);
  await page.getByRole("button", { name: "Upload invoice", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Choose invoice file" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Camera unavailable" })).toBeVisible();
  await page.screenshot({ path: out + "/camera-permission-denied-390.png" });
  await page.getByRole("button", { name: "Enter manually", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Purchase details", exact: true })).toBeVisible();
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
  assert.equal(await page.locator('.purchase-invoice-camera > .tf-task-header .tf-back').evaluate(element=>element.getBoundingClientRect().height),44,'The standard task header keeps its44px Back target');
  const captureFooter = page.locator('.purchase-invoice-camera > .tf-primary-action-bar');
  assert.equal((await captureFooter.getByRole('button',{name:'Read invoice',exact:true}).boundingBox()).width,350,'Read invoice is the full-width main action');
  assert.equal((await captureFooter.getByRole('button',{name:'Upload',exact:true}).boundingBox()).width,170,'Upload and Enter manually share the row below');
  assert.equal((await page.locator('.purchase-captured-page').first().boundingBox()).width,350,'Captured pages are full-width rows');
  const shutter = await page.getByRole('button',{name:'Capture invoice page',exact:true}).boundingBox(), photo = await page.locator('.purchase-invoice-viewfinder .pe-scan-photo, .purchase-invoice-viewfinder > :is(video,img)').first().boundingBox();
  assert.ok(photo.y + photo.height <= shutter.y + 1,'The shutter never covers the invoice');
  assert.equal(await page.locator('.purchase-captured-page').first().getByRole('button',{name:'Retake',exact:true}).evaluate(element=>element.getBoundingClientRect().height),44,'Captured page secondary action preserves its44px source hit target');
  for (const width of [320,360]) {
    await page.setViewportSize({width,height:844});
    await expect(page.getByRole('heading',{name:'Scan invoice',exact:true})).toBeInViewport();
    await expect(page.locator('.purchase-invoice-camera > .tf-primary-action-bar').getByRole('button',{name:'Upload',exact:true})).toBeInViewport();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'Small capture layout does not create page-level horizontal overflow');
    await page.screenshot({path:out+`/camera-one-page-${width}.png`});
  }
  await page.setViewportSize({width:390,height:844});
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
  await page.getByLabel("Invoice document file", { exact: true }).setInputFiles({
    name: "fictional-page-three.png",
    mimeType: "image/png",
    buffer: Buffer.from(imageBytes, "base64"),
  });
  await expect(page.getByRole("button", { name: "Review captured page 3", exact: true })).toBeVisible();
  await page.screenshot({ path: out + "/camera-three-pages-390.png" });
  const scanOrder = () => page.evaluate(async target => {
    const db = await new Promise((resolve, reject) => { const request = indexedDB.open("threadflo-purchase-photos-v1", 1); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    const rows = await new Promise((resolve, reject) => { const request = db.transaction("photos").objectStore("photos").getAll(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    return rows.find(row => row.target.targetId === target && row.invoiceScan?.role === "session" && !row.invoiceScan.finalized)?.invoiceScan.order || [];
  }, cameraId);
  const originalPageOrder = await scanOrder();
  assert.equal(originalPageOrder.length, 3, "All three captured page identities are durably retained");
  await page.reload();
  await expect(page.getByRole("button", { name: "Review captured page 3", exact: true })).toBeVisible();
  assert.deepEqual(await scanOrder(), originalPageOrder, "Reload restores the same three ordered source page identities");
  await page.getByRole("button", { name: "Review captured page 1", exact: true }).click();
  const scannedPages = page.getByRole("dialog", { name: "Scanned pages", exact: true });
  await expect(scannedPages.getByText("1 / 3", { exact: true })).toBeVisible();
  await scannedPages.getByRole("button", { name: "Move later", exact: true }).click();
  await expect(scannedPages.getByText("2 / 3", { exact: true })).toBeVisible();
  assert.deepEqual(await scanOrder(), [originalPageOrder[1], originalPageOrder[0], originalPageOrder[2]], "Moving a page reorders its actual retained identity");
  await scannedPages.getByRole("button", { name: "Move earlier", exact: true }).click();
  await expect(scannedPages.getByText("1 / 3", { exact: true })).toBeVisible();
  assert.deepEqual(await scanOrder(), originalPageOrder, "Moving the source back preserves its original identity and order");
  await page.screenshot({ path: out + "/camera-pages-review-390.png" });
  await scannedPages.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).last().click();
  await expect(page.getByRole("button", { name: "Review captured page 3", exact: true })).toHaveCount(0);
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
  await expect(page.getByText("Unmocked test request blocked", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Upload diagnostics", { exact: true })).toHaveCount(0);
  await page
    .getByRole("button", { name: "Review saved pages", exact: true })
    .click();
  await expect(
    page
      .getByRole("dialog", { name: "Saved invoice pages", exact: true })
      .getByText("Page 1 of 1", { exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: out + "/reading-original-retained-390.png" });
  await page.getByRole("dialog", { name: "Saved invoice pages", exact: true }).getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "Enter manually", exact: true }).click();
  await page.getByRole("heading", { name: "Purchase details", exact: true }).waitFor();
  await expect(page.getByRole("button", { name: "View saved supplier invoice", exact: true })).toBeVisible();
  await page.screenshot({ path: out + "/manual-retained-invoice-390.png" });
  const retainedOriginals = await page.evaluate(async target => {
    const db = await new Promise((resolve, reject) => { const request = indexedDB.open("threadflo-purchase-photos-v1", 1); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    const rows = await new Promise((resolve, reject) => { const request = db.transaction("photos").objectStore("photos").getAll(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    return rows.filter(row => row.target.targetId === target && row.lineId === "__invoice__").reduce((count, row) => count + (row.invoiceFiles?.length || 0), 0);
  }, cameraId);
  assert.equal(retainedOriginals, 1, "Manual continuation retains the saved original invoice file without creating another original");
  // Explicitly reviewed synthetic photo fixture, not an OCR/provider result.
  // Its source is the same actual fictional PNG uploaded above, served unchanged.
  const reviewedPhoto = structuredClone(document);
  reviewedPhoto.id = randomUUID();
  delete reviewedPhoto.recordId;
  reviewedPhoto.confirmed = false;
  reviewedPhoto.source = "photo";
  reviewedPhoto.sourceUrl = `${base}/api/purchase-invoices/fictional-source/${reviewedPhoto.id}.png`;
  reviewedPhoto.h = { ...reviewedPhoto.h, purchase_stage: "draft", purchase_manual_entry: false, purchase_photo_review: true };
  const reviewedPhotoKey = `threadflo:draft:v1:bg-main:u-owner:${entity}:pe:${reviewedPhoto.id}`;
  const reviewedPhotoBytes = Buffer.from(imageBytes, "base64");
  await page.route(reviewedPhoto.sourceUrl, route => route.fulfill({ contentType: "image/png", body: reviewedPhotoBytes }));
  retainedDrafts.set(reviewedPhotoKey, { savedAt: Date.now(), doc: reviewedPhoto });
  await page.evaluate(({ key, doc }) => localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), doc })), { key: reviewedPhotoKey, doc: reviewedPhoto });
  await page.goto(base + "/purchase/purchase-entry?draft=" + reviewedPhoto.id);
  await page.getByRole("heading", { name: "Review purchase", exact: true }).waitFor();
  await expect(page.locator(".purchase-items-heading")).toContainText("Items · 2");
  await expect(page.getByRole("button", { name: "Edit Cotton kurta", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit Kids shirt", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^View invoice/ })).toBeEnabled();
  await expect.poll(() => page.locator('img[src="/approved/icons/purchase-navy-colour.svg"]').first().evaluate(image => image.complete && image.naturalWidth === 12 && image.getBoundingClientRect().width === 12)).toBe(true);
  await expect(page.getByRole("button", { name: "Continue to receive", exact: true })).toBeEnabled();
  await page.locator(".purchase-review-content").evaluate(element => { element.scrollTop = 0; });
  await page.screenshot({ path: out + "/review-photo-items-390.png" });
  await expect(page.locator('.purchase-items-heading')).toHaveCSS('background-color','rgb(255, 255, 255)');
  await page.getByRole("button", { name: "Edit Cotton kurta", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit Cotton kurta", exact: true })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("spinbutton", { name: "Cotton kurta Quantity · pcs", exact: true })).toHaveValue("12");
  await page.locator(".purchase-review-content").evaluate(element => { element.scrollTop = 0; });
  await page.screenshot({ path: out + "/review-photo-expanded-390.png" });
  await page.getByRole('button',{name:'Apply item details',exact:true}).click();
  await expect(page.getByRole('button',{name:'Edit Cotton kurta',exact:true})).toHaveAttribute('aria-expanded','false');
  await page.getByRole('button',{name:'+ Add note',exact:true}).first().click();
  const photoNote = page.locator('.purchase-item-note-overlay');
  await photoNote.getByRole('textbox',{name:'Item note',exact:true}).fill('Check stitching before display');
  await page.locator('.purchase-review-content').evaluate(element=>{element.scrollTop=0;});
  await page.screenshot({path:out+'/photo-item-note-390.png'});
  await expect(photoNote.getByRole('textbox',{name:'Item note',exact:true})).toHaveCSS('font-size','13px');
  await expect(photoNote.getByRole('textbox',{name:'Item note',exact:true})).toHaveCSS('font-weight','500');
  await photoNote.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(page.getByRole('button',{name:'+ Add note',exact:true})).toHaveCount(2);
  const sourceResponse = page.waitForResponse(response => response.url() === reviewedPhoto.sourceUrl && response.request().resourceType() === "image");
  await page.getByRole("button", { name: /^View invoice/ }).click();
  const originalInvoice = page.getByRole("dialog", { name: "Original supplier invoice", exact: true });
  await expect.poll(() => originalInvoice.getByRole("img", { name: "Original invoice page 1", exact: true }).evaluate(image => image.complete && image.naturalWidth === 800)).toBe(true);
  assert.deepEqual(await (await sourceResponse).body(), reviewedPhotoBytes, "View original displays the actual retained fictional source bytes unchanged");
  await page.screenshot({ path: out + "/original-invoice-viewer-390.png" });
  await originalInvoice.locator(".wf-action-bar").getByRole("button", { name: "Back to purchase", exact: true }).click();
  // Exact partial-preview fixture: staff explicitly accept16 of20 invoiced
  // pieces from this manually reviewed photo draft. This is not OCR success.
  const partialPreviewInvoice = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).doc, reviewedPhotoKey);
  assert.equal(partialPreviewInvoice.sourceUrl, reviewedPhoto.sourceUrl);
  assert.equal(partialPreviewInvoice.sourceTotal, 9240);
  assert.deepEqual(partialPreviewInvoice.lines.map(({ qty, rate }) => ({ qty, rate })), [{ qty: 12, rate: 500 }, { qty: 8, rate: 350 }]);
  await page.getByRole("button", { name: "Continue to receive", exact: true }).click();
  const partialPreviewReceiving = page.getByRole("dialog", { name: "Received items", exact: true });
  await expect(partialPreviewReceiving.locator(".purchase-receiving-count")).toHaveText("2 items · 20 pcs invoiced");
  await partialPreviewReceiving.getByLabel("Received Cotton kurta", { exact: true }).fill("8");
  await expect(partialPreviewReceiving.getByLabel("Cotton kurta allocation 1", { exact: true })).toHaveCount(0); // One location asks for the received quantity once.
  await expect(partialPreviewReceiving.getByLabel("Received Kids shirt", { exact: true })).toHaveValue("8");
  await expect(partialPreviewReceiving.locator(".purchase-receiving-summary")).toContainText("16 received · 4 pending");
  await expect(partialPreviewReceiving.locator(".purchase-receiving-total")).toContainText("₹9,240");
  await expect(partialPreviewReceiving.getByRole("button", { name: "Confirm purchase", exact: true })).toBeEnabled();
  await partialPreviewReceiving.getByRole("button", { name: "Back to purchase", exact: true }).click();
  await expect(partialPreviewReceiving).toHaveCount(0);
  await page.locator(".purchase-review-content").evaluate(element=>{element.scrollTop=0;});
  await page.screenshot({path:out+"/review-partial-receipt-390.png"});
  await expect(page.getByRole("button", { name: "Continue to receive", exact: true })).toBeEnabled();
  const partialPreviewSaved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).doc, reviewedPhotoKey);
  assert.equal(partialPreviewSaved.id, reviewedPhoto.id, "Partial receiving keeps the same source Purchase draft identity");
  assert.equal(partialPreviewSaved.sourceUrl, reviewedPhoto.sourceUrl, "Partial receiving preserves the actual retained source identity");
  assert.equal(partialPreviewSaved.sourceTotal, 9240, "Partial receipt does not reduce original invoice liability");
  assert.deepEqual(partialPreviewSaved.lines.map(({ qty, rate }) => ({ qty, rate })), [{ qty: 12, rate: 500 }, { qty: 8, rate: 350 }]);
  assert.deepEqual(partialPreviewSaved.lines.map(line => Number(line.receivedQty)), [8, 8]);
  assert.equal(partialPreviewSaved.confirmed, false, "Step 2 before confirmation does not record the Purchase");
  assert.equal(partialPreviewSaved.recordId, undefined, "Step 2 does not manufacture a recorded Purchase ID");
  const articleDraft = structuredClone(reviewedPhoto);
  articleDraft.id = randomUUID();
  articleDraft.sourceTotal = 14280;
  articleDraft.lines = [["CK-18",12,500],["SG-25",10,480],["KS-07",8,350]].map(([code,qty,rate],index) => {
    const row = {...reviewedPhoto.lines[index === 2 ? 1 : 0], id:randomUUID(), name:"Article "+code, supplierCode:code, qty, receivedQty:qty, rate};
    delete row.receiptPartitions;
    if (!index) row.photo="/visual-decomposition/kurta_front.png";
    if (index === 1) { row.pid = randomUUID(); delete row.photo; delete row.photoUploadId; }
    return row;
  });
  const articleKey = `threadflo:draft:v1:bg-main:u-owner:${entity}:pe:${articleDraft.id}`;
  retainedDrafts.set(articleKey, {savedAt:Date.now(),doc:articleDraft});
  await page.evaluate(({key,doc})=>localStorage.setItem(key,JSON.stringify({savedAt:Date.now(),doc})),{key:articleKey,doc:articleDraft});
  await page.goto(base+"/purchase/purchase-entry?draft="+articleDraft.id);
  const inline = page.getByRole("region",{name:"Article CK-18 sizes"});
  await expect(inline.getByLabel("Article CK-18 size quantity 1",{exact:true})).toHaveValue("12");
  await expect(page.locator(".purchase-review-total")).toContainText("₹14,280");
  await page.screenshot({path:out+"/article-invoice-photo-390.png"});
  await inline.getByLabel("Article CK-18 size 1",{exact:true}).fill("M");
  await inline.getByLabel("Article CK-18 size quantity 1",{exact:true}).fill("8");
  await inline.getByRole("button",{name:"Add size",exact:true}).click();
  await page.screenshot({path:out+"/article-size-split-390.png"});
  await inline.getByLabel("Article CK-18 size 2",{exact:true}).fill("L");
  await expect(inline.getByLabel("Article CK-18 size quantity 2",{exact:true})).toHaveValue("4");
  await inline.getByRole("button",{name:"Done",exact:true}).click();
  await expect(page.locator(".purchase-product-card").first().getByRole("button", {name: "M · 8 L · 4 Edit", exact: true})).toBeEnabled();
  await page.screenshot({path:out+"/article-sizes-saved-390.png"});
  await page.getByRole("button", { name: "Continue to receive", exact: true }).click();
  const receiveArticles = page.getByRole("dialog",{name:"Received items",exact:true});
  await receiveArticles.getByLabel("Received Article KS-07",{exact:true}).fill("6");
  await expect(receiveArticles.locator(".purchase-receiving-summary")).toContainText("28 received · 2 pending");
  await page.screenshot({path:out+"/article-receive-390.png"});
  await receiveArticles.getByRole("button",{name:"Back to purchase",exact:true}).click();
  await expect(page.locator(".purchase-review-total")).toContainText("₹14,280");
  await page.locator(".purchase-review-content").evaluate(el=>{el.scrollTop=0;});
  await page.screenshot({path:out+"/article-receipt-28-390.png"});
  if (process.env.PURCHASE_FINAL_STATES === "1") {
    await require("./purchase-final-state-scenarios.cjs").entryAndReceivingStates({
      page, out, base, document, manual, entity, supplier, main, showroom, retainedDrafts,
      setSupplierSlice: (value) => { supplierSlice = value; },
    });
  }
  assert.equal(postAttempts, 0, "Receiving, validation and Back never post a purchase");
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
