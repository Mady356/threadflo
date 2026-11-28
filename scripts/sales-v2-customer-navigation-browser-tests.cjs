/* Actual More/Customers/Sell identity routes; explicitly fictional HTTP.
 * Browser plugin not available; installed Chrome + Playwright fallback. */
const { chromium, expect: assertions } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  f = require("./fixtures/design-fidelity.cjs");
const expect = assertions.configure({ timeout: 120000 }),
  base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = "/private/tmp/threadflo-sales-v2-qa/customer-navigation";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
fs.mkdirSync(out, { recursive: true });
const customers = [
  {
    id: f.id(9600),
    name: "Meera Textiles",
    phone: "9999997788",
    code: "CUS-778",
    type: "Wholesale",
  },
  {
    id: f.id(9601),
    name: "Meera Shah",
    phone: "9999996641",
    code: "CUS-204",
    type: "Retail",
  },
  {id:f.id(9603),name:"Aditi Sharma",phone:"9999991234",code:"CUS-301",type:"Retail"},
];
const sale = f.id(9602),
  now = "2026-11-20T10:00:00Z";
let rows = [],
  mode = "ready",
  hold,
  visit;
const posts = [],
  captures = [],
  errors = [],
  logs = [];
function resetVisit(withItems = false) {
  visit = {
    id: sale,
    revision: 1,
    status: "active",
    createdAt: now,
    updatedAt: now,
    document: {
      id: sale,
      form: "si",
      h: {
        company_entity_id: f.entity,
        godown: f.location,
        from: f.location,
        date: "2026-11-20",
        sale_type: "Retail",
        retail_workflow_version: 1,
        draft_state: "active",
        party: "",
        customer_name: "",
      },
      lines: withItems
        ? [
            {
              id: f.id(9610),
              pid: f.products[0].id,
              itemMasterId: f.products[0].item_master_id,
              name: "Cotton kurta",
              code: "CK18",
              qty: 2,
              unit: "pcs",
              rate: 1050,
            },
          ]
        : [],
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
const record = () => ({
  id: sale,
  status: "active",
  revision: visit.revision,
  company_entity_id: f.entity,
  total: 0,
  paid: 0,
  returned: 0,
  document: visit,
  events: [],
});
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  try {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    await ctx.addCookies([
      { name: "satvaseekr_dev_auth", value: "1", url: base },
    ]);
    await ctx.addInitScript(
      ({ store }) => {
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
      { store: f.initialStore },
    );
    const page = await ctx.newPage();
    page.setDefaultTimeout(120000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (["error", "warning"].includes(m.type())) logs.push(m.text());
    });
    await page.route("**/*", async (route) => {
      const r = route.request(),
        u = new URL(r.url());
      if (u.origin !== base) return route.abort();
      if (!u.pathname.startsWith("/api/")) return route.continue();
      const json = (data, status = 200) =>
        route.fulfill({ json: data, status });
      if (r.method() !== "GET")
        posts.push({ path: u.pathname, body: r.postDataJSON() });
      if (u.pathname === "/api/workspace/bootstrap")
        return json({
          user: { id: "u-owner", role: "owner" },
          business: f.initialStore.businessGroup,
          entities: f.initialStore.companyEntities,
          locations: f.locations,
          activeEntityId: f.entity,
        });
      if (u.pathname === "/api/workspace/customers") {
        assert.equal(r.method(), "GET");
        assert.equal(u.searchParams.get("entity"), f.entity);
        if (hold) await hold;
        if (mode === "denied")
          return json({ error: "Fictional customer scope denied." }, 403);
        if (mode === "error")
          return json({ error: "Fictional source unavailable." }, 503);
        if (mode === "malformed")
          return json({
            customers: [{ id: "not-an-id", name: "Wrong source" }],
            next: null,
          });
        const q = (u.searchParams.get("q") || "").toLowerCase();
        rows = customers.filter((c) =>
          `${c.name} ${c.phone} ${c.code}`.toLowerCase().includes(q),
        );
        return json({ customers: rows, next: null });
      }
      if (u.pathname === "/api/sales/customers") {
        assert.equal(r.method(), "GET", "Recovery verification must not submit a customer create");
        return json({customers:[],next:null});
      }
      if (u.pathname === "/api/sales/visits") {
        if (r.method() === "GET") return json(record());
        const b = r.postDataJSON();
        assert.equal(
          b.action,
          "save",
          "Identity lookup cannot create invoices or payments",
        );
        visit = { ...b.document, revision: visit.revision + 1 };
        return json(record());
      }
      if (u.pathname === "/api/sales/drafts")
        return json({
          drafts: [],
          count: 2,
          hasDrafts: true,
          next: null,
          retained: [],
        });
      if (u.pathname === "/api/sales/catalogue")
        return json({ items: [], next: null, hasMore: false, total: 0 });
      if (u.pathname === "/api/sales/customer-balance")
        return json({ balance: 0 });
      if (u.pathname === "/api/workspace/party-account") {
        const c=customers.find(c=>c.id===u.searchParams.get("party")); assert(c);
        return json({contact:{...c,address:"",gstin:"",state:"",contactNote:"",revision:1},summary:{balanceDue:0,originalInvoiced:0,actualCollected:0,invoices:0,outstandingInvoices:0},entries:[],next:null});
      }
      if (u.pathname === "/api/item-naming") return json({ rules: [] });
      return json({});
    });
    async function shot(state, node) {
      if (page.locator(".sell-customer-footer .tf-primary") && ["N02", "N12", "N33"].includes(state))
        await expect(page.locator(".sell-customer-footer .tf-primary")).toBeEnabled();
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
        return document.fonts.ready;
      });
      assert((await page.locator(".tf-app").innerText()).trim().length > 20);
      await expect(page).toHaveTitle(/Threadflo/i);
      assert.equal(
        await page
          .locator("nextjs-portal [data-nextjs-dialog-overlay]")
          .count(),
        0,
      );
      const path = `${out}/${state}.png`;
      if (["N02", "N12", "N33"].includes(state)) fs.writeFileSync(`${out}/${state}-geometry.json`, JSON.stringify(await page.evaluate(() => Object.fromEntries([".tf-sheet-head", ".sell-customer-description", ".sell-customer-search", ".sell-customer-results", ".sell-customer-identity", ".sell-customer-footer"].map(selector=>{const el=document.querySelector(selector),r=el.getBoundingClientRect(),s=getComputedStyle(el);return[selector,{x:r.x,y:r.y,width:r.width,height:r.height,margin:s.margin,font:s.font}]}))), null, 2));
      await page.screenshot({ path });
      captures.push({ state, node, path, url: page.url() });
    }
    resetVisit();
    await page.goto(base + "/more");
    await expect(
      page.getByRole("heading", { name: "More", exact: true }),
    ).toBeVisible();
    const header = await page.locator(".tf-more-home header").boundingBox();
    assert.equal(header.height, 74); // V3 module-home header 554:156
    assert.equal(
      await page
        .locator(".tf-more-home header h1")
        .evaluate((el) => getComputedStyle(el).fontSize),
      "22px", // V3 module title role 2974:424 (22/600)
    );
    assert.deepEqual(
      await page
        .getByRole("region", { name: "Records", exact: true })
        .getByRole("link")
        .locator(".tf-name")
        .allTextContents(),
      ["Sales invoices", "Purchase records", "Production records"],
    );
    await shot("N09", "2487:10193");
    await page.getByRole("link", { name: "Customers", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Customers", exact: true }),
    ).toBeVisible();
    await page.getByLabel("Search customers").fill("Meera Textiles");
    await expect(page.locator(".tf-directory-row")).toHaveCount(1);
    await expect(page.locator(".tf-directory-row")).toContainText(
      "CUS-778 · •••• 7788",
    );
    await shot("N10", "2487:10261");
    await page.getByRole("button", { name: "+ New", exact: true }).click();
    await expect(page.getByLabel("Name", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    assert.equal(posts.length, 0);
    async function sell(withItems = false, title = "Choose customer") {
      await page.goto(base + "/manifest.json");
      await page.evaluate(() => {
        for (const k of Object.keys(localStorage))
          if (
            k.startsWith("threadflo:sales:") ||
            k.startsWith("threadflo:sales-draft")
          )
            localStorage.removeItem(k);
        sessionStorage.clear();
      });
      resetVisit(withItems);
      await page.goto(base + `/sales?visit=${sale}`);
      await expect(page.locator(".sv-customer")).toBeVisible();
      if (withItems) await shot("N01", "2487:9556");
      await page.locator(".sv-customer").click();
      await expect(
        page.getByRole("dialog", { name: title, exact: true }),
      ).toBeVisible();
    }
    await sell();
    await page.getByLabel("Search name, phone or customer code").fill("Meera");
    await expect(page.locator(".sell-customer-results>button")).toHaveCount(2);
    await page.locator(".sell-customer-results>button").first().click();
    await shot("N33", "2490:10112");
    const dialog = await page.getByRole("dialog").boundingBox();
    assert.equal(dialog.y, 250);
    assert.equal(dialog.height, 594);
    await page.keyboard.press("Escape");
    await sell(true);
    await page.getByLabel("Search name, phone or customer code").fill("Meera");
    await expect(page.locator(".sell-customer-results>button")).toHaveCount(2);
    await page.locator(".sell-customer-results>button").first().click();
    await shot("N02", "2487:9669");
    await page.locator(".sell-customer-results>button").nth(1).click();
    await expect(
      page.getByRole("dialog", {
        name: "Confirm customer identity",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText("Selected · Meera Shah", { exact: true }),
    ).toBeVisible();
    await shot("N12", "2487:10386");
    assert.equal(
      posts.filter((p) => p.path === "/api/workspace/customers").length,
      0,
    );
    await page
      .getByRole("button", {
        name: "Verify Meera Textiles instead",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Choose customer", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Use Meera Textiles", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".sv-customer")).toContainText("Meera Textiles");
    await expect.poll(() => visit.document.h.party).toBe(customers[0].id);
    assert.equal(visit.document.lines.length, 1, "Selected identity retains the two-unit cart line");
    await sell();
    await page
      .getByLabel("Search name, phone or customer code")
      .fill("CUS-204");
    await expect(page.locator(".sell-customer-results>button")).toHaveCount(1);
    await page.locator(".sell-customer-results>button").click();
    await page
      .getByRole("button", { name: "Use Meera Shah", exact: true })
      .click();
    await expect(page.locator(".sv-customer")).toContainText("Meera Shah");
    await expect.poll(() => visit.document.h.party).toBe(customers[1].id);
    await sell(true);
    await page.getByLabel("Search name, phone or customer code").fill("Aditi");
    await expect(page.locator(".sell-customer-results>button")).toHaveCount(1);
    await page.locator(".sell-customer-results>button").click();
    await page.getByRole("button", {name:"Use Aditi Sharma",exact:true}).click();
    await expect(page.locator(".sv-customer")).toContainText("Aditi Sharma");
    await expect.poll(() => visit.document.h.party).toBe(customers[2].id);
    await shot("N11", "2487:10273");
    for (const test of ["error", "malformed", "denied"]) {
      mode = test;
      await sell();
      await expect(page.locator(".sales-v2-sell-customer").getByRole("alert")).toBeVisible();
      await shot(`lookup-${test}`, null);
      await expect(
        page.locator(".sell-customer-footer .tf-primary"),
      ).toBeDisabled();
      if (test === "denied")
        assert.equal(
          await page.locator(".sell-customer-results>button").count(),
          0,
        );
      await page.keyboard.press("Escape");
    }
    mode = "ready";
    let release;
    hold = new Promise((r) => {
      release = r;
    });
    await sell();
    await expect(
      page.getByText("Loading customers…", { exact: true }),
    ).toBeVisible();
    await shot("lookup-loading", null);
    release();
    hold = null;
    await expect(page.locator(".sell-customer-results>button")).toHaveCount(3);
    await page
      .getByLabel("Search name, phone or customer code")
      .fill("no-such-customer");
    await expect(
      page.getByText("No matching customers.", { exact: true }),
    ).toBeVisible();
    await shot("lookup-empty", null);
    await page.setViewportSize({ width: 320, height: 568 });
    await shot("lookup-320-short", null);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await expect(
      page.getByRole("button", { name: "Close", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await page.setViewportSize({width:390,height:844});
    const recoveryKey="threadflo:customer-create:v1:demo-palki-2026:u-owner";
    const pending=JSON.stringify({id:f.id(9670),name:"Retained original customer",phone:"9999994455"});
    await page.evaluate(({key,raw})=>localStorage.setItem(key,raw),{key:recoveryKey,raw:pending});
    await sell(false, "Recover customer save");
    await expect(page.getByRole("dialog",{name:"Recover customer save",exact:true})).toBeVisible();
    await shot("lookup-original-create-recovery",null);await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(key=>localStorage.getItem(key),recoveryKey),pending,"Original create recovery bytes remain unchanged");
    await page.evaluate(key=>localStorage.setItem(key,"malformed-original"),recoveryKey);
    await sell();
    await expect(page.locator(".sales-v2-customer-sheet").getByRole("alert")).toContainText("Customer recovery storage unavailable");
    await shot("lookup-malformed-create-recovery",null);await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(key=>localStorage.getItem(key),recoveryKey),"malformed-original");
    assert.deepEqual(errors, []);
    const unexpected = logs.filter(
      (l) =>
        !/Failed to load resource: the server responded with a status of (403|503)/.test(
          l,
        ),
    );
    assert.deepEqual(unexpected, []);
    assert(
      posts.every(
        (p) => p.path === "/api/sales/visits" && p.body.action === "save",
      ),
    );
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          scope:
            "Actual operational routes, fictional authorized HTTP fixtures; no financial/merchant writes",
          captures,
          posts: posts.length,
          errors,
          unexpectedConsole: unexpected,
        },
        null,
        2,
      ),
    );
    console.log(
      `PASS ${captures.length} More/customer identity native+edge captures, exact IDs/no name merge, no customer/payment mutation, explicit verify, source failure/privacy and320px reachability.`,
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
