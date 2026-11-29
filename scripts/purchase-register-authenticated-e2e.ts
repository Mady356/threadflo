import { chromium, expect as pwExpect, type Locator } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import path from "node:path";
import { checkInvoiceShare } from "./integration/purchase-invoice-share.cjs";
import { localReview, purchaseLocalOrigin } from "./purchase-local-target.mjs";

const expect = pwExpect.configure({timeout: 45000});
const base = purchaseLocalOrigin();
const output = process.argv[2];
assert(["http://127.0.0.1:3218", "http://127.0.0.1:3224"].includes(base));
assert.ok(output, "Provide a local screenshot directory.");

async function main() {
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.setDefaultNavigationTimeout(120000);
  const proof: Record<string, string>[] = [];
  const endpoint = (url: string) => new URL(url).pathname;
  const writes: string[] = [];
  try {
    await page.goto(base + "/login", { waitUntil: "networkidle" });
    await expect(page.getByRole("button", { name: "Log in", exact: true })).toBeEnabled();
    await page.locator('input[type=email]').fill(localReview.email);
    await page.locator('input[autocomplete=current-password]').fill(localReview.password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.waitForURL(url => url.pathname !== "/login");
    const me = await context.request.get(base + "/api/auth/me");
    assert.equal((await me.json()).user.businessName, "Local Purchase Review · Fictional");
    page.on("request", req => {
      const route = endpoint(req.url());
      // Worklist POST is a read-only paginated search by scoped IDs and stage.
      if (req.method() === "POST" && route === "/api/purchase-invoices/worklist") return;
      if (req.method() !== "GET" && route.startsWith("/api/purchase-invoices/")) writes.push(route);
    });
    async function capture(node: string, observation: string, element?: Locator) {
      await page.evaluate(async () => { await document.fonts.ready; });
      const png = await (element ?? page).screenshot({ animations: "disabled" });
      const file = path.join(output, node.replace(":", "-") + ".png");
      await writeFile(file, png);
      proof.push({node, file, observation, route: endpoint(page.url()), suite: "purchase-register-authenticated", source: "Authenticated local Supabase", sha256: createHash("sha256").update(png).digest("hex")});
      await writeFile(path.join(output, "captures.json"), JSON.stringify(proof, null, 2));
    }

    await page.goto(base + "/purchase", { waitUntil: "domcontentloaded" });
    const search = page.getByRole("textbox", {name: "Search supplier or invoice"});
    const records = page.getByRole("list", {name: "Purchases"}).getByRole("listitem");
    await expect(records.first()).toBeVisible();
    await capture("2931:22227", "Populated drafts for the fictional Purchase owner.");
    // Capture recovery rows have a status in the title and no supplier.
    const savedDraft = records.filter({ has: page.locator("small", { hasText: /edited/i }) }).first();
    await expect(savedDraft).toBeVisible();
    const supplier = await savedDraft.locator("strong").innerText();
    await search.fill(supplier);
    await expect.poll(async () => (await records.allTextContents()).length && (await records.allTextContents()).every(name => name.includes(supplier))).toBe(true);
    await capture("2947:26457", "Search finds the actual supplier on a saved draft.");
    await search.fill("no-v3-supplier-with-this-name");
    await expect(page.getByText("No purchases found", { exact: true })).toBeVisible();
    await capture("2947:26489", "Zero matching drafts.");
    await page.getByRole("button", {name: "Purchase return", exact: true}).click();
    const returns = page.getByRole("list", {name: "Choose original purchase"}).getByRole("button");
    const continueButton = page.getByRole("button", {name: "Continue return", exact: true});
    await expect(returns.nth(2)).toBeVisible();
    await expect(continueButton).toBeDisabled();
    await capture("2947:26521", "Three or more recorded purchases. No purchase selected.");
    for (const [i, node] of ["2947:26536", "2947:26551", "2931:22299"].entries()) {
      await returns.nth(i).click();
      await expect(returns.nth(i)).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByRole("button", {pressed: true})).toHaveCount(1);
      await expect(continueButton).toBeEnabled();
      await capture(node, `Only recorded purchase ${i+1} is selected. Continue is enabled.`);
    }
    await search.fill("no-v3-recorded-purchase");
    await expect(page.getByText("No recorded purchases found", {exact:true})).toBeVisible();
    await expect(continueButton).toBeDisabled();
    await capture("2947:26566", "No eligible records match the search. Continue is disabled.");
    await page.goto(base + "/more/purchases", { waitUntil: "domcontentloaded" });
    const register = page.getByRole("list", {name: "Purchase records"});
    await expect(register.getByRole("link").first()).toBeVisible();
    await expect(page.getByRole("heading", {name: "Recent purchases"})).toBeVisible();
    await expect(register.locator("small").filter({ hasText: / · \d{1,2} [A-Za-z]{3,4}$/ }).first()).toBeVisible();
    await capture("2965:33476", "Recorded purchases with invoice references, quantities, suppliers and totals.");
    const invoice = (await register.locator("small").first().innerText()).split(" · ")[0];
    const query = page.getByRole("textbox", {name:"Search supplier, invoice or item code"});
    await query.fill(invoice);
    await expect(page.getByRole("heading", {name:"Matching purchases"})).toBeVisible();
    const original = await register.getByRole("link").first().getAttribute("href");
    assert(original);
    await register.getByRole("link").first().click();
    await expect(page.getByRole("heading", {name:"Purchase details"})).toBeVisible();
    await expect(page.getByText("Invoice totals", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /Open purchase record/ })).toHaveAttribute("href", "/r/" + original.split("?")[0].split("/").pop());
    await expect(page.getByText("Loading original Purchase…", { exact: true })).toHaveCount(0);
    await capture("2965:39126", "Opened the selected purchase, waited for its invoice totals and verified that its original-record link resolves to the selected ID.");
    await page.getByRole("link", {name:"Back", exact:true}).click();
    await expect(query).toHaveValue(invoice);
    await expect(register.getByRole("link").first()).toContainText(invoice);
    await register.getByRole("link").first().click();
    await page.getByRole("link", { name: /Open purchase record/ }).click();
    await page.getByRole("button", { name: "View ›", exact: true }).click();
    const preview = page.getByRole("dialog", { name: "Purchase entry preview", exact: true });
    await expect(preview.locator("article h1")).toHaveText("Purchase invoice");
    await capture("2965:39205", "The original posted purchase invoice displays its read-only paper, invoice amounts and share action.", preview);
    await checkInvoiceShare(page, preview, (dialog: Locator) => capture("2873:92213", "Authorized owner opened the saved invoice, handed the original PDF to a browser test adapter, downloaded identical bytes and returned to the invoice. Also verified the unsupported-device fallback.", dialog));
    await preview.getByRole("button", { name: "Done", exact: true }).click();
    await expect(page.getByRole("button", { name: "Share purchase files", exact: true })).toBeVisible();
    assert.deepEqual(writes, []);
    console.log("PASS authenticated purchase register, three exclusive selections, empty and matching searches, original details and restored search. No purchase writes.");
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error.message.split("Call log:")[0]); process.exitCode = 1; });
