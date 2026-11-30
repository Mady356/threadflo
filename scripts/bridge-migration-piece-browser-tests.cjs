/** Actual local app; APIs are fictional route fixtures. SQL/service evidence is in the separate retail and connected suites. */
const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict"),
  { mkdirSync, writeFileSync } = require("node:fs"),
  { randomUUID } = require("node:crypto");
const base =
    process.env.RETAIL_TEST_URL ||
    process.env.MIGRATION_TEST_URL ||
    "http://localhost:3167",
  out =
    process.env.RETAIL_TEST_OUTPUT ||
    (process.env.MIGRATION_TEST_OUTPUT
      ? process.env.MIGRATION_TEST_OUTPUT + "/pieces"
      : null) ||
    "/private/tmp/threadflo-brg007-piece-qa";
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
  await ctx.addInitScript(() =>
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
    ),
  );
  const page = await ctx.newPage(),
    errors = [],
    records = new Map(),
    pieces = new Map(),
    colours = ["Black", "Blue"];
  let confirms = 0;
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
  await page.route("**/api/workspace/bootstrap", r => r.fulfill({json: {
    user: {id: "u-owner", role: "owner"}, business: {id: "bg-main", name: "Fictional migration shop"},
    entities: [], locations: [], activeEntityId: "", sourceMigrationEnabled: true,
  }}));
  await page.route("**/api/capture/profiles**", (r) =>
    r.fulfill({ json: { profiles: [] } }),
  );
  await page.route("**/api/sales/customer-balance**", (r) =>
    r.fulfill({ json: { balance: 0 } }),
  );
  const customers = [
    { id: randomUUID(), name: "Meera fixture", phone: "9999999000" },
    { id: randomUUID(), name: "Anaya fixture", phone: "9999999001" },
  ];
  await page.route("**/api/sales/customers**", (r) =>
    r.fulfill({ json: { customers } }),
  );
  await page.route("**/api/sales/customer-verification", (r) =>
    r.fulfill({
      status: 503,
      json: {
        error:
          "Customer verification is not configured. Continue as a walk-in or use authorised staff lookup.",
      },
    }),
  );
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
      pid = u.searchParams.get("product"),
      barcode = u.searchParams.get("barcode");
    if (barcode)
      return r.fulfill({
        json: {
          pieces: [...pieces.values()]
            .flat()
            .filter((p) => p.barcode === barcode),
          hasMore: false,
        },
      });
    if (!pieces.has(pid))
      pieces.set(
        pid,
        [1800, 2200].map((price, i) => ({
          id: randomUUID(),
          barcode: "UF-FIXTURE-" + pieces.size + "-" + i,
          productId: pid,
          quantity: 1,
          colour: "Blue",
          revision: 0,
          unit: "pcs",
          serialized: true,
          retailPreset: price,
        })),
      );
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
    if (b.action === "confirm") {
      confirms++;
      record.sale_id = randomUUID();
      record.total = v.document.lines.reduce(
        (n, l) => n + Number(l.rate) * Number(l.qty),
        0,
      );
      record.paid = record.total;
      record.lines = v.document.lines.map((l) => ({
        id: l.id,
        snapshot: l,
        quantity: Number(l.qty),
        total: Number(l.rate),
        handed: 1,
        returned: 0,
      }));
      record.receipts = v.payments.map((p) => ({
        ...p,
        status: "staff_recorded",
      }));
    }
    records.set(b.id, record);
    if (b.action === "confirm")
      return route.fulfill({
        status: 503,
        json: { error: "Simulated lost response after save" },
      });
    return route.fulfill({ json: record });
  });
  await page.goto(base + "/sales", { waitUntil: "domcontentloaded" });
  await page.locator(".wf-catalogue-grid").waitFor({ timeout: 60000 });
  await page.waitForFunction(
    () => !!localStorage.getItem("satvaseekr_os_local_data_v1"),
  );
  await page.evaluate(() => {
    const key = "satvaseekr_os_local_data_v1",
      data = JSON.parse(localStorage.getItem(key));
    data.isSyntheticDemo = true;
    for (const p of data.products || []) {
      delete p.piece_serial;
      if (p.metadata) delete p.metadata.piece_serial;
    }
    for (const u of data.inventoryUnits || [])
      if (u.status === "in_stock") {
        u.quantity = 3;
      }
    localStorage.setItem(key, JSON.stringify(data));
  });
  await page.reload();
  await page.locator(".wf-catalogue-grid").waitFor();
  const card = page
    .locator(".wf-catalogue-card")
    .filter({ has: page.locator('button[aria-label^="Add "]:enabled') })
    .first();
  const add = card.locator('button[aria-label^="Add "]');
  await add.click();
  await add.click();
  const openCart = page.getByRole("button", { name: /2 pcs · View cart/ });
  await openCart.click();
  const cart = page.getByRole("dialog", { name: "Cart", exact: true });
  await expect(cart.getByText("2 pieces", { exact: true })).toBeVisible();
  await cart.getByRole("button", { name: "Continue to invoice checkout" }).click();
  const checkout = page.getByRole("region", { name: "Invoice checkout" });
  const selectMissing = checkout.getByRole("button", { name: /^Select exact piece ·/ });
  const picker = page.getByRole("dialog", { name: "Select piece or lot" });
  await selectMissing.click();
  const labels = picker.getByRole("button", { name: /UF-FIXTURE/ });
  await expect(labels).toHaveCount(2);
  const code = (await labels.first().innerText()).split("\n")[0];
  await labels.first().click();
  await expect(picker.getByRole("alert")).toContainText("attached to the actual garment");
  await picker.getByLabel("Attached garment label code").fill(code);
  await labels.first().click();
  await expect(picker).toHaveCount(0);

  // Resolving the first serialized unit leaves exactly one cart unit to identify.
  await selectMissing.click();
  await expect(picker.getByRole("button", { name: new RegExp(code) })).toBeDisabled();
  await picker.getByRole("button", { name: "Scan exact barcode" }).click();
  const scanner = page.getByRole("dialog", { name: "Scan item or enter code" });
  await scanner.getByPlaceholder("Type product, barcode, or supplier item code").fill(code);
  await scanner.getByRole("button", { name: "Add item" }).click();
  await expect(scanner.getByRole("status")).toContainText("already in the cart");
  await scanner.getByRole("button", { name: "Close scanner" }).click();

  await selectMissing.click();
  const second = labels.nth(1);
  const secondCode = (await second.innerText()).split("\n")[0];
  assert.notEqual(secondCode, code);
  await picker.getByLabel("Attached garment label code").fill(secondCode);
  await second.click();
  await expect(picker).toHaveCount(0);
  await expect(selectMissing).toHaveCount(0);
  const lines = checkout.locator(".sales-v2-checkout-line");
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(0)).toContainText("1 × ₹1,800");
  await expect(lines.nth(1)).toContainText("1 × ₹2,200");
  await expect(checkout.locator("footer")).toContainText("2 pcs · ₹4,000");
  await expect.poll(() => {
    const id = new URL(page.url()).searchParams.get("visit");
    return records.get(id)?.document.document.lines.map(line => [line.stockBarcode, Number(line.qty), Number(line.rate)]);
  }).toEqual([[code, 1, 1800], [secondCode, 1, 2200]]);
  await page.screenshot({ path: out + "/actual-piece-cart-390.png" });
  assert.equal(
    confirms,
    0,
    "Physical selection verification never posts a sale",
  );
  assert.deepEqual(errors, []);
  writeFileSync(
    out + "/results.json",
    JSON.stringify(
      {
        result: "PASS",
        fixtures: true,
        confirms,
        checks: [
          "attached-readable-label-required",
          "duplicate-piece-disabled",
          "two-actual-receipt-prices-retained",
          "total-quantity-two",
        ],
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS actual Sales piece picker, physical label association, duplicate prevention and selected receipt pricing: " +
      out,
  );
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => browser?.close());
