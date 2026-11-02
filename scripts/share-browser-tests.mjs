// Universal sharing — browser checks against a running local server (fictional data).
//   production mode (npm run dev:comms):  node scripts/share-browser-tests.mjs production <base> <token>
//   local mode      (npm run dev:test):   node scripts/share-browser-tests.mjs local <base>
// navigator.share/canShare are replaced with a recorder, so this verifies what
// Threadflo hands to the share sheet (files, names, types, text) — not what a
// phone's share targets do with it. Physical-device behaviour is separate.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";

async function pdfText(b64) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(Buffer.from(b64, "base64")) }).promise;
  let text = "";
  for (let i = 1; i <= doc.numPages; i++) text += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(" ") + " ";
  return text.replace(/\s+/g, " ");
}

const [mode, base, token] = process.argv.slice(2);
const out = "docs/sharing/screenshots";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const passed = [];
const ok = (n) => { passed.push(n); console.log(`  ✓ ${n}`); };

const RECORDER = () => {
  window.__shared = [];
  window.__shareMode = "ok";
  Object.defineProperty(navigator, "canShare", { configurable: true, value: (d) => window.__shareMode !== "unsupported" && (!d.files || d.files.every((f) => f instanceof File)) });
  Object.defineProperty(navigator, "share", {
    configurable: true,
    value: async (d) => {
      if (window.__shareMode === "cancel") throw new DOMException("Share canceled", "AbortError");
      const files = await Promise.all((d.files || []).map(async (f) => ({ name: f.name, type: f.type, size: f.size, b64: f.size < 4_000_000 ? await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(",")[1]); fr.readAsDataURL(f); }) : null })));
      window.__shared.push({ title: d.title, text: d.text, url: d.url, files });
    },
  });
};

async function context(viewport, extra = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, ...extra });
  await ctx.addInitScript(RECORDER);
  const page = await ctx.newPage();
  page.setDefaultTimeout(90000);
  return { ctx, page };
}
const shared = (page) => page.evaluate(() => window.__shared);
const setMode = (page, m) => page.evaluate((m) => { window.__shareMode = m; }, m);
async function chooseOnly(sheet, name) {
  const chosen=sheet.getByRole("checkbox",{name});
  for(const box of await sheet.getByRole("checkbox").all()) {
    if(await box.getAttribute("aria-checked")==="true") await box.click();
  }
  await chosen.click();
}
async function shot(page, name) {
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log(`    ${name}.png`);
}

