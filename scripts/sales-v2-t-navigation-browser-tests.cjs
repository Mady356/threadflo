/* Seven exact Section7 states on operational routes. Browser plugin absent;
 * installed Playwright fallback. Fictional HTTP is not persistence acceptance. */
const { chromium, expect: pw } = require("@playwright/test"),
  expect = pw.configure({ timeout: 30000 }),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
const {
  id,
  entity,
  location,
  locations,
  initialStore,
} = require("./fixtures/design-fidelity.cjs");
const {
  original,
  accountPacket,
} = require("./fixtures/sales-store-credit.cjs");
const out = process.env.SALES_NAVIGATION_TEST_OUT || "/private/tmp/threadflo-sales-v2-qa/t-navigation",
  base = process.env.FINAL_TEST_BASE || "http://localhost:3198";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
fs.mkdirSync(out, { recursive: true });
const nodes = {
  T05: "2548:13347",
  T06: "2548:13371",
  T07: "2548:13420",
  T08: "2548:13433",
  T10: "2548:13486",
  T26: "2548:13959",
  T27: "2548:14028",
};
const customer = id(1501),
  cartId = id(1600),
  custodyId = id(1671),
  captures = [],
  errors = [],
  consoleErrors = [],
  expectedConsole = [],
  writes = [];
let diagnostic;
function line(n, qty, rate = 1050) {
  return {
    id: id(1800 + n),
    pid: initialStore.products[0].id,
    name: "Cotton kurta",
    code: "CK18",
    qty,
    rate,
    unit: "pcs",
    disc: 0,
  };
}
function visit(key, lines, name = "", saved = "2026-11-20T05:45:00Z") {
  return {
    id: key,
    revision: 1,
    status: "active",
    createdAt: saved,
    updatedAt: saved,
    document: {
      id: key,
      form: "si",
      h: {
        company_entity_id: entity,
        party: name ? customer : "",
        customer_name: name,
        mobile: "",
        date: "2026-11-23",
        godown: location,
        draft_state: "parked",
        tax_inclusive: true,
      },
      lines,
      conf: {},
      history: [],
    },
    context: { buyingFor: "", age: "", occasion: "", budget: "", note: "" },
    reactions: {},
    requests: [],
    filters: {
      query: "",
      category: "",
      occasion: "",
      liked: false,
      maxPrice: "",
    },
    view: "items",
    scroll: 0,
    payments: [],
    noPurchaseReason: "",
  };
}
const record = (v) => ({
  id: v.id,
  revision: v.revision,
  status: v.status,
  company_entity_id: entity,
  document: v,
  total: v.document.lines.reduce((s, l) => s + l.qty * l.rate, 0),
  paid: 0,
  returned: 0,
  updated_at: v.updatedAt,
  events: [],
});
const orderLine = (n, qty, rate, name = "Cotton kurta", kind = "ready") => ({
  id: id(1900 + n),
  kind,
  productId: initialStore.products[Math.min(n, 2)].id,
  name,
  code: "CK18",
  colour: kind === "custom" ? "Maroon" : "Navy",
  size: "M",
  quantity: qty,
  unit: "pcs",
  estimatedRate: rate,
  fulfilment: kind === "custom" ? "Make" : "Ready",
  instructions: kind === "custom" ? "Maroon full sleeves" : "",
  instructionVersion: 1,
  invoiced: 0,
  cancelled: 0,
});
let order = {
  id: id(1500),
  entity,
  reference: "SO-2048",
  revision: 1,
  status: "open",
  customer: { id: customer, name: "Aditi Sharma", phone: "0000001234" },
  neededBy: "2026-11-28",
  lines: [
    orderLine(0, 2, 1050),
    orderLine(1, 1, 630, "Kids shirt"),
    orderLine(2, 1, 1950, "Festive kurta"),
    orderLine(3, 1, 8000, "Custom lehenga", "custom"),
  ],
};
const baseOrder = structuredClone(order),
  meera = {
    ...structuredClone(order),
    id: id(1502),
    reference: "SO-2051",
    customer: { id: id(1503), name: "Meera Shah", phone: "" },
    lines: [orderLine(4, 1, 8000, "Custom lehenga", "custom")],
  },
  arjun = {
    ...structuredClone(order),
    id: id(1504),
    reference: "SO-2052",
    customer: { id: id(1505), name: "Arjun Textiles", phone: "" },
    lines: [orderLine(5, 24, 1050)],
  };
