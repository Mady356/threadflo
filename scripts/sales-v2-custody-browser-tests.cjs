/** Fictional HTTP only. Real operational routes, native 390x844 captures.
 * Persistence is proven separately by custody-receipt-api-tests, not here. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium, expect } = require("@playwright/test");
const { PDFDocument } = require("pdf-lib");
const { require: typed } = require("tsx/cjs/api");
const { saleTax } = typed("../lib/tax/sales.ts", __filename);
const { source } = require("./fixtures/sales-return-source.cjs");
const {
  id,
  entity,
  location,
  locations,
  initialStore,
} = require("./fixtures/design-fidelity.cjs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const out = process.env.THREADFLO_CUSTODY_OUTPUT || "/private/tmp/threadflo-sales-v2-qa/custody";
fs.mkdirSync(out, { recursive: true });
const custodyId = id(33000),
  serviceId = id(33001),
  lineId = id(33002),
  invoiceId = id(33003),
  customerId = id(980),
  worker = id(33004),
  business = "demo-palki-2026",
  key = `threadflo:customer-custody:v1:${business}:u-owner:${entity}:${custodyId}`,
  draftKey = `threadflo:customer-custody:v1:${business}:u-owner:${entity}:new`;
const profile = {
  id: id(33005),
  effectiveFrom: "2025-09-22",
  status: "approved",
  hsn: "999799",
  description: "Fictional service classification",
  category: "service",
  form: "service",
  construction: "",
  fibre: "",
  rule: "fixed",
  treatment: "standard",
  rate: 18,
  source: "manual",
  reference: "Fictional reviewed SAC",
  evidence: "Mocked HTTP only",
};
const store = structuredClone(initialStore);
store.businessGroup.name = "Example Studio";
store.companyEntities[0].name = "Example Studio";
store.companyEntities[0].gstin = "27AAACF1234A1Z3";
const workspace = {
  user: { id: "u-owner", role: "owner" },
  business: store.businessGroup,
  entities: store.companyEntities,
  locations,
  activeEntityId: entity,
};
const now = "2026-11-23T10:00:00Z";
function saved(stage = "received", invoice = false) {
  const n = { received: 1, with_karigar: 2, ready: 3, handed_over: 4 }[stage],
    issueId = id(33010),
    ref = `JI/${issueId.replaceAll("-", "").slice(0, 16).toUpperCase()}`;
  const events = [
    { id: id(33009), action: "intake", at: "2026-11-22T10:00:00Z" },
    ...(n > 1
      ? [
          {
            id: issueId,
            action: "issue",
            at: "2026-11-22T11:00:00Z",
            issueReference: ref,
            issueReceiptId: issueId,
          },
        ]
      : []),
    ...(n > 2 ? [{ id: id(33011), action: "receive", at: now }] : []),
    ...(n > 3 ? [{ id: id(33012), action: "handover", at: now }] : []),
  ];
  return {
    version: 1,
    custody: {
      id: custodyId,
      business_id: business,
      company_entity_id: entity,
      order_id: custodyId,
      service_line_id: lineId,
      customer_id: customerId,
      location_id: location,
      garment: "Blue silk blouse",
      instructions: "Shorten sleeves",
      quote: 1200,
      stage,
      revision: n,
    },
    customer: { id: customerId, name: "Meera Shah", phone: "0000006641" },
    reference: "SO-2071",
    events,
    invoice: invoice ? { visitId: invoiceId, reference: "SI-1131" } : null,
    referenceAssets: [],
    issueReceipt:
      n > 1
        ? {
            id: issueId,
            reference: ref,
            sourceType: "customer_custody",
            createdAt: "2026-11-22T11:00:00Z",
            snapshot: {
              version: 1,
              sourceType: "customer_custody",
              ownership: "customer",
              eventId: issueId,
              custodyId,
              custodyRevision: 2,
              orderId: custodyId,
              orderReference: "SO-2071",
              serviceLineId: lineId,
              garment: "Blue silk blouse",
              instructions: "Shorten sleeves",
              issuedAt: "2026-11-22T11:00:00Z",
              issuedBy: id(33099),
              quantity: 1,
              unit: "piece",
              customer: { id: customerId, name: "Meera Shah" },
              karigar: { id: worker, name: "Ramesh" },
              location: { id: location, name: "Main Godown" },
            },
          }
        : null,
  };
}
function invoice() {
  const record = source(),
    v = record.document,
    d = v.document;
  Object.assign(record, {
    id: invoiceId,
    invoice_number: "SI-1131",
    total: 1200,
    paid: 1200,
    balance_due: 0,
    fulfilled: false,
    created_at: now,
    updated_at: now,
  });
  Object.assign(v, { id: invoiceId, createdAt: now, updatedAt: now });
  d.id = invoiceId;
  Object.assign(d.h, {
    party: customerId,
    customer_name: "Meera Shah",
    mobile: "0000006641",
    date: "2026-11-23",
    acc_date: "2026-11-23",
    issued_invoice_number: "SI-1131",
    custody_reference: "SO-2071",
    gst_reviewed: true,
  });
  d.lines = [
    {
      id: lineId,
      pid: serviceId,
      name: "Sleeve alteration",
      code: "SERVICE-1",
      qty: 1,
      unit: "service",
      rate: 1200,
      custom: true,
      serviceOnly: true,
      sourceCustodyId: custodyId,
      sourceCustodyRevision: 3,
      custodyGarment: "Blue silk blouse",
      tax_profile: JSON.stringify(profile),
      handover: "Collect later",
      handoverExplicit: true,
      priceKnown: true,
    },
  ];
  const tax = saleTax(d);
  assert.deepEqual(tax.issues, []);
  d.taxSnapshot = tax.snapshot;
  record.lines = [
    {
      id: lineId,
      snapshot: d.lines[0],
      quantity: 1,
      handed: 0,
      returned: 0,
      total: 1200,
      task_id: null,
      readiness: "Ready",
    },
  ];
  record.receipts = [
    {
      id: id(33020),
      event_id: id(33021),
      mode: "UPI",
      amount: 1200,
      status: "staff_recorded",
      created_at: now,
    },
  ];
  return record;
}
async function main() {
  const workerPdf = await PDFDocument.create();
  workerPdf.addPage([420, 595]);
  workerPdf.setTitle("Fictional worker receipt HTTP fixture");
  const workerPdfBytes = Buffer.from(await workerPdf.save());
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROMIUM_PATH ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  });
  const captures = [],
    errors = [],
    consoleHealth = [],
    posts = [],
    operations = new Map();
  let state = saved(),
    record = invoice(),
    writeMode = "ok",
    readMode = "ok",
    directoryMode = "ok",
    invoiceReadMode = "ok",
    hold = [],
    commits = 0;
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    await context.addCookies([
      { name: "satvaseekr_dev_auth", value: "1", url: base },
    ]);
    await context.addInitScript(
      ({ store }) => {
        localStorage.setItem(
          "satvaseekr-dev-auth-user",
          JSON.stringify({
            id: "u-owner",
            businessId: "demo-palki-2026",
            name: "Example operator",
            email: "fixture@example.invalid",
            role: "owner",
            source: "development",
          }),
        );
        localStorage.setItem(
          "satvaseekr_os_local_data_v1",
          JSON.stringify(store),
        );
      },
      { store },
    );
    const page = await context.newPage();
    let workerReceiptReads = 0;
    await context.route("**/api/sales/custody/*/worker-receipt?*", async (route) => {
      const request = route.request(), url = new URL(request.url());
      assert.equal(request.method(), "GET");
      assert.equal(url.pathname, `/api/sales/custody/${custodyId}/worker-receipt`);
      assert.equal(url.searchParams.get("entity"), entity);
      assert.equal(url.searchParams.get("event"), id(33010));
      workerReceiptReads++;
      return route.fulfill({ contentType: "application/pdf", body: workerPdfBytes });
    });
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (!["warning", "error"].includes(m.type())) return;
      const text = m.text(),
        url = m.location().url;
      consoleHealth.push({
        level: m.type(),
        text,
        url,
        classification:
          url.startsWith(base + "/api/") &&
          /^Failed to load resource: (?:the server responded with a status of (?:403|404|409|503)\b|net::ERR_FAILED)/.test(
            text,
          )
            ? "expected-fictional-resource-failure"
            : "review-required",
      });
    });
    await page.route("**/*", async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (url.origin !== base) return route.abort();
      if (url.pathname === "/fixture-custody-reset")
        return route.fulfill({
          contentType: "text/html",
          body: "<!doctype html><title>Fictional fixture reset</title>",
        });
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (url.pathname === "/api/workspace/bootstrap")
        return route.fulfill({ json: workspace });
      if (url.pathname === "/api/sales/custody") {
        assert.equal(
          url.searchParams.get("entity") || request.postDataJSON()?.entity,
          entity,
        );
        if (request.method() === "GET") {
          if (url.searchParams.get("workers"))
            return route.fulfill({
              json: {
                workers:
                  directoryMode === "empty"
                    ? []
                    : [{ id: worker, name: "Ramesh" }],
              },
            });
          if (url.searchParams.get("services"))
            return route.fulfill({
              json: {
                version: 1,
                items:
                  directoryMode === "empty"
                    ? []
                    : [
                        {
                          id: serviceId,
                          name: "Sleeve alteration",
                          code: "SERVICE-1",
                          unit: "service",
                          profile,
                        },
                      ],
              },
            });
          if (url.searchParams.get("operation")) {
            if (writeMode === "denied")
              return route.fulfill({
                status: 403,
                json: { error: "Fictional permission changed" },
              });
            return route.fulfill({
              json: {
                result:
                  operations.get(url.searchParams.get("operation"))?.result ||
                  null,
                confirmedAbsent: !operations.has(
                  url.searchParams.get("operation"),
                ),
              },
            });
          }
          if (readMode === "loading")
            await new Promise((resolve) => hold.push(resolve));
          if (readMode === "error")
            return route.fulfill({
              status: 503,
              json: { error: "Fictional custody unavailable" },
            });
          return route.fulfill({ json: state });
        }
        const body = request.postDataJSON();
        posts.push(body);
        assert.equal(body.id, custodyId);
        assert.match(body.operation, /^[0-9a-f-]{36}$/);
        if (writeMode === "known")
          return route.fulfill({
            status: 409,
            json: {
              error: "Fictional custody revision changed",
              outcome: "not_applied",
            },
          });
        if (writeMode === "denied")
          return route.fulfill({
            status: 403,
            json: { error: "Fictional permission changed" },
          });
        if (operations.has(body.operation)) {
          assert.equal(
            JSON.stringify(body),
            operations.get(body.operation).fingerprint,
          );
          return route.fulfill({ json: operations.get(body.operation).result });
        }
        const action = body.request.action;
        if (action === "intake") {
          assert.equal(body.request.received, true);
          assert.equal(
            body.request.garment,
            "Blue silk blouse",
            "The native fixed1piece suffix is display-only, never appended to the stored description",
          );
          state = saved();
        } else if (action === "issue") {
          assert.equal(body.request.karigar, worker);
          state = saved("with_karigar");
        } else if (action === "receive") {
          assert.equal(body.request.location, location);
          state = saved("ready");
        } else {
          assert.equal(action, "handover");
          assert.equal(body.request.confirmed, true);
          state = saved("handed_over", true);
        }
        operations.set(body.operation, {
          fingerprint: JSON.stringify(body),
          result: structuredClone(state),
        });
        commits++;
        if (writeMode === "lost")
          return route.fulfill({
            status: 503,
            json: { error: "Fictional committed handover response lost" },
          });
        return route.fulfill({ json: state });
      }
      if (url.pathname === "/api/sales/visits") {
        if (request.method() === "GET")
          if (invoiceReadMode === "error")
            return route.fulfill({
              status: 503,
              json: { error: "Fictional saved service invoice unavailable" },
            });
        if (request.method() === "GET")
          return url.searchParams.get("id") === invoiceId
            ? route.fulfill({ json: record })
            : route.fulfill({
                status: 404,
                json: { error: "Fictional fresh service draft" },
              });
        const body = request.postDataJSON();
        posts.push(body);
        if (body.action === "confirm") {
          state = saved("ready", true);
          record = invoice();
          record.document = structuredClone(body.document);
          record.document.id = invoiceId;
          record.id = invoiceId;
          record.document.status = "confirmed";
          record.document.document.h.issued_invoice_number = "SI-1131";
          record.document.document.confirmed = true;
          return route.fulfill({ json: record });
        }
        return route.fulfill({
          json: {
            ...record,
            id: body.id,
            status: "active",
            revision: 1,
            document: { ...body.document, revision: 1 },
          },
        });
      }
      if (url.pathname === "/api/sales/customers")
        return route.fulfill({
          json: { customers: [state.customer], next: null },
        });
      if (url.pathname === "/api/sales/orders")
        return route.fulfill({ json: { orders: [], next: null } });
      if (url.pathname === "/api/sales/credits")
        return route.fulfill({ json: { version: 1, credits: [] } });
      if (url.pathname === "/api/sales/refunds")
        return route.fulfill({
          json: { ledgerVersion: 1, payables: [], payments: [] },
        });
      return route.fulfill({ json: { profiles: [], rows: [], next: null } });
    });
    async function capture(name) {
      await page.evaluate(() => document.fonts.ready);
      await expect
        .poll(() =>
          page
            .locator(".tf-app img:visible")
            .evaluateAll((images) =>
              images.every((img) => img.complete && img.naturalWidth > 0),
            ),
        )
        .toBe(true);
      await page
        .locator(".tf-app img:visible")
        .evaluateAll((images) =>
          Promise.all(images.map((img) => img.decode())),
        );
      await page.addStyleTag({
        content:
          "*,*::before,*::after{animation:none!important;transition:none!important}",
      });
      await page.screenshot({ path: `${out}/${name}.png` });
      const measure = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth > innerWidth,
        font: getComputedStyle(
          document.querySelector(
            ".tf-custody,.closed-garment-record,.sales-v2-service-record,.sales-v2-service-checkout",
          ) || document.body,
        ).fontFamily,
        fields: Array.from(
          document.querySelectorAll(".sales-v2-custody-field"),
        ).map((node) => ({
          rect: node.getBoundingClientRect().toJSON(),
          height: getComputedStyle(node).height,
          minHeight: getComputedStyle(node).minHeight,
          padding: getComputedStyle(node).padding,
          display: getComputedStyle(node).display,
        })),
        header: document
          .querySelector(".tf-task-header")
          ?.getBoundingClientRect()
          .toJSON(),
        footer: document
          .querySelector(".sales-v2-custody-footer")
          ?.getBoundingClientRect()
          .toJSON(),
        sheet: document
          .querySelector(".tf-sheet")
          ?.getBoundingClientRect()
          .toJSON(),
      }));
      assert.equal(measure.overflow, false, name + " horizontal overflow");
      assert.match(measure.font, /Manrope/, name + " font");
      captures.push({ name, measure });
      fs.writeFileSync(
        out + "/captures.json",
        JSON.stringify(captures, null, 2),
      );
      console.log("Captured", name);
    }
    async function reset(stage = "received", invoiced = false) {
      await page.goto(base + "/fixture-custody-reset");
      state = saved(stage, invoiced);
      record = invoice();
      writeMode = "ok";
      readMode = "ok";
      directoryMode = "ok";
      invoiceReadMode = "ok";
      operations.clear();
      await page.evaluate(() => {
        for (const key of Object.keys(localStorage))
          if (
            key.startsWith("threadflo:customer-custody:") ||
            key.startsWith("threadflo:sales:v3:")
          )
            localStorage.removeItem(key);
      });
    }
    async function openRecord(stage = "received", invoiced = false) {
      await reset(stage, invoiced);
      await page.goto(`${base}/sales/services?id=${custodyId}`);
      if (stage === "handed_over" && invoiced) {
        const task = page.getByRole("dialog", {name:"Order details", exact:true});
        await expect(task).toContainText("SO-2071");
        await expect(task).toContainText("Handed over · complete");
      } else if (stage === "ready" && !invoiced) {
        await expect(page.getByRole("dialog",{name:"Order details"})).toContainText("Work received back from karigar");
      } else await expect(page.getByRole("heading", {name:"SO-2071", exact:true})).toBeVisible();
    }
    await reset();
    await page.evaluate(
      ({ draftKey, custodyId, lineId, customerId, location }) =>
        localStorage.setItem(
          draftKey,
          JSON.stringify({
            draft: {
              id: custodyId,
              serviceLineId: lineId,
              referenceAssets: [],
              customer: {
                id: customerId,
                name: "Meera Shah",
                phone: "0000006641",
              },
              garment: "Blue silk blouse",
              instructions: "Shorten sleeves",
              quote: "1200",
              location,
            },
          }),
        ),
      { draftKey, custodyId, lineId, customerId, location },
    );
    await page.goto(base + "/sales/services?new=1");
    await expect(
      page.getByRole("heading", { name: "Alteration intake", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: "Garment", exact: true }),
    ).toHaveValue("Blue silk blouse");
    await expect(page.locator(".tf-custody-garment-description")).toContainText(
      " · 1 piece",
    );
    await capture("T11");
    await page
      .getByRole("button", { name: "Receive & save service", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Received from customer",
        exact: true,
      }),
    ).toBeVisible();
    await capture("T12");
    await page
      .getByRole("button", { name: "Send to karigar", exact: true })
      .click();
    await page.getByRole("combobox", { name: "Karigar" }).selectOption(worker);
    await page.getByRole("button", { name: "Confirm sent to karigar" }).click();
    await expect(
      page.getByRole("heading", { name: "With karigar", exact: true }),
    ).toBeVisible();
    await capture("T13");
    const issuedPosts = posts.length;
    const workerSource = page.getByRole("link", { name: /^Open worker custody receipt JI\// }).first();
    await expect(workerSource).toHaveAttribute("target", "_blank");
    await expect(workerSource).toHaveAttribute("href", `/api/sales/custody/${custodyId}/worker-receipt?entity=${entity}&event=${id(33010)}`);
    await workerSource.click();
    await expect.poll(() => workerReceiptReads).toBe(1);
    assert.equal(posts.length, issuedPosts, "Opening/printing the original JI cannot issue or receive again");
    for (const extra of context.pages()) if (extra !== page) await extra.close();
    await page
      .getByRole("button", { name: "Record work received", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Confirm work received", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Order details", exact: true }),
    ).toBeVisible();
    await capture("T14");
    // The service source/classification selection is real; no customer garment is
    // inserted into the merchandise catalogue, pieces API or owned stock.
    await page
      .getByRole("button", { name: "Service checkout", exact: true })
      .click();
    await page
      .getByRole("combobox", { name: "Reviewed service" })
      .selectOption(serviceId);
    await page
      .getByRole("button", { name: "Continue to service checkout" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Service checkout", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: /Received via/ }).click();
    await page
      .getByRole("spinbutton", { name: "Service amount received" })
      .fill("1200");
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await capture("T15");
    await page
      .getByRole("button", { name: "Review service invoice", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Finalize invoice", exact: true }),
    ).toBeVisible();
    await capture("T16");
    // Use a source-verified saved SI fixture for the issued route; its linked IDs
    // are exact. Browser confirmation persistence is not asserted from a mock.
    state = saved("ready", true);
    await page.goto(`${base}/sales?visit=${invoiceId}`);
    await expect(
      page.getByRole("heading", { name: "SI-1131", exact: true }),
    ).toBeVisible();
    await capture("T17");
    const before = posts.filter((p) => p.request?.action === "handover").length;
    await page
      .getByRole("button", { name: "Record garment handover", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Confirm handover", exact: true }),
    ).toBeEnabled();
    await capture("T30");
    await page.getByRole("dialog", {name:"Record handover"}).getByRole("button", { name: "Back", exact: true }).last().click();
    assert.equal(
      posts.filter((p) => p.request?.action === "handover").length,
      before,
      "Opening/cancelling handover posts nothing",
    );
    await page
      .getByRole("button", { name: "Record garment handover", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Confirm handover", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Order details", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("SI-1131 · ₹1,200 paid", { exact: true }),
    ).toBeVisible();
    await capture("T18");
    await page.getByRole("link", { name: /^Custody history/ }).click();
    await expect(
      page.getByRole("heading", { name: "Service history", exact: true }),
    ).toBeVisible();
    await capture("T29");
    const historyPosts = posts.length;
    await page.getByRole("link", { name: /^Open worker custody receipt JI\// }).click();
    await expect.poll(() => workerReceiptReads).toBe(2);
    assert.equal(posts.length, historyPosts, "Historical JI source lookup is read-only");
    for (const extra of context.pages()) if (extra !== page) await extra.close();
    await page
      .getByRole("button", { name: "View service invoice", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "SI-1131", exact: true }),
    ).toBeVisible();
    await openRecord("handed_over", true);
    state.custody.quote = 999;
    await page.reload();
    await expect(
      page.getByText("SI-1131 · ₹1,200 paid", { exact: true }),
    ).toBeVisible();
    await capture("issued-not-quote-value");
    await reset();
    readMode = "loading";
    await page.goto(`${base}/sales/services?id=${custodyId}`);
    await expect(
      page.getByText("Opening customer garment services…", { exact: true }),
    ).toBeVisible();
    await capture("custody-source-loading");
    readMode = "ok";
    for (const resolve of hold.splice(0)) resolve();
    await expect(
      page.getByRole("heading", { name: "SO-2071", exact: true }),
    ).toBeVisible();
    await openRecord();
    directoryMode = "empty";
    await page
      .getByRole("button", { name: "Send to karigar", exact: true })
      .click();
    await expect(page.getByRole("combobox", { name: "Karigar" })).toHaveValue(
      "",
    );
    await expect(
      page.getByRole("button", {
        name: "Confirm sent to karigar",
        exact: true,
      }),
    ).toBeDisabled();
    await capture("no-worker-no-issue");
    await openRecord("ready");
    directoryMode = "empty";
    await page
      .getByRole("button", { name: "Service checkout", exact: true })
      .click();
    await expect(
      page.getByText("No reviewed service classification.", { exact: false }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: "Continue to service checkout",
        exact: true,
      }),
    ).toBeDisabled();
    await capture("missing-service-classification-blocked");
    await reset("handed_over", true);
    record.paid = 500;
    record.balance_due = 700;
    record.receipts[0].amount = 500;
    await page.goto(`${base}/sales/services?id=${custodyId}`);
    await expect(
      page.getByText("SI-1131 · ₹1,200 partially paid", { exact: true }),
    ).toBeVisible();
    await capture("actual-partial-payment-not-paid");
    await reset("handed_over", true);
    invoiceReadMode = "error";
    await page.goto(`${base}/sales/services?id=${custodyId}`);
    await expect(
      page.getByText("SI-1131 · Invoice details unavailable", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("SI-1131 · ₹1,200 paid", { exact: true }),
    ).toHaveCount(0);
    await capture("unavailable-invoice-no-quote-as-paid");
    await reset("with_karigar");
    state.issueReceipt = null;
    state.events = state.events.map((e) => ({
      id: e.id,
      action: e.action,
      at: e.at,
    }));
    await page.goto(`${base}/sales/services?id=${custodyId}`);
    await expect(
      page.getByRole("heading", { name: "With karigar", exact: true }),
    ).toBeVisible();
    await expect(
      page
        .locator(".sales-v2-custody-event")
        .filter({ hasText: "Sent to karigar" }),
    ).not.toContainText("JI/");
    await capture("historical-issue-reference-not-invented");
    await reset("with_karigar", true);
    await page.goto(`${base}/sales?visit=${invoiceId}`);
    await page
      .getByRole("button", { name: "Record garment handover", exact: true })
      .click();
    await expect(
      page.getByText(
        "Record the garment’s actual return from the karigar before handover.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Confirm handover", exact: true }),
    ).toBeDisabled();
    await capture("not-ready-no-handover");
    await reset("ready", true);
    await page.goto(`${base}/sales?visit=${invoiceId}`);
    await page
      .getByRole("button", { name: "Record garment handover", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Confirm handover", exact: true }),
    ).toBeEnabled();
    writeMode = "known";
    await page
      .getByRole("button", { name: "Confirm handover", exact: true })
      .click();
    await expect(
      page.getByText("Fictional custody revision changed", { exact: true }),
    ).toBeVisible();
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), key),
      null,
    );
    await capture("known-rejection-no-uncertain-operation");
    await reset();
    readMode = "error";
    await page.goto(`${base}/sales/services?id=${custodyId}`);
    await expect(page.locator('.tf-custody [role="alert"]')).toContainText(
      "unavailable",
    );
    await capture("custody-read-error");
    readMode = "ok";
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "SO-2071", exact: true }),
    ).toBeVisible();
    await capture("custody-read-retry");
    await reset();
    state.custody.company_entity_id = id(9999);
    await page.goto(`${base}/sales/services?id=${custodyId}`);
    await expect(page.locator('.tf-custody [role="alert"]')).toContainText(
      "does not match",
    );
    await capture("foreign-custody-rejected");
    await reset("ready", true);
    await page.evaluate(({ key }) => localStorage.setItem(key, "{corrupt"), {
      key,
    });
    await page.goto(`${base}/sales?visit=${invoiceId}`);
    await page
      .getByRole("button", { name: "Record garment handover", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Confirm handover", exact: true }),
    ).toBeDisabled();
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), key),
      "{corrupt",
    );
    await capture("corrupt-handover-preserved");
    await reset("ready", true);
    await page.goto(`${base}/sales?visit=${invoiceId}`);
    await page
      .getByRole("button", { name: "Record garment handover", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Confirm handover", exact: true }),
    ).toBeEnabled();
    writeMode = "lost";
    await page
      .getByRole("button", { name: "Confirm handover", exact: true })
      .click();
    await expect(
      page.getByText("Fictional committed handover response lost", {
        exact: true,
      }),
    ).toBeVisible();
    const raw = await page.evaluate((key) => localStorage.getItem(key), key);
    assert(raw);
    const operation = JSON.parse(raw).pending.operation;
    writeMode = "denied";
    await page
      .getByRole("button", { name: "Retry same operation", exact: true })
      .click();
    await expect(
      page.getByText("Fictional permission changed", { exact: true }),
    ).toBeVisible();
    assert.equal(
      JSON.parse(await page.evaluate((key) => localStorage.getItem(key), key))
        .pending.operation,
      operation,
    );
    await capture("unknown-then-403-retains-handover");
    writeMode = "ok";
    await page
      .getByRole("button", { name: "Check saved result", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Order details", exact: true }),
    ).toBeVisible();
    assert.equal(
      posts.filter((p) => p.operation === operation).length,
      1,
      "Lookup resolves committed operation without repost",
    );
    await capture("handover-reconciled-once");
    await reset();
    const malformedIntake = JSON.stringify({
      draft: {
        id: custodyId,
        customer: { id: customerId, name: "Meera Shah", phone: "0000006641" },
        garment: { unexpected: true },
        instructions: "Shorten sleeves",
        quote: "1200",
        location,
      },
    });
    await page.evaluate(
      ({ draftKey, raw }) => localStorage.setItem(draftKey, raw),
      { draftKey, raw: malformedIntake },
    );
    const beforeMalformedPosts = posts.length;
    await page.goto(`${base}/sales/services?new=1`);
    await expect(page.locator(".tf-custody [role=alert]")).toContainText(
      "Could not recover the original service request",
    );
    await expect(
      page.getByRole("button", {
        name: "Receive & save service",
        exact: true,
      }),
    ).toBeDisabled();
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), draftKey),
      malformedIntake,
      "Malformed original intake bytes must remain available for recovery",
    );
    assert.equal(posts.length, beforeMalformedPosts);
    await capture("corrupt-intake-preserved");
    await reset("ready", true);
    await page.goto(`${base}/sales?visit=${invoiceId}`);
    await page
      .getByRole("button", { name: "Record garment handover", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Confirm handover", exact: true }),
    ).toBeEnabled();
    await page.setViewportSize({ width: 320, height: 844 });
    await capture("handover-320");
    await page.setViewportSize({ width: 390, height: 500 });
    await expect(
      page.getByRole("button", { name: "Confirm handover", exact: true }),
    ).toBeInViewport();
    await capture("handover-short");
    assert.deepEqual(errors, []);
    assert.deepEqual(
      consoleHealth.filter((c) => c.classification === "review-required"),
      [],
    );
    fs.writeFileSync(
      out + "/console-health.json",
      JSON.stringify(consoleHealth, null, 2),
    );
    fs.writeFileSync(
      out + "/result.json",
      JSON.stringify(
        {
          status: "PASS",
          captures: captures.length,
          fictionalCommits: commits,
          posts: posts.length,
          errors,
        },
        null,
        2,
      ),
    );
    console.log(
      `PASS ${captures.length} custody captures ${commits} fictional commits`,
    );
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
