/* Actual invoice route; fictional HTTP only. No real inventory, payments or
 * service calls. Browser plugin absent; installed Playwright/Chrome fallback. */
const { chromium, expect: pwExpect } = require("@playwright/test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { mkdirSync, writeFileSync } = require("node:fs");
const {
  id,
  entity,
  initialStore,
  locations,
} = require("./fixtures/design-fidelity.cjs");
const {
  source,
  returnDocument,
  ledger,
} = require("./fixtures/sales-return-source.cjs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const out = process.env.THREADFLO_RETURN_SOURCE_OUTPUT || "/private/tmp/threadflo-sales-v2-qa/minimal-returns/source";
mkdirSync(out, { recursive: true });
const expect = pwExpect.configure({ timeout: 30000 });
const nodes = {
  M01: "2515:10682",
  M07: "2515:10809",
  M08: "2515:10811",
  M24: "2519:11377",
  M25: "2519:11382",
  M26: "2519:11387",
  M27: "2519:11392",
  M28: "2519:11397",
  M29: "2519:11402",
};
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  const captures = [],
    measurements = {},
    errors = [],
    consoleErrors = [],
    expectedHttpErrors = [],
    writes = [];
  try {
    let record = source(),
      refunds = { next: null, payables: [], payments: [] },
      refundOlder = null,
      refundMode = "ok",
      refundResolvers = [],
      sourceMode = "ok",
      older = [];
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
      { store: initialStore },
    );
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        if (
          /Failed to load resource: the server responded with a status of 503/.test(
            msg.text(),
          )
        )
          expectedHttpErrors.push(msg.text());
        else consoleErrors.push(msg.text());
      }
    });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (req.method() !== "GET") {
        writes.push({ path: url.pathname, body: req.postData() });
        return route.fulfill({
          status: 400,
          json: { error: "Read-only source harness rejects mutations" },
        });
      }
      if (url.pathname === "/api/workspace/bootstrap")
        return route.fulfill({
          json: {
            user: { id: "u-owner", role: "owner" },
            business: initialStore.businessGroup,
            entities: initialStore.companyEntities,
            locations,
            activeEntityId: entity,
          },
        });
      if (url.pathname === "/api/sales/visits")
        return route.fulfill({ json: record });
      if (url.pathname === "/api/sales/refunds") {
        if (refundMode === "loading")
          await new Promise((resolve) => refundResolvers.push(resolve));
        if (refundMode === "error")
          return route.fulfill({
            status: 503,
            json: { error: "Fictional refund read unavailable" },
          });
        if (refundMode === "malformed")
          return route.fulfill({
            json: {
              ...refunds,
              payments: [
                {
                  ...refunds.payments[0],
                  documentReference: { invented: true },
                },
              ],
            },
          });
        return route.fulfill({
          json: Number(url.searchParams.get("offset"))
            ? refundOlder || { ...refunds, next: null }
            : refunds,
        });
      }
      if (url.pathname === "/api/sales/return-documents") {
        if (sourceMode === "error")
          return route.fulfill({
            status: 503,
            json: { error: "Fictional older source read unavailable" },
          });
        return route.fulfill({
          json: {
            available: true,
            documents:
              sourceMode === "cross-scope"
                ? older.map((row) => ({ ...row, visit_id: id(999) }))
                : older,
            next: null,
          },
        });
      }
      if (url.pathname === "/api/sales/orders")
        return route.fulfill({ json: { orders: [], next: null } });
      if (url.pathname === "/api/sales/credits")
        return route.fulfill({ json: { version: 1, credits: [] } });
      if (url.pathname === "/api/sales/customers")
        return route.fulfill({ json: { customers: [], next: null } });
      if (url.pathname === "/api/operational/query")
        return route.fulfill({ json: { rows: [], next: null } });
      return route.fulfill({ json: {} });
    });
    async function open() {
      await page.goto(base + "/sales?visit=" + record.id + "&context=return");
      await expect(
        page.getByRole("heading", { name: "Invoice", exact: true }),
      ).toBeVisible();
    }
    async function shot(state) {
      await page.evaluate(async () => {
        await document.fonts.ready;
        for (const animation of document.getAnimations())
          if (Number.isFinite(animation.effect?.getComputedTiming().endTime))
            animation.finish();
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
        path: out + "/" + state + ".png",
        animations: "disabled",
      });
      captures.push({
        state,
        node: nodes[state] || null,
        url: page.url(),
        viewport: page.viewportSize(),
      });
      measurements[state] = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth > innerWidth,
        cards: [...document.querySelectorAll(".tf-return-source-card")].map(
          (el) => ({
            rect: el.getBoundingClientRect().toJSON(),
            font: getComputedStyle(el).fontFamily,
            links: [...el.querySelectorAll("a")].map(a => a.getAttribute("href")),
            actions: el.querySelectorAll("button,input,select,textarea,form").length,
            expectedDocument: "/sales/return-documents/" + new URLSearchParams(location.search).get("visit") + "/" + el.dataset.returnEvent,
          }),
        ),
        entry: document
          .querySelector(".tf-amount-source-entry")
          ?.getBoundingClientRect()
          .toJSON(),
      }));
      assert(!measurements[state].overflow, state + " horizontal overflow");
      for (const card of measurements[state].cards) {
        assert.equal(card.actions, 0, "Issued returns remain read-only history");
        assert.deepEqual(card.links, [card.expectedDocument], "The only action opens this original return on this invoice");
        assert.match(card.font, /Manrope/);
      }
      console.log("Captured", state);
    }
    await open();
    await expect(
      page.getByRole("link", { name: "Return goods", exact: true }),
    ).toBeVisible();
    await shot("M01");
    assert.equal(measurements.M01.entry.height, 50);
    await page.getByRole("link", { name: "Return goods", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Items on invoice", exact: true }),
    ).toBeVisible();
    assert.equal(writes.length, 0);
    for (const held of [false, true]) {
      for (const [index, method] of [
        undefined,
        "Cash",
        "UPI",
        "Bank transfer",
      ].entries()) {
        record = source();
        const document = returnDocument(record, held);
        record.returned = 1050;
        record.lines[0].returned = 1;
        record.returnDocuments = [document];
        refunds = ledger(document, method);
        refundMode = "ok";
        await open();
        await expect(page.locator(".tf-return-source-card")).toHaveCount(1);
        await expect(
          page
            .getByRole("status")
            .filter({ hasText: "Opening recorded refund" }),
        ).toHaveCount(0);
        await expect(page.locator(".tf-return-source-card")).toContainText(
          method ? "Refund paid ₹1,050" : "₹1,050 refund due",
        );
        const state = index
          ? "M" + ((held ? 27 : 24) + index - 1)
          : held
            ? "M08"
            : "M07";
        await shot(state);
        assert.equal(
          measurements[state].cards[0].rect.height,
          method ? 94 : 78,
        );
        await expect(
          page.getByRole("link", { name: "Return goods", exact: true }),
        ).toHaveCount(0);
        await expect(page.locator(".sales-v2-service-record")).toHaveCount(0);
      }
    }
    record = source();
    const document = returnDocument(record);
    record.returned = 1050;
    record.returnDocuments = [document];
    refunds = ledger(document, "UPI");
    refundMode = "loading";
    await open();
    await expect(
      page.getByRole("status").filter({ hasText: "Opening recorded refund" }),
    ).toBeVisible();
    await shot("source-refund-loading");
    refundMode = "ok";
    refundResolvers.splice(0).forEach((resolve) => resolve());
    await expect(page.locator(".tf-return-source-card")).toContainText(
      "Refund paid",
    );
    refundMode = "error";
    await open();
    await expect(
      page.getByRole("button", { name: "Retry refund history" }),
    ).toBeVisible();
    await shot("source-refund-unavailable");
    await expect(page.locator(".tf-return-source-card")).not.toContainText(
      "RF-1125",
    );
    refundMode = "ok";
    await page.getByRole("button", { name: "Retry refund history" }).click();
    await expect(page.locator(".tf-return-source-card")).toContainText(
      "RF-1125",
    );
    refundMode = "malformed";
    await open();
    await expect(
      page.getByRole("button", { name: "Retry refund history" }),
    ).toBeVisible();
    await shot("source-refund-malformed");
    await expect(page.locator(".tf-return-source-card")).not.toContainText(
      "RF-1125",
    );
    refundMode = "ok";
    record = { ...source(), returned: 1050, returnDocuments: [null] };
    await open();
    await expect(
      page.locator('.tf-return-source-issue[role="alert"]'),
    ).toContainText("could not be verified");
    await expect(page.locator(".tf-return-source-card")).toHaveCount(0);
    await shot("source-malformed-document");
    record = { ...source(), returned: 1050, returnDocumentsAvailable: false };
    await open();
    await expect(
      page.locator('.tf-return-source-issue[role="alert"]'),
    ).toContainText("Earlier returns");
    await shot("source-legacy-unavailable");
    record = {
      ...source(),
      returned: 1050,
      returnDocuments: [document],
      returnDocumentsNext: 30,
    };
    older = [returnDocument(record, true, 1)];
    refunds = ledger(document, "Cash");
    sourceMode = "error";
    await open();
    await page
      .getByRole("button", { name: "Load older return documents" })
      .click();
    await expect(
      page.locator('.tf-return-source-issue[role="alert"]'),
    ).toContainText("Existing saved history is retained");
    await expect(page.locator(".tf-return-source-card")).toHaveCount(1);
    await shot("source-older-error-retained");
    sourceMode = "cross-scope";
    await page
      .getByRole("button", { name: "Load older return documents" })
      .click();
    await expect(page.locator(".tf-return-source-card")).toHaveCount(1);
    await expect(
      page.locator('.tf-return-source-issue[role="alert"]'),
    ).toContainText("could not be verified");
    await shot("source-cross-scope-page-rejected");
    sourceMode = "ok";
    await page
      .getByRole("button", { name: "Load older return documents" })
      .click();
    await expect(page.locator(".tf-return-source-card")).toHaveCount(2);
    await expect(
      page.getByRole("button", { name: "Load older return documents" }),
    ).toHaveCount(0);
    await shot("source-older-page");
    record = { ...source(), returned: 1050, returnDocuments: [document] };
    refunds = { ...ledger(document, "UPI"), payments: [], next: 30 };
    refundOlder = ledger(document, "UPI");
    await open();
    await expect(
      page.getByRole("button", { name: "Load older refund events" }),
    ).toBeVisible();
    await expect(page.locator(".tf-return-source-card")).not.toContainText(
      "RF-1125",
    );
    await page
      .getByRole("button", { name: "Load older refund events" })
      .click();
    await expect(page.locator(".tf-return-source-card")).toContainText(
      "RF-1125 · UPI",
    );
    await expect(
      page.getByRole("button", { name: "Load older refund events" }),
    ).toHaveCount(0);
    await shot("source-older-refund-page");
    refundOlder = null;
    refunds = {
      ...ledger(document, "Cash"),
      payments: ledger(document, "Cash").payments.map((row) => ({
        ...row,
        reference: "",
        documentReference: null,
      })),
    };
    await open();
    await expect(page.locator(".tf-return-source-card p")).toHaveText("Cash");
    await shot("source-paid-no-external-reference");
    record = {
      ...source(),
      returned: 1050,
      returnDocuments: [
        {
          ...document,
          snapshot: {
            ...document.snapshot,
            location:
              "Long immutable source location name retained without truncating its meaning",
            lines: [
              {
                ...document.snapshot.lines[0],
                name: "A genuinely long original product description from the issued invoice that must wrap without overlapping references",
              },
            ],
          },
        },
      ],
    };
    await page.setViewportSize({ width: 320, height: 600 });
    await open();
    await expect(page.locator(".tf-return-source-card")).toContainText(
      "genuinely long",
    );
    await shot("source-long-320");
    assert.equal(
      writes.length,
      0,
      "All source cards/navigation/paging/retry actions must remain read-only",
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(consoleErrors, []);
    const sharp = require("sharp");
    mkdirSync(out + "/comparisons", { recursive: true });
    for (const code of Object.keys(nodes))
      await sharp({
        create: { width: 796, height: 844, channels: 3, background: "#e5dee7" },
      })
        .composite([
          {
            // The checked-in historical pair is unscaled, with Figma on the left.
            input: await sharp(path.join(
              __dirname, "../docs/sales-v2/evidence/comparisons", code + "-native-app.png",
            )).extract({ left: 0, top: 0, width: 390, height: 844 }).png().toBuffer(),
            left: 0,
            top: 0,
          },
          { input: out + "/" + code + ".png", left: 406, top: 0 },
        ])
        .png()
        .toFile(out + "/comparisons/" + code + ".png");
    writeFileSync(
      out + "/results.json",
      JSON.stringify(
        {
          captures,
          measurements,
          errors,
          consoleErrors,
          expectedHttpErrors,
          writes,
          scope:
            "Fictional HTTP operational-route source-state regression; no merchant/native parity certification",
        },
        null,
        2,
      ),
    );
    console.log(
      JSON.stringify({
        status: "PASS",
        captures: captures.length,
        approved: captures.filter((c) => c.node).length,
        supplemental: captures.filter((c) => !c.node).length,
        errors,
        writes: writes.length,
      }),
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
