/** Actual localhost routes and shared components; fictional fixtures, no hosted writes. */
const { chromium, expect: baseExpect } = require("@playwright/test");
const expect = baseExpect.configure({timeout: 30000});
const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync } = require("node:fs");
const {
  id,
  entity,
  location,
  initialStore,
  locations,
  now,
} = require("./fixtures/design-fidelity.cjs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3192";
const out =
  process.env.DESIGN_TEST_OUT ||
  "/private/tmp/threadflo-fidelity-qa/screenshots";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
mkdirSync(out, { recursive: true });
const customers = [
  { name: "Meera Shah", code: "CUS-204", phone: "0000006641", type: "Retail" },
  { name: "Anika Rao", code: "CUS-205", phone: "0000000214", type: "Retail" },
  { name: "Royal Designs", code: "CUS-116", phone: "", type: "Wholesale" },
].map((row, i) => ({
  ...row,
  id: id(500 + i),
  revision: 1,
  address: "",
  gstin: "",
  state: "",
  contactNote: "",
}));
const employees = [
  ["Ananya Rao", "EMP-018", "Store manager"],
  ["Sunita Patel", "EMP-023", "Sales associate"],
  ["Ramesh Kumar", "EMP-011", "Production coordinator"],
].map(([name, code, role_label], i) => ({
  id: id(510 + i),
  name,
  code,
  role_label,
  status: "active",
  revision: 1,
  phone: "",
  company_entity_id: entity,
}));
const store = structuredClone(initialStore);
store.parties = [
  ["Ramesh", "KAR-021", "Stitching & finishing"],
  ["Neha", "KAR-042", "Finishing"],
  ["Kiran Workshop", "KAR-055", "Stitching"],
].map(([name, supplier_code, work], i) => ({
  id: id(520 + i),
  name,
  supplier_code,
  party_type: "karigar",
  metadata: { workTypes: [work] },
  status: "active",
}));
store.parties.push({
  id: id(525),
  name: "Example Textiles",
  supplier_code: "SUP-101",
  party_type: "supplier",
  location: "West Bengal",
  metadata: {},
  status: "active",
});
const longName =
  "Handwoven cotton kurta with indigo embroidery and a very long descriptive product name";
store.products[0].title = longName;
store.itemMasters[0].item_name = longName;
// Missing price must not be displayed as ₹0 or be added without review.
delete store.products[1].price;
delete store.itemMasters[1].gst_inclusive_retail_rate;
delete store.itemMasters[1].wholesale_rate;
delete store.inventoryUnits[1].selling_price;
store.media = [
  {
    id: id(530),
    product_id: store.products[0].id,
    media_type: "image",
    purpose: "product_photo",
    media_url: "/visual-decomposition/kurta_front.png",
  },
  {
    id: id(531),
    product_id: store.products[2].id,
    media_type: "image",
    purpose: "product_photo",
    media_url: "/fixture-broken-image.png",
  },
];

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    await context.addCookies([
      { name: "satvaseekr_dev_auth", value: "1", url: base },
    ]);
    await context.addInitScript(
      ({ store }) => {
        if (sessionStorage.getItem("fidelity-logging-out")) return;
        localStorage.setItem(
          "satvaseekr-dev-auth-user",
          JSON.stringify({
            id: "u-owner",
            email: "fixture@example.invalid",
            name: "Fixture owner",
            businessId: "demo-palki-2026",
            role: "owner",
            source: "development",
          }),
        );
        if (!localStorage.getItem("satvaseekr_os_local_data_v1"))
          localStorage.setItem(
            "satvaseekr_os_local_data_v1",
            JSON.stringify(store),
          );
      },
      { store },
    );
    const page = await context.newPage(),
      errors = [],
      writes = [],
      measurements = {};
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    const modes = {
      customers: "populated",
      employees: "populated",
      locations: "populated",
    };
    let release;
    const visits = new Map();
    await page.route("**/api/sales/visits**", (r) => {
      const request = r.request(),
        url = new URL(request.url());
      if (request.method() === "GET") {
        const key = url.searchParams.get("id");
        return r.fulfill({
          status: visits.has(key) ? 200 : 404,
          json: visits.get(key) || { error: "Not found" },
        });
      }
      const b = request.postDataJSON(),
        old = visits.get(b.id),
        record = {
          id: b.id,
          company_entity_id: entity,
          document: b.document,
          revision: (old?.revision || 0) + 1,
          status: "active",
          updated_at: now,
          total: 0,
          paid: 0,
          returned: 0,
          events: [...(old?.events || []), { id: b.eventId, kind: "save" }],
        };
      visits.set(b.id, record);
      return r.fulfill({ json: record });
    });
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== base) return route.abort();
      if (url.pathname === "/fixture-broken-image.png")
        return route.fulfill({ status: 404, body: "Fictional missing image" });
      if (url.pathname.startsWith("/api/")) {
        if (route.request().method() !== "GET") writes.push(url.pathname);
        if (url.pathname.startsWith("/api/sales/visits"))
          return route.fallback();
        return route.fulfill({ json: {} });
      }
      return route.continue();
    });
    await page.route("**/api/workspace/bootstrap", (r) =>
      r.fulfill({
        json: {
          user: { id: "u-owner", role: "owner" },
          business: store.businessGroup,
          entities: store.companyEntities,
          locations,
          activeEntityId: entity,
        },
      }),
    );
    await page.route("**/api/capture/profiles**", (r) =>
      r.fulfill({ json: { profiles: [] } }),
    );
    await page.route("**/api/item-master?**", (route) =>
      route.fulfill({
        json: {
          rows: store.products.map((product) => ({
            id: product.id,
            title: product.title,
            code: product.business_product_code,
            category: product.category,
            status: "active",
            available: null,
            unit: "pcs",
          })),
          next: null,
          canCreate: true,
          branch: "Fictional shop",
          at: "2026-11-19T10:00:00Z",
        },
      }),
    );
    for (const [kind, rows] of Object.entries({
      customers,
      employees,
      locations,
    })) {
      await page.route(`**/api/workspace/${kind}?**`, async (route) => {
        if (modes[kind] === "loading")
          await new Promise((resolve) => {
            release = resolve;
          });
        if (modes[kind] === "error")
          return route.fulfill({
            status: 503,
            json: { error: "Fixture service temporarily unavailable" },
          });
        const query =
          new URL(route.request().url()).searchParams.get("q") || "";
        const filtered =
          modes[kind] === "empty"
            ? []
            : rows.filter((row) =>
                JSON.stringify(row).toLowerCase().includes(query.toLowerCase()),
              );
        return route.fulfill({ json: { [kind]: filtered, next: null } });
      });
    }
    async function shot(name) {
      await page.evaluate(() => document.fonts.ready);
      await page
        .locator(".tf-app img")
        .evaluateAll((images) =>
          Promise.all(images.map((img) => img.decode().catch(() => undefined))),
        );
      await page.screenshot({
        path: `${out}/${name}-390.png`,
        animations: "disabled",
      });
      const bounds = await page.locator(".tf-app").boundingBox();
      assert(bounds.width <= 390.5);
      assert(
        await page.evaluate(() => document.documentElement.scrollWidth <= 390),
        "No horizontal page overflow",
      );
    }
    async function compactAction(name, label = "+ New", width = 90) {
      const action = page.locator(".tf-new-action");
      await expect(action).toHaveText(label);
      const box = await action.boundingBox();
      assert(Math.abs(box.width - width) <= 1, `${name} top action ${box.width}px, V3 ${width}px`);
      assert.equal(box.height, 44);
      measurements[name] = await action.evaluate((el) => {
        const c = getComputedStyle(el);
        return {
          width: c.width,
          height: c.height,
          radius: c.borderRadius,
          font: c.fontFamily,
          size: c.fontSize,
          background: c.backgroundColor,
        };
      });
      assert.equal(measurements[name].radius, "14px");
      assert.equal(measurements[name].size, "13px");
      assert(measurements[name].font.includes("Manrope"));
      // V3 top action is the secondary Action V2 (2965:34550, 2967:40806).
      assert.equal(measurements[name].background, "rgb(226, 231, 239)");
    }

    // V3 people directories (2965:34797 Job workers, 2965:34986 Suppliers) over the
    // real contacts contract { rows, next, canWrite }; rows are the frames' own fixtures.
    const contacts = {
      karigars: [
        { id: id(60), name: "Ramesh", party_type: "karigar", phone: "0000000021", metadata: { workTypes: ["Stitching & finishing"] } },
        { id: id(61), name: "Neha", party_type: "karigar", phone: "0000000042", metadata: { workTypes: ["Finishing"] } },
        { id: id(62), name: "Kiran Workshop", party_type: "karigar", phone: "0000000055", metadata: { workTypes: ["Stitching"] } },
      ],
      suppliers: [
        { id: id(63), name: "Example Textiles", party_type: "supplier", supplier_code: "SUP-034", metadata: { stateCode: "19" } },
        { id: id(64), name: "Demo Weaves", party_type: "supplier", supplier_code: "WB0042", metadata: { stateCode: "19" } },
        { id: id(65), name: "Sona", party_type: "supplier", supplier_code: "SUP-048", metadata: { stateCode: "08" } },
      ],
    };
    await page.route("**/api/workspace/contacts?**", (route) => {
      const params = new URL(route.request().url()).searchParams;
      const q = (params.get("q") || "").toLowerCase();
      const rows = (contacts[params.get("kind")] || []).filter((row) =>
        JSON.stringify(row).toLowerCase().includes(q),
      );
      return route.fulfill({ json: { rows, next: null, canWrite: true } });
    });
    await page.goto(base + "/more/karigars");
    await expect(
      page.getByRole("heading", { name: "Job workers", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /Ramesh.*Stitching & finishing/ }),
    ).toBeVisible();
    await expect(page.locator(".tf-directory-row")).toHaveCount(3);
    await compactAction("workers");
    await shot("workers");
    await page.locator(".tf-new-action").click();
    await expect(
      page.getByRole("heading", { name: "New job worker", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Back from contact editor" })
      .click();
    const workerSearch = page.getByRole("textbox", {
      name: "Search name, phone or code",
    });
    await workerSearch.fill("no-such-person");
    await expect(
      page.getByText("No matching contacts.", { exact: true }),
    ).toBeVisible();
    await shot("workers-empty");
    await workerSearch.fill("Neha");
    await expect(page.locator(".tf-directory-row")).toHaveCount(1);
    await expect(page.locator(".tf-directory-row")).toContainText("Finishing");

    await page.goto(base + "/more/suppliers");
    await expect(
      page.getByRole("heading", { name: "Suppliers", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".tf-directory-row").first()).toContainText(
      "West Bengal · SUP-034",
    );
    await compactAction("suppliers");
    await shot("suppliers");
    await page.locator(".tf-new-action").click();
    await expect(
      page.getByRole("heading", { name: "New supplier", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Back from contact editor" })
      .click();

    for (const [kind, route, title, editor, back] of [
      [
        "customers",
        "/more/customers",
        "Customers",
        "New customer",
        "Back from customer form",
      ],
      [
        "employees",
        "/more/staff",
        "Employees",
        "New employee",
        "Back from employee form",
      ],
    ]) {
      await page.goto(base + route);
      await expect(
        page.getByRole("heading", { name: title, exact: true }),
      ).toBeVisible();
      await expect(page.locator(".tf-directory-row")).toHaveCount(3);
      await compactAction(kind);
      await shot(kind);
      await page.locator(".tf-new-action").click();
      await expect(
        page.getByRole("heading", { name: editor, exact: true }),
      ).toBeVisible();
      await page.getByRole("button", { name: back, exact: true }).click();
      modes[kind] = "empty";
      await page.reload();
      await expect(
        page.getByText(
          kind === "customers"
            ? "No customers added yet."
            : "No employees yet.",
          { exact: true },
        ),
      ).toBeVisible();
      await shot(`${kind}-empty`);
      modes[kind] = "error";
      await page.reload();
      await expect(page.locator('.tf-app [role="alert"]')).toContainText(
        "Fixture service temporarily unavailable",
      );
      await shot(`${kind}-error`);
      modes[kind] = "populated";
      await page
        .getByRole("button", {
          name: kind === "customers" ? "Retry customers" : "Retry",
          exact: true,
        })
        .click();
      await expect(page.locator(".tf-directory-row")).toHaveCount(3);
      await expect(page.locator('.tf-app [role="alert"]')).toHaveCount(0);
      modes[kind] = "loading";
      await page.reload();
      await expect(page.getByRole("status")).toContainText(`Loading ${kind}`);
      await shot(`${kind}-loading`);
      modes[kind] = "populated";
      release();
      await expect(page.locator(".tf-directory-row")).toHaveCount(3);
    }
    // Godowns reads stock per location over { rows, next } (V3 2965 "S23 · Godowns").
    await page.route("**/api/workspace/stock?**", (route) =>
      route.fulfill({ json: { rows: [], next: null } }),
    );
    await page.goto(base + "/more/locations");
    await expect(
      page.getByRole("heading", { name: "Godowns", exact: true }),
    ).toBeVisible();
    await compactAction("godowns");
    await expect(page.getByText("Main Godown", { exact: true })).toBeVisible();
    await shot("godowns");
    await page.locator(".tf-new-action").click();
    await expect(
      page.getByRole("heading", { name: "Add godown", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back from godown" }).click();

    await page.goto(base + "/more/products");
    await expect(
      page.getByRole("heading", { name: "Items", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".im-directory-row")).toHaveCount(4);
    await compactAction("items", "+ New item", 117); // V3 2967:40741
    assert.equal(
      (await page.locator(".tf-search-item").boundingBox()).height,
      52, // V3 S04 search 2967:41401
    );
    await shot("items");
    await page.getByRole("link", { name: "New item", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "New item", exact: true }),
    ).toBeVisible({ timeout: 45000 });
    await page.getByRole("link", { name: "Back", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Items", exact: true }),
    ).toBeVisible();
    await page.goto(base + "/more/settings");
    await expect(
      page.getByRole("heading", { name: "Settings", exact: true }),
    ).toBeVisible();
    // The owner fixture can import records and install the merchant PWA.
    const settings = page.locator('[data-figma-node="2965:38559"] .more-body');
    await expect(settings.getByRole("link")).toHaveCount(4);
    await expect(settings.getByRole("link", { name: /Import \/ export/ }))
      .toHaveAttribute("href", "/more/import-export");
    await expect(settings.getByRole("link", { name: /Install threadflo/ }))
      .toHaveAttribute("href", "/more/settings/install");
    await expect(settings.getByRole("link", { name: /Business details/ }))
      .toHaveAttribute("href", "/more/settings/business");
    await expect(
      settings.getByRole("link", { name: /Codes & names/ }),
    ).toHaveAttribute("href", "/more/naming-logic");
    await shot("settings");
    await settings.getByRole("link", { name: /Codes & names/ }).click();
    await expect(page).toHaveURL(/\/more\/naming-logic/, { timeout: 45000 });
    await page.goto(base + "/more");
    // 2965:33119 keeps Connections inline. Account retains role-scoped tools.
    await expect(page.getByRole("button", { name: "Connections", exact: true }))
      .toHaveAttribute("aria-expanded", "false");
    await shot("more");
    await page.getByRole("button", { name: "Account and administration" }).click();
    const account = page.getByRole("dialog", { name: "Account" });
    for (const name of [
      "Users and permissions",
      "Team & businesses",
      "Audit log",
      "Documents and numbering",
      "Intelligence",
      "Threadflo Bridge",
      "Return approvals",
    ])
      await expect(account.getByRole("link", { name, exact: true })).toBeVisible();
    await expect(account.getByRole("button", { name: "Log out", exact: true })).toBeVisible();
    await shot("account");

    await page.goto(base + "/sales");
    await expect(page.locator(".wf-catalogue-card")).toHaveCount(4);
    await expect(
      page.getByText(/This visit belongs to another store/),
    ).toHaveCount(0);
    await expect(page.locator('[data-price-known="false"]')).toContainText(
      "Price not set",
    );
    await expect(page.locator('[data-price-known="false"]')).not.toContainText(
      "₹0",
    );
    await expect(
      page.locator('[data-price-known="false"]').getByRole("button", { name: /^Review price for / }),
    ).toBeEnabled();
    await expect(
      page.getByRole("button", { name: "Add Cotton dupatta", exact: true }),
    ).toBeDisabled();
    await expect(
      page.locator('[data-stock-state="unavailable"]'),
    ).toContainText("Out of stock");
    await expect(page.locator(".wf-no-photo")).toHaveCount(3);
    await expect(
      page.locator(".wf-product-name", { hasText: longName }),
    ).toHaveAttribute("title", longName);
    await shot("sales-real-data");
    await page
      .getByRole("button", { name: /^Review price for / })
      .click();
    const productDetails = page.getByRole("region", {
      name: "Product details", exact: true,
    });
    await expect(productDetails).toBeVisible();
    await expect(productDetails).toContainText("Price pending");
    // The approved Sales V2 manager path may retain an unpriced draft line.
    // It does not issue an invoice or silently invent a zero price.
    await expect(productDetails.getByRole("button", {
      name: "Add to cart · price pending", exact: true,
    })).toBeEnabled();
    await shot("sales-price-review");
    await productDetails.getByRole("button", {name: "Back to Sell", exact: true}).click();
    const longCard = page.locator(".wf-catalogue-card", {
      has: page.locator(".wf-product-name", { hasText: longName }),
    });
    await longCard.scrollIntoViewIfNeeded();
    await shot("sales-long-name");
    await page
      .getByRole("button", { name: `View ${longName}`, exact: true })
      .click();
    await expect(productDetails.getByRole("heading", {name: longName, exact: true})).toHaveCount(2);
    await productDetails.getByRole("button", {name: "Back to Sell", exact: true}).click();
    const pass = page.getByRole("button", {
      name: `Pass on ${longName}`,
      exact: true,
    });
    await pass.click();
    await expect(pass).toHaveAttribute("aria-pressed", "true");
    await pass.click();
    await expect(pass).toHaveAttribute("aria-pressed", "false");
    await page
      .getByRole("textbox", { name: "Search sales inventory" })
      .fill("no-such-item");
    await expect(
      page.getByRole("heading", { name: "No matching products", exact: true }),
    ).toBeVisible();
    await shot("sales-empty");
    await page
      .getByRole("textbox", { name: "Search sales inventory" })
      .fill("");
    await page
      .getByRole("button", { name: "Filter sales inventory", exact: true })
      .click();
    const sheet = page.getByRole("dialog", { name: "Filters", exact: true });
    await expect(sheet).toBeVisible();
    const box = await sheet.boundingBox();
    assert(Math.abs(box.y + box.height - 844) < 1);
    // Canonical retained filter panel 2956:27137 is 350 × 356; allow its
    // three-pixel bottom inset at this viewport. Check the controls as well.
    assert.equal(box.width, 350);
    assert(Math.abs(box.height - 356) <= 3, "Retained Filters panel height");
    await expect(sheet.locator(".tf-filter-summary")).toHaveCount(7);
    await expect(sheet.getByRole("button", { name: "Show items", exact: true })).toBeInViewport();
    await shot("filters");
    await page.getByRole("button", { name: "Category All categories" }).click();
    await page.keyboard.press("Tab");
    assert(
      await page
        .getByRole("dialog")
        .evaluate((el) => el.contains(document.activeElement)),
      "Facet transition retains modal focus",
    );
    const kurtas = page.getByRole("button", { name: "Kurtas", exact: true });
    await kurtas.click();
    await expect(kurtas).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Back to filters", exact: true }).click();
    await expect(sheet.getByRole("button", { name: "Category Kurtas" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Filter sales inventory" }),
    ).toBeFocused();
    await expect(page.locator(".wf-catalogue-card")).toHaveCount(4);
    assert.deepEqual(errors, []);
    assert(
      writes.every((path) => path === "/api/sales/visits"),
      "Read/create-cancel UI cannot write stock or documents",
    );
    await page.goto(base + "/more");
    await page.evaluate(() =>
      sessionStorage.setItem("fidelity-logging-out", "1"),
    );
    await page.getByRole("button", { name: "Account and administration" }).click();
    await page.getByRole("button", { name: "Log out", exact: true }).click();
    await expect(page).toHaveURL(/\/login/, { timeout: 45000 });
    assert.equal(
      await page.evaluate(() =>
        localStorage.getItem("satvaseekr-dev-auth-user"),
      ),
      null,
    );
    writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          result: "PASS",
          mocked: true,
          viewport: "390×844",
          errors,
          writes,
          measurements,
          checks: [
            "compact directory New opens correct editor and cancel returns",
            "Items approved 52px search, New item, correct existing form and Back",
            "worker search, empty and clear",
            "customer/employee populated, empty, loading, error and retry",
            "minimal Settings and retained administration destinations",
            "More logout clears the fictional session and returns to login",
            "real-data missing/broken photo, long name, unknown price and unavailable stock",
            "bottom-anchored staged filter close/discard and focus restoration",
          ],
        },
        null,
        2,
      ),
    );
    console.log("PASS design fidelity operational browser contracts " + out);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
