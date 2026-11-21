/** Real Purchase route, isolated API fixtures; transaction semantics are separately exercised in PostgreSQL. */
const { chromium, expect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  { mkdirSync, writeFileSync } = require("node:fs"),
  { randomUUID } = require("node:crypto");
const base = process.env.RETAIL_TEST_URL || "http://localhost:3113",
  out = process.env.RETAIL_TEST_OUTPUT || "/private/tmp/threadflo-retail-qa";
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname))
  throw Error("Local server required");
mkdirSync(out, { recursive: true });
let browser;
(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  const c = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  await c.addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: base }]);
  await c.addInitScript(() => {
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
  const page = await c.newPage(),
    errors = [],
    drafts = new Map();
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
  page.on("pageerror", (e) => errors.push(e.message));
  let commits = 0,
    posted,
    printRequests = 0,
    printBody;
  const entity = randomUUID(),
    location = randomUUID(),
    id = randomUUID(),
    pid = randomUUID(),
    supplier = randomUUID(),
    printer = randomUUID();
  const rule = {
    version: 2,
    fields: ["who", "product", "design", "colour"],
    separator: "/",
    supplierLabels: {},
    productLabels: { saree: "Saree" },
    colourLabels: {},
  };
  const doc = {
    id,
    form: "pe",
    h: {
      item_identity_version: 3,
      company_entity_id: entity,
      godown: location,
      party: supplier,
      supplier_name: "Fictional supplier",
      supplier_gstin: "",
      tax_treatment: "cgst_sgst",
      purchase_supplier_state: "matched",
      bill_no: "UI-FIXTURE-11",
      date: "2026-10-01",
      reverse: false,
      physical_receipt_confirmed: false,
      purchase_manual_entry: true,
      purchase_photo_review: true,
      item_naming_rule: JSON.stringify(rule),
    },
    lines: [
      {
        id: randomUUID(),
        pid: "",
        code: "Fixture/Saree/01",
        supplierCode: "R1",
        category: "saree",
        name: "Cotton saree",
        qty: 11,
        unit: "pcs",
        rate: 100,
        disc: 0,
        gst: 5,
        hsn: "500790",
      },
    ],
    conf: {},
    history: [],
    sourceTotal: 1155,
  };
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
        business: { id: "bg-main", name: "Fixture shop", is_demo: true },
        entities: [{ id: entity, name: "Fixture shop" }],
        locations: [
          {
            id: location,
            name: "Counter",
            company_entity_id: entity,
            location_type: "store",
          },
        ],
        activeEntityId: entity,
      },
    }),
  );
  await page.route("**/api/purchase-invoices?**", (r) =>
    r.fulfill({
      json: {
        drafts: [],
        receipts: [],
        discarded: [],
        resolved: [],
        next: null,
      },
    }),
  );
  await page.route("**/api/purchase-invoices/worklist", (r) =>
    r.fulfill({
      json: {
        drafts: [],
        receipts: [],
        discarded: [],
        resolved: [],
        next: null,
      },
    }),
  );
  await page.route("**/api/purchase-invoices/source?**", (r) =>
    r.fulfill({
      json: {
        suppliers: [
          {
            id: supplier,
            name: "Fictional supplier",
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
        json: drafts.get(u.searchParams.get("key")) || {
          savedAt: Date.now(),
          doc,
        },
      });
    if (req.method() === "DELETE")
      return r.fulfill({ json: { deleted: true } });
    const b = req.postDataJSON();
    drafts.set(b.key, { savedAt: b.savedAt, doc: b.doc });
    return r.fulfill({ json: { saved: true } });
  });
  await page.route("**/api/purchase-invoices/identity", (r) => {
    const d = r.request().postDataJSON().document;
    return r.fulfill({
      json: {
        document: {
          ...d,
          h: { ...d.h, item_naming_rule: JSON.stringify(rule) },
          lines: d.lines.map((l) => ({
            ...l,
            pid: "",
            purchaseMatch: "new",
            purchaseNewItem: true,
            needsSetup: false,
          })),
        },
      },
    });
  });
  await page.route("**/api/purchase-invoices/share-post", (r) => {
    if (!posted) {
      commits++;
      posted = {
        ...r.request().postDataJSON().document,
        recordId: randomUUID(),
        confirmed: true,
      };
      posted.h.purchase_stage = "posted";
      posted.lines[0].pid = pid;
    }
    return r.fulfill({
      json: { document: posted, purchaseId: posted.recordId, stage: "posted" },
    });
  });
  const units = Array.from({ length: 11 }, (_, i) => ({
    id: randomUUID(),
    barcode: "UF-UI-FIXTURE-" + i,
    name: "Cotton saree",
    code: "ET-SA-18",
    colour: i < 6 ? "Navy" : "Red",
    size: "M",
  }));
  await page.route("**/api/bridge/printers", (r) =>
    r.fulfill({
      json: {
        printers: [
          {
            id: printer,
            display_name: "Isolated label queue",
            purpose: "labels",
          },
        ],
      },
    }),
  );
  await page.route("**/api/retail/purchase-labels**", (r) => {
    if (r.request().method() === "GET")
      return r.fulfill({
        json: {
          units,
          reference: "PUR-1042",
          layout: {
            widthMm: 50,
            heightMm: 30,
            gapMm: 3,
            elements: [
              {
                id: "barcode",
                type: "barcode",
                x: 3,
                y: 12,
                w: 44,
                h: 12,
                field: "barcode",
                symbology: "code128",
                showText: true,
              },
            ],
          },
        },
      });
    printRequests++;
    printBody = r.request().postDataJSON();
    return r.fulfill({ json: { job: { id: randomUUID(), status: "queued" } } });
  });
  await page.goto(base + "/purchase", { waitUntil: "domcontentloaded" });
  await page
    .getByRole("heading", { name: "Purchase", exact: true })
    .waitFor({ timeout: 60000 });
  await page.screenshot({ path: out + "/purchase-home-390.png" });
  await page.evaluate(
    ({ doc }) => {
      localStorage.setItem(
        `threadflo:draft:v1:bg-main:u-owner:${doc.h.company_entity_id}:pe:${doc.id}`,
        JSON.stringify({ savedAt: Date.now(), doc }),
      );
    },
    { doc },
  );
  await page.goto(base + "/purchase/purchase-entry?draft=" + id, {
    waitUntil: "domcontentloaded",
  });
  await page
    .locator(".retail-purchase")
    .waitFor({ timeout: 20000 })
    .catch(async (e) => {
      await page.screenshot({ path: out + "/purchase-blocked.png" });
      console.error(await page.locator("body").innerText());
      throw e;
    });
  await expect(
    page.getByRole("button", { name: "Review purchase entry", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: /^Received items/ }).click();
  await page
    .getByRole("dialog", { name: "Received items", exact: true })
    .getByRole("button", { name: "Continue", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Review purchase entry", exact: true }),
  )
    .toBeEnabled({ timeout: 15000 })
    .catch(async (e) => {
      console.error(await page.locator("body").innerText());
      await page.screenshot({ path: out + "/purchase-validation.png" });
      throw e;
    });
  await page.locator(".retail-purchase").evaluate((e) => (e.scrollTop = 0));
  await page.waitForTimeout(250);
  await page.screenshot({ path: out + "/purchase-review-390.png" });
  await page
    .getByRole("button", { name: "Edit Cotton saree", exact: true })
    .click();
  await expect(
    page.getByLabel("Cotton saree Rate · ₹/pcs", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Item details", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "New item", exact: true });
  await expect(
    editor.getByLabel("Supplier article *", { exact: true }),
  ).toHaveValue("R1");
  await editor
    .getByLabel("Supplier article *", { exact: true })
    .fill("R1-CORRECTED");
  await editor.getByLabel("Product type *", { exact: true }).fill("lehenga");
  await editor
    .getByLabel("Item name · suggested", { exact: true })
    .fill("Corrected design");
  await expect(
    editor.getByLabel("Business code", { exact: true }),
  ).toHaveAttribute("readonly", "");
  await editor
    .getByRole("button", { name: "Add item to purchase", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Edit Corrected design", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Item details", exact: true }).click();
  await expect(
    page.getByRole("dialog").getByLabel("Supplier article *", { exact: true }),
  ).toHaveValue("R1-CORRECTED");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Add item to purchase", exact: true })
    .click();
  assert.equal(
    await page.getByRole("heading", { name: /colour count/i }).count(),
    0,
  );
  await page.getByRole("button", { name: /^Received items/ }).click();
  await page.getByLabel("Received Corrected design", { exact: true }).fill("9");
  await page.screenshot({ path: out + "/purchase-short-390.png" });
  await page
    .getByRole("dialog", { name: "Received items", exact: true })
    .getByRole("button", { name: "Continue", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Review purchase entry", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: /^Received items/ }),
  ).toContainText("9 of 11");
  await page.getByRole("button", { name: /^Received items/ }).click();
  await page
    .getByLabel("Received Corrected design", { exact: true })
    .fill("11");
  await page
    .getByRole("dialog", { name: "Received items", exact: true })
    .getByRole("button", { name: "Continue", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Review purchase entry", exact: true })
    .click();
  assert.equal(commits, 0, "Opening preview has no posting effects");
  await expect(
    page.getByRole("dialog", { name: "Purchase entry preview", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back to edit", exact: true }).click();
  assert.equal(commits, 0, "Back to edit preserves draft without posting");
  await page
    .getByRole("button", { name: "Review purchase entry", exact: true })
    .click();
  await page.screenshot({ path: out + "/purchase-preview-390.png" });
  await page
    .getByRole("button", { name: "Confirm purchase", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Share purchase files", exact: true })
    .waitFor();
  assert(
    new URL(page.url()).pathname.startsWith("/purchase/"),
    "stays in Purchase",
  );
  await page.screenshot({ path: out + "/purchase-recorded-390.png" });
  assert.equal(commits, 1);
  await page
    .getByRole("button", { name: "Print labels Choose ›", exact: true })
    .click();
  const labelQuantity = page.getByRole("textbox", {
    name: "Label quantity Cotton saree Navy M",
    exact: true,
  });
  await labelQuantity.fill("7");
  await expect(
    page.getByRole("button", { name: "Preview labels", exact: true }),
  ).toBeDisabled();
  assert.equal(printRequests, 0, "invalid quantity never queues a job");
  await labelQuantity.fill("6");
  await page.screenshot({ path: out + "/purchase-label-quantities-390.png" });
  await page
    .getByRole("button", { name: "Preview labels", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Label preview", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("img", { name: /Piece barcode UF-UI-FIXTURE/ }),
  ).toHaveCount(2);
  assert.equal(printRequests, 0, "preview does not print");
  await page.screenshot({ path: out + "/purchase-label-preview-390.png" });
  await page.getByRole("button", { name: "Print labels", exact: true }).click();
  await page.getByText("Labels queued", { exact: true }).waitFor();
  assert.equal(printBody.unitIds.length, 11);
  assert.equal(new Set(printBody.unitIds).size, 11);
  assert.equal(
    printBody.expectedLayout.widthMm,
    50,
    "queues the reviewed paper layout",
  );
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page
    .getByRole("button", { name: "Print labels Choose ›", exact: true })
    .click();
  await page.getByText("Labels queued", { exact: true }).waitFor();
  assert.equal(
    printRequests,
    1,
    "reopening retains original job, no silent reprint",
  );
  await page.screenshot({ path: out + "/purchase-labels-390.png" });
  await page.getByRole("button", { name: "Done", exact: true }).click();
  for (const width of [360, 412, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(100);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
    );
    await page.screenshot({ path: out + `/purchase-recorded-${width}.png` });
  }
  const blocked = structuredClone(doc);
  blocked.id = randomUUID();
  blocked.h.physical_receipt_confirmed = true;
  delete blocked.h.item_naming_rule;
  const key = `threadflo:draft:v1:bg-main:u-owner:${entity}:pe:${blocked.id}`;
  drafts.set(key, { savedAt: Date.now(), doc: blocked });
  await page.evaluate(
    ({ key, blocked }) =>
      localStorage.setItem(
        key,
        JSON.stringify({ savedAt: Date.now(), doc: blocked }),
      ),
    { key, blocked },
  );
  const lookupError =
    "This workflow needs the retail database update. Your draft and photos are retained.";
  await page.route("**/api/purchase-invoices/identity", (r) =>
    r.fulfill({ status: 503, json: { error: lookupError } }),
  );
  await page.goto(base + "/purchase/purchase-entry?draft=" + blocked.id, {
    waitUntil: "domcontentloaded",
  });
  await expect(page.locator(".retail-error")).toContainText(lookupError);
  await expect(
    page.getByRole("button", { name: "Review purchase entry", exact: true }),
  ).toBeDisabled();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: out + "/purchase-naming-unavailable.png" });
  await page.route("**/api/purchase-invoices/identity", (r) => {
    const d = r.request().postDataJSON().document;
    return r.fulfill({
      json: {
        document: {
          ...d,
          h: { ...d.h, item_naming_rule: JSON.stringify(rule) },
          lines: d.lines.map((l) => ({
            ...l,
            code: "Fixture/Saree/01",
            pid: "",
            purchaseMatch: "new",
            purchaseNewItem: true,
            needsSetup: false,
          })),
        },
      },
    });
  });
  await page
    .getByRole("button", { name: "Retry item lookup", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Review purchase entry", exact: true }),
  ).toBeEnabled();
  assert.equal(
    commits,
    1,
    "Lookup failure and recovery never submits a purchase.",
  );
  assert.deepEqual(errors, []);
  writeFileSync(
    out + "/purchase-results.json",
    JSON.stringify(
      {
        result: "PASS",
        fixtures: true,
        commits,
        printRequests,
        units: 11,
        errors,
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS actual Purchase route, receipt distinction, same recorded record and durable label request: " +
      out,
  );
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => browser?.close());
