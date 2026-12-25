/* Approved X01–X30, operational routes with fictional intercepted HTTP only.
 * Browser plugin unavailable: installed Playwright/Chrome fallback.
 * Local catalogue cannot certify GST: picker/tax guards are exercised honestly;
 * X06+ use separately saved, server-verified replacement fixture snapshots.
 * These are UI/recovery assertions, not database persistence/idempotency proof. */
const { chromium, expect: pwExpect } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {
  id,
  entity,
  location,
  initialStore,
  locations,
} = require("./fixtures/design-fidelity.cjs");
const {
  source,
  returnDocument,
} = require("./fixtures/sales-return-source.cjs");
const { require: requireTS } = require("tsx/cjs/api");
const { newExchangeVisit } = requireTS(
  "../lib/threadflo/sales-exchange-draft.ts",
  __filename,
);
const { saleTax } = requireTS("../lib/tax/sales.ts", __filename);
const { validSalesExchangeLink } = requireTS(
  "../lib/threadflo/sales-exchange-links.ts",
  __filename,
);
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const out = process.env.SALES_EXCHANGE_TEST_OUT || "/private/tmp/threadflo-sales-v2-qa/exchange";
fs.mkdirSync(out, { recursive: true });
const expect = pwExpect.configure({ timeout: 30000 });
const scope = `demo-palki-2026:u-owner:${entity}`;
const originalId = source().id,
  replacementId = id(25000),
  lineId = id(25001);
