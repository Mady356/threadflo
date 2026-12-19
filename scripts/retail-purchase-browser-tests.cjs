/** Real Purchase route, isolated API fixtures; transaction semantics are separately exercised in PostgreSQL. */
const { chromium, expect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  { mkdirSync, writeFileSync } = require("node:fs"),
  { randomUUID } = require("node:crypto");
const base = process.env.RETAIL_TEST_URL || "http://localhost:3113",
  out = process.env.RETAIL_TEST_OUTPUT || "/private/tmp/threadflo-retail-qa";
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname))
  throw Error("Local server required");
mkdirSync(out, { recursive: true });
let browser;
(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  const c = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  await c.addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: base }]);
  await c.addInitScript(() => {
    localStorage.setItem("threadflo:purchase-source", "server");
    localStorage.setItem(
      "satvaseekr-dev-auth-user",
      JSON.stringify({
        id: "u-owner",
        email: "qa@example.test",
        name: "QA Owner",
        businessId: "bg-main",
        role: "owner",
        source: "development",
      }),
    );
  });
  const page = await c.newPage(),
    errors = [],
    drafts = new Map();
  require("./purchase-browser-evidence.cjs").installPurchaseEvidence(page, { out, fixtureIdentity: "retail-purchase-browser-tests · fictional API fixtures" });
  page.setDefaultTimeout(30000);
  page.setDefaultNavigationTimeout(120000);
  page.on("pageerror", (e) => errors.push(e.message));
  let commits = 0,
    posted,
    printRequests = 0,
    printBody;
  let orderingPhase;
  const orderingProof = [];
  const deferred = () => {
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    return { promise, resolve };
  };
  const entity = randomUUID(),
    location = randomUUID(),
    id = randomUUID(),
    pid = randomUUID(),
    supplier = randomUUID(),
    printer = randomUUID();
  const rule = {
    version: 2,
    fields: ["who", "product", "design", "colour"],
    separator: "/",
    supplierLabels: {},
    productLabels: { saree: "Saree" },
    colourLabels: {},
  };
  const doc = {
    id,
    form: "pe",
    h: {
      item_identity_version: 3,
      company_entity_id: entity,
      godown: location,
      party: supplier,
      supplier_name: "Fictional supplier",
      supplier_gstin: "",
      tax_treatment: "cgst_sgst",
      purchase_supplier_state: "matched",
      bill_no: "UI-FIXTURE-11",
      date: "2026-10-01",
      reverse: false,
      physical_receipt_confirmed: false,
      purchase_manual_entry: true,
      purchase_photo_review: true,
      item_naming_rule: JSON.stringify(rule),
    },
    lines: [
      {
        id: randomUUID(),
        pid: "",
        code: "Fixture/Saree/01",
        supplierCode: "R1",
        category: "saree",
        name: "Cotton saree",
        qty: 11,
        unit: "pcs",
        rate: 100,
        disc: 0,
        gst: 5,
        hsn: "500790",
      },
    ],
    conf: {},
    history: [],
    sourceTotal: 1155,
  };
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== new URL(base).origin || u.pathname.startsWith("/api/"))
      return route.fulfill({
        status: 503,
        json: { error: "Unmocked test request blocked" },
      });
    return route.continue();
  });
  await page.route("**/api/workspace/bootstrap", (r) =>
    r.fulfill({
      json: {
        user: { id: "u-owner", role: "owner" },
        business: { id: "bg-main", name: "Fixture shop", is_demo: true },
        entities: [{ id: entity, name: "Fixture shop" }],
        locations: [
          {
            id: location,
            name: "Counter",
            company_entity_id: entity,
            location_type: "store",
          },
        ],
        activeEntityId: entity,
      },
    }),
  );
  await page.route("**/api/purchase-invoices?**", (r) =>
    r.fulfill({
      json: {
        drafts: [],
        receipts: [],
        discarded: [],
        resolved: [],
        next: null,
      },
    }),
  );
  await page.route("**/api/purchase-invoices/worklist", (r) =>
    r.fulfill({
      json: {
        drafts: [],
        receipts: [],
        discarded: [],
        resolved: [],
        next: null,
      },
    }),
  );
  await page.route("**/api/purchase-invoices/supplier-credit?**", r => r.fulfill({json:{notes:[]}}));
  await page.route("**/api/purchase-invoices/source?**", (r) =>
    r.fulfill({
      json: {
        suppliers: [
          {
            id: supplier,
            name: "Fictional supplier",
            party_type: "supplier",
            business_group_id: "bg-main",
          },
        ],
        codes: [],
        slice: {
          supplierId: supplier,
          products: [],
          itemMasters: [],
          lines: {},
          codes: [],
        },
      },
    }),
  );
  await page.route("**/api/item-naming**", (r) =>
    r.fulfill({ json: { rule, revision: 0, editable: true } }),
  );
  await page.route("**/api/capture/profiles**", (r) =>
    r.fulfill({ json: { profiles: [] } }),
  );
  await page.route("**/api/visual-decomposition/session", (r) =>
    r.fulfill({ json: {} }),
  );
  await page.route("**/api/visual-decomposition/catalog", (r) =>
    r.fulfill({ json: { masters: [] } }),
  );
  await page.route("**/api/visual-decomposition/draft**", async (r) => {
    const req = r.request(),
      u = new URL(req.url());
    if (req.method() === "GET")
      return r.fulfill({
        json: drafts.get(u.searchParams.get("key")) || {
          savedAt: Date.now(),
          doc,
        },
      });
    if (req.method() === "DELETE")
      return r.fulfill({ json: { deleted: true } });
    const b = req.postDataJSON();
    if (orderingPhase?.id === b.doc?.id && orderingPhase.holdPut && !orderingPhase.putHeld) {
      orderingPhase.putHeld = true;
      await orderingPhase.putGate.promise;
    }
    drafts.set(b.key, { savedAt: b.savedAt, doc: b.doc });
    return r.fulfill({ json: { saved: true } });
  });
  await page.route("**/api/purchase-invoices/identity", (r) => {
    const d = r.request().postDataJSON().document;
    return r.fulfill({
      json: {
        document: {
          ...d,
          h: { ...d.h, item_naming_rule: JSON.stringify(rule) },
          lines: d.lines.map((l) => ({
            ...l,
            pid: "",
            purchaseMatch: "new",
            purchaseNewItem: true,
            needsSetup: false,
          })),
        },
      },
    });
  });
  await page.route("**/api/purchase-invoices/share-post", async (r) => {
    const requested = r.request().postDataJSON().document;
    if (orderingPhase?.id === requested.id) {
      orderingPhase.postStarted = true;
      if (orderingPhase.holdPost) await orderingPhase.postGate.promise;
      const saved = {
        ...requested,
        recordId: orderingPhase.purchaseId,
        confirmed: true,
        h: { ...requested.h, purchase_stage: "posted" },
      };
      return r.fulfill({ json: { document: saved, purchaseId: saved.recordId, stage: "posted" } });
    }
    if (!posted) {
      commits++;
      posted = {
        ...r.request().postDataJSON().document,
        recordId: randomUUID(),
        confirmed: true,
      };
      posted.h.purchase_stage = "posted";
      posted.lines[0].pid = pid;
    }
    return r.fulfill({
      json: { document: posted, purchaseId: posted.recordId, stage: "posted" },
    });
  });
  const units = Array.from({ length: 11 }, (_, i) => ({
    id: randomUUID(),
    barcode: "UF-UI-FIXTURE-" + i,
    name: "Cotton saree",
    code: "ET-SA-18",
    colour: i < 6 ? "Navy" : "Red",
    size: "M",
  }));
  await page.route("**/api/bridge/printers", (r) =>
    r.fulfill({
      json: {
        printers: [
          {
            id: printer,
            display_name: "Isolated label queue",
            purpose: "labels",
          },
        ],
      },
    }),
  );
  let queuedPrintJob, resolvedUnknownPrint = false;
  await page.route("**/api/retail/purchase-labels**", (r) => {
    if (r.request().method() === "GET") {
      const params = new URL(r.request().url()).searchParams;
      assert.equal(params.get("scope"), "all");
      if (params.has("scopeVersion")) { assert.equal(params.get("scopeVersion"), "a".repeat(64)); resolvedUnknownPrint = true; }
      return r.fulfill({
        json: {
          units,
          scope: "all",
          scopeVersion: "a".repeat(64),
          job: params.has("scopeVersion") ? queuedPrintJob : null,
          reference: "PUR-1042",
          layout: {
            widthMm: 50,
            heightMm: 30,
            gapMm: 3,
            elements: [
              {
                id: "barcode",
                type: "barcode",
                x: 3,
                y: 12,
                w: 44,
                h: 12,
                field: "barcode",
                symbology: "code128",
                showText: true,
              },
            ],
          },
        },
      });
    }
    printRequests++;
    printBody = r.request().postDataJSON();
    assert.equal(printBody.scope, "all");
    assert.equal(printBody.scopeVersion, "a".repeat(64));
    queuedPrintJob = { id: randomUUID(), status: "queued" };
    return r.fulfill({ json: { job: queuedPrintJob } });
  });
  await page.goto(base + "/purchase", { waitUntil: "domcontentloaded" });
  await page
    .getByRole("heading", { name: "Purchase", exact: true })
    .waitFor({ timeout: 60000 });
  await page.screenshot({ path: out + "/purchase-home-390.png" });
  await page.evaluate(
    ({ doc }) => {
      localStorage.setItem(
        `threadflo:draft:v1:bg-main:u-owner:${doc.h.company_entity_id}:pe:${doc.id}`,
        JSON.stringify({ savedAt: Date.now(), doc }),
      );
    },
    { doc },
  );
  await page.goto(base + "/purchase/purchase-entry?draft=" + id, {
    waitUntil: "domcontentloaded",
  });
  await page
    .locator(".retail-purchase")
    .waitFor({ timeout: 20000 })
    .catch(async (e) => {
      await page.screenshot({ path: out + "/purchase-blocked.png" });
      console.error(await page.locator("body").innerText());
      throw e;
    });
  await expect(
    page.getByRole("button", { name: "Review purchase entry", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: /^Received items/ }).click();
  await page
    .getByRole("dialog", { name: "Received items", exact: true })
    .getByRole("button", { name: "Done", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Review purchase entry", exact: true }),
  )
    .toBeEnabled({ timeout: 15000 })
    .catch(async (e) => {
      console.error(await page.locator("body").innerText());
      await page.screenshot({ path: out + "/purchase-validation.png" });
      throw e;
    });
  await page.locator(".retail-purchase").evaluate((e) => (e.scrollTop = 0));
  await page.waitForTimeout(250);
  await page.screenshot({ path: out + "/purchase-review-390.png" });
  await page
    .getByRole("button", { name: "Edit Cotton saree", exact: true })
    .click();
  await expect(
    page.getByLabel("Cotton saree Rate · ₹/pcs", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Item details", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "New item", exact: true });
  await expect(
    editor.getByLabel("Supplier article *", { exact: true }),
  ).toHaveValue("R1");
  await editor
    .getByLabel("Supplier article *", { exact: true })
    .fill("R1-CORRECTED");
  await editor.getByLabel("Product type *", { exact: true }).fill("lehenga");
  await editor
    .getByLabel("Item name *", { exact: true })
    .fill("Corrected design");
  await expect(
    editor.getByLabel("Business code", { exact: true }),
  ).toHaveAttribute("readonly", "");
  await editor
    .getByRole("button", { name: "Add item to purchase", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Edit Corrected design", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Item details", exact: true }).click();
  await expect(
    page.getByRole("dialog").getByLabel("Supplier article *", { exact: true }),
  ).toHaveValue("R1-CORRECTED");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Add item to purchase", exact: true })
    .click();
  assert.equal(
    await page.getByRole("heading", { name: /colour count/i }).count(),
    0,
  );
  await page.getByRole("button", { name: /^Received items/ }).click();
  await page.getByLabel("Received Corrected design", { exact: true }).fill("9");
  await page.screenshot({ path: out + "/purchase-short-390.png" });
  await page
    .getByRole("dialog", { name: "Received items", exact: true })
    .getByRole("button", { name: "Done", exact: true })
    .click();
  await page.getByRole('button', {name:'Apply item details',exact:true}).click();
  await expect(page.getByRole('button',{name:'Edit Corrected design',exact:true})).toHaveAttribute('aria-expanded','false');
  await expect(
    page.getByRole("button", { name: "Review purchase entry", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: /^Received items/ }),
  ).toContainText("9 of 11");
  await page.getByRole("button", { name: /^Received items/ }).click();
  await page
    .getByLabel("Received Corrected design", { exact: true })
    .fill("11");
  await page
    .getByRole("dialog", { name: "Received items", exact: true })
    .getByRole("button", { name: "Done", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Review purchase entry", exact: true })
    .click();
  assert.equal(commits, 0, "Opening preview has no posting effects");
  await expect(
    page.getByRole("dialog", { name: "Purchase entry preview", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back to items", exact: true }).click();
  assert.equal(commits, 0, "Back to edit preserves draft without posting");
  await page
    .getByRole("button", { name: "Review purchase entry", exact: true })
    .click();
  await page.screenshot({ path: out + "/purchase-preview-390.png" });
  await page
    .getByRole("button", { name: "Confirm purchase", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Share purchase files", exact: true })
    .waitFor();
  assert(
    new URL(page.url()).pathname.startsWith("/purchase/"),
    "stays in Purchase",
  );
  await page.screenshot({ path: out + "/purchase-recorded-390.png" });
  assert.equal(commits, 1);
  await page
    .getByRole("button", { name: "Print labels Choose ›", exact: true })
    .click();
  await page.locator(".purchase-label-article summary").filter({hasText:"ET-SA-18"}).click();
  const labelQuantity = page.getByRole("textbox", {
    name: "Label quantity Cotton saree Navy M",
    exact: true,
  });
  await labelQuantity.fill("7");
  await expect(
    page.getByRole("button", { name: "Print 11 labels", exact: true }),
  ).toBeDisabled();
  assert.equal(printRequests, 0, "invalid quantity never queues a job");
  await labelQuantity.fill("6");
  await page.screenshot({ path: out + "/purchase-label-quantities-390.png" });
  await page
    .getByRole("button", { name: "Print 11 labels", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Label preview", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("img", { name: /Piece barcode UF-UI-FIXTURE/ }),
  ).toHaveCount(2);
  assert.equal(printRequests, 0, "preview does not print");
  await page.screenshot({ path: out + "/purchase-label-preview-390.png" });
  await page.getByRole("button", { name: "Print labels", exact: true }).click();
  await page.getByText("Labels queued", { exact: true }).waitFor();
  assert.equal(printBody.unitIds.length, 11);
  assert.equal(new Set(printBody.unitIds).size, 11);
  assert.equal(
    printBody.expectedLayout.widthMm,
    50,
    "queues the reviewed paper layout",
  );
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page
    .getByRole("button", { name: "Print labels Choose ›", exact: true })
    .click();
  await page.getByText("Labels queued", { exact: true }).waitFor();
  assert.equal(
    printRequests,
    1,
    "reopening retains original job, no silent reprint",
  );
  await page.screenshot({ path: out + "/purchase-labels-390.png" });
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(key => key.startsWith("threadflo:retail-labels:") && key.endsWith(":all"));
    const pending = JSON.parse(localStorage.getItem(key));
    pending.job = null; // Lost acknowledgment: keep the original UUID and exact selection.
    localStorage.setItem(key, JSON.stringify(pending));
  });
  await page.getByRole("button", { name: "Print labels Choose ›", exact: true }).click();
  await page.getByText("Labels queued", { exact: true }).waitFor();
  assert.equal(resolvedUnknownPrint, true, "An unresolved request queries its retained stock scope");
  assert.equal(printRequests, 1, "Recovering a lost print acknowledgment creates no new request");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  for (const width of [360, 412, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(100);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
    );
    await page.screenshot({ path: out + `/purchase-recorded-${width}.png` });
  }
  const blocked = structuredClone(doc);
  blocked.id = randomUUID();
  blocked.h.physical_receipt_confirmed = true;
  delete blocked.h.item_naming_rule;
  const key = `threadflo:draft:v1:bg-main:u-owner:${entity}:pe:${blocked.id}`;
  drafts.set(key, { savedAt: Date.now(), doc: blocked });
  await page.evaluate(
    ({ key, blocked }) =>
      localStorage.setItem(
        key,
        JSON.stringify({ savedAt: Date.now(), doc: blocked }),
      ),
    { key, blocked },
  );
  const lookupError =
    "This workflow needs the retail database update. Your draft and photos are retained.";
  await page.route("**/api/purchase-invoices/identity", (r) =>
    r.fulfill({ status: 503, json: { error: lookupError } }),
  );
  await page.goto(base + "/purchase/purchase-entry?draft=" + blocked.id, {
    waitUntil: "domcontentloaded",
  });
  await expect(page.locator(".retail-error")).toContainText(lookupError);
  await expect(
    page.getByRole("button", { name: "Review purchase entry", exact: true }),
  ).toBeDisabled();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: out + "/purchase-naming-unavailable.png" });
  await page.route("**/api/purchase-invoices/identity", (r) => {
    const d = r.request().postDataJSON().document;
    return r.fulfill({
      json: {
        document: {
          ...d,
          h: { ...d.h, item_naming_rule: JSON.stringify(rule) },
          lines: d.lines.map((l) => ({
            ...l,
            code: "Fixture/Saree/01",
            pid: "",
            purchaseMatch: "new",
            purchaseNewItem: true,
            needsSetup: false,
          })),
        },
      },
    });
  });
  await page
    .getByRole("button", { name: "Retry item lookup", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Review purchase entry", exact: true }),
  ).toBeEnabled();
  assert.equal(
    commits,
    1,
    "Lookup failure and recovery never submits a purchase.",
  );
  // Observe real application fetch dispatch/settlement before network routing.
  // The probe does not replace requests, payloads or responses. Each phase has
  // its own valid draft and explicit route gate; the original posting/label
  // assertions above remain unchanged and keep their original commit count.
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window);
    window.__purchaseDraftOrdering = [];
    window.fetch = (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.url || String(input), location.href),
        method = String(init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase(),
        kind = method === "PUT" && url.pathname === "/api/visual-decomposition/draft" ? "PUT"
          : method === "POST" && url.pathname === "/api/purchase-invoices/share-post" ? "POST" : null;
      let id;
      if (kind) {
        try { const body = JSON.parse(init.body); id = body.doc?.id || body.document?.id; } catch { /* Request remains untouched. */ }
        window.__purchaseDraftOrdering.push({ kind, event: "dispatch", id, at: Date.now() });
      }
      return fetch(input, init).then((response) => {
        if (kind) window.__purchaseDraftOrdering.push({ kind, event: "settled", id, status: response.status, at: Date.now() });
        return response;
      }, (failure) => {
        if (kind) window.__purchaseDraftOrdering.push({ kind, event: "rejected", id, at: Date.now() });
        throw failure;
      });
    };
  });
  await page.clock.install();
  const orderingEvents = async () => page.evaluate(() => window.__purchaseDraftOrdering);
  async function openOrderingDraft(name, controls) {
    const fixture = structuredClone(doc);
    fixture.id = randomUUID();
    fixture.h.bill_no = `ORDERING-${name}-${fixture.id.slice(0, 8)}`;
    fixture.h.physical_receipt_confirmed = true;
    const key = `threadflo:draft:v1:bg-main:u-owner:${entity}:pe:${fixture.id}`;
    orderingPhase = { id: fixture.id, purchaseId: randomUUID(), putGate: deferred(), postGate: deferred(), ...controls };
    drafts.set(key, { savedAt: Date.now(), doc: fixture });
    await page.evaluate(({ key, fixture }) => localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), doc: fixture })), { key, fixture });
    await page.goto(base + "/purchase/purchase-entry?draft=" + fixture.id, { waitUntil: "domcontentloaded" });
    await page.locator(".retail-purchase").waitFor({ timeout: 20000 });
    await expect(page.getByRole("button", { name: "Review purchase entry", exact: true })).toBeEnabled();
    return fixture;
  }

  // Phase A: a PUT that is already in flight must settle before business POST.
  await openOrderingDraft("INFLIGHT", { holdPut: true, holdPost: true });
  await expect.poll(() => Boolean(orderingPhase.putHeld)).toBe(true);
  await page.getByRole("button", { name: "Review purchase entry", exact: true }).click();
  await page.getByRole("button", { name: "Confirm purchase", exact: true }).click();
  const waitingPreview = page.getByRole("dialog", { name: "Purchase entry preview", exact: true });
  await expect(waitingPreview.locator(".tf-primary")).toBeDisabled();
  try {
    const heldEvents = await orderingEvents();
    orderingProof.push({ phase: "inflight-put-held", events: heldEvents });
    writeFileSync(out + "/purchase-draft-ordering.json", JSON.stringify(orderingProof, null, 2));
    assert.equal(heldEvents.filter((event) => event.kind === "POST" && event.event === "dispatch").length, 0,
      "Purchase POST must wait for the already-dispatched draft PUT acknowledgment");
  } finally {
    orderingPhase.putGate.resolve();
    orderingPhase.postGate.resolve();
  }
  await page.getByRole("button", { name: "Share purchase files", exact: true }).waitFor();
  const finishedPut = await orderingEvents(),
    putSettled = finishedPut.findIndex((event) => event.kind === "PUT" && event.event === "settled"),
    postDispatched = finishedPut.findIndex((event) => event.kind === "POST" && event.event === "dispatch");
  assert(putSettled >= 0 && postDispatched > putSettled, "The acknowledged draft PUT precedes the business POST dispatch");
  orderingProof.push({ phase: "inflight-put-released", events: finishedPut });

  // Phase B: freeze the clock only after initial restore/matching/save settles.
  // A note edit then schedules the actual 400ms autosave. Confirm while that
  // timer is pending, hold POST, and fire the timer without timing guesses.
  await openOrderingDraft("PENDING-TIMER", { holdPost: true });
  await expect.poll(async () => (await orderingEvents()).filter((event) => event.kind === "PUT" && event.event === "settled").length).toBeGreaterThan(0);
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 50));
  await page.clock.runFor(1000);
  await expect.poll(async () => {
    const events = await orderingEvents();
    return events.filter((event) => event.kind === "PUT" && event.event === "dispatch").length
      - events.filter((event) => event.kind === "PUT" && ["settled", "rejected"].includes(event.event)).length;
  }).toBe(0);
  await page.evaluate(() => { window.__purchaseDraftOrdering = []; });
  const orderingArticle = page.getByRole("button", { name: "Edit Cotton saree", exact: true });
  await orderingArticle.click();
  await page.getByRole("button", { name: "+ Add note", exact: true }).click();
  const orderingNote = page.locator(".purchase-item-note-overlay");
  await orderingNote.getByRole("textbox", { name: "Item note", exact: true }).fill("Retained during the posting-order regression");
  await orderingNote.getByRole("button", { name: "Save note", exact: true }).click();
  await orderingArticle.click();
  await expect(orderingArticle).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "Review purchase entry", exact: true }).click();
  await page.getByRole("button", { name: "Confirm purchase", exact: true }).click();
  await expect.poll(() => Boolean(orderingPhase.postStarted)).toBe(true);
  try {
    await page.clock.runFor(500);
    const duringPost = await orderingEvents();
    orderingProof.push({ phase: "pending-timer-fired-during-post", events: duringPost });
    writeFileSync(out + "/purchase-draft-ordering.json", JSON.stringify(orderingProof, null, 2));
    assert.equal(duringPost.filter((event) => event.kind === "PUT" && event.event === "dispatch").length, 0,
      "A pending Purchase autosave timer must not dispatch a draft PUT while posting is locked");
  } finally {
    orderingPhase.postGate.resolve();
  }
  await page.getByRole("button", { name: "Share purchase files", exact: true }).waitFor();
  await page.clock.runFor(1000);
  const afterPost = await orderingEvents();
  assert.equal(afterPost.filter((event) => event.kind === "PUT" && event.event === "dispatch").length, 0,
    "Successful Purchase posting must not resurrect the skipped draft autosave");
  orderingProof.push({ phase: "pending-timer-after-post", events: afterPost });
  writeFileSync(out + "/purchase-draft-ordering.json", JSON.stringify(orderingProof, null, 2));
  await page.clock.resume();
  orderingPhase = undefined;
  assert.deepEqual(errors, []);
  writeFileSync(
    out + "/purchase-results.json",
    JSON.stringify(
      {
        result: "PASS",
        fixtures: true,
        commits,
        printRequests,
        units: 11,
        draftOrderingPhases: orderingProof.length,
        errors,
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS actual Purchase route, receipt distinction, same recorded record and durable label request: " +
      out,
  );
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => browser?.close());
