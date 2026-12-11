/**
 * Purchase Entry's two loading paths ("store" snapshot and bounded "server" source,
 * chosen per device by localStorage threadflo:purchase-source) on the same seeded
 * supplier and catalogue. Checks they offer the same suppliers and items, add the
 * same line, and restore it from the saved draft after a reload.
 * Usage: node scripts/perf/purchase-source-parity.cjs <supabase-status.json> <output-dir>
 * Env: PERF_BASE (default http://127.0.0.1:3391, the gzip proxy in front of :3291).
 */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID, randomBytes } = require("node:crypto");
const { Client } = require("pg");
const { chromium } = require("@playwright/test");
const { createClient } = require("@supabase/supabase-js");
const { createServerClient } = require("@supabase/ssr");
const { seedShopkeeper } = require("./shopkeeper-fixture.cjs");

const base = process.env.PERF_BASE || "http://127.0.0.1:3391";
const T = 120000;
const data = (r) => { if (r.error) throw Error(r.error.message); return r.data; };

async function main() {
  const [statusFile, out] = process.argv.slice(2);
  assert(statusFile && out);
  await fs.mkdir(out, { recursive: true });
  const config = JSON.parse(await fs.readFile(statusFile, "utf8"));
  for (const u of [config.API_URL, config.DB_URL, base]) assert.equal(new URL(u).hostname, "127.0.0.1");
  const db = new Client({ connectionString: config.DB_URL });
  await db.connect();
  const admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const email = `parity-${randomUUID()}@caps.threadflo.test`, password = randomBytes(24).toString("base64url");
  const user = data(await admin.auth.admin.createUser({ email, password, email_confirm: true })).user;
  const ws = data(await admin.rpc("create_owner_workspace", { p_user_id: user.id, p_full_name: "Fictional Cap Owner", p_business_name: "Fictional Cap House parity", p_business_types: ["retail"], p_city: "Main Godown", p_language: "en" }));
  const branchRow = (await db.query("select e.id,e.business_group_id from company_entities e join business_groups g on g.id=e.business_group_id where g.auth_business_id=$1 order by e.created_at limit 1", [ws.business_id])).rows[0];
  const location = (await db.query("select id from inventory_locations where company_entity_id=$1 order by created_at limit 1", [branchRow.id])).rows[0].id;
  const fixture = await seedShopkeeper(db, { group: branchRow.business_group_id, branch: branchRow.id, location, owner: user.id });
  const code = "CAP023-RED";
  const title = (await db.query("select title from products where business_group_id=$1 and metadata->>'business_product_code'=$2", [branchRow.business_group_id, code])).rows[0].title;

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const report = { supplier: fixture.supplier.name, item: code, modes: {} };
  for (const mode of ["store", "server"]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await context.addInitScript((m) => localStorage.setItem("threadflo:purchase-source", m), mode);
    const auth = createServerClient(config.API_URL, config.ANON_KEY, { cookies: {
      getAll: async () => (await context.cookies(base)).map(({ name, value }) => ({ name, value })),
      setAll: async (rows) => context.addCookies(rows.map(({ name, value }) => ({ name, value, url: base }))),
    } });
    data(await auth.auth.signInWithPassword({ email, password }));
    const page = await context.newPage();
    await page.goto(base + "/purchase");
    await page.getByRole("button", { name: "New purchase", exact: true }).click();
    await page.getByRole("button", { name: "Enter manually", exact: true }).click();
    await page.getByRole("textbox", { name: "Invoice number" }).fill("PARITY-" + mode);
    await page.getByRole("button", { name: "Choose supplier" }).click();
    const d = page.getByRole("dialog", { name: "Supplier" });
    await d.getByRole("button", { name: fixture.supplier.name + " saved supplier" }).waitFor({ timeout: T });
    const suppliers = (await d.getByRole("button", { name: / saved supplier$/ }).allInnerTexts()).map((t) => t.split("\n")[0]).sort();
    await d.getByRole("button", { name: fixture.supplier.name + " saved supplier" }).click();
    await d.getByRole("button", { name: "Use selected supplier" }).click();
    await page.waitForFunction(() => !document.querySelector('[aria-label="Add invoice item"]')?.hasAttribute("disabled"), null, { timeout: T });
    await page.getByRole("button", { name: "Add invoice item" }).click();
    const sheet = page.getByRole("dialog", { name: "Select saved item" });
    const items = sheet.getByRole("button", { name: / Saved variant$/ });
    await items.first().waitFor({ timeout: T });
    const offered = (await items.evaluateAll((nodes) => nodes.map((n) => n.getAttribute("aria-label") || n.textContent))).map((t) => t.replace(/\s+/g, " ").trim()).sort();
    await sheet.getByRole("textbox", { name: "Find saved item" }).fill(code);
    const searched = (await sheet.getByRole("button", { name: / Saved variant$/ }).allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
    await sheet.getByRole("button", { name: new RegExp(code) }).first().click();
    await sheet.getByRole("button", { name: "Use selected item", exact: true }).click();
    const line = page.getByRole("button", { name: "Edit " + title, exact: true });
    await line.waitFor({ timeout: T });
    const lineText = (await line.innerText()).replace(/\s+/g, " ").trim();
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    await page.waitForTimeout(1500);
    // Draft behaviour: Save draft returns to Purchase; reopening the draft in a new tab restores supplier and line.
    const restoredPage = await context.newPage();
    await restoredPage.goto(base + "/purchase");
    await restoredPage.getByRole("button", { name: new RegExp("PARITY-" + mode) }).click({ timeout: T });
    const draftUrl = restoredPage.url();
    await restoredPage.getByRole("button", { name: "Edit " + title, exact: true }).waitFor({ timeout: T }).catch(async (error) => {
      await restoredPage.screenshot({ path: path.join(out, `parity-${mode}-restore-failure.png`) });
      console.error("restore failed", mode, draftUrl, (await restoredPage.locator("body").ariaSnapshot()).slice(0, 1500));
      throw error;
    });
    const restoredSupplier = await restoredPage.getByText(fixture.supplier.name).count();
    await page.screenshot({ path: path.join(out, `parity-${mode}.png`) });
    report.modes[mode] = { suppliers, offeredCount: offered.length, offered, searched, lineText, draftRestored: restoredSupplier > 0 };
    await context.close();
  }
  const [a, b] = [report.modes.store, report.modes.server];
  report.sameSuppliers = JSON.stringify(a.suppliers) === JSON.stringify(b.suppliers);
  report.sameOfferedItems = JSON.stringify(a.offered) === JSON.stringify(b.offered);
  report.sameSearchResult = JSON.stringify(a.searched) === JSON.stringify(b.searched);
  report.sameLine = a.lineText === b.lineText;
  report.bothDraftsRestored = a.draftRestored && b.draftRestored;
  for (const m of Object.values(report.modes)) delete m.offered;
  await fs.writeFile(path.join(out, "purchase-source-parity.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
  await browser.close();
  await db.end();
  assert(report.sameSuppliers && report.sameOfferedItems && report.sameSearchResult && report.sameLine && report.bothDraftsRestored, "Purchase paths differ");
}
main().catch((e) => { console.error(e); process.exit(1); });