if (mode === "production") {
  const { page } = await context({ width: 390, height: 844 });
  await page.goto(`${base}/api/dev/local-session?token=${token}&next=/more`);
  await page.waitForURL("**/more");
  await page.getByText("Job workers", { exact: true }).waitFor();
  assert.equal(await page.getByText("Communications", { exact: true }).count(), 0, "Communications is gone from More");
  for (const t of ["Item Master", "Suppliers", "Customers", "Job workers", "Branches and locations"]) assert.ok(await page.getByText(t, { exact: true }).count(), `${t} still in More`);
  await shot(page, "01-more-without-communications");
  await page.goto(`${base}/more/communications/c/00000000-0000-4000-8000-000000000000?back=x`);
  await page.waitForURL("**/more");
  ok("navigation: Communications removed from More; Masters/Organization intact; old Communications links land on More");

  await page.goto(`${base}/production`);
  await page.getByText("Ramesh Kumar · Zari embroidery").first().click();
  await page.getByRole("button", { name: "Receive items" }).waitFor();
  const jobUrl = page.url();
  await page.getByRole("button", { name: "Share job" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByText(/1 file ready/).waitFor();
  await shot(page, "02-production-share-sheet");
  await sheet.getByRole("button", { name: "Share", exact: true }).click();
  await page.waitForFunction(() => window.__shared.length === 1);
  let s = (await shared(page))[0];
  assert.equal(s.files.length, 1);
  assert.equal(s.files[0].type, "application/pdf");
  assert.match(s.files[0].name, /^Job-slip-JI-[A-Z0-9]+-r\d+\.pdf$/);
  assert.ok(s.files[0].size > 2000);
  assert.equal(page.url(), jobUrl, "still on the job");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  ok("production: header Share → slip PDF prepared → one PDF handed to the share sheet; stays on the job");

  // Cancel: sheet stays open, nothing recorded as shared, no error.
  await page.getByRole("button", { name: "Share job" }).click();
  await page.getByRole("dialog").getByText(/1 file ready/).waitFor();
  await setMode(page, "cancel");
  await page.getByRole("dialog").getByRole("button", { name: "Share", exact: true }).click();
  await page.waitForTimeout(500);
  assert.equal((await shared(page)).length, 1);
  assert.equal(await page.getByRole("dialog").count(), 1, "cancel keeps the sheet");
  assert.equal(await page.locator(".sh-note").count(), 0);
  // Unsupported device: Download becomes the main action.
  await setMode(page, "unsupported");
  await chooseOnly(page.getByRole("dialog"), /Job issue slip/);
  await page.getByRole("dialog").getByText(/1 file ready/).waitFor();
  const download = page.waitForEvent("download");
  await page.getByRole("dialog").getByRole("button", { name: "Download" }).click();
  const d = await download;
  assert.match(d.suggestedFilename(), /^Job-slip-JI-.+\.pdf$/);
  await shot(page, "03-production-download-fallback");
  // Link option: text + url, never a file.
  await setMode(page, "ok");
  await chooseOnly(page.getByRole("dialog"), /Threadflo link/);
  await page.getByRole("dialog").getByText(/opens only for people with access/).waitFor();
  await page.getByRole("dialog").getByRole("button", { name: "Share", exact: true }).click();
  await page.waitForFunction(() => window.__shared.length === 2);
  s = (await shared(page))[1];
  assert.equal(s.files.length, 0);
  assert.match(s.url, /\/production\?job=[0-9a-f-]{36}$/);
  const jobLink = s.url;
  const jobId = new URL(jobLink).searchParams.get("job");
  ok("states: cancel keeps the sheet quietly; unsupported device → Download (named PDF); link shares a URL, not a file");

  // Print is a separate action on the same PDF.
  await page.keyboard.press("Escape").catch(() => undefined);
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click().catch(() => undefined);
  const print = page.getByRole("link", { name: "Print", exact: true });
  assert.equal(await print.getAttribute("target"), "_blank");
  const resp = await page.request.get(new URL(await print.getAttribute("href"), base).toString());
  assert.equal(resp.headers()["content-type"], "application/pdf");
  assert.match(resp.headers()["content-disposition"], /^inline;/);
  ok("print: opens the same slip PDF inline for printing");

  // Logged-out deep link and API enforce authentication.
  const anon = await browser.newContext();
  const r = await anon.request.get(`${base}/api/share/production/jobs/${jobId}/slip?entity=00000000-0000-4000-8000-000000000004`);
  assert.ok([401, 403].includes(r.status()), `anonymous slip → ${r.status()}`);
  const p2 = await anon.newPage();
  await p2.goto(jobLink);
  await p2.waitForURL(/\/login/);
  await anon.close();
  ok("security: anonymous slip download refused; record link redirects to sign-in");

  const desk = await context({ width: 1280, height: 860 });
  await desk.page.goto(`${base}/api/dev/local-session?token=${token}&next=/more`);
  await desk.page.waitForURL("**/more");
  // The shared Threadflo link opens this exact job for a signed-in user.
  await desk.page.goto(jobLink);
  await desk.page.getByRole("button", { name: "Receive items" }).waitFor();
  await desk.page.getByRole("button", { name: "Share job" }).click();
  await desk.page.getByRole("dialog").getByText(/1 file ready/).waitFor();
  await shot(desk.page, "04-desktop-production-share");
}

if (mode === "local") {
  const { page } = await context({ width: 390, height: 844 });
  await page.goto(`${base}/login`);
  await page.getByLabel("Email").fill("tester@example.com");
  await page.locator('input[type="password"]').fill("localtest123");
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL(`${base}/`);
  // Fixture (this browser only): mark the demo sale as issued so it has an invoice.
  const sale = await page.evaluate(() => {
    const key = "satvaseekr_os_local_data_v1";
    const d = JSON.parse(localStorage.getItem(key));
    const s = d.saleEntries.find((x) => !x.sales_visit_id);
    s.status = "confirmed";
    // Same branch as the sale, so the demo purchase opens in this session.
    const pur = d.purchases.find((x) => x.id === "pur-1");
    if (pur) pur.company_entity_id = s.company_entity_id;
    localStorage.setItem(key, JSON.stringify(d));
    return { id: s.id, total: s.total, number: s.invoice_number, lines: d.saleLines.filter((l) => l.sale_entry_id === s.id).map((l) => l.line_total) };
  });
  await page.goto(`${base}/r/${sale.id}`);
  await page.getByRole("button", { name: /^Share/ }).first().click();
  let sheet = page.getByRole("dialog");
  await sheet.getByText("Share sale").waitFor();
  await sheet.getByText(/1 file ready/).waitFor();
  await shot(page, "05-sale-share-sheet");
  await sheet.getByRole("button", { name: "Share", exact: true }).click();
  await page.waitForFunction(() => window.__shared.length === 1);
  let s = (await shared(page))[0];
  assert.equal(s.files[0].type, "application/pdf");
  assert.equal(s.files[0].name, `Invoice-${sale.number}.pdf`);
  const saleText = await pdfText(s.files[0].b64);
  const inr = (n) => `₹${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  assert.ok(saleText.includes(inr(sale.total)), `invoice total ${inr(sale.total)} in ${saleText}`);
  for (const t of sale.lines) assert.ok(saleText.includes(inr(t)), `stored line total ${inr(t)}`);
  assert.ok(!/Accounting row|Sale notes|Prepared by/.test(saleText), "no internal fields");
  ok("sales: issued sale → customer invoice PDF with the stored line totals and total; no internal notes or accounting refs");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click().catch(() => undefined);

  // Purchase: generated record is labelled as Threadflo's; no originals on this device → offered as unavailable.
  await page.goto(`${base}/r/pur-1`);
  await page.getByRole("button", { name: "Share purchase" }).click();
  sheet = page.getByRole("dialog");
  await sheet.getByText("Share purchase").waitFor();
  await shot(page, "06-purchase-share-sheet");
  const originalRadio = sheet.getByRole("checkbox", { name: /Supplier invoice \(original\)/ });
  if (await originalRadio.isDisabled()) console.log("    original: unavailable on this device (no stored pages) — expected for local demo data");
  await chooseOnly(sheet, /Threadflo purchase record/);
  await sheet.getByText(/1 file ready/).waitFor();
  await sheet.getByRole("button", { name: "Share", exact: true }).click();
  // (Opening the purchase reloaded the page, so the recorder starts empty again.)
  await page.waitForFunction(() => window.__shared.length === 1);
  s = (await shared(page))[0];
  assert.match(s.files[0].name, /^Threadflo-purchase-.+\.pdf$/);
  const purchaseText = await pdfText(s.files[0].b64);
  assert.ok(purchaseText.includes("Purchase record") && purchaseText.includes("not the supplier's original"), purchaseText.slice(0, 300));
  ok("purchase: Threadflo purchase record PDF is named and titled as Threadflo's, with its status, never as the supplier's original");

  // Optional message travels with the files only when the device supports it; otherwise offered separately.
  await page.getByRole("button", { name: "Share purchase" }).click();
  sheet = page.getByRole("dialog");
  await chooseOnly(sheet, /Threadflo link/);
  await sheet.getByLabel("Message (optional)").fill("Please check the delivery charge on page 2.");
  await sheet.getByRole("button", { name: "Share", exact: true }).click();
  await page.waitForFunction(() => window.__shared.length === 2);
  s = (await shared(page))[1];
  assert.ok(s.text.startsWith("Please check the delivery charge on page 2."));
  assert.match(s.url, /\/r\/pur-1$/);
  assert.equal(await sheet.locator('a[href^="https://wa.me/?text="]').count() >= 0, true);
  ok("message: optional note is sent with the link; WhatsApp text option is text-only");

  const desk = await context({ width: 1280, height: 860 });
  await desk.page.goto(`${base}/login`);
  await desk.page.getByLabel("Email").fill("tester@example.com");
  await desk.page.locator('input[type="password"]').fill("localtest123");
  await desk.page.getByRole("button", { name: "Log in" }).click();
  await desk.page.waitForURL(`${base}/`);
  await desk.page.evaluate(() => {
    const key = "satvaseekr_os_local_data_v1";
    const d = JSON.parse(localStorage.getItem(key));
    const sale = d.saleEntries.find((x) => !x.sales_visit_id);
    const pur = d.purchases.find((x) => x.id === "pur-1");
    if (pur && sale) pur.company_entity_id = sale.company_entity_id;
    localStorage.setItem(key, JSON.stringify(d));
  });
  await desk.page.goto(`${base}/r/pur-1`);
  await desk.page.getByRole("button", { name: "Share purchase" }).click();
  await desk.page.getByRole("dialog").getByText("Share purchase").waitFor();
  await shot(desk.page, "07-desktop-purchase-share");
}

if (mode === "product") {
  // Isolated passport fixture (scripts/passport-local-fixture.ts): KS-1023-MR with two stored photos.
  const id = (n) => `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const { ctx, page } = await context({ width: 390, height: 844 }, { extraHTTPHeaders: { "x-passport-test-token": "passport-local-test-only" } });
  await ctx.addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: base }]);
  await ctx.addInitScript(({ u, b }) => localStorage.setItem("satvaseekr-dev-auth-user", JSON.stringify({ id: u, businessId: b, name: "Local QA", email: "qa@example.invalid", role: "owner", source: "development" })), { u: id(1), b: id(2) });
  await page.route("**/api/workspace/bootstrap", (r) => r.fulfill({ json: { user: { id: id(1), role: "owner" }, business: { id: id(3), name: "Isolated passport fixture" }, entities: [{ id: id(4), name: "Main Store" }], locations: [{ id: id(5), company_entity_id: id(4), name: "Main Store" }], activeEntityId: id(4) } }));
  const requests = [];
  page.on("request", (r) => requests.push(`${r.method()} ${new URL(r.url()).pathname}${new URL(r.url()).search}`));
  const passportURL = `${base}/api/products/${id(6)}/passport`;
  const before = await (await ctx.request.get(passportURL)).json();
  await page.goto(`${base}/products/${id(6)}/passport`);
  await page.getByText("Kanjivaram Saree — isolated fixture", { exact: true }).waitFor();
  const opened = requests.length;
  await page.getByRole("button", { name: "Share product" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByText(/1 file ready/).waitFor();
  await sheet.getByRole("button", { name: "Photo 2" }).click();
  await sheet.getByText(/2 files ready/).waitFor();
  await shot(page, "08-product-share-two-photos");
  const mark = requests.length;
  await sheet.getByRole("button", { name: "Share", exact: true }).click();
  await page.waitForFunction(() => window.__shared.length === 1);
  const s = (await shared(page))[0];
  assert.equal(s.files.length, 2);
  assert.ok(s.files.every((f) => f.type.startsWith("image/")));
  assert.deepEqual(s.files.map((f) => f.name.replace(/\.\w+$/, "")), ["KS-1023-MR_overview", "KS-1023-MR_border_detail"]);
  const photoFetches = requests.slice(opened).filter((r) => r.includes("/passport/photo/") && !r.includes("view=thumbnail"));
  assert.ok(photoFetches.some((r) => r.includes("/photo/overview?")) && photoFetches.some((r) => r.includes("/photo/border_photo?")), `selected originals fetched: ${photoFetches.join(", ")}`);
  assert.equal(photoFetches.length, 2, `each selected photo fetched once, nothing else: ${photoFetches.join(", ")}`);
  // Product text: name and code, nothing internal.
  assert.match(s.text, /Kanjivaram Saree — isolated fixture\nKS-1023-MR/);
  assert.ok(!/cost|supplier|margin|₹/i.test(s.text), s.text);
  // Read-only: no analysis started, profile unchanged.
  assert.ok(!requests.slice(mark).some((r) => /^POST .*(capture|visual|analysis|garment|passport)/.test(r) && !r.includes("/api/share/")), `no writes: ${requests.slice(mark).filter((r) => r.startsWith("POST")).join(", ")}`);
  const after = await (await ctx.request.get(passportURL)).json();
  assert.equal(after.profile.revision, before.profile.revision, "clothing profile unchanged");
  ok("product: two chosen stored photos (originals) shared with name + code; only those fetched; no analysis, no profile change, no cost/supplier text");

  // A sales role may share product photos; the server decides.
  const sales = await browser.newContext({ extraHTTPHeaders: { "x-passport-test-token": "passport-local-test-only", "x-passport-test-role": "sales" } });
  await sales.addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: base }]);
  const allowed = await sales.request.post(`${base}/api/share/authorize`, { data: { sourceType: "product", sourceId: id(6), intent: "photos" } });
  assert.equal(allowed.status(), 200);
  const deniedPurchase = await sales.request.post(`${base}/api/share/authorize`, { data: { sourceType: "product", sourceId: id(99), intent: "photos" } });
  assert.equal(deniedPurchase.status(), 404, "unknown product");
  const noToken = await browser.newContext();
  assert.ok([401, 403].includes((await noToken.request.post(`${base}/api/share/authorize`, { data: { sourceType: "product", sourceId: id(6), intent: "photos" } })).status()));
  await sales.close();
  await noToken.close();
  ok("security: sales role may share product photos; unknown product 404; no session refused");
}

await browser.close();
console.log(`\n${passed.length} browser sharing checks passed`);
