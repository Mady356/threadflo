/** Real Purchase route, isolated API fixtures; transaction semantics are separately exercised in PostgreSQL. */
const { chromium, expect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  { mkdirSync, writeFileSync } = require("node:fs"),
  { randomUUID } = require("node:crypto");
const base =
    process.env.RETAIL_TEST_URL ||
    process.env.MIGRATION_TEST_URL ||
    "http://localhost:3167",
  out =
    process.env.RETAIL_TEST_OUTPUT ||
    (process.env.MIGRATION_TEST_OUTPUT
      ? process.env.MIGRATION_TEST_OUTPUT + "/purchase"
      : null) ||
    "/private/tmp/threadflo-brg007-purchase-price-qa";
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
        sourceMigrationEnabled: true,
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
    if (r.request().method() === "GET") return r.fulfill({ json: { units } });
    printRequests++;
    printBody = r.request().postDataJSON();
    return r.fulfill({ json: { job: { id: randomUUID(), status: "queued" } } });
  });
  await page.goto(base + "/purchase", { waitUntil: "domcontentloaded" });
  await page
    .getByRole("button", { name: "New purchase", exact: true })
    .waitFor({ timeout: 60000 });
  await page.evaluate(
    ({ doc }) =>
      localStorage.setItem(
        `threadflo:draft:v1:bg-main:u-owner:${doc.h.company_entity_id}:pe:${doc.id}`,
        JSON.stringify({ savedAt: Date.now(), doc }),
      ),
    { doc },
  );
  await page.goto(base + "/purchase/purchase-entry?draft=" + id, {
    waitUntil: "domcontentloaded",
  });
  await page
    .locator(".retail-purchase")
    .waitFor({ timeout: 30000 })
    .catch(async (e) => {
      console.error(await page.locator("body").innerText());
      throw e;
    });
  const edit = page.getByRole("button", { name: "Edit Cotton saree", exact: true });
  const review = page.getByRole("button", { name: "Review purchase entry", exact: true });
  const apply = page.getByRole("button", { name: "Apply item details", exact: true });
  const received = page.getByRole("button", { name: /^Received items/ });
  const sheet = page.getByRole("dialog", { name: "Received items", exact: true });
  await expect(review).toBeDisabled();
  await edit.click();
  const cost = page.getByLabel("Cotton saree Rate · ₹/pcs", { exact: true });
  const price = page.getByLabel("Receipt selling price for Cotton saree", { exact: true });
  await expect(cost).toHaveValue("100");
  await price.fill("1800");
  await apply.click();
  await expect(edit).toHaveAttribute("aria-expanded", "false");
  await expect(review).toBeDisabled();
  await edit.click();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(cost).toHaveValue("100");
    await expect(price).toHaveValue("1800");
    await price.scrollIntoViewIfNeeded();
    await page.screenshot({ path: out + `/receipt-price-${width}.png` });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  }
  await apply.click();
  await page.setViewportSize({ width: 390, height: 844 });
  await received.click();
  await expect(sheet.getByLabel("Received Cotton saree", { exact: true })).toHaveValue("11");
  await sheet.getByRole("button", { name: "Back to purchase", exact: true }).click();
  await expect(review).toBeDisabled();
  await received.click();
  await sheet.getByRole("button", { name: "Done", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(received).toContainText("11 of 11 pcs received");
  await expect(review).toBeEnabled();
  await page.screenshot({ path: out + "/physical-receipt-confirmed-390.png" });
  assert.equal(commits, 0);
  assert.equal(printRequests, 0);
  assert.deepEqual(errors, []);
  writeFileSync(
    out + "/results.json",
    JSON.stringify(
      {
        result: "PASS",
        syntheticFixtures: true,
        commits,
        printRequests,
        receiptCost: 100,
        receiptSellingPrice: 1800,
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS actual Purchase receipt price controls preserve acquisition cost and physical-receipt approval; zero posts: " +
      out,
  );
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => browser?.close());
