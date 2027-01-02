// Render the real Sales workspace over an isolated HTTP fixture. Inspect the
// draft the application actually saved, including each physical stock identity.
const assert = require("node:assert/strict");
const { mkdir, writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const { chromium, expect: assertions } = require("@playwright/test");
const {
  initialStore,
  id,
  entity,
  location,
} = require("./fixtures/design-fidelity.cjs");

const expect = assertions.configure({ timeout: 15_000 });
const base = new URL(
  process.env.SCANNER_TEST_BASE ||
    process.env.FINAL_TEST_BASE ||
    "http://127.0.0.1:3198",
);
assert(
  ["localhost", "127.0.0.1"].includes(base.hostname),
  "A local fixture server is required",
);
const out =
  process.env.SCANNER_SALES_OUTPUT || "/private/tmp/threadflo-scanner-sales";
const store = structuredClone(initialStore);
const product = store.products[0];
const itemCode = "FIC-A-01";
const name = "Fictional saree A";
Object.assign(product, {
  title: name,
  business_product_code: itemCode,
  barcode: itemCode,
});
Object.assign(store.itemMasters[0], {
  item_name: name,
  business_item_code: itemCode,
});

const stocks = [
  {
    id: id(9401),
    barcode: "TFP-000184",
    serialized: true,
    quantity: 1,
    status: "in_stock",
  },
  {
    id: id(9402),
    barcode: "TFP-000185",
    serialized: true,
    quantity: 1,
    status: "in_stock",
  },
  {
    id: id(9403),
    barcode: "FICBARA0001",
    serialized: false,
    quantity: 6,
    status: "in_stock",
  },
  {
    id: id(9404),
    barcode: "TFP-000186",
    serialized: true,
    quantity: 1,
    status: "reserved",
  },
].map((row) => ({
  ...row,
  productId: product.id,
  colour: "Navy",
  size: "M",
  revision: 0,
  unit: "pcs",
  retailPreset: 1050,
}));
store.inventoryUnits = stocks.map((row) => ({
  id: row.id,
  product_id: product.id,
  company_entity_id: entity,
  location_id: location,
  sku: itemCode,
  quantity: row.quantity,
  status: row.status,
  barcode: row.barcode,
  selling_price: row.retailPreset,
  metadata: {
    unit: "pcs",
    pieceColour: row.colour,
    pieceSize: row.size,
    ...(row.serialized ? { physicalIdentityVersion: 1 } : {}),
  },
}));
const draftId = id(9450);
let saved,
  loseNextAcknowledgement = false;
const commands = [],
  resolutions = [],
  pageErrors = [];
const selection = () =>
  (saved?.document.document.lines || []).map((line) => ({
    stock: line.stockId,
    barcode: line.stockBarcode,
    qty: Number(line.qty),
    product: line.pid,
  }));
const expectedLine = (stock) => ({
  stock: stock.id,
  barcode: stock.barcode,
  qty: 1,
  product: product.id,
});

async function fixture(route) {
  const request = route.request();
  const url = new URL(request.url());
  const q = url.searchParams;
  if (url.origin !== base.origin) return route.abort();
  if (!url.pathname.startsWith("/api/")) return route.continue();
  const send = (json, status = 200) => route.fulfill({ status, json });
  switch (url.pathname) {
    case "/api/workspace/bootstrap":
      return send({
        user: store.users[0],
        business: store.businessGroup,
        entities: store.companyEntities,
        locations: store.locations,
        activeEntityId: entity,
      });
    case "/api/sales/drafts":
      return send({
        count: 0,
        hasDrafts: false,
        drafts: [],
        retained: [],
        next: null,
      });
    case "/api/capture/profiles":
    case "/api/visual-decomposition/profiles":
      return send({ profiles: [] });
    case "/api/sales/catalogue": {
      const item = {
        product,
        line: {
          name,
          code: itemCode,
          unit: "pcs",
          rate: 1050,
          retailRate: 1050,
          priceKnown: true,
          taxReviewRequired: true,
          hsn: "",
        },
        stock: { here: 8, elsewhere: 0, reserved: 1 },
        variants: [
          { colour: "Navy", size: "M", price: 1050, stock: { [location]: 8 } },
        ],
      };
      return send({
        items: [item],
        total: 1,
        catalogueSize: 1,
        categories: [],
        next: null,
      });
    }
    case "/api/scanner/resolve": {
      assert.equal(q.get("workflow"), "sales");
      assert.equal(q.get("entity"), entity);
      assert.equal(q.get("location"), location);
      const code = q.get("code");
      assert(code, "The resolver receives the code displayed in the scanner");
      resolutions.push(code);
      const canonical = code.toUpperCase();
      if (canonical === "LOOKUP-OFFLINE")
        return send({ error: "Temporary connection failure" }, 503);
      if (canonical === "FIC-A-O1")
        return send({ kind: "suggestion", code: itemCode, name });
      const stock = stocks.find((row) => row.barcode === canonical);
      if (!stock && canonical !== itemCode) return send({ kind: "unknown" });
      return send({
        kind: "match",
        record: {
          kind: stock ? (stock.serialized ? "piece" : "lot") : "product",
          id: stock?.id || product.id,
          productId: product.id,
          code: stock?.barcode || itemCode,
          name,
          itemCode,
          status: stock?.status || "",
          location: stock ? store.locations[0].name : "",
          reason: stock?.status === "reserved" ? "reserved" : "",
        },
      });
    }
    case "/api/sales/pieces": {
      assert.equal(q.get("entity"), entity);
      assert.equal(q.get("location"), location);
      const barcode = q.get("barcode");
      const rows = stocks.filter(
        (row) =>
          row.status === "in_stock" &&
          (!q.get("product") || q.get("product") === row.productId) &&
          (!barcode || barcode.toUpperCase() === row.barcode),
      );
      return send({ pieces: rows, hasMore: false });
    }
    case "/api/sales/visits": {
      if (request.method() === "GET") {
        if (!q.has("id")) return send({ visits: [] });
        return q.get("id") === draftId && saved
          ? send(saved)
          : send({ error: "Visit not found" }, 404);
      }
      const data = request.postDataJSON();
      commands.push(data);
      if (data.id !== draftId || data.action !== "save")
        return send({ error: "Unexpected transaction" }, 422);
      if (saved && data.revision !== saved.revision)
        return send({ error: "Revision conflict" }, 409);
      const timestamp = new Date().toISOString();
      saved = {
        id: data.id,
        document: data.document,
        company_entity_id: entity,
        revision: data.revision + 1,
        status: "active",
        sale_id: null,
        total: 0,
        paid: 0,
        fulfilled: false,
        returned: 0,
        updated_at: timestamp,
        created_at: saved?.created_at || timestamp,
        events: [
          ...(saved?.events || []),
          { id: data.eventId, kind: "save", created_at: timestamp },
        ],
      };
      if (loseNextAcknowledgement) {
        loseNextAcknowledgement = false;
        return route.abort("connectionreset");
      }
      return send(saved);
    }
    default:
      return send({ error: "Outside the scanner fixture" }, 404);
  }
}

async function main() {
  await mkdir(out, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
      reducedMotion: "reduce",
    });
    await context.addCookies([
      { name: "satvaseekr_dev_auth", value: "1", url: base.origin },
    ]);
    await context.addInitScript(
      ({ store }) => {
        localStorage.setItem(
          "satvaseekr_os_local_data_v1",
          JSON.stringify(store),
        );
        localStorage.setItem(
          "satvaseekr-dev-auth-user",
          JSON.stringify({
            id: "u-owner",
            businessId: store.businessGroup.id,
            source: "development",
            role: "owner",
            email: "scanner-fixture@example.invalid",
            name: "Scanner fixture",
          }),
        );
      },
      { store },
    );
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.route("**/*", fixture);
    await page.goto(new URL("/sales?visit=" + draftId, base).href);
    const enter = page.getByRole("button", {
      name: "Scan sales item",
      exact: true,
    });
    await enter.click();
    const scanner = page.getByRole("dialog", {
      name: "Scan for Sales",
      exact: true,
    });
    const field = scanner.getByRole("textbox", { name: "Label or item code" });
    const action = (title) =>
      scanner.getByRole("button", { name: title, exact: true });
    const add = action("Add to sale");
    async function find(value) {
      await field.fill(value);
      await action("Find").click();
    }
    async function capture(file) {
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        "Scanner fits viewport",
      );
      await page.screenshot({
        path: join(out, file + ".png"),
        animations: "disabled",
      });
    }
    await expect(field).toBeVisible();
    await expect(scanner.getByRole("heading", { level: 1 })).toHaveCSS("font-size", "18px");
    assert(
      Number.parseFloat(
        await field.evaluate((input) => getComputedStyle(input).fontSize),
      ) >= 16,
    );
    await find("FIC-A-O1");
    await expect(scanner).toContainText("Did you mean");
    await expect(scanner).toContainText(itemCode);
    await expect(field).toHaveValue("FIC-A-O1");
    assert.deepEqual(selection(), []);
    const reads = resolutions.length;
    await action("Use code").click();
    await expect.poll(() => resolutions.slice(reads)).toContain(itemCode);
    await expect(scanner).toContainText(name);
    assert.deepEqual(selection(), []);
    await capture("sales-suggestion-resolved-375");

    await find("UNKNOWN-001");
    await expect(scanner).toContainText(/not found|unknown code/i);
    await expect(field).toHaveValue("UNKNOWN-001");
    await capture("sales-unknown-375");
    await action("Scan again").click();
    await expect(action("Scan again")).toHaveCount(0);
    await expect(field).toHaveValue("");
    assert.deepEqual(selection(), []);
    await find("LOOKUP-OFFLINE");
    await expect(scanner).toContainText(
      /could not check|couldn’t check|couldn't check/i,
    );
    await expect(field).toHaveValue("LOOKUP-OFFLINE");
    await find(stocks[3].barcode);
    await expect(scanner).toContainText(/reserved/i);
    await expect(add).toHaveCount(0);
    assert.deepEqual(selection(), []);

    await page.setViewportSize({ width: 390, height: 844 });
    await find(stocks[0].barcode.toLowerCase());
    await expect(scanner).toContainText(stocks[0].barcode);
    await expect(scanner).toContainText(name);
    await expect(add).toBeEnabled();
    assert.deepEqual(selection(), []);
    await capture("sales-piece-match-390");
    // Two activations occur in the same turn before React can disable the control.
    await add.evaluate((button) => {
      button.click();
      button.click();
    });
    await expect.poll(selection).toEqual([expectedLine(stocks[0])]);
    await expect(scanner).toContainText(/added/i);
    await find(stocks[0].barcode);
    await expect(scanner).toContainText(/already in (?:this |the )?sale/i);
    await expect(add).toHaveCount(0);
    assert.deepEqual(selection(), [expectedLine(stocks[0])]);

    await find(stocks[2].barcode);
    await expect(scanner).toContainText(/stock lot/i);
    await expect(scanner).toContainText(name);
    const chooseStock = scanner.getByRole("button", {
      name: /^(select|choose).*?(piece|stock)/i,
    });
    await chooseStock.click();
    await expect(
      scanner.getByRole("heading", { name: "Choose a piece" }),
    ).toBeVisible();
    await capture("sales-stock-selection-390");
    await action("Back to label").click();
    await chooseStock.click();
    const exactStock = page.getByText(stocks[1].barcode, { exact: true });
    const selectSecond = page
      .getByRole("button", { name: new RegExp(stocks[1].barcode) })
      .or(
        exactStock
          .locator("xpath=ancestor::*[.//button][1]")
          .getByRole("button", { name: "Select this piece", exact: true }),
      );
    await selectSecond.click();
    await expect(add).toBeEnabled();
    await expect(scanner).toContainText(stocks[1].barcode);
    assert.deepEqual(selection(), [expectedLine(stocks[0])]);
    await capture("sales-selected-piece-390");
    loseNextAcknowledgement = true;
    const beforeLostResponse = commands.length;
    await add.click();
    await expect(
      scanner.getByRole("heading", { name: "Check saved draft" }),
    ).toBeVisible();
    await action("Check saved result").click();
    await expect(
      scanner.getByRole("heading", { name: "Added", exact: true }),
    ).toBeVisible();
    assert.equal(
      commands.length,
      beforeLostResponse + 1,
      "Saved packet was reconciled without a second write",
    );
    const expected = [expectedLine(stocks[0]), expectedLine(stocks[1])];
    await expect.poll(selection).toEqual(expected);
    assert(
      commands.every((command) => command.action === "save"),
      "Sales scanning only saves a draft",
    );

    await action("View sale").click();
    await expect(
      scanner.getByRole("heading", { name: "Current sale" }),
    ).toBeVisible();
    await expect(scanner).toContainText(stocks[1].barcode);
    await capture("sales-saved-destination-390");
    await action("Scan another item").click();
    await expect(field).toBeVisible();
    await page.reload();
    const cart = page.getByRole("button", { name: /2 pcs · View cart/ });
    await cart.click();
    await expect(
      page.getByRole("dialog", { name: "Cart", exact: true }),
    ).toContainText(name);
    assert.deepEqual(selection(), expected);
    assert.deepEqual(pageErrors, []);
    await writeFile(
      join(out, "sales-scanner-results.json"),
      JSON.stringify(
        {
          status: "PASS",
          fixture: "intercepted local HTTP",
          stock: selection(),
          resolutions,
          writes: commands.map((c) => c.action),
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS Sales scanner recognition, recovery, explicit stock selection, duplicate protection and saved draft",
      out,
    );
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
