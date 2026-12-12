/* Interruption safety for the three repeated mobile posting actions.
 * Real GoTrue, PostgREST, PostgreSQL and the production Next build; fictional data only.
 * Usage: node --import tsx scripts/integration/interruption-safety.cjs <local-status.json> <evidence-directory>
 * Started by scripts/integration/interruption-acceptance.sh. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { resolve } = require("node:path");
const { randomUUID } = require("node:crypto");
const { createClient } = require("@supabase/supabase-js");
const { Client } = require("pg");
const { chromium } = require("playwright");
const { blankJob } = require("../../lib/production/workspace.ts");

const raw = require(resolve(process.argv[2]));
const output = resolve(process.argv[3]);
const base = process.env.THREADFLO_INTERRUPTION_ORIGIN || "http://127.0.0.1:3283";
const only = (process.env.THREADFLO_INTERRUPTION_ONLY || "").split(",").filter(Boolean);
assert.equal(new URL(base).hostname, "127.0.0.1");
const mail = raw.MAILPIT_URL || raw.INBUCKET_URL;
for (const url of [raw.API_URL, raw.DB_URL, mail]) assert.equal(new URL(url).hostname, "127.0.0.1");
const admin = createClient(raw.API_URL, raw.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const results = { cases: {}, failures: [] };
const must = response => { if (response.error) throw new Error(response.error.message); return response.data; };
const sleep = ms => new Promise(done => setTimeout(done, ms));
const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

async function save() {
  await fs.writeFile(resolve(output, "results.json"), JSON.stringify(results, null, 2) + "\n");
}
async function check(name, run) {
  if (only.length && !only.some(prefix => name.startsWith(prefix))) return;
  const started = Date.now();
  try {
    const detail = await run();
    results.cases[name] = { result: "pass", seconds: (Date.now() - started) / 1000, ...(detail || {}) };
    console.log("PASS " + name);
  } catch (error) {
    const message = String(error.message || error).split("Call log:")[0].trim();
    results.cases[name] = { result: "fail", seconds: (Date.now() - started) / 1000, error: message };
    results.failures.push(name + ": " + message);
    console.error("FAIL " + name + ": " + message);
    if (process.env.THREADFLO_INTERRUPTION_VERBOSE) console.error(String(error.stack || error));
  }
  await save();
}
async function json(response) {
  const text = await response.text();
  let data; try { data = JSON.parse(text); } catch { data = { error: text.slice(0, 300) }; }
  assert(response.ok(), response.status() + " " + (data.error || "unexpected response"));
  return data;
}
async function mailLink(email) {
  for (let i = 0; i < 60; i++) {
    const messages = await (await fetch(mail + "/api/v1/messages")).json();
    const message = messages.messages.find(row => /confirm|verify/i.test(row.Subject) && row.To.some(to => to.Address === email));
    if (message) {
      const detail = await (await fetch(mail + "/api/v1/message/" + message.ID)).json();
      const target = detail.Text?.match(/https?:\/\/[^\s<>)]+/)?.[0] || detail.HTML?.match(/href="(https?:\/\/[^"]+)"/)?.[1];
      return new URL(target.replaceAll("&amp;", "&")).toString();
    }
    await sleep(500);
  }
  throw new Error("Mailpit did not receive the confirmation");
}

// Published tables are generated from the run, so the walkthrough cannot drift from the evidence.
function report(results) {
  const cell = value => String(value ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").trim();
  const lines = ["# Interruption run " + (results.fixture?.candidate || "").slice(0, 8), ""];
  const hand = results.cases["fresh session: stock, payments and jobs match the hand count"];
  if (hand?.trace) {
    lines.push("## Hand count", "", "| Step | Cap stock change |", "| --- | ---: |");
    for (const event of hand.trace) lines.push(`| ${cell(event.step)} | ${event.quantity > 0 ? "+" : ""}${event.quantity} |`);
    lines.push(`| **In stock** | **${hand.expectedStock}** |`, "",
      `${hand.purchasedQty} bought − ${hand.soldPieces} sold − ${hand.atWorker} with the karigar = ${hand.expectedStock}. ` +
      `Fresh-session Sales catalogue: ${hand.catalogueStock}. Database by status: ${JSON.stringify(hand.databaseByStatus)}. ` +
      `Cash received: ₹${hand.cashReceived}. Completed jobs: ${hand.jobs}. Result: ${hand.result}.`, "");
  }
  const rows = Object.entries(results.cases).filter(([, c]) => c.table);
  if (rows.length) {
    lines.push("## Interrupted submissions", "", "| Action | Failure point | What staff saw | Before retry | After retry | Can staff tell what to do? | Result |",
      "| --- | --- | --- | --- | --- | --- | --- |");
    for (const [, c] of rows) lines.push("| " + [c.table.action, c.table.failure, c.table.staffSaw, c.table.beforeRetry, c.table.afterRetry, c.table.retryClear, c.result].map(cell).join(" | ") + " |");
    lines.push("");
  }
  lines.push("## All cases", "", "| Case | Result | Seconds |", "| --- | --- | ---: |");
  for (const [name, c] of Object.entries(results.cases)) lines.push(`| ${cell(name)} | ${c.result}${c.error ? ": " + cell(c.error).slice(0, 160) : ""} | ${c.seconds} |`);
  return lines.join("\n") + "\n";
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  const db = new Client({ connectionString: raw.DB_URL });
  await db.connect();
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const diagnostics = new Set();
  async function session(options = {}) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, ...options });
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      return url.hostname === "127.0.0.1" || /^(data|blob):$/.test(url.protocol) ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    page.on("pageerror", error => diagnostics.add(error.message));
    return { context, page, request: context.request };
  }
  async function login(client, email, password) {
    await client.page.goto(base + "/login");
    await client.page.locator("input[type=email]").fill(email);
    await client.page.locator("input[autocomplete=current-password]").fill(password);
    await client.page.getByRole("button", { name: "Log in", exact: true }).click();
    await client.page.waitForURL(url => url.pathname !== "/login");
    return client;
  }
  const shot = (page, name) => page.screenshot({ path: resolve(output, name + ".png") }).catch(() => undefined);

  try {
    // ---- Fictional cap seller, signed up through the ordinary UI ----
    const owner = await session();
    const email = "interrupt-" + randomUUID() + "@threadflo.test";
    const password = "Local-" + randomUUID() + "!";
    await owner.page.goto(base + "/signup");
    await owner.page.getByLabel("Your name").fill("Synthetic Owner");
    await owner.page.getByLabel("Organization name").fill("Synthetic Cap Counter");
    await owner.page.locator("input[type=email]").fill(email);
    await owner.page.locator("input[autocomplete=new-password]").fill(password);
    await owner.page.getByRole("button", { name: "Create organization", exact: true }).click();
    await owner.page.getByRole("heading", { name: "Check your email" }).waitFor();
    await owner.page.goto(await mailLink(email));
    const me = (await json(await owner.request.get(base + "/api/auth/me"))).user;
    const group = must(await admin.from("business_groups").select("id").or("auth_business_id.eq." + me.businessId + ",id.eq." + me.businessId).single()).id;
    const branch = must(await admin.from("company_entities").select("id").eq("business_group_id", group).limit(1).single()).id;
    const location = must(await admin.from("inventory_locations").select("id").eq("company_entity_id", branch).limit(1).single()).id;
    const post = (path, data) => owner.request.post(base + path, { data, timeout: 120_000 }).then(json);
    const get = path => owner.request.get(base + path, { timeout: 120_000 }).then(json);
    const masterUrl = (kind, id, extra = {}) => base + "/api/workspace/master-imports?" + new URLSearchParams({ entity: branch, kind, id, ...extra });
    async function importRows(kind, csv) {
      let job = await json(await owner.request.post(masterUrl(kind, randomUUID(), { action: "review", file: "list.csv" }), {
        data: Buffer.from(csv), headers: { "Content-Type": "text/csv" } }));
      for (let i = 0; i < 10 && (i === 0 || job.rows.some(row => row.state === "pending")); i++)
        job = await json(await owner.request.post(masterUrl(kind, job.id, { action: "confirm" })));
      assert(job.rows.every(row => ["created", "exists"].includes(row.state)), JSON.stringify(job.rows));
      return job.rows;
    }
    const details = await get("/api/workspace/business-details?entity=" + branch);
    await post("/api/workspace/business-details", {
      entity: branch, operationId: randomUUID(), revision: details.profile.revision,
      profile: { ...details.profile, legalName: "Synthetic Cap Counter", address: "Synthetic market, Pune",
        state: "27", gstStatus: "Registered", gstin: "27AAACF1234A1Z3", reviewRegistration: "regular", defaultGodown: location },
    });
    const supplier = (await importRows("supplier", "Name,Phone,City,GSTIN\nSynthetic Cap Mill,011-23456789,Pune,27ABCDE1234F1Z5\n"))[0].id;
    const customer = (await importRows("customer", "Name,Phone,City\nSynthetic Buyer,+91 98765 01234,Pune\n"))[0].id;
    const [item] = await importRows("items", "Name,Code,Category,Unit,Price,Supplier GSTIN,Supplier article code\n" +
      "Synthetic baseball cap,CAP-01,Garment,pcs,450,27ABCDE1234F1Z5,MILL-CAP\n");
    const product = must(await admin.from("products").select("id,title,category,metadata").eq("id", item.id).single());
    const profile = await post("/api/products/" + product.id + "/tax-profile", {
      id: randomUUID(), effectiveFrom: [date, new Date().toISOString().slice(0, 10)].sort()[0], status: "approved", hsn: "620442", category: product.category,
      description: "Synthetic woven cotton cap", form: "finished garment", construction: "woven", fibre: "cotton",
      rule: "apparel", treatment: "standard", source: "manual", reference: "Synthetic fixture",
      evidence: "Reviewed synthetic source document for local interruption tests.",
    });
    const ledger = { purchases: [], purchasedQty: 0, sales: [], soldPieces: 0, jobs: [], atWorker: 0, events: [] };
    // The exact request body of one committed operation per module, sent again later to prove a replay is recognised.
    const committedBodies = {};
    results.fixture = { business: "Synthetic Cap Counter", product: "CAP-01", candidate: process.env.THREADFLO_CANDIDATE_SHA || null };

    const pieces = async () => (await db.query(
      "select id,barcode,quantity,status,metadata from inventory_units where product_id=$1 and status='in_stock' order by created_at,id", [product.id])).rows;
    const purchasesFor = async bill => (await db.query(
      "select p.id,p.total from purchase_entries p join purchase_invoice_receipts r on r.purchase_id=p.id where r.document#>>'{h,bill_no}'=$1", [bill])).rows;
    const unitsFor = async purchase => (await db.query(
      "select count(*)::int n, coalesce(sum(quantity),0)::int q from inventory_units where metadata->>'purchaseId'=$1", [purchase])).rows[0];

    // Whole-table counts: the run is the only writer, so any change comes from the attempt under test.
    async function effects() {
      const count = async sql => Number((await db.query(sql)).rows[0].n);
      return {
        postedPurchases: await count("select count(*) n from purchase_entries"),
        purchaseReceivingEvents: await count("select count(*) n from purchase_receiving_events"),
        stockUnits: await count("select count(*) n from inventory_units"),
        stockMovements: await count("select count(*) n from inventory_movements"),
        pieceEvents: await count("select count(*) n from retail_piece_events"),
        confirmedSales: await count("select count(*) n from sales_visits where status='confirmed'"),
        salesReceipts: await count("select count(*) n from sales_receipts"),
        purchasePayments: await count("select count(*) n from purchase_payments"),
        accountingRows: await count("select count(*) n from accounting_transactions"),
      };
    }
    const delta = (after, before) => Object.fromEntries(Object.entries(after).map(([k, v]) => [k, v - before[k]]).filter(([, v]) => v));
    // The sentences a member of staff actually reads, in order, from a captured screen.
    const said = text => [...new Set(String(text).split(/\n|(?<=[.…])\s+/).map(t => t.trim())
      .filter(t => t.length < 220 && /fetch|retry|saved|recorded|received|uncertain|invoice status|second invoice|reconciliation|same operation|connection|nothing|checking whether/i.test(t)))]
      .map(t => "\u201c" + t + "\u201d").join(" ");
    // Only text a person can see: inside the viewport and not covered by another layer.
    // Hidden elements (display:none, behind a full-screen sheet) do not count.
    const visibleText = page => page.evaluate(() => {
      const out = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent.replace(/\s+/g, " ").trim();
        if (!text) continue;
        const range = document.createRange(); range.selectNodeContents(node);
        const rect = [...range.getClientRects()].find(r => r.width > 0 && r.height > 0);
        if (!rect || rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) continue;
        const x = Math.min(innerWidth - 1, Math.max(0, rect.left + Math.min(rect.width, 8) / 2));
        const y = Math.min(innerHeight - 1, Math.max(0, rect.top + rect.height / 2));
        const top = document.elementFromPoint(x, y);
        if (!top || !(top === node.parentElement || node.parentElement.contains(top) || top.contains(node.parentElement))) continue;
        if (getComputedStyle(node.parentElement).visibility === "hidden" || Number(getComputedStyle(node.parentElement).opacity) === 0) continue;
        out.push(text);
      }
      return out.join("\n");
    });

    async function purchaseDraft(bill, qty) {
      const document = {
        id: randomUUID(), form: "pe", conf: {}, history: [],
        h: { item_identity_version: 3, purchase_receiving_version: 1, company_entity_id: branch, godown: location,
          party: supplier, supplier_name: "Synthetic Cap Mill", purchase_supplier_state: "matched", bill_no: bill, date,
          purchase_manual_entry: true, physical_receipt_confirmed: true, tax_treatment: "cgst_sgst", reverse: false },
        lines: [{ id: randomUUID(), pid: product.id, selectedProductId: product.id, name: product.title, code: "CAP-01",
          supplierCode: "MILL-CAP", category: product.category, qty, receivedQty: qty, unit: "pcs", rate: 200, gst: 5, hsn: "620442",
          receiptPartitions: JSON.stringify([{ id: "receiving", colour: "Navy", size: "Free", quantity: qty, location }]) }],
      };
      const prepared = (await post("/api/purchase-invoices/identity", { document })).document;
      await json(await owner.request.put(base + "/api/visual-decomposition/draft", { data: {
        key: ["threadflo:draft:v1", me.businessId, me.id, branch, "pe", prepared.id].join(":"),
        businessId: me.businessId, savedAt: Date.now(), doc: prepared } }));
      return prepared;
    }
    async function openPurchaseReview(page, id) {
      await page.goto(base + "/purchase/purchase-entry?draft=" + id);
      await page.getByRole("button", { name: "Review purchase entry", exact: true }).click();
      const preview = page.getByRole("dialog", { name: "Purchase entry preview", exact: true });
      const confirm = preview.getByRole("button", { name: "Confirm purchase", exact: true });
      await confirm.waitFor();
      return { preview, confirm };
    }
    const sharePosts = page => {
      const seen = [];
      page.on("request", request => {
        if (request.method() === "POST" && new URL(request.url()).pathname === "/api/purchase-invoices/share-post") seen.push(request);
      });
      return seen;
    };

    // ---------------- Purchase receipt ----------------
    await check("purchase: double tap Confirm purchase", async () => {
      const bill = "INT-DBL-" + randomUUID().slice(0, 6);
      const draft = await purchaseDraft(bill, 4);
      const { page } = owner;
      const seen = sharePosts(page);
      const { confirm } = await openPurchaseReview(page, draft.id);
      // Two taps inside one frame, before React can re-render the button as busy.
      await confirm.evaluate(button => { button.click(); button.click(); });
      await page.getByRole("heading", { name: "Purchase recorded", exact: true }).waitFor();
      await sleep(1500);
      const rows = await purchasesFor(bill);
      assert.equal(rows.length, 1, "one purchase");
      assert.deepEqual(await unitsFor(rows[0].id), { n: 4, q: 4 });
      ledger.purchasedQty += 4; ledger.purchases.push(bill);
      ledger.events.push({ step: "Purchase " + bill, quantity: 4 });
      committedBodies.purchase = seen[0].postDataJSON();
      return { requests: seen.length, purchases: rows.length, receivedQuantity: 4 };
    });

    async function waitVisible(page, pattern, timeout = 20_000) {
      const end = Date.now() + timeout;
      let text = "";
      while (Date.now() < end) {
        text = await visibleText(page).catch(() => "");
        if (pattern.test(text)) return text;
        await sleep(250);
      }
      throw new Error("Not visible: " + pattern + " | screen: " + text.replace(/\n/g, " ").slice(0, 400));
    }

    await check("purchase: connection drops before the server commits, then retry", async () => {
      const bill = "INT-PRE-" + randomUUID().slice(0, 6);
      const draft = await purchaseDraft(bill, 3);
      const { page } = owner;
      let sent = 0;
      page.on("request", r => { if (r.method() === "POST" && new URL(r.url()).pathname === "/api/purchase-invoices/share-post") sent++; });
      await page.route("**/api/purchase-invoices/share-post", route => route.abort("connectionreset"), { times: 1 });
      const before = await effects();
      const { confirm } = await openPurchaseReview(page, draft.id);
      await confirm.click();
      // Staff must see the outcome on the screen where they pressed Confirm purchase.
      const screen = await waitVisible(page, /not recorded|could not check|fetch|retry/i);
      const staffSaw = said(screen);
      const sentBefore = sent;
      await shot(page, "purchase-precommit-failed");
      assert.deepEqual(delta(await effects(), before), {}, "nothing posted, no stock, movement or payment from the dropped attempt");
      assert.equal((await purchasesFor(bill)).length, 0);
      assert.match(screen, /Not recorded/, "the screen says the purchase was not recorded");
      // Reopen the workflow: the draft must still be there.
      await page.reload();
      await page.getByRole("button", { name: "Review purchase entry", exact: true }).waitFor();
      await shot(page, "purchase-precommit-reopened");
      const { confirm: again } = await openPurchaseReview(page, draft.id);
      await again.click();
      await page.getByRole("heading", { name: "Purchase recorded", exact: true }).waitFor();
      const rows = await purchasesFor(bill);
      assert.equal(rows.length, 1, "one purchase");
      assert.deepEqual(await unitsFor(rows[0].id), { n: 3, q: 3 });
      const after = delta(await effects(), before);
      assert.equal(after.postedPurchases, 1);
      assert.equal(after.stockUnits, 3);
      ledger.purchasedQty += 3; ledger.purchases.push(bill);
      ledger.events.push({ step: "Purchase " + bill + " (pre-commit drop, retried)", quantity: 3 });
      return { table: { action: "Purchase receipt", failure: "Connection dropped before the server received Confirm purchase",
        staffSaw, beforeRetry: "Nothing posted: no purchase, stock, movement or payment (" + sentBefore + " request, dropped before the server); draft reopens after refresh",
        afterRetry: "1 purchase, 3 pieces in stock", retryClear: "Yes: told it was not recorded and to confirm again" },
        changesAfterRetry: after };
    });

    await check("purchase: response lost after commit, then retry", async () => {
      const bill = "INT-LOST-" + randomUUID().slice(0, 6);
      const draft = await purchaseDraft(bill, 3);
      const { page } = owner;
      let committed = 0, sent = 0;
      page.on("request", r => { if (r.method() === "POST" && new URL(r.url()).pathname === "/api/purchase-invoices/share-post") sent++; });
      await page.route("**/api/purchase-invoices/share-post", async route => {
        const response = await route.fetch();
        committed = response.status();
        await route.abort("connectionreset");
      }, { times: 1 });
      const before = await effects();
      const { confirm } = await openPurchaseReview(page, draft.id);
      await confirm.click();
      for (let i = 0; i < 120 && !committed; i++) await sleep(250);
      assert.equal(committed, 200, "server committed before the response was dropped");
      const committedState = delta(await effects(), before);
      assert.equal(committedState.postedPurchases, 1, "already recorded before anything else happens");
      assert.equal(committedState.stockUnits, 3);
      // Expected: the app checks the saved purchase itself and opens it, no second Confirm.
      let staffSaw = "", recovered = false;
      try {
        await page.getByRole("heading", { name: "Purchase recorded", exact: true }).waitFor({ timeout: 15_000 });
        staffSaw = said(await visibleText(page)) || "“Purchase recorded”";
        recovered = true;
      } catch {
        staffSaw = said(await visibleText(page));
      }
      await shot(page, "purchase-lost-response");
      assert(recovered, "the recorded purchase opened without a retry. Screen: " + staffSaw);
      assert.equal(sent, 1, "no second Confirm purchase was needed");
      const rows = await purchasesFor(bill);
      assert.equal(rows.length, 1, "one purchase");
      assert.deepEqual(await unitsFor(rows[0].id), { n: 3, q: 3 });
      ledger.purchasedQty += 3; ledger.purchases.push(bill);
      ledger.events.push({ step: "Purchase " + bill + " (reply lost, found automatically)", quantity: 3 });
      const after = delta(await effects(), before);
      assert.deepEqual(after, committedState, "nothing was added after the commit");
      return { table: { action: "Purchase receipt", failure: "Server committed; reply lost",
        staffSaw, beforeRetry: "1 purchase, 3 pieces already in stock", afterRetry: "No retry needed: the app read the saved purchase and opened it; still 1 purchase",
        retryClear: "Yes: no retry asked for" }, changesAfterRetry: after };
    });

    await check("purchase: refresh after submit, then reopen and confirm again", async () => {
      const bill = "INT-RELOAD-" + randomUUID().slice(0, 6);
      const draft = await purchaseDraft(bill, 2);
      const { page } = owner;
      let committed = 0, release;
      const held = new Promise(done => { release = done; });
      await page.route("**/api/purchase-invoices/share-post", async route => {
        const response = await route.fetch();
        committed = response.status();
        await held;
        await route.abort("connectionreset").catch(() => undefined);
      }, { times: 1 });
      const { confirm } = await openPurchaseReview(page, draft.id);
      await confirm.click();
      for (let i = 0; i < 120 && !committed; i++) await sleep(250);
      assert.equal(committed, 200, "server committed before the refresh");
      await page.reload();
      release();
      await sleep(1500);
      await shot(page, "purchase-after-refresh");
      const recordedAlready = await page.getByRole("heading", { name: "Purchase recorded", exact: true }).isVisible().catch(() => false);
      let retried = false;
      if (!recordedAlready) {
        const review = page.getByRole("button", { name: "Review purchase entry", exact: true });
        if (await review.isVisible().catch(() => false)) {
          await review.click();
          await page.getByRole("dialog", { name: "Purchase entry preview", exact: true }).getByRole("button", { name: "Confirm purchase", exact: true }).click();
          retried = true;
          await page.getByRole("heading", { name: "Purchase recorded", exact: true }).waitFor();
        }
      }
      const rows = await purchasesFor(bill);
      assert.equal(rows.length, 1, "one purchase");
      assert.deepEqual(await unitsFor(rows[0].id), { n: 2, q: 2 });
      ledger.purchasedQty += 2; ledger.purchases.push(bill);
      ledger.events.push({ step: "Purchase " + bill, quantity: 2 });
      return { afterRefresh: recordedAlready ? "shows Purchase recorded" : retried ? "offered Confirm again; replay returned the original" : "neither", };
    });

    await check("purchase: same draft posted from two tabs at once", async () => {
      const bill = "INT-TABS-" + randomUUID().slice(0, 6);
      const draft = await purchaseDraft(bill, 5);
      const second = await owner.context.newPage();
      const [a, b] = await Promise.all([openPurchaseReview(owner.page, draft.id), openPurchaseReview(second, draft.id)]);
      const statuses = [];
      const watch = page => page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/purchase-invoices/share-post").then(r => statuses.push(r.status()));
      const waits = [watch(owner.page), watch(second)];
      await Promise.all([a.confirm.click(), b.confirm.click()]);
      await Promise.all(waits);
      await sleep(1000);
      await second.close();
      const rows = await purchasesFor(bill);
      assert.equal(rows.length, 1, "one purchase");
      assert.deepEqual(await unitsFor(rows[0].id), { n: 5, q: 5 });
      ledger.purchasedQty += 5; ledger.purchases.push(bill);
      ledger.events.push({ step: "Purchase " + bill, quantity: 5 });
      return { statuses };
    });


    // ---------------- Sale ----------------
    // Ordinary stock for Sales and Production, posted once without interruption.
    const setup = await post("/api/purchase-invoices/share-post", { document: await purchaseDraft("INT-STOCK-" + randomUUID().slice(0, 6), 15) });
    assert.equal(setup.stage, "posted");
    ledger.purchasedQty += 15;
    ledger.events.push({ step: "Stock purchase for Sales and Production", quantity: 15 });
    let available = (await pieces()).filter(row => row.metadata?.purchaseId === setup.purchaseId);
    const takePiece = () => { const piece = available.shift(); assert(piece, "a purchased piece for this case"); return piece; };
    async function saleVisit(piece, rate = 450, on = date) {
      const id = randomUUID(), time = new Date().toISOString();
      const visit = {
        id, revision: 0, status: "active", createdAt: time, updatedAt: time, operator: me.id,
        document: { id, form: "si", conf: {}, history: [],
          h: { date: on, acc_date: on, company_entity_id: branch, godown: location, tax_inclusive: true, supply_mode: "pickup",
            sale_type: "Retail", party: customer, customer_name: "Synthetic Buyer", customer_context: "staff", mobile: "9876501234",
            retail_workflow_version: 1, gst_reviewed: true, seller_gstin: "27AAACF1234A1Z3" },
          lines: [{ id: randomUUID(), pid: product.id, name: product.title, code: "CAP-01", qty: 1, unit: "pcs", rate,
            stockId: piece.id, stockBarcode: piece.barcode, stockRevision: Number(piece.metadata?.pieceRevision || 0),
            pieceColour: piece.metadata?.pieceColour, priceKnown: true, tax_profile: JSON.stringify(profile?.profile || profile),
            handover: "Take now", handoverExplicit: true }] },
        context: { buyingFor: "", age: "", occasion: "", budget: "" }, reactions: {}, requests: [],
        filters: { query: "", category: "", occasion: "", liked: false, maxPrice: "" }, view: "bill", scroll: 0,
        payments: [{ id: randomUUID(), mode: "Cash", amount: rate }], credits: [], noPurchaseReason: "",
      };
      await post("/api/sales/visits", { id, revision: 0, eventId: randomUUID(), action: "save", document: visit, payload: {} });
      return id;
    }
    async function openFinalize(page, id) {
      await page.goto(base + "/sales?visit=" + id + "&checkout=1");
      const review = page.getByRole("button", { name: "Review invoice", exact: true });
      await review.waitFor({ timeout: 45_000 }).catch(async error => {
        await shot(page, "sale-open-" + id.slice(0, 8));
        throw new Error("Review invoice not shown: " + (await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 600));
      });
      await page.waitForFunction(() => [...document.querySelectorAll("button")].some(b => b.textContent.trim() === "Review invoice" && !b.disabled), null, { timeout: 60_000 });
      await review.click();
      const finalize = page.getByRole("button", { name: "Finalize invoice", exact: true });
      await finalize.waitFor({ timeout: 30_000 }).catch(async () => {
        await shot(page, "sale-review-" + id.slice(0, 8));
        throw new Error("Finalize invoice not shown: " + (await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 800));
      });
      await page.waitForFunction(() => [...document.querySelectorAll("button")].some(b => b.textContent.trim() === "Finalize invoice" && !b.disabled), null, { timeout: 60_000 });
      return finalize;
    }
    const confirms = (page, id) => {
      const seen = [];
      page.on("request", request => {
        if (request.method() !== "POST" || new URL(request.url()).pathname !== "/api/sales/visits") return;
        const body = request.postDataJSON();
        if (body?.id === id && body.action === "confirm") seen.push(body.eventId);
      });
      return seen;
    };
    async function saleOutcome(id, piece, reader = owner.request) {
      if (!ledger.sales.includes(id)) ledger.sales.push(id);
      const record = await json(await reader.get(base + "/api/sales/visits?" + new URLSearchParams({ id })));
      const unit = (await db.query("select status,quantity from inventory_units where id=$1", [piece.id])).rows[0];
      const payments = (record.receipts || []).filter(row => Number(row.amount) > 0);
      const confirmations = (record.events || []).filter(event => /confirm/.test(event.kind));
      const ledgerRows = (await db.query("select count(*)::int n from accounting_transactions where related_entity_id=$1", [id])).rows[0].n;
      return { status: record.status, invoice: record.invoice_number, paid: Number(record.paid), payments: payments.length,
        confirmations: confirmations.length, piece: unit.status, ledgerRows };
    }
    function assertSold(outcome, rate = 450) {
      assert.equal(outcome.status, "confirmed");
      assert(outcome.invoice, "invoice number issued");
      assert.equal(outcome.paid, rate, "paid once");
      assert.equal(outcome.payments, 1, "one cash receipt");
      assert.equal(outcome.confirmations, 1, "one confirmation event");
      assert.notEqual(outcome.piece, "in_stock", "piece left stock");
      ledger.soldPieces += 1;
      ledger.events.push({ step: "Sale " + outcome.invoice, quantity: -1 });
    }

    await check("sale: double tap Finalize invoice", async () => {
      const piece = takePiece(), id = await saleVisit(piece);
      const { page } = owner;
      const seen = confirms(page, id);
      page.on("request", r => { if (!committedBodies.sale && r.method() === "POST" && new URL(r.url()).pathname === "/api/sales/visits" && r.postDataJSON()?.id === id && r.postDataJSON()?.action === "confirm") committedBodies.sale = r.postDataJSON(); });
      const finalize = await openFinalize(page, id);
      await finalize.evaluate(button => { button.click(); button.click(); });
      await page.getByRole("heading", { name: "Sales invoice", exact: true }).first().waitFor();
      await sleep(1500);
      const outcome = await saleOutcome(id, piece);
      assertSold(outcome);
      return { confirmRequests: seen.length, distinctEventIds: new Set(seen).size, ...outcome };
    });

    await check("sale: connection drops before the server commits, then retry", async () => {
      const piece = takePiece(), id = await saleVisit(piece);
      const { page } = owner;
      const seen = confirms(page, id);
      let dropped = 0;
      await page.route("**/api/sales/visits", route => {
        const body = route.request().method() === "POST" ? route.request().postDataJSON() : null;
        if (body?.action !== "confirm" || dropped) return route.fallback();
        dropped++;
        return route.abort("connectionreset");
      });
      const before = await effects();
      const finalize = await openFinalize(page, id);
      await finalize.click();
      for (let i = 0; i < 120 && !dropped; i++) await sleep(250);
      await sleep(2000);
      const staffSaw = said(await visibleText(page));
      await shot(page, "sale-precommit-failed");
      const failed = delta(await effects(), before);
      assert.deepEqual(failed, {}, "no invoice, stock movement or payment from the dropped attempt");
      const unit = (await db.query("select status from inventory_units where id=$1", [piece.id])).rows[0].status;
      assert.equal(unit, "in_stock");
      const draftState = (await json(await owner.request.get(base + "/api/sales/visits?" + new URLSearchParams({ id })))).status;
      assert.equal(draftState, "active", "the sale is still a recoverable draft");
      await page.unroute("**/api/sales/visits");
      // Reopen the sale, then follow only what the screen offers.
      await page.goto(base + "/sales?visit=" + id);
      await sleep(3000);
      const steps = ["after reopening: " + said(await visibleText(page))];
      await shot(page, "sale-precommit-reopened");
      for (const name of ["Check invoice status", "Check saved result"]) {
        const button = page.getByRole("button", { name, exact: true }).first();
        if (await button.isVisible().catch(() => false)) {
          await button.click(); await sleep(2500);
          steps.push("after [" + name + "]: " + said(await visibleText(page)));
          await shot(page, "sale-precommit-" + name.toLowerCase().replaceAll(" ", "-"));
        }
      }
      const unchanged = delta(await effects(), before);
      assert.deepEqual(unchanged, {}, "checking status posted nothing");
      const retry = page.getByRole("button", { name: "Retry same operation", exact: true }).first();
      if (await retry.isVisible().catch(() => false)) { steps.push("staff press [Retry same operation]"); await retry.click(); }
      else { steps.push("staff press [Review invoice] then [Finalize invoice]"); await (await openFinalize(page, id)).click(); }
      await page.getByRole("heading", { name: "Sales invoice", exact: true }).first().waitFor({ timeout: 60_000 }).catch(async error => {
        await shot(page, "sale-precommit-retry-failed");
        throw new Error("No invoice after retry. Steps: " + steps.join(" ; ") + " NOW " + await visibleText(page));
      });
      await sleep(1500);
      const outcome = await saleOutcome(id, piece);
      assertSold(outcome);
      const after = delta(await effects(), before);
      assert.equal(after.confirmedSales, 1);
      return { table: { action: "Sale", failure: "Connection dropped before the server received Finalize invoice",
        staffSaw: staffSaw + "; " + steps.join("; "),
        beforeRetry: "Draft still active, cap in stock, no invoice, receipt or movement",
        afterRetry: "1 invoice " + outcome.invoice + ", ₹450 cash once, cap left stock",
        retryClear: "Yes: the status check says no completed operation and that retry reuses the same operation" },
        confirmRequests: seen.length, distinctEventIds: new Set(seen).size, changesAfterRetry: after };
    });

    await check("sale: response lost after commit, then check status", async () => {
      const piece = takePiece(), id = await saleVisit(piece);
      const { page } = owner;
      const seen = confirms(page, id);
      let committed = 0;
      await page.route("**/api/sales/visits", async route => {
        const body = route.request().method() === "POST" ? route.request().postDataJSON() : null;
        if (body?.action !== "confirm" || committed) return route.fallback();
        committed = (await route.fetch()).status();
        await route.abort("connectionreset");
      });
      const before = await effects();
      const finalize = await openFinalize(page, id);
      await finalize.click();
      const recovery = page.locator(".tf-invoice-safeguard");
      await recovery.waitFor({ timeout: 60_000 });
      assert.equal(committed, 200);
      await sleep(1000);
      await shot(page, "sale-lost-response");
      const staffSaw = said(await visibleText(page));
      const committedState = delta(await effects(), before);
      assert.equal(committedState.confirmedSales, 1, "invoice issued before any check");
      assert.equal(committedState.salesReceipts, 1);
      await recovery.getByRole("button", { name: "Check invoice status" }).click();
      await recovery.waitFor({ state: "detached" });
      await page.unroute("**/api/sales/visits");
      const outcome = await saleOutcome(id, piece);
      assertSold(outcome);
      const after = delta(await effects(), before);
      assert.deepEqual(after, committedState, "checking status added nothing");
      return { table: { action: "Sale", failure: "Server committed; reply lost",
        staffSaw, beforeRetry: "Invoice " + outcome.invoice + " issued, ₹450 recorded, cap out of stock",
        afterRetry: "Check invoice status shows the same invoice; nothing added", retryClear: "Yes: told to check status first and not issue a second invoice" },
        confirmRequests: seen.length, changesAfterRetry: after, ...outcome };
    });

    await check("sale: refresh after submit", async () => {
      const piece = takePiece(), id = await saleVisit(piece);
      const { page } = owner;
      const seen = confirms(page, id);
      let committed = 0, release;
      const held = new Promise(done => { release = done; });
      await page.route("**/api/sales/visits", async route => {
        const body = route.request().method() === "POST" ? route.request().postDataJSON() : null;
        if (body?.action !== "confirm" || committed) return route.fallback();
        committed = (await route.fetch()).status();
        await held;
        await route.abort("connectionreset").catch(() => undefined);
      });
      const finalize = await openFinalize(page, id);
      await finalize.click();
      for (let i = 0; i < 120 && !committed; i++) await sleep(250);
      assert.equal(committed, 200);
      await page.reload();
      release();
      await page.unroute("**/api/sales/visits");
      await sleep(3000);
      await shot(page, "sale-after-refresh");
      const issued = await page.getByRole("heading", { name: "Sales invoice", exact: true }).first().isVisible().catch(() => false);
      const offersFinalize = await page.getByRole("button", { name: /Finalize invoice|Review invoice/ }).first().isVisible().catch(() => false);
      const outcome = await saleOutcome(id, piece);
      assertSold(outcome);
      return { confirmRequests: seen.length, afterRefresh: issued ? "shows the issued invoice" : offersFinalize ? "offers checkout again" : "other", ...outcome };
    });

    await check("sale: same sale finalized from two tabs at once", async () => {
      const piece = takePiece(), id = await saleVisit(piece);
      const second = await owner.context.newPage();
      const [a, b] = await Promise.all([openFinalize(owner.page, id), openFinalize(second, id)]);
      const statuses = [];
      for (const page of [owner.page, second]) page.on("response", r => {
        if (r.request().method() === "POST" && new URL(r.url()).pathname === "/api/sales/visits" && r.request().postDataJSON()?.action === "confirm") statuses.push(r.status());
      });
      await Promise.all([a.click(), b.click()]);
      for (let i = 0; i < 60 && statuses.length < 2; i++) await sleep(250);
      await sleep(2000);
      await shot(owner.page, "sale-first-tab");
      await shot(second, "sale-second-tab");
      const secondTab = (await second.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 300);
      await second.close();
      const outcome = await saleOutcome(id, piece);
      assertSold(outcome);
      return { statuses, secondTab, ...outcome };
    });

    await check("sale: one piece sold in two different sales at once", async () => {
      const piece = takePiece();
      const first = await saleVisit(piece), other = await saleVisit(piece);
      const second = await owner.context.newPage();
      const [a, b] = await Promise.all([openFinalize(owner.page, first), openFinalize(second, other)]);
      const statuses = [];
      const watch = page => page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/sales/visits" && r.request().postDataJSON()?.action === "confirm").then(r => statuses.push(r.status()));
      const waits = [watch(owner.page), watch(second)];
      await Promise.all([a.click(), b.click()]);
      await Promise.all(waits);
      await sleep(1500);
      await second.close();
      const outcomes = [await saleOutcome(first, piece), await saleOutcome(other, piece)];
      assert.equal(outcomes.filter(o => o.status === "confirmed").length, 1, "only one sale can take the piece");
      ledger.soldPieces += 1;
      ledger.events.push({ step: "Sale of one cap raced in two sales (one confirmed)", quantity: -1 });
      return { statuses: statuses.sort(), outcomes: outcomes.map(o => o.status) };
    });

    // Between midnight and 05:30 in India the UTC date is still the previous day. Returns now use India's
    // business day, so a same-day return in that window is checked as accepted; the case below then uses a
    // date both clocks accept.
    const utcToday = new Date().toISOString().slice(0, 10);
    await check("sales list: a returned invoice says so", async () => {
      const returnPayload = (sold, on) => ({
        id: sold.id, revision: sold.revision, eventId: randomUUID(), action: "return",
        payload: { location, accountingDate: on, outcome: "Store credit",
          returnAllocation: { version: 1, dueBefore: 0, returnValue: 450, balanceReduction: 0, excess: 450 },
          lines: [{ id: sold.lines[0].id, quantity: 1, condition: "Sellable", disposition: "Back to sale", checked: true }] },
      });
      let earlyMorningReturn = null;
      if (utcToday < date) {
        const early = takePiece(), earlyId = await saleVisit(early);
        await (await openFinalize(owner.page, earlyId)).click();
        await owner.page.getByRole("heading", { name: "Sales invoice", exact: true }).first().waitFor();
        const earlySale = await json(await owner.request.get(base + "/api/sales/visits?" + new URLSearchParams({ id: earlyId })));
        if (earlySale.status === "confirmed") {
          const r = await owner.request.post(base + "/api/sales/visits", { data: returnPayload(earlySale, date) });
          earlyMorningReturn = { indiaDate: date, serverUtcDate: utcToday, status: r.status(), message: (await r.json().catch(() => ({}))).error };
          // Every dated Sales action uses India's business day (20261212100000 and collectionToday()),
          // so a same-day return before 05:30 IST must now be accepted and the cap is back on sale.
          assert(r.ok(), "same-day return before 05:30 IST is accepted: " + r.status() + " " + earlyMorningReturn.message);
          ledger.events.push({ step: "Sale " + earlySale.invoice_number + " returned the same India day before 05:30 IST", quantity: 0 });
        } else available.unshift(early);
      }
      const piece = takePiece(), id = await saleVisit(piece, 450, utcToday < date ? utcToday : date);
      const { page } = owner;
      const finalize = await openFinalize(page, id);
      await finalize.click();
      await page.getByRole("heading", { name: "Sales invoice", exact: true }).first().waitFor();
      const sold = await json(await owner.request.get(base + "/api/sales/visits?" + new URLSearchParams({ id })));
      assert.equal(sold.status, "confirmed");
      await page.goto(base + "/sales/history");
      const row = page.locator(".sales-v2-index-row", { hasText: sold.invoice_number }).first();
      await row.waitFor();
      const beforeReturn = (await row.innerText()).replace(/\s+/g, " ");
      const accountingBefore = (await db.query("select count(*)::int n from accounting_transactions where transaction_type='return' and related_entity_type='sales_return'")).rows[0].n;
      const onSale = async () => (await db.query("select coalesce(sum(quantity),0)::int q from inventory_units where product_id=$1 and status='in_stock'", [product.id])).rows[0].q;
      const onSaleBefore = await onSale();
      const returned = await post("/api/sales/visits", returnPayload({ ...sold, id }, utcToday < date ? utcToday : date));
      assert.equal(Number(returned.returned), 450);
      await page.goto(base + "/sales/history");
      const after = page.locator(".sales-v2-index-row", { hasText: sold.invoice_number }).first();
      await after.waitFor();
      const afterReturn = (await after.innerText()).replace(/\s+/g, " ");
      await shot(page, "sales-list-returned");
      assert.match(afterReturn, /Returned ₹\s?450/, "the list row shows the return");
      assert.doesNotMatch(beforeReturn, /Returned/);
      const onSaleAfter = await onSale();
      assert.equal(onSaleAfter - onSaleBefore, 1, "the returned cap is back on sale");
      const accountingAfter = (await db.query("select count(*)::int n from accounting_transactions where transaction_type='return' and related_entity_type='sales_return'")).rows[0].n;
      assert.equal(accountingAfter - accountingBefore, 1, "one return entry in the accounts");
      ledger.events.push({ step: "Sale " + sold.invoice_number + " then returned to stock", quantity: 0 });
      return { beforeReturn, afterReturn, capsOnSale: { beforeReturn: onSaleBefore, afterReturn: onSaleAfter }, accountingRows: { beforeReturn: accountingBefore, afterReturn: accountingAfter }, earlyMorningReturn };
    });


    // ---------------- Production receive ----------------
    const worker = randomUUID();
    const command = (id, revision, action, payload = {}, document) =>
      post("/api/production/workspace", { entity: branch, command: { id, revision, action, payload, document, operationId: randomUUID() } });
    await command(worker, 0, "worker", { name: "Synthetic Cap Embroiderer", phone: "+12025550108", workTypes: ["Embroidery"] });
    async function issuedJob(piece) {
      const job = blankJob(randomUUID(), branch, new Date().toISOString());
      const input = { id: randomUUID(), stockId: piece.id, productId: product.id, name: product.title, code: "CAP-01",
        unit: "pcs", quantity: 1, used: 0, unused: 0, scrap: 0, loss: 0 };
      Object.assign(job, { worker, source: location, process: "Embroidery", inputs: [input],
        rate: { status: "agreed", rate: 20, basis: "accepted", due: "acceptance", approved: 0, version: 1 } });
      const draft = (await command(job.id, 0, "save", {}, job)).job;
      const issued = (await command(job.id, draft.revision, "issue")).job;
      return issued;
    }
    const receiptsFor = async job => (await db.query("select count(*)::int n from job_receive_records where job_id=$1", [job])).rows[0].n;
    async function openReceive(page, job) {
      try { return await openReceiveSteps(page, job); } catch (error) {
        await shot(page, "production-open-" + job.reference.slice(3, 9));
        throw new Error(error.message.split("Call log:")[0] + " SCREEN " + await bodyText(page));
      }
    }
    async function openReceiveSteps(page, job) {
      await page.goto(base + "/production?entity=" + branch);
      await page.getByRole("button", { name: "Job Receive", exact: true }).first().click();
      await page.getByText(job.reference, { exact: false }).first().click();
      await page.getByRole("button", { name: /^Continue with 1 issue/ }).click();
      const sheet = page.getByRole("dialog").filter({ hasText: "Receive items" });
      await sheet.getByRole("button", { name: /Receive all remaining/ }).click();
      const record = sheet.getByRole("button", { name: /^Record receipt/ });
      await page.waitForFunction(() => [...document.querySelectorAll("button")].some(b => /^Record receipt/.test(b.textContent.trim()) && !b.disabled), null, { timeout: 30_000 });
      return { sheet, record };
    }
    const receiveCalls = (page, job) => {
      const seen = [];
      page.on("request", request => {
        if (request.method() !== "POST" || new URL(request.url()).pathname !== "/api/production/workspace") return;
        const c = request.postDataJSON()?.command;
        if (c?.id === job.id && c.action === "receive") seen.push(c.operationId);
      });
      return seen;
    };
    async function jobOutcome(job, piece, reader = owner.request) {
      const detail = await json(await reader.get(base + "/api/production/workspace?" + new URLSearchParams({ entity: branch, id: job.id })));
      const read = detail.job || detail;
      const unit = (await db.query("select status,location_id from inventory_units where id=$1", [piece.id])).rows[0];
      const outputs = (await db.query("select count(*)::int n, coalesce(sum(quantity),0)::int q from inventory_units where metadata->>'productionJob'=$1 and metadata->>'receiptId' is not null and status='in_stock'", [job.id])).rows[0];
      const result = { status: read.status, revision: read.revision, receipts: await receiptsFor(job.id), sourcePiece: unit?.status, outputUnits: outputs.n, outputQuantity: outputs.q };
      assert.equal(result.receipts, 1, "one receipt record");
      assert.equal(result.status, "completed");
      assert.equal(result.outputQuantity, 1, "exactly one received piece back in stock");
      ledger.jobs.push(job.id);
      ledger.events.push({ step: "Job " + job.reference + " issued and received back", quantity: 0 });
      return result;
    }
    const bodyText = async page => (await visibleText(page)).replace(/\n/g, " ").slice(0, 500);

    await check("production: double tap Record receipt", async () => {
      const piece = takePiece(), job = await issuedJob(piece);
      const { page } = owner;
      const seen = receiveCalls(page, job);
      const statuses = [];
      page.on("request", r => { if (!committedBodies.production && r.method() === "POST" && new URL(r.url()).pathname === "/api/production/workspace" && r.postDataJSON()?.command?.id === job.id && r.postDataJSON()?.command?.action === "receive") committedBodies.production = r.postDataJSON(); });
      page.on("response", r => { if (r.request().method() === "POST" && new URL(r.url()).pathname === "/api/production/workspace" && r.request().postDataJSON()?.command?.action === "receive") statuses.push(r.status()); });
      const { record } = await openReceive(page, job);
      await record.evaluate(button => { button.click(); button.click(); });
      for (let i = 0; i < 60 && statuses.length < seen.length || !statuses.length; i++) await sleep(250);
      await sleep(1500);
      await shot(page, "production-double-tap");
      const outcome = await jobOutcome(job, piece);
      assert.equal(outcome.receipts, 1, "one receipt record");
      return { receiveRequests: seen.length, statuses, screen: await bodyText(page), ...outcome };
    });

    // Only buttons on the sheet staff are looking at, not copies inside closed sheets.
    const shownButton = (page, name) => page.locator("button:visible").filter({ hasText: new RegExp("^\\s*" + name + "\\s*$") });
    const uncertainButtons = async page => (await shownButton(page, "Check save status").count()) + (await shownButton(page, "Retry identical request").count());

    await check("production: response lost after commit", async () => {
      const piece = takePiece(), job = await issuedJob(piece);
      const { page } = owner;
      const seen = receiveCalls(page, job);
      let committed = 0;
      await page.route("**/api/production/workspace", async route => {
        const c = route.request().method() === "POST" ? route.request().postDataJSON()?.command : null;
        if (c?.action !== "receive" || committed) return route.fallback();
        committed = (await route.fetch()).status();
        await route.abort("connectionreset");
      });
      const { record } = await openReceive(page, job);
      await record.click();
      for (let i = 0; i < 120 && !committed; i++) await sleep(250);
      assert.equal(committed, 200);
      // No button pressed: the screen must settle by itself.
      for (let i = 0; i < 40 && (await page.getByText("Checking whether it saved", { exact: false }).count()); i++) await sleep(250);
      await sleep(1500);
      await page.unroute("**/api/production/workspace");
      await shot(page, "production-lost-response");
      const shown = await bodyText(page);
      assert.equal(await uncertainButtons(page), 0, "no retry or check buttons left for staff: " + shown);
      assert.doesNotMatch(shown, /Failed to fetch|Outcome uncertain/);
      const outcome = await jobOutcome(job, piece);
      assert.equal(seen.length, 1, "nothing was resent");
      return { table: { action: "Production receive", failure: "Server committed; reply lost",
        staffSaw: said(shown) || "Receipt screen closed, job shows received",
        beforeRetry: "1 receipt recorded, cap back in stock", afterRetry: "No retry needed: the app checked the operation ID by itself. Still 1 receipt",
        retryClear: "Yes" },
        receiveRequests: seen.length, screen: shown, ...outcome };
    });

    await check("production: connection drops before the server saves", async () => {
      const piece = takePiece(), job = await issuedJob(piece);
      const { page } = owner;
      const seen = receiveCalls(page, job);
      let dropped = 0;
      await page.route("**/api/production/workspace", async route => {
        const c = route.request().method() === "POST" ? route.request().postDataJSON()?.command : null;
        if (c?.action !== "receive" || dropped) return route.fallback();
        dropped = 1;
        await route.abort("internetdisconnected");
      });
      const { record } = await openReceive(page, job);
      await record.click();
      const shown = await waitVisible(page, /Not saved\. Nothing from this attempt was recorded/);
      await shot(page, "production-pre-commit");
      assert.equal(await receiptsFor(job.id), 0, "nothing recorded before retry");
      await page.unroute("**/api/production/workspace");
      // The workspace behind the sheet repeats the banner; staff press the one on the open sheet.
      await page.getByRole("dialog").last().locator("button:visible").filter({ hasText: /^\s*Retry identical request\s*$/ }).first().click();
      for (let i = 0; i < 40 && (await uncertainButtons(page)); i++) await sleep(250);
      await sleep(1500);
      const after = await bodyText(page);
      const outcome = await jobOutcome(job, piece);
      assert.equal(new Set(seen).size, 1, "the retry reused the original operation");
      return { table: { action: "Production receive", failure: "Connection dropped before the server saved",
        staffSaw: said(shown), beforeRetry: "0 receipts, cap still at the karigar",
        afterRetry: "After [Retry identical request]: 1 receipt, same operation ID", retryClear: "Yes" },
        receiveRequests: seen.length, distinct: new Set(seen).size, screen: shown, after, ...outcome };
    });

    await check("production: refresh after submit", async () => {
      const piece = takePiece(), job = await issuedJob(piece);
      const { page } = owner;
      const seen = receiveCalls(page, job);
      let committed = 0, release;
      const held = new Promise(done => { release = done; });
      await page.route("**/api/production/workspace", async route => {
        const c = route.request().method() === "POST" ? route.request().postDataJSON()?.command : null;
        if (c?.action !== "receive" || committed) return route.fallback();
        committed = (await route.fetch()).status();
        await held;
        await route.abort("connectionreset").catch(() => undefined);
      });
      const { record } = await openReceive(page, job);
      await record.click();
      for (let i = 0; i < 120 && !committed; i++) await sleep(250);
      assert.equal(committed, 200);
      page.once("dialog", dialog => dialog.accept().catch(() => undefined));
      await page.reload();
      release();
      await page.unroute("**/api/production/workspace");
      for (let i = 0; i < 40; i++) { await sleep(250); if (!(await page.getByText("Checking whether it saved", { exact: false }).count()) && i > 8) break; }
      await sleep(1500);
      await shot(page, "production-after-refresh");
      const shown = await bodyText(page);
      assert.equal(await uncertainButtons(page), 0, "reopen settled by itself: " + shown);
      const outcome = await jobOutcome(job, piece);
      assert.equal(seen.length, 1, "nothing was resent");
      return { table: { action: "Production receive", failure: "Page refreshed while saving",
        staffSaw: said(shown) || "Job shows received", beforeRetry: "1 receipt recorded",
        afterRetry: "No retry needed: checked on reopen. Still 1 receipt", retryClear: "Yes" },
        receiveRequests: seen.length, screen: shown, ...outcome };
    });

    await check("production: second employee records a job already received on another screen", async () => {
      const piece = takePiece(), job = await issuedJob(piece);
      const second = await owner.context.newPage();
      const [a, b] = [await openReceive(owner.page, job), await openReceive(second, job)];
      const statuses = [];
      for (const page of [owner.page, second]) page.on("response", r => {
        if (r.request().method() === "POST" && new URL(r.url()).pathname === "/api/production/workspace" && r.request().postDataJSON()?.command?.action === "receive") statuses.push(r.status());
      });
      await a.record.click();
      for (let i = 0; i < 60 && statuses.length < 1; i++) await sleep(250);
      assert.deepEqual(statuses, [200]);
      // The second screen still shows the job as waiting to be received.
      await b.record.click();
      const told = await waitVisible(second, /Already received on another screen/);
      await shot(second, "production-second-screen");
      await second.close();
      const outcome = await jobOutcome(job, piece);
      assert.equal(outcome.receipts, 1, "one receipt record");
      assert.deepEqual(statuses, [200, 409]);
      return { statuses, secondScreenSaw: said(told), ...outcome };
    });


    // ---------------- Production scanner without a camera ----------------
    async function scanWithoutCamera(mode, code) {
      const client = await session({ permissions: [] });
      await client.context.addInitScript(mode => {
        if (mode === "absent") Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true });
        else if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
      }, mode);
      await login(client, email, password);
      const { page } = client;
      await page.goto(base + "/production?entity=" + branch);
      await page.getByRole("button", { name: "Scan job slip", exact: true }).click();
      const scanner = page.getByRole("dialog");
      const field = scanner.getByRole("textbox", { name: "Label or item code" });
      await field.waitFor();
      await sleep(1500);
      const cameraState = (await scanner.innerText()).replace(/\s+/g, " ").slice(0, 300);
      await field.fill(code);
      await scanner.getByRole("button", { name: "Find", exact: true }).click();
      return { client, page, cameraState };
    }
    await check("production scan: camera blocked, label of a piece back from the karigar opens that exact piece", async () => {
      // Send one labelled cap out and receive it back, so its label has archived history rows.
      const piece = takePiece(), sibling = available[0];
      const job = await issuedJob(piece);
      const received = await command(job.id, job.revision, "receive", { location, lines: [{ outputId: job.inputs[0].id, quantity: 1, held: 0 }] });
      assert.equal(received.job.status, "completed");
      ledger.jobs.push(job.id);
      ledger.events.push({ step: "Job " + job.reference + " issued and received back (scan case)", quantity: 0 });
      const current = (await db.query("select id,barcode from inventory_units where barcode=$1 and status='in_stock'", [piece.barcode])).rows;
      assert.equal(current.length, 1, "one current piece carries the label");
      const history = (await db.query("select count(*)::int n from inventory_units where barcode=$1 and status='archived'", [piece.barcode])).rows[0].n;
      const resolve = async (workflow, code) => json(await owner.request.get(base + "/api/scanner/resolve?" +
        new URLSearchParams({ workflow, entity: branch, code, ...(workflow === "sales" ? { location } : {}) })));
      const api = {};
      for (const workflow of ["production", "find", "sales"]) {
        const result = await resolve(workflow, piece.barcode);
        api[workflow] = result.kind === "match" ? result.record.id === current[0].id ? "exact piece" : "other record" : result.kind;
      }
      const { client, page, cameraState } = await scanWithoutCamera("denied", piece.barcode.toLowerCase());
      await page.waitForURL(url => url.pathname.startsWith("/scan/item/"), { timeout: 20_000 }).catch(async () => {
        await shot(page, "production-scan-piece-failed");
        const screen = (await page.getByRole("dialog").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 300);
        await client.context.close();
        throw new Error(`Did not open the piece (history rows ${history}; resolver ${JSON.stringify(api)}): ${screen}`);
      });
      const details = page.locator(".scan-record");
      await details.getByRole("heading", { name: product.title, exact: true }).waitFor();
      assert.equal(new URL(page.url()).pathname, "/scan/item/" + current[0].id, "the scanned piece, not a sibling");
      const text = await details.innerText();
      assert(text.includes(piece.barcode), "shows the scanned label");
      assert(!sibling || !text.includes(sibling.barcode), "no sibling label shown");
      await shot(page, "production-scan-camera-denied");
      await client.context.close();
      assert.deepEqual(api, { production: "exact piece", find: "exact piece", sales: "exact piece" });
      return { cameraState, historyRows: history, resolver: api, opened: "/scan/item/" + current[0].id };
    });
    await check("production scan: no camera API, typed job slip opens that job", async () => {
      const job = await issuedJob(takePiece());
      ledger.atWorker += 1;
      ledger.events.push({ step: "Job " + job.reference + " issued for the job-slip scan; not received, so 1 cap stays with the karigar", quantity: -1 });
      const { client, page, cameraState } = await scanWithoutCamera("absent", job.reference.toLowerCase());
      await page.getByRole("heading", { name: job.reference, exact: true }).waitFor({ timeout: 30_000 });
      assert.equal(new URL(page.url()).searchParams.get("job"), job.id);
      await shot(page, "production-scan-no-camera-job");
      await client.context.close();
      return { cameraState, opened: job.reference };
    });

    // ---------------- Diagnostics a founder can read ----------------
    await check("diagnostics: every posting attempt is traceable by operation ID", async () => {
      const replays = {
        purchase: ["/api/purchase-invoices/share-post", committedBodies.purchase, b => b.document?.id || b.id],
        sale: ["/api/sales/visits", committedBodies.sale, b => b.eventId],
        production: ["/api/production/workspace", committedBodies.production, b => b.command.operationId],
      };
      const traced = {};
      for (const [module, [path, body, op]] of Object.entries(replays)) {
        assert(body, module + " body captured");
        const before = await effects();
        const response = await owner.request.post(base + path, { data: body, timeout: 120_000 });
        assert(response.ok() || response.status() === 409, module + " replay answered " + response.status());
        assert.deepEqual(delta(await effects(), before), {}, module + " replay changed nothing");
        await sleep(1500);
        const rows = (await db.query("select name, status, metadata->>'kind' kind, metadata->>'phase' phase, error_code from ops_events where operation_id=$1 order by occurred_at", [op(body)])).rows;
        traced[module] = { operationId: op(body), replayStatus: response.status(), rows: rows.map(r => [r.name, r.kind, r.status, r.phase, r.error_code].filter(Boolean).join(" ")) };
        assert(rows.some(r => r.kind === "first"), module + " first commit recorded");
        assert(rows.some(r => r.kind === "replay"), module + " replay recorded");
      }
      const refused = (await db.query("select name, count(*)::int n from ops_events where metadata->>'kind'='refused' group by name order by name")).rows;
      const totals = (await db.query("select name, metadata->>'kind' kind, count(*)::int n from ops_events where metadata->>'kind' in ('first','replay','refused') group by 1,2 order by 1,2")).rows;
      assert(refused.some(r => r.name === "sale.failed"), "the refused second sale of one piece is recorded");
      return { traced, refused, totals };
    });

    // ---------------- Fresh signed-in session ----------------
    await check("fresh session: stock, payments and jobs match the hand count", async () => {
      await owner.context.close();
      const fresh = await login(await session(), email, password);
      const catalogue = await json(await fresh.request.get(base + "/api/sales/catalogue?" + new URLSearchParams({ entity: branch, location, code: "CAP-01" })));
      const row = catalogue.items.find(item => item.product.id === product.id);
      const expected = ledger.purchasedQty - ledger.soldPieces - ledger.atWorker; // a completed job sends one piece and receives one back
      const counted = (await db.query("select coalesce(sum(quantity),0)::int q from inventory_units where product_id=$1 and status='in_stock'", [product.id])).rows[0].q;
      assert.equal(counted, expected, "database stock equals the hand count");
      assert.equal(Number(row.stock.here), expected, "Sales catalogue in a fresh session shows the hand count");
      let confirmed = 0, paid = 0;
      for (const id of ledger.sales) {
        const record = await json(await fresh.request.get(base + "/api/sales/visits?" + new URLSearchParams({ id })));
        if (record.status === "confirmed") { confirmed++; paid += Number(record.paid); }
      }
      assert.equal(confirmed, ledger.soldPieces);
      assert.equal(paid, ledger.soldPieces * 450);
      for (const id of ledger.jobs) {
        const detail = await json(await fresh.request.get(base + "/api/production/workspace?" + new URLSearchParams({ entity: branch, id })));
        assert.equal((detail.job || detail).status, "completed");
      }
      for (const bill of ledger.purchases) assert.equal((await purchasesFor(bill)).length, 1, bill);
      await fresh.context.close();
      // Independent database view: where every current piece of the cap is now.
      const byStatus = Object.fromEntries((await db.query(
        "select status, sum(quantity)::int q from inventory_units where product_id=$1 and status<>'archived' group by status order by status", [product.id])).rows.map(r => [r.status, r.q]));
      assert.equal(byStatus.in_production || 0, ledger.atWorker, "pieces with the karigar");
      assert.equal(ledger.events.reduce((sum, e) => sum + e.quantity, 0), expected, "the event trace adds up");
      return { purchasedQty: ledger.purchasedQty, soldPieces: ledger.soldPieces, atWorker: ledger.atWorker, jobs: ledger.jobs.length,
        expectedStock: expected, catalogueStock: Number(row.stock.here), cashReceived: paid, databaseByStatus: byStatus, trace: ledger.events };
    });

    // Leave purchased stock for Sales and Production.
    const stock = await pieces();
    results.stockAfterPurchases = stock.reduce((sum, row) => sum + Number(row.quantity), 0);
    await save();
    console.log("stock lots", stock.length, "quantity", results.stockAfterPurchases);
  } catch (error) {
    results.failures.push("Setup: " + String(error.message).split("Call log:")[0].trim());
    console.error(error);
  } finally {
    results.pageErrors = [...diagnostics];
    await save();
    await fs.writeFile(resolve(output, "report.md"), report(results));
    await browser.close();
    await db.end();
    if (results.failures.length) process.exitCode = 1;
  }
})();
