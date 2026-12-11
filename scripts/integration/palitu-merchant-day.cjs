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
  saleValue: 3 * 499, returnValue: 499,                 // ₹1,497 billed, ₹499 returned
  purchaseValue: 16 * 200 * 1.05,                       // ₹3,360 incl. GST
  exportRows: 3,                                        // one design and two colourways; the export carries no stock
};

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
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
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
  const owner = { gstin: "03" + letters() + String(1000 + Math.floor(Math.random() * 9000)) + "A1Z5", email: "palitu-day-" + randomUUID().slice(0, 8) + "@threadflo.test", password: "Local-" + randomUUID() + "!" };

  try {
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
    async function importCsv(kind, name, csv, rows, noun) {
      const { page } = s;
      await page.goto(base + "/more/import-export");
      const list = page.getByLabel("Import list");
      await page.getByLabel("Choose CSV file").waitFor();
      for (let i = 0; i < 20 && await list.inputValue() !== kind; i++) { await list.selectOption(kind); await page.waitForTimeout(250); }
      assert.equal(await list.inputValue(), kind);
      await page.getByLabel("Choose CSV file").setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(csv) });
      await page.getByText("Review before confirming").waitFor();
      const review = (await page.locator(".tf-import-rows").innerText()).split("\n").filter(Boolean);
      await page.getByRole("button", { name: new RegExp("Confirm " + rows + " rows?") }).click();
      await page.getByText(new RegExp(rows + " " + noun + "s? imported")).waitFor();
      await page.getByRole("button", { name: "Done", exact: true }).click();
      return review;
    }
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
    const products = await step("catalogue holds one design and two colourway variants", "database", async () => {
      const rows = must(await admin.from("products").select("id,title,parent_product_id,metadata").eq("business_group_id", owner.group).order("title"));
      assert.equal(rows.length, 3);
      const design = rows.find(r => !r.parent_product_id);
      const variants = Object.fromEntries(rows.filter(r => r.parent_product_id).map(r => [r.metadata.colour, r]));
      assert.deepEqual(Object.keys(variants).sort(), ["Olive", "Rust"]);
      for (const v of Object.values(variants)) assert.equal(v.parent_product_id, design.id);
      return { design: design.id, Olive: variants.Olive.id, Rust: variants.Rust.id };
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
    await step("approve the cap tax review for each catalogue record", "form-endpoint", async () => {
      const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
      owner.date = date;
      for (const id of [products.design, products.Olive, products.Rust]) await json(await s.request.post(base + "/api/products/" + id + "/tax-profile", { data: {
        id: randomUUID(), effectiveFrom: date, status: "approved", hsn: "65050090", category: "Caps", description: "Synthetic knitted cap",
        form: "accessory", construction: "knitted", fibre: "cotton", rule: "fixed", treatment: "standard", rate: 5,
        source: "manual", reference: "Synthetic fixture", evidence: "Synthetic merchant-day fixture; not a tax determination.",
      } }));
    });

    // ------------------------------------------------------------ receive stock through Purchase
    await step("receive 10 Olive and 6 Rust caps on one purchase", "ui", async () => {
      const { page } = s;
      const failures = [];
      page.on("response", async r => {
        if (r.url().includes("/api/") && r.status() >= 400) failures.push(r.status() + " " + new URL(r.url()).pathname + " " + (await r.text().catch(() => "")).slice(0, 160));
      });
      await page.goto(base + "/purchase");
      await page.getByRole("button", { name: "New purchase" }).click();
      await page.getByRole("button", { name: "Enter manually" }).click();
      await page.getByLabel("Invoice number").fill("SHM-0001");
      await page.getByText("Search or add supplier").click();
      await page.getByText(DAY.supplier.name).click();
      await page.getByRole("button", { name: "Use selected supplier" }).click();
      await page.getByText("Add invoice item").click();
      await page.getByText(DAY.design.code + " · Saved variant").click();
      const identity = page.waitForResponse(r => new URL(r.url()).pathname === "/api/purchase-invoices/identity");
      await page.getByRole("button", { name: "Use selected item" }).click();
      if ((await identity).status() === 409) {
        await page.getByText("Could not verify invoice designs").first().waitFor();
        await shot(page, "03-purchase-blocked");
        finding("D2", "A manual purchase cannot use a saved item: the selection drops the supplier article and exact matching rejects it",
          { screen: "Purchase → New purchase → Enter manually → Add invoice item", responses: failures.slice(0, 3) });
        throw new Error("Could not verify invoice designs after choosing the saved design");
      }
      await page.getByText("1 pcs · ₹0/pc").click();
      await page.getByLabel("Quantity · pcs").fill(String(DAY.received.Olive + DAY.received.Rust));
      await page.getByLabel("Rate · ₹/pcs").fill("200");
      await page.getByLabel("HSN").fill("65050090");
      await page.getByLabel("GST rate").fill("5");
      for (const [colour, quantity] of Object.entries(DAY.received)) {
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
      await shot(page, "04-purchase-review");
      await page.getByRole("button", { name: "Review purchase entry" }).click();
      await page.getByRole("button", { name: "Confirm purchase" }).click();
      await page.getByText(/recorded|received|saved/i).first().waitFor();
      await shot(page, "05-purchase-recorded");
      return { failures };
    });

    await step("stock lands on the design as piece-tracked units, not on the colourway variants", "database", async () => {
      const units = must(await admin.from("inventory_units").select("product_id,quantity,status,metadata").in("product_id", [products.design, products.Olive, products.Rust]));
      const byProduct = units.reduce((m, u) => (m[u.product_id] = (m[u.product_id] || 0) + Number(u.quantity), m), {});
      const byColour = units.reduce((m, u) => (m[u.metadata?.pieceColour] = (m[u.metadata?.pieceColour] || 0) + Number(u.quantity), m), {});
      assert.deepEqual(byColour, DAY.received);
      const detail = { designUnits: byProduct[products.design] || 0, oliveVariantUnits: byProduct[products.Olive] || 0, rustVariantUnits: byProduct[products.Rust] || 0,
        unitRows: units.length, quantityPerRow: [...new Set(units.map(u => Number(u.quantity)))] };
      if (!detail.oliveVariantUnits && !detail.rustVariantUnits) finding("F1", "Purchase receives colours as pieces on the design. The imported colourway variants keep zero stock and show Out of stock in Sales",
        { detail, expected: "Either Purchase receives against the imported variants, or the import does not create separately sellable colourway records." });
      return detail;
    });

    // ------------------------------------------------------------ sell three Olive caps for cash
    await step("sell three Olive caps at ₹499 for cash", "ui", async () => {
      const { page } = s;
      await page.goto(base + "/sales");
      await page.getByText(DAY.design.name, { exact: true }).first().click();
      const sheetText = await page.getByText("Choose colour and size").locator("..").locator("..").innerText();
      await page.getByLabel("Product colour").selectOption("Olive");
      if (/Price pending/.test(sheetText)) finding("F2", "The imported ₹499 price is not used for received pieces of the design; Sales asks for an invoice price on every sale",
        { screen: "Sales → product sheet", text: "Price pending. Add it to the retained cart, then select its exact stock and set an invoice price before issuing." });
      await page.getByRole("button", { name: /Add to cart/ }).click();
      await page.getByRole("button", { name: /pcs · View cart/ }).click();
      const cart = page.getByRole("dialog", { name: /Cart/ });
      for (let i = 1; i < DAY.sold.Olive; i++) { await cart.getByRole("button", { name: "Increase " + DAY.design.name }).click(); await page.waitForTimeout(500); }
      await cart.getByText(DAY.sold.Olive + " pieces").waitFor();
      await page.getByRole("button", { name: "Continue to invoice checkout" }).click();
      await shot(page, "06-checkout");
      for (let i = 0; i < DAY.sold.Olive; i++) {
        const select = page.getByText("Select exact piece · " + DAY.design.name);
        await select.first().waitFor();
        await select.first().click();
        const row = page.locator("button.retail-row:not([disabled])", { hasText: "Olive" }).first();
        await row.waitFor();
        await row.click();
        await select.or(page.getByText(/Set invoice price/)).first().waitFor();
      }
      await page.getByText(/Set invoice price/).first().click();
      const price = page.getByRole("dialog").last();
      await price.getByLabel(/Unit rate/).fill(String(DAY.design.price));
      await price.getByRole("button", { name: "Apply rate" }).click();
      await page.getByRole("button", { name: "Cash", exact: true }).click();
      await page.getByText("₹" + EXPECTED.saleValue.toLocaleString("en-IN")).first().waitFor();
      await page.getByRole("button", { name: "Review invoice" }).click();
      await shot(page, "07-invoice-review");
      await page.getByRole("button", { name: "Finalize invoice" }).click();
      await page.getByText(/Invoice (issued|finalized|saved)|Sale complete|issued/i).first().waitFor();
      await shot(page, "08-invoice-issued");
      return (await page.locator("body").innerText()).split("\n").filter(Boolean).slice(-12);
    });

    // ------------------------------------------------------------ afternoon: one Olive cap comes back
    await step("return one Olive cap as saleable with a cash refund", "ui", async () => {
      const { page } = s;
      await page.goto(base + "/sales/sales-returns");
      await page.getByText(new RegExp("· ₹" + EXPECTED.saleValue.toLocaleString("en-IN"))).first().click();
      await page.getByRole("button", { name: /Trail Cap · Olive · sold ₹499/ }).first().click();
      await page.getByRole("button", { name: "Add selected items" }).click();
      await page.getByRole("button", { name: "Saleable", exact: true }).click();
      await page.getByRole("button", { name: /Settlement/ }).click();
      let sheet = page.getByRole("dialog").last();
      await sheet.getByRole("button", { name: /Refund now/ }).click();
      await sheet.getByRole("button", { name: "Use settlement" }).click();
      sheet = page.getByRole("dialog").last();
      await sheet.getByRole("button", { name: /^Cash/ }).click();
      await sheet.getByRole("button", { name: "Use payment" }).click();
      await page.getByRole("button", { name: "Review return" }).click();
      await shot(page, "09-return-review");
      await page.getByRole("button", { name: "Confirm return" }).click();
      await page.getByText(/Return (recorded|confirmed|saved)|recorded/i).first().waitFor();
      await shot(page, "10-return-recorded");
    });

    // ------------------------------------------------------------ evening: sign out, sign back in on a fresh browser
    await step("sign out from More", "ui", async () => {
      const { page, request } = s;
      await page.goto(base + "/more");
      await page.getByRole("button", { name: "Account and administration" }).click();
      await page.getByText("Log out", { exact: true }).click();
      await page.waitForURL(u => u.pathname === "/login");
      assert.equal((await request.get(base + "/api/auth/me")).status(), 401);
    });
    await s.context.close();
    s = await session();
    current = s;
    await step("sign back in on a fresh browser", "ui", async () => {
      const { page } = s;
      await page.goto(base + "/login");
      await page.locator("input[type=email]").fill(owner.email);
      await page.locator("input[autocomplete=current-password]").fill(owner.password);
      await page.getByRole("button", { name: "Log in", exact: true }).click();
      await page.waitForURL(u => u.pathname !== "/login");
    });

    // ------------------------------------------------------------ compare every surface with the hand calculation
    const truth = await step("database ground truth matches the hand calculation", "database", async () => {
      const units = must(await admin.from("inventory_units").select("quantity,status,metadata,location_id").eq("product_id", products.design));
      const onHand = {};
      for (const u of units) if (u.status === "in_stock") onHand[u.metadata.pieceColour] = (onHand[u.metadata.pieceColour] || 0) + Number(u.quantity);
      assert.deepEqual(onHand, EXPECTED.onHand);
      return { onHand, statuses: units.reduce((m, u) => (m[u.status] = (m[u.status] || 0) + 1, m), {}) };
    });
    const surfaces = { expected: EXPECTED.onHand, database: truth.onHand };
    await step("Sales product sheet shows 8 Olive and 6 Rust available", "ui", async () => {
      const { page } = s;
      await page.goto(base + "/sales");
      const card = page.getByText(DAY.design.name, { exact: true }).first();
      await card.click();
      const seen = {};
      for (const colour of Object.keys(EXPECTED.onHand)) {
        await page.getByLabel("Product colour").selectOption(colour);
        const status = page.getByText(/pcs? available/).first();
        await status.waitFor();
        seen[colour] = Number((await status.innerText()).match(/(\d+) pcs? available/)?.[1]);
      }
      const variantCards = {};
      await page.keyboard.press("Escape");
      for (const c of DAY.colourways) {
        const text = await page.locator("article, li, .sales-v2-product-card, [data-product-id]").filter({ hasText: DAY.design.name + " " + c.colour }).first().innerText().catch(() => "");
        variantCards[c.colour] = /Out of stock/.test(text) ? "Out of stock" : text.replace(/\n/g, " · ");
      }
      surfaces.salesDesignSheet = seen;
      surfaces.salesColourwayCards = variantCards;
      await shot(page, "11-sales-after-day");
      assert.deepEqual(seen, EXPECTED.onHand);
      return { designSheet: seen, colourwayCards: variantCards };
    });
    await step("read the Sales invoice list after the return", "ui", async () => {
      const { page } = s;
      await page.goto(base + "/sales/history");
      await page.waitForLoadState("networkidle");
      const text = await page.locator("body").innerText();
      await shot(page, "12-sales-history");
      surfaces.salesHistory = text.split("\n").filter(l => /₹|TF\/|Return|Refund/i.test(l)).slice(0, 12);
      assert.match(text, /1,497/);
      if (!/return|499/i.test(text)) finding("F4", "The Sales invoice list still shows 3 pcs · Settled · ₹1,497 after the return; the ₹499 return is visible only inside the invoice",
        { shown: surfaces.salesHistory });
      return surfaces.salesHistory;
    });
    await step("read inventory Stock & movements by colourway", "ui", async () => {
      const { page } = s;
      await page.goto(base + "/inventory/stock");
      await page.getByText(DAY.design.name).first().click();
      await page.getByText("Stock & movements").click();
      await page.getByText("By variant").waitFor();
      const text = await page.locator("body").innerText();
      await shot(page, "13-inventory-by-variant");
      const byVariant = {};
      for (const c of DAY.colourways) {
        const m = text.match(new RegExp(c.colour + "\\n" + c.code + "\\n(\\d+) pcs"));
        byVariant[c.colour] = m ? Number(m[1]) : null;
      }
      surfaces.inventoryByVariant = byVariant;
      if (JSON.stringify(byVariant) !== JSON.stringify(EXPECTED.onHand)) finding("F1b", "Item details → Stock & movements shows each colourway at its variant record's stock, not the received pieces",
        { shown: byVariant, expected: EXPECTED.onHand });
      return byVariant;
    });
    await step("exported catalogue lists the design and colourways, without quantities", "ui", async () => {
      const { page } = s;
      await page.goto(base + "/more/import-export");
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: "Products to CSV", exact: true }).click();
      const csv = (await fs.readFile(await (await download).path(), "utf8")).replace(/^\uFEFF/, "");
      await fs.writeFile(resolve(output, "catalogue-export.csv"), csv);
      const [header, ...rows] = csv.trim().split("\r\n");
      assert.equal(rows.length, EXPECTED.exportRows);
      const quantityColumn = /stock|quantity|on hand/i.test(header);
      surfaces.export = { header, rows: rows.length, quantityColumn };
      if (!quantityColumn) finding("F3", "The catalogue export has no quantity column, so exported stock cannot be compared with Sales or inventory",
        { header, note: "Documented contract: stock, pieces and transactions are outside the export." });
      for (const c of DAY.colourways) assert(csv.includes(c.code));
      return surfaces.export;
    });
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
