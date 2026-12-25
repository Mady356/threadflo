/* Current T22–25/T31–34 operational workflow. Fictional intercepted HTTP only;
 * no real stock, money, service, or hosted writes. */
const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  { chromium, expect: baseExpect } = require("@playwright/test");
const {
    id,
    entity,
    location,
    retail,
    initialStore,
    locations,
  } = require("./fixtures/design-fidelity.cjs"),
  { source } = require("./fixtures/sales-return-source.cjs");
const { saleTax } = require("tsx/cjs/api").require(
    "../lib/tax/sales.ts",
    __filename,
  ),
  { visitTotals } = require("tsx/cjs/api").require(
    "../lib/threadflo/sales-visit.ts",
    __filename,
  );
const expect = baseExpect.configure({ timeout: 30000 }),
  base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  retentionOnly = process.env.KEEP_DRAFT_RETENTION_ONLY === "1",
  out = process.env.DESIGN_TEST_OUT || `/private/tmp/threadflo-sales-v2-qa/${retentionOnly ? "checkout-draft-retention" : "checkout-recovery"}`;
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
fs.mkdirSync(out, { recursive: true });
const nodes = {
  C32: "2956:29088",
  C33: "2956:29118",
  T22: "2548:13796",
  T23: "2548:13822",
  T24: "2548:13848",
  T25: "2548:13874",
  T31: "2551:13740",
  T32: "2551:13797",
  T33: "2551:13882",
  T34: "2551:13942",
};
function active(n = 39000, missingTax = false) {
  const r = source();
  r.id = id(n);
  r.company_entity_id = entity;
  r.status = "active";
  r.revision = 1;
  r.sale_id = null;
  r.invoice_number = null;
  r.paid = 0;
  r.returned = 0;
  r.collections = [];
  r.receipts = [];
  r.events = [];
  r.document.id = r.id;
  r.document.revision = 1;
  r.document.status = "active";
  r.document.view = "items";
  r.document.document.id = r.id;
  Object.assign(r.document.document.h, {
    date: "2026-11-23",
    customer_name: "Aditi Sharma",
    mobile: "0000001234",
    sale_type: "Retail",
    supply_mode: missingTax ? "" : "pickup",
    seller_gstin: "27AAACF1234A1Z3",
  });
  delete r.document.document.h.issued_invoice_number;
  delete r.document.document.taxSnapshot;
  r.document.document.lines = [1, 2].map((v) => ({
    ...r.document.document.lines[0],
    id: id(n + v),
    qty: 1,
    stockId: id(n + 10 + v),
    stockBarcode: v === 1 ? "TF-A" : "TF-B",
    stockRevision: 0,
    pieceColour: "Navy",
    pieceSize: "M",
    requestedColour: "Navy",
    requestedSize: "M",
    pieceSerialized: true,
  }));
  r.document.payments = [{ id: id(n + 5), mode: "UPI", amount: 2100 }];
  r.lines = [];
  r.total = 2100;
  r.balance_due = 2100;
  return r;
}
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const store = structuredClone(initialStore);
    store.companyEntities[0].name = "Example Studio";
    store.companyEntities[0].gstin = "27AAACF1234A1Z3";
    store.locations.find((x) => x.id === retail).name = "North Store";
    const places = locations.map((p) => ({
      ...p,
      name: p.id === retail ? "North Store" : p.name,
    }));
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
      serviceWorkers: "block",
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
      captures = [],
      measurements = {},
      errors = [],
      health = [],
      posts = [];
    let record = active(),
      confirmMode = "stock",
      stockMode = "ok",
      pieceReads = 0,
      readDelay = 0,
      parkUnavailable = false,
      parkDelay = 0;
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (
        ["error", "warning"].includes(m.type()) &&
        !/Failed to load resource: the server responded with a status of (?:403|404|409|503)/.test(
          m.text(),
        )
      )
        health.push(m.text());
    });
    await context.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      if (url.pathname === "/fixture-checkout-reset")
        return route.fulfill({
          contentType: "text/html",
          body: "<!doctype html><title>Fictional reset</title>",
        });
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (url.pathname === "/api/workspace/bootstrap")
        return route.fulfill({
          json: {
            user: { id: "u-owner", role: "owner" },
            business: store.businessGroup,
            entities: store.companyEntities,
            locations: places,
            activeEntityId: entity,
          },
        });
      if (url.pathname === "/api/sales/visits") {
        if (req.method() === "GET")
          return url.searchParams.get("id") === record.id
            ? route.fulfill({ json: record })
            : route.fulfill({
                status: 404,
                json: { error: "New blank visit has not been saved." },
              });
        const body = req.postDataJSON();
        posts.push(body);
        assert.equal(body.id, record.id);
        if (
          parkUnavailable &&
          body.action === "save" &&
          body.document.document.h.draft_state === "parked"
        ) {
          if (parkDelay) await new Promise(resolve => setTimeout(resolve, parkDelay));
          return route.fulfill({
            status: 503,
            json: { error: "Fictional cloud save unavailable" },
          });
        }
        if (body.action === "confirm" && confirmMode !== "ok")
          return route.fulfill({
            status: confirmMode === "stock" ? 409 : 503,
            json: {
              error:
                confirmMode === "stock"
                  ? "stock changed"
                  : "Fictional issue interrupted",
            },
          });
        assert(["save", "confirm"].includes(body.action));
        record = {
          ...record,
          revision: record.revision + 1,
          document: structuredClone(body.document),
          updated_at: new Date().toISOString(),
          events: [...record.events, { id: body.eventId, kind: body.action }],
        };
        record.document.revision = record.revision;
        record.total = visitTotals(record.document).net;
        if (body.action === "confirm") {
          assert.equal(record.document.document.lines.length, 1);
          assert.equal(record.document.document.lines[0].stockBarcode, "TF-A");
          assert.equal(record.document.payments[0].amount, 1050);
          record.status = "confirmed";
          record.document.status = "confirmed";
          record.sale_id = id(39990);
          record.invoice_number = "SI-1132";
          record.document.document.h.issued_invoice_number = "SI-1132";
          record.document.document.taxSnapshot = saleTax(
            record.document.document,
          ).snapshot;
          record.paid = 1050;
          record.balance_due = 0;
          record.receipts = [
            {
              id: id(39991),
              event_id: body.eventId,
              mode: "UPI",
              amount: 1050,
              status: "staff_recorded",
              created_at: "2026-11-23T10:00:00Z",
            },
          ];
          record.lines = record.document.document.lines.map((l) => ({
            id: l.id,
            snapshot: l,
            quantity: Number(l.qty),
            handed: 0,
            returned: 0,
            total: 1050,
            task_id: null,
          }));
        }
        return route.fulfill({ json: record });
      }
      if (req.method() !== "GET")
        throw Error("Unexpected financial/service write: " + url.pathname);
      if (url.pathname === "/api/sales/pieces") {
        pieceReads++;
        assert.equal(url.searchParams.get("entity"), entity);
        assert.equal(
          url.searchParams.get("product"),
          record.document.document.lines[0].pid,
        );
        if (readDelay)
          await new Promise((resolve) => setTimeout(resolve, readDelay));
        if (stockMode === "unavailable" || stockMode === "denied")
          return route.fulfill({
            status: stockMode === "denied" ? 403 : 503,
            json: { error: "Current actual stock unavailable" },
          });
        const main = url.searchParams.get("location") === location,
          n = Number(record.id.slice(-12)),
          p = {
            id: id(n + 11),
            productId: record.document.document.lines[0].pid,
            barcode: "TF-A",
            quantity: 1,
            colour: "Navy",
            size: "M",
            revision: 0,
            unit: "pcs",
            serialized: true,
            retailPreset: 1050,
          };
        let pieces = main
          ? [p]
          : [
              { ...p, id: id(n + 20), barcode: "NORTH-A" },
              { ...p, id: id(n + 21), barcode: "NORTH-B" },
            ];
        if (main && stockMode === "empty") pieces = [];
        if (stockMode === "malformed") pieces = [null];
        if (stockMode === "foreign") pieces = [{ ...p, productId: id(999) }];
        if (stockMode === "duplicate") pieces = [p, p];
        return route.fulfill({ json: { pieces, hasMore: false } });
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
      if (url.pathname === "/api/sales/credits")
        return route.fulfill({ json: { version: 1, credits: [] } });
      if (url.pathname === "/api/sales/drafts")
        return route.fulfill({
          json: { drafts: [], retained: [], count: 0, next: null },
        });
      if (url.pathname === "/api/sales/refunds")
        return route.fulfill({
          json: { next: null, payables: [], payments: [] },
        });
      if (url.pathname === "/api/operational/query")
        return route.fulfill({ json: { rows: [] } });
      return route.fulfill({
        json: {
          version: 1,
          products: [],
          rows: [],
          items: [],
          profiles: [],
          orders: [],
          count: 0,
        },
      });
    });
    async function open(next) {
      await page.goto(base + "/fixture-checkout-reset");
      record = next;
      await page.evaluate(() => {
        for (const key of Object.keys(localStorage))
          if (key.startsWith("threadflo:sales:")) localStorage.removeItem(key);
      });
      await page.goto(base + "/sales?visit=" + record.id + "&checkout=1", {
        waitUntil: "domcontentloaded",
      });
      await expect(
        page.getByRole("heading", { name: "Checkout", exact: true }),
      ).toBeVisible({ timeout: 120000 });
    }
    async function shot(name) {
      await page.evaluate(async () => {
        await document.fonts.ready;
        for (let attempt = 0; attempt < 30; attempt++) {
          const images = [...document.images];
          await Promise.all(images.map((image) => image.decode()));
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
          const current = [...document.images];
          if (
            current.length === images.length &&
            current.every(
              (image, index) =>
                image === images[index] && image.complete && image.naturalWidth,
            )
          )
            return;
        }
        throw Error("Source image set did not stabilize and decode");
      });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      measurements[name] = await page.evaluate(() =>
        Object.fromEntries(
          [
            ".tf-checkout-recovery > .tf-task-header",
            ".tf-recovery-field",
            ".tf-checkout-recovery > footer",
            ".sales-v2-checkout-footer",
            ".tf-sheet",
            ".wf-review-card:nth-of-type(3) .wf-review-row > strong:first-child",
            ".wf-review-card:nth-of-type(3) .wf-review-row > strong:last-child",
            ".wf-review-card:nth-of-type(3) .wf-review-row:nth-child(2) > span",
            ".wf-review-card:nth-of-type(3)",
            ".wf-tax-callout",
            ".checkout-exception-task > footer > button:first-child",
            ".checkout-exception-task > footer > button:last-child",
          ].map((s) => {
            const e = document.querySelector(s),
              r = e?.getBoundingClientRect();
            return [
              s,
              r
                ? {
                    x: r.x,
                    y: r.y,
                    width: r.width,
                    height: r.height,
                    font: getComputedStyle(e).font,
                    fontWeight: getComputedStyle(e).fontWeight,
                    fontSize: getComputedStyle(e).fontSize,
                  }
                : null,
            ];
          }),
        ),
      );
      if (["C32", "C33"].includes(name)) {
        for (const selector of [
          ".checkout-exception-task > footer > button:first-child",
          ".checkout-exception-task > footer > button:last-child",
        ]) {
          assert.equal(measurements[name][selector].fontWeight, "500");
          assert.equal(measurements[name][selector].fontSize, "13px");
          assert.equal(measurements[name][selector].height, 48);
        }
      }
      if (["T25", "T32"].includes(name)) {
        const review = page.getByRole("dialog",{name:"Review invoice",exact:true});
        const amount = name === "T32" ? "₹1,050" : "₹2,100";
        for (const name of ["Items","Totals","Payment"])
          await expect(review.getByRole("heading",{name,exact:true})).toBeVisible();
        const row = text => review.locator(".tf-review-value").filter({has:page.getByText(text,{exact:true})});
        await expect(row("Total · GST inclusive")).toContainText(amount);
        await expect(row("Received · UPI")).toContainText(amount);
        await expect(row("Outstanding")).toContainText("₹0");
        const finalize = review.getByRole("button",{name:"Issue invoice",exact:true});
        await expect(finalize).toBeInViewport();
        assert.equal((await finalize.boundingBox()).height,48);
      }
      await page.screenshot({ path: `${out}/${name}.png` });
      captures.push({
        state: name,
        node: nodes[name] || null,
        path: `${out}/${name}.png`,
      });
      console.log("Captured " + name);
    }
    async function conflict(
      next = active(),
      captureInitial = false,
      expand = true,
    ) {
      confirmMode = "stock";
      await open(next);
      await page
        .getByRole("button", { name: "Review invoice", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Issue invoice", exact: true })
        .click();
      await expect(page.locator('[data-figma-node="2956:29088"]')).toBeVisible();
      if (captureInitial) {
        await expect(
          page.locator(".checkout-stock-affected"),
        ).toContainText("1 of 2 available at Main Godown");
        await shot("C32");
      }
      if (!expand) return;
      await page.getByText("Stock and draft options",{exact:true}).click();
      await page
        .getByRole("button", { name: "Change quantity / godown", exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "Stock changed", exact: true }),
      ).toBeVisible();
    }
    if (retentionOnly) {
      parkUnavailable = true;
      parkDelay = 1000;
      await open(active(39250, true));
      const before = structuredClone(record);
      await page
        .getByRole("button", { name: "Review invoice", exact: true })
        .click();
      await page.getByText("Tax and draft options",{exact:true}).click();
      await page
        .getByRole("button", { name: "Keep as draft", exact: true })
        .evaluate(button => { button.click(); button.click(); });
      await expect(page.getByRole("button", { name: "Keep as draft", exact: true })).toBeDisabled();
      await expect(page.getByRole("button", { name: "Review item tax details", exact: true })).toBeDisabled();
      await expect(page).toHaveURL(
        (url) =>
          url.pathname === "/sales" &&
          url.searchParams.get("visit") !== before.id &&
          !url.searchParams.has("checkout"),
      );
      const key = `threadflo:sales:v3:demo-palki-2026:u-owner:${entity}:${before.id}`;
      const retained = await page.evaluate(
        (key) => ({
          visit: JSON.parse(localStorage.getItem(key)),
          operation: localStorage.getItem(key + ":operation"),
        }),
        key,
      );
      assert.equal(retained.visit.document.h.draft_state, "parked");
      assert.deepEqual(
        retained.visit.document.lines,
        before.document.document.lines,
      );
      assert.deepEqual(retained.visit.payments, before.document.payments);
      assert.equal(JSON.parse(retained.operation).action, "save");
      assert.equal(
        JSON.parse(retained.operation).document.document.h.draft_state,
        "parked",
      );
      assert.equal(posts.filter(p => p.action === "save" && p.document.document.h.draft_state === "parked").length, 1, "Repeated Keep draft activation retains one original save");
      assert.equal(record.status, "active");
      assert.equal(record.sale_id, null);
      assert.equal(record.invoice_number, null);
      assert.equal(record.paid, 0);
      assert.deepEqual(record.receipts, []);
      assert.deepEqual(record.document.document.lines, before.document.document.lines);
      assert.deepEqual(record.document.payments, before.document.payments);
      assert(record.events.every(event => event.kind === "save"), "A preceding active-draft autosave ACK is permitted; no invoice/payment/stock event");
      assert([undefined,"active"].includes(record.document.document.h.draft_state), "Failed parked save is not called cloud-acknowledged; an original active draft may omit its optional state marker");
      await page.goto(base + "/sales/drafts");
      await expect(page.locator(".sales-v2-draft-row")).toHaveCount(1);
      await expect(page.locator(".sales-v2-draft-row .tf-directory-identity small")).toContainText(
        "On this device",
      );
      await shot("cloud-unavailable-draft-locally-recoverable");
      await page.getByRole("button", { name: /^Resume / }).click();
      await expect(page).toHaveURL(
        (url) => url.searchParams.get("visit") === before.id,
      );
      assert.equal(
        await page.evaluate(
          (key) => localStorage.getItem(key + ":operation"),
          key,
        ),
        retained.operation,
      );
      assert.equal(posts.filter((p) => p.action === "confirm").length, 0);
      await shot("resume-keeps-exact-original-save");
      parkUnavailable = false;
      await open(active(39270, true));
      await page
        .getByRole("button", { name: "Review invoice", exact: true })
        .click();
      const blockedId = record.id;
      await page.evaluate(() => {
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key.startsWith("threadflo:sales:v3:"))
            throw new DOMException(
              "Fictional retained storage unavailable",
              "QuotaExceededError",
            );
          return set.call(this, key, value);
        };
      });
      const count = posts.length;
      await page.getByText("Tax and draft options",{exact:true}).click();
      await page
        .getByRole("button", { name: "Keep as draft", exact: true })
        .click();
      await expect(
        page.locator('[data-figma-node="2956:29118"] [role="alert"]'),
      ).toHaveText(
        "This draft could not be retained. Keep this screen open and retry.",
      );
      assert.equal(new URL(page.url()).searchParams.get("visit"), blockedId);
      assert.equal(
        posts.length,
        count,
        "Storage failure sends no unretained request",
      );
      await shot("local-retention-failure-keeps-screen-open");
      assert.deepEqual(errors, []);
      assert.deepEqual(health, []);
      fs.writeFileSync(
        out + "/results.json",
        JSON.stringify(
          {
            captures,
            errors,
            health,
            posts,
            scope:
              "Fictional intercepted HTTP; exact local durability/blocked storage transitions",
          },
          null,
          2,
        ),
      );
      console.log(
        "PASS cloud-unavailable draft retained locally, exact original save/source/payments recoverable through Draft Sales, no invoice/payment/stock command; failed local retention blocks exit and is visible.",
      );
      return;
    }
    await conflict(active(), true);
    await expect(page.locator(".tf-recovery-field").nth(1)).toContainText(
      "1 · Main Godown",
    );
    await shot("T22");
    await page
      .getByRole("button", { name: "Review available pieces", exact: true })
      .click();
    await shot("T23");
    const here = page.getByRole("button", {
      name: /Main Godown.*1 piece · selected/,
    });
    await here.click();
    await expect(
      page.getByRole("button", { name: "Continue with 1 piece", exact: true }),
    ).toBeDisabled();
    await shot("original-piece-deselected-no-continuation");
    await page
      .getByRole("button", { name: /Main Godown.*not selected/ })
      .click();
    stockMode = "empty";
    await page
      .getByRole("button", { name: "Continue with 1 piece", exact: true })
      .click();
    await expect(page.locator(".tf-recovery-error")).toContainText(
      "Stock changed again",
    );
    assert.equal(record.document.document.lines.length, 2);
    assert.equal(record.document.payments[0].amount, 2100);
    await shot("fresh-check-changed-no-hidden-substitution");
    stockMode = "ok";
    await page
      .getByRole("button", { name: "Retry availability", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Continue with 1 piece", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "Continue with 1 piece", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Checkout", exact: true }),
    ).toBeVisible();
    const saved = await page.evaluate(
      ({ id, entity }) =>
        JSON.parse(
          localStorage.getItem(
            `threadflo:sales:v3:demo-palki-2026:u-owner:${entity}:${id}`,
          ),
        ),
      { id: record.id, entity },
    );
    assert.equal(saved.document.lines.length, 1);
    assert.equal(saved.payments[0].amount, 2100);
    await expect(
      page.getByRole("button", { name: "Review invoice", exact: true }),
    ).toBeDisabled();
    await shot("overpayment-retained-requires-explicit-money-review");
    await page
      .getByRole("button", { name: "Split payment or credit", exact: true })
      .click();
    await page
      .getByRole("spinbutton", { name: "Amount received 1", exact: true })
      .fill("1050");
    await page
      .getByRole("button", { name: "Split payment or credit", exact: true })
      .click();
    await shot("T31");
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await shot("T32");
    confirmMode = "ok";
    await page
      .getByRole("button", { name: "Issue invoice", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "SI-1132", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".sales-v2-service-record-source")).toContainText("Retail sale · 1 piece from Main Godown");
    await shot("T33");
    const missingAll = active(39090, true);
    missingAll.document.document.lines.forEach((line) => {
      delete line.tax_profile;
    });
    await open(missingAll);
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await expect(page.locator('[data-figma-node="2956:29118"]')).toBeVisible();
    await expect(
      page.getByText("HSN or GST information missing", { exact: true }),
    ).toBeVisible();
    await shot("C33");
    await page.getByText("Tax and draft options",{exact:true}).click();
    await page
      .getByRole("button", { name: "Review item tax details", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Tax details missing", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Review tax details", exact: true }),
    ).toBeEnabled();
    await open(active(39100, true));
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await expect(
      page.getByText("Reviewed HSN or SAC recorded", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("HSN or GST information missing", { exact: true }),
    ).toHaveCount(0);
    await page.getByText("Tax and draft options",{exact:true}).click();
    await page
      .getByRole("button", { name: "Review item tax details", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Tax details missing", exact: true }),
    ).toBeVisible();
    await shot("T24");
    await page
      .getByRole("button", { name: "Review tax details", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Save and review invoice",
        exact: true,
      }),
    ).toBeDisabled();
    await shot("unverified-tax-cannot-claim-ready");
    await page.getByRole("button", { name: /Item classification/ }).click();
    const taxDialog = page.getByRole("dialog", {
      name: "Tax details",
      exact: true,
    });
    await expect(taxDialog).toBeVisible();
    await taxDialog
      .getByRole("combobox", { name: /^Supply\b/ })
      .selectOption("pickup");
    await taxDialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(
      page.getByRole("button", {
        name: "Save and review invoice",
        exact: true,
      }),
    ).toBeEnabled();
    await shot("T34");
    await page
      .getByRole("button", { name: "Save and review invoice", exact: true })
      .click();
    await shot("T25");
    await open(active(39150, true));
    const beforeParkConfirm = posts.filter(
      (p) => p.action === "confirm",
    ).length;
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await page.getByText("Tax and draft options",{exact:true}).click();
    await page
      .getByRole("button", { name: "Keep as draft", exact: true })
      .click();
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/sales" &&
        !url.searchParams.has("checkout") &&
        Boolean(url.searchParams.get("visit")) &&
        url.searchParams.get("visit") !== record.id,
    );
    await expect(page.locator('[data-figma-node="2956:29118"]')).toHaveCount(0);
    assert.equal(record.status, "active");
    assert.equal(record.document.document.h.draft_state, "parked");
    assert.equal(record.document.document.lines.length, 2);
    assert.equal(record.document.payments[0].amount, 2100);
    assert.equal(
      posts.filter((p) => p.action === "confirm").length,
      beforeParkConfirm,
    );
    await shot("initial-tax-keep-draft-no-issue");
    confirmMode = "stock";
    await open(active(39170));
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Issue invoice", exact: true })
      .click();
    await expect(page.locator('[data-figma-node="2956:29088"]')).toBeVisible();
    const beforeStockPark = posts.filter((p) => p.action === "confirm").length;
    await page.getByText("Stock and draft options",{exact:true}).click();
    await page.getByRole("button", { name: "Keep draft", exact: true }).click();
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/sales" &&
        !url.searchParams.has("checkout") &&
        Boolean(url.searchParams.get("visit")) &&
        url.searchParams.get("visit") !== record.id,
    );
    await expect(page.locator('[data-figma-node="2956:29088"]')).toHaveCount(0);
    assert.equal(record.status, "active");
    assert.equal(record.document.document.h.draft_state, "parked");
    assert.equal(record.document.document.lines.length, 2);
    assert.equal(record.document.payments[0].amount, 2100);
    assert.equal(
      posts.filter((p) => p.action === "confirm").length,
      beforeStockPark,
    );
    await shot("initial-stock-keep-draft-no-reissue");
    readDelay = 2000;
    await conflict(active(39180), false, false);
    await expect(page.locator(".checkout-stock-affected")).toContainText(
      "Checking current stock",
    );
    await shot("initial-stock-loading-not-zero");
    readDelay = 0;
    await expect(page.locator(".checkout-stock-affected")).toContainText(
      "1 of 2 available at Main Godown",
    );
    stockMode = "unavailable";
    await conflict(active(39190), false, false);
    await expect(
      page.locator('.sales-v2-exception-scroll [role="alert"]'),
    ).toBeVisible();
    await expect(page.locator(".checkout-stock-affected")).toContainText(
      "Availability not confirmed",
    );
    await shot("initial-stock-unavailable-not-empty");
    stockMode = "ok";
    await page
      .getByRole("button", { name: "Retry availability", exact: true })
      .click();
    await expect(page.locator(".checkout-stock-affected")).toContainText(
      "1 of 2 available at Main Godown",
    );
    assert.equal(record.document.document.lines.length, 2);
    assert.equal(record.document.payments[0].amount, 2100);
    await page.getByText("Stock and draft options",{exact:true}).click();
    await page.getByRole("button", { name: /Other godown/ }).click();
    await expect(
      page.getByRole("combobox", { name: "Selling location", exact: true }),
    ).toBeVisible();
    assert.equal(
      record.document.document.h.godown,
      location,
      "Opening another location never silently changes the source",
    );
    assert.equal(record.document.document.lines.length, 2);
    await shot("initial-stock-other-godown-explicit-picker");
    stockMode = "empty";
    await conflict(active(39195), false, false);
    await expect(page.locator(".checkout-stock-affected")).toContainText(
      "0 of 2 available at Main Godown",
    );
    await page.getByText("Stock and draft options",{exact:true}).click();
    await expect(page.locator(".checkout-exception-task details")).toContainText(
      "2 short",
    );
    await shot("initial-stock-confirmed-empty");
    assert.equal(record.document.document.lines.length, 2);
    assert.equal(record.document.payments[0].amount, 2100);
    for (const [mode, name] of [
      ["malformed", "malformed-stock-no-false-zero"],
      ["foreign", "foreign-product-stock-rejected"],
      ["duplicate", "duplicate-stock-rejected"],
      ["unavailable", "stock-read-unavailable"],
      ["denied", "stock-read-denied"],
    ]) {
      stockMode = mode;
      await conflict(active(39200));
      await expect(page.locator(".tf-recovery-error")).toBeVisible();
      await shot(name);
      assert.equal(record.document.document.lines.length, 2);
      assert.equal(record.document.payments[0].amount, 2100);
    }
    stockMode = "empty";
    await conflict(active(39300));
    await page
      .getByRole("button", { name: "Review available pieces", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Continue with 0 pieces", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Choose exact stock", exact: true }),
    ).toBeVisible();
    await shot("no-original-stock-no-inferred-replacement");
    stockMode = "ok";
    readDelay = 2000;
    await conflict(active(39400));
    await expect(page.locator(".tf-recovery-field").nth(1)).toContainText(
      "Checking current stock",
    );
    await shot("stock-loading-not-zero");
    readDelay = 0;
    await expect(page.locator(".tf-recovery-field").nth(1)).toContainText(
      "1 · Main Godown",
    );
    confirmMode = "uncertain";
    await open(active(39500));
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Issue invoice", exact: true })
      .click();
    await expect(page.locator(".tf-invoice-safeguard")).toBeVisible();
    await expect(page.locator(".tf-checkout-recovery")).toHaveCount(0);
    const originalOp = await page.evaluate(
      ({ id, entity }) =>
        localStorage.getItem(
          `threadflo:sales:v3:demo-palki-2026:u-owner:${entity}:${id}:operation`,
        ),
      { id: record.id, entity },
    );
    assert(originalOp);
    await shot("unknown-issue-keeps-original-request-not-stock-editor");
    assert.deepEqual(errors, []);
    assert.deepEqual(health, []);
    assert(posts.every((p) => ["save", "confirm"].includes(p.action)));
    fs.writeFileSync(
      out + "/results.json",
      JSON.stringify(
        {
          captures,
          measurements,
          pageErrors: errors,
          consoleErrors: health,
          pieceReads,
          posts: posts.map((p) => ({
            action: p.action,
            id: p.id,
            eventId: p.eventId,
          })),
          scope:
            "Fictional operational workflow, not hosted/persistence certification",
        },
        null,
        2,
      ),
    );
    console.log(
      JSON.stringify({
        passed: captures.length,
        native: captures.filter((c) => c.node).length,
        confirmAttempts: posts.filter((p) => p.action === "confirm").length,
        pageErrors: errors,
      }),
    );
    await context.close();
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
