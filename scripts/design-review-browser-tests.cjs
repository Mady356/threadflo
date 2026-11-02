const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const root = path.join(__dirname, ".."),
  out = path.join(root, "docs/design-review/screenshots"),
  KEY = "threadflo-design-review-v1";
fs.mkdirSync(out, { recursive: true });
(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.REVIEW_BROWSER_PATH ||
      path.join(
        root,
        ".playwright-browsers/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
      ),
  });
  try {
    const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        permissions: [],
      }),
      errors = [],
      external = [],
      screenshots = [];
    let checks = 0;
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      const u = new URL(r.url());
      if (
        ["http:", "https:"].includes(u.protocol) &&
        !["localhost", "127.0.0.1"].includes(u.hostname)
      )
        external.push(u.origin);
    });
    const button = (name) => page.getByRole("button", { name, exact: true }),
      click = async (name) => button(name).click();
    async function ready() {
      await page.locator(".rv-root").waitFor();
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          Array.from(document.images).map((i) => i.decode().catch(() => {})),
        );
      });
    }
    async function shot(name) {
      await ready();
      assert.equal(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth > innerWidth + 1 ||
            Array.from(document.querySelectorAll("dialog[open]")).some(
              (d) => d.scrollWidth > d.clientWidth + 1,
            ),
        ),
        false,
        name + " overflow",
      );
      const file = name + "-" + page.viewportSize().width + ".png";
      await page.screenshot({
        path: path.join(out, file),
        style: ".rv-toast{visibility:hidden}",
      });
      screenshots.push(file);
    }
    async function view(module, screen, id, width = 390) {
      await page.setViewportSize({ width, height: width > 700 ? 900 : 844 });
      await page.evaluate(
        (v) =>
          localStorage.setItem(
            "threadflo-design-review-v1-view",
            JSON.stringify(v),
          ),
        { module, screen, id },
      );
      await page.reload({ waitUntil: "domcontentloaded" });
      await ready();
      await expect(page.locator(".rv-root")).toHaveAttribute(
        "data-review-screen",
        module + "-" + screen,
      );
    }
    async function close() {
      await button("Close sheet").last().click();
    }
    const data = () =>
      page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
    await page.goto(
      process.env.REVIEW_BASE_URL || "http://127.0.0.1:3105/design-review",
      { waitUntil: "domcontentloaded" },
    );
    await ready();
    await shot("purchase-home");
    await click("New purchase");
    await shot("purchase-capture");
    await click("Use fictional demo invoice · 2 pages");
    await click("Review invoice");
    await shot("purchase-review");
    await button("Edit").last().click();
    await shot("purchase-line-sheet");
    await close();
    await button("Colours").first().click();
    await shot("purchase-inline-colours");
    await button("Photo").first().click();
    await shot("purchase-photo-sheet");
    await close();
    await click("Confirm receipt");
    await expect(
      page.getByRole("heading", { name: "Recorded purchase", exact: true }),
    ).toBeVisible();
    let state = await data();
    assert.equal(state.purchases.length, 3);
    assert.equal(state.outbox.filter((o) => o.kind === "Purchase").length, 1);
    checks += 2;
    await shot("purchase-recorded");
    await click("Share");
    await expect(
      page.getByRole("checkbox", { name: /MT-2811_page-1.png/ }),
    ).toBeVisible();
    await shot("purchase-share-files");
    await close();
    await view("Purchase", "record", "PUR-1043");
    await click("Receive remaining");
    await shot("purchase-receive-remaining");
    await close();
    await click("Return / Adjust");
    await shot("purchase-adjust-choice");
    await close();
    await view("Production", "home");
    await shot("production-job-issues");
    await page
      .getByRole("tab", { name: "Production Orders", exact: true })
      .click();
    await shot("production-orders");
    await view("Production", "prd-edit", "SO-1073");
    await shot("production-order-editor");
    await view("Production", "prd", "PRD-101");
    await shot("production-order-detail");
    await view("Production", "issue-edit");
    await click("Select karigar / New karigar");
    await shot("worker-picker");
    await page.getByRole("button", { name: /^Ramesh/ }).click();
    await click("Add PRD");
    await click("PRD-101 · Blue wedding kurtas");
    await page
      .getByRole("spinbutton", {
        name: "Send Blue embroidered kurta",
        exact: true,
      })
      .fill("2");
    await click("Add material");
    await shot("production-material-picker");
    await page.getByRole("button", { name: /^Blue cotton fabric/ }).click();
    await page
      .getByRole("spinbutton", { name: "Quantity (m)", exact: true })
      .fill("3");
    await click("Use selected item");
    await shot("production-issue-editor");
    await click("Confirm job issue");
    await expect(
      page.getByRole("heading", { name: "Job issue", exact: true }),
    ).toBeVisible();
    state = await data();
    assert.equal(state.issues.length, 3);
    checks++;
    await shot("production-issue-detail");
    await click("Slip preview");
    await shot("production-slip-preview");
    await close();
    await view("Production", "receive", "JI-1041");
    await shot("production-receive-editor");
    await click("Add item");
    await shot("production-output-sheet");
    await page
      .getByRole("tab", { name: "Intermediate WIP", exact: true })
      .click();
    await shot("production-wip-output-sheet");
    await close();
    await view("Production", "home");
    await page
      .getByRole("tab", { name: "Godown Transfer", exact: true })
      .click();
    await shot("godown-transfer");
    await view("Sales", "home");
    await shot("sales-catalogue");
    await click("View Ivory wedding kurta");
    await shot("sales-product-sheet");
    await page
      .getByLabel("Colour / size variant *", { exact: true })
      .selectOption("kur-ivory-m");
    await click("Add to cart");
    await click("View cart");
    await shot("sales-cart-sheet");
    await click("Checkout");
    await shot("sales-invoice-checkout");
    await click("Search / New");
    await shot("sales-customer-picker");
    await page.getByRole("button", { name: /Aarav Mehta.*9876543210/ }).click();
    await expect(
      page.getByRole("tab", { name: "Retail", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    assert.equal(
      await page
        .getByLabel("Shopping occasion (optional)", { exact: true })
        .inputValue(),
      "",
    );
    checks += 2;
    await click("Record paid in full");
    await click("Confirm invoice");
    await expect(
      page.getByRole("heading", {
        name: "Recorded sales invoice",
        exact: true,
      }),
    ).toBeVisible();
    await shot("sales-issued-invoice");
    await click("Share");
    await expect(
      page.getByRole("checkbox", { name: /SI-1047_tax-invoice.pdf/ }),
    ).toBeVisible({ timeout: 60000 });
    await shot("sales-share-files");
    const downloads = [];
    page.on("download", (d) => downloads.push(d));
    await page
      .getByRole("checkbox", { name: /SI-1047_tax-invoice.pdf/ })
      .check();
    await click("Save files");
    await expect.poll(() => downloads.length).toBeGreaterThanOrEqual(2);
    for (const d of downloads)
      await d.saveAs(path.join(out, d.suggestedFilename()));
    checks++;
    await close();
    await click("Return / Adjust");
    await shot("sales-return-choice");
    await page.getByRole("button", { name: /^Items returned/ }).click();
    await shot("sales-return-quantities");
    await close();
    await view("Sales", "record", "SO-1073");
    await shot("sales-confirmed-order");
    await click("Revise instructions");
    await shot("sales-instruction-groups");
    await close();
    await click("Receive customer garment");
    await shot("sales-customer-custody");
    await close();
    await view("Sales", "records");
    await shot("sales-records");
    await view("Sales", "home");
    await click("Scan barcode");
    await shot("sales-scanner-fallback");
    await close();
    const more = [
      ["home", null, "more"],
      ["masters", null, "masters"],
      ["items", null, "items-stock"],
      ["item", "kur-blue-m", "item-detail"],
      ["item-edit", null, "add-item"],
      ["parties", "Customers", "customers-list"],
      ["party", "cus-1", "customer-detail"],
      ["parties", "Suppliers", "suppliers-list"],
      ["party", "sup-1", "supplier-detail"],
      ["parties", "Karigars", "karigars-list"],
      ["party", "worker-1", "karigar-active-work"],
      ["godowns", null, "godowns"],
      ["godown", "Main Godown", "godown-detail"],
      ["settings", null, "business-settings"],
      ["codes", null, "codes-names"],
      ["business", null, "business-details"],
      ["documents", null, "document-settings"],
      ["onboarding", null, "onboarding"],
      ["connections", null, "connections"],
    ];
    for (const [screen, id, name] of more) {
      await view("More", screen, id);
      await shot(name);
    }
    await view("More", "item", "kur-blue-m");
    await click("Edit price");
    await shot("master-price-conflict");
    await close();
    await view("More", "connections");
    await click("Generate pairing code");
    await shot("bridge-app-pairing-code");
    state = await data();
    const code = state.bridge.pairingCode;
    await click("Open desktop code entry");
    await page.setViewportSize({ width: 1280, height: 900 });
    await shot("bridge-pairing");
    await page.getByLabel("Six-digit pairing code", { exact: true }).fill(code);
    await click("Pair Bridge");
    await shot("bridge-printers-queue");
    await click("ERP & Accounting");
    await shot("bridge-erp-connections");
    await click("Connect TallyPrime");
    await shot("bridge-company-selection");
    await click("Continue to Customers");
    await shot("bridge-customer-matching");
    for (const step of ["Suppliers", "Items", "Accounting mappings"]) {
      while (await button("Verify match").count())
        await button("Verify match").first().click();
      await click("Continue to " + step);
      await shot("bridge-" + step.toLowerCase().replaceAll(" ", "-"));
    }
    await click("Connect demo company");
    await shot("bridge-connected-company");
    await click("TallyPrime actions");
    await page
      .getByRole("menuitem", { name: "Connection details", exact: true })
      .click();
    await click("Diagnostics & reconciliation");
    await shot("bridge-reconciliation");
    await close();
    for (const width of [360, 430])
      for (const [module, screen, id, name] of [
        ["Purchase", "home", null, "purchase-home"],
        ["Purchase", "review", null, "purchase-review"],
        ["Production", "home", null, "production-home"],
        ["Production", "receive", "JI-1041", "production-receive"],
        ["Sales", "home", null, "sales-catalogue"],
        ["Sales", "checkout", "SO-1073", "sales-so-checkout"],
        ["More", "items", null, "items-stock"],
        ["More", "codes", null, "codes-names"],
      ]) {
        await view(module, screen, id, width);
        await shot(name);
      }
    for (const width of [360, 430]) {
      await view("Purchase", "review", null, width);
      await button("Edit").last().click();
      await shot("purchase-line-sheet");
      await close();
      await view("Production", "receive", "JI-1041", width);
      await click("Add item");
      await shot("production-output-sheet");
      await close();
      await view("Sales", "home", null, width);
      await click("View Ivory wedding kurta");
      await shot("sales-product-sheet");
      await close();
      await view("Sales", "record", "SI-1046", width);
      await click("Share");
      await page
        .getByRole("checkbox", { name: /SI-1046_tax-invoice.pdf/ })
        .waitFor();
      await shot("sales-share-files");
      await close();
      await view("More", "item", "kur-blue-m", width);
      await click("Edit price");
      await shot("master-price-conflict");
      await close();
    }
    for (const width of [1024, 1440]) {
      await view("Bridge", "printers", null, width);
      await shot("bridge-printers-queue");
    }
    // Empty-cart custom work must confirm without fabricating an Item Master.
    await view("Sales", "home");
    await click("Open cart, 0 items");
    await click("Custom item");
    await page
      .getByLabel("Description / intended result *", { exact: true })
      .fill("Customer-requested festive kurta");
    await click("Add to Sales Order");
    await click("Search / New");
    await page.getByRole("button", { name: /Aarav Mehta.*9876543210/ }).click();
    state = await data();
    const beforeItems = JSON.stringify(state.items),
      beforePrds = state.prds.length;
    await shot("sales-custom-order-checkout");
    await click("Confirm sales order");
    await expect(
      page.getByRole("dialog", {
        name: "Create Production Order?",
        exact: true,
      }),
    ).toBeVisible();
    await shot("sales-production-prompt");
    await click("Yes · create one multi-item PRD");
    state = await data();
    assert.equal(JSON.stringify(state.items), beforeItems);
    assert.equal(state.prds.length, beforePrds + 1);
    checks += 2;
    await shot("sales-created-production-order");
    assert.deepEqual(errors, [], "Runtime errors");
    assert.deepEqual(external, [], "External service requests");
    checks += 2;
    fs.writeFileSync(
      path.join(root, "docs/design-review/browser-results.json"),
      JSON.stringify(
        {
          checks,
          screenshots,
          runtimeErrors: errors,
          externalOrigins: external,
        },
        null,
        2,
      ) + "\n",
    );
    console.log(
      `${checks} functional browser assertions passed; ${screenshots.length} screenshots captured; no runtime errors or external service requests.`,
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
