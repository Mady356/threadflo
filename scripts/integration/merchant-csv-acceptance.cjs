/* Real GoTrue, Mailpit, PostgREST and Chromium. Usage:
 * node --import tsx scripts/integration/merchant-csv-acceptance.cjs <local-status.json> <evidence-directory>
 * Start the app on 127.0.0.1:3271 with email confirmation enabled in local Supabase. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { resolve } = require("node:path");
const { randomUUID } = require("node:crypto");
const { createClient } = require("@supabase/supabase-js");
const { chromium } = require("playwright");
const { firstTransactions } = require("./merchant-first-transactions.cjs");
const raw = require(resolve(process.argv[2]));
const output = resolve(process.argv[3]);
const base = process.env.THREADFLO_MERCHANT_ACCEPTANCE_ORIGIN || "http://127.0.0.1:3271";
assert(["http://127.0.0.1:3271", "http://127.0.0.1:3273"].includes(base));
const mail = raw.MAILPIT_URL || raw.INBUCKET_URL;
for (const url of [raw.API_URL, raw.DB_URL, mail]) assert.equal(new URL(url).hostname, "127.0.0.1");
const admin = createClient(raw.API_URL, raw.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const results = {};
const must = (response) => {
  if (response.error) throw new Error(response.error.message);
  return response.data;
};
async function record(caseName, detail = true) {
  results[caseName] = detail;
  await fs.writeFile(resolve(output, "results.json"), JSON.stringify(results, null, 2) + "\n");
  console.log("PASS " + caseName);
}
async function payload(response) {
  const data = await response.json();
  assert(response.ok(), response.status() + " " + (data.error || "unexpected response"));
  return data;
}
async function mailLink(email, subject) {
  for (let i = 0; i < 60; i++) {
    const messages = await (await fetch(mail + "/api/v1/messages")).json();
    const message = messages.messages.find(row => subject.test(row.Subject) && row.To.some(to => to.Address === email));
    if (message) {
      const detail = await (await fetch(mail + "/api/v1/message/" + message.ID)).json();
      const target = detail.Text?.match(/https?:\/\/[^\s<>)]+/)?.[0] || detail.HTML?.match(/href="(https?:\/\/[^"]+)"/)?.[1];
      assert(target, "email verification link");
      const url = new URL(target.replaceAll("&amp;", "&"));
      assert.equal(url.hostname, "127.0.0.1");
      return url.toString();
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error("Mailpit did not receive " + subject);
}

const masterUrl = (entity, kind, id, extra = {}) =>
  base + "/api/workspace/master-imports?" + new URLSearchParams({ entity, kind, id, ...extra });
const reportStates = result => result.rows.reduce((counts, row) => {
  counts[row.state] = (counts[row.state] || 0) + 1;
  return counts;
}, {});
async function review(request, entity, kind, text, id = randomUUID()) {
  return payload(await request.post(masterUrl(entity, kind, id, { action: "review", file: "catalogue.csv" }), {
    data: Buffer.from(text),
    headers: { "Content-Type": "text/csv" },
  }));
}
async function confirm(request, entity, job) {
  let result = job;
  for (let batch = 0; batch < 26; batch++) {
    result = await payload(await request.post(masterUrl(entity, job.kind, job.id, { action: "confirm" })));
    if (!result.rows.some(row => row.state === "pending")) return result;
  }
  throw new Error("The job remained pending after 26 bounded requests");
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const diagnostics = new Set();
  async function session() {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      return url.hostname === "127.0.0.1" || /^(data|blob):$/.test(url.protocol) ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(120_000);
    page.on("pageerror", error => diagnostics.add(error.message));
    return { context, page, request: context.request };
  }
  async function signup(label) {
    const client = await session();
    const { page, request } = client;
    const email = "csv-" + randomUUID() + "@threadflo.test";
    const password = "Local-" + randomUUID() + "!";
    await page.goto(base + "/signup");
    await page.getByLabel("Your name").fill("Synthetic Owner");
    await page.getByLabel("Organization name").fill("Synthetic " + label);
    await page.locator("input[type=email]").fill(email);
    await page.locator("input[autocomplete=new-password]").fill(password);
    await page.getByRole("button", { name: "Create organization", exact: true }).click();
    await page.getByRole("heading", { name: "Check your email" }).waitFor();
    const link = await mailLink(email, /confirm|verify/i);
    await page.goto(link);
    const me = (await payload(await request.get(base + "/api/auth/me"))).user;
    assert(me?.businessId);
    const group = must(await admin.from("business_groups").select("id").or("auth_business_id.eq." + me.businessId + ",id.eq." + me.businessId).single()).id;
    const branch = must(await admin.from("company_entities").select("id").eq("business_group_id", group).limit(1).single()).id;
    const location = must(await admin.from("inventory_locations").select("id").eq("company_entity_id", branch).limit(1).single()).id;
    return { ...client, email, password, group, branch, location, business: me.businessId, actor: me.id };
  }

  async function login({ page }, email, password) {
    await page.goto(base + "/login");
    await page.locator("input[type=email]").fill(email);
    await page.locator("input[autocomplete=current-password]").fill(password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.waitForURL(url => url.pathname !== "/login");
  }
  const openImport = page => page.goto(base + "/more/import-export");
  const content = "Name,Code,Category,Fabric,Colour,Size,HSN,Unit,Price\r\n";
  const original = '"Kora, नीला",00042,Fabric,Cotton,Blue,,052010,m,"₹1,23,456.70"\r\n';
  try {
    const owner = await signup("CSV Atelier");
    const { page, request, branch, location, group } = owner;
    const bridgeDownload = base + "/api/bridge/download/windows/0.5.1";
    const anonymous = await session();
    const anonDownload = await anonymous.request.get(bridgeDownload, { maxRedirects: 0 });
    assert.equal(anonDownload.status(), 401);
    const unavailableDownload = await request.get(bridgeDownload, { maxRedirects: 0 });
    assert.equal(unavailableDownload.status(), 404);
    assert.equal(unavailableDownload.headers()["cache-control"], "private, no-store");
    assert.equal(unavailableDownload.headers().location, undefined);
    await anonymous.context.close();
    await record("no Windows installer is served without an approved release");
    await record("registration, Mailpit verification, business and default branch");
    const secondPlace = randomUUID();
    assert.equal((await payload(await request.post(base + "/api/workspace/locations", {
      data: { entity: branch, id: secondPlace, name: "Synthetic Receiving", note: "Merchant created" },
    }))).id, secondPlace);
    await record("merchant creates godown through workspace");

    const beforeLedger = must(await admin.from("accounting_transactions").select("id").eq("business_group_id", group));
    await openImport(page);
    await page.getByLabel("Choose CSV file").setInputFiles({ name: "catalogue.csv", mimeType: "text/csv", buffer: Buffer.from("\uFEFF" + content + original) });
    await page.getByText("Review before confirming").waitFor();
    assert.equal(must(await admin.from("products").select("id").eq("business_group_id", group)).length, 0);
    await page.getByRole("button", { name: "Confirm 1 row" }).click();
    await page.getByText("1 item imported", { exact: true }).waitFor();
    await page.screenshot({ path: resolve(output, "complete.png") });
    const saved = must(await admin.from("products").select("id,title,fabric,metadata").eq("business_group_id", group).single());
    assert.equal(saved.metadata.business_product_code, "00042");
    assert.equal(saved.metadata.hsn_sac, "052010");
    assert.equal(saved.metadata.gst_inclusive_retail_rate, 123456.7);
    assert.equal(saved.fabric, "Cotton");
    assert.equal(saved.title, "Kora, नीला");
    await record("item review and PostgreSQL persistence preserve UTF-8, code, HSN, attributes and INR");

    await page.getByRole("button", { name: "Done", exact: true }).click();
    const extra = "Other synthetic item,C-NEW,Generic,,,L,,pcs,75\r\n";
    const invalid = "=1+1,INVALID,Generic,,,,,pcs,-5\r\n";
    await page.getByLabel("Choose CSV file").setInputFiles({
      name: "catalogue.csv", mimeType: "text/csv", buffer: Buffer.from(content + original + extra + invalid),
    });
    await page.getByRole("button", { name: "Confirm 1 row" }).click();
    await page.getByText("2 rows were not created.", { exact: true }).waitFor();
    await page.screenshot({ path: resolve(output, "partial.png") });
    const correctionDownload = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download 1 row to correct" }).click();
    const correction = await fs.readFile(await (await correctionDownload).path(), "utf8");
    assert(correction.startsWith("\uFEFF") && correction.includes('"\'=1+1"') && correction.includes("non-negative INR price"));
    await record("partial result and spreadsheet-safe correction download");

    await page.getByRole("button", { name: "Done", exact: true }).click();
    const lostPattern = /\/api\/workspace\/master-imports\?.*action=confirm/;
    let committed = false;
    await page.route(lostPattern, async route => {
      const response = await route.fetch();
      committed = response.ok();
      await route.abort("connectionreset");
    }, { times: 1 });
    await page.getByLabel("Choose CSV file").setInputFiles({
      name: "catalogue.csv", mimeType: "text/csv", buffer: Buffer.from("Name,Code\nLost response item,CSV-LOST\n"),
    });
    await page.getByRole("button", { name: "Confirm 1 row" }).click();
    await page.getByText("Import not yet confirmed", { exact: true }).waitFor();
    assert(committed, "database response was discarded after the real commit");
    await page.screenshot({ path: resolve(output, "interrupted.png") });
    await page.reload();
    await page.getByRole("button", { name: "Check previous import" }).click();
    await page.getByText("1 item imported", { exact: true }).waitFor();
    await record("lost confirmation recovered from original durable ID after reload");

    const suppliers = await review(request, branch, "supplier", 'Name,Phone,City,GSTIN,Notes\n"Synthetic Mill",011-23456789,"Pune\nWest",27ABCDE1234F1Z5,"Line 1\nLine 2"\n');
    const customers = await review(request, branch, "customer", 'Name,Phone,City,GSTIN,Type\nSynthetic Buyer,+91 98765 01234,Pune,,Wholesale\n');
    const supplier = await confirm(request, branch, suppliers);
    const customer = await confirm(request, branch, customers);
    assert.deepEqual(reportStates(supplier), { created: 1 });
    assert.deepEqual(reportStates(customer), { created: 1 });
    assert.equal(must(await admin.from("external_parties").select("phone,location,notes").eq("business_group_id", group).eq("name","Synthetic Mill").single()).location, "Pune\nWest");
    assert.equal(must(await admin.from("customers").select("phone").eq("business_group_id", group).eq("name","Synthetic Buyer").single()).phone, "9876501234");
    await record("supplier and customer persisted in their canonical masters");

    const raceCsv = "Name,Code\nSynthetic race,CSV-RACE\n";
    const [first, next] = await Promise.all([review(request, branch, "items", raceCsv), review(request, branch, "items", raceCsv)]);
    const [a, b] = await Promise.all([confirm(request, branch, first), confirm(request, branch, next)]);
    assert.deepEqual([a.rows[0].state, b.rows[0].state].sort(), ["created", "exists"]);
    assert.equal((await confirm(request, branch, a)).rows[0].id, a.rows[0].id);
    const conflict = await confirm(request, branch, await review(request, branch, "items", "Name,Code\nDifferent title,CSV-RACE\n"));
    assert.equal(conflict.rows[0].state, "correction");
    await record("concurrent distinct import IDs, same-ID replay and identity conflict");

    const fresh = await session();
    await login(fresh, owner.email, owner.password);
    const purchase = await payload(await fresh.request.get(base + "/api/purchase-invoices/items?" + new URLSearchParams({ entity: branch, q: "00042", exact: "1" })));
    assert(purchase.rows.some(row => row.id === saved.id));
    const sale = await payload(await fresh.request.get(base + "/api/sales/catalogue?" + new URLSearchParams({ entity: branch, location, code: "00042" })));
    assert(sale.items.some(row => row.product.id === saved.id && row.stock.here === 0));
    const directory = await payload(await fresh.request.get(base + "/api/item-master?" + new URLSearchParams({ entity: branch, q: "00042" })));
    assert(directory.rows.some(row => row.id === saved.id));
    const purchaseSupplier = await payload(await fresh.request.get(base + "/api/purchase-invoices/masters?kind=supplier&q=Synthetic%20Mill"));
    assert(purchaseSupplier.records.some(row => row.name === "Synthetic Mill"));
    const customerDirectory = await payload(await fresh.request.get(base + "/api/workspace/customers?" + new URLSearchParams({ entity: branch, q: "Synthetic Buyer" })));
    assert(customerDirectory.customers.some(row => row.name === "Synthetic Buyer"));
    assert.deepEqual(must(await admin.from("accounting_transactions").select("id").eq("business_group_id", group)), beforeLedger);
    assert.equal(must(await admin.from("inventory_units").select("id").eq("product_id", saved.id)).length, 0);
    await record("fresh authenticated session sees Masters, Purchase and Sales, with no stock or accounting writes");
    const other = await signup("CSV Independent Business");
    const denied = await other.request.get(masterUrl(branch, suppliers.kind, suppliers.id));
    assert.equal(denied.status(), 403);
    assert.equal((await other.request.get(base + "/api/workspace/product-export?entity=" + branch)).status(), 403);
    const unreadable = await other.request.get(masterUrl(other.branch, suppliers.kind, suppliers.id));
    assert.equal(unreadable.status(), 404);
    await record("cross-business reads and exports denied");

    const failures = [];
    let staffStep = "first invitation";
    if (process.env.LOCAL_STAFF_TEST_OTP) try {
      const staff = await session();
      const testPhone = process.env.LOCAL_STAFF_TEST_PHONE || "12025550104";
      assert(/^1202555010[0-9]$/.test(testPhone), "Use a reserved synthetic phone number");
      async function invite(sender) {
        const batch = await payload(await sender.request.post(base + "/api/onboarding/invitations", {
          data: { members: [{ fullName: "Synthetic Staff", phone: "+" + testPhone, role: "sales" }] },
        }));
        const invite = batch.invitations[0];
        assert(invite.joinPath, "Invitation returns a copyable link");
        const join = new URL(invite.joinPath);
        assert(["127.0.0.1", "localhost"].includes(join.hostname) && join.port === new URL(base).port);
        await staff.page.goto(base + join.pathname);
        const country = staff.page.getByLabel("Country");
        const phone = staff.page.getByLabel("Phone number");
        await country.selectOption("1");
        await phone.fill(testPhone.slice(1));
        assert.equal(await country.inputValue(), "1");
        assert.equal(await phone.inputValue(), testPhone.slice(1));
        const otpSent = staff.page.waitForResponse(response => /\/invitations\/[^/]+\/otp$/.test(new URL(response.url()).pathname));
        await staff.page.getByRole("button", { name: "Send OTP" }).click();
        assert((await payload(await otpSent)).sent);
        await staff.page.getByLabel("6-digit code").fill(process.env.LOCAL_STAFF_TEST_OTP);
        const accepted = staff.page.waitForResponse(response => /\/invitations\/[^/]+\/accept$/.test(new URL(response.url()).pathname));
        await staff.page.getByRole("button", { name: "Verify and join" }).click();
        await payload(await accepted);
        await staff.page.getByRole("heading", { name: /You joined/ }).waitFor();
      }
      await invite(owner);
      await record("staff accepts invitation through Supabase local test OTP");
      assert.equal((await staff.request.get(masterUrl(branch, suppliers.kind, suppliers.id))).status(), 403);
      assert.equal((await staff.request.get(base + "/api/workspace/product-export?entity=" + branch)).status(), 403);
      assert.equal((await staff.request.get(bridgeDownload, { maxRedirects: 0 })).status(), 403);
      const me = (await payload(await staff.request.get(base + "/api/auth/me"))).user;
      assert.equal(me.role, "sales");
      assert.equal(me.businessId, owner.business);
      const available = await payload(await staff.request.get(base + "/api/sales/catalogue?entity=" + branch + "&location=" + location + "&code=00042"));
      assert(available.items.some(row => row.product.id === saved.id));
      await record("joined Sales staff can use Sales but cannot import, read the owner's import or export");
      staffStep = "second invitation";
      await new Promise(resolve => setTimeout(resolve, 31_000));
      await invite(other);
      staffStep = "open Team from the invitation";
      await staff.page.getByRole("link", { name: "Open Team & businesses" }).click();
      staffStep = "select the additional business";
      const switched = staff.page.waitForResponse(response =>
        response.request().method() === "POST" && new URL(response.url()).pathname === "/api/team/active");
      await staff.page.getByLabel("Business open now").selectOption(other.business);
      assert.equal((await payload(await switched)).businessId, other.business);
      const switchedMe = (await payload(await staff.request.get(base + "/api/auth/me"))).user;
      assert.equal(switchedMe.businessId, other.business);
      assert.equal((await staff.request.get(base + "/api/sales/catalogue?entity=" + branch + "&location=" + location)).status(), 403);
      await record("staff switches between two accepted invitations with old branch access denied");
    } catch (error) {
      const failure = `Staff acceptance (${staffStep}): ${error.message.split("Call log:")[0].trim()}`;
      failures.push(failure);
      console.error(failure);
    }

    // Use the real import endpoint to build a catalogue beyond the PostgREST cap.
    for (const [start, size] of [[0, 500], [500, 500], [1000, 5]]) {
      const rows = Array.from({ length: size }, (_, offset) => {
        const n = start + offset;
        return "Synthetic scale " + n + ",SCALE-" + n;
      });
      const job = await review(request, branch, "items", "Name,Code\n" + rows.join("\n") + "\n");
      assert.deepEqual(reportStates(await confirm(request, branch, job)), { created: size });
    }
    // Leave the export screen open before a later authoritative write.
    await openImport(page);
    const exportButton = page.getByRole("button", { name: "Products to CSV", exact: true });
    await exportButton.waitFor();
    const later = await confirm(request, branch, await review(request, branch, "items",
      "Name,Code\nSynthetic item saved after opening export,EXPORT-LATE\n"));
    assert.deepEqual(reportStates(later), { created: 1 });
    const exportDownload = page.waitForEvent("download");
    await exportButton.click();
    const csv = await fs.readFile(await (await exportDownload).path(), "utf8");
    assert(csv.includes('"EXPORT-LATE"'));
    await record("already-open export includes the item saved after the screen opened");
    const expectedProducts = [];
    for (let start = 0; ; start += 250) {
      const rows = must(await admin.from("products").select("id").eq("business_group_id", group).neq("status", "archived").order("id").range(start, start + 249));
      expectedProducts.push(...rows.map(row => row.id));
      if (rows.length < 250) break;
    }
    const exportedIds = Array.from(csv.matchAll(/^"([a-f0-9-]{36})","[a-f0-9-]{36}"/gm), match => match[1]);
    assert.deepEqual(exportedIds, expectedProducts);
    assert(csv.includes('"00042"') && csv.includes('"052010"') && csv.includes('"123456.7"'));
    assert(!csv.split("\r\n", 1)[0].includes("Stock"));
    await record("authoritative CSV beyond the 1,000-row cap matches PostgreSQL IDs", expectedProducts.length);
    const linked = await confirm(request, branch, await review(request, branch, "items",
      "Name,Code,Category,Unit,Size,Price,Supplier GSTIN,Supplier article code\n" +
      "First synthetic garment,CSV-FIRST-LINKED,Garment,pcs,L,75,27ABCDE1234F1Z5,SYN-01\n"));
    assert.deepEqual(reportStates(linked), { created: 1 });
    const product = must(await admin.from("products").select("id,title,category,metadata,supplier_id")
      .eq("business_group_id", group).eq("id",linked.rows[0].id).single());
    assert.equal(product.supplier_id, supplier.rows[0].id);
    await record("imported design retains its explicit supplier article mapping");
    const post = (path, data) => request.post(base + path, { data, timeout: 120_000 }).then(payload);
    const get = path => request.get(base + path, { timeout: 120_000 }).then(payload);
    const saveDraft = data => request.put(base + "/api/visual-decomposition/draft", { data, timeout: 120_000 }).then(payload);
    try {
      await firstTransactions({ post, get, saveDraft, admin, must, owner, supplier: supplier.rows[0].id, customer: customer.rows[0].id, product, record });
    } catch (error) { failures.push("First transactions: " + error.message); }
    await fresh.page.goto(base + "/more");
    await fresh.page.getByRole("button", { name: "Account and administration" }).click();
    await fresh.page.getByText("Log out", { exact: true }).click();
    await fresh.page.waitForURL(url => url.pathname === "/login");
    assert.equal((await fresh.request.get(masterUrl(branch, suppliers.kind, suppliers.id))).status(), 401);
    await record("logout denies the durable read");

    try {
      await fresh.page.goto(base + "/login");
      await fresh.page.getByRole("button", { name: "Log in", exact: true }).waitFor();
      await fresh.page.locator("input[type=email]").fill(owner.email);
      const recoveryRequested = fresh.page.waitForResponse(response =>
        new URL(response.url()).pathname.endsWith("/auth/v1/recover"), { timeout: 20_000 });
      await fresh.page.getByRole("button", { name: "Forgot password" }).click();
      assert((await recoveryRequested).ok(), "GoTrue accepted the password recovery request");
      const recovery = await mailLink(owner.email, /reset|recover/i);
      await fresh.page.goto(recovery);
      const reset = "Reset-" + randomUUID() + "!";
      await fresh.page.getByLabel("New password").fill(reset);
      const changed = fresh.page.waitForResponse(response =>
        response.request().method() === "PUT" && new URL(response.url()).pathname.endsWith("/auth/v1/user"));
      await fresh.page.getByRole("button", { name: "Update password" }).click();
      assert((await changed).ok(), "GoTrue updated the password");
      const auth = createClient(raw.API_URL, raw.ANON_KEY, { auth: { persistSession: false } });
      assert(must(await auth.auth.signInWithPassword({ email: owner.email, password: reset })).user);
      await record("Mailpit password recovery and login after reset");
    } catch (error) { failures.push("Password reset: " + error.message.split("Call log:")[0].trim()); }
    await record("browser page errors", [...diagnostics]);
    if (failures.length) {
      results.failures = failures;
      await fs.writeFile(resolve(output, "results.json"), JSON.stringify(results, null, 2) + "\n");
      throw new Error(failures.join("\n"));
    }
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
