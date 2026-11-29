/* Native I family, actual operational routes with fictional intercepted HTTP.
 * No service/customer communication, real stock or money writes. */
const { chromium, expect: baseExpect } = require("@playwright/test");
const assert = require("node:assert/strict"),
  fs = require("node:fs");
const {
  id,
  entity,
  initialStore,
  locations,
} = require("./fixtures/design-fidelity.cjs");
const { invoice, correctedInvoice } = require("./fixtures/sales-issued.cjs");
const { source: retailInvoice } = require("./fixtures/sales-return-source.cjs");
const { issuedOrder } = require("./fixtures/sales-issued-order.cjs");
const expect = baseExpect.configure({ timeout: 30000 }),
  base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out =
    process.env.ISSUED_SCREENSHOT_DIR || "/private/tmp/threadflo-sales-v2-qa/" +
    (process.env.ISSUED_ALIASES_ONLY ? "issued-aliases" : "issued-native");
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
fs.mkdirSync(out, { recursive: true });
const nodes = {
  I04: "2475:9210",
  I10: "2475:9438",
  I14: "2475:9590",
  I18: "2475:9742",
  I19: "2475:9780",
  I21: "2475:9856",
  I23: "2475:9932",
  I28: "2475:10122",
  I29: "2475:10160",
  I30: "2475:10198",
  I34: "2476:9503",
  I35: "2476:9541",
  I43: "2481:9407",
  I44: "2481:9900",
  I45: "2481:9959",
  N14: "2488:15482",
  N15: "2488:15528",
  N16: "2488:15574",
  N22: "2488:15793",
  N29: "2488:16282",
  N30: "2488:16339",
  N31: "2488:16357",
  N32: "2488:16362",
  T03: "2548:13278",
  T38: "2551:14193",
  T43: "2553:13855",
};
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const store = structuredClone(initialStore);
    store.companyEntities.find((e) => e.id === entity).name = "Example Studio";
    const context = await browser.newContext({
      acceptDownloads: true,
      serviceWorkers: "block",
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
            name: "Fictional owner",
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
    const page = await context.newPage(),
      errors = [],
      consoleErrors = [],
      writes = [],
      captures = [],
      measurements = {};
    let record = invoice(),
      sourceFailure = "",
      pdfReads = 0,
      orderPage = null,
      advancePage = null,
      advanceFailure = false,
      changedAdvance = false,
      advanceReads = 0,
      orderFailure = false,
      orderDelay = false,
      pdfFailure = false;
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (
        ["error", "warning"].includes(m.type()) &&
        !/Failed to load resource: (?:the server responded with a status of (?:403|404|503)|net::ERR_FAILED)/.test(
          m.text(),
        )
      )
        consoleErrors.push(m.text());
    });
    await context.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (req.method() !== "GET") {
        writes.push({ path: url.pathname, body: req.postDataJSON() });
        if (url.pathname === "/api/bridge/documents")
          return route.fulfill({ json: { ok: true } });
        return route.fulfill({
          status: 503,
          json: { error: "Fictional share preparation unavailable" },
        });
      }
      if (url.pathname === "/api/workspace/bootstrap")
        return route.fulfill({
          json: {
            user: { id: "u-owner", role: "owner" },
            business: store.businessGroup,
            entities: store.companyEntities,
            locations,
            activeEntityId: entity,
          },
        });
      if (url.pathname === "/api/sales/visits")
        return route.fulfill(
          sourceFailure
            ? {
                status: Number(sourceFailure),
                json: { error: "Original invoice unavailable" },
              }
            : {
                json: record,
              },
        );
      if (url.pathname === "/api/sales/fulfilment") {
        if (url.searchParams.get("view") === "advance") {
          advanceReads++;
          return route.fulfill(
            advanceFailure
              ? {
                  status: 503,
                  json: { error: "Original advance ledger unavailable" },
                }
              : {
                  json:
                    changedAdvance && advanceReads > 1
                      ? { ...advancePage, snapshot: "d".repeat(32) }
                      : advancePage,
                },
          );
        }
        if (orderDelay)
          await new Promise((resolve) => setTimeout(resolve, 1500));
        return route.fulfill(
          orderFailure
            ? { status: 503, json: { error: "Original order unavailable" } }
            : { json: orderPage },
        );
      }
      if (url.pathname.endsWith("/invoice")) {
        pdfReads++;
        if (pdfFailure)
          return route.fulfill({
            status: 503,
            json: {
              error:
                "Original PDF temporarily unavailable. Retry without posting again.",
            },
          });
        return route.fulfill({
          body: "%PDF-1.4\nFictional local test download only",
          contentType: "application/pdf",
          headers: {
            "content-disposition": 'attachment; filename="issued-invoice.pdf"',
          },
        });
      }
      if (url.pathname === "/api/auth/me")
        return route.fulfill({
          json: {
            user: {
              id: "u-owner",
              businessId: "demo-palki-2026",
              role: "owner",
            },
          },
        });
      if (url.pathname === "/api/operational/query")
        return route.fulfill({ json: { rows: [] } });
      return route.fulfill({
        json: { version: 1, products: [], rows: [], orders: [], count: 0 },
      });
    });
    async function open(next, actionContext = "", account = false) {
      record = next;
      await page.goto(
        base +
          "/sales?visit=" +
          record.id +
          (actionContext ? "&context=" + actionContext : "") +
          (account
            ? "&" +
              new URLSearchParams({
                accountReturn: `/more/customers/${record.customer_id}/account?${new URLSearchParams({ entity, source: record.id })}`,
              })
            : ""),
        { waitUntil: "domcontentloaded" },
      );
      await expect(
        page.getByRole("heading", { name: record.invoice_number, exact: true }),
      ).toBeVisible({ timeout: 120000 });
      await page.evaluate(() => document.fonts.ready);
    }
    async function shot(name) {
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          [...document.images].map((i) =>
            i.complete
              ? Promise.resolve()
              : new Promise((yes, no) => {
                  i.addEventListener("load", yes, { once: true });
                  i.addEventListener("error", no, { once: true });
                }),
          ),
        );
        if ([...document.images].some((i) => !i.complete || !i.naturalWidth))
          throw Error("Undecoded image");
      });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      measurements[name] = await page.evaluate(() =>
        Object.fromEntries(
          [
            ".sales-v2-service-record-heading",
            ".sales-v2-invoice-balance",
            ".sales-v2-service-record-items",
            ".sales-v2-invoice-payments-heading",
            ".sales-v2-receipt-event",
            ".sales-v2-invoice-history-link",
            ".tf-sheet",
            ".tf-issued-preview-paper",
            ".sales-v2-service-record-footer",
          ].map((s) => {
            const e = document.querySelector(s),
              r = e?.getBoundingClientRect();
            return [
              s,
              r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null,
            ];
          }),
        ),
      );
      await page.screenshot({ path: out + "/" + name + ".png" });
      captures.push({ name, node: nodes[name] || null });
      fs.writeFileSync(
        out + "/measurements.json",
        JSON.stringify(measurements, null, 2),
      );
      console.log("Captured " + name);
    }
    let beforePdf = 0;
    if (process.env.ISSUED_ALIASES_ONLY) {
      for (const [name, stage] of [
        ["N14", 0],
        ["N15", 1],
        ["N16", 2],
        ["N32", 0],
      ]) {
        await open(invoice(stage), "", true);
        await expect(page.locator(".sales-v2-invoice-balance")).toContainText(
          stage === 0 ? "₹20,000" : stage === 1 ? "₹12,000" : "₹0",
        );
        await shot(name);
      }
      await open(invoice(1), "", true);
      await page.getByRole("button", { name: "Share ›", exact: true }).click();
      await shot("N29");
      await expect(
        page.locator(".tf-issued-share-account-unpaid > .tf-overlay"),
      ).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(page.locator(".tf-issued-share-summary")).toContainText(
        "₹12,000 due",
      );
      await page.getByRole("button", { name: "Close", exact: true }).click();
      const retail = retailInvoice(),
        originalRetail = structuredClone(retail);
      await open(retail, "", true);
      await expect(
        page.locator(".sales-v2-service-record-source"),
      ).toContainText("Retail sale · Cotton kurta");
      await shot("N22");
      await page.getByRole("button", { name: "Share", exact: true }).click();
      await shot("N30");
      await expect(page.locator(".tf-issued-share-account-unpaid")).toHaveCount(
        0,
      );
      await expect(page.locator(".tf-issued-share-summary")).toContainText(
        "2 pcs · ₹2,100 · Paid",
      );
      await page
        .getByRole("button", { name: "Preview issued invoice", exact: true })
        .click();
      await expect(page.locator(".tf-retail-preview-caption")).toHaveText(
        "Preview · read-only",
      );
      await expect(page.locator(".tf-retail-issued-preview")).toContainText(
        "Received · UPI",
      );
      await expect(page.locator(".tf-issued-preview-paper")).toHaveCount(0);
      await shot("N31");
      assert.deepEqual(
        record,
        originalRetail,
        "Preview cannot mutate saved invoice/receipt",
      );
      await page
        .getByRole("button", { name: "Back to invoice", exact: true })
        .click();
      await expect(page.locator(".tf-retail-preview-caption")).toHaveCount(0);
      await page.getByRole("link", { name: "Back", exact: true }).click();
      await expect(page).toHaveURL(
        new RegExp(`/more/customers/${record.customer_id}/account\\?`),
      );
      await expect(
        page.getByRole("heading", { name: "Customer account", exact: true }),
      ).toBeVisible();
      await shot("retail-preview-back-to-original-customer-account");
      for (const [name, stage] of [
        ["T03", 0],
        ["T38", 1],
        ["T43", 2],
      ]) {
        const corrected = correctedInvoice(stage),
          invoiceBefore = JSON.stringify(corrected.document.document);
        await open(corrected, stage === 0 ? "correction" : "");
        await expect(
          page.locator(".sales-v2-invoice-issued-note"),
        ).toContainText("ADJ-0312");
        await expect(page.locator(".sales-v2-invoice-balance")).toContainText(
          stage === 0 ? "₹19,900" : stage === 1 ? "₹11,900" : "₹31,900",
        );
        if (stage === 0)
          await expect(
            page.getByRole("link", { name: "Adjustment ›", exact: true }),
          ).toHaveAttribute(
            "href",
            `/sales/corrections?visit=${record.id}&adjustment=${record.amountCorrections[0].id}`,
          );
        if (stage === 2)
          await expect(
            page.locator(".sales-v2-service-record-heading"),
          ).toContainText("Settled");
        await shot(name);
        assert.equal(
          JSON.stringify(record.document.document),
          invoiceBefore,
          "Correction and receipt reads preserve original invoice",
        );
      }
      assert.deepEqual(
        writes,
        [],
        "Source, preview and share-open are read-only",
      );
    } else if (!process.env.ISSUED_EXPORT_ONLY) {
      await open(invoice());
      await shot("I04");
      assert.equal(writes.length, 0);
      await page.getByRole("button", { name: "Share ›", exact: true }).click();
      await expect(
        page.getByRole("dialog", { name: "Share invoice" }),
      ).toBeVisible();
      await shot("I43");
      assert.equal(writes.length, 0);
      await page.getByRole("button", { name: "Close", exact: true }).click();
      await open(invoice(1));
      await shot("I10");
      await page.getByRole("button", { name: /View payment history/ }).click();
      await expect(
        page
          .getByRole("heading", { name: "Payment history", exact: true })
          .first(),
      ).toBeVisible();
      await shot("I34");
      await page
        .getByRole("button", { name: "Back to invoice", exact: true })
        .click();
      await open(invoice(2));
      await shot("I14");
      await page.getByRole("button", { name: /View payment history/ }).click();
      await shot("I35");
      await page
        .getByRole("button", { name: "View paid invoice", exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "SI-2056", exact: true }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Share invoice", exact: true })
        .click();
      await shot("I18");
      beforePdf = pdfReads;
      await page
        .getByRole("button", { name: "Preview issued invoice", exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "Invoice preview", exact: true }),
      ).toBeVisible();
      await shot("I19");
      assert.equal(
        pdfReads,
        beforePdf,
        "Preview never generates/downloads PDF automatically",
      );
      assert.equal(
        writes.length,
        0,
        "Read/preview/share opening writes nothing",
      );
      await page
        .getByRole("button", { name: "Share / print invoice", exact: true })
        .click();
      await expect(
        page.getByRole("dialog", { name: "Share invoice" }),
      ).toBeVisible();
      await page.getByRole("button", { name: /Print via Bridge/ }).click();
      await expect(page.getByRole("status")).toContainText("Queued in Bridge");
      assert.equal(writes.at(-1).path, "/api/bridge/documents");
      assert.equal(writes.at(-1).body.id, record.id);
      await shot("explicit-bridge-queued");
      await page.getByRole("button", { name: "Close", exact: true }).click();
      await open(invoice());
      await page
        .getByRole("button", { name: "Details ›", exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "Invoice details", exact: true }),
      ).toBeVisible();
      await page
        .getByRole("button", {
          name: "Preview original issued tax invoice",
          exact: true,
        })
        .click();
      await expect(page.locator(".tf-issued-preview-paper")).toContainText(
        "₹32,000",
      );
      await shot("details-to-original-preview");
      await open(invoice(0, true));
      await shot("I21");
      await page
        .getByRole("button", {
          name: "Share or preview issued invoice ›",
          exact: true,
        })
        .click();
      await shot("I44");
      await page
        .getByRole("button", { name: "Preview issued invoice", exact: true })
        .click();
      await shot("I45");
      await expect(page.locator(".tf-issued-preview-payment")).toContainText(
        "₹0 received at issue · ₹32,000 credit",
      );
      await open(invoice(1, true));
      await shot("I23");
      await page
        .getByRole("button", { name: "View payment receipt", exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "Payment receipt", exact: true }),
      ).toBeVisible();
      await expect(page.locator(".sales-v2-collection-task")).toContainText(
        "RC-8203",
      );
      await shot("full-credit-real-receipt-link");
      for (const [name, mode] of [
        ["I28", "combined"],
        ["I29", "first"],
        ["I30", "last"],
      ]) {
        const candidate = issuedOrder(mode);
        orderPage = candidate.page;
        advancePage = candidate.advancePage;
        await open(candidate.record);
        await expect(
          page.getByRole("button", { name: /View Sales Order and advances/ }),
        ).toBeVisible();
        await expect(page.locator(".sales-v2-receipt-event")).toContainText(
          "Advance",
        );
        await expect(page.locator(".tf-issued-order-footer")).toContainText(
          "invoiced",
        );
        if (mode === "first")
          await expect(page.locator(".sales-v2-receipt-event")).toContainText(
            "₹1,000 SO advance remains for the next invoice",
          );
        await shot(name);
        assert.equal(
          await page.locator(".sales-v2-service-record-footer").count(),
          1,
          "One authoritative footer for linked SO invoices",
        );
      }
      const combined = issuedOrder("combined", { originalReceipt: true });
      record = combined.record;
      orderPage = combined.page;
      advancePage = combined.advancePage;
      await page.goto(base + "/sales?" + new URLSearchParams({ visit: record.id, fromOrder: orderPage.order.id }));
      const paper = page.locator('[data-figma-node="2957:29452"]');
      await expect(paper.getByRole("heading", { name: "Sales invoice", exact: true })).toBeVisible();
      for (const [label, amount] of [["Ready-made · 3 pcs", "₹2,730"], ["Custom · 2 pcs", "₹8,000"], ["Invoice total", "₹10,730"], ["Advance applied", "₹3,000"], ["UPI received", "₹7,730"], ["Outstanding", "₹0"]]) {
        await expect(paper.locator("dl > div").filter({ has: page.getByText(label, { exact: true }) }).locator("dd")).toHaveText(amount);
      }
      await shot("combined-order-document");
      await paper.getByRole("button", { name: "Share invoice", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Share invoice" })).toBeVisible();
      orderPage = issuedOrder("combined").page;
      const partialSource = issuedOrder("first");
      orderPage = partialSource.page;
      advancePage = partialSource.advancePage;
      advanceFailure = true;
      advanceReads = 0;
      await open(partialSource.record);
      await expect(
        page.locator('.sales-v2-invoice-record [role="alert"]'),
      ).toContainText("advance balance is unavailable");
      await expect(page.locator(".sales-v2-receipt-event")).not.toContainText(
        "₹1,000 SO advance remains",
      );
      await shot("remaining-so-advance-unavailable-no-inferred-balance");
      advanceFailure = false;
      changedAdvance = true;
      advanceReads = 0;
      await open(partialSource.record);
      await expect(
        page.locator('.sales-v2-invoice-record [role="alert"]'),
      ).toContainText("changed or could not be verified");
      await expect(page.locator(".sales-v2-receipt-event")).not.toContainText(
        "₹1,000 SO advance remains",
      );
      await shot("remaining-so-advance-snapshot-changed-rejected");
      changedAdvance = false;
      orderPage = issuedOrder("combined").page;
      orderDelay = true;
      await open(issuedOrder("combined").record);
      await expect(
        page.locator(".sales-v2-invoice-record [role=status]"),
      ).toContainText("Opening original Sales Order");
      await shot("order-source-loading-no-inferred-aggregate");
      orderDelay = false;
      await expect(
        page.getByRole("button", { name: /View Sales Order and advances/ }),
      ).toBeVisible();
      orderFailure = true;
      await open(issuedOrder("combined").record);
      await expect(
        page.locator('.sales-v2-invoice-record [role="alert"]'),
      ).toContainText("original order");
      await shot("order-source-unavailable-original-retained");
      orderFailure = false;
      orderPage = issuedOrder("combined").page;
      orderPage.order.customer.id = id(99990);
      await open(issuedOrder("combined").record);
      await expect(
        page.locator('.sales-v2-invoice-record [role="alert"]'),
      ).toContainText("does not match");
      await shot("order-source-customer-mismatch-rejected");
      const legacy = invoice();
      legacy.collections = [];
      legacy.collectionDocumentsAvailable = false;
      await open(legacy);
      await expect(page.locator(".sales-v2-receipt-event")).not.toContainText(
        "RC-8198",
      );
      await shot("legacy-no-fake-receipt-reference");
      const malformed = invoice();
      malformed.collections[0].amount = 11000;
      await open(malformed);
      await expect(page.locator(".sales-v2-receipt-event")).not.toContainText(
        "RC-8198",
      );
      await shot("mismatched-source-reference-rejected");
      const unknown = invoice();
      delete unknown.invoice_number;
      delete unknown.document.document.h.issued_invoice_number;
      record = unknown;
      await page.goto(base + "/sales?visit=" + record.id);
      await expect(
        page.getByRole("heading", { name: "Invoice", exact: true }).last(),
      ).toBeVisible();
      await shot("legacy-neutral-reference");
      sourceFailure = "503";
      await page.reload();
      await expect(page.getByRole("status")).toContainText(
        "Original invoice unavailable",
      );
      await shot("invoice-read-unavailable");
      sourceFailure = "";
    }
    if (!process.env.ISSUED_ALIASES_ONLY) {
      await open(invoice());
      await page.getByRole("button", { name: "Share ›", exact: true }).click();
      const downloadWait = page.waitForEvent("download");
      await page.getByRole("button", { name: /Save invoice PDF/ }).click();
      const download = await downloadWait;
      assert.equal(
        await download.failure(),
        null,
        "Explicit source PDF download completes",
      );
      assert.equal(download.suggestedFilename(), "Sale-SI-2056.pdf");
      assert(
        pdfReads > beforePdf,
        "Only explicit Save loads the authorized PDF",
      );
      pdfFailure = true;
      await page.getByRole("button", { name: /Save invoice PDF/ }).click();
      await expect(page.locator(".tf-issued-share [role=alert]")).toContainText(
        "Original PDF temporarily unavailable",
      );
      await shot("original-pdf-unavailable-no-reissue");
      pdfFailure = false;
      await page
        .getByRole("button", { name: "Share with customer", exact: true })
        .click();
      await expect(page.locator(".sh-status")).toContainText(
        "Fictional share preparation unavailable",
      );
      await expect(
        page.getByRole("button", { name: "Try again", exact: true }),
      ).toBeVisible();
      await shot("explicit-share-unavailable-no-handoff");
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(consoleErrors, []);
    assert(
      writes.every((w) =>
        ["/api/bridge/documents", "/api/share/authorize"].includes(w.path),
      ),
      "No financial writes",
    );
    fs.writeFileSync(
      out +
        (process.env.ISSUED_EXPORT_ONLY
          ? "/export-evidence.json"
          : "/evidence.json"),
      JSON.stringify(
        {
          captures,
          measurements,
          pageErrors: errors,
          consoleErrors,
          writes,
          scope:
            "Fictional operational-route regression, not hosted certification",
        },
        null,
        2,
      ),
    );
    console.log(
      JSON.stringify({
        passed: captures.length,
        native: captures.filter((c) => c.node).length,
        writes: writes.length,
        errors,
      }),
    );
    await context.close();
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