const service = {
  id: custodyId,
  orderId: custodyId,
  reference: "SO-2071",
  customer: "Meera Shah",
  garment: "blouse",
  stage: "with_karigar",
};
let source = original(),
  account = accountPacket(),
  readFailure = false,
  serviceFailure = false,
  serviceHold = null,
  serviceEmpty = false,
  serviceMalformed = false,
  servicePage = false,
  queryLog = [];
let visits = new Map([
  [cartId, record(visit(cartId, [line(0, 2)]))],
  [
    id(1701),
    record(visit(id(1701), [line(0, 2), line(1, 1, 630)], "Meera Textiles")),
  ],
  [id(1702), record(visit(id(1702), [line(0, 2)], "", "2026-11-19T05:02:00Z"))],
]);
visits.get(id(1702)).document.document.h.draft_name = "Walk-in · Sale 03";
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
    diagnostic = page;
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (["error", "warning"].includes(m.type()))
        (readFailure || serviceFailure ? expectedConsole : consoleErrors).push(
          m.text(),
        );
    });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        u = new URL(req.url());
      if (u.origin !== base) return route.abort();
      if (!u.pathname.startsWith("/api/")) return route.continue();
      const json = (body, status = 200) =>
        route.fulfill({ json: body, status });
      if (req.method() !== "GET")
        writes.push({ path: u.pathname, body: req.postDataJSON() });
      if (u.pathname === "/api/workspace/bootstrap")
        return json({
          user: { id: "u-owner", role: "owner" },
          business: initialStore.businessGroup,
          entities: initialStore.companyEntities,
          locations,
          activeEntityId: entity,
        });
      if (u.pathname === "/api/sales/fulfilment") {
        // The one Sales Order page reads the order through the fulfilment projection.
        const shown = order.id === u.searchParams.get("id") ? order : baseOrder;
        if (u.searchParams.get("view") === "progress")
          return json({ version: 1, snapshot: "b".repeat(32), order: shown, total: 0, quantity: 0, handed: 0, returned: 0, containsUnrelatedItems: false, next: null, invoices: [] });
        return json({
          version: 1, sourceProjectionVersion: 1, handoverCount: 0, order: shown, preference: "together", revision: 1,
          pieces: [], hasMore: false, reservations: [], invoices: [], advances: [], advanceUsage: [],
          overview: { version: 1, plans: [], reserved: 0, advanceReceived: 3000, impacts: [], workState: { unplanned: 1 } },
        });
      }
      if (u.pathname === "/api/sales/orders") {
        if (req.method() === "POST") {
          const b = req.postDataJSON();
          assert.equal(b.action, "save");
          assert.equal(b.order.customer.id, customer);
          assert.equal(
            b.order.lines.reduce((s, l) => s + l.quantity, 0),
            2,
          );
          order = { ...b.order, reference: "SO-2061", revision: 1 };
          return json({ order, operation: b.operation });
        }
        if (u.searchParams.has("id"))
          return json({
            order: order.id === u.searchParams.get("id") ? order : baseOrder,
            revisions: [],
            overview: {
              version: 1,
              plans: [],
              reserved: 0,
              advanceReceived: 3000,
              impacts: [],
              workState: { unplanned: 1 },
            },
          });
        queryLog.push(Object.fromEntries(u.searchParams));
        if (u.searchParams.get("services") === "1") {
          if (serviceHold) await serviceHold;
          if (serviceFailure)
            return json(
              { error: "Fictional customer custody unavailable" },
              503,
            );
          if (serviceMalformed)
            return json({
              version: 1,
              entity: id(999),
              items: [service],
              next: null,
            });
          const q = (u.searchParams.get("q") || "").toLowerCase(),
            offset = Number(u.searchParams.get("offset"));
          return json({
            version: 1,
            entity,
            items:
              serviceEmpty || (servicePage && !offset)
                ? []
                : !q ||
                    `${service.customer} ${service.reference}`
                      .toLowerCase()
                      .includes(q)
                  ? [service]
                  : [],
            next: servicePage && !offset ? 40 : null,
          });
        }
        return json({
          orders: [baseOrder, meera, arjun],
          summaries: Object.fromEntries(
            [baseOrder, meera, arjun].map((o, i) => [
              o.id,
              {
                ordered: i === 0 ? 5 : i === 1 ? 1 : 24,
                remaining: i === 0 ? 5 : i === 1 ? 1 : 24,
                quantities: { pcs: i === 0 ? 5 : i === 1 ? 1 : 24 },
                needsProduction: i === 0 ? 1 : i === 1 ? 1 : 0,
                needsPurchase: 0,
                readyToInvoice: i === 2,
                awaitingFulfilment: i !== 2,
              },
            ]),
          ),
          next: null,
        });
      }
      if (u.pathname === "/api/sales/visits") {
        if (req.method() === "GET") {
          const r =
            u.searchParams.get("id") === source.id
              ? source
              : visits.get(u.searchParams.get("id"));
          return json(r || { error: "Not found" }, r ? 200 : 404);
        }
        const b = req.postDataJSON();
        assert.equal(
          b.action,
          "save",
          "Navigation must not issue or move money",
        );
        const r = record(b.document);
        r.revision++;
        r.document.revision = r.revision;
        visits.set(r.id, r);
        return json(r);
      }
      if (u.pathname === "/api/sales/drafts")
        return json({
          drafts:
            u.searchParams.get("discarded") === "1"
              ? []
              : [visits.get(id(1701)), visits.get(id(1702))],
          count: u.searchParams.get("discarded") === "1" ? 0 : 2,
          next: null,
          retained: [],
        });
      if (u.pathname === "/api/sales/customers")
        return json({
          customers: u.searchParams.get("q")
            ? [
                { id: customer, name: "Aditi Sharma", phone: "0000001234" },
                { id: id(1601), name: "Aditi Sharma", phone: "0000008821" },
              ]
            : [],
          next: null,
        });
      if (u.pathname === "/api/sales/credit-history")
        return json(
          readFailure ? { error: "Fictional credit unavailable" } : account,
          readFailure ? 503 : 200,
        );
      if (u.pathname === "/api/sales/customer-profile")
        return json({
          customer: { id: id(980), name: "Aditi Sharma", phone: "0000001234" },
          visits: [],
          next: null,
        });
      if (u.pathname === "/api/workspace/party-account")
        return json({
          contact: {
            id: id(980),
            name: "Aditi Sharma",
            phone: "0000001234",
            type: "Retail",
          },
          summary: {
            balanceDue: 0,
            originalInvoiced: 2100,
            actualCollected: 2100,
            outstandingInvoices: 0,
            invoices: 1,
            legacyInvoices: 0,
            spendableCredit: 1050,
            returnCredit: 1050,
            refundRecorded: 0,
            refundDue: 0,
            amountCorrections: 0,
            unappliedAdvance: 0,
          },
          entries: [],
          next: null,
          sourceProjectionVersion: 1,
          linkedSourcesAvailable: true,
          collectionDocumentsAvailable: true,
          outstandingInvoice: null,
          focusInvoice: null,
        });
      if (u.pathname === "/api/sales/refunds")
        return json({
          version: 1,
          entity,
          visit: source.id,
          refunds: [],
          next: null,
        });
      if (u.pathname === "/api/sales/custody") {
        if (u.searchParams.get("id"))
          return json({
            version: 1,
            custody: {
              id: custodyId,
              business_id: "demo-palki-2026",
              company_entity_id: entity,
              order_id: custodyId,
              service_line_id: id(1672),
              customer_id: id(1673),
              location_id: location,
              garment: "blouse",
              instructions: "Shorten sleeves",
              quote: 450,
              stage: "with_karigar",
              revision: 2,
            },
            customer: { id: id(1673), name: "Meera Shah", phone: "0000008821" },
            reference: "SO-2071",
            events: [
              { id: id(1674), action: "intake", at: "2026-11-22T10:00:00Z" },
            ],
            invoice: null,
            referenceAssets: [],
          });
        return json({ items: [], next: null });
      }
      return json({});
    });
    async function shot(state, interaction) {
      await page.evaluate(async () => {
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
        await document.fonts.ready;
        await Promise.all(
          [...document.querySelectorAll(".tf-app img")].map((i) => i.decode()),
        );
      });
      await expect(page).toHaveTitle(/Threadflo/i);
      assert.equal(
        await page
          .locator("nextjs-portal [data-nextjs-dialog-overlay]")
          .count(),
        0,
      );
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      assert(await page.evaluate(() => document.fonts.check("13px Manrope")));
      if(state==='T05'||state==='T10'){
        assert.equal((await page.locator('.sales-v2-orders-footer .tf-button').boundingBox()).height,state==='T05'?48:46);
        assert.equal(await page.locator('.so-worklist > .tf-approved-context-search > button').evaluate(e=>getComputedStyle(e,'::before').height),'26px');
        assert.equal(await page.locator('.so-worklist').evaluate(e=>getComputedStyle(e).backgroundColor),state==='T05'?'rgb(255, 255, 255)':'rgb(249, 248, 250)');
      }
      const path = `${out}/${state}.png`;
      await page.screenshot({ path, animations: "disabled" });
      captures.push({
        state,
        node: nodes[state] || null,
        path,
        url: page.url(),
        interaction,
        viewport: page.viewportSize(),
        measurements: await page.locator(".tf-app").evaluate((e) =>
          Object.fromEntries(
            [
              ".tf-home-header",
              ".tf-task-header",
              ".so-order-row",
              ".sales-v2-order-service-entry",
              ".sales-v2-order-secondary",
              ".sales-v2-order-secondary > a:last-child",
              ".sales-v2-orders-footer",
              ".sales-v2-draft-row",
              ".tf-credit-account-footer",
              ".sales-v2-customer-sheet .tf-sheet",
            ].flatMap((s) => {
              const el = e.querySelector(s);
              if (!el) return [];
              const r = el.getBoundingClientRect(),
                c = getComputedStyle(el);
              return [
                [
                  s,
                  {
                    x: r.x,
                    y: r.y,
                    w: r.width,
                    h: r.height,
                    font: c.fontFamily,
                    size: c.fontSize,
                    weight: c.fontWeight,
                  },
                ],
              ];
            }),
          ),
        ),
      });
    }
    await page.goto(base + "/sales/orders");
    await expect(page.locator(".so-order-row")).toHaveCount(3);
    await shot("T05", "Three original orders appear under Open Sales Orders.");
    async function openRelatedSales() {
      await page.getByRole("button", {name:"Filter Sales Orders",exact:true}).click();
      await page.getByText("Sales views and actions", {exact:true}).click();
    }
    await openRelatedSales();
    await expect(page.getByRole("link", {name:"Customer alterations",exact:true})).toBeVisible();
    await page
      .getByRole("link", { name: "Customer alterations", exact: true })
      .click();
    await expect(
      page.getByText("1 blouse · Customer owned · With karigar", {
        exact: true,
      }),
    ).toBeVisible();
    await shot(
      "T10",
      "Open actual Customer alterations entry; exact custody identity and stage; no creation by reading.",
    );
    await page.locator(".so-order-row").click();
    await expect(
      page.getByRole("heading", { name: "With karigar", exact: true }),
    ).toBeVisible();
    assert.equal(new URL(page.url()).searchParams.get("id"), custodyId);
    await page.goto(base + "/sales/orders?view=alterations");
    await page
      .getByRole("link", { name: "New alteration service", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Alteration intake",
        exact: true,
      }),
    ).toBeVisible();
    assert.equal(
      writes.length,
      0,
      "Opening actual intake never commits demand/stock/money",
    );
    await page.goto(base + "/sales/orders?view=alterations");
    await page.getByRole("link", { name: /All Sales Orders/ }).click();
    await expect(page.locator(".so-order-row")).toHaveCount(3);
    await page.locator(".so-order-row").first().click();
    await expect(
      page.getByRole("link", { name: "Create Production Order", exact: true }),
    ).toBeVisible();
    await expect(
      page.locator(".sales-v2-fulfilment-line").filter({ hasText: "Custom lehenga" }).locator("small"),
    ).toHaveText("1 to make · not planned yet");
    await shot(
      "T06",
      "Open actual SO2048 from worklist; existing unplanned Make demand and correct Production source-order link.",
    );
    assert(
      (
        await page
          .getByRole("link", { name: "Create Production Order", exact: true })
          .getAttribute("href")
      ).includes("sourceOrder=" + baseOrder.id),
    );
    await page.goto(base + "/sales/orders");
    await openRelatedSales();
    await page.getByRole("link", { name: /Saved drafts/ }).click();
    await expect(
      page.getByText("2 saved drafts", { exact: true }),
    ).toBeVisible();
    await shot(
      "T07",
      "Open actual Saved drafts entry; two retained draft sources, real label/count/time/amount and independent rename/resume controls.",
    );
    // Rename is a heading action: turn it on, then choose the draft.
    await page.getByRole("button", { name: "Rename", exact: true }).click();
    await page
      .getByRole("button", { name: "Rename Meera Textiles", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Rename draft", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(writes.length, 0);
    const resume = page.getByRole("button", {
      name: "Open Meera Textiles",
      exact: true,
    });
    await resume.click();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("visit"))
      .toBe(id(1701));
    await page.goto(
      `${base}/more/customers/${id(980)}/account?entity=${entity}`,
    );
    await expect(
      page.getByRole("link", { name: "View sources ›", exact: true }),
    ).toBeVisible();
    readFailure = true;
    await page
      .getByRole("link", { name: "View sources ›", exact: true })
      .click();
    await expect(
      page.locator('.tf-customer-linked-account [role="alert"]'),
    ).toContainText("Store credit history is unavailable");
    assert(
      new URL(page.url()).pathname.endsWith("/account"),
      "Unavailable original source does not guess a link",
    );
    await shot(
      "account-source-unavailable",
      "Actual account View sources fetch fails; original account/source context retained, no guessed route or write.",
    );
    readFailure = false;
    await page
      .getByRole("link", { name: "View sources ›", exact: true })
      .click();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("view"))
      .toBe("source");
    await expect(page.locator(".tf-credit-account-summary strong")).toHaveText(
      "₹1,050",
    );
    await expect(
      page.getByRole("button", { name: "View source invoice", exact: true }),
    ).toBeEnabled();
    await shot(
      "T08",
      "Read exact original SC/SR source; use View source invoice without applying credit or creating money.",
    );
    await page
      .getByRole("button", { name: "View source invoice", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Invoice", exact: true }),
    ).toBeVisible();
    assert.equal(new URL(page.url()).searchParams.get("visit"), source.id);
    await page.goto(`${base}/sales/orders?new=1&fromVisit=${cartId}`);
    await expect(
      page.getByRole("heading", { name: "New Sales Order", exact: true }),
    ).toBeVisible();
    await page.getByLabel("Needed by", { exact: true }).fill("2026-11-28");
    await page
      .getByRole("button", { name: "Choose customer", exact: true })
      .click();
    await expect(page.locator(".sv-customer-results button")).toHaveCount(0);
    await page
      .getByLabel("Search by name or phone", { exact: true })
      .fill("Aditi");
    await expect(page.locator(".sv-customer-results button")).toHaveCount(2);
    await shot(
      "T26",
      "Search actual named customer; two phone-distinguished matches. One tap chooses the customer.",
    );
    await page.locator(".sv-customer-results button").first().click();
    await expect(page.locator(".so-customer")).toContainText("Aditi Sharma");
    await shot(
      "T27",
      "Commit selected customer to local SO draft; retain exact2ready pcs/₹2100; no SO/receipt/stock write before Save.",
    );
    await page
      .getByRole("button", { name: "Save Sales Order", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Sales Order", exact: true }),
    ).toBeVisible();
    assert.equal(
      writes.filter((w) => w.path === "/api/sales/orders").length,
      1,
    );
    // Supplemental scope/empty/error/paging states cannot masquerade as native data.
    serviceEmpty = true;
    await page.goto(base + "/sales/orders?view=alterations");
    await expect(
      page.getByText("No open customer alterations.", { exact: true }),
    ).toBeVisible();
    await shot(
      "alterations-empty",
      "No customer property is inferred from ordinary open orders.",
    );
    serviceEmpty = false;
    servicePage = true;
    await page.reload();
    await expect(
      page.getByText(
        "No customer alterations on this page. Continue to older orders.",
        { exact: true },
      ),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Load more orders", exact: true })
      .click();
    await expect(page.locator(".so-order-row")).toHaveCount(1);
    assert(queryLog.some((q) => q.services === "1" && q.offset === "40"));
    servicePage = false;
    await page
      .getByLabel("Search Sales Orders", { exact: true })
      .fill("SO-2071");
    await expect(page.locator(".so-order-row")).toHaveCount(1);
    await expect.poll(() => queryLog.at(-1).q).toBe("SO-2071");
    await page
      .getByLabel("Search Sales Orders", { exact: true })
      .fill("absent");
    await expect(
      page.getByText("No matching customer alterations.", { exact: true }),
    ).toBeVisible();
    await shot(
      "alterations-search-empty",
      "Exact server-side order query retained in service mode; no false source match.",
    );
    serviceFailure = true;
    await page.goto(base + "/sales/orders?view=alterations");
    await expect(page.locator('.so-worklist [role="alert"]')).toContainText(
      "Fictional customer custody unavailable",
    );
    await expect(page.locator(".so-order-row")).toHaveCount(0);
    await shot(
      "alterations-unavailable",
      "Unavailable is not empty; explicit Retry.",
    );
    serviceFailure = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(page.locator(".so-order-row")).toHaveCount(1);
    serviceMalformed = true;
    await page.reload();
    await expect(page.locator('.so-worklist [role="alert"]')).toContainText(
      "unavailable in this store",
    );
    await expect(page.locator(".so-order-row")).toHaveCount(0);
    await shot(
      "alterations-foreign-scope",
      "Foreign successful200 is rejected, not rendered as authorised custody.",
    );
    serviceMalformed = false;
    let release;
    serviceHold = new Promise((r) => (release = r));
    await page.goto(base + "/sales/orders?view=alterations");
    await expect(
      page.getByText("Loading Sales Orders…", { exact: true }),
    ).toBeVisible();
    await shot(
      "alterations-loading",
      "Bounded read stays visibly loading without invented rows.",
    );
    release();
    serviceHold = null;
    await expect(page.locator(".so-order-row")).toHaveCount(1);
    await page.goto(
      `${base}/sales/customer-account?entity=${entity}&customer=${id(980)}&from=${id(99999)}&view=source`,
    );
    await expect(
      page.getByRole("button", { name: "View source invoice", exact: true }),
    ).toBeDisabled();
    await shot(
      "credit-source-unverified",
      "A URL cannot invent a source invoice outside the genuine SC/SR page.",
    );
    await page.goto(
      `${base}/sales/customer-account?entity=${entity}&customer=${id(980)}&from=${source.id}`,
    );
    await expect(
      page.getByRole("button", { name: "Review next sale", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "View source invoice", exact: true }),
    ).toHaveCount(0);
    assert.deepEqual(errors, []);
    assert.deepEqual(consoleErrors, []);
    assert(
      writes.every(
        (w) =>
          (w.path === "/api/sales/orders" && w.body.action === "save") ||
          (w.path === "/api/sales/visits" && w.body.action === "save"),
      ),
      "No financial/inventory/service commands",
    );
    fs.writeFileSync(
      out + "/results.json",
      JSON.stringify(
        {
          scope:
            "Operational routes, fictional intercepted HTTP; not merchant/database acceptance",
          captures,
          errors,
          consoleErrors,
          expectedConsole,
          writes: writes.map((w) => ({ path: w.path, action: w.body.action })),
          queryLog,
        },
        null,
        2,
      ),
    );
    console.log(
      `PASS seven native T states +${captures.length - 7} supplemental captures; source scope, no automatic credit, one explicit SO save; no runtime errors.`,
    );
  } catch (e) {
    if (diagnostic) {
      await diagnostic
        .screenshot({ path: out + "/failed.png" })
        .catch(() => {});
      fs.writeFileSync(
        out + "/failed.json",
        JSON.stringify(
          {
            url: diagnostic.url(),
            body: await diagnostic.locator("body").innerText(),
            errors,
            consoleErrors,
            captures,
          },
          null,
          2,
        ),
      );
    }
    throw e;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
