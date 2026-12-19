/* A synthetic cap seller's full day on the merchant candidate, through the signed-in mobile UI.
 * Real GoTrue, Mailpit, PostgREST and Chromium on a disposable local Supabase. No connected apps.
 *
 *   node --import tsx scripts/integration/palitu-merchant-day.cjs <local-status.json> <evidence-directory>
 *
 * Start the app on 127.0.0.1:3271 first (scripts/integration/real-auth-server.mjs). Every business,
 * person, supplier and product here is fictional. Each run registers a new merchant.
 *
 * Each step records whether it went through the visible UI ("ui") or through the HTTP endpoint that the
 * corresponding screen calls ("form-endpoint"), so the walkthrough never overstates UI coverage.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { resolve } = require("node:path");
const { randomUUID } = require("node:crypto");
const { createClient } = require("@supabase/supabase-js");
const { chromium } = require("playwright");

const raw = require(resolve(process.argv[2]));
const output = resolve(process.argv[3] || "palitu-merchant-day-evidence");
const base = process.env.THREADFLO_MERCHANT_ACCEPTANCE_ORIGIN || "http://127.0.0.1:3271";
const mail = raw.MAILPIT_URL || raw.INBUCKET_URL;
for (const url of [raw.API_URL, raw.DB_URL, mail, base]) assert.equal(new URL(url).hostname, "127.0.0.1", "loopback only");
const admin = createClient(raw.API_URL, raw.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const must = r => { if (r.error) throw new Error(r.error.message); return r.data; };

// ---------------------------------------------------------------- the fictional day, calculated by hand
const DAY = {
  supplier: { name: "Synthetic Headwear Mill", gstin: "03AABCS1234M1Z2", state: "03", city: "Ludhiana" },
  design: { name: "Trail Cap", code: "CAP-TRAIL", article: "SHM-TC", price: 499 },
  colourways: [{ colour: "Olive", code: "CAP-TRAIL-OLV" }, { colour: "Rust", code: "CAP-TRAIL-RST" }],
  received: { Olive: 10, Rust: 6 }, // purchase SHM-0001 at ₹200 + 5% GST
  sold: { Olive: 3 },               // one sale of three Olive caps at ₹499, cash
  returned: { Olive: 1 },           // one Olive cap returned sellable, back to stock
};
const EXPECTED = {
  onHand: { Olive: 10 - 3 + 1, Rust: 6 },             // 8 and 6
  onHandTotal: 14,
  soldUnits: 3, returnedUnits: 1, netUnits: 2,
  saleValue: 3 * 499, returnValue: 499, netValue: 3 * 499 - 499, // ₹1,497 billed, ₹499 refunded, ₹998 net
  purchaseValue: 16 * 200 * 1.05,                       // ₹3,360 incl. GST
  exportRows: 3,                                        // one design and two colourways; the export carries no stock
};
DAY.repricedTo = 549; // the catalogue price changes between the sale and the return; the refund must stay ₹499
// A colourway with its own price wins over its design's default; one without falls back to the design.
const RIDGE = {
  design: { name: "Ridge Cap", code: "CAP-RIDGE", article: "SHM-RC", price: 599 },
  colourways: [{ colour: "Sand", code: "CAP-RIDGE-SND", price: 649 }, { colour: "Slate", code: "CAP-RIDGE-SLT", price: null }],
  received: { Sand: 2, Slate: 2 },
};
// A design without colourways keeps the piece-by-piece barcode workflow.
const BEANIE = { design: { name: "Field Beanie", code: "BNE-FIELD", article: "SHM-FB", price: 349 }, received: { Charcoal: 2 } };
const PHASE = process.env.MERCHANT_DAY_PHASE || "day"; // day | audit | legacy (see docs/release/merchant-day/README.md)

let current = null;
const results = { started: new Date().toISOString(), base, expected: EXPECTED, steps: [], findings: [] };
async function save() { await fs.writeFile(resolve(output, "results.json"), JSON.stringify(results, null, 2) + "\n"); }
async function step(name, via, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    results.steps.push({ name, via, ok: true, ms: Date.now() - started, ...(detail === undefined ? {} : { detail }) });
    console.log("PASS " + name + " [" + via + "]");
    await save();
    return detail;
  } catch (error) {
    results.steps.push({ name, via, ok: false, ms: Date.now() - started, error: error.message.split("Call log:")[0].trim() });
    await current?.page.screenshot({ path: resolve(output, "failed-step.png") }).catch(() => {});
    console.log("FAIL " + name + "\n" + (await current?.page.locator("body").innerText().catch(() => "") || "").slice(0, 1500));
    await save();
    throw error;
  }
}
function finding(id, summary, detail) {
  results.findings.push({ id, summary, ...detail });
  console.log("FINDING " + id + ": " + summary);
}

async function mailLink(email, subject) {
  for (let i = 0; i < 60; i++) {
    const messages = await (await fetch(mail + "/api/v1/messages")).json();
    const m = messages.messages.find(row => subject.test(row.Subject) && row.To.some(to => to.Address === email));
    if (m) {
      const d = await (await fetch(mail + "/api/v1/message/" + m.ID)).json();
      const t = d.Text?.match(/https?:\/\/[^\s<>)]+/)?.[0] || d.HTML?.match(/href="(https?:\/\/[^"]+)"/)?.[1];
      return new URL(t.replaceAll("&amp;", "&")).toString();
    }
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error("Mailpit did not receive " + subject);
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const errors = new Set();
  async function session() {
    // A merchant phone in India. The Sales draft dates invoices by the device clock (lib/threadflo/data.ts),
    // so a UTC browser between 00:00 and 05:30 IST dates the invoice a day early. Override to test other devices.
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true, timezoneId: process.env.THREADFLO_BROWSER_TZ || "Asia/Kolkata" });
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      return url.hostname === "127.0.0.1" || /^(data|blob):$/.test(url.protocol) ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(Number(process.env.MERCHANT_DAY_TIMEOUT_MS || 60_000));
    page.on("pageerror", e => errors.add(e.message));
    return { context, page, request: context.request };
  }
  const shot = (page, name) => page.screenshot({ path: resolve(output, name + ".png") });
  const json = async r => { const d = await r.json(); if (!r.ok()) throw new Error(r.status() + " " + (d.error || JSON.stringify(d))); return d; };
  let s = await session();
  current = s;
  // A fresh fictional GSTIN per run: reviewed invoice numbers are sequenced per GSTIN and fiscal year.
  const letters = () => Array.from({ length: 5 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join("");
  const owner = PHASE === "day"
    ? { gstin: "03" + letters() + String(1000 + Math.floor(Math.random() * 9000)) + "A1Z5", email: "palitu-day-" + randomUUID().slice(0, 8) + "@threadflo.test", password: "Local-" + randomUUID() + "!" }
    : JSON.parse(await fs.readFile(resolve(process.env.MERCHANT_DAY_OWNER || "owner.private.json"), "utf8"));
  const surfaces = {};
  const trail = {}, beanie = {};
  const colourwayTitle = (design, colour) => design.name + " " + colour;
  const label = v => String(v || "").trim().toLowerCase().replace(/\s+/g, " ");
  const sellableUnit = u => u.status === "in_stock" && !u.metadata?.reservation && !u.metadata?.productionJob;

  // ---------------------------------------------------------------- database helpers (ground truth, never a UI shortcut)
  async function familyOf(code) {
    const rows = must(await admin.from("products").select("id,title,parent_product_id,metadata,sku,internal_code").eq("business_group_id", owner.group));
    const design = rows.find(r => !r.parent_product_id && [r.metadata?.business_product_code, r.sku, r.internal_code].includes(code));
    assert(design, "design " + code);
    const children = rows.filter(r => r.parent_product_id === design.id);
    return {
      design: design.id, title: design.title,
      colourways: Object.fromEntries(children.map(r => [r.metadata.colour, r.id])),
      prices: Object.fromEntries(children.map(r => [r.metadata.colour, r.metadata.gst_inclusive_retail_rate ?? null])),
    };
  }
  /** Sellable units per colourway by identity: rows owned by the colourway, plus any still on the design under its colour label. */
  async function ledger(family) {
    const ids = [family.design, ...Object.values(family.colourways)];
    const units = must(await admin.from("inventory_units").select("id,product_id,quantity,status,metadata,barcode").in("product_id", ids));
    const byColour = {};
    let unassigned = 0;
    for (const [colour, id] of Object.entries(family.colourways)) byColour[colour] = { owned: 0, onDesign: 0, ledger: 0 };
    for (const u of units.filter(sellableUnit)) {
      const q = Number(u.quantity);
      const owner = Object.entries(family.colourways).find(([, id]) => id === u.product_id)?.[0];
      const labelled = Object.keys(family.colourways).find(c => label(c) === label(u.metadata?.pieceColour));
      if (owner) byColour[owner].owned += q;
      else if (labelled) byColour[labelled].onDesign += q;
      else unassigned += q;
      if (owner || labelled) byColour[owner || labelled].ledger += q;
    }
    return { byColour, unassigned, total: Object.values(byColour).reduce((n, c) => n + c.ledger, 0) + unassigned,
      review: units.filter(u => u.metadata?.colourwayReview).length };
  }
  async function movements(family) {
    const out = {};
    for (const [colour, id] of Object.entries(family.colourways)) {
      const rows = must(await admin.from("inventory_movements").select("movement_type,quantity,related_entity_type").eq("product_id", id));
      out[colour] = { inward: 0, sale: 0, return: 0, adjustment: 0 };
      for (const r of rows) if (r.movement_type in out[colour]) out[colour][r.movement_type] += Math.abs(Number(r.quantity));
    }
    return out;
  }
  async function saleMoney(invoice) {
    const sale = must(await admin.from("sale_entries").select("id,total").eq("business_group_id", owner.group).eq("invoice_number", invoice).single());
    const lines = must(await admin.from("sale_line_items").select("selling_price,quantity").eq("sale_entry_id", sale.id));
    const returns = must(await admin.from("sales_returns").select("refund_amount").eq("business_group_id", owner.group).eq("sale_id", sale.id));
    const refund = returns.reduce((n, r) => n + Number(r.refund_amount), 0);
    return { sale: Number(sale.total), lineRate: Number(lines[0].selling_price), refund, net: Number(sale.total) - refund };
  }
  async function setCataloguePrice(id, price) {
    const row = must(await admin.from("products").select("metadata").eq("id", id).single());
    must(await admin.from("products").update({ metadata: { ...row.metadata, gst_inclusive_retail_rate: price } }).eq("id", id));
  }
  async function approveTax(ids) {
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    for (const id of ids) await json(await s.request.post(base + "/api/products/" + id + "/tax-profile", { data: {
      id: randomUUID(), effectiveFrom: date, status: "approved", hsn: "65050090", category: "Caps", description: "Synthetic knitted cap",
      form: "accessory", construction: "knitted", fibre: "cotton", rule: "fixed", treatment: "standard", rate: 5,
      source: "manual", reference: "Synthetic fixture", evidence: "Synthetic merchant-day fixture; not a tax determination.",
    } }));
  }

  // ---------------------------------------------------------------- UI helpers
  async function importCsv(kind, name, csv, rows, noun) {
    const { page } = s;
    // The branch scope hydrates after the first paint; retry the file choice if the picker was replaced meanwhile.
    for (let attempt = 0; ; attempt++) {
      await page.goto(base + "/more/import-export");
      await page.waitForLoadState("networkidle");
      const list = page.getByLabel("Import list");
      await page.getByLabel("Choose CSV file").waitFor();
      for (let i = 0; i < 20 && await list.inputValue() !== kind; i++) { await list.selectOption(kind); await page.waitForTimeout(250); }
      assert.equal(await list.inputValue(), kind);
      await page.getByLabel("Choose CSV file").setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(csv) });
      if (await page.getByText("Review before confirming").waitFor({ timeout: 15000 }).then(() => true, () => attempt >= 2 && Promise.reject(new Error("import review did not open")))) break;
    }
    const review = (await page.locator(".tf-import-rows").innerText()).split("\n").filter(Boolean);
    await page.getByRole("button", { name: new RegExp("Confirm " + rows + " rows?") }).click();
    await page.getByText(new RegExp(rows + " " + noun + "s? imported")).waitFor();
    await page.getByRole("button", { name: "Done", exact: true }).click();
    return review;
  }
  /** Purchase → New purchase → Enter manually, one saved design, colours split in the Add colour sheet. */
  async function purchase(invoice, design, received, rate, reviewShot, recordedShot) {
    const { page } = s;
    const failures = [];
    const watch = async r => {
      if (r.url().includes("/api/") && r.status() >= 400) failures.push(r.status() + " " + new URL(r.url()).pathname + " " + (await r.text().catch(() => "")).slice(0, 160));
    };
    page.on("response", watch);
    try {
      const total = typeof received === "number" ? received : Object.values(received).reduce((a, b) => a + b, 0);
      await page.goto(base + "/purchase");
      await page.getByRole("button", { name: "New purchase" }).click();
      await page.getByRole("button", { name: "Enter manually" }).click();
      await page.getByLabel("Invoice number").fill(invoice);
      await page.getByText("Search or add supplier").click();
      await page.getByText(DAY.supplier.name).click();
      await page.getByRole("button", { name: "Use selected supplier" }).click();
      await page.getByText("Add invoice item").click();
      await page.getByText(design.code + " · Saved variant").click();
      const identity = page.waitForResponse(r => new URL(r.url()).pathname === "/api/purchase-invoices/identity");
      await page.getByRole("button", { name: "Use selected item" }).click();
      if ((await identity).status() === 409) {
        await page.getByText("Could not verify invoice designs").first().waitFor();
        await shot(page, "03-purchase-blocked");
        finding("D2", "A manual purchase cannot use a saved item: the selection drops the supplier article and exact matching rejects it",
          { screen: "Purchase → New purchase → Enter manually → Add invoice item", responses: failures.slice(0, 3) });
        throw new Error("Could not verify invoice designs after choosing the saved design");
      }
      await page.getByText(/^1 pcs · ₹[\d,]+\/pc$/).first().click();
      await page.getByLabel("Quantity · pcs").fill(String(total));
      await page.getByLabel("Rate · ₹/pcs").fill(String(rate));
      await page.getByLabel("HSN").fill("65050090");
      await page.getByLabel("GST rate").fill("5");
      if (typeof received !== "number") for (const [colour, quantity] of Object.entries(received)) {
        await page.getByText("Add colour", { exact: true }).first().click();
        const sheet = page.getByRole("dialog", { name: /Add colour/ });
        await sheet.getByLabel("New colour").fill(colour);
        await sheet.getByLabel("Variant 1 quantity", { exact: true }).fill(String(quantity));
        await sheet.getByRole("button", { name: "Add colour" }).click();
        await sheet.waitFor({ state: "hidden" });
      }
      await page.getByRole("button", { name: "Apply item details" }).click();
      await page.getByText("Received items").click();
      await page.getByRole("button", { name: "Done", exact: true }).click();
      await page.getByText("Invoice and delivery details").click();
      await page.getByRole("button", { name: "Edit invoice details" }).click();
      await page.getByLabel("Buyer GSTIN").fill(owner.gstin);
      await page.getByRole("button", { name: "Done", exact: true }).click();
      if (reviewShot) await shot(page, reviewShot);
      await page.getByRole("button", { name: "Review purchase entry" }).click();
      await page.getByRole("button", { name: "Confirm purchase" }).click();
      await page.getByText(/recorded|received|saved/i).first().waitFor();
      if (recordedShot) await shot(page, recordedShot);
      return { failures };
    } finally {
      page.off("response", watch);
    }
  }
  const cardFor = (page, title) => page.locator("article.wf-catalogue-card").filter({ has: page.locator("button.wf-product-name", { hasText: new RegExp("^" + title + "$") }) });
  /** Starts a fresh retail sale so a price check never inherits an earlier cart. */
  async function freshSale() {
    const { page } = s;
    await page.goto(base + "/sales/record-sale?visit=" + randomUUID());
    await page.locator("article.wf-catalogue-card").first().waitFor();
  }
  /** Adds the colourway from its own card, goes to checkout and selects its exact stock. */
  async function toCheckout(title, quantity) {
    const { page } = s;
    await freshSale();
    const card = cardFor(page, title);
    for (let i = 0; i < quantity; i++) {
      await card.getByRole("button", { name: "Add " + title, exact: true }).click();
      await card.getByLabel("Selected " + title).filter({ hasText: String(i + 1) }).waitFor();
    }
    await page.getByRole("button", { name: /pcs · View cart/ }).click();
    await page.getByRole("button", { name: "Continue to invoice checkout" }).click();
    await page.getByRole("button", { name: "Review invoice" }).waitFor();
    await page.waitForLoadState("networkidle");
    for (let i = 0; i < quantity; i++) {
      const select = page.getByText(/Select exact (piece|lot|stock)/).first();
      if (!await select.isVisible().catch(() => false)) break;
      await select.click();
      const row = page.locator("button.retail-row:not([disabled])").first();
      await row.waitFor();
      await row.click();
      await page.waitForTimeout(400);
    }
  }
  async function checkoutPrice(title, shotName) {
    const { page } = s;
    await toCheckout(title, 1);
    const text = await page.locator("body").innerText();
    if (shotName) await shot(page, shotName);
    assert(!/Set invoice price|Price pending/.test(text), title + ": checkout asks for a price: " + text.slice(0, 400));
    assert(!/Select exact (piece|lot|stock)/.test(text), title + ": exact stock was not selected");
    const rate = Number(text.match(new RegExp(title + "\\n[^\\n]*1 × ₹([\\d,]+)"))?.[1]?.replace(/,/g, ""));
    // Leave nothing behind: discard the unissued draft so no stock stays held by a price check.
    const discard = page.getByRole("button", { name: "Discard draft" });
    if (await discard.isVisible().catch(() => false)) {
      await discard.click();
      await page.getByRole("button", { name: "Discard this draft" }).click();
    }
    return rate;
  }
  async function sellColourway(title, quantity, price, checkoutShot, reviewShot, issuedShot) {
    const { page } = s;
    await toCheckout(title, quantity);
    if (checkoutShot) await shot(page, checkoutShot);
    const before = await page.locator("body").innerText();
    assert(!/Set invoice price|Price pending/.test(before), "checkout must carry the configured price without retyping");
    await page.getByRole("button", { name: "Cash", exact: true }).click();
    await page.getByText("₹" + (quantity * price).toLocaleString("en-IN")).first().waitFor();
    await page.getByRole("button", { name: "Review invoice" }).click();
    if (reviewShot) await shot(page, reviewShot);
    await page.getByRole("button", { name: "Finalize invoice" }).click();
    await page.getByText(/Invoice (issued|finalized|saved)|Sale complete|issued/i).first().waitFor();
    if (issuedShot) await shot(page, issuedShot);
    const latest = must(await admin.from("sale_entries").select("invoice_number,total").eq("business_group_id", owner.group).order("created_at", { ascending: false }).limit(1).single());
    assert.equal(Number(latest.total), quantity * price);
    return { invoice: latest.invoice_number, total: Number(latest.total) };
  }
  async function sellScanned(barcode, price, checkoutShot) {
    const { page } = s;
    await freshSale();
    await page.getByRole("button", { name: "Scan sales item" }).click();
    await page.getByLabel("Label or item code").fill(barcode);
    await page.getByRole("button", { name: "Find", exact: true }).click();
    await page.getByText(/Piece found/i).first().waitFor();
    // Leave the code field before tapping Add, as a thumb on a phone does; the scanner ignores taps while typing.
    await page.getByLabel("Label or item code").blur();
    await page.getByRole("button", { name: /Add to sale/ }).click();
    await page.getByText(/Added to sale/i).first().waitFor();
    await page.getByRole("button", { name: "View sale" }).click();
    await page.getByRole("button", { name: "Continue to sale" }).click();
    await page.getByRole("button", { name: /pcs? · View cart/ }).click();
    await page.getByRole("button", { name: "Continue to invoice checkout" }).click();
    if (checkoutShot) await shot(page, checkoutShot);
    assert(!/Set invoice price|Price pending/.test(await page.locator("body").innerText()));
    await page.getByRole("button", { name: "Cash", exact: true }).click();
    await page.getByText("₹" + price.toLocaleString("en-IN")).first().waitFor();
    await page.getByRole("button", { name: "Review invoice" }).click();
    await page.getByRole("button", { name: "Finalize invoice" }).click();
    await page.getByText(/Invoice (issued|finalized|saved)|Sale complete|issued/i).first().waitFor();
    const latest = must(await admin.from("sale_entries").select("invoice_number,total").eq("business_group_id", owner.group).order("created_at", { ascending: false }).limit(1).single());
    return { invoice: latest.invoice_number, total: Number(latest.total) };
  }
  async function returnOne(invoiceTotal, title, soldAt, reviewShot, recordedShot) {
    const { page } = s;
    await page.goto(base + "/sales/sales-returns");
    await page.getByText(new RegExp("· ₹" + invoiceTotal.toLocaleString("en-IN"))).first().click();
    await page.getByText("Items on invoice").waitFor();
    // A barcoded piece is picked by its label; a quantity row is returned by count (one by default).
    const piece = page.getByRole("button", { name: new RegExp(title + ".*sold ₹" + soldAt.toLocaleString("en-IN")) }).first();
    if (await piece.isVisible().catch(() => false)) {
      await piece.click();
      await page.getByRole("button", { name: "Add selected items" }).click();
    } else {
      const item = page.getByText(new RegExp("sold · ₹" + soldAt.toLocaleString("en-IN") + " each")).first();
      await item.waitFor();
      await page.getByText("+ Add to return").first().click();
      await page.getByText(/1 piece/).first().waitFor();
    }
    await page.getByRole("button", { name: "Saleable", exact: true }).click();
    await page.getByRole("button", { name: /Settlement/ }).click();
    let sheet = page.getByRole("dialog").last();
    await sheet.getByRole("button", { name: /^Refund/ }).first().waitFor();
    if (await sheet.getByRole("button", { name: /Refund now/ }).isVisible().catch(() => false)) {
      await sheet.getByRole("button", { name: /Refund now/ }).click();
      await sheet.getByRole("button", { name: "Use settlement" }).click();
      sheet = page.getByRole("dialog").last();
      await sheet.getByRole("button", { name: /^Cash/ }).click();
      await sheet.getByRole("button", { name: "Use payment" }).click();
    } else {
      await sheet.getByRole("button", { name: /^Refund/ }).first().click();
      await page.getByRole("button", { name: /Payment/ }).click();
      await page.getByRole("dialog").last().getByRole("button", { name: /^Cash/ }).click();
      const use = page.getByRole("button", { name: "Use payment" });
      if (await use.isVisible().catch(() => false)) await use.click();
    }
    await page.getByRole("button", { name: "Review return" }).click();
    const review = await page.locator("body").innerText();
    assert.match(review, new RegExp("₹" + soldAt.toLocaleString("en-IN")), "refund at the original sale price");
    if (reviewShot) await shot(page, reviewShot);
    await page.getByRole("button", { name: "Confirm return" }).click();
    await page.getByRole("button", { name: "Confirm return" }).waitFor({ state: "detached" });
    await page.getByText(/Return (recorded|confirmed|saved)|Sales return · SR\//i).first().waitFor();
    if (recordedShot) await shot(page, recordedShot);
  }
  async function signOut() {
    await step("sign out from More", "ui", async () => {
      const { page, request } = s;
      await page.goto(base + "/more");
      await page.getByRole("button", { name: "Account and administration" }).click();
      await page.getByText("Log out", { exact: true }).click();
      await page.waitForURL(u => u.pathname === "/login");
      assert.equal((await request.get(base + "/api/auth/me")).status(), 401);
    });
  }
  async function signIn() {
    await s.context.close();
    s = await session();
    current = s;
    await step("sign in on a fresh browser", "ui", async () => {
      const { page } = s;
      await page.goto(base + "/login");
      await page.locator("input[type=email]").fill(owner.email);
      await page.locator("input[autocomplete=current-password]").fill(owner.password);
      await page.getByRole("button", { name: "Log in", exact: true }).click();
      await page.waitForURL(u => u.pathname !== "/login");
    });
  }

  /**
   * Reads one design family on every surface staff use and compares each with the identity ledger.
   * Fails when a colourway card says "Out of stock" while its ledger has sellable units: that disagreement
   * once survived a 20-step passing run.
   */
  async function audit(family, expected, prefix) {
    const { page } = s;
    const l = await ledger(family);
    const colours = Object.keys(family.colourways).sort();
    const seen = { ledger: Object.fromEntries(colours.map(c => [c, l.byColour[c].ledger])), cards: {}, cardDetail: {}, designDetail: null, items: {}, itemsTotal: null };
    const problems = [];
    await freshSale();
    for (const colour of colours) {
      const title = family.title + " " + colour;
      const card = cardFor(page, title);
      await card.waitFor();
      const text = await card.innerText();
      seen.cards[colour] = (await card.getAttribute("data-stock-state")) + (/Out of stock/.test(text) ? " · Out of stock" : "");
      if (/Out of stock/.test(text) && l.byColour[colour].ledger > 0)
        problems.push(`${title}: the colourway card says "Out of stock" while its ledger has ${l.byColour[colour].ledger} sellable units`);
    }
    await shot(page, prefix + "-sales-colourway-cards");
    for (const colour of colours) {
      const title = family.title + " " + colour;
      await cardFor(page, title).locator("button.wf-product-name").click();
      const status = page.locator(".sales-v2-product-variants small");
      await status.waitFor();
      const m = (await status.innerText()).match(/(\d+) \S+ available/);
      seen.cardDetail[colour] = m ? Number(m[1]) : (await status.innerText());
      await page.getByRole("button", { name: "Back to Sell" }).click();
    }
    await cardFor(page, family.title).locator("button.wf-product-name").click();
    const breakdown = page.getByTestId("design-colourway-stock");
    if (await breakdown.waitFor({ timeout: 8000 }).then(() => true, () => false)) {
      const text = await breakdown.innerText();
      seen.designDetail = Object.fromEntries(colours.map(c => [c, Number(text.match(new RegExp(c + " (\\d+)"))?.[1])]));
      seen.designDetail.total = Number(text.match(/(\d+) \S+ total/)?.[1]);
    } else seen.designDetail = (await page.locator(".sales-v2-product-variants").innerText().catch(() => "")).replace(/\n/g, " · ");
    await shot(page, prefix + "-sales-design-detail");
    await page.getByRole("button", { name: "Back to Sell" }).click();

    await page.goto(base + "/inventory/stock");
    await page.getByText(family.title, { exact: true }).first().click();
    await page.getByText("Stock & movements").click();
    await page.getByText("By variant").waitFor();
    await page.waitForTimeout(500);
    const text = await page.locator("body").innerText();
    for (const colour of colours) {
      const m = text.match(new RegExp(colour + "\\n[^\\n]*\\n(\\d+) pcs"));
      seen.items[colour] = m ? Number(m[1]) : null;
    }
    const total = page.getByTestId("design-stock-total");
    seen.itemsTotal = await total.count() ? Number((await total.innerText()).match(/(\d+)/)?.[1]) : null;
    seen.itemsUnassigned = await page.getByTestId("design-unassigned-stock").count() ? (await page.getByTestId("design-unassigned-stock").innerText()).replace(/\n/g, " · ") : null;
    await shot(page, prefix + "-items-by-variant");

    const want = { ...expected };
    const sum = Object.values(want).reduce((a, b) => a + b, 0);
    const sorted = o => JSON.stringify(Object.fromEntries(Object.entries(o || {}).sort(([a], [b]) => a.localeCompare(b))));
    const same = (name, got) => { if (sorted(got) !== sorted(want)) problems.push(`${name} shows ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
    same("ledger", seen.ledger);
    same("Sales colourway detail", seen.cardDetail);
    same("Items by variant", seen.items);
    if (typeof seen.designDetail !== "object" || seen.designDetail === null) problems.push("Sales design detail shows no per-colourway breakdown: " + seen.designDetail);
    else {
      const { total: designTotal, ...byColour } = seen.designDetail;
      same("Sales design detail", byColour);
      if (designTotal !== sum) problems.push(`Sales design detail total ${designTotal}, expected ${sum}`);
    }
    if (seen.itemsTotal !== sum) problems.push(`Items design total ${seen.itemsTotal}, expected ${sum}`);
    if (l.unassigned) problems.push(`${l.unassigned} sellable units on the design match no colourway (marked for review: ${l.review})`);
    seen.problems = problems;
    surfaces[prefix] = seen;
    await save();
    if (problems.length) throw new Error(problems.join("\n"));
    return seen;
  }

  try {
    if (PHASE !== "day") {
      await signIn();
      Object.assign(trail, await familyOf(DAY.design.code));
    }
    if (PHASE === "audit") {
      // Audit an existing merchant's Trail Cap: MERCHANT_DAY_EXPECT='{"Olive":8,"Rust":6}'.
      await step("Sales colourway cards, design detail and Items agree with the ledger", "ui", () =>
        audit(trail, JSON.parse(process.env.MERCHANT_DAY_EXPECT || JSON.stringify(EXPECTED.onHand)), process.env.MERCHANT_DAY_PREFIX || "audit"));
    }
    if (PHASE === "legacy") {
      // A merchant whose Trail Cap day ran before the fix: 8 Olive and 6 Rust pieces on the design, 2 Olive still sold.
      await step("legacy pieces now belong to their colourways; nothing left on the design", "database", async () => {
        const l = await ledger(trail);
        assert.deepEqual(Object.fromEntries(Object.entries(l.byColour).map(([c, v]) => [c, [v.owned, v.onDesign]])), { Olive: [8, 0], Rust: [6, 0] });
        assert.equal(l.unassigned, 0);
        const moved = must(await admin.from("inventory_movements").select("quantity").eq("related_entity_type", "colourway_reassignment").in("product_id", Object.values(trail.colourways)));
        return { ledger: l, reassignmentMovements: moved.length };
      });
      await step("after the fix, the legacy colourways read 8 Olive, 6 Rust, 14 total everywhere", "ui", () => audit(trail, EXPECTED.onHand, "legacy-after"));
      const legacySale = must(await admin.from("sale_entries").select("invoice_number,total").eq("business_group_id", owner.group).eq("total", EXPECTED.saleValue).single());
      await step("return a second Olive cap that was sold before the fix", "ui", () =>
        returnOne(EXPECTED.saleValue, DAY.design.name, DAY.design.price, "legacy-return-review", "legacy-return-recorded"));
      await step("receive 4 more Rust caps on a new purchase after the fix", "ui", () => purchase("SHM-0101", DAY.design, { Rust: 4 }, 200));
      await step("the returned legacy piece and the new receipt land on their colourways once", "database", async () => {
        const l = await ledger(trail);
        assert.deepEqual(Object.fromEntries(Object.entries(l.byColour).map(([c, v]) => [c, [v.owned, v.onDesign]])), { Olive: [9, 0], Rust: [10, 0] });
        const design = must(await admin.from("inventory_units").select("status,quantity").eq("product_id", trail.design));
        const designSellable = design.filter(sellableUnit).length;
        assert.equal(designSellable, 0, "no sellable rows remain on the design, so the design total cannot add them a second time");
        return { ledger: l, designRowsByStatus: design.reduce((m, u) => (m[u.status] = (m[u.status] || 0) + 1, m), {}), money: await saleMoney(legacySale.invoice_number) };
      });
      await step("every surface shows 9 Olive, 10 Rust, 19 total with no double count", "ui", () => audit(trail, { Olive: 9, Rust: 10 }, "legacy-final"));
    }
    if (PHASE === "day") {
    // ------------------------------------------------------------ morning: register, no connected apps
    await step("register a new cap business and verify email", "ui", async () => {
      const { page } = s;
      await page.goto(base + "/signup");
      await page.getByLabel("Your name").fill("Synthetic Owner");
      await page.getByLabel("Organization name").fill("Kesari Cap Co (synthetic)");
      await page.locator("input[type=email]").fill(owner.email);
      await page.locator("input[autocomplete=new-password]").fill(owner.password);
      await page.getByRole("button", { name: "Create organization", exact: true }).click();
      await page.getByRole("heading", { name: "Check your email" }).waitFor();
      await page.goto(await mailLink(owner.email, /confirm|verify/i));
      await page.waitForURL(u => !u.pathname.startsWith("/auth") && u.pathname !== "/signup");
      const me = (await json(await s.request.get(base + "/api/auth/me"))).user;
      owner.business = me.businessId;
      owner.group = must(await admin.from("business_groups").select("id").or("auth_business_id.eq." + me.businessId + ",id.eq." + me.businessId).single()).id;
      owner.branch = must(await admin.from("company_entities").select("id").eq("business_group_id", owner.group).limit(1).single()).id;
      owner.location = must(await admin.from("inventory_locations").select("id").eq("company_entity_id", owner.branch).limit(1).single()).id;
      await shot(page, "01-home");
    });
    await step("start with no connected apps", "database", async () => {
      const tables = { accounting_connections: ["business_id", owner.business], bridge_connections: ["business_id", owner.business],
        erp_connections: ["business_id", owner.business], meta_ads_connections: ["business_id", owner.business],
        comms_connections: ["business_group_id", owner.group] };
      const counts = {};
      for (const [table, [column, value]] of Object.entries(tables)) {
        const r = await admin.from(table).select("*", { count: "exact", head: true }).eq(column, value);
        if (r.error) throw new Error(table + ": " + r.error.message);
        counts[table] = r.count;
        assert.equal(r.count, 0, table);
      }
      return counts;
    });

    // ------------------------------------------------------------ catalogue import through More → Import / export
    await step("import the supplier", "ui", () => importCsv("supplier", "suppliers.csv",
      "Name,Phone,City,GSTIN,State\r\n" + [DAY.supplier.name, "011-23456789", DAY.supplier.city, DAY.supplier.gstin, DAY.supplier.state].join(",") + "\r\n", 1, "supplier"));

    await step("a one-file catalogue with design and colourways needs two passes", "ui", async () => {
      const { page } = s;
      await page.goto(base + "/more/import-export");
      await page.getByLabel("Choose CSV file").setInputFiles({ name: "caps-one-file.csv", mimeType: "text/csv", buffer: Buffer.from(
        "Name,Code,Category,Colour,Unit,Price,Parent code\r\n" +
        `${DAY.design.name},${DAY.design.code},Caps,,pcs,${DAY.design.price},\r\n` +
        DAY.colourways.map(c => `${DAY.design.name} ${c.colour},${c.code},Caps,${c.colour},pcs,${DAY.design.price},${DAY.design.code}`).join("\r\n") + "\r\n") });
      await page.getByText("Review before confirming").waitFor();
      const review = await page.locator(".tf-import-rows").innerText();
      assert.match(review, /Parent code must identify one active design/);
      await shot(page, "02-one-file-review");
      // Leave without confirming. The picker must come back so the merchant can choose a corrected file.
      await page.getByRole("button", { name: "Back to settings" }).click();
      const picker = await page.getByLabel("Choose CSV file").count();
      if (!picker) finding("D1", "Leaving an unconfirmed import review hides the file picker for every list until that file is confirmed",
        { screen: "More → Import / export", reproduce: "Review any CSV, press Back to settings, the picker is replaced by Check previous import." });
      if (!picker) {
        // Recover the way support would (clear this browser's remembered import) so the rest of the day can run.
        results.failures = [...(results.failures || []), "D1: file picker unavailable after leaving an unconfirmed review"];
        await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("threadflo:merchant-import:")).forEach(k => localStorage.removeItem(k)));
      }
      return { review: review.split("\n").filter(Boolean), pickerAfterLeaving: picker === 1 };
    });
    await step("import the cap design linked to the supplier article", "ui", () => importCsv("items", "caps.csv",
      "Name,Code,Category,Unit,Price,Supplier name,Supplier article code\r\n" +
      `${DAY.design.name},${DAY.design.code},Caps,pcs,${DAY.design.price},${DAY.supplier.name},${DAY.design.article}\r\n`, 1, "item"));
    await step("import the two colourways", "ui", () => importCsv("items", "cap-colours.csv",
      "Name,Code,Category,Colour,Unit,Price,Parent code\r\n" +
      DAY.colourways.map(c => `${DAY.design.name} ${c.colour},${c.code},Caps,${c.colour},pcs,${DAY.design.price},${DAY.design.code}`).join("\r\n") + "\r\n", 2, "item"));
    await step("catalogue holds one design and two colourway variants", "database", async () => {
      const rows = must(await admin.from("products").select("id,parent_product_id").eq("business_group_id", owner.group));
      assert.equal(rows.length, 3);
      Object.assign(trail, await familyOf(DAY.design.code));
      assert.deepEqual(Object.keys(trail.colourways).sort(), ["Olive", "Rust"]);
      return trail;
    });

    // ------------------------------------------------------------ GST setup the purchase and invoice screens require
    await step("save business GST registration", "form-endpoint", async () => {
      const details = await json(await s.request.get(base + "/api/workspace/business-details?entity=" + owner.branch));
      await json(await s.request.post(base + "/api/workspace/business-details", { data: {
        entity: owner.branch, operationId: randomUUID(), revision: details.profile.revision,
        profile: { ...details.profile, legalName: "Kesari Cap Co (synthetic)", address: "Synthetic address, Ludhiana",
          state: "03", gstStatus: "Registered", gstin: owner.gstin, reviewRegistration: "regular", defaultGodown: owner.location },
      } }));
    });
    await step("approve the cap tax review for each catalogue record", "form-endpoint", () => approveTax([trail.design, ...Object.values(trail.colourways)]));

    // ------------------------------------------------------------ receive stock through Purchase
    await step("receive 10 Olive and 6 Rust caps on one purchase", "ui", () => purchase("SHM-0001", DAY.design, DAY.received, 200, "04-purchase-review", "05-purchase-recorded"));

    await step("each colourway owns its received stock; the design holds none", "database", async () => {
      const l = await ledger(trail);
      for (const [colour, quantity] of Object.entries(DAY.received)) {
        assert.equal(l.byColour[colour].owned, quantity, colour + " units recorded on the " + colour + " colourway");
        assert.equal(l.byColour[colour].onDesign, 0, colour + " units left on the design");
      }
      assert.equal(l.unassigned, 0);
      return l;
    });

    // ------------------------------------------------------------ sell three Olive caps for cash, straight from the Olive card
    const sale = await step("sell three Olive caps from the Olive card at the configured ₹499", "ui", () =>
      sellColourway(colourwayTitle(DAY.design, "Olive"), DAY.sold.Olive, DAY.design.price, "06-checkout", "07-invoice-review", "08-invoice-issued"));

    // ------------------------------------------------------------ afternoon: the catalogue price changes, then one Olive cap comes back
    await step("raise the Trail Cap catalogue price to ₹549 before the return", "database", async () => {
      for (const id of [trail.design, ...Object.values(trail.colourways)]) await setCataloguePrice(id, DAY.repricedTo);
    });
    await step("return one Olive cap as saleable; the refund uses the ₹499 it was sold at", "ui", () =>
      returnOne(EXPECTED.saleValue, colourwayTitle(DAY.design, "Olive"), DAY.design.price, "09-return-review", "10-return-recorded"));
    await step("restore the ₹499 catalogue price", "database", async () => {
      for (const id of [trail.design, ...Object.values(trail.colourways)]) await setCataloguePrice(id, DAY.design.price);
    });

    // ------------------------------------------------------------ evening: sign out, sign back in on a fresh browser
    await signOut();
    await signIn();

    // ------------------------------------------------------------ compare every surface with the hand calculation
    await step("database ledger reconciles 8 Olive and 6 Rust to the receipt, sale and return", "database", async () => {
      const l = await ledger(trail);
      const moves = await movements(trail);
      for (const c of DAY.colourways) {
        const m = moves[c.colour];
        assert.equal(l.byColour[c.colour].owned, EXPECTED.onHand[c.colour], c.colour + " on hand");
        assert.equal(l.byColour[c.colour].onDesign, 0);
        assert.equal(m.inward - m.sale + m.return + m.adjustment, EXPECTED.onHand[c.colour], c.colour + " movements: " + JSON.stringify(m));
        assert.deepEqual({ inward: m.inward, sale: m.sale, return: m.return }, {
          inward: DAY.received[c.colour], sale: DAY.sold[c.colour] || 0, return: DAY.returned[c.colour] || 0 });
      }
      const money = await saleMoney(sale.invoice);
      assert.deepEqual(money, { sale: EXPECTED.saleValue, lineRate: DAY.design.price, refund: EXPECTED.returnValue, net: EXPECTED.netValue });
      return { ledger: l, movements: moves, money };
    });
    surfaces.day = await step("Sales colourway cards, design detail and Items all show 8 Olive, 6 Rust, 14 total", "ui", () =>
      audit(trail, EXPECTED.onHand, "11-after"));
    await step("staff can pick either colourway directly and see ₹499 without typing", "ui", async () => {
      const seen = {};
      for (const c of DAY.colourways) seen[c.colour] = await checkoutPrice(colourwayTitle(DAY.design, c.colour));
      assert.deepEqual(seen, { Olive: DAY.design.price, Rust: DAY.design.price });
      return seen;
    });
    await step("read the Sales invoice list after the return", "ui", async () => {
      const { page } = s;
      await page.goto(base + "/sales/history");
      await page.waitForLoadState("networkidle");
      const text = await page.locator("body").innerText();
      await shot(page, "12-sales-history");
      const shown = text.split("\n").filter(l => /₹|TF\/|Return|Refund/i.test(l)).slice(0, 12);
      assert.match(text, /1,497/);
      if (!/return|499/i.test(text)) finding("F4", "The Sales invoice list still shows 3 pcs · Settled · ₹1,497 after the return; the ₹499 return is visible only inside the invoice", { shown });
      return shown;
    });
    await step("exported catalogue lists the designs and colourways, without quantities", "ui", async () => {
      const { page } = s;
      await page.goto(base + "/more/import-export");
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: "Products to CSV", exact: true }).click();
      const csv = (await fs.readFile(await (await download).path(), "utf8")).replace(/^﻿/, "");
      await fs.writeFile(resolve(output, "catalogue-export.csv"), csv);
      const [header, ...rows] = csv.trim().split("\r\n");
      assert.equal(rows.length, EXPECTED.exportRows);
      for (const c of DAY.colourways) assert(csv.includes(c.code));
      return { header, rows: rows.length, quantityColumn: /stock|quantity|on hand/i.test(header) };
    });

    // ------------------------------------------------------------ a colourway with its own price wins over the design default
    const ridge = await step("import Ridge Cap at ₹599 with Sand at ₹649 and Slate without its own price", "ui", async () => {
      await importCsv("items", "ridge.csv", "Name,Code,Category,Unit,Price,Supplier name,Supplier article code\r\n" +
        `${RIDGE.design.name},${RIDGE.design.code},Caps,pcs,${RIDGE.design.price},${DAY.supplier.name},${RIDGE.design.article}\r\n`, 1, "item");
      await importCsv("items", "ridge-colours.csv", "Name,Code,Category,Colour,Unit,Price,Parent code\r\n" +
        RIDGE.colourways.map(c => `${RIDGE.design.name} ${c.colour},${c.code},Caps,${c.colour},pcs,${c.price ?? ""},${RIDGE.design.code}`).join("\r\n") + "\r\n", 2, "item");
      const family = await familyOf(RIDGE.design.code);
      await approveTax([family.design, ...Object.values(family.colourways)]);
      assert.equal(family.prices.Slate, null, "Slate carries no price of its own");
      return family;
    });
    await step("receive 2 Sand and 2 Slate Ridge Caps", "ui", () => purchase("SHM-0002", RIDGE.design, RIDGE.received, 220));
    await step("checkout prices Sand at its own ₹649 and Slate at the design's ₹599", "ui", async () => {
      const seen = {};
      for (const c of RIDGE.colourways) seen[c.colour] = await checkoutPrice(colourwayTitle(RIDGE.design, c.colour), "14-variant-price-" + c.colour.toLowerCase());
      assert.deepEqual(seen, { Sand: 649, Slate: 599 });
      return seen;
    });

    // ------------------------------------------------------------ a piece-tracked design without colourways still scans, sells and returns
    await step("import Field Beanie at ₹349 with no colourways", "ui", async () => {
      await importCsv("items", "beanie.csv", "Name,Code,Category,Unit,Price,Supplier name,Supplier article code\r\n" +
        `${BEANIE.design.name},${BEANIE.design.code},Caps,pcs,${BEANIE.design.price},${DAY.supplier.name},${BEANIE.design.article}\r\n`, 1, "item");
      const family = await familyOf(BEANIE.design.code);
      await approveTax([family.design]);
      beanie.design = family.design;
    });
    await step("receive 2 Charcoal Field Beanies as individually labelled pieces", "ui", () => purchase("SHM-0003", BEANIE.design, BEANIE.received, 120));
    const piece = await step("the beanies are serialized pieces with their own barcodes", "database", async () => {
      const units = must(await admin.from("inventory_units").select("id,barcode,quantity,status,metadata").eq("product_id", beanie.design));
      assert.equal(units.length, 2);
      for (const u of units) { assert.equal(Number(u.quantity), 1); assert.equal(u.metadata?.pieceColour, "Charcoal"); assert.equal(String(u.metadata?.physicalIdentityVersion), "1"); assert.match(u.barcode, /^UF-/); }
      return units[0];
    });
    const beanieSale = await step("scan one beanie's barcode and sell it at ₹349", "ui", () => sellScanned(piece.barcode, BEANIE.design.price, "15-piece-checkout"));
    await step("return the scanned beanie to sellable stock", "ui", () => returnOne(BEANIE.design.price, BEANIE.design.name, BEANIE.design.price, "16-piece-return"));
    await step("the returned beanie keeps its barcode and is sellable on the design", "database", async () => {
      // The return records the piece back on shelf under the same barcode (the sold row stays as history).
      const rows = must(await admin.from("inventory_units").select("barcode,product_id,status,quantity").eq("barcode", piece.barcode));
      const u = rows.filter(r => r.status === "in_stock");
      assert.deepEqual(u, [{ barcode: piece.barcode, product_id: beanie.design, status: "in_stock", quantity: 1 }]);
      assert.equal((await saleMoney(beanieSale.invoice)).net, 0);
      return { rows: rows.length, onShelf: u[0] };
    });
    }
    results.surfaces = surfaces;
  } finally {
    results.pageErrors = [...errors];
    if (results.failures?.length) process.exitCode = 1;
    // Local synthetic login for re-inspecting the run; never commit evidence directories with *.private.* files.
    await fs.writeFile(resolve(output, "owner.private.json"), JSON.stringify(owner, null, 2));
    await current?.context.storageState({ path: resolve(output, "state.private.json") }).catch(() => {});
    results.finished = new Date().toISOString();
    await save();
    await browser.close();
  }
})().catch(error => {
  console.error(error.message.split("Call log:")[0]);
  process.exitCode = 1;
});
