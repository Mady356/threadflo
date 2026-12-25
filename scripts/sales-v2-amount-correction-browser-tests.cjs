/* Actual operational routes, fictional HTTP. No database, money, hosted service
 * or external request. Browser plugin absent; installed Playwright/Chrome. */
const { chromium, expect: pwExpect } = require("@playwright/test");
const assert = require("node:assert/strict"),
  { mkdirSync, writeFileSync, readFileSync } = require("node:fs");
const {
  id,
  entity,
  location,
  initialStore,
  locations,
} = require("./fixtures/design-fidelity.cjs");
const { saleTax } = require("tsx/cjs/api").require(
  "../lib/tax/sales.ts",
  __filename,
);
const { amountCorrectionPreview } = require("tsx/cjs/api").require(
  "../lib/threadflo/sales-finance.ts",
  __filename,
);
const { goodsAdjustmentDocument } = require("tsx/cjs/api").require(
  "../lib/threadflo/goods-adjustment-document.ts", __filename,
);
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = process.env.SALES_CORRECTION_TEST_OUT || "/private/tmp/threadflo-sales-v2-qa/amount-corrections";
const expect = pwExpect.configure({ timeout: 30000 });
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
mkdirSync(out, { recursive: true });
const nodes = {
  A01: "2536:12639",
  A02: "2536:12644",
  A03: "2536:12670",
  A04: "2536:12696",
  A05: "2536:12722",
  A06: "2536:12748",
  A07: "2536:12774",
  A08: "2536:12817",
  A09: "2536:12860",
  A10: "2536:12903",
  A11: "2536:12908",
  A12: "2536:12913",
  A13: "2536:12918",
  A14: "2536:12964",
  A15: "2536:12990",
  A16: "2536:13033",
  A17: "2536:13079",
  A18: "2536:13105",
  A19: "2536:13131",
  A20: "2536:13157",
  A21: "2536:13183",
  A22: "2536:13226",
  A23: "2536:13269",
  A24: "2536:13274",
  A25: "2540:13145",
  A26: "2540:13156",
  A27: "2540:13261",
  A28: "2540:13284",
  A29: "2540:13307",
  A30: "2540:13330",
  A31: "2541:13151",
  A32: "2541:13193",
  A33: "2541:13238",
  A34: "2541:13283",
};
const profile = {
  id: id(1700),
  effectiveFrom: "2017-07-01",
  status: "approved",
  hsn: "620442",
  description: "Fictional reviewed garment",
  category: "dress",
  form: "finished garment",
  construction: "woven",
  fibre: "cotton",
  rule: "apparel",
  treatment: "standard",
  source: "manual",
  reference: "Fictional review",
  evidence: "Mocked HTTP test only",
};
function makeRecord(wholesale = false) {
  const visit = id(wholesale ? 14400 : 14300),
    date = "2026-11-20",
    now = date + "T10:00:00Z";
  const lines = [
    {
      id: id(wholesale ? 14401 : 14301),
      pid: initialStore.products[0].id,
      name: "Cotton kurta",
      code: "CK18",
      qty: wholesale ? 20 : 2,
      rate: wholesale ? 1000 : 1050,
      unit: "pcs",
      variant: "Navy / M",
      gst: 5,
      tax_profile: JSON.stringify(profile),
    },
  ];
  if (wholesale)
    lines.push({
      ...lines[0],
      id: id(14402),
      name: "Kids shirt",
      code: "KS14",
      qty: 20,
      rate: 600,
    });
  const h = {
    company_entity_id: entity,
    godown: location,
    date,
    due_date: "2026-11-30",
    sale_type: wholesale ? "Wholesale" : "Retail",
    customer_name: wholesale ? "Meera Textiles" : "Aditi Sharma",
    mobile: wholesale ? "0000007788" : "0000001234",
    party: id(980),
    tax_inclusive: true,
    supply_mode: "pickup",
    seller_gstin: "27AAACF1234A1Z3",
    issued_invoice_number: wholesale ? "SI-2056" : "SI-1180",
  };
  const doc = { id: visit, form: "si", h, lines, conf: {}, history: [] },
    tax = saleTax(doc);
  assert.deepEqual(tax.issues, []);
  assert(tax.snapshot);
  doc.taxSnapshot = tax.snapshot;
  const total = wholesale ? 32000 : 2100,
    paid = wholesale ? 12000 : 2100;
  return {
    id: visit,
    company_entity_id: entity,
    customer_id: id(980),
    status: "confirmed",
    revision: 2,
    sale_id: id(wholesale ? 14405 : 14305),
    invoice_number: h.issued_invoice_number,
    total,
    paid,
    returned: 0,
    balance_due: total - paid,
    created_at: now,
    updated_at: now,
    fulfilled: true,
    document: {
      id: visit,
      revision: 2,
      status: "confirmed",
      createdAt: now,
      updatedAt: now,
      operator: "u-owner",
      document: doc,
      context: { buyingFor: "", age: "", occasion: "", budget: "" },
      reactions: {},
      requests: [],
      filters: {
        query: "",
        category: "",
        occasion: "",
        liked: false,
        maxPrice: "",
      },
      view: "bill",
      scroll: 0,
      payments: [],
      noPurchaseReason: "",
    },
    lines: lines.map((row) => ({
      id: row.id,
      snapshot: row,
      quantity: row.qty,
      handed: row.qty,
      returned: 0,
      total: tax.snapshot.lines.find((item) => item.id === row.id).amount / 100,
      task_id: null,
      readiness: "Ready",
    })),
    receipts: [
      {
        id: id(wholesale ? 14406 : 14306),
        event_id: id(wholesale ? 14407 : 14307),
        mode: "UPI",
        amount: paid,
        status: "staff_recorded",
        created_at: now,
      },
    ],
    events: [],
  };
}
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const store = structuredClone(initialStore),
      records = new Map(),
      finances = new Map(),
      refunds = new Map(),
      operations = new Map(),
      captures = [],
      errors = [],
      consoleErrors = [],
      posts = [],
      measurements = {};
    let canCorrect = true,
      readFailure = false,
      readDenied = false,
      firstCommitDenied = false,
      readDelay = 0,
      malformedFinance = false,
      previewFailure = false,
      unknownThenDenied = false,
      deniedOperationRead = false,
      commits = 0;
    const seed = (wholesale) => {
      const r = makeRecord(wholesale);
      records.set(r.id, r);
      finances.set(r.id, {
        version: 1,
        adjusted: 0,
        balanceDue: r.balance_due,
        adjustments: [],
        adjustmentCredits: [],
      });
      refunds.set(r.id, { payables: [], payments: [], next: null });
      return r;
    };
    let retail = seed(false),
      wholesale = seed(true);
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    await context.addCookies([
      { name: "satvaseekr_dev_auth", value: "1", url: base },
    ]);
    await context.addInitScript(
      ({ store }) => {
        localStorage.setItem("satvaseekr-dev-auth", "1");
        localStorage.setItem(
          "satvaseekr-dev-auth-user",
          JSON.stringify({
            id: "u-owner",
            businessId: "demo-palki-2026",
            name: "Fictional operator",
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
      if (
        ["error", "warning"].includes(m.type()) &&
        !(
          unknownThenDenied && /net::ERR_FAILED|Failed to fetch/.test(m.text())
        ) &&
        !/Failed to load resource: the server responded with a status of (403|503)/.test(
          m.text(),
        )
      )
        consoleErrors.push(m.text());
    });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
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
        return route.fulfill({
          json: records.get(url.searchParams.get("id")) || {},
        });
      if (url.pathname === "/api/sales/refunds")
        return route.fulfill({
          json: refunds.get(url.searchParams.get("visit")) || {
            payables: [],
            payments: [],
            next: null,
          },
        });
      if (url.pathname === "/api/sales/credits")
        return route.fulfill({ json: { version: 1, credits: [] } });
      if (url.pathname === "/api/sales/amount-corrections") {
        if (req.method() === "GET") {
          if (readDelay)
            await new Promise((resolve) => setTimeout(resolve, readDelay));
          if (readFailure)
            return route.fulfill({
              status: 503,
              json: { error: "Fictional original source unavailable" },
            });
          if (readDenied)
            return route.fulfill({
              status: 403,
              json: { error: "Fictional source permission denied" },
            });
          const operation = url.searchParams.get("operation");
          if (operation) {
            if (deniedOperationRead)
              return route.fulfill({
                status: 403,
                json: {
                  error: "Fictional later permission denied",
                  outcome: "not_applied",
                },
              });
            return route.fulfill({
              json: {
                result: operations.get(operation) || null,
                confirmedAbsent: !operations.has(operation),
              },
            });
          }
          const visit = url.searchParams.get("visit");
          const document = url.searchParams.get("document");
          if (document) {
            const entry = finances.get(visit)?.adjustments.find(row => row.id === document);
            const paper = goodsAdjustmentDocument(records.get(visit).document.document, entry);
            return route.fulfill(paper ? { json: paper } : { status: 404, json: {error: "Missing original"} });
          }
          return route.fulfill({
            json: {
              record: records.get(visit),
              finance: malformedFinance
                ? { ...finances.get(visit), adjustments: [null] }
                : finances.get(visit),
              canCorrect,
            },
          });
        }
        const body = req.postDataJSON();
        posts.push(structuredClone(body));
        const r = records.get(body.visit),
          f = finances.get(body.visit);
        if (body.action === "preview") {
          if (previewFailure)
            return route.fulfill({
              status: 503,
              json: { error: "Fictional preview unavailable" },
            });
          const prices = Object.fromEntries(
              f.adjustments.flatMap((e) =>
                e.snapshot.lines.map((l) => [l.lineId, l.newPrice]),
              ),
            ),
            preview = amountCorrectionPreview(
              r.document.document,
              body.request.lines,
              f.adjustments.at(-1)?.snapshot.revised,
              prices,
              f.retainedBasisVersion === 1 ? f.lineBasis : undefined,
            );
          return route.fulfill({
            json: {
              preview,
              balanceDue: Math.max(0, f.balanceDue - preview.amount),
              refundAmount: Math.max(0, preview.amount - f.balanceDue),
            },
          });
        }
        if (firstCommitDenied)
          return route.fulfill({
            status: 403,
            json: {
              error: "Fictional first correction denied",
              outcome: "not_applied",
            },
          });
        if (operations.has(body.operation))
          return route.fulfill({ json: operations.get(body.operation) });
        const preview = amountCorrectionPreview(
            r.document.document,
            body.request.lines,
          ),
          balanceReduction = Math.min(f.balanceDue, preview.amount),
          refund = preview.amount - balanceReduction;
        const entry = {
          id: body.operation,
          reference: "ADJ/2627/" + String(++commits).padStart(6, "0"),
          amount: preview.amount,
          balanceReduction,
          balanceAfter: f.balanceDue - balanceReduction,
          date: body.request.date,
          reason: body.request.reason,
          settlement:
            refund === 0 ? "Balance adjustment" : body.request.settlement,
          snapshot: preview,
        };
        f.adjustments.push(entry);
        f.adjusted += entry.amount;
        f.balanceDue -= balanceReduction;
        r.adjusted = f.adjusted;
        r.balance_due = f.balanceDue;
        r.amountCorrections = structuredClone(f.adjustments);
        r.revision++;
        if (refund && entry.settlement !== "Store credit")
          refunds.set(r.id, {
            payables: [
              {
                id: entry.id,
                visit_id: r.id,
                amount: refund,
                paid: entry.settlement === "Refund paid" ? refund : 0,
                remaining: entry.settlement === "Refund paid" ? 0 : refund,
                planned_method: body.request.method,
                revision: 1,
                accounting_date: body.request.date,
                created_at: "2026-11-20T10:00:00Z",
              },
            ],
            payments:
              entry.settlement === "Refund paid"
                ? [
                    {
                      id: id(16000 + commits),
                      amount: refund,
                      method: body.request.method,
                      reference: body.request.paymentReference,
                      payable: entry.id,
                      date: body.request.date,
                      created_at: "2026-11-20T10:00:00Z",
                    },
                  ]
                : [],
            next: null,
          });
        const result = {
          id: entry.id,
          reference: entry.reference,
          amount: entry.amount,
          settlement: entry.settlement,
          refundDue: entry.settlement === "Refund later" ? refund : 0,
          creditIssued: entry.settlement === "Store credit" ? refund : 0,
          balanceDue: f.balanceDue,
        };
        operations.set(entry.id, result);
        if (unknownThenDenied) {
          deniedOperationRead = true;
          return route.abort("failed");
        }
        return route.fulfill({ json: result });
      }
      if (req.method() !== "GET")
        throw Error("Unexpected command " + url.pathname);
      return route.fulfill({ json: { ok: true } });
    });
    const shot = async (code, suffix = "390") => {
      if (["A03", "A31"].includes(code)) {
        const picker = page.getByRole("dialog", {name:"Settle correction",exact:true});
        await expect(picker.getByRole("button",{name:"Use settlement",exact:true})).toBeInViewport();
        await expect(picker.getByRole("button",{pressed:true})).toHaveCount(1);
      }
      await page.evaluate(() => document.fonts.ready);
      // Approved exports depict static controls; retain focus-ring behaviour in
      // interaction tests, but remove the fill helper's artificial focus here.
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
      });
      await expect
        .poll(() =>
          page
            .locator("img")
            .evaluateAll((images) =>
              images.every((image) => image.complete && image.naturalWidth > 0),
            ),
        )
        .toBe(true);
      await page.screenshot({
        path: out + "/" + code + "-" + suffix + ".png",
        fullPage: false,
        animations: "disabled",
      });
      captures.push({
        state: code,
        node: nodes[code] || null,
        url: page.url(),
        viewport: page.viewportSize(),
      });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        code + " horizontal overflow",
      );
      assert.equal(
        await page
          .locator("nextjs-portal")
          .filter({ hasText: "error" })
          .count(),
        0,
      );
    };
    const go = async (r, detail = "") => {
      await page.goto(base + "/sales/corrections?visit=" + r.id + detail);
      await expect(
        page.getByRole("heading", {
          name: detail ? "Amount adjustment" : "Correct amount",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("status").filter({ hasText: "Opening issued" }),
      ).toHaveCount(0);
    };
    const clearDraft = async (r) =>
      page.evaluate(
        (key) => localStorage.removeItem(key),
        "threadflo:sales-correction:v1:demo-palki-2026:u-owner:" + r.id,
      );
    const editor = async (r) => {
      await clearDraft(r);
      await go(r);
      await page
        .getByLabel("Corrected unit price", { exact: true })
        .fill(r.total === 2100 ? "1000" : "995");
    };
    const settle = async (value) => {
      await page
        .getByRole("button", {
          name: "Change correction settlement",
          exact: true,
        })
        .click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: new RegExp("^" + value) })
        .click();
      await page.getByRole("button", {name:"Use settlement", exact:true}).click();
    };
    const review = async () => {
      await page
        .getByRole("button", { name: "Confirm correction", exact: true })
        .click();
      const dialog = page.getByRole("dialog", {
        name: "Confirm correction",
        exact: true,
      });
      await expect(dialog).toBeVisible();
      return dialog;
    };
    async function captureEligibleReview(code) {
      const dialog = page.getByRole("dialog", {name:"Confirm correction",exact:true});
      const eligibility = dialog.getByText("Credit-note eligibility review", {exact:true});
      await eligibility.click();
      const check = dialog.getByRole("checkbox").first();
      await check.check();
      await eligibility.click();
      await expect(dialog.getByRole("button", {name:"Confirm correction",exact:true})).toBeEnabled();
      await shot(code + "-eligible");
      await eligibility.click();
      await check.uncheck();
      await eligibility.click();
    }
    const cancel = async () => {
      const review = page.getByRole("dialog", { name: "Confirm correction", exact: true });
      if (await review.isVisible()) await review.locator("footer").getByRole("button", { name: "Back", exact: true }).click();
      else if (await page.getByRole("dialog", {name:"Settle correction", exact:true}).isVisible())
        await page.getByRole("button", {name:"Cancel", exact:true}).click();
      else await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
    };
    const confirm = async () => {
      const dialog = page.getByRole("dialog", {
        name: "Confirm correction",
        exact: true,
      });
      await dialog
        .getByText("Credit-note eligibility review", { exact: true })
        .click();
      await dialog.getByRole("checkbox").first().check();
      const checks = await dialog.getByRole("checkbox").count();
      if (checks > 1) await dialog.getByRole("checkbox").nth(1).check();
      await dialog
        .getByRole("button", { name: "Confirm correction", exact: true })
        .click();
    };
    await page.goto(base + "/sales?visit=" + retail.id + "&context=correction");
    await expect(page.getByRole("heading", { name: "Invoice record", exact: true })).toBeVisible();
    const correct = page.getByRole("link", { name: /Correct amount/ });
    await expect(correct).toContainText("Fix a price entered wrongly");
    await expect(page.getByRole("button", { name: "Done", exact: true })).toBeInViewport();
    await shot("A01");
    await correct.click();
    await expect(
      page.getByLabel("Corrected unit price", { exact: true }),
    ).toHaveValue("1,050");
    await shot("A17");
    await page.getByLabel("Corrected unit price", { exact: true }).fill("1000");
    await shot("A02");
    measurements.entry = await page
      .locator(".tf-amount-correction")
      .evaluate((root) => ({
        header: root.querySelector(".tf-task-header").getBoundingClientRect()
          .height,
        footer: root
          .querySelector(".sales-v2-correction-footer")
          .getBoundingClientRect().height,
        original: root
          .querySelector(".tf-amount-original")
          .getBoundingClientRect()
          .toJSON(),
        price: root
          .querySelector(".correction-currency")
          .getBoundingClientRect()
          .toJSON(),
        font: getComputedStyle(root).fontFamily,
      }));
    assert.equal(measurements.entry.header, 81);
    assert.equal(measurements.entry.footer, 128);
    assert.match(measurements.entry.font, /Manrope/);
    await page
      .getByRole("button", {
        name: "Change correction settlement",
        exact: true,
      })
      .click();
    await shot("A03");
    assert.equal(
      await page
        .getByRole("dialog")
        .evaluate((el) => el.getBoundingClientRect().height),
      await page.evaluate(() => innerHeight),
    );
    await cancel();
    await settle("Store credit");
    await shot("A04");
    await page
      .getByRole("button", {
        name: "Change correction settlement",
        exact: true,
      })
      .click();
    await shot("A31");
    await cancel();
    await review();
    await shot("A08");
    await captureEligibleReview("A08");
    await expect(
      page.getByRole("button", { name: "Confirm correction", exact: true }),
    ).toBeDisabled();
    await cancel();
    await settle("Refund later");
    await review();
    await shot("A07");
    await captureEligibleReview("A07");
    assert.equal(
      await page
        .getByRole("dialog")
        .evaluate((el) => el.getBoundingClientRect().height),
      await page.evaluate(() => innerHeight),
    );
    await cancel();
    await page
      .getByRole("button", {
        name: "Change correction settlement",
        exact: true,
      })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Refund now/ })
      .click();
    await page.getByRole("button", {name:"Use settlement", exact:true}).click();
    await shot("A05");
    assert.equal(
      await page
        .getByRole("dialog")
        .evaluate((el) => el.getBoundingClientRect().height),
      379,
    );
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^UPI/ })
      .click();
    await page.getByLabel("Refund payment reference").fill("UPI-ADJ-1180");
    await shot("A06");
    await page
      .getByRole("button", {
        name: "Change correction settlement",
        exact: true,
      })
      .click();
    await shot("A32");
    await cancel();
    await review();
    await shot("A09");
    await cancel();
    for (const [method, entryCode, reopenCode, reviewCode] of [
      ["Cash", "A19", "A33", "A21"],
      ["Bank", "A20", "A34", "A22"],
    ]) {
      await page
        .getByRole("button", {
          name: "Change correction settlement",
          exact: true,
        })
        .click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: new RegExp("^" + method) })
        .click();
      await page
        .getByLabel("Refund payment reference")
        .fill(method.toUpperCase() + "-ADJ-1180");
      await shot(entryCode);
      await page
        .getByRole("button", {
          name: "Change correction settlement",
          exact: true,
        })
        .click();
      await shot(reopenCode);
      await cancel();
      await review();
      await shot(reviewCode);
      await cancel();
    }
    assert.equal(
      commits,
      0,
      "All edit/sheet/review/cancel states are non-committing",
    );
    for (const [settlement, method, resultCode, detailCode] of [
      ["Refund later", null, "A10", "A25"],
      ["Store credit", null, "A11", "A27"],
      ["Refund now", "UPI", "A12", "A28"],
      ["Refund now", "Cash", "A23", "A29"],
      ["Refund now", "Bank", "A24", "A30"],
    ]) {
      retail = seed(false);
      await editor(retail);
      if (settlement !== "Refund later") {
        await settle(settlement);
        if (method) {
          await page
            .getByRole("dialog")
            .getByRole("button", { name: new RegExp("^" + method) })
            .click();
          await page
            .getByLabel("Refund payment reference")
            .fill(method.toUpperCase() + "-ADJ-1180");
        }
      }
      await review();
      await confirm();
      await expect(page.locator(".tf-amount-source-card")).toBeVisible();
      await shot(resultCode);
      const original = JSON.stringify(retail.document.document);
      await page.locator(".tf-amount-source-card").click();
      await expect(
        page.getByRole("heading", { name: "Amount adjustment", exact: true }),
      ).toBeVisible();
      if (method) {
        await expect(page.locator(".tf-amount-record-card")).toContainText("₹2,000");
        await expect(page.locator(".tf-amount-record-settlement")).toContainText(method);
      } else {
        const paper = page.locator(".invoice-receipt-body article");
        await expect(paper).toContainText("₹2,000");
        await expect(paper).toContainText(settlement === "Store credit" ? "Store credit issued" : "Refund due");
        await expect(page.getByRole("button", { name: "Share adjustment", exact: true })).toBeEnabled();
      }
      await shot(detailCode);
      assert.equal(
        JSON.stringify(retail.document.document),
        original,
        "Viewing adjustment does not rewrite SI",
      );
      await page
        .getByRole("button", { name: method ? "View original invoice" : "Done", exact: true })
        .click();
      await expect(page.locator(".tf-amount-source-card")).toBeVisible();
    }
    await page.goto(
      base + "/sales?visit=" + wholesale.id + "&context=correction",
    );
    await expect(page.locator(".sales-v2-wholesale-record")).toBeVisible();
    const inlineCorrection = page.locator("a.tf-amount-source-inline");
    await expect(inlineCorrection).toHaveText("Correct amount ›");
    const inlineGeometry = await inlineCorrection.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const box = element.getBoundingClientRect();
      return {
        lines: range.getClientRects().length,
        width: box.width,
        height: box.height,
        fits: element.scrollWidth <= element.clientWidth,
      };
    });
    assert.equal(
      inlineGeometry.lines,
      1,
      "A13 approved correction action stays on one text line",
    );
    assert(
      inlineGeometry.width >= 84 &&
        inlineGeometry.height >= 44 &&
        inlineGeometry.fits,
      "Native label has its full existing44px hit target and no clipping",
    );
    await shot("A13");
    await editor(wholesale);
    await shot("A14");
    await review();
    await shot("A15");
    await captureEligibleReview("A15");
    await confirm();
    await expect(page.locator(".sales-v2-wholesale-record")).toContainText(
      "₹19,900",
    );
    await shot("A16");
    await page
      .locator(".sales-v2-service-record-items")
      .getByRole("link", { name: "Adjustment ›", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Amount adjustment", exact: true }),
    ).toBeVisible();
    const outstanding = page.locator(".invoice-receipt-body article dl > div").filter({has:page.getByText("Outstanding", {exact:true})});
    await expect(outstanding).toHaveText("Outstanding₹19,900");
    await shot("A26");
    retail = seed(false);
    canCorrect = false;
    await editor(retail);
    await page
      .getByRole("button", { name: "Confirm correction", exact: true })
      .click();
    await shot("A18");
    assert.equal(
      await page
        .getByRole("dialog")
        .evaluate((el) => el.getBoundingClientRect().height),
      261,
    );
    canCorrect = true;
    await page
      .getByRole("button", { name: "Back to invoice", exact: true })
      .click();
    retail = seed(false);
    await clearDraft(retail);
    const correctionKey =
      "threadflo:sales-correction:v1:demo-palki-2026:u-owner:" + retail.id;
    readDenied = true;
    const beforeDeniedPosts = posts.length;
    await page.goto(base + "/sales/corrections?visit=" + retail.id);
    await expect(page.locator('[data-figma-node="2548:14072"]')).toBeVisible();
    await shot("T28");
    assert.equal(
      await page
        .getByRole("button", { name: "Back to invoices", exact: true })
        .evaluate((el) => el.getBoundingClientRect().height),
      46,
    );
    await page
      .getByRole("button", { name: "Back to invoices", exact: true })
      .click();
    await expect(page).toHaveURL(/\/sales\/history$/);
    assert.equal(
      posts.length,
      beforeDeniedPosts,
      "Permission state does not submit an approval or correction",
    );
    await page.evaluate(
      (key) => localStorage.setItem(key, "{corrupt"),
      correctionKey,
    );
    await page.goto(base + "/sales/corrections?visit=" + retail.id);
    await expect(
      page
        .locator('.tf-amount-warning[role="alert"]')
        .filter({ hasText: "retained correction could not be verified" }),
    ).toBeVisible();
    await expect(page.locator('[data-figma-node="2548:14072"]')).toHaveCount(0);
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), correctionKey),
      "{corrupt",
    );
    await shot("read-denied-corrupt-evidence-retained");
    readDenied = false;
    await editor(retail);
    firstCommitDenied = true;
    const beforeDeniedCommits = commits;
    await review();
    await confirm();
    await expect(page.locator('[data-figma-node="2548:14072"]')).toBeVisible();
    await shot("first-denial-no-adjustment-recorded");
    assert.equal(commits, beforeDeniedCommits);
    assert.equal(
      await page.evaluate(
        (key) => JSON.parse(localStorage.getItem(key)).pending,
        correctionKey,
      ),
      null,
    );
    firstCommitDenied = false;
    retail = seed(false);
    await editor(retail);
    const priceInput = page.getByLabel("Corrected unit price", { exact: true });
    await priceInput.fill("1,000.50");
    await priceInput.blur();
    await expect(priceInput).toHaveValue("1,000.50");
    await priceInput.focus();
    await expect(priceInput).toHaveValue("1,000.50");
    await priceInput.fill("1000.");
    await expect(priceInput).toHaveValue("1000.");
    await priceInput.fill("1000.5");
    await expect(priceInput).toHaveValue("1000.5");
    await priceInput.fill("1,2");
    await expect(
      page.getByRole("button", { name: "Confirm correction", exact: true }),
    ).toBeDisabled();
    await shot("invalid-grouping-not-reinterpreted");
    await priceInput.fill("1000");
    await settle("Refund now");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Cash/ })
      .click();
    await expect(page.getByLabel("Refund payment reference")).toHaveValue("");
    await review();
    await confirm();
    await expect(page.locator(".tf-amount-source-card")).toContainText("Cash");
    assert.equal(
      posts.filter((row) => row.action === "commit").at(-1).request
        .paymentReference,
      "",
    );
    await shot("actual-cash-without-external-reference");
    retail = seed(false);
    await clearDraft(retail);
    retail.document.document.lines = [];
    retail.lines = [];
    await go(retail);
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "no recorded items to correct" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Confirm correction", exact: true }),
    ).toBeDisabled();
    await shot("empty-source-items");
    retail = seed(false);
    malformedFinance = true;
    await go(retail);
    await expect(
      page.locator('.tf-amount-warning[role="alert"]'),
    ).toContainText("could not be verified");
    await shot("malformed-finance-fails-closed");
    malformedFinance = false;
    await go(retail, "&adjustment=" + id(19999));
    await expect(
      page.locator('.tf-amount-scroll>p[role="alert"]'),
    ).toContainText("could not be found");
    await expect(
      page.getByRole("button", { name: "Confirm correction", exact: true }),
    ).toHaveCount(0);
    await shot("unavailable-adjustment-not-editable");
    readFailure = true;
    await go(retail);
    await expect(
      page.locator('.tf-amount-warning[role="alert"]'),
    ).toContainText("Fictional original source unavailable");
    await shot("source-unavailable");
    readFailure = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(
      page.getByLabel("Corrected unit price", { exact: true }),
    ).toBeVisible();
    readDelay = 1500;
    const navigation = page.goto(
      base + "/sales/corrections?visit=" + wholesale.id,
    );
    await expect(
      page.getByRole("status").filter({ hasText: "Opening issued invoice" }),
    ).toBeVisible();
    await shot("source-loading");
    await navigation;
    readDelay = 0;
    await expect(
      page.getByLabel("Corrected unit price", { exact: true }),
    ).toBeVisible();
    retail = seed(false);
    await editor(retail);
    previewFailure = true;
    await page
      .getByRole("button", { name: "Confirm correction", exact: true })
      .click();
    await expect(
      page.locator('.tf-amount-warning[role="alert"]'),
    ).toContainText("Fictional preview unavailable");
    await shot("preview-error");
    previewFailure = false;
    unknownThenDenied = true;
    await review();
    await confirm();
    await expect(
      page.getByRole("button", { name: "Check saved result", exact: true }),
    ).toBeVisible();
    const first = posts.filter((row) => row.action === "commit").at(-1),
      originalOperation = first.operation;
    await page
      .getByRole("button", { name: "Retry same operation", exact: true })
      .click();
    await expect(
      page.locator('.tf-amount-warning[role="alert"]'),
    ).toContainText("later permission denied");
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Check saved result", exact: true }),
    ).toBeVisible();
    await shot("uncertain-denied-reload");
    readDenied = true;
    const uncertainBytes = await page.evaluate(
      (key) => localStorage.getItem(key),
      correctionKey,
    );
    await page.reload();
    await expect(
      page
        .locator('.tf-amount-warning[role="alert"]')
        .filter({ hasText: "retained correction could not be verified" }),
    ).toBeVisible();
    await expect(page.locator('[data-figma-node="2548:14072"]')).toHaveCount(0);
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), correctionKey),
      uncertainBytes,
    );
    await shot("uncertain-then-source-denied-not-first-denial");
    readDenied = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Check saved result", exact: true }),
    ).toBeVisible();
    assert.equal(
      posts.filter(
        (row) => row.action === "commit" && row.operation === originalOperation,
      ).length,
      1,
    );
    deniedOperationRead = false;
    unknownThenDenied = false;
    await page
      .getByRole("button", { name: "Check saved result", exact: true })
      .click();
    await expect(page.locator(".tf-amount-source-card")).toBeVisible();
    assert.equal(
      posts.filter(
        (row) => row.action === "commit" && row.operation === originalOperation,
      ).length,
      1,
    );
    await clearDraft(retail);
    await page.evaluate(
      (key) => localStorage.setItem(key, "{corrupt"),
      "threadflo:sales-correction:v1:demo-palki-2026:u-owner:" + retail.id,
    );
    await go(retail);
    await expect(
      page.locator('.tf-amount-warning[role="alert"]'),
    ).toContainText("retained correction could not be verified");
    await expect(
      page.getByLabel("Corrected unit price", { exact: true }),
    ).toBeDisabled();
    await shot("corrupt-evidence-preserved");
    assert.equal(
      await page.evaluate(
        (key) => localStorage.getItem(key),
        "threadflo:sales-correction:v1:demo-palki-2026:u-owner:" + retail.id,
      ),
      "{corrupt",
    );
    retail = seed(false);
    await clearDraft(retail);
    retail.document.document.lines[0].name =
      "A deliberately long original invoice product name — with an unbroken reference ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    await page.setViewportSize({ width: 320, height: 600 });
    await editor(retail);
    await shot("long-source", "320");
    await review();
    await shot("long-review", "320");
    await cancel();
    await context.close();
    for (const code of Object.keys(nodes))
      assert(
        captures.some((row) => row.state === code),
        "Missing approved state capture " + code,
      );
    assert.deepEqual(errors, []);
    assert.deepEqual(consoleErrors, []);
    writeFileSync(
      out + "/results.json",
      JSON.stringify(
        {
          source:
            "Fictional HTTP / actual operational routes, not database persistence",
          browser: "Browser plugin not available; installed Playwright/Chrome",
          captures,
          measurements,
          commits,
          errors,
          consoleErrors,
          unresolved: [
            "Existing Invoice actions disclosure remains essential access but absent from A invoice frames",
            "Multiple original-line selector and explicit legal/payment attestations lack matching native frames",
            "Real source references/methods are used; no fabricated RF/SC number",
            "All-state screenshots do not certify full-system parity",
          ],
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS all34 approved correction-state route captures plus source/loading/error/recovery/corrupt/320px cases; explicit legal/actual refund facts, immutable source and original-operation recovery; no external requests. Supplemental native gaps remain documented.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
