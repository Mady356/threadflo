/* Actual operational components with fictional HTTP fixtures. Native SQL and
 * real HTTP financial assertions are separate suites, not implied here. */
const { chromium, expect } = require("@playwright/test");
const { saleTax } = require("tsx/cjs/api").require(
  "../lib/tax/sales.ts",
  __filename,
);
const assert = require("node:assert/strict"),
  { mkdirSync, writeFileSync } = require("node:fs");
const {
  id,
  entity,
  location,
  initialStore,
  locations,
} = require("./fixtures/design-fidelity.cjs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = process.env.SALES_AFTERCARE_TEST_OUT || "/private/tmp/threadflo-sales-v2-qa/aftercare";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
mkdirSync(out, { recursive: true });
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const store = structuredClone(initialStore),
      customer = { id: id(980), name: "Meera Shah", phone: "0000006641" },
      product = store.products[0];
    store.companyEntities = store.companyEntities.map((e) => ({
      ...e,
      gstin: "27AAACF1234A1Z3",
    }));
    const order = {
      id: id(981),
      entity,
      reference: "SO-FIXTURE",
      revision: 1,
      status: "open",
      customer,
      neededBy: "",
      lines: [
        {
          id: id(982),
          kind: "custom",
          name: "Maroon lehenga",
          code: "REF-LH12",
          colour: "Maroon",
          quantity: 1,
          unit: "pcs",
          estimatedRate: 8000,
          fulfilment: "Source",
          instructions: "Maroon · full sleeves · floor length",
          instructionVersion: 1,
          invoiced: 0,
          cancelled: 0,
        },
      ],
    };
    let custody = {
      version: 1,
      custody: {
        id: id(983),
        order_id: id(983),
        business_id: store.businessGroup.id,
        company_entity_id: entity,
        service_line_id: id(988),
        customer_id: customer.id,
        location_id: location,
        garment: "Blue silk blouse",
        instructions: "Shorten sleeves",
        quote: 1200,
        stage: "received",
        revision: 1,
      },
      customer,
      reference: "SO-SERVICE-FIXTURE",
      events: [{ id: id(984), action: "intake", at: "2026-11-22T10:00:00Z" }],
      invoice: null,
    };
    const actual = {
      id: id(985),
      product_id: product.id,
      location_id: location,
      barcode: "EX-LH48-0001",
      quantity: 1,
      colour: "Maroon",
      revision: 0,
      name: "Maroon lehenga",
      code: "EX-LH48",
    };
    const service = {
      id: product.id,
      name: "Sleeve alteration",
      code: "SERVICE-F",
      unit: "service",
      profile: {
        id: id(986),
        effectiveFrom: "2025-09-22",
        status: "approved",
        hsn: "999799",
        description: "Fictional service",
        category: "service",
        form: "service",
        construction: "",
        fibre: "",
        rule: "fixed",
        rate: 18,
        treatment: "standard",
        source: "manual",
        reference: "Fictional review",
        evidence: "Test only",
      },
    };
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
      { store },
    );
    const page = await context.newPage(),
      errors = [],
      writes = [],
      visits = new Map();
    let pagedCandidates = false,
      failedCandidatePage = false;
    const candidateReads = [],
      lateActual = { ...actual, id: id(1300) };
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (request.method() !== "GET")
        writes.push({ path: url.pathname, body: request.postDataJSON() });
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
      if (url.pathname === "/api/sales/customers")
        return route.fulfill({ json: { customers: [customer], next: null } });
      if (url.pathname === "/api/sales/credits")
        return route.fulfill({ json: { version: 1, credits: [] } });
      if (url.pathname === "/api/sales/visits") {
        if (request.method() === "GET") {
          const v = visits.get(url.searchParams.get("id"));
          return route.fulfill({
            status: v ? 200 : 404,
            json: v || { error: "Not found" },
          });
        }
        const b = request.postDataJSON(),
          old = visits.get(b.id),
          record = {
            id: b.id,
            company_entity_id: entity,
            document: b.document,
            revision: (old?.revision || 0) + 1,
            status: "active",
            total: 0,
            paid: 0,
            returned: 0,
            events: [],
          };
        visits.set(b.id, record);
        return route.fulfill({ json: record });
      }
      if (url.pathname === "/api/sales/custody") {
        if (request.method() === "GET")
          return route.fulfill({
            json: url.searchParams.has("workers")
              ? { workers: [{ id: id(987), name: "Fictional tailor" }] }
              : url.searchParams.has("services")
                ? { version: 1, items: [service] }
                : url.searchParams.has("id")
                  ? custody
                  : { items: [custody.custody], next: null },
          });
        const b = request.postDataJSON(),
          action = b.request.action;
        if (action === "intake") {
          custody = {
            ...custody,
            custody: {
              id: b.id,
              order_id: b.id,
              business_id: store.businessGroup.id,
              company_entity_id: entity,
              service_line_id: b.request.serviceLineId,
              customer_id: b.request.customer,
              location_id: b.request.location,
              garment: b.request.garment,
              instructions: b.request.instructions,
              quote: b.request.quote,
              stage: "received",
              revision: 1,
            },
            referenceAssets: b.request.referenceAssets,
            events: [{ id: b.operation, action, at: new Date().toISOString() }],
            invoice: null,
          };
          return route.fulfill({ json: custody });
        }
        custody = {
          ...custody,
          custody: {
            ...custody.custody,
            stage:
              action === "issue"
                ? "with_karigar"
                : action === "receive"
                  ? "ready"
                  : "handed_over",
            revision: custody.custody.revision + 1,
          },
          events: [
            ...custody.events,
            { id: b.operation, action, at: new Date().toISOString() },
          ],
        };
        return route.fulfill({ json: custody });
      }
      if (
        url.pathname === "/api/sales/fulfilment" &&
        url.searchParams.get("unavailable") === "1"
      )
        return route.fulfill({
          json: { version: 1, pieces: [], hasMore: false, nextCursor: null },
        });
      if (
        url.pathname === "/api/sales/fulfilment" &&
        url.searchParams.has("candidates") &&
        pagedCandidates
      ) {
        const query = url.searchParams.get("query") || "",
          after = url.searchParams.get("after");
        candidateReads.push({ query, after });
        if (query)
          return route.fulfill({
            json: {
              version: 1,
              pieces: query === "EX-LH48" ? [lateActual] : [],
              hasMore: false,
              nextCursor: null,
            },
          });
        if (after) {
          if (!failedCandidatePage) {
            failedCandidatePage = true;
            return route.fulfill({
              status: 503,
              json: { error: "Fictional interrupted page. Retry." },
            });
          }
          return route.fulfill({
            json: {
              version: 1,
              pieces: [lateActual],
              hasMore: false,
              nextCursor: null,
            },
          });
        }
        return route.fulfill({
          json: {
            version: 1,
            pieces: Array.from({ length: 100 }, (_, i) => ({
              ...actual,
              id: id(1100 + i),
              code: `RECEIVED-${i}`,
              name: `Fictional received ${i}`,
            })),
            hasMore: true,
            nextCursor: id(1199),
          },
        });
      }
      if (url.pathname === "/api/sales/fulfilment")
        return route.fulfill({
          json: url.searchParams.has("candidates")
            ? { version: 1, pieces: [actual], hasMore: false }
            : {
                version: 1,
                order,
                preference: "together",
                revision: 0,
                pieces: [],
                reservations: [],
                invoices: [],
                advances: [],
                advanceUsage: [],
                hasMore: false,
                sourceMatches: [],
              },
        });
      return route.fulfill({ json: {} });
    });
    async function shot(name) {
      await page.evaluate(() => document.fonts.ready);
      await page
        .locator(".tf-app img")
        .evaluateAll((images) =>
          Promise.all(images.map((i) => i.decode().catch(() => undefined))),
        );
      await page.screenshot({
        path: `${out}/${name}.png`,
        animations: "disabled",
      });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    await page.goto(
      `${base}/sales/orders/fulfilment?id=${order.id}&entity=${entity}&view=source&line=${order.lines[0].id}`,
    );
    await expect(
      page.getByRole("button", { name: "Choose received item", exact: true }),
    ).toBeVisible();
    await shot("source-awaiting-item-390");
    await page
      .getByRole("button", { name: "Choose received item", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Choose an item", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: /EX-LH48 · Maroon lehenga/ })
      .click();
    await shot("source-received-picker-390");
    await page
      .getByRole("button", { name: "Use EX-LH48", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Confirm actual item", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("REF-LH12", { exact: true })).toBeVisible();
    await shot("source-reference-actual-390");
    assert.equal(
      writes.length,
      0,
      "Reference review alone never reserves or invoices",
    );
    pagedCandidates = true;
    await page.goto(
      `${base}/sales/orders/fulfilment?id=${order.id}&entity=${entity}&view=source&line=${order.lines[0].id}`,
    );
    await page
      .getByRole("button", { name: "Choose received item", exact: true })
      .click();
    await expect(page.locator(".sales-v2-source-option")).toHaveCount(100);
    await page
      .getByRole("button", { name: "Show more received items", exact: true })
      .click();
    await expect(
      page.locator(".sales-v2-source-match").getByRole("alert"),
    ).toContainText("Fictional interrupted page");
    await page
      .locator(".sales-v2-source-match")
      .getByRole("alert")
      .getByRole("button", { name: "Retry", exact: true })
      .click();
    await expect(page.locator(".sales-v2-source-option")).toHaveCount(101);
    await page
      .getByLabel("Search Item Master", { exact: true })
      .fill("EX-LH48");
    await expect(page.locator(".sales-v2-source-option")).toHaveCount(1);
    assert(
      candidateReads.some((r) => r.query === "EX-LH48" && !r.after),
      "Search is server-side across received stock, not the loaded page",
    );
    await shot("source-remote-search-390");
    await page
      .getByLabel("Search Item Master", { exact: true })
      .fill("nothing matched");
    await expect(
      page.getByText("No matching received items.", { exact: true }),
    ).toBeVisible();
    await shot("source-search-empty-390");
    assert.equal(
      writes.length,
      0,
      "Page retry and remote searches never reserve, invoice or create another operation",
    );
    await page.goto(`${base}/sales/services?id=${custody.custody.id}`);
    await expect(
      page.getByRole("heading", {
        name: "Received from customer",
        exact: true,
      }),
    ).toBeVisible();
    await shot("custody-received-390");
    await page
      .getByRole("button", { name: "Send to karigar", exact: true })
      .click();
    await page.getByLabel("Karigar", { exact: true }).selectOption(id(987));
    await page
      .getByRole("button", { name: "Confirm sent to karigar", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "With karigar", exact: true }),
    ).toBeVisible();
    await shot("custody-with-worker-390");
    await page
      .getByRole("button", { name: "Record work received", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Confirm work received", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Order details", exact: true }),
    ).toBeVisible();
    await shot("custody-work-ready-390");
    await page
      .getByRole("button", { name: "Service checkout", exact: true })
      .click();
    await page
      .getByLabel("Reviewed service", { exact: true })
      .selectOption(service.id);
    await page
      .getByRole("button", {
        name: "Continue to service checkout",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("heading", { name: "Service checkout", exact: true }),
    ).toBeVisible();
    await shot("service-checkout-no-receipt-390");
    await page.getByRole("button", { name: /Received via/ }).click();
    await page
      .getByLabel("Service amount received", { exact: true })
      .fill("1200");
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await expect(
      page.getByRole("button", { name: /Received via UPI ₹1,200/ }),
    ).toBeVisible();
    await shot("service-checkout-received-390");
    await page
      .getByRole("button", { name: "Review service invoice", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Review invoice", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Finalize invoice", exact: true }),
    ).toBeEnabled();
    const reviewBox = await page
      .getByRole("dialog", { name: "Review invoice", exact: true })
      .boundingBox();
    assert.equal(
      Math.round(reviewBox.height),
      page.viewportSize().height,
      "Service invoice review occupies the viewport",
    );
    assert.equal(
      await page.getByText("No money received", { exact: true }).count(),
      0,
    );
    await shot("service-review-390");
    await page.setViewportSize({ width: 320, height: 720 });
    await shot("service-review-320");
    await page.setViewportSize({ width: 390, height: 844 });
    await page
      .getByRole("dialog", { name: "Review invoice", exact: true })
      .getByRole("button", { name: "Back", exact: true }).last()
      .click();
    const visitId = new URL(page.url()).searchParams.get("visit");
    await expect
      .poll(() => visits.get(visitId)?.document.payments[0]?.amount)
      .toBe(1200);
    // Read fixture only: issuing/tax/receipt persistence is exercised separately
    // through native SQL and real HTTP, never asserted from a mocked POST.
    const saved = structuredClone(visits.get(visitId)),
      tax = saleTax(saved.document.document);
    assert.deepEqual(tax.issues, []);
    saved.status = "confirmed";
    saved.invoice_number = "SI-SERVICE-FIXTURE";
    saved.total = 1200;
    saved.paid = 1200;
    saved.balance_due = 0;
    saved.document.status = "confirmed";
    saved.document.document.taxSnapshot = tax.snapshot;
    saved.lines = saved.document.document.lines.map((line) => ({
      id: line.id,
      snapshot: line,
      quantity: 1,
      total: 1200,
      handed: 0,
      returned: 0,
      task_id: null,
    }));
    saved.receipts = [
      {
        id: id(998),
        mode: "UPI",
        amount: 1200,
        status: "received",
        created_at: "2026-11-23T12:00:00Z",
      },
    ];
    visits.set(visitId, saved);
    custody.invoice = { visitId, reference: saved.invoice_number };
    await page.goto(`${base}/sales?visit=${visitId}`);
    await expect(
      page.getByRole("region", { name: "Issued service invoice", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "SI-SERVICE-FIXTURE", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Received · UPI", { exact: true }),
    ).toBeVisible();
    assert.equal(
      await page.getByRole("navigation", { name: "Main navigation" }).count(),
      0,
      "Issued task does not show underlying tabs",
    );
    assert.equal(
      await page
        .getByRole("link", { name: /Return goods|Exchange item/ })
        .count(),
      0,
      "Customer garment never enters merchandise returns",
    );
    await shot("service-issued-390");
    const recordWrites = writes.length;
    await page.getByRole("button", { name: "Share", exact: true }).click();
    await expect(
      page.getByRole("dialog", { name: "Share invoice", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("dialog", { name: "Share invoice", exact: true })
      .getByRole("button", { name: "Close", exact: true })
      .click();
    assert.equal(
      writes.length,
      recordWrites,
      "Opening invoice/share never reissues or moves the garment",
    );
    await page.setViewportSize({ width: 320, height: 720 });
    await shot("service-issued-320");
    await page.setViewportSize({ width: 390, height: 844 });
    await page
      .getByRole("button", { name: "Record garment handover", exact: true })
      .click();
    const handover = page.getByRole("dialog", { name: "Record handover", exact: true });
    await expect(handover).toContainText("Customer-owned · work complete · 1 piece");
    assert.equal(
      custody.custody.stage,
      "ready",
      "Viewing the handover destination does not hand over",
    );
    await handover.getByRole("button", { name: "Confirm handover", exact: true }).click();
    await expect(
      page.getByRole("dialog", {name:"Order details",exact:true}).getByText("Handed over · complete",{exact:true}),
    ).toBeVisible();
    assert.equal(
      writes.filter(
        (w) =>
          w.path === "/api/sales/custody" &&
          w.body.request.action === "handover",
      ).length,
      1,
    );
    await page.goto(`${base}/sales/services?new=1`);
    await expect(
      page.getByRole("heading", { name: "Alteration intake", exact: true }),
    ).toBeVisible();
    await shot("custody-intake-empty-390");
    await page.getByRole("button", { name: /Choose customer/ }).click();
    await page.getByRole("button", { name: /Meera Shah/ }).click();
    await page
      .getByRole("button", { name: "Use this customer", exact: true })
      .click();
    await page
      .getByLabel("Garment", { exact: true })
      .fill("Blue silk blouse · 1 piece");
    await page.getByLabel("Work", { exact: true }).fill("Shorten sleeves");
    await page.getByLabel("Quoted service", { exact: true }).fill("1200");
    await page
      .getByRole("heading", { name: "Alteration intake", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Receive & save service", exact: true }),
    ).toBeEnabled();
    await expect(
      page.getByRole("button", { name: "Garment photo Add photo", exact: true }),
    ).toBeVisible();
    await shot("custody-intake-390");
    assert.equal(
      await page.getByRole("navigation", { name: "Main navigation" }).count(),
      0,
      "Native custody task never hides its action behind bottom tabs",
    );
    const receive = page.getByRole("button", {
      name: "Receive & save service",
      exact: true,
    });
    assert(
      await receive.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(
          document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
        );
      }),
      "Primary action is actually reachable, not covered by navigation",
    );
    await receive.click();
    await expect(
      page.getByRole("heading", {
        name: "Received from customer",
        exact: true,
      }),
    ).toBeVisible();
    assert.equal(
      writes.filter(
        (w) =>
          w.path === "/api/sales/custody" && w.body.request.action === "intake",
      ).length,
      1,
    );
    assert.deepEqual(errors, []);
    assert(
      writes
        .filter((w) => w.path === "/api/sales/visits")
        .every((w) => w.body.action === "save"),
      "Visual fixtures never commit a legal invoice",
    );
    writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          scope: "Actual UI with fictional HTTP fixtures, not DB E2E",
          errors,
          writes: writes.map((w) => ({
            path: w.path,
            action: w.body.action || w.body.request?.action,
          })),
          screenshots: 15,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS Source reference-to-actual review, customer custody physical transitions, service-only checkout actual money entry/review and 320px overflow. " +
        out,
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