const pointer = `threadflo:sales:exchange:v1:${scope}:${originalId}`;
const cache = `threadflo:sales:v3:${scope}:${replacementId}`;
const returnKey = `threadflo:sales:return:demo-palki-2026:u-owner:${originalId}`;
const store = structuredClone(initialStore);
store.companyEntities[0].gstin = "27AAACF1234A1Z3";
store.businessGroup.name = "Example Studio";
store.companyEntities[0].name = "Example Studio";
store.products = store.products.slice(0, 2);
store.itemMasters = store.itemMasters.slice(0, 2);
store.inventoryUnits = store.inventoryUnits.slice(0, 2);
for (const [i, product] of store.products.entries()) {
  product.title = i ? "Festive kurta" : "Cotton kurta";
  product.price = i ? 1950 : 1050;
  product.colour = i ? "Rust" : "Navy";
  product.metadata = {
    ...product.metadata,
    size: i ? "M" : "L",
    colour: product.colour,
  };
  Object.assign(store.itemMasters[i], {
    item_name: product.title,
    colour: product.colour,
    size: i ? "M" : "L",
    gst_inclusive_retail_rate: product.price,
  });
  Object.assign(store.inventoryUnits[i], {
    selling_price: product.price,
    barcode: null,
    quantity: 10,
    metadata: {
      pieceColour: product.colour,
      pieceSize: i ? "M" : "L",
      unit: "pcs",
    },
  });
}
store.media = store.products.map((product, i) => ({
  id: id(25010 + i),
  product_id: product.id,
  media_type: "image",
  purpose: "product_photo",
  media_url: `${base}/fixture-exchange-${i}.svg`,
}));
const workspace = {
  user: { id: "u-owner", role: "owner" },
  business: store.businessGroup,
  entities: store.companyEntities,
  locations,
  activeEntityId: entity,
};
const nodes = [
  "2523:11408",
  "2523:11413",
  "2523:11424",
  "2523:11441",
  "2523:11467",
  "2523:11478",
  "2523:11504",
  "2523:11530",
  "2523:11556",
  "2523:11585",
  "2523:11628",
  "2523:11674",
  "2523:11679",
  "2523:11685",
  "2523:11711",
  "2523:11737",
  "2523:11780",
  "2523:11785",
  "2523:11796",
  "2523:11825",
  "2523:11854",
  "2523:11900",
  "2523:11946",
  "2523:11952",
  "2524:12028",
  "2524:12527",
  "2524:12529",
  "2524:12531",
  "2524:12533",
  "2524:12535",
];
function makeVisit({
  chosen = true,
  held = false,
  replacement = false,
  extra = false,
  method = "",
  reference = "",
} = {}) {
  const visit = newExchangeVisit(workspace, "u-owner", replacementId, source());
  Object.assign(visit, {
    revision: 1,
    createdAt: "2026-11-22T10:00:00Z",
    updatedAt: "2026-11-22T10:00:00Z",
  });
  visit.document.h.date = "2026-11-22";
  visit.document.h.acc_date = "2026-11-22";
  visit.exchange.lines = [
    {
      id: source().lines[0].id,
      quantity: 1,
      condition: chosen ? (held ? "Damaged" : "Sellable") : "",
      disposition: held || !chosen ? "Hold for check" : "Back to sale",
      checked: false,
    },
  ];
  visit.exchange.value = 1050;
  if (replacement) {
    const p = store.products[extra ? 1 : 0];
    visit.document.lines = [
      {
        id: lineId,
        pid: p.id,
        name: p.title,
        code: p.business_product_code,
        qty: 1,
        rate: p.price,
        unit: "pcs",
        variant: `${p.colour} / ${p.metadata.size}`,
        stockId: store.inventoryUnits[extra ? 1 : 0].id,
        stockRevision: 1,
        pieceSerialized: false,
        pieceColour: p.colour,
        pieceSize: p.metadata.size,
        priceKnown: true,
        priceBinding: "receipt",
        presetRate: p.price,
        tax_profile: source().document.document.lines[0].tax_profile,
      },
    ];
    assert.deepEqual(saleTax(visit.document).issues, []);
  }
  if (method)
    visit.payments = [{ id: id(25030), mode: method, amount: 900, reference }];
  return visit;
}
function activeRecord(visit, revision = visit.revision) {
  return {
    id: visit.id,
    company_entity_id: entity,
    status: "active",
    revision,
    created_at: visit.createdAt,
    updated_at: visit.updatedAt,
    document: { ...structuredClone(visit), revision },
    total: visit.document.lines.reduce((sum, l) => sum + l.qty * l.rate, 0),
    paid: 0,
    returned: 0,
    invoice_number: null,
    events: [],
    lines: [],
  };
}
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  const captures = [],
    measurements = {},
    errors = [],
    consoleHealth = [],
    posts = [],
    operations = new Map(),
    foreignDraftSaves = [],
    reads = [];
  let original = source(),
    saved = null,
    writeMode = "ok",
    readMode = "ok",
    stockMode = "ok",
    historyPage = null,
    commits = 0,
    delayed = [];
  original.exchangeLinks = [];
  original.exchangeLinksAvailable = true;
  original.exchangeLinksNext = null;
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
          url.startsWith(`${base}/api/`) &&
          /^Failed to load resource: (?:the server responded with a status of (?:403|404|409|503)\b|net::ERR_FAILED)/.test(
            text,
          )
            ? "expected-fictional-resource-failure"
            : "review-required",
      });
    });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      if (url.pathname === "/fixture-exchange-reset")
        return route.fulfill({
          contentType: "text/html",
          body: "<!doctype html><title>Fictional fixture reset</title>",
        });
      if (url.pathname.startsWith("/fixture-exchange-")) {
        const i = url.pathname.includes("-1.") ? 1 : 0;
        // Original catalogue illustrations from Figma X05, node 2523:11467.
        const path = require.resolve(`./fixtures/exchange/${i ? "rust" : "blue"}.svg`);
        return route.fulfill({
          contentType: "image/svg+xml",
          body: fs.readFileSync(path),
        });
      }
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (url.pathname === "/api/workspace/bootstrap")
        return route.fulfill({ json: workspace });
      if (url.pathname === "/api/sales/visits") {
        if (req.method() === "GET") {
          const visit = url.searchParams.get("id");
          reads.push({
            visit,
            saved: saved?.status,
            savedId: saved?.id,
            sourceRevision: original.revision,
          });
          fs.writeFileSync(`${out}/reads.json`, JSON.stringify(reads, null, 2));
          if (visit === originalId) {
            if (readMode === "loading")
              await new Promise((r) => delayed.push(r));
            if (readMode === "error")
              return route.fulfill({
                status: 503,
                json: { error: "Fictional original invoice unavailable" },
              });
            return route.fulfill({ json: original });
          }
          if (visit !== replacementId) {
            assert.match(
              visit,
              /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
            );
            return route.fulfill({
              status: 404,
              json: { error: "Fictional unrelated empty browsing draft" },
            });
          }
          if (writeMode === "later-denial")
            return route.fulfill({
              status: 403,
              json: { error: "Fictional permission changed" },
            });
          return saved
            ? route.fulfill({ json: saved })
            : route.fulfill({
                status: 404,
                json: { error: "Fictional unsaved replacement" },
              });
        }
        const b = req.postDataJSON();
        if (b.id !== replacementId) {
          // The ordinary /sales shell can restore its independently saved
          // browsing draft. This is not the source-linked Exchange operation.
          assert.equal(b.action, "save", "No unrelated financial operation");
          assert.equal(b.document.document.h.company_entity_id, entity);
          assert.equal(b.document.id, b.id);
          foreignDraftSaves.push(structuredClone(b));
          fs.writeFileSync(
            `${out}/foreign-draft-saves.json`,
            JSON.stringify(foreignDraftSaves, null, 2),
          );
          return route.fulfill({
            json: activeRecord(b.document, b.revision + 1),
          });
        }
        posts.push(structuredClone(b));
        assert.equal(b.id, replacementId);
        assert.equal(b.document.document.h.company_entity_id, entity);
        assert.equal(b.document.exchange.sourceId, originalId);
        if (b.action === "save") {
          saved = activeRecord(b.document, (saved?.revision || 0) + 1);
          return route.fulfill({ json: saved });
        }
        assert.equal(b.action, "exchange");
        if (!operations.has(b.eventId))
          assert.equal(b.document.exchange.sourceRevision, original.revision);
        assert.equal(b.document.exchange.location, location);
        assert.equal(b.document.exchange.lines.length, 1);
        assert.equal(b.document.exchange.lines[0].quantity, 1);
        if (writeMode === "known-denial")
          return route.fulfill({
            status: 409,
            json: {
              error: "Fictional replacement changed; check actual availability",
              outcome: "not_applied",
            },
          });
        if (writeMode === "later-denial")
          return route.fulfill({
            status: 403,
            json: { error: "Fictional permission changed" },
          });
        if (!operations.has(b.eventId)) {
          const v = structuredClone(b.document),
            held = v.exchange.lines[0].disposition === "Hold for check",
            r = returnDocument(original, held);
          r.event_id = id(25100);
          r.reference = "SR-1125";
          r.outcome = "Exchange";
          r.accounting_date = "2026-11-22";
          const line = v.document.lines[0],
            total = line.qty * line.rate;
          const link = {
            operationId: b.eventId,
            date: "2026-11-22",
            originalVisitId: originalId,
            returnEventId: r.event_id,
            returnReference: r.reference,
            returnDocument: r,
            replacementVisitId: replacementId,
            replacementInvoice: held
              ? "SI-1130"
              : total === 1050
                ? "SI-1126"
                : v.payments[0]?.mode === "Cash"
                  ? "SI-1128"
                  : v.payments[0]?.mode === "Bank transfer"
                    ? "SI-1129"
                    : "SI-1127",
            replacementTotal: total,
            customer: "Aditi Sharma",
            replacementLines: [
              {
                lineId: line.id,
                name: line.name,
                code: line.code,
                colour: line.pieceColour,
                size: line.pieceSize,
                quantity: line.qty,
                unit: line.unit,
                amount: total,
              },
            ],
            payments: v.payments.map((p) => ({
              id: p.id,
              method: p.mode,
              amount: p.amount,
              reference: p.reference || null,
            })),
          };
          assert(validSalesExchangeLink(link, originalId));
          v.status = "confirmed";
          v.revision = (saved?.revision || 0) + 1;
          v.document.confirmed = true;
          v.document.h.issued_invoice_number = link.replacementInvoice;
          v.document.taxSnapshot = saleTax(v.document).snapshot;
          saved = {
            ...activeRecord(v, v.revision),
            status: "confirmed",
            document: v,
            invoice_number: link.replacementInvoice,
            total,
            paid: total,
            balance_due: 0,
            fulfilled: true,
            lines: [
              {
                id: line.id,
                snapshot: line,
                quantity: 1,
                handed: 1,
                returned: 0,
                total,
                task_id: null,
                readiness: "Ready",
              },
            ],
            receipts: link.payments.map((p) => ({
              id: p.id,
              event_id: b.eventId,
              mode: p.method,
              amount: p.amount,
              status: "staff_recorded",
              reference: p.reference,
              created_at: v.updatedAt,
            })),
            credits: [],
            events: [
              { id: b.eventId, kind: "exchange", created_at: v.updatedAt },
            ],
            exchangeLinks: [link],
            exchangeLinksAvailable: true,
            exchangeLinksNext: null,
          };
          original = {
            ...original,
            revision: original.revision + 1,
            returned: 1050,
            lines: original.lines.map((l) => ({ ...l, returned: 1 })),
            exchangeLinks: [link],
            events: [
              { id: b.eventId, kind: "exchange", created_at: v.updatedAt },
            ],
            returnDocuments: [r],
          };
          operations.set(b.eventId, {
            fingerprint: JSON.stringify(b),
            record: structuredClone(saved),
          });
          commits++;
        }
        assert.equal(
          JSON.stringify(b),
          operations.get(b.eventId).fingerprint,
          "Retry must retain exact original operation",
        );
        if (writeMode === "lost-response")
          return route.fulfill({
            status: 503,
            json: { error: "Fictional committed response lost" },
          });
        return route.fulfill({ json: operations.get(b.eventId).record });
      }
      if (url.pathname === "/api/sales/pieces") {
        assert.equal(url.searchParams.get("entity"), entity);
        assert.equal(url.searchParams.get("location"), location);
        const product = store.products.find(
          (p) => p.id === url.searchParams.get("product"),
        );
        assert(product);
        if (stockMode === "error")
          return route.fulfill({
            status: 503,
            json: { error: "Fictional stock read unavailable" },
          });
        return route.fulfill({
          json: {
            pieces:
              stockMode === "empty"
                ? []
                : [
                    {
                      id: store.inventoryUnits[store.products.indexOf(product)]
                        .id,
                      productId: product.id,
                      barcode: null,
                      quantity: 10,
                      colour: product.colour,
                      size: product.metadata.size,
                      unit: "pcs",
                      revision: 1,
                      serialized: false,
                      retailPreset: product.price,
                    },
                  ],
            hasMore: false,
          },
        });
      }
      if (url.pathname === "/api/sales/exchange-links") {
        assert.equal(url.searchParams.get("visit"), originalId);
        if (historyPage) {
          assert.equal(url.searchParams.get("offset"), "30");
          return route.fulfill({ json: historyPage });
        }
        return route.fulfill({
          json: {
            available: true,
            links: original.exchangeLinks || [],
            next: null,
          },
        });
      }
      if (url.pathname === "/api/sales/amount-corrections")
        return route.fulfill({
          json: {
            record: original,
            finance: {
              version: 1,
              adjusted: 0,
              balanceDue: 0,
              adjustments: [],
              adjustmentCredits: [],
            },
            canCorrect: true,
          },
        });
      if (url.pathname === "/api/sales/refunds")
        return route.fulfill({
          json: { ledgerVersion: 1, payables: [], payments: [] },
        });
      if (url.pathname === "/api/sales/orders")
        return route.fulfill({ json: { orders: [], next: null } });
      if (url.pathname === "/api/sales/credits")
        return route.fulfill({ json: { version: 1, credits: [] } });
      if (url.pathname === "/api/sales/customers")
        return route.fulfill({ json: { customers: [], next: null } });
      if (url.pathname === "/api/operational/query")
        return route.fulfill({ json: { rows: [], next: null } });
      return route.fulfill({ json: { profiles: [] } });
    });
    async function capture(name) {
      await page.evaluate(async () => { await document.fonts.ready; if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur(); });
      await page.waitForFunction(() =>
        [...document.images].every(
          (image) => image.complete && image.naturalWidth > 0,
        ),
      );
      await page.addStyleTag({
        content:
          "*,*::before,*::after{animation:none!important;transition:none!important}",
      });
      await page.screenshot({ path: `${out}/${name}.png` });
      captures.push({
        state: name,
        node: nodes[Number(name.slice(1)) - 1] || null,
        path: `${out}/${name}.png`,
      });
      measurements[name] = await page.evaluate(() => {
        const r =
          document.querySelector(".tf-exchange") ||
          document.querySelector(".sales-v2-invoice-record");
        return {
          viewport: [innerWidth, innerHeight],
          overflow: document.documentElement.scrollWidth > innerWidth,
          font: r ? getComputedStyle(r).fontFamily : null,
          header: document
            .querySelector(".tf-task-header")
            ?.getBoundingClientRect()
            .toJSON(),
          footer: document
            .querySelector(".tf-exchange-footer")
            ?.getBoundingClientRect()
            .toJSON(),
          card: document
            .querySelector(".tf-exchange-source-card")
            ?.getBoundingClientRect()
            .toJSON(),
          sheet: document
            .querySelector(".tf-sheet")
            ?.getBoundingClientRect()
            .toJSON(),
        };
      });
      assert.equal(
        measurements[name].overflow,
        false,
        name + " horizontal overflow",
      );
      if (/^X\d\d$/.test(name) && measurements[name].font)
        assert.match(measurements[name].font, /Manrope/);
      if (/^X\d\d$/.test(name) && measurements[name].footer) {
        assert.equal(
          measurements[name].header.height,
          81, // Canonical contextual header instance 2959:30306.
          name + " V3 shared task header 554:164",
        );
        assert.equal(
          measurements[name].footer.height,
          128,
          name + " native context footer",
        );
        if (measurements[name].card)
          assert.equal(
            measurements[name].card.height,
            name === "X02" ? 104 : 124,
            name + " native original item card",
          );
      }
      if (name === "X08") assert.equal(measurements[name].sheet.height, 394);
      if (["X10", "X11", "X16", "X21", "X22"].includes(name)) {
        const review = page.getByRole("dialog", { name: "Confirm exchange" });
        await expect(review.getByRole("heading", { name: "Original piece returned" })).toBeVisible();
        await expect(review.getByRole("heading", { name: "Replacement" })).toBeVisible();
        await expect(review.getByRole("button", { name: "Back to exchange" })).toBeInViewport();
        assert.equal(Math.round((await review.boundingBox()).height), await page.evaluate(() => innerHeight));
      }
      console.log("Captured", name);
      fs.writeFileSync(
        `${out}/measurements.json`,
        JSON.stringify(measurements, null, 2),
      );
    }
    async function reset(seed = null) {
      await page.goto(base + "/fixture-exchange-reset");
      original = source();
      Object.assign(original, {
        exchangeLinks: [],
        exchangeLinksAvailable: true,
        exchangeLinksNext: null,
      });
      saved = seed ? activeRecord(seed) : null;
      writeMode = "ok";
      readMode = "ok";
      stockMode = "ok";
      historyPage = null;
      operations.clear();
      await page.evaluate(
        ({ pointer, cache, returnKey, replacementId }) => {
          for (const k of Object.keys(localStorage))
            if (
              k.startsWith("threadflo:sales:v3:") ||
              k.startsWith("threadflo:sales:exchange:") ||
              k.startsWith("threadflo:sales:return:")
            )
              localStorage.removeItem(k);
          localStorage.setItem(pointer, replacementId);
        },
        { pointer, cache, returnKey, replacementId },
      );
    }
    async function open(seed) {
      await reset(seed);
      await page.goto(
        `${base}/sales/sales-returns?visit=${originalId}&mode=exchange`,
      );
      await expect(
        page.getByRole("heading", { name: "Exchange item", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("status", { name: "Opening saved exchange…" }),
      ).toHaveCount(0);
      await expect(page.getByText("Opening saved exchange…")).toHaveCount(0);
      if (seed)
        await expect(page.locator(".tf-exchange-selected")).toHaveCount(1);
    }
    async function review() {
      await page
        .getByRole("button", { name: "Confirm exchange", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Confirm exchange" }),
      ).toBeVisible();
    }
    async function confirm(result, newInvoice) {
      await page.getByRole("button", { name: "Confirm exchange" }).click();
      await expect(page.locator(".tf-exchange-record-card")).toBeVisible();
      await capture(result);
      await page.locator(".tf-exchange-record-card").click();
      await expect(page.locator(".tf-exchange-original-link")).toBeVisible();
      await capture(newInvoice);
      await expect(page.locator(".tf-exchange-original-link")).toHaveAttribute(
        "href",
        `/sales?visit=${originalId}&context=exchange`,
      );
    }
    if (!process.env.EXCHANGE_RECOVERY_ONLY) {
      await reset();
      await page.goto(`${base}/sales?visit=${originalId}&context=exchange`);
      await expect(
        page.getByRole("link", { name: /Exchange item/ }),
      ).toBeVisible();
      await capture("X01");
      await page.getByRole("link", { name: /Exchange item/ }).click();
      await expect(
        page.getByText("Items on invoice", { exact: true }),
      ).toBeVisible();
      await capture("X02");
      await page.getByRole("button", { name: "+ Add to exchange" }).click();
      await capture("X03");
      await page.getByRole("button", { name: "Good to sell", exact: true }).click();
      await capture("X04");
      await page
        .getByRole("button", { name: "Choose replacement", exact: true })
        .click();
      await expect(page.locator(".tf-exchange-piece-row")).toHaveCount(2);
      const useReplacement = page.getByRole("button", { name: "Use replacement", exact: true });
      await expect(useReplacement).toBeDisabled();
      const firstReplacement = page.getByRole("button", { name: /^Cotton kurta/ });
      await firstReplacement.click();
      await expect(firstReplacement).toHaveAttribute("aria-pressed", "true");
      await expect(useReplacement).toBeEnabled();
      await capture("X05");
      stockMode = "empty";
      await page
        .getByRole("button", { name: /^Festive kurta/ })
        .click();
      await expect(page.locator('.tf-exchange [role="alert"]')).toContainText(
        "no longer available",
      );
      await capture("X18");
      await expect(
        page.getByRole("button", {
          name: /^Festive kurta/,
        }),
      ).toBeDisabled();
      await open(makeVisit({ replacement: true }));
      await capture("X06");
      await review();
      await capture("X10");
      await confirm("X12", "X26");
      await open(makeVisit({ replacement: true, extra: true }));
      await capture("X07");
      await page
        .getByRole("button", { name: "Choose payment", exact: true })
        .click();
      await capture("X08");
      await page
        .getByRole("button", {
          name: "UPI UPI payment already received",
          exact: true,
        })
        .click();
      await page
        .getByRole("textbox", { name: "Exchange payment reference" })
        .fill("UPI-EX-1126");
      await capture("X09");
      await review();
      await capture("X11");
      await confirm("X13", "X27");
      await open(makeVisit({ held: true }));
      await capture("X14");
      await page
        .getByRole("button", { name: "Choose replacement", exact: true })
        .click();
      await expect(
        page.getByRole("textbox", { name: "Search replacement products" }),
      ).toHaveValue("Cotton kurta");
      await expect(page.locator(".tf-exchange-piece-row")).toHaveCount(1);
      await capture("X25");
      await open(makeVisit({ held: true, replacement: true }));
      await capture("X15");
      await review();
      await capture("X16");
      await confirm("X17", "X30");
      for (const [
        method,
        selected,
        reviewState,
        result,
        invoice,
        reference,
      ] of [
        ["Cash", "X19", "X21", "X23", "X28", "CASH-EX-1126"],
        ["Bank transfer", "X20", "X22", "X24", "X29", "UTR-EX-1126"],
      ]) {
        await open(
          makeVisit({ replacement: true, extra: true, method, reference }),
        );
        await capture(selected);
        await review();
        await capture(reviewState);
        await confirm(result, invoice);
      }
      // Real picker cannot issue with local unverified tax; no fake profile is supplied.
      await open(makeVisit({}));
      await page
        .getByRole("button", { name: "Choose replacement", exact: true })
        .click();
      await page
        .getByRole("button", { name: /^Cotton kurta/ })
        .click();
      await page.getByRole("button", { name: "Use replacement" }).click();
      await expect(page.locator('.tf-exchange [role="alert"]')).toContainText(
        "approved tax",
      );
      await expect(
        page.getByRole("button", { name: "Confirm exchange", exact: true }),
      ).toBeDisabled();
      await capture("picker-unreviewed-tax-blocked");
      // Changed revision, cumulative caps, zero-price/low-value residual and scopes fail closed.
      await open(makeVisit({ replacement: true }));
      await page.getByRole("button", {name: /Edit returned quantity/}).click();
      await page.getByRole("spinbutton").fill("3");
      await page.getByRole("button", {name:"Done", exact:true}).click();
      await expect(
        page.locator(".tf-exchange-footer > .tf-primary"),
      ).toBeDisabled();
      await capture("return-cap-blocked");
      const lower = makeVisit({ replacement: true });
      lower.document.lines[0].rate = 500;
      await open(lower);
      await expect(page.locator('.tf-exchange [role="alert"]')).toContainText(
        "explicit residual",
      );
      await expect(
        page.getByRole("button", { name: "Confirm exchange", exact: true }),
      ).toBeDisabled();
      await capture("lower-value-explicit-resolution-blocked");
      await open(makeVisit({ replacement: true }));
      writeMode = "known-denial";
      await review();
      await page.getByRole("button", { name: "Confirm exchange" }).click();
      await expect(page.locator('.tf-exchange [role="alert"]')).toContainText(
        "replacement changed",
      );
      assert.equal(
        await page.evaluate(
          (k) => localStorage.getItem(k),
          cache + ":operation",
        ),
        null,
      );
      await capture("known-failure-no-operation");
    }
    await open(makeVisit({ replacement: true, extra: true, method: "UPI" }));
    writeMode = "lost-response";
    await review();
    const before = commits;
    await page.getByRole("button", { name: "Confirm exchange" }).click();
    await expect(page.getByText(/Result uncertain/)).toBeVisible();
    const retained = await page.evaluate(
      (k) => localStorage.getItem(k),
      cache + ":operation",
    );
    assert(retained);
    assert.equal(commits, before + 1);
    writeMode = "later-denial";
    await page.getByRole("button", { name: "Retry same exchange" }).click();
    await expect(page.locator('.tf-exchange [role="alert"]')).toContainText(
      "permission changed",
    );
    assert.equal(
      await page.evaluate((k) => localStorage.getItem(k), cache + ":operation"),
      retained,
    );
    await capture("unknown-then-denied-original-retained");
    writeMode = "ok";
    fs.writeFileSync(
      `${out}/recovery-before-reload.json`,
      JSON.stringify(
        await page.evaluate(
          ({ pointer, cache }) => ({
            url: location.href,
            pointer: localStorage.getItem(pointer),
            visit: localStorage.getItem(cache),
            operation: localStorage.getItem(cache + ":operation"),
          }),
          { pointer, cache },
        ),
        null,
        2,
      ),
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    fs.writeFileSync(
      `${out}/recovery-after-reload.json`,
      JSON.stringify(
        await page.evaluate(
          ({ pointer, cache }) => ({
            url: location.href,
            pointer: localStorage.getItem(pointer),
            visit: localStorage.getItem(cache),
            operation: localStorage.getItem(cache + ":operation"),
          }),
          { pointer, cache },
        ),
        null,
        2,
      ),
    );
    await expect(page.locator(".tf-exchange-record-card")).toBeVisible();
    assert.equal(commits, before + 1);
    await capture("unknown-result-recovered-no-second-commit");
    await reset();
    await page.evaluate(
      ({ k, id }) =>
        localStorage.setItem(
          k,
          JSON.stringify({
            id,
            revision: 2,
            action: "return",
            eventId: "75000000-0000-4000-8000-000000025140",
            payload: {
              location: "75000000-0000-4000-8000-000000000002",
              outcome: "Refund",
              reason: "Saved unresolved return",
              refundMethod: "Cash",
              lines: [
                {
                  id: "75000000-0000-4000-8000-000000023001",
                  quantity: 1,
                  condition: "Sellable",
                  disposition: "Back to sale",
                },
              ],
            },
          }),
        ),
      { k: returnKey, id: originalId },
    );
    await page.goto(
      `${base}/sales/sales-returns?visit=${originalId}&mode=exchange`,
    );
    await expect(page.locator('.tf-exchange [role="alert"]')).toContainText(
      "previous return",
    );
    await expect(
      page.getByRole("link", { name: "Open original return recovery" }),
    ).toHaveAttribute("href", `/sales/sales-returns?visit=${originalId}`);
    assert(await page.evaluate((k) => localStorage.getItem(k), returnKey));
    await capture("legacy-return-operation-preserved");
    await reset();
    readMode = "loading";
    await page.goto(
      `${base}/sales/sales-returns?visit=${originalId}&mode=exchange`,
    );
    await expect(page.getByText("Loading original invoice…")).toBeVisible();
    await capture("source-loading");
    readMode = "ok";
    for (const resolve of delayed.splice(0)) resolve();
    await expect(
      page.getByText("Items on invoice", { exact: true }),
    ).toBeVisible();
    await reset();
    readMode = "error";
    await page.goto(
      `${base}/sales/sales-returns?visit=${originalId}&mode=exchange`,
    );
    await expect(page.locator('.tf-exchange [role="alert"]')).toContainText(
      "unavailable",
    );
    await capture("source-read-error");
    readMode = "ok";
    await page.getByRole("button", { name: "Reload original invoice" }).click();
    await expect(
      page.getByText("Items on invoice", { exact: true }),
    ).toBeVisible();
    await capture("source-retry");
    await reset();
    original.company_entity_id = id(29999);
    await page.goto(
      `${base}/sales/sales-returns?visit=${originalId}&mode=exchange`,
    );
    await expect(page.locator('.tf-exchange [role="alert"]')).toContainText(
      "verified in this branch",
    );
    await capture("foreign-source-rejected");
    await reset();
    original.lines[0].returned = 2;
    await page.goto(
      `${base}/sales/sales-returns?visit=${originalId}&mode=exchange`,
    );
    await expect(
      page.getByText("No delivered goods remain eligible", { exact: false }),
    ).toBeVisible();
    await expect(
      page.locator(".tf-exchange-footer > .tf-primary"),
    ).toBeDisabled();
    await capture("no-remaining-delivered-stock");
    await open(makeVisit({ chosen: false }));
    await page.getByRole("button", { name: "Remove piece", exact: true }).click();
    await expect(
      page.getByText("Items on invoice", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "+ Add to exchange" }).click();
    await page
      .getByRole("button", { name: "Not fit to sell", exact: true })
      .click();
    await expect(
      page.getByText("Kept aside · Main Godown", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Good to sell", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Good to sell", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await page
      .getByRole("button", { name: "Choose replacement", exact: true })
      .click();
    const search = page.getByRole("textbox", {
      name: "Search replacement products",
    });
    await search.fill("No matching design");
    await expect(
      page.getByText("No matching replacement products.", { exact: false }),
    ).toBeVisible();
    await capture("replacement-empty-search");
    await search.fill("Cotton kurta");
    await expect(page.locator(".tf-exchange-piece-row")).toHaveCount(1);
    await page.getByRole("button", { name: /Check availability/ }).click();
    await expect(page.locator(".tf-exchange-piece-row")).toHaveCount(1);
    await page
      .getByRole("button", { name: "Scan replacement label", exact: true })
      .click();
    const scanner = page.getByRole("dialog", {
      name: "Scan replacement label",
    });
    await expect(scanner).toBeVisible();
    await scanner.getByRole("textbox").fill("NOT-A-LABEL");
    await scanner.getByRole("button", { name: "Open", exact: true }).click();
    await expect(scanner.getByRole("status")).toContainText("not available");
    await capture("scanner-invalid-label-preserves-return");
    await scanner.getByRole("button", { name: "Close scanner" }).click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Good to sell", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await capture("picker-back-preserves-return-condition");
    const noPrice = makeVisit({ replacement: true });
    noPrice.document.lines[0].priceKnown = false;
    await open(noPrice);
    await expect(
      page.getByText("Price pending", { exact: true }),
    ).toBeVisible();
    await expect(
      page.locator(".tf-exchange-footer > .tf-primary"),
    ).toBeDisabled();
    await capture("missing-replacement-price-blocked");
    await open(makeVisit({ replacement: true, extra: true }));
    const beforeReviewPosts = posts.filter(
      (p) => p.action === "exchange",
    ).length;
    await page
      .getByRole("button", { name: "Choose payment", exact: true })
      .click();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Choose payment", exact: true }),
    ).toBeVisible();
    assert.equal(
      posts.filter((p) => p.action === "exchange").length,
      beforeReviewPosts,
      "Opening/closing method sheet does not record payment",
    );
    await capture("payment-cancel-no-financial-write");
    for (const malformed of [false, true]) {
      await reset();
      const links = Array.from({ length: 31 }, (_, i) => {
        const r = returnDocument(original, false, i);
        r.event_id = id(27000 + i);
        r.reference = `SR-HISTORY-${i}`;
        r.outcome = "Exchange";
        return {
          operationId: id(27100 + i),
          date: "2026-11-22",
          originalVisitId: originalId,
          returnEventId: r.event_id,
          returnReference: r.reference,
          returnDocument: r,
          replacementVisitId: id(27200 + i),
          replacementInvoice: `SI-HISTORY-${i}`,
          replacementTotal: 1050,
          customer: "Aditi Sharma",
          replacementLines: [
            {
              lineId: id(27300 + i),
              name: "Cotton kurta",
              code: "CK18",
              colour: "Navy",
              size: "L",
              quantity: 1,
              unit: "pcs",
              amount: 1050,
            },
          ],
          payments: [],
        };
      });
      original.lines[0].quantity = 100;
      original.lines[0].handed = 100;
      original.lines[0].total = 105000;
      original.document.document.lines[0].qty = 100;
      original.total = 105000;
      original.paid = 105000;
      original.receipts[0].amount = 105000;
      original.exchangeLinks = links.slice(0, 30);
      original.exchangeLinksNext = 30;
      historyPage = {
        available: true,
        links: [
          malformed ? { ...links[30], originalVisitId: id(29999) } : links[30],
        ],
        next: null,
      };
      await page.goto(`${base}/sales?visit=${originalId}&context=exchange`);
      await expect(page.locator(".tf-exchange-record-card")).toHaveCount(30);
      await page.getByRole("button", { name: "Load older exchanges" }).click();
      if (malformed) {
        await expect(
          page.locator('.tf-exchange-record-history [role="alert"]'),
        ).toContainText("could not be verified");
        await expect(page.locator(".tf-exchange-record-card")).toHaveCount(30);
        await capture("foreign-history-page-rejected-original-rows-retained");
      } else {
        await expect(page.locator(".tf-exchange-record-card")).toHaveCount(31);
        await expect(
          page.getByRole("button", { name: "Load older exchanges" }),
        ).toHaveCount(0);
        await capture("older-exchange-history-loaded-31");
      }
    }
    await open(makeVisit({ replacement: true }));
    await page.setViewportSize({ width: 320, height: 844 });
    await review();
    await expect(
      page.getByRole("button", { name: "Confirm exchange" }),
    ).toBeInViewport();
    await capture("review-320");
    await page.setViewportSize({ width: 390, height: 500 });
    await expect(
      page.getByRole("button", { name: "Confirm exchange" }),
    ).toBeInViewport();
    await capture("review-short");
    assert.deepEqual(errors, []);
    const unexpected = consoleHealth.filter(
      (row) => row.classification === "review-required",
    );
    assert.deepEqual(unexpected, [], "Unexpected app warning/error");
    if (!process.env.EXCHANGE_RECOVERY_ONLY)
      assert.equal(captures.filter((c) => /^X\d\d$/.test(c.state)).length, 30);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          captures,
          measurements,
          posts,
          commits,
          consoleHealth,
          errors,
          proof:
            "Fictional HTTP UI only; native/API atomicity verified separately by root",
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS",
      captures.length,
      "captures",
      commits,
      "fictional atomic commits",
    );
  } catch (e) {
    fs.writeFileSync(
      `${out}/failure.json`,
      JSON.stringify(
        {
          error: e.stack,
          captures,
          measurements,
          posts,
          consoleHealth,
          errors,
        },
        null,
        2,
      ),
    );
    throw e;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
