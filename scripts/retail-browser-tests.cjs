/** Actual local app; APIs are fictional route fixtures. SQL/service evidence is in the separate retail and connected suites. */
require("tsx/cjs");
const { chromium, expect: assertions } = require("@playwright/test");
const expect = assertions.configure({ timeout: 20000 });
const { saleTax } = require("../lib/tax/sales.ts");
const {
  initialStore,
  entity,
  location,
  locations,
} = require("./fixtures/design-fidelity.cjs");
const assert = require("node:assert/strict"),
  { mkdirSync, writeFileSync } = require("node:fs"),
  { randomUUID } = require("node:crypto");
const base = process.env.RETAIL_TEST_URL || "http://localhost:3113",
  out = process.env.RETAIL_TEST_OUTPUT || "/private/tmp/threadflo-retail-qa";
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname))
  throw Error("Local isolated server required");
mkdirSync(out, { recursive: true });
let browser;
(async () => {
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH,
  });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  await ctx.addCookies([
    { name: "satvaseekr_dev_auth", value: "1", url: base },
  ]);
  await ctx.addInitScript((store) => {
    localStorage.setItem(
      "satvaseekr-dev-auth-user",
      JSON.stringify({
        id: "u-owner",
        email: "qa@example.test",
        name: "QA Owner",
        businessId: store.businessGroup.id,
        role: "owner",
        source: "development",
      }),
    );
    localStorage.setItem("satvaseekr_os_local_data_v1", JSON.stringify(store));
    Object.defineProperty(navigator, "onLine", {
      get: () => true,
      configurable: true,
    });
  }, initialStore);
  const page = await ctx.newPage(),
    errors = [],
    records = new Map(),
    pieces = new Map(),
    colours = ["Black", "Navy"];
  let confirms = 0,
    denyCustomer = false,
    verificationCalls = 0;
  page.setDefaultTimeout(30000);
  page.setDefaultNavigationTimeout(120000);
  page.on("pageerror", (e) => errors.push(e.message));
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
        business: initialStore.businessGroup,
        entities: initialStore.companyEntities,
        locations,
        activeEntityId: entity,
      },
    }),
  );
  await page.route("**/api/sales/drafts**", (r) =>
    r.fulfill({
      json: {
        drafts: [],
        count: 0,
        hasDrafts: false,
        next: null,
        retained: [],
      },
    }),
  );
  await page.route("**/api/sales/credits**", (r) =>
    r.fulfill({ json: { version: 1, credits: [] } }),
  );
  await page.route("**/api/capture/profiles**", (r) =>
    r.fulfill({ json: { profiles: [] } }),
  );
  await page.route("**/api/sales/customer-balance**", (r) =>
    r.fulfill({ json: { balance: 0 } }),
  );
  const customers = [
    { id: randomUUID(), name: "Meera fixture", code: "CUS-901", type: "Retail", phone: "9999999000" },
    { id: randomUUID(), name: "Anaya fixture", code: "CUS-902", type: "Retail", phone: "9999999001" },
  ];
  for (const endpoint of ["sales", "workspace"])
    await page.route("**/api/" + endpoint + "/customers**", (r) => {
      const req = r.request(),
        q = (new URL(req.url()).searchParams.get("q") || "").toLowerCase();
      assert.equal(req.method(), "GET");
      return denyCustomer
        ? r.fulfill({
            status: 403,
            json: { error: "Staff lookup unavailable for this session" },
          })
        : r.fulfill({
            json: {
              customers: customers.filter((c) =>
                (c.name + c.phone).toLowerCase().includes(q),
              ),
              next: null,
            },
          });
    });
  await page.route("**/api/workspace/party-account**", (r) =>
    r.fulfill({
      json: {
        contact: customers.find(
          (c) => c.id === new URL(r.request().url()).searchParams.get("party"),
        ),
        summary: { balanceDue: 0 },
        entries: [],
        next: null,
      },
    }),
  );
  await page.route("**/api/sales/customer-verification", (r) => {
    verificationCalls++;
    return r.fulfill({ status: 503, json: { error: "Unconfigured provider" } });
  });
  await page.route("**/api/retail/colours**", (r) => {
    if (r.request().method() === "POST") {
      const b = r.request().postDataJSON();
      colours.push(b.name);
      return r.fulfill({ json: { id: randomUUID(), name: b.name } });
    }
    return r.fulfill({
      json: { colours: colours.map((name) => ({ name })), canEdit: true },
    });
  });
  await page.route("**/api/sales/pieces**", (r) => {
    const u = new URL(r.request().url()),
      pid = u.searchParams.get("product");
    if (!pieces.has(pid))
      pieces.set(pid, [
        {
          id: randomUUID(),
          barcode: "UF-FIXTURE-" + pieces.size,
          productId: pid,
          quantity: 1,
          colour: "",
          size: "M",
          revision: 0,
          unit: "pcs",
          serialized: true,
          retailPreset: 1050,
        },
      ]);
    return r.fulfill({ json: { pieces: pieces.get(pid), hasMore: false } });
  });
  await page.route("**/api/sales/visits**", async (route) => {
    const req = route.request(),
      u = new URL(req.url());
    if (req.method() === "GET") {
      const id = u.searchParams.get("id");
      return route.fulfill({
        status: id && !records.has(id) ? 404 : 200,
        json: id
          ? records.get(id) || { error: "Not found" }
          : {
              visits: [...records.values()].filter(
                (v) =>
                  v.customer_id === u.searchParams.get("customer") &&
                  v.status === "active",
              ),
            },
      });
    }
    const b = req.postDataJSON(),
      old = records.get(b.id);
    if (old?.events.some((e) => e.id === b.eventId))
      return route.fulfill({ json: old });
    if (old && b.revision !== old.revision)
      return route.fulfill({
        status: 409,
        json: { error: "Revision conflict" },
      });
    const v = b.document || old.document,
      record = {
        ...old,
        id: b.id,
        document: v,
        company_entity_id: v.document.h.company_entity_id,
        location_id: v.document.h.godown,
        customer_id: v.document.h.party || null,
        revision: (old?.revision || 0) + 1,
        status: b.action === "confirm" ? "confirmed" : old?.status || "active",
        sale_id: null,
        total: 0,
        paid: 0,
        returned: 0,
        fulfilled: true,
        updated_at: new Date().toISOString(),
        created_at: old?.created_at || new Date().toISOString(),
        events: [
          ...(old?.events || []),
          {
            id: b.eventId,
            kind: b.action,
            created_at: new Date().toISOString(),
          },
        ],
      };
    record.document = structuredClone(v);
    record.document.revision = record.revision;
    if (b.action === "confirm") {
      confirms++;
      const { snapshot, issues } = saleTax(v.document);
      assert(snapshot, JSON.stringify(issues));
      record.document.document.taxSnapshot = snapshot;
      record.document.status = "confirmed";
      record.sale_id = randomUUID();
      record.invoice_number = "SI-RETAIL-FIXTURE";
      record.total = snapshot.totals.payable / 100;
      record.paid = v.payments.reduce((sum, p) => sum + p.amount, 0);
      record.lines = v.document.lines.map((l) => ({
        id: l.id,
        product_id: l.pid,
        quantity: Number(l.qty),
        total: snapshot.lines.find((t) => t.id === l.id).amount / 100,
        handed_quantity: l.qty,
        returned_quantity: 0,
      }));
      record.receipts = v.payments.map((p) => ({
        ...p,
        status: "staff_recorded",
        event_id: b.eventId,
        created_at: record.updated_at,
      }));
      record.collections = [];
    }
    records.set(b.id, record);
    if (b.action === "confirm")
      return route.fulfill({
        status: 503,
        json: { error: "Simulated lost response after save" },
      });
    return route.fulfill({ json: record });
  });
  const visitId = randomUUID();
  const saleUrl = base + "/sales?visit=" + visitId;
  const button = (name, scope = page) =>
    scope.getByRole("button", { name, exact: true });
  const shot = (name) =>
    page.screenshot({
      path: out + "/" + name + ".png",
      animations: "disabled",
    });
  const checkout = page.getByRole("region", {
    name: "Invoice checkout",
    exact: true,
  });
  const openCart = () =>
    page.locator(".sv-footer").getByRole("button", { name: /View cart/ }).click();
  const lines = () => records.get(visitId)?.document.document.lines || [];
  try {
    await page.goto(saleUrl);
    const add = button("Add Cotton kurta");
    await expect(add).toBeEnabled();
    await page.evaluate(() => document.fonts.ready);
    await expect(
      page.getByRole("textbox", { name: "Search sales inventory" }),
    ).toBeVisible();
    await expect(page.locator(".tf-tabbar .tf-tab")).toHaveCount(4);
    await shot("sales-inventory-390");
    await add.click();
    await expect(page.locator(".sales-v2-added")).toContainText(
      "Added to cart",
    );
    await openCart();
    const cart = page.getByRole("dialog", { name: "Cart", exact: true });
    await expect(cart.locator(".sales-v2-cart-line")).toContainText(
      "Cotton kurta",
    );
    await shot("sales-cart-390");
    const proceed = button("Continue to invoice checkout", cart);
    const primary = await proceed.evaluate(
      (e) => getComputedStyle(e).backgroundColor,
    );
    assert.equal(primary, "rgb(139, 158, 196)");
    for (const [width, height] of [
      [360, 844],
      [412, 844],
      [1440, 1000],
      [390, 490],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(proceed).toBeInViewport();
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      const rect = await proceed.boundingBox();
      assert(rect.y >= 0 && rect.y + rect.height <= height + 1);
      await shot("cart-" + width + "x" + height);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await proceed.click();
    await checkout.getByRole("button", { name: /Select exact piece/ }).click();
    await page.getByRole("button", { name: /UF-FIXTURE/ }).click();
    await expect(
      page.getByRole("heading", { name: "Choose colour", exact: true }),
    ).toBeVisible();
    await shot("sales-piece-colour-390");
    await button("Add colour").click();
    await page.getByLabel("Name", { exact: true }).fill("Wine");
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException("Test denial", "NotAllowedError");
      };
    });
    await button("Add photo").click();
    const camera = page.getByRole("dialog", {
      name: "Capture product",
      exact: true,
    });
    await expect(camera).toBeVisible();
    await button("Close", camera).click();
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Wine");
    await button("Cancel").click();
    await button("Navy").click();
    await expect.poll(() => lines()[0]?.pieceColour).toBe("Navy");
    assert.equal(lines()[0].stockBarcode, "UF-FIXTURE-0");
    await page.goto(saleUrl);
    await openCart();
    await expect(cart.locator("article")).toHaveCount(1);
    await button("Close cart").click();
    denyCustomer = true;
    await button("Walk-in").click();
    const choose = page.getByRole("dialog", {
      name: "Choose customer",
      exact: true,
    });
    await expect(choose.getByRole("alert")).toContainText(
      "Staff lookup unavailable",
    );
    await expect(button("Choose a customer", choose)).toBeDisabled();
    await shot("customer-lookup-unavailable");
    denyCustomer = false;
    await button("Retry customer search", choose).click();
    await choose.getByRole("button", { name: /Meera fixture/ }).click();
    await button("Use Meera fixture", choose).click();
    await expect(page.locator(".sv-customer")).toContainText("Meera fixture");
    await expect
      .poll(() => records.get(visitId)?.customer_id)
      .toBe(customers[0].id);
    assert.equal(lines().length, 1);
    assert.equal(
      JSON.parse(
        records.get(visitId).document.document.h.customer_contact_permission,
      ).allowed,
      false,
    );
    assert.equal(verificationCalls, 0);
    await openCart();
    await proceed.click();
    await checkout
      .locator(".sales-v2-section-title")
      .filter({
        has: page.getByRole("heading", { name: "Customer", exact: true }),
      })
      .getByRole("button", { name: "Change" })
      .click();
    await page
      .getByLabel("Search by name or phone", { exact: true })
      .fill("Anaya");
    await page.getByRole("button", { name: /Anaya fixture/ }).click();
    await button("Use selected customer").click();
    await expect(page.locator(".sv-customer")).toContainText("Anaya fixture");
    await expect(page).not.toHaveURL(saleUrl);
    assert.equal(lines().length, 1);
    assert.equal(records.get(visitId).customer_id, customers[0].id);
    await expect
      .poll(() =>
        [...records.values()].some(
          (v) =>
            v.customer_id === customers[1].id &&
            v.document.document.lines.length === 0,
        ),
      )
      .toBe(true);

    // Resume the preserved first shopper's cart with a reviewed tax profile and a recorded payment draft.
    const original = records.get(visitId);
    Object.assign(original.document.document.h, {
      gst_reviewed: true,
      seller_gstin: "27AAACF1234A1Z3",
      supply_mode: "pickup",
    });
    original.document.document.lines[0].tax_profile = JSON.stringify({
      id: randomUUID(),
      effectiveFrom: "2017-07-01",
      status: "approved",
      hsn: "620442",
      description: "Reviewed local garment",
      category: "dress",
      form: "finished garment",
      construction: "woven",
      fibre: "cotton",
      rule: "apparel",
      treatment: "standard",
      source: "manual",
      reference: "Retail UI fixture",
      evidence: "Local test",
    });
    original.document.payments = [
      { id: randomUUID(), mode: "Cash", amount: 1050 },
    ];
    original.document.revision = ++original.revision;
    original.updated_at = new Date().toISOString();
    original.document.updatedAt = original.updated_at;
    await page.goto(saleUrl + "&checkout=1");
    await expect(checkout).toBeVisible();
    await shot("sales-payment-390");
    await button("Review invoice", checkout).click();
    await button("Finalize invoice").click();
    await expect.poll(() => confirms).toBe(1);
    await expect(
      page
        .getByRole("button", { name: "Check invoice status", exact: true })
        .first(),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("region", { name: "Issued invoice", exact: true }),
    ).toBeVisible();
    assert.equal(confirms, 1);
    assert.deepEqual(errors, []);
    writeFileSync(
      out + "/results.json",
      JSON.stringify(
        {
          result: "PASS",
          fixtures: true,
          primary,
          confirms,
          visits: records.size,
          errors,
          checks: [
            "inventory-first",
            "serialized-piece-and-staged-colour",
            "server-backed-reload",
            "360/390/412/desktop/keyboard-height",
            "denied-lookup-retry",
            "staff-selection-no-contact-consent",
            "guest-attachment",
            "named-customer-isolation",
            "lost-response-recovery",
          ],
        },
        null,
        2,
      ),
    );
    console.log("PASS retail actual-app browser checks: " + out);
  } catch (error) {
    await shot("failed");
    writeFileSync(out + "/failure.txt", await page.locator("body").innerText());
    throw error;
  }
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => browser?.close());
