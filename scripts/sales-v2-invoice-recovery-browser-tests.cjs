/* Exact T01/T02/T09/T19/T20/T21, fictional intercepted HTTP only.
 * Browser plugin absent: installed Playwright/Chrome fallback. Actual SQL/API
 * read-side proof is sales-v2-invoice-index-source-tests, not these mocks. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium, expect: baseExpect } = require("@playwright/test");
const { source } = require("./fixtures/sales-return-source.cjs");
const {
  id,
  entity,
  location,
  locations,
  initialStore,
} = require("./fixtures/design-fidelity.cjs");
const expect = baseExpect.configure({ timeout: 30000 });
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const navigationOnly = process.env.INVOICE_NAVIGATION_ONLY === "1";
const out = process.env.DESIGN_TEST_OUT || `/private/tmp/threadflo-sales-v2-qa/${navigationOnly ? "invoice-navigation" : "invoice-recovery"}`;
fs.mkdirSync(out, { recursive: true });
const store = structuredClone(initialStore);
store.businessGroup.name = "Example Studio";
store.companyEntities[0].name = "Example Studio";
store.companyEntities[0].gstin = "27AAACF1234A1Z3";
const op = id(36000),
  record = source(),
  visit = structuredClone(record.document);
visit.status = "active";
visit.revision = 1;
visit.payments = [{ id: id(36001), mode: "UPI", amount: 2100 }];
visit.document.h.draft_state = "active";
delete visit.document.h.issued_invoice_number;
Object.assign(visit.document.lines[0], {
  stockId: id(36002),
  stockRevision: 0,
  pieceColour: "Navy",
  pieceSize: "M",
});
const original = {
  id: record.id,
  eventId: op,
  revision: 1,
  action: "confirm",
  document: visit,
  payload: {},
};
const rawOriginal = JSON.stringify(original),
  key = `threadflo:sales:v3:demo-palki-2026:u-owner:${entity}:${record.id}:operation`;
const active = {
  ...structuredClone(record),
  status: "active",
  revision: 1,
  sale_id: null,
  invoice_number: null,
  paid: 0,
  document: visit,
  events: [],
  receipts: [],
};
record.events = [
  { id: op, kind: "confirm", payload: {}, created_at: "2026-11-14T10:00:00Z" },
];
record.document.payments = visit.payments;
const wholesale = source();
Object.assign(wholesale, {
  id: id(36010),
  invoice_number: "SI-2056",
  total: 32000,
  paid: 12000,
  adjusted: 100,
  balance_due: 19900,
});
wholesale.document.id = wholesale.id;
wholesale.document.document.id = wholesale.id;
Object.assign(wholesale.document.document.h, {
  sale_type: "Wholesale",
  customer_name: "Meera Textiles",
  date: "2026-11-20",
  issued_invoice_number: "SI-2056",
});
Object.assign(wholesale.document.document.lines[0], {
  id: id(36011),
  qty: 40,
  rate: 800,
});
const { saleTax } = require("tsx/cjs/api").require(
  "../lib/tax/sales.ts",
  __filename,
);
const wholesaleTax = saleTax(wholesale.document.document);
assert.deepEqual(wholesaleTax.issues, []);
wholesale.document.document.taxSnapshot = wholesaleTax.snapshot;
Object.assign(wholesale.lines[0], {
  id: id(36011),
  snapshot: wholesale.document.document.lines[0],
  quantity: 40,
  handed: 40,
  total: 32000,
});
wholesale.receipts[0].amount = 12000;
const rows = [
  {
    id: id(36010),
    invoice_number: "SI-2056",
    customer_name: "Meera Textiles",
    sale_type: "Wholesale",
    date: "2026-11-20",
    due_date: null,
    quantity: 40,
    total: 32000,
    paid: 12000,
    returned: 0,
    adjusted: 100,
    balance_due: 19900,
    payment_modes: "UPI",
    adjustment_reference: "ADJ-2056",
  },
  {
    id: record.id,
    invoice_number: "SI-1125",
    customer_name: "Aditi Sharma",
    sale_type: "Retail",
    date: "2026-11-14",
    due_date: null,
    quantity: 2,
    total: 2100,
    paid: 2100,
    returned: 0,
    adjusted: 0,
    balance_due: 0,
    payment_modes: "UPI",
    adjustment_reference: null,
  },
];
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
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
    const page = await context.newPage(),
      captures = [],
      errors = [],
      health = [],
      writes = [];
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    let readMode = "absent",
      postMode = "success",
      indexMode = "normal",
      indexDelay = 0,
      indexRows = rows,
      readDelay = 0,
      readCount = 0,
      commits = 0;
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (!["warning", "error"].includes(m.type())) return;
      const text = m.text(),
        url = m.location().url;
      health.push({
        text,
        url,
        level: m.type(),
        classification:
          url.startsWith(base + "/api/") &&
          /^Failed to load resource: (?:the server responded with a status of (?:403|404|503)\b|net::ERR_FAILED)/.test(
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
      if (url.pathname === "/fixture-invoice-reset")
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
            locations,
            activeEntityId: entity,
          },
        });
      if (url.pathname === "/api/sales/home") {
        assert.equal(url.searchParams.get("entity"), entity);
        assert.equal(url.searchParams.get("records"), "invoices");
        if (indexDelay)
          await new Promise((resolve) => setTimeout(resolve, indexDelay));
        if (indexMode === "error")
          return route.fulfill({
            status: 503,
            json: { error: "Fictional history unavailable" },
          });
        const filter = url.searchParams.get("filter"),
          q = (url.searchParams.get("q") || "").toLowerCase(),
          offset = Number(url.searchParams.get("cursor") || 0);
        const matching = indexRows.filter((r) =>
            JSON.stringify(r).toLowerCase().includes(q),
          ),
          selected = matching.filter(
            (r) =>
              filter === "All" ||
              (filter === "Outstanding"
                ? r.balance_due > 0
                : r.balance_due === 0),
          );
        const body = {
          version: 1,
          invoices: selected.slice(offset, offset + 20),
          total: selected.length,
          counts: {
            All: matching.length,
            Outstanding: matching.filter((r) => r.balance_due > 0).length,
            Paid: matching.filter((r) => r.balance_due === 0).length,
          },
          outstandingTotal: matching.reduce((n, r) => n + r.balance_due, 0),
          pageSize: 20,
          legacy: [],
          legacyTotal: 0,
        };
        if (indexMode === "malformed")
          body.invoices = [{ ...rows[0], total: null }];
        return route.fulfill({ json: body });
      }
      if (url.pathname === "/api/sales/visits") {
        if (
          request.method() === "GET" &&
          url.searchParams.get("id") === wholesale.id
        )
          return route.fulfill({ json: wholesale });
        assert.equal(
          url.searchParams.get("id") || request.postDataJSON()?.id,
          record.id,
        );
        if (request.method() === "GET") {
          readCount++;
          if (readDelay)
            await new Promise((resolve) => setTimeout(resolve, readDelay));
          if (readMode === "unavailable")
            return route.fulfill({
              status: 503,
              json: { error: "Fictional saved invoice lookup unavailable" },
            });
          if (readMode === "denied")
            return route.fulfill({
              status: 403,
              json: { error: "Fictional saved invoice permission denied" },
            });
          if (readMode === "foreign")
            return route.fulfill({
              json: { ...record, id: id(36999), company_entity_id: id(36998) },
            });
          if (readMode === "malformed")
            return route.fulfill({
              json: {
                ...record,
                events: [{ id: op, kind: "confirm" }],
                document: null,
              },
            });
          if (readMode === "newer-active") {
            const newer = structuredClone(active);
            newer.revision = 4;
            newer.document.revision = 4;
            newer.document.document.lines[0].rate = 2000;
            newer.document.payments[0].amount = 4000;
            newer.total = 4000;
            return route.fulfill({ json: newer });
          }
          return route.fulfill({
            json: readMode === "found" ? record : active,
          });
        }
        const raw = request.postData();
        writes.push(raw);
        assert.equal(
          raw,
          rawOriginal,
          "Retry submits exact retained serialized request, not a new document/event",
        );
        if (postMode === "denied")
          return route.fulfill({
            status: 403,
            json: { error: "Fictional later permission denial" },
          });
        if (postMode === "unknown")
          return route.fulfill({
            status: 503,
            json: { error: "Fictional confirmation interrupted" },
          });
        commits++;
        readMode = "found";
        return route.fulfill({ json: record });
      }
      if (url.pathname === "/api/sales/drafts")
        return route.fulfill({
          json: {
            count: 0,
            retained: [],
            drafts: [],
            next: null,
            hasDrafts: false,
          },
        });
      if (url.pathname === "/api/sales/credits")
        return route.fulfill({ json: { version: 1, credits: [] } });
      if (url.pathname === "/api/operational/query")
        return route.fulfill({ json: { data: [] } });
      if (url.pathname === "/api/sales/customers")
        return route.fulfill({ json: { customers: [], next: null } });
      return route.fulfill({ json: {} });
    });
    async function shot(name) {
      await page.evaluate(() => document.fonts.ready);
      if (await page.locator(".tf-invoice-safeguard").count()) {
        assert.notEqual(
          await page
            .locator(".tf-invoice-safeguard")
            .evaluate((n) => getComputedStyle(n).backgroundColor),
          "rgba(0, 0, 0, 0)",
          "Recovery task must obscure the inert checkout, not just cover its hit area",
        );
        await expect(page.locator(".tf-invoice-safeguard")).toBeInViewport();
        await expect(page.locator(".tf-invoice-safeguard").getByRole("heading", { name: "Check invoice status", exact: true })).toBeInViewport();
        await expect(
          page.locator(".tf-invoice-safeguard").getByRole("button", { name: "Check invoice status", exact: true }),
        ).toBeInViewport();
      }
      await page.addStyleTag({
        content:
          "*,*::before,*::after{animation-duration:0s!important;transition-duration:0s!important}",
      });
      const measure = await page.evaluate(() => ({
        width: innerWidth,
        overflow: document.documentElement.scrollWidth > innerWidth,
        headers: [...document.querySelectorAll(".tf-task-header h1")].map(
          (n) => ({
            size: getComputedStyle(n).fontSize,
            weight: getComputedStyle(n).fontWeight,
            font: getComputedStyle(n).fontFamily,
          }),
        ),
        rows: [...document.querySelectorAll(".sales-v2-index-row")].map((n) => {
          const b = n.getBoundingClientRect();
          return { x: b.x, y: b.y, w: b.width, h: b.height };
        }),
      }));
      assert.equal(measure.overflow, false);
      for (const h of measure.headers) {
        assert.equal(h.size, "18px");
        assert.equal(h.weight, "600");
        assert.match(h.font, /Manrope/);
      }
      await page.screenshot({ path: `${out}/${name}.png` });
      captures.push({ name, measure, path: `${out}/${name}.png`, node: ({N13:"2487:10499",N18:"2488:15675",N19:"2488:15704",N20:"2488:15733",N21:"2488:15762",I01:"2475:9096",I02:"2475:9134",I03:"2475:9172",I38:"2476:9715",I39:"2476:9753"})[name] || null });
      fs.writeFileSync(
        out + "/captures.json",
        JSON.stringify(captures, null, 2),
      );
      fs.writeFileSync(
        out + "/console-health.json",
        JSON.stringify(health, null, 2),
      );
      console.log("Captured", name);
    }
    async function resetPending(raw = rawOriginal, mode = "absent") {
      await page.goto(base + "/fixture-invoice-reset");
      await page.evaluate(
        ({ key, raw, visit }) => {
          for (const k of Object.keys(localStorage))
            if (
              k.startsWith("sales-invoice-index:") ||
              k.startsWith("threadflo:sales:v3:")
            )
              localStorage.removeItem(k);
          localStorage.setItem(key, raw);
          localStorage.setItem(
            key.replace(/:operation$/, ""),
            JSON.stringify(visit),
          );
        },
        { key, raw, visit },
      );
      readMode = mode;
      postMode = "success";
      await page.goto(`${base}/sales?visit=${record.id}&checkout=1`);
    }
    if (navigationOnly) {
      indexRows = rows.map(row => ({...row, adjusted:0, adjustment_reference:null, balance_due:row.id===wholesale.id?20000:0, due_date:row.id===wholesale.id?"2026-11-30":null}));
      wholesale.adjusted=0; wholesale.balance_due=20000;
      await page.goto(base + "/more");
      await page.getByRole("link",{name:/Sales invoices/}).click();
      await expect(page.getByText("Recent invoices",{exact:true})).toBeVisible();
      await expect(page.locator(".sales-v2-index-row")).toHaveCount(2);
      await shot("N13"); await shot("I01");
      assert.equal(await page.getByRole("button",{name:"Show outstanding"}).count(),0,"Founder decision: footer removed; the Outstanding filter remains");
      await page.getByRole("button",{name:"Outstanding",exact:true}).click();
      await expect(page.locator(".sales-v2-index-count")).toHaveText("Outstanding invoices");
      await expect(page.locator(".sales-v2-index-row")).toHaveCount(1);
      await shot("N18"); await shot("I02");
      await page.getByRole("button",{name:"Paid",exact:true}).click();
      await expect(page.locator(".sales-v2-index-count")).toHaveText("Paid invoices");
      await expect(page.locator(".sales-v2-index-row")).toContainText("Aditi Sharma");
      await shot("N19"); await shot("I03");
      await page.getByRole("button",{name:"All",exact:true}).click();
      await page.getByPlaceholder("Search invoice, customer or reference").fill("SI-2056");
      await expect(page.locator(".sales-v2-index-row")).toHaveCount(1);
      await expect(page.locator(".sales-v2-index-count")).toHaveText("1 matching invoice");
      const clear=page.getByRole("button",{name:"Clear search",exact:true});
      await expect(clear).toBeVisible();
      const hit=await clear.boundingBox(); assert.equal(hit.width,44); assert.equal(hit.height,44);
      await shot("N20"); await shot("I38");
      await clear.click();
      await expect(page.getByPlaceholder("Search invoice, customer or reference")).toHaveValue("");
      await expect(page.locator(".sales-v2-index-row")).toHaveCount(2);
      await page.getByPlaceholder("Search invoice, customer or reference").fill("SI-2056");
      await expect(page.locator(".sales-v2-index-row")).toHaveCount(1);
      await page.locator(".sales-v2-index-row").first().click();
      await expect(page).toHaveURL(new RegExp(`/sales/record-sale\\?visit=${wholesale.id}&view=record$`));
      await expect(page.getByRole("heading",{name:"Invoice record",exact:true})).toBeVisible();
      await expect(page.getByRole("button",{name:"Record payment",exact:true})).toBeEnabled();
      await page.getByRole("button",{name:/Sales invoice.*View issued document/}).click();
      await expect(page.getByRole("heading",{name:"Invoice",exact:true})).toBeVisible();
      await page.goto(base+"/sales/history");
      await page.getByPlaceholder("Search invoice, customer or reference").fill("SI-9999");
      await expect(page.locator(".sales-v2-index-count")).toHaveText("No matching invoices");
      await expect(page.locator(".sales-v2-index-row")).toHaveCount(0);
      await shot("N21"); await shot("I39");
      await page.getByRole("button",{name:"Clear search",exact:true}).click();
      await expect(page.locator(".sales-v2-index-row")).toHaveCount(2);
      await page.getByRole("link",{name:"Back",exact:true}).click();
      await expect(page).toHaveURL(base+"/more");
      assert.deepEqual(writes,[]); assert.deepEqual(errors,[]);
      assert.deepEqual(health.filter(row=>row.classification==="review-required"),[]);
      fs.writeFileSync(out+"/results.json",JSON.stringify({scope:"Actual More navigation and invoice-register React routes; fictional read-only HTTP, no persistence claim",captures,writes,errors,health,ownerDecision:"24 November: Open invoice primary; Clear search secondary. Section7 simple no-matching-invoices treatment supersedes N21/I39 bordered empty state."},null,2));
      console.log("PASS10 distinct native invoice-register captures through More; real filters/search/source navigation/secondary clear/Back, zero writes/runtime errors.");
      return;
    }
    await page.goto(base + "/sales/history");
    await expect(
      page.getByText("Recent invoices", { exact: true }),
    ).toBeVisible();
    indexDelay = 800;
    await page
      .getByPlaceholder("Search invoice, customer or reference")
      .fill("loading sentinel");
    await expect(page.locator(".sales-v2-index-count")).toHaveText(
      "Loading invoices…",
    );
    await shot("index-loading");
    await expect(page.locator(".sales-v2-index-count")).toHaveText(
      "No matching invoices",
    );
    indexDelay = 0;
    await page
      .getByRole("button", { name: "Clear search", exact: true })
      .click();
    await expect(
      page.getByText("Recent invoices", { exact: true }),
    ).toBeVisible();
    await expect(
      page.locator(".sales-v2-index-row").filter({ hasText: "SI-2056" }),
    ).toContainText("₹19,900 outstanding · ADJ-2056 applied");
    await shot("T01");
    assert.equal(writes.length, 0);
    await page
      .getByPlaceholder("Search invoice, customer or reference")
      .fill("Meera");
    await expect(
      page.getByText("1 matching invoice", { exact: true }),
    ).toBeVisible();
    await expect(page.locator(".sales-v2-index-row")).toHaveCount(1);
    await shot("T02");
    await page.locator(".sales-v2-index-row").first().click();
    await expect(page).toHaveURL(
      new RegExp(`/sales/record-sale\\?visit=${wholesale.id}$`),
    );
    await expect(
      page.getByText("SI-2056", { exact: true }).first(),
    ).toBeVisible();
    await shot("single-search-opens-actual-source");
    await page.goto(base + "/sales/history");
    await expect(
      page.getByText("Recent invoices", { exact: true }),
    ).toBeVisible();
    await page
      .getByPlaceholder("Search invoice, customer or reference")
      .fill("Unmatched invoice");
    await expect(
      page.getByText("No matching invoices", { exact: true }),
    ).toBeVisible();
    await expect(page.locator(".sales-v2-index-row")).toHaveCount(0);
    await expect(
      page.getByText("Try another invoice number, customer name or filter.", {
        exact: true,
      }),
    ).toBeVisible();
    await shot("T09");
    await page
      .getByRole("button", { name: "Clear search", exact: true })
      .click();
    await expect(
      page.getByPlaceholder("Search invoice, customer or reference"),
    ).toHaveValue("");
    await expect(
      page.getByText("Recent invoices", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Outstanding", exact: true })
      .click();
    await expect(
      page.getByText("Outstanding invoices", { exact: true }),
    ).toBeVisible();
    await shot("index-outstanding");
    await page.getByRole("button", { name: "Paid", exact: true }).click();
    await expect(page.locator(".sales-v2-index-count")).toHaveText(
      "Paid invoices",
    );
    await shot("index-paid");
    indexMode = "error";
    await page
      .getByPlaceholder("Search invoice, customer or reference")
      .fill("force error");
    await expect(page.locator(".sales-v2-index-feedback")).toContainText(
      "Fictional history unavailable",
    );
    await shot("index-error");
    indexMode = "normal";
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(page.locator(".sales-v2-index-feedback")).toHaveCount(0);
    indexMode = "malformed";
    await page.getByRole("button", { name: "All", exact: true }).click();
    await page
      .getByPlaceholder("Search invoice, customer or reference")
      .fill("");
    await expect(page.locator(".sales-v2-index-feedback")).toContainText(
      "invalid source",
    );
    await shot("index-malformed-source");
    indexMode = "normal";
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(page.locator(".sales-v2-index-row")).toHaveCount(2);
    indexRows = Array.from({ length: 25 }, (_, n) => ({
      ...rows[0],
      id: id(36100 + n),
      invoice_number: `SI-PAGE-${n}`,
      adjustment_reference: null,
    }));
    await page
      .getByPlaceholder("Search invoice, customer or reference")
      .fill("SI-PAGE");
    await expect(page.locator(".sales-v2-index-row")).toHaveCount(20);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.locator(".sales-v2-index-row")).toHaveCount(5);
    await shot("index-next-page");
    await page.getByRole("button", { name: "Previous", exact: true }).click();
    await expect(page.locator(".sales-v2-index-row")).toHaveCount(20);
    indexRows = [
      {
        ...rows[0],
        customer_name:
          "A deliberately long real customer name that wraps without hiding the actual amount or invoice reference",
      },
    ];
    await page
      .getByPlaceholder("Search invoice, customer or reference")
      .fill("");
    await expect(page.locator(".sales-v2-index-row")).toHaveCount(1);
    await page.setViewportSize({ width: 320, height: 844 });
    await shot("index-long-name-320");
    await page.setViewportSize({ width: 390, height: 844 });
    indexRows = rows;
    // A newer scoped server draft is not the already submitted request. The
    // original review must stay revision3/₹2,100, never remote revision4/₹4,000;
    // this display check must not replace or retry the immutable operation.
    const pendingThree = structuredClone(original);
    pendingThree.revision = 3;
    pendingThree.document.revision = 3;
    const rawThree = JSON.stringify(pendingThree), beforeMismatch = writes.length;
    await resetPending(rawThree, "newer-active");
    await expect(page.locator(".tf-invoice-safeguard header")).toContainText("₹2,100");
    await expect(page.locator(".tf-invoice-safeguard header")).not.toContainText("₹4,000");
    await page.getByRole("button", { name: "Check invoice status", exact: true }).click();
    await expect(page.locator(".sales-v2-checkout-footer small")).toHaveText("Original request verified · retry with same ID");
    await expect(page.locator(".sales-v2-checkout-footer > strong")).toContainText("₹2,100");
    await page.getByRole("button", { name: "Review invoice", exact: true }).click();
    await expect(page.getByRole("dialog")).toContainText("₹2,100");
    await expect(page.getByRole("dialog")).not.toContainText("₹4,000");
    assert.equal(await page.evaluate(k => localStorage.getItem(k), key), rawThree);
    assert.equal(writes.length, beforeMismatch, "Review of the retained request has no write or new event identity");
    await shot("pending-revision3-remote-revision4-original-review-retained");
    readMode = "absent";
    await resetPending();
    await expect(
      page.getByRole("status").filter({hasText:"Confirmation interrupted"}),
    ).toBeVisible();
    await shot("T19");
    assert.equal(
      await page.evaluate((k) => localStorage.getItem(k), key),
      rawOriginal,
    );
    assert.equal(writes.length, 0);
    readMode = "found";
    readDelay = 800;
    await page
      .getByRole("button", { name: "Check invoice status", exact: true })
      .click();
    await expect(
      page.getByText("Checking saved invoice…", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Check invoice status", exact: true }),
    ).toBeDisabled();
    await shot("invoice-check-loading");
    await expect(page.locator(".sales-v2-invoice-record")).toBeVisible();
    await expect(
      page.getByText("SI-1125", { exact: true }).first(),
    ).toBeVisible();
    await shot("T20");
    readDelay = 0;
    assert.equal(
      await page.evaluate((k) => localStorage.getItem(k), key),
      null,
    );
    assert.equal(writes.length, 0);
    await resetPending();
    readMode = "unavailable";
    const beforeReads = readCount;
    await page
      .getByRole("button", { name: "Check invoice status", exact: true })
      .click();
    await expect(
      page.locator(".tf-invoice-safeguard [role=alert]"),
    ).toContainText("lookup unavailable");
    await shot("invoice-check-unavailable");
    assert(readCount > beforeReads);
    assert.equal(writes.length, 0);
    assert.equal(
      await page.evaluate((k) => localStorage.getItem(k), key),
      rawOriginal,
    );
    for (const bad of ["foreign", "malformed"]) {
      readMode = bad;
      await page
        .getByRole("button", { name: "Check invoice status", exact: true })
        .click();
      await expect(
        page.locator(".tf-invoice-safeguard [role=alert]"),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Review invoice", exact: true }),
      ).toHaveCount(0);
      assert.equal(writes.length, 0);
      assert.equal(
        await page.evaluate((k) => localStorage.getItem(k), key),
        rawOriginal,
      );
      await shot(`invoice-${bad}-200-source-rejected`);
    }
    readMode = "absent";
    await page
      .getByRole("button", { name: "Check invoice status", exact: true })
      .click();
    await expect(page.locator(".sales-v2-checkout-footer small")).toHaveText(
      "Original request verified · retry with same ID",
    );
    await expect(
      page.getByRole("button", { name: "Review invoice", exact: true }),
    ).toBeEnabled();
    await expect(
      page
        .locator(".sales-v2-checkout")
        .getByRole("button", { name: "Change", exact: true })
        .first(),
    ).toBeDisabled();
    await shot("T21");
    // The second check may become unavailable before retry: never issue blindly.
    readMode = "unavailable";
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page
      .getByRole("button", { name: "Finalize invoice", exact: true })
      .click();
    await expect(page.locator(".tf-invoice-safeguard")).toBeVisible();
    assert.equal(writes.length, 0);
    await shot("retry-read-unavailable-no-post");
    readMode = "absent";
    await page
      .getByRole("button", { name: "Check invoice status", exact: true })
      .click();
    postMode = "denied";
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Finalize invoice", exact: true })
      .click();
    await expect(page.locator(".tf-invoice-safeguard")).toBeVisible();
    await expect.poll(() => writes.length).toBe(1);
    await expect(page.locator(".tf-invoice-safeguard [role=alert]")).toContainText("later permission denial");
    assert.equal(writes.length, 1);
    assert.equal(
      await page.evaluate((k) => localStorage.getItem(k), key),
      rawOriginal,
    );
    await shot("original-confirmation-later-403-retained");
    await page.reload();
    await expect(page.locator(".tf-invoice-safeguard")).toBeVisible();
    await page
      .getByRole("button", { name: "Check invoice status", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Review invoice", exact: true }),
    ).toBeEnabled();
    postMode = "success";
    await page
      .getByRole("button", { name: "Review invoice", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Finalize invoice", exact: true })
      .click();
    await expect(page.locator(".sales-v2-invoice-record")).toBeVisible();
    assert.equal(commits, 1);
    assert.equal(writes.length, 2);
    assert.equal(writes[0], writes[1]);
    assert.equal(
      await page.evaluate((k) => localStorage.getItem(k), key),
      null,
    );
    await shot("original-confirmation-recovered-once");
    await resetPending();
    await page.setViewportSize({ width: 320, height: 844 });
    await expect(page.locator(".tf-invoice-safeguard")).toBeVisible();
    await shot("invoice-uncertain-320");
    await page.setViewportSize({ width: 390, height: 500 });
    await shot("invoice-uncertain-short");
    await page.setViewportSize({ width: 390, height: 844 });
    const oldWrites = writes.length;
    await resetPending("{corrupt-original");
    await expect(
      page
        .getByText(/original operation identity could not be recovered/)
        .first(),
    ).toBeVisible();
    assert.equal(
      await page.evaluate((k) => localStorage.getItem(k), key),
      "{corrupt-original",
    );
    await expect(
      page.getByRole("button", { name: "Review invoice", exact: true }),
    ).toBeDisabled();
    await shot("corrupt-original-preserved");
    assert.equal(writes.length, oldWrites);
    fs.writeFileSync(out + "/captures.json", JSON.stringify(captures, null, 2));
    fs.writeFileSync(
      out + "/console-health.json",
      JSON.stringify(health, null, 2),
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(
      health.filter((x) => x.classification === "review-required"),
      [],
    );
    fs.writeFileSync(
      out + "/result.json",
      JSON.stringify(
        { captures: captures.length, commits, writes: writes.length, errors },
        null,
        2,
      ),
    );
    console.log(
      `PASS ${captures.length} invoice-list/recovery captures, exact original request retention and ${commits} fictional confirmation`,
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
