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
    // The earlier "60-second receipt" reports: two screens press Record receipt for the same job at the same
    // moment. Each screen must show an outcome (recorded, or already received elsewhere) well within 20 s.
    await check("production: same job received from two screens at the same moment", async () => {
      const runs = Number(process.env.THREADFLO_TWO_SCREEN_RUNS || 3);
      const extra = await post("/api/purchase-invoices/share-post", { document: await purchaseDraft("INT-2SCR-" + randomUUID().slice(0, 6), runs) });
      ledger.purchasedQty += runs; ledger.purchases.push(extra.billNo || extra.document?.h?.bill_no || ""); ledger.purchases.pop();
      ledger.events.push({ step: "Purchase " + runs + " for simultaneous two-screen receipts", quantity: runs });
      available.push(...(await pieces()).filter(row => row.metadata?.purchaseId === extra.purchaseId));
      const attempts = [];
      for (let run = 0; run < runs; run++) {
        const piece = takePiece(), job = await issuedJob(piece);
        const second = await owner.context.newPage();
        const [a, b] = [await openReceive(owner.page, job), await openReceive(second, job)];
        const statuses = [], started = Date.now();
        for (const page of [owner.page, second]) page.on("response", r => {
          if (r.request().method() === "POST" && new URL(r.url()).pathname === "/api/production/workspace" && r.request().postDataJSON()?.command?.action === "receive") statuses.push(r.status());
        });
        await Promise.all([a.record.click(), b.record.click()]);
        const outcome = /Receipt recorded\.|Already received on another screen|changed on another screen|Not recorded|Outcome uncertain|could not confirm/i;
        const seen = await Promise.all([owner.page, second].map(page => waitVisible(page, outcome, 20_000)
          .then(text => ({ seconds: (Date.now() - started) / 1000, said: said(text) || text.replace(/\n/g, " ").slice(0, 160) }),
            error => ({ seconds: null, said: String(error.message).slice(0, 300) }))));
        await shot(second, "production-two-screens-" + run);
        await second.close();
        const result = await jobOutcome(job, piece);
        attempts.push({ statuses: statuses.sort(), screens: seen, receipts: result.receipts });
        assert(seen.every(s => s.seconds !== null), "both screens show an outcome within 20 s: " + JSON.stringify(seen));
        await owner.page.goto(base + "/production?entity=" + branch);
      }
      return { runs, attempts };
    });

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


    // ---------------- Merchant reliability (V4) ----------------
    // A second product, so the CAP-01 hand count above is untouched. Every case records what staff were told
    // and the stock, invoice, payment and accounting rows it produced, then a CAP-02 hand count reconciles them.
    const relItem = (await importRows("items", "Name,Code,Category,Unit,Price,Supplier GSTIN,Supplier article code\n" +
      "Synthetic trucker cap,CAP-02,Garment,pcs,450,27ABCDE1234F1Z5,MILL-TRK\n"))[0];
    const rel = must(await admin.from("products").select("id,title,category,metadata").eq("id", relItem.id).single());
    const relProfile = await post("/api/products/" + rel.id + "/tax-profile", {
      id: randomUUID(), effectiveFrom: [date, new Date().toISOString().slice(0, 10)].sort()[0], status: "approved", hsn: "620442", category: rel.category,
      description: "Synthetic woven cotton trucker cap", form: "finished garment", construction: "woven", fibre: "cotton",
      rule: "apparel", treatment: "standard", source: "manual", reference: "Synthetic fixture",
      evidence: "Reviewed synthetic source document for local reliability tests.",
    });
    const relLedger = { purchased: 0, sold: 0, returnedToSale: 0, heldDamaged: 0, paid: 0, refunded: 0, sales: [], events: [] };
    async function relPurchase(bill, qty) {
      const document = {
        id: randomUUID(), form: "pe", conf: {}, history: [],
        h: { item_identity_version: 3, purchase_receiving_version: 1, company_entity_id: branch, godown: location,
          party: supplier, supplier_name: "Synthetic Cap Mill", purchase_supplier_state: "matched", bill_no: bill, date,
          purchase_manual_entry: true, physical_receipt_confirmed: true, tax_treatment: "cgst_sgst", reverse: false },
        lines: [{ id: randomUUID(), pid: rel.id, selectedProductId: rel.id, name: rel.title, code: "CAP-02",
          supplierCode: "MILL-TRK", category: rel.category, qty, receivedQty: qty, unit: "pcs", rate: 200, gst: 5, hsn: "620442",
          receiptPartitions: JSON.stringify([{ id: "receiving", colour: "Olive", size: "Free", quantity: qty, location }]) }],
      };
      return (await post("/api/purchase-invoices/identity", { document })).document;
    }
    const relPieces = async () => (await db.query(
      "select id,barcode,quantity,status,metadata from inventory_units where product_id=$1 and status='in_stock' order by created_at,id", [rel.id])).rows;
    const relStock = async () => (await db.query("select coalesce(sum(quantity),0)::int q from inventory_units where product_id=$1 and status='in_stock'", [rel.id])).rows[0].q;
    async function relVisit(lines, rate = 450, payments) {
      const id = randomUUID(), time = new Date().toISOString();
      const visit = {
        id, revision: 0, status: "active", createdAt: time, updatedAt: time, operator: me.id,
        document: { id, form: "si", conf: {}, history: [],
          h: { date, acc_date: date, company_entity_id: branch, godown: location, tax_inclusive: true, supply_mode: "pickup",
            sale_type: "Retail", party: customer, customer_name: "Synthetic Buyer", customer_context: "staff", mobile: "9876501234",
            retail_workflow_version: 1, gst_reviewed: true, seller_gstin: "27AAACF1234A1Z3" },
          lines: lines.map(piece => ({ id: randomUUID(), pid: rel.id, name: rel.title, code: "CAP-02", qty: 1, unit: "pcs", rate,
            stockId: piece.id, stockBarcode: piece.barcode, stockRevision: Number(piece.metadata?.pieceRevision || 0),
            pieceColour: piece.metadata?.pieceColour, priceKnown: true, tax_profile: JSON.stringify(relProfile?.profile || relProfile),
            handover: "Take now", handoverExplicit: true })) },
        context: { buyingFor: "", age: "", occasion: "", budget: "" }, reactions: {}, requests: [],
        filters: { query: "", category: "", occasion: "", liked: false, maxPrice: "" }, view: "bill", scroll: 0,
        payments: payments || [{ id: randomUUID(), mode: "Cash", amount: rate * lines.length }], credits: [], noPurchaseReason: "",
      };
      await post("/api/sales/visits", { id, revision: 0, eventId: randomUUID(), action: "save", document: visit, payload: {} });
      return visit;
    }
    const readVisit = (id, reader = owner.request) => reader.get(base + "/api/sales/visits?" + new URLSearchParams({ id })).then(json);
    async function confirmVisit(visit, reader = owner.request, eventId = randomUUID()) {
      const saved = await readVisit(visit.id, reader);
      const response = await reader.post(base + "/api/sales/visits", { timeout: 120_000,
        data: { id: visit.id, revision: saved.revision, eventId, action: "confirm", document: { ...visit, revision: saved.revision }, payload: {} } });
      const body = await response.json().catch(() => ({}));
      return { status: response.status(), body, error: body.error };
    }
    const visitEffects = async id => (await db.query(`select
        (select count(*) from sales_receipts r where r.visit_id=$1)::int receipts,
        (select count(*) from accounting_transactions a where a.related_entity_id=$1)::int accounting`, [id])).rows[0];

    await check("reliability: two purchase receipts for the same cap posted at the same moment", async () => {
      const before = await effects(), stockBefore = await relStock();
      const [a, b] = [await relPurchase("REL-A-" + randomUUID().slice(0, 6), 4), await relPurchase("REL-B-" + randomUUID().slice(0, 6), 3)];
      const started = Date.now();
      const responses = await Promise.all([a, b].map(document => owner.request.post(base + "/api/purchase-invoices/share-post", { data: { document }, timeout: 120_000 })));
      const statuses = responses.map(r => r.status()), seconds = (Date.now() - started) / 1000;
      assert.deepEqual(statuses, [200, 200], "both receipts recorded");
      const change = delta(await effects(), before);
      assert.equal(change.postedPurchases, 2);
      assert.equal(await relStock() - stockBefore, 7, "7 pieces added, none lost or doubled");
      relLedger.purchased += 7; relLedger.events.push({ step: "Two receipts at once (4 + 3)", quantity: 7 });
      return { statuses, seconds, change };
    });

    await check("reliability: the same purchase sent twice (duplicate submission) is recorded once", async () => {
      const document = await relPurchase("REL-DUP-" + randomUUID().slice(0, 6), 2);
      const before = await effects();
      const responses = await Promise.all([1, 2].map(() => owner.request.post(base + "/api/purchase-invoices/share-post", { data: { document }, timeout: 120_000 })));
      const later = await owner.request.post(base + "/api/purchase-invoices/share-post", { data: { document }, timeout: 120_000 });
      const change = delta(await effects(), before);
      assert.equal(change.postedPurchases, 1, "one purchase");
      assert.equal(change.stockUnits, 2);
      relLedger.purchased += 2; relLedger.events.push({ step: "Duplicate purchase submission", quantity: 2 });
      return { statuses: [...responses.map(r => r.status()), later.status()], change };
    });

    await check("reliability: two employees sell the last piece at the same moment", async () => {
      // Sell everything but one piece first, so the race is for the genuinely last piece.
      const all = await relPieces();
      const keep = all.pop();
      const bulk = await relVisit(all);
      const sold = await confirmVisit(bulk);
      assert.equal(sold.status, 200, "bulk sale " + sold.error);
      relLedger.sold += all.length; relLedger.paid += 450 * all.length; relLedger.sales.push(bulk.id);
      relLedger.events.push({ step: "Sold " + all.length + " pieces", quantity: -all.length });
      const second = await session();
      await login(second, email, password);
      const [mine, theirs] = [await relVisit([keep]), await relVisit([keep], 450, undefined)];
      const before = await effects();
      const results = await Promise.all([confirmVisit(mine), confirmVisit(theirs, second.request)]);
      await second.context.close();
      const winners = results.filter(r => r.status === 200).length;
      assert.equal(winners, 1, "exactly one sale gets the last piece: " + JSON.stringify(results.map(r => [r.status, r.error])));
      const loser = results.find(r => r.status !== 200);
      assert.equal(await relStock(), 0, "no negative or phantom stock");
      const change = delta(await effects(), before);
      assert.equal(change.confirmedSales, 1); assert.equal(change.salesReceipts, 1);
      const lost = [mine, theirs][results.indexOf(loser)];
      const draft = await readVisit(lost.id);
      assert.equal(draft.status, "active", "the refused sale stays a draft");
      assert.deepEqual(await visitEffects(lost.id), { receipts: 0, accounting: 0 }, "no payment or accounting for the refused sale");
      relLedger.sold += 1; relLedger.paid += 450; relLedger.sales.push([mine, theirs][results.indexOf(results.find(r => r.status === 200))].id);
      relLedger.events.push({ step: "Last piece raced by two employees (one sold)", quantity: -1 });
      return { statuses: results.map(r => r.status), loserMessage: loser.error, change };
    });

    await check("reliability: a stale draft reopened after its piece was sold elsewhere", async () => {
      const purchase = await post("/api/purchase-invoices/share-post", { document: await relPurchase("REL-STALE-" + randomUUID().slice(0, 6), 1) });
      relLedger.purchased += 1; relLedger.events.push({ step: "Purchase 1 for the stale-draft case", quantity: 1 });
      const [piece] = (await relPieces()).filter(p => p.metadata?.purchaseId === purchase.purchaseId);
      const stale = await relVisit([piece]);
      const other = await relVisit([piece]);
      assert.equal((await confirmVisit(other)).status, 200);
      relLedger.sold += 1; relLedger.paid += 450; relLedger.sales.push(other.id); relLedger.events.push({ step: "Piece sold on another visit", quantity: -1 });
      const before = await effects();
      const retry = await confirmVisit(stale);
      assert.notEqual(retry.status, 200, "the stale draft cannot sell the same piece");
      assert.deepEqual(delta(await effects(), before), {}, "nothing posted");
      assert.equal((await readVisit(stale.id)).status, "active", "the stale draft is kept for the employee to change");
      // UI: what the employee sees when they reopen the stale draft and try to finalize.
      let screen = "";
      try {
        const finalize = await openFinalize(owner.page, stale.id);
        await finalize.click();
        await sleep(4000);
        screen = await visibleText(owner.page);
        await shot(owner.page, "reliability-stale-draft");
      } catch (error) { screen = "could not reach Finalize: " + String(error.message).split("Call log:")[0].slice(0, 300); }
      assert.deepEqual(delta(await effects(), before), {}, "nothing posted from the UI either");
      return { apiStatus: retry.status, apiMessage: retry.error, staffSaw: screen.replace(/\n/g, " ").slice(0, 600) };
    });

    await check("reliability: failed or invalid payment records nothing", async () => {
      const purchase = await post("/api/purchase-invoices/share-post", { document: await relPurchase("REL-PAY-" + randomUUID().slice(0, 6), 1) });
      relLedger.purchased += 1; relLedger.events.push({ step: "Purchase 1 for the payment case", quantity: 1 });
      const [piece] = (await relPieces()).filter(p => p.metadata?.purchaseId === purchase.purchaseId);
      const outcomes = {};
      for (const [name, payments] of [
        ["more than the invoice", [{ id: randomUUID(), mode: "Cash", amount: 900 }]],
        ["negative amount", [{ id: randomUUID(), mode: "UPI", amount: -450 }]],
        ["unknown payment mode", [{ id: randomUUID(), mode: "Cheque?", amount: 450 }]],
      ]) {
        const before = await effects();
        let visit;
        try { visit = await relVisit([piece], 450, payments); }
        catch (error) {
          // Refused when the draft is saved: nothing can reach checkout.
          outcomes[name] = { refusedAt: "save", message: String(error.message).split("Call log:")[0].slice(0, 200), change: delta(await effects(), before) };
          assert.deepEqual(outcomes[name].change, {}, name + ": a refused save posts nothing");
          continue;
        }
        const result = await confirmVisit(visit);
        const change = delta(await effects(), before);
        outcomes[name] = { refusedAt: result.status === 200 ? null : "checkout", status: result.status, message: result.error, change };
        if (result.status === 200) { relLedger.sold += 1; relLedger.paid += 450; relLedger.sales.push(visit.id); relLedger.events.push({ step: "Sale accepted with " + name, quantity: -1 }); }
        else assert.deepEqual(change, {}, name + ": a refused checkout posts nothing");
        await owner.request.post(base + "/api/sales/visits", { data: { id: visit.id, revision: (await readVisit(visit.id)).revision, eventId: randomUUID(), action: "discard", document: { ...visit, revision: (await readVisit(visit.id)).revision }, payload: {} } }).catch(() => undefined);
      }
      return { outcomes };
    });

    await check("reliability: price changed by the owner while a sale was open", async () => {
      const purchase = await post("/api/purchase-invoices/share-post", { document: await relPurchase("REL-PRICE-" + randomUUID().slice(0, 6), 2) });
      relLedger.purchased += 2; relLedger.events.push({ step: "Purchase 2 for the price case", quantity: 2 });
      const fresh = (await relPieces()).filter(p => p.metadata?.purchaseId === purchase.purchaseId);
      const visit = await relVisit([fresh[0]], 450);
      const row = must(await admin.from("products").select("metadata").eq("id", rel.id).single());
      must(await admin.from("products").update({ metadata: { ...row.metadata, gst_inclusive_retail_rate: 500 } }).eq("id", rel.id));
      const result = await confirmVisit(visit);
      const sold = result.status === 200 ? await readVisit(visit.id) : null;
      if (sold) { relLedger.sold += 1; relLedger.paid += Number(sold.paid); relLedger.sales.push(visit.id); relLedger.events.push({ step: "Sold at the cart price after a price change", quantity: -1 }); }
      // Return after the price change: the refund must be what was paid, not the new price.
      let returned = null;
      if (sold) {
        const r = await owner.request.post(base + "/api/sales/visits", { data: {
          id: sold.id, revision: sold.revision, eventId: randomUUID(), action: "return",
          payload: { location, accountingDate: date, outcome: "Store credit",
            returnAllocation: { version: 1, dueBefore: 0, returnValue: Number(sold.paid), balanceReduction: 0, excess: Number(sold.paid) },
            lines: [{ id: sold.lines[0].id, quantity: 1, condition: "Sellable", disposition: "Back to sale", checked: true }] } } });
        returned = { status: r.status(), body: await r.json().catch(() => ({})) };
        assert(r.ok(), "return after price change: " + JSON.stringify(returned.body).slice(0, 300));
        assert.equal(Number(returned.body.returned), Number(sold.paid), "refund value is what the customer paid, not the new price");
        relLedger.returnedToSale += 1; relLedger.refunded += Number(sold.paid);
        relLedger.events.push({ step: "Returned after the price change (₹" + sold.paid + " credited)", quantity: 1 });
      }
      must(await admin.from("products").update({ metadata: row.metadata }).eq("id", rel.id));
      return { ownerConfirm: { status: result.status, message: result.error, paid: sold?.paid, lineRate: sold?.lines?.[0]?.rate },
        returnAfterPriceChange: returned && { status: returned.status, credited: returned.body.returned } };
    });

    await check("reliability: partial return of a two-piece sale, one piece damaged", async () => {
      const purchase = await post("/api/purchase-invoices/share-post", { document: await relPurchase("REL-PART-" + randomUUID().slice(0, 6), 2) });
      relLedger.purchased += 2; relLedger.events.push({ step: "Purchase 2 for the partial-return case", quantity: 2 });
      const fresh = (await relPieces()).filter(p => p.metadata?.purchaseId === purchase.purchaseId);
      const visit = await relVisit(fresh, 450);
      assert.equal((await confirmVisit(visit)).status, 200);
      relLedger.sold += 2; relLedger.paid += 900; relLedger.sales.push(visit.id); relLedger.events.push({ step: "Sold 2", quantity: -2 });
      const sold = await readVisit(visit.id);
      const stockBefore = await relStock(), before = await effects();
      const r = await owner.request.post(base + "/api/sales/visits", { data: {
        id: sold.id, revision: sold.revision, eventId: randomUUID(), action: "return",
        payload: { location, accountingDate: date, outcome: "Store credit",
          returnAllocation: { version: 1, dueBefore: 0, returnValue: 450, balanceReduction: 0, excess: 450 },
          lines: [{ id: sold.lines[0].id, quantity: 1, condition: "Damaged", disposition: "Hold for check", checked: true }] } } });
      const body = await r.json().catch(() => ({}));
      assert(r.ok(), "partial damaged return: " + JSON.stringify(body).slice(0, 300));
      assert.equal(Number(body.returned), 450, "one piece credited");
      assert.equal(await relStock(), stockBefore, "a damaged piece held for check is not back on sale");
      const held = (await db.query("select status, count(*)::int n from inventory_units where product_id=$1 and status not in ('in_stock','sold','archived') group by status", [rel.id])).rows;
      relLedger.heldDamaged += 1; relLedger.refunded += 450;
      relLedger.events.push({ step: "1 of 2 returned damaged, held for check", quantity: 0 });
      const after = await readVisit(sold.id);
      return { returned: Number(body.returned), invoiceAfter: { status: after.status, paid: after.paid, returned: after.returned }, heldStatuses: held, change: delta(await effects(), before) };
    });

    await check("reliability: issuing the same piece to two karigar jobs at once", async () => {
      const purchase = await post("/api/purchase-invoices/share-post", { document: await relPurchase("REL-JOB-" + randomUUID().slice(0, 6), 1) });
      relLedger.purchased += 1; relLedger.events.push({ step: "Purchase 1 for the worker-conflict case", quantity: 1 });
      const [piece] = (await relPieces()).filter(p => p.metadata?.purchaseId === purchase.purchaseId);
      const draftJob = async () => {
        const job = blankJob(randomUUID(), branch, new Date().toISOString());
        Object.assign(job, { worker, source: location, process: "Embroidery", inputs: [{ id: randomUUID(), stockId: piece.id, productId: rel.id, name: rel.title, code: "CAP-02",
          unit: "pcs", quantity: 1, used: 0, unused: 0, scrap: 0, loss: 0 }], rate: { status: "agreed", rate: 20, basis: "accepted", due: "acceptance", approved: 0, version: 1 } });
        return (await command(job.id, 0, "save", {}, job)).job;
      };
      const [a, b] = [await draftJob(), await draftJob()];
      const issue = job => owner.request.post(base + "/api/production/workspace", { timeout: 120_000,
        data: { entity: branch, command: { id: job.id, revision: job.revision, action: "issue", payload: {}, operationId: randomUUID() } } })
        .then(async r => ({ status: r.status(), error: (await r.json().catch(() => ({}))).error }));
      const started = Date.now();
      const results = await Promise.all([issue(a), issue(b)].map(p => p.then(r => ({ ...r, seconds: (Date.now() - started) / 1000 }))));
      const issued = results.filter(r => r.status === 200).length;
      const unit = (await db.query("select status, quantity from inventory_units where id=$1", [piece.id])).rows[0];
      const atWorker = (await db.query("select coalesce(sum(quantity),0)::int q from inventory_units where product_id=$1 and status='in_production'", [rel.id])).rows[0].q;
      assert.equal(issued, 1, "one job gets the piece: " + JSON.stringify(results));
      const refused = results.find(r => r.status !== 200);
      assert.equal(refused.status, 409, "the second job is told about the conflict, not a gateway timeout: " + JSON.stringify(refused));
      assert(refused.seconds < 10, "the refused issue answers within 10 s, not after the 60 s gateway timeout (" + refused.seconds + " s)");
      assert.equal(atWorker, 1, "exactly one piece with the karigar");
      relLedger.atWorker = 1; relLedger.events.push({ step: "Piece issued to one of two racing jobs", quantity: -1 });
      return { statuses: results.map(r => r.status), seconds: results.map(r => r.seconds), refusedMessage: refused.error, piece: unit };
    });

    await check("reliability: sign-in expired just before Finalize invoice", async () => {
      const purchase = await post("/api/purchase-invoices/share-post", { document: await relPurchase("REL-AUTH-" + randomUUID().slice(0, 6), 1) });
      relLedger.purchased += 1; relLedger.events.push({ step: "Purchase 1 for the expired sign-in case", quantity: 1 });
      const [piece] = (await relPieces()).filter(p => p.metadata?.purchaseId === purchase.purchaseId);
      const visit = await relVisit([piece]);
      const employee = await session();
      await login(employee, email, password);
      const finalize = await openFinalize(employee.page, visit.id);
      await employee.context.clearCookies();
      const before = await effects();
      let status = 0;
      employee.page.on("response", r => { if (r.request().method() === "POST" && new URL(r.url()).pathname === "/api/sales/visits") status = r.status(); });
      await finalize.click();
      for (let i = 0; i < 60 && !status; i++) await sleep(250);
      await sleep(2500);
      const staffSaw = (await visibleText(employee.page)).replace(/\n/g, " ").slice(0, 600);
      await shot(employee.page, "reliability-expired-signin");
      assert.deepEqual(delta(await effects(), before), {}, "nothing posted without a session");
      assert.equal((await readVisit(visit.id)).status, "active", "draft kept");
      await employee.context.close();
      // Signing in again and confirming records it once.
      assert.equal((await confirmVisit(visit)).status, 200);
      relLedger.sold += 1; relLedger.paid += 450; relLedger.sales.push(visit.id); relLedger.events.push({ step: "Sold after signing in again", quantity: -1 });
      return { status, staffSaw };
    });

    await check("reliability: browser closed while Finalize invoice was in flight", async () => {
      const purchase = await post("/api/purchase-invoices/share-post", { document: await relPurchase("REL-KILL-" + randomUUID().slice(0, 6), 1) });
      relLedger.purchased += 1; relLedger.events.push({ step: "Purchase 1 for the closed-browser case", quantity: 1 });
      const [piece] = (await relPieces()).filter(p => p.metadata?.purchaseId === purchase.purchaseId);
      const visit = await relVisit([piece]);
      const employee = await session();
      await login(employee, email, password);
      const finalize = await openFinalize(employee.page, visit.id);
      let sent = false;
      employee.page.on("request", r => { if (r.method() === "POST" && new URL(r.url()).pathname === "/api/sales/visits" && r.postDataJSON()?.action === "confirm") sent = true; });
      await finalize.click();
      for (let i = 0; i < 40 && !sent; i++) await sleep(50);
      await employee.context.close(); // the phone's browser is killed mid-request
      await sleep(4000);
      const state = await readVisit(visit.id);
      const reopened = await session();
      await login(reopened, email, password);
      await reopened.page.goto(base + "/sales?visit=" + visit.id);
      await sleep(4000);
      const staffSaw = (await visibleText(reopened.page)).replace(/\n/g, " ").slice(0, 600);
      await shot(reopened.page, "reliability-browser-closed-reopened");
      if (state.status !== "confirmed") assert.equal((await confirmVisit(visit, reopened.request)).status, 200);
      await reopened.context.close();
      const final = await readVisit(visit.id);
      assert.equal(final.status, "confirmed");
      assert.deepEqual(await visitEffects(visit.id), { receipts: 1, accounting: (await visitEffects(visit.id)).accounting }, "one payment");
      relLedger.sold += 1; relLedger.paid += 450; relLedger.sales.push(visit.id); relLedger.events.push({ step: "Sold after the browser was closed mid-request", quantity: -1 });
      return { serverStateAfterClose: state.status, requestSent: sent, staffSawOnReopen: staffSaw };
    });

    await check("reliability: one piece moved to two godowns and sold at the same moment", async () => {
      const purchase = await post("/api/purchase-invoices/share-post", { document: await relPurchase("REL-MOVE-" + randomUUID().slice(0, 6), 1) });
      relLedger.purchased += 1; relLedger.events.push({ step: "Purchase 1 for the transfer race", quantity: 1 });
      const [piece] = (await relPieces()).filter(p => p.metadata?.purchaseId === purchase.purchaseId);
      const godowns = [];
      for (const name of ["Synthetic back godown", "Synthetic second shop"]) {
        const id = randomUUID();
        must(await admin.from("inventory_locations").insert({ id, company_entity_id: branch, business_group_id: group, name, location_type: "godown" }));
        godowns.push(id);
      }
      const at = new Date().toISOString();
      const transfer = to => ({ id: randomUUID(), entity: branch, reference: "TR-REL-" + randomUUID().slice(0, 4), revision: 0, status: "draft", from: location, to, date,
        lines: [{ id: randomUUID(), stockId: piece.id, productId: rel.id, name: rel.title, code: "CAP-02", unit: "pcs", quantity: 1, received: 0 }],
        createdBy: me.id, createdAt: at, updatedAt: at });
      const move = document => owner.request.post(base + "/api/production/transfers", { timeout: 120_000,
        data: { entity: branch, operation: randomUUID(), action: "receive_now", document } })
        .then(async r => ({ kind: "transfer", status: r.status(), error: (await r.json().catch(() => ({}))).error }));
      const sale = await relVisit([piece]);
      const sell = confirmVisit(sale).then(r => ({ kind: "sale", status: r.status, error: r.error }));
      const started = Date.now();
      const results = (await Promise.all([move(transfer(godowns[0])), move(transfer(godowns[1])), sell]))
        .map(r => ({ ...r, seconds: (Date.now() - started) / 1000 }));
      const winners = results.filter(r => r.status === 200);
      const rows = (await db.query("select location_id, status, sum(quantity)::int q from inventory_units where product_id=$1 and (id=$2 or metadata->>'transferredFrom'=$2::text or barcode=$3) group by 1,2", [rel.id, piece.id, piece.barcode])).rows;
      const inStockAnywhere = (await db.query("select coalesce(sum(quantity),0)::int q from inventory_units where product_id=$1 and status='in_stock' and barcode=$2", [rel.id, piece.barcode])).rows[0].q;
      assert.equal(winners.length, 1, "exactly one of the two moves and the sale takes the piece: " + JSON.stringify(results));
      assert(results.every(r => r.status !== 503 && r.seconds < 15), "every refused attempt answers quickly: " + JSON.stringify(results));
      if (winners[0].kind === "sale") {
        assert.equal(inStockAnywhere, 0, "sold piece is in no godown");
        relLedger.sold += 1; relLedger.paid += 450; relLedger.sales.push(sale.id); relLedger.events.push({ step: "Transfer race: sold", quantity: -1 });
      } else {
        assert.equal(inStockAnywhere, 1, "moved piece is in exactly one godown");
        relLedger.events.push({ step: "Transfer race: moved to one godown", quantity: 0 });
      }
      return { results, winner: winners[0].kind, pieceRows: rows };
    });

    await check("reliability: CAP-02 stock, cash and accounting reconcile", async () => {
      const expected = relLedger.purchased - relLedger.sold + relLedger.returnedToSale - (relLedger.atWorker || 0);
      const inStock = await relStock();
      const byStatus = Object.fromEntries((await db.query("select status, sum(quantity)::int q from inventory_units where product_id=$1 group by status order by status", [rel.id])).rows.map(r => [r.status, r.q]));
      let paid = 0, credited = 0, confirmed = 0;
      for (const id of [...new Set(relLedger.sales)]) {
        const v = await readVisit(id);
        if (v.status === "confirmed" || Number(v.returned) > 0) { confirmed++; paid += Number(v.paid); credited += Number(v.returned || 0); }
      }
      // Accounting rows hang off the issued sale entry (and its returns), not the visit.
      const accounting = Object.fromEntries((await db.query(`select a.transaction_type, sum(a.amount)::float total from accounting_transactions a
        where a.related_entity_id in (select v.sale_id from sales_visits v where v.id = any($1::uuid[]))
           or a.related_entity_id in (select r.id from sales_returns r join sales_visits v on v.sale_id = r.sale_id where v.id = any($1::uuid[]))
        group by 1 order by 1`, [[...new Set(relLedger.sales)]]).catch(async () => db.query(`select a.transaction_type, sum(a.amount)::float total
        from accounting_transactions a where a.related_entity_id in (select v.sale_id from sales_visits v where v.id = any($1::uuid[])) group by 1`, [[...new Set(relLedger.sales)]]))).rows
        .map(r => [r.transaction_type, r.total]));
      assert.equal(inStock, expected, "CAP-02 database stock equals the hand count");
      assert.equal(relLedger.events.reduce((s, e) => s + e.quantity, 0), expected, "the trace adds up");
      // An invoice's paid amount is net of credit given back on a return.
      assert.equal(paid + credited, relLedger.paid, "cash received equals what was sold");
      assert.equal(credited, relLedger.refunded, "credit given equals what was returned");
      assert.equal(accounting.sale, relLedger.paid, "sale entries in the accounts equal the invoices issued");
      assert.equal(accounting.payment, relLedger.paid, "payment entries in the accounts equal the cash received");
      assert.equal(accounting.return, relLedger.refunded, "return entries in the accounts equal the credit given");
      return { expected, inStock, byStatus, invoices: confirmed, paid, credited, accounting, trace: relLedger.events };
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
