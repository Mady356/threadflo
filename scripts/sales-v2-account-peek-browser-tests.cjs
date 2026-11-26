/* Actual Sell -> account -> existing SI/RC/payment routes; fictional HTTP only.
 * No database/merchant writes. Local draft saves are the only accepted posts. */
const { chromium, expect: baseExpect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  f = require("./fixtures/design-fidelity.cjs");
const expect = baseExpect.configure({ timeout: 30000 }),
  base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = "/private/tmp/threadflo-sales-v2-qa/account-peek";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
fs.mkdirSync(out, { recursive: true });
const { id, entity, location } = f,
  customer = id(8900),
  sale = id(8902),
  invoice = id(8901),
  event = id(8903),
  now = "2026-11-20T10:00:00Z";
const active = {
  id: sale,
  revision: 1,
  status: "active",
  createdAt: now,
  updatedAt: now,
  operator: "Fictional operator",
  document: {
    id: sale,
    form: "si",
    h: {
      retail_workflow_version: 1,
      company_entity_id: entity,
      godown: location,
      from: location,
      party: customer,
      customer_name: "Meera Textiles",
      mobile: "987657788",
      date: "2026-11-20",
      sale_type: "Retail",
      tax_inclusive: true,
      draft_state: "active",
    },
    lines: [],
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
const collection = {
  event_id: event,
  reference: "RC-8198",
  accounting_date: "2026-11-20",
  amount: 12000,
  due_before: 32000,
  due_after: 20000,
  actual_received_total: 12000,
  created_at: now,
  snapshot: {
    invoice: "SI-2056",
    customer: "Meera Textiles",
    locationId: location,
    location: "Main Godown",
    methods: [
      { mode: "UPI", amount: 10000, reference: "" },
      { mode: "Bank transfer", amount: 2000, reference: "UTR" },
    ],
    verification: "staff_recorded",
    origin: "invoice_issue",
  },
};
const issuedDocument = {
    ...structuredClone(active),
    id: invoice,
    status: "confirmed",
    view: "bill",
    document: {
      ...structuredClone(active.document),
      id: invoice,
      h: {
        ...active.document.h,
        sale_type: "Wholesale",
        due_date: "2026-11-30",
        issued_invoice_number: "SI-2056",
      },
      lines: [
        {
          id: id(8910),
          pid: f.initialStore.products[0].id,
          name: "Cotton kurta",
          code: "CK18",
          qty: 40,
          rate: 800,
          unit: "pcs",
        },
      ],
    },
  },
  issued = {
    id: invoice,
    company_entity_id: entity,
    customer_id: customer,
    status: "confirmed",
    revision: 2,
    total: 32000,
    paid: 12000,
    returned: 0,
    balance_due: 20000,
    document: issuedDocument,
    created_at: now,
    updated_at: now,
    fulfilled: true,
    sale_id: id(8911),
    receipts: collection.snapshot.methods.map((p, n) => ({
      id: id(8912 + n),
      event_id: event,
      amount: p.amount,
      mode: p.mode,
      status: "staff_recorded",
      created_at: now,
    })),
    collections: [collection],
    collectionDocumentsAvailable: true,
    lines: [],
    events: [],
  };
const contact = {
  id: customer,
  name: "Meera Textiles",
  phone: "987657788",
  type: "Wholesale",
};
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
      { store: f.initialStore },
    );
    const page = await context.newPage(),
      errors = [],
      logs = [],
      captures = [],
      captureDetails = [],
      posts = [];
    page.setDefaultNavigationTimeout(120000);
    let due = 20000,
      mode = "ready";
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (["error", "warning"].includes(m.type())) logs.push(m.text());
    });
    const record = () => ({
      id: sale,
      company_entity_id: entity,
      customer_id: customer,
      status: "active",
      revision: active.revision,
      document: structuredClone(active),
      created_at: now,
      updated_at: active.updatedAt,
      total: 0,
      paid: 0,
      returned: 0,
      events: [],
      lines: [],
      receipts: [],
    });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        u = new URL(req.url());
      if (u.origin !== base) return route.abort();
      if (!u.pathname.startsWith("/api/")) return route.continue();
      if (u.pathname === "/api/workspace/bootstrap")
        return route.fulfill({
          json: {
            user: { id: "u-owner", role: "owner" },
            business: f.initialStore.businessGroup,
            entities: f.initialStore.companyEntities,
            locations: f.locations,
            activeEntityId: entity,
          },
        });
      if (u.pathname === "/api/sales/visits") {
        if (req.method() === "POST") {
          const body = req.postDataJSON();
          posts.push(body);
          assert.equal(
            body.action,
            "save",
            "Viewing account cannot issue, collect or return",
          );
          assert.equal(body.id, sale);
          Object.assign(active, body.document, {
            revision: active.revision + 1,
          });
          return route.fulfill({ json: record() });
        }
        return route.fulfill({
          json: u.searchParams.get("id") === invoice ? issued : record(),
        });
      }
      if (u.pathname === "/api/workspace/party-account") {
        if (mode === "error")
          return route.fulfill({
            status: 503,
            json: { error: "Balance source unavailable" },
          });
        if (mode === "loading") await new Promise((r) => setTimeout(r, 1200));
        const summary = u.searchParams.get("summary") === "1";
        return route.fulfill({
          json: {
            contact,
            summary: {
              balanceDue: due,
              originalInvoiced: 32000,
              actualCollected: 32000 - due,
              outstandingInvoices: due ? 1 : 0,
              invoices: 1,
            },
            entries: summary
              ? []
              : [
                  {
                    key: "invoice:" + invoice,
                    kind: "invoice",
                    source_id: invoice,
                    invoice_id: invoice,
                    reference: "SI-2056",
                    date: "2026-11-20",
                    amount: 32000,
                    mode: "",
                    balance: due,
                    status: "Issued",
                    invoiceSource: {
                      quantity: 40,
                      units: ["pcs"],
                      saleType: "Wholesale",
                    },
                  },
                  {
                    key: "receipt:" + event,
                    kind: "receipt",
                    source_id: id(8912),
                    invoice_id: invoice,
                    reference: "SI-2056",
                    date: "2026-11-20",
                    amount: 10000,
                    mode: "UPI",
                    balance: null,
                    status: "staff_recorded",
                    event_id: event,
                    collectionDocument: collection,
                  },
                ],
            next: null,
            outstandingInvoice: due
              ? { id: invoice, reference: "SI-2056" }
              : null,
            sourceProjectionVersion: 1,
          },
        });
      }
      if (u.pathname === "/api/sales/customer-profile")
        return route.fulfill({
          json: { customer: contact, purchases: [], orders: [], notes: [] },
        });
      if (u.pathname === "/api/sales/home")
        return route.fulfill({
          json: { visits: [], counts: { drafts: 0 }, total: 0, next: null },
        });
      if (u.pathname.includes("profiles"))
        return route.fulfill({ json: { profiles: [] } });
      if (u.pathname === "/api/sales/refunds")
        return route.fulfill({
          json: { payables: [], payments: [], next: null },
        });
      return route.fulfill({ json: {} });
    });
    async function shot(name) {
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          [...document.images]
            .filter((i) => i.getBoundingClientRect().width)
            .map((i) => i.decode()),
        );
      });
      await page.screenshot({
        path: out + "/" + name + ".png",
        animations: "disabled",
      });
      captures.push(name);
      const state = name.match(/^([A-Z]+\d{2})(?:-|$)/)?.[1];
      const frame = state
        ? JSON.parse(
            fs.readFileSync("docs/sales-v2/figma-registry.json", "utf8"),
          )
            .sections.flatMap((section) => section.frames)
            .find(
              (candidate) =>
                !candidate.reviewerOnly &&
                candidate.name.match(/·\s*([A-Z]+\d{2})\s*·/)?.[1] === state,
            )
        : null;
      captureDetails.push({
        name,
        ...(frame ? { state, node: frame.id } : {}),
        path: out + "/" + name + ".png",
        url: page.url(),
        viewport: page.viewportSize(),
      });
    }
    await page.goto(`${base}/sales?visit=${sale}`);
    await expect(page.locator(".tf-customer-account-peek")).toContainText(
      "₹20,000 outstanding",
    );
    assert.equal(
      Math.round(
        (await page.locator(".tf-customer-account-peek").boundingBox()).height,
      ),
      39,
    );
    await shot("N34-empty-sale-peek");
    const original = structuredClone(active.document.lines);
    await page
      .getByRole("button", { name: /₹20,000 outstanding View account/ })
      .click();
    await expect(page.locator(".tf-customer-linked-account")).toBeVisible();
    assert.equal(new URL(page.url()).searchParams.get("sale"), sale);
    assert.equal(new URL(page.url()).searchParams.get("entry"), "empty-sale");
    await page
      .getByRole("link", { name: "Continue selling", exact: true })
      .click();
    await expect(page.locator(".tf-customer-account-peek")).toBeVisible();
    assert.equal(new URL(page.url()).searchParams.get("visit"), sale);
    assert.deepEqual(active.document.lines, original);
    await shot("empty-account-return-same-sale");
    await page.goto(
      `${base}/more/customers/${customer}/account?entity=${entity}&sale=${sale}&entry=sale`,
    );
    await expect(page.locator(".tf-customer-account-summary")).toBeVisible();
    await page
      .getByRole("link", { name: /RC-8198 · Split collection/ })
      .click();
    await expect(
      page.getByRole("heading", { name: "Payment receipt", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "RC-8198", exact: true }),
    ).toBeVisible();
    await shot("actual-source-receipt-navigation");
    await page.goto(
      `${base}/more/customers/${customer}/account?entity=${entity}&sale=${sale}&entry=sale`,
    );
    await expect(page.locator(".tf-customer-account-summary")).toBeVisible();
    await page
      .getByRole("link", { name: "Record payment", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Record payment", exact: true }),
    ).toBeVisible();
    await shot("existing-payment-task");
    await page
      .getByRole("button", { name: "Back to customer account", exact: true })
      .click();
    await expect(page.locator(".tf-customer-linked-account")).toBeVisible();
    assert.equal(new URL(page.url()).searchParams.get("sale"), sale);
    assert.deepEqual(active.document.lines, original);
    await shot("payment-back-retains-account-sale");
    active.document.lines = [
      {
        id: id(8980),
        pid: f.initialStore.products[0].id,
        name: "Cotton kurta",
        code: "CK18",
        qty: 2,
        rate: 1050,
        unit: "pcs",
      },
    ];
    active.revision += 1;
    active.updatedAt = new Date().toISOString();
    await page.goto(`${base}/sales?visit=${sale}`);
    await expect(page.locator(".tf-customer-account-peek")).toContainText(
      "₹20,000 outstanding",
    );
    await shot("N03-current-cart-peek");
    const retainedCart = structuredClone(active.document.lines);
    await page
      .getByRole("button", { name: /₹20,000 outstanding View account/ })
      .click();
    await expect(page.locator(".tf-customer-linked-account")).toBeVisible();
    assert.equal(new URL(page.url()).searchParams.get("entry"), "sale");
    await page
      .getByRole("link", { name: "Back from customer account", exact: true })
      .click();
    await expect(page.locator(".tf-customer-account-peek")).toBeVisible();
    assert.deepEqual(active.document.lines, retainedCart);
    due = 12000;
    await page.reload();
    await expect(page.locator(".tf-customer-account-peek")).toContainText(
      "₹12,000 outstanding",
    );
    await shot("N05-reduced-due-cart-peek");
    mode = "loading";
    await page.reload();
    await expect(page.locator(".sv-customer")).toContainText("Meera Textiles");
    await expect(page.locator(".tf-customer-account-peek")).toHaveCount(0);
    await shot("peek-loading-no-inferred-balance");
    await expect(page.locator(".tf-customer-account-peek")).toContainText(
      "₹12,000 outstanding",
    );
    mode = "ready";
    due = 0;
    await page.goto(`${base}/sales?visit=${sale}`);
    await expect(page.locator(".sv-customer")).toContainText("Meera Textiles");
    await expect(page.locator(".tf-customer-account-peek")).toHaveCount(0);
    await shot("N07-paid-no-peek");
    mode = "error";
    await page.reload();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Customer balance unavailable" }),
    ).toBeVisible();
    await expect(page.locator(".tf-customer-account-peek")).toHaveCount(0);
    await shot("balance-error-no-false-zero");
    assert(posts.every((p) => p.action === "save"));
    assert.deepEqual(errors, []);
    const unexpected = logs.filter(
      (m) =>
        !/Failed to load resource: the server responded with a status of (403|503)/.test(
          m,
        ),
    );
    assert.deepEqual(unexpected, []);
    fs.writeFileSync(
      out + "/results.json",
      JSON.stringify(
        {
          captures,
          captureDetails,
          draftSaves: posts.length,
          financialCommands: 0,
          pageErrors: errors,
          unexpectedConsole: unexpected,
        },
        null,
        2,
      ),
    );
    console.log(
      `PASS contextual account${captures.length} captures: actualSell→nativepeek→read-onlyaccount→sameempty-sale; genuineRC opens source receipt; existingpayment Back restores exactaccount/sale context; paid hideschip; failedread neverzero; onlydraftsaves, no finance/stock command or page/unexpectedconsole errors.`,
    );
  } catch (error) {
    for (const c of browser.contexts())
      for (const p of c.pages()) {
        await p.screenshot({ path: out + "/failure.png" });
        console.error(await p.locator("body").innerText());
      }
    throw error;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
