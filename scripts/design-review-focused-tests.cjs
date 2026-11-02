const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const root = path.join(__dirname, ".."),
  out = path.join(root, "docs/design-review/screenshots"),
  key = "threadflo-design-review-v1";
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
      shots = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const button = (name) => page.getByRole("button", { name, exact: true });
    const click = async (name) => button(name).click();
    async function view(module, screen, id) {
      await page.evaluate(
        (v) =>
          localStorage.setItem(
            "threadflo-design-review-v1-view",
            JSON.stringify(v),
          ),
        { module, screen, id },
      );
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.locator(".rv-root").waitFor();
    }
    async function shot(name) {
      await page.evaluate(() => document.fonts.ready);
      const file = name + "-390.png";
      await page.screenshot({
        path: path.join(out, file),
        style: ".rv-toast{visibility:hidden}",
      });
      shots.push(file);
    }
    const data = () =>
      page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);
    await page.goto("http://127.0.0.1:3105/design-review", {
      waitUntil: "domcontentloaded",
    });
    await page.locator(".rv-root").waitFor();
    await view("Production", "issue-edit", "PRD-101");
    await click("Scan barcode");
    await page
      .getByLabel("Printed barcode or complete business code", { exact: true })
      .fill("NOT-AN-ITEM");
    await click("Find variant");
    await expect(page.getByText(/Code not found\./)).toBeVisible();
    await click("Use labelled demo barcode");
    await expect(
      page.getByRole("dialog", { name: "Add material", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByLabel("Quantity (pcs)", { exact: true }),
    ).toHaveValue("1");
    await shot("production-scan-quantity");
    await page.getByLabel("Quantity (pcs)", { exact: true }).fill("2");
    await click("Use selected item");
    await expect(
      page.getByRole("spinbutton", {
        name: "Material Blue embroidered kurta",
        exact: true,
      }),
    ).toHaveValue("2");
    await view("More", "item-edit");
    await page
      .getByLabel("Item name *", { exact: true })
      .fill("New sage kurta");
    await page.getByLabel("Colour *", { exact: true }).fill("Teal");
    await page.getByLabel("Size *", { exact: true }).fill("XL");
    await click("Save item");
    let state = await data();
    assert.equal(state.items.length, 11);
    assert.equal(state.items.at(-1).cohorts.length, 0);
    assert.equal(state.items.at(-1).barcode, "");
    await shot("saved-zero-stock-item");
    await view("Purchase", "capture");
    await page
      .locator("input[type=file]")
      .first()
      .setInputFiles(path.join(out, "sample-tax-invoice.pdf"));
    await expect(page.getByText("Page 1", { exact: true })).toBeVisible();
    await expect(page.getByText("PDF", { exact: true })).toBeVisible();
    await shot("purchase-pdf-upload");
    await view("Sales", "home");
    await click("Open cart, 0 items");
    await click("Custom item");
    await page
      .getByLabel("Description / intended result *", { exact: true })
      .fill("Made-to-order festive kurta");
    await click("Add to Sales Order");
    await expect(
      page.getByText("Quote pending", { exact: true }).last(),
    ).toBeVisible();
    await shot("sales-quote-pending");
    await click("Search / New");
    await page.getByRole("button", { name: /Aarav Mehta.*9876543210/ }).click();
    state = await data();
    const before = JSON.stringify(state.items),
      prds = state.prds.length;
    await click("Confirm sales order");
    await click("Yes · create one multi-item PRD");
    state = await data();
    assert.equal(JSON.stringify(state.items), before);
    assert.equal(state.prds.length, prds + 1);
    await view("Sales", "checkout", "SO-1073");
    await page.setViewportSize({ width: 390, height: 500 });
    await page.getByLabel("Name *", { exact: true }).focus();
    await expect
      .poll(async () =>
        page
          .locator(".rv-dock")
          .evaluate((el) => Math.round(el.getBoundingClientRect().bottom)),
      )
      .toBeLessThanOrEqual(500);
    await shot("sales-checkout-short-viewport");
    assert.deepEqual(errors, []);
    fs.writeFileSync(
      path.join(root, "docs/design-review/focused-results.json"),
      JSON.stringify(
        { checks: 6, screenshots: shots, runtimeErrors: errors },
        null,
        2,
      ) + "\n",
    );
    console.log(
      "6 focused checks passed: scanner quantity, exact unknown-code fallback, zero-stock master, original PDF upload, quote-pending SO/PRD and short viewport.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
