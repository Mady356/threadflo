// Exercise the actual app with fictional API responses and a blocked external network.
const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const { mkdirSync, readFileSync } = require("node:fs");
const { randomUUID } = require("node:crypto");
const sharp = require("sharp");
const base = process.env.GST_TEST_URL || "http://127.0.0.1:3117";
const output = process.env.GST_TEST_OUTPUT || "/private/tmp/threadflo-gst-browser";
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname)) throw Error("Use an isolated loopback server.");
mkdirSync(output, { recursive: true });

const products = [
  { id: randomUUID(), title: "Cotton dress", code: "KUR-MS-00124", unit: "pcs", available: 3, price: 4500 },
  { id: randomUUID(), title: "Blue kurta", code: "KUR-BL-00216", unit: "pcs", available: 7, price: 2625 },
  { id: randomUUID(), title: "Linen stole", code: "", unit: "pcs", available: 1, price: 3100 },
  { id: randomUUID(), title: "Sample without photo", code: "SAMPLE-09", unit: "pcs", available: 0, price: null },
];
const entity = randomUUID(), location = randomUUID(), visitId = randomUUID();
const actor = { id: "u-owner", email: "qa@example.test", name: "QA Owner", businessId: "bg-main", role: "owner", source: "development" };
const gstin = "27AAACF1234A1Z3";
const profile = {
  id: randomUUID(), hsn: "620442", description: "Woven cotton dress", category: "Dress", form: "finished garment",
  construction: "woven", fibre: "Cotton", rule: "apparel", treatment: "standard", source: "manual", status: "approved",
  evidence: "Reviewed woven cotton construction, finished seams and labels.", reference: "09/2025-Central Tax (Rate)", effectiveFrom: "2025-09-22",
};
const visit = {
  id: visitId, revision: 1, status: "active", createdAt: "2026-10-01T10:00:00Z", updatedAt: "2026-10-01T10:00:00Z", operator: "QA Owner",
  context: { buyingFor: "", age: "", occasion: "", budget: "" }, reactions: {}, requests: [],
  filters: { query: "", category: "", occasion: "", liked: false, maxPrice: "" }, view: "bill", scroll: 0, payments: [],
  document: { id: visitId, form: "si", h: { gst_reviewed: true, supply_mode: "pickup", seller_gstin: gstin, date: "2026-10-01", tax_inclusive: true, company_entity_id: entity, godown: location },
    lines: products.slice(0, 2).map(p => ({ id: randomUUID(), pid: p.id, name: p.title, code: p.code, qty: 1, unit: "pcs", rate: p.price, hsn: profile.hsn, tax_profile: JSON.stringify(profile), handover: "Take now" })),
    history: [], conf: {} },
};

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce", acceptDownloads: true });
    await ctx.addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: base }]);
    await ctx.addInitScript(user => {
      localStorage.setItem("satvaseekr-dev-auth-user", JSON.stringify(user));
      Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
      Object.defineProperty(navigator, "canShare", { configurable: true, value: undefined });
    }, actor);
    const page = await ctx.newPage(), pageErrors = [], manifests = [], writes = [];
    page.setDefaultTimeout(20000);
    page.setDefaultNavigationTimeout(100000);
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(base).origin || url.pathname.startsWith("/api/")) {
        if (route.request().method() === "POST") writes.push(url.pathname);
        return route.fulfill({ status: 503, json: { error: "Fixture blocked an unmocked request" } });
      }
      return route.continue();
    });
    await page.route("**/api/workspace/bootstrap", route => route.fulfill({ json: {
      user: actor, business: { id: actor.businessId, name: "Fixture store" }, activeEntityId: entity,
      entities: [{ id: entity, name: "Fixture branch", gstin }], locations: [{ id: location, company_entity_id: entity, name: "Sales counter" }],
    } }));
    await page.route("**/api/capture/profiles**", route => route.fulfill({ json: { profiles: [] } }));
    await page.route("**/api/colour-inventory?**", route => {
      const url = new URL(route.request().url()), selected = url.searchParams.get("product");
      const p = products.find(product => product.id === selected);
      const rows = products.filter(product => (product.title + product.code).toLowerCase().includes((url.searchParams.get("q") || "").toLowerCase()));
      return route.fulfill({ json: p ? { canonicalProductId: p.id, title: p.title, context: { code: p.code, unit: p.unit, price: { amount: p.price, editable: false } }, available: p.available, purchases: [] }
        : { rows, branch: "Fixture branch", next: null, canCreate: false } });
    });
    await page.route("**/api/products/*/tax-profile", route => route.fulfill({ json: { itemId: products[0].id, category: "Dress", profiles: [profile], canReview: true } }));
    const photos = new Map();
    for (const [index, product] of products.slice(0, 3).entries()) {
      const count = index === 0 ? 2 : 1;
      photos.set(product.id, []);
      for (let photoIndex = 0; photoIndex < count; photoIndex++) {
        const path = `/api/products/${product.id}/passport/legacy-photo/${randomUUID()}`;
        const colour = ["#ad4e68", "#315a83", "#52785b"][index];
        const svg = `<svg width="640" height="800" xmlns="http://www.w3.org/2000/svg"><rect width="640" height="800" fill="#eae7e0"/><path fill="${colour}" d="M218 130L286 98Q320 143 354 98L422 130L507 277L425 326L400 273L441 720H199L240 273L215 326L133 277Z"/><path stroke="#f5d7b4" stroke-width="7" d="M238 672H403M235 653H406M285 104Q318 157 355 104"/><path stroke="#ffffff44" stroke-width="3" d="M307 190V580M331 190V580"/></svg>`;
        const jpeg = await sharp(Buffer.from(svg)).jpeg().toBuffer();
        await page.route(`**${path}`, route => route.fulfill({ contentType: "image/jpeg", body: jpeg }));
        photos.get(product.id).push({ id: path, source: "legacy", role: photoIndex ? "detail" : "overview", main: !photoIndex, thumbnail: path, display: path, original: path });
      }
    }
    await page.route("**/api/share/products", route => {
      const { ids } = route.request().postDataJSON();
      manifests.push(ids);
      return route.fulfill({ json: { products: ids.map(id => {
        const product = products.find(p => p.id === id);
        return { id, name: product.title, code: product.code || null, photos: photos.get(id) || [], retail: product.price, wholesale: product.price && product.price - 300, canQuote: true };
      }) } });
    });
    await page.route("**/api/share/authorize", route => route.fulfill({ json: { ok: true } }));
    await page.route("**/api/sales/catalogue?**", route => route.fulfill({ json: { items: [], total: 0, catalogueSize: 0, next: null } }));
    await page.route("**/api/sales/visits?**", route => route.fulfill({ json: {
      id: visitId, document: visit, company_entity_id: entity, location_id: location, status: "active", revision: 1,
      sale_id: null, total: 0, paid: 0, updated_at: visit.updatedAt, created_at: visit.createdAt,
    } }));

    await page.goto(base + "/purchase/inventory-master");
    await page.getByRole("button", { name: "Select products", exact: true }).click();
    await page.getByRole("button", { name: "Select KUR-MS-00124", exact: true }).click();
    await page.getByRole("textbox", { name: "Search inventory" }).fill("kurta");
    await page.getByRole("button", { name: "Select KUR-BL-00216", exact: true }).click();
    await page.getByRole("textbox", { name: "Search inventory" }).fill("");
    await page.getByLabel("Sort loaded items").selectOption("stock");
    await page.getByRole("button", { name: "Select Linen stole", exact: true }).click();
    await expect(page.getByText("3 selected", { exact: true }).last()).toBeVisible();
    await page.getByRole("button", { name: "Share selected", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "3 files ready" })).toBeVisible();
    assert.deepEqual(manifests[0], products.slice(0, 3).map(p => p.id));
    await page.getByText("Review prepared files", { exact: true }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download 1", exact: true }).click();
    const file = await download;
    assert.match(file.suggestedFilename(), /KUR-MS-00124/);
    const metadata = await sharp(readFileSync(await file.path())).metadata();
    assert.equal(metadata.format, "jpeg");
    assert.equal(metadata.width, 640);
    assert.ok(metadata.height > 800);
    assert.equal(metadata.exif, undefined);

    await page.getByLabel("Selling price").selectOption("retail");
    await expect(page.getByRole("status").filter({ hasText: "3 files ready" })).toBeVisible();
    await page.getByText("Review prepared files", { exact: true }).click();
    await expect(page.getByRole("link", { name: /^Download [1-3]$/ })).toHaveCount(3);
    const exampleReady = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download 1", exact: true }).click();
    await (await exampleReady).saveAs(output + "/labelled-cotton-dress.jpg");
    await page.screenshot({ path: output + "/bulk-sharing-mobile.png" });
    await page.getByLabel("Selling price").selectOption("wholesale");
    await expect(page.getByRole("status").filter({ hasText: "3 files ready" })).toBeVisible();
    await page.getByLabel("Selling price").selectOption("quote");
    for (const [i, input] of (await page.getByPlaceholder("Quote in ₹").all()).entries()) await input.fill(String(4800 + i * 50));
    await expect(page.getByRole("status").filter({ hasText: "3 files ready" })).toBeVisible();
    await page.getByRole("button", { name: "Cotton dress · photo 2", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "4 files ready" })).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByText("Review prepared files", { exact: true }).click();
    await page.screenshot({ path: output + "/bulk-sharing-desktop.png" });
    await page.evaluate(() => {
      Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
      Object.defineProperty(navigator, "share", { configurable: true, value: () => Promise.reject(new DOMException("Cancelled", "AbortError")) });
    });
    // A change forces capability detection to rerun with a prepared native bundle.
    await page.getByLabel("Include business code").uncheck();
    await expect(page.getByRole("status").filter({ hasText: "4 files ready" })).toBeVisible();
    await page.getByRole("button", { name: "Share", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Share selected products" })).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByText("3 selected", { exact: true }).last()).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + "/purchase/inventory-master/" + products[0].id);
    await page.getByText("HSN and GST classification", { exact: true }).click();
    await expect(page.getByText(/620442 · Woven cotton dress/)).toBeVisible();
    await page.getByRole("button", { name: "Review classification" }).click();
    await page.screenshot({ path: output + "/item-tax-classification-mobile.png" });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: output + "/item-tax-classification-desktop.png" });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + "/sales?visit=" + visitId);
    await page.getByRole("button", { name: "Charges and tax", exact: true }).click();
    await page.getByRole("button", { name: /GST details/ }).click();
    await expect(page.getByText(/620442 · 18% GST/)).toBeVisible();
    await expect(page.getByText(/620442 · 5% GST/)).toBeVisible();
    await page.screenshot({ path: output + "/sales-tax-details-mobile.png" });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: output + "/sales-tax-details-desktop.png" });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(writes, [], "Photo sharing makes no price, inventory, or financial writes");
    console.log("PASS mobile/desktop actual app with isolated fixtures: selected subset, sorting, filtering, labels, independent downloads, cancellation, Item Master and Sales GST");
  } finally { await browser.close(); }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
