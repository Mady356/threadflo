/* O28/O43 Edit journey on the full migration chain. Every Sales Order, Make line,
 * Production Order and edit is created through the rendered UI → Next routes → PG.
 * Only shell bootstrap / dev identity reads are stubbed (as in sales-production-connected-ui.cjs).
 * Usage: node scripts/integration/o28-o43-ui-journey.cjs <stage>
 *   stages, in order on a fresh DB: orders | o43 | o28 | production | fixes   (explore <path> [clicks…] prints an ARIA snapshot)
 * Env: EDIT_DB (loopback threadflo_production_fixture_sales_bridge_*), EDIT_BASE, EDIT_TOKEN, EDIT_OUT. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium, expect: baseExpect } = require("@playwright/test");
const { Pool } = require("pg");
const { initialStore } = require("../fixtures/design-fidelity.cjs");
const base = process.env.EDIT_BASE || "http://127.0.0.1:3211";
const database = process.env.EDIT_DB || "";
const token = process.env.EDIT_TOKEN || "";
const out = process.env.EDIT_OUT || "docs/integration/four-module/evidence/o28-o43-ui";
const url = new URL(database);
assert.equal(url.hostname, "127.0.0.1");
assert.match(url.pathname, /^\/threadflo_production_fixture_sales_bridge_[a-z0-9_]+$/);
assert(token);
fs.mkdirSync(out, { recursive: true });
const id = (n) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const entity = id(4);
const expect = baseExpect.configure({ timeout: 30000 });
const stage = process.argv[2];
const logFile = `${out}/journey-log.json`;
const log = fs.existsSync(logFile) ? JSON.parse(fs.readFileSync(logFile, "utf8")) : {};
const save = () => fs.writeFileSync(logFile, JSON.stringify(log, null, 2));

/** Everything the edits could touch; compared before/after each saved change. */
async function snapshot(db) {
  const q = async (sql) => (await db.query(sql)).rows;
  return {
    salesOrders: await q("select id,reference,revision,status,md5(document::text) document_md5,document->'lines' lines from sales_orders order by reference"),
    salesOrderRevisions: (await q("select count(*)::int n from sales_order_revisions"))[0].n,
    productionOrders: await q("select id,document->>'reference' reference,revision,document->'items' items,document->'sourceAllocations' allocations,document->>'internalNotes' notes,document->>'contact' contact from production_orders order by created_at"),
    productionOrderRevisions: await q("select order_id,revision from production_order_revisions order by order_id,revision"),
    planAllocations: await q("select production_order_id,production_item_id,sales_order_id,sales_order_line_id,quantity from production_plan_allocations order by production_order_id,sales_order_id,sales_order_line_id"),
    inventoryUnitsMd5: (await q("select md5(coalesce(string_agg(to_jsonb(u)::text,'|' order by id),'')) m from inventory_units u"))[0].m,
    stockMovements: (await q("select count(*)::int n from inventory_movements"))[0].n,
    jobIssues: (await q("select count(*)::int n from job_issue_slips"))[0].n,
    productionJobs: (await q("select count(*)::int n from production_jobs"))[0].n,
  };
}

(async () => {
  const db = new Pool({ connectionString: database });
  const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
    extraHTTPHeaders: { "x-sales-test-token": token, "x-production-test-token": process.env.EDIT_PRODUCTION_TOKEN || token },
  });
  const locations = [
    { id: id(5), company_entity_id: entity, name: "Main Godown", location_type: "store", is_default: true },
    { id: id(6), company_entity_id: entity, name: "Back Godown", location_type: "warehouse" },
  ];
  const entities = [{ id: entity, business_group_id: id(3), name: "Fictional Edit studio", gstin: "27AAACF1234A1Z3" }];
  const user = { id: id(1), businessId: id(2), name: "Fictional owner", email: "edit-fixture@example.invalid", role: "owner", source: "development" };
  const workspace = { user, business: { id: id(2), name: "Fictional Edit studio" }, entities, locations, activeEntityId: entity };
  const store = { ...structuredClone(initialStore), businessGroup: { id: id(2), name: "Fictional Edit studio", is_demo: true },
    companyEntities: entities, locations, users: [{ ...user, default_company_entity_id: entity }], activeUserId: id(1),
    activeEntityId: entity, products: [], itemMasters: [], inventoryUnits: [] };
  await context.addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: base }]);
  await context.addInitScript(({ user, store }) => {
    localStorage.setItem("satvaseekr-dev-auth-user", JSON.stringify(user));
    localStorage.setItem("satvaseekr_os_local_data_v1", JSON.stringify(store));
  }, { user, store });
  await context.route("**/*", (route) => {
    const path = new URL(route.request().url());
    if (path.origin !== base) return route.abort();
    if (path.pathname === "/api/workspace/bootstrap") return route.fulfill({ json: workspace });
    if (path.pathname === "/api/auth/me") return route.fulfill({ json: { user } });
    if (path.pathname === "/api/operational/query") return route.fulfill({ json: { data: store, complete: true } });
    return route.continue();
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(30000);
  page.setDefaultNavigationTimeout(120000);
  const shot = async (name) => {
    await page.evaluate(async () => { await document.fonts.ready; });
    await page.screenshot({ path: `${out}/${name}.png`, animations: "disabled" });
  };
  const so = async (customer, ref) => (await db.query("select id,reference,document from sales_orders where customer_id=$1 and document->'lines'->0->>'code'=$2", [customer, ref])).rows[0];

  async function createOrder(customerName, lines) {
    await page.goto(base + "/sales/orders?new=1");
    for (const [n, line] of lines.entries()) {
      if (n === 0 && (await page.getByRole("dialog", { name: "Custom item", exact: true }).count()) === 0)
        await page.getByRole("button", { name: /Custom item/ }).first().click();
      if (n > 0) await page.getByRole("button", { name: "＋ Custom item", exact: true }).click();
      let sheet = page.getByRole("dialog", { name: "Custom item", exact: true });
      await expect(sheet).toBeVisible();
      await sheet.getByLabel("Custom item name", { exact: true }).fill(line.name);
      await sheet.getByLabel("Custom quantity", { exact: true }).fill(String(line.quantity));
      await sheet.getByLabel("Requested changes", { exact: true }).fill(line.instructions);
      await sheet.getByRole("button", { name: "Make", exact: true }).click();
      await sheet.getByLabel("Quoted price", { exact: true }).fill("1050");
      await sheet.getByRole("button", { name: /Reference design.*Edit/ }).click();
      sheet = page.getByRole("dialog", { name: "Reference design", exact: true });
      await sheet.getByLabel("Reference code", { exact: true }).fill(line.code);
      await sheet.getByLabel("Requested colour", { exact: true }).fill("Maroon");
      await sheet.getByLabel("Requested size", { exact: true }).fill("M");
      await sheet.getByRole("button", { name: "Done", exact: true }).click();
      await page.getByRole("button", { name: "Save custom item", exact: true }).click();
    }
    await page.getByRole("button", { name: "Choose customer", exact: true }).click();
    await page.getByLabel("Search by name or phone", { exact: true }).fill(customerName);
    await page.locator(".sv-customer-results button").filter({ hasText: customerName }).click();
    await page.getByRole("button", { name: "Use this customer", exact: true }).click();
    await page.getByRole("button", { name: "Save sales order", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Order details", exact: true })).toBeVisible();
  }

  try {
    if (stage === "orders") {
      const wanted = [
        ["o43", id(10), "Fictional customer A", [{ name: "Fictional custom lehenga", quantity: 2, code: "REF-LH12", instructions: "Single-order lehenga instructions" }]],
        ["batchSource", id(11), "Fictional customer B", [{ name: "Fictional batch kurta", quantity: 2, code: "REF-KT20", instructions: "Shared kurta instructions" }]],
        ["batchOrigin", id(10), "Fictional customer A", [
          { name: "Fictional batch kurta", quantity: 1, code: "REF-KT20", instructions: "Shared kurta instructions" },
          { name: "Fictional custom dupatta", quantity: 1, code: "REF-DP05", instructions: "Separate dupatta work" }]],
      ];
      log.orders ||= {};
      for (const [key, customer, name, lines] of wanted) {
        if (!(await so(customer, lines[0].code))) {
          await createOrder(name, lines);
          await shot(`SO-${key}-saved`);
        }
        const row = await so(customer, lines[0].code);
        assert(row, `${key} not saved through the UI`);
        assert.equal(row.document.lines.length, lines.length);
        for (const [n, line] of lines.entries()) {
          assert.equal(row.document.lines[n].fulfilment, "Make");
          assert.equal(row.document.lines[n].quantity, line.quantity);
          assert.equal(row.document.lines[n].code, line.code);
        }
        log.orders[key] = { id: row.id, reference: row.reference, lines: row.document.lines.map((l) => ({ id: l.id, code: l.code, quantity: l.quantity, fulfilment: l.fulfilment })) };
        save();
      }
      log.ordersSnapshot = await snapshot(db);
      save();
    }
    const planFor = async (soId) => (await db.query("select id,document from production_orders where document->'sourceAllocations' @> $1::jsonb order by created_at", [JSON.stringify([{ orderId: soId }])])).rows;
    const amendment = () => page.waitForResponse((r) => new URL(r.url()).pathname === "/api/production/orders/amendments" && r.request().method() === "POST");
    async function chooseWorkType() {
      await page.getByRole("button", { name: "Choose ›", exact: true }).first().click();
      const sheet = page.getByRole("dialog", { name: "Work type", exact: true });
      await sheet.getByRole("textbox", { name: "Work type", exact: true }).fill("Stitching");
      await sheet.getByRole("button", { name: "Done", exact: true }).click();
    }
    /** Tab to the control and press Enter: keyboard reachability + visible focus. */
    async function keyboardActivate(locator, name) {
      const focus = await keyboardFocus(locator, name);
      await page.keyboard.press("Enter");
      return focus;
    }
    async function keyboardFocus(locator, name) {
      await locator.scrollIntoViewIfNeeded();
      await locator.evaluate((el) => { const prev = el.closest("section, main, [role=dialog]") || document.body; prev.setAttribute("tabindex", "-1"); prev.focus(); });
      for (let n = 0; n < 40 && !(await locator.evaluate((el) => el === document.activeElement)); n++) await page.keyboard.press("Tab");
      assert(await locator.evaluate((el) => el === document.activeElement), `${name} not reachable by Tab`);
      const focus = await locator.evaluate((el) => { const s = getComputedStyle(el); return { outlineStyle: s.outlineStyle, outlineWidth: s.outlineWidth, outlineColor: s.outlineColor, boxShadow: s.boxShadow, focusVisible: el.matches(":focus-visible") }; });
      await shot(`${name}-keyboard-focus`);
      assert(focus.focusVisible && ((focus.outlineStyle !== "none" && focus.outlineWidth !== "0px") || focus.boxShadow !== "none"), `${name} focus not visible: ${JSON.stringify(focus)}`);
      return focus;
    }
    async function openC02AndCheckLabels(prefix) {
      await page.getByRole("button", { name: "Edit order", exact: true }).click();
      const contact = page.getByRole("textbox", { name: "Customer contact", exact: true });
      const notes = page.getByRole("textbox", { name: "Internal notes", exact: true });
      await expect(contact).toBeVisible();
      await expect(notes).toBeVisible();
      const ax = await page.locator("body").ariaSnapshot();
      log.a11y ||= {};
      log.a11y[prefix] = ax.split("\n").filter((l) => /textbox|spinbutton/.test(l));
      // Chrome's own computed accessibility tree (not Playwright's), for the two C02 fields.
      const cdp = await context.newCDPSession(page);
      const { nodes } = await cdp.send("Accessibility.getFullAXTree");
      const named = nodes.filter((n) => n.role?.value === "textbox").map((n) => ({ name: n.name?.value || "", sources: (n.name?.sources || []).filter((x) => x.value).map((x) => x.type + (x.nativeSource ? ":" + x.nativeSource : "")) }));
      log.a11y[prefix + "-chrome"] = named;
      for (const label of ["Customer contact", "Internal notes"]) assert(named.some((n) => n.name === label), `Chrome AX tree has no textbox named ${label}`);
      await cdp.detach();
      save();
      return { contact, notes };
    }
    /** Rendered geometry/typography of Edit › and the PRD reference it aligns with (390×844 frame). */
    const editMetrics = (scope) => page.locator(scope).evaluate((root) => {
      const pick = (el) => { if (!el) return null; const s = getComputedStyle(el), r = el.getBoundingClientRect();
        return { text: el.textContent.trim().slice(0, 40), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
          font: `${s.fontWeight} ${s.fontSize}/${s.lineHeight}`, color: s.color, justify: s.justifyContent }; };
      const edit = [...root.querySelectorAll("button")].find((b) => b.getAttribute("aria-label")?.startsWith("Edit planned item "));
      const range = document.createRange(); range.selectNodeContents(edit); const ink = range.getBoundingClientRect();
      return { edit: pick(edit), editText: { x: Math.round(ink.x), w: Math.round(ink.width) }, quantity: pick(edit.querySelector("small")),
        prdReference: pick(document.querySelector('[role="dialog"] header small')) };
    });
    if (stage === "o43") {
      const origin = log.orders.o43;
      log.o43 = { origin: origin.reference };
      if (!(await planFor(origin.id)).length) {
        await page.goto(`${base}/sales/orders?id=${origin.id}`);
        await page.getByRole("link", { name: "Create Production Order", exact: true }).click();
        await expect(page.getByRole("dialog", { name: "New production" })).toBeVisible();
        await chooseWorkType();
        await shot("O43-before-create");
        await page.getByRole("button", { name: "Create production order", exact: true }).click();
        await expect(page.getByRole("heading", { name: "Production Order", exact: true })).toBeVisible();
      } else throw Error("O43 plan already exists; rerun from a fresh database");
      await page.waitForTimeout(500);
      await shot("O43-created");
      log.o43.metrics = await editMetrics(".demand-planning-content");
      const [plan] = await planFor(origin.id);
      log.o43.plan = { id: plan.id, reference: plan.document.reference };
      const before = await snapshot(db);
      log.o43.before = before;
      save();
      const edit = page.getByRole("button", { name: /^Edit planned item / });
      await expect(edit).toHaveCount(1);
      log.o43.editFocus = await keyboardActivate(edit, "O43-edit");
      await page.waitForURL((u) => u.searchParams.has("order"));
      const c01 = new URL(page.url());
      assert.equal(c01.searchParams.get("order"), plan.id);
      assert.equal(c01.searchParams.get("returnTo"), `/sales/orders?id=${origin.id}`);
      await expect(page.getByRole("heading", { name: "Production Order", exact: true })).toBeVisible();
      await expect(page.getByText(plan.document.reference).first()).toBeVisible();
      log.o43.c01Url = c01.pathname + c01.search;
      await shot("O43-C01");
      const { notes } = await openC02AndCheckLabels("O43");
      await notes.fill("O43 internal note saved through C02");
      await shot("O43-C02-before-save");
      const response = amendment();
      await page.getByRole("button", { name: "Save changes", exact: true }).click();
      const result = await response;
      log.o43.saveStatus = result.status();
      assert.equal(result.status(), 200, await result.text());
      await page.waitForTimeout(800);
      await shot("O43-after-save");
      await page.reload();
      await expect(page.getByRole("heading", { name: "Production Order", exact: true })).toBeVisible();
      const reopened = await openC02AndCheckLabels("O43-reload");
      await expect(reopened.notes).toHaveValue("O43 internal note saved through C02");
      await shot("O43-C02-after-reload");
      await page.getByRole("button", { name: "Back", exact: true }).first().click();
      await expect(page.getByRole("heading", { name: "Production Order", exact: true })).toBeVisible();
      const after = await snapshot(db);
      log.o43.after = after;
      save();
      await page.getByRole("banner").getByRole("link", { name: "Back" }).or(page.getByRole("banner").getByRole("button", { name: "Back" })).first().click();
      await page.waitForURL(/\/sales\/orders\?id=/);
      log.o43.backUrl = new URL(page.url()).pathname + new URL(page.url()).search;
      assert.equal(log.o43.backUrl, `/sales/orders?id=${origin.id}`);
      await expect(page.getByRole("heading", { name: "Order details", exact: true })).toBeVisible();
      await shot("O43-back-to-sales-order");
      save();
    }
    if (stage === "o28") {
      const origin = log.orders.batchOrigin, other = log.orders.batchSource;
      log.o28 = { origin: origin.reference, sources: [other.reference, origin.reference] };
      assert.equal((await planFor(origin.id)).length, 0, "O28 plan already exists; rerun from a fresh database");
      await page.goto(`${base}/sales/orders?id=${origin.id}`);
      await page.getByRole("link", { name: "Create Production Order", exact: true }).click();
      const select = page.getByRole("dialog", { name: "Select Sales Orders" });
      await expect(select).toBeVisible();
      for (const ref of [other.reference, origin.reference])
        await select.getByRole("button", { name: `Select ${ref} · Fictional batch kurta`, exact: true }).click();
      await shot("O28-selection");
      await select.getByRole("button", { name: "Continue with 2 lines", exact: true }).click();
      const batch = page.getByRole("dialog", { name: "Batch Production Order" });
      await batch.getByRole("textbox", { name: "Work type", exact: true }).fill("Stitching");
      await shot("O28-before-create");
      await batch.getByRole("button", { name: "Create Production Order", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Production Order", exact: true })).toBeVisible();
      await page.waitForTimeout(500);
      await shot("O28-created");
      log.o28.metrics = await editMetrics(".demand-planning-content");
      const [plan] = await planFor(origin.id);
      log.o28.plan = { id: plan.id, reference: plan.document.reference, items: plan.document.items.map((i) => ({ id: i.id, quantity: i.quantity, sourceOrderId: i.instructions.sourceSnapshot?.sourceOrderId })) };
      const before = await snapshot(db);
      log.o28.before = before;
      save();
      const edit = page.getByRole("button", { name: /^Edit planned item / });
      await expect(edit).toHaveCount(1);
      log.o28.editFocus = await keyboardActivate(edit, "O28-edit");
      await page.waitForURL((u) => u.searchParams.has("order"));
      const c01 = new URL(page.url());
      assert.equal(c01.searchParams.get("order"), plan.id);
      assert.equal(c01.searchParams.get("returnTo"), `/sales/orders?id=${origin.id}`);
      log.o28.c01Url = c01.pathname + c01.search;
      await expect(page.getByRole("heading", { name: "Production Order", exact: true })).toBeVisible();
      for (const ref of [plan.document.reference, other.reference, origin.reference]) await expect(page.getByText(ref).first()).toBeVisible();
      await shot("O28-C01");
      const otherIndex = plan.document.items.findIndex((i) => i.instructions.sourceSnapshot?.sourceOrderId === other.id);
      assert(otherIndex >= 0);
      async function editQuantity(value, name) {
        await openC02AndCheckLabels(name);
        await page.getByRole("button", { name: "Edit unissued items ›", exact: true }).click();
        const box = page.locator("fieldset").nth(otherIndex).getByRole("spinbutton", { name: "Planned quantity", exact: true });
        await expect(box).toHaveValue("2");
        await box.fill(String(value));
        await shot(`${name}-C02-quantity-${value}`);
        const response = amendment();
        await page.getByRole("button", { name: "Save unissued items", exact: true }).click();
        const result = await response;
        return { status: result.status(), body: await result.json().catch(() => null) };
      }
      // 1. Increase beyond the source line's remaining demand: existing rule refuses (demand_already_planned).
      log.o28.increase = await editQuantity(3, "O28-increase");
      assert.notEqual(log.o28.increase.status, 200, "over-demand increase must be refused");
      await page.waitForTimeout(800);
      await shot("O28-increase-refused");
      log.o28.afterRefusal = await snapshot(db);
      assert.deepEqual(log.o28.afterRefusal, before, "refused edit must change nothing");
      save();
      // 2. Permitted decrease of unissued, source-linked quantity.
      await page.reload();
      await expect(page.getByRole("heading", { name: "Production Order", exact: true })).toBeVisible();
      log.o28.decrease = await editQuantity(1, "O28-decrease");
      assert.equal(log.o28.decrease.status, 200, JSON.stringify(log.o28.decrease.body));
      await page.waitForTimeout(800);
      await shot("O28-after-save");
      await page.reload();
      await expect(page.getByRole("heading", { name: "Production Order", exact: true })).toBeVisible();
      await shot("O28-C01-after-reload");
      await openC02AndCheckLabels("O28-reload");
      await page.getByRole("button", { name: "Edit unissued items ›", exact: true }).click();
      await expect(page.locator("fieldset").nth(otherIndex).getByRole("spinbutton", { name: "Planned quantity", exact: true })).toHaveValue("1");
      await shot("O28-C02-after-reload");
      const after = await snapshot(db);
      log.o28.after = after;
      save();
      await page.getByRole("button", { name: "Back", exact: true }).first().click();
      await expect(page.getByRole("heading", { name: "Edit order", exact: true })).toBeVisible();
      await page.getByRole("dialog", { name: "Edit order", exact: true }).getByRole("button", { name: "Back", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Production Order", exact: true })).toBeVisible();
      await page.getByRole("banner").getByRole("link", { name: "Back" }).or(page.getByRole("banner").getByRole("button", { name: "Back" })).first().click();
      await page.waitForURL(/\/sales\/orders\?id=/);
      log.o28.backUrl = new URL(page.url()).pathname + new URL(page.url()).search;
      assert.equal(log.o28.backUrl, `/sales/orders?id=${origin.id}`);
      await shot("O28-back-to-sales-order");
      save();
    }
    if (stage === "production") {
      const plan = (await planFor(log.orders.o43.id))[0];
      const notSource = log.orders.batchSource;
      log.production = { plan: plan.document.reference, salesSources: plan.document.sourceAllocations.map((a) => a.reference) };
      assert(plan.document.sourceAllocations.length > 0, "case needs a Sales-sourced order");
      const before = await snapshot(db);
      log.production.before = before;
      // A. Entered from Production: the order has Sales sources, but no accepted Sales origin.
      await page.goto(`${base}/production?section=orders&entity=${entity}`);
      const card = () => page.getByRole("button", { name: new RegExp(`^Fictional customer A · Fictional custom lehenga ${plan.document.reference.replace(/\//g, "\\/")}`) });
      await card().click();
      await expect(page.getByRole("dialog", { name: "Production Order" })).toBeVisible();
      log.production.c01Url = new URL(page.url()).pathname + new URL(page.url()).search;
      assert(!new URL(page.url()).searchParams.has("returnTo"));
      await shot("PROD-C01-from-production");
      const { contact, notes } = await openC02AndCheckLabels("PROD");
      log.production.contactFocus = await keyboardFocus(contact, "PROD-C02-contact");
      await contact.fill("");
      await page.keyboard.type("Production-origin contact");
      log.production.notesFocus = await keyboardFocus(notes, "PROD-C02-notes");
      await shot("PROD-C02-before-save");
      const response = amendment();
      await page.getByRole("button", { name: "Save changes", exact: true }).click();
      log.production.saveStatus = (await response).status();
      assert.equal(log.production.saveStatus, 200);
      await page.waitForTimeout(800);
      await page.reload();
      await card().click();
      const reopened = await openC02AndCheckLabels("PROD-reload");
      await expect(reopened.contact).toHaveValue("Production-origin contact");
      await shot("PROD-C02-after-reload");
      log.production.after = await snapshot(db);
      await page.getByRole("button", { name: "Back", exact: true }).first().click();
      await expect(page.getByRole("heading", { name: "Production Order", exact: true })).toBeVisible();
      const back = () => page.getByRole("banner").getByRole("link", { name: "Back" }).or(page.getByRole("banner").getByRole("button", { name: "Back" })).first();
      await back().click();
      await expect(page.getByRole("dialog", { name: "Production Order" })).toBeHidden();
      const landed = new URL(page.url());
      log.production.backUrl = landed.pathname + landed.search;
      assert.equal(landed.pathname, "/production");
      await expect(page.getByRole("heading", { name: "Production", exact: true })).toBeVisible();
      await shot("PROD-back-to-production");
      // B. A Sales returnTo that is not one of this order's sources is not accepted.
      await page.goto(`${base}/production?section=orders&entity=${entity}&order=${plan.id}&returnTo=${encodeURIComponent(`/sales/orders?id=${notSource.id}`)}`);
      await expect(page.getByRole("heading", { name: "Production Order", exact: true })).toBeVisible();
      await back().click();
      await expect(page.getByRole("dialog", { name: "Production Order" })).toBeHidden();
      await page.waitForTimeout(500);
      await shot("PROD-nonsource-returnTo-back");
      log.production.nonSourceReturnBackUrl = new URL(page.url()).pathname + new URL(page.url()).search;
      assert.equal(new URL(page.url()).pathname, "/production");
      save();
    }
    if (stage === "fixes") {
      // Targeted checks after the journey: C01 Back URL cleanup and the over-demand refusal message.
      const o43 = (await planFor(log.orders.o43.id))[0], batch = (await planFor(log.orders.batchOrigin.id))[0];
      const other = log.orders.batchSource, list = `${base}/production?section=orders&entity=${entity}`;
      const back = () => page.getByRole("banner").getByRole("link", { name: "Back" }).or(page.getByRole("banner").getByRole("button", { name: "Back" })).first();
      const detail = page.getByRole("dialog", { name: "Production Order" });
      log.fixes = { back: {} };
      const backCase = async (name, returnTo, extra = "") => {
        await page.goto(`${list}${extra}&order=${o43.id}${returnTo ? `&returnTo=${encodeURIComponent(returnTo)}` : ""}`);
        await expect(detail).toBeVisible();
        await back().click();
        await expect(detail).toBeHidden();
        await expect(page.getByRole("region", { name: "Active Production Orders" })).toBeVisible();
        const after = new URL(page.url());
        await page.reload();
        await expect(page.getByRole("region", { name: "Active Production Orders" })).toBeVisible();
        await page.waitForTimeout(2500);
        const reopened = await detail.count();
        await shot(`FIX-back-${name}-after-reload`);
        log.fixes.back[name] = { afterBack: after.pathname + after.search, reopenedAfterReload: reopened > 0 };
        assert(!after.searchParams.has("order") && !after.searchParams.has("returnTo"), name);
        assert.equal(after.searchParams.get("section"), "orders");
        assert.equal(after.searchParams.get("entity"), entity);
        assert.equal(reopened, 0, `${name}: reload reopened C01`);
        return after;
      };
      await backCase("direct-no-returnTo", "");
      await backCase("non-source-returnTo", `/sales/orders?id=${other.id}`);
      const kept = await backCase("with-list-filter", "", `&sourceOrderFilter=${log.orders.o43.id}`);
      assert.equal(kept.searchParams.get("sourceOrderFilter"), log.orders.o43.id);
      // Valid Sales origin still wins.
      await page.goto(`${list}&order=${o43.id}&returnTo=${encodeURIComponent(`/sales/orders?id=${log.orders.o43.id}`)}`);
      await expect(detail).toBeVisible();
      await back().click();
      await page.waitForURL(/\/sales\/orders\?id=/);
      log.fixes.back.validSalesOrigin = new URL(page.url()).pathname + new URL(page.url()).search;
      assert.equal(log.fixes.back.validSalesOrigin, `/sales/orders?id=${log.orders.o43.id}`);
      await shot("FIX-back-valid-sales-origin");
      // Over-demand: the other SO line has 2 pcs, 1 planned here after the journey (1 unplanned) → 3 exceeds, 2 is valid.
      const otherIndex = batch.document.items.findIndex((i) => i.instructions.sourceSnapshot?.sourceOrderId === other.id);
      const before = await snapshot(db);
      log.fixes.overDemand = { startQuantity: batch.document.items[otherIndex].quantity, revision: before.productionOrders.find((p) => p.id === batch.id).revision };
      await page.goto(`${list}&order=${batch.id}`);
      const setQuantity = async (value) => {
        await page.getByRole("button", { name: "Edit order", exact: true }).click();
        const box = page.locator("fieldset").nth(otherIndex).getByRole("spinbutton", { name: "Planned quantity", exact: true });
        if (!(await box.isVisible())) await page.getByRole("button", { name: "Edit unissued items ›", exact: true }).click();
        await box.fill(String(value));
        const response = amendment();
        await page.getByRole("button", { name: "Save unissued items", exact: true }).click();
        const r = await response;
        return { status: r.status(), body: await r.json().catch(() => null) };
      };
      log.fixes.overDemand.refused = await setQuantity(3);
      assert.equal(log.fixes.overDemand.refused.status, 409);
      assert.equal(log.fixes.overDemand.refused.body.code, "amendment_not_committed");
      assert.match(log.fixes.overDemand.refused.body.error, /more than the Sales Order still needs/);
      await expect(page.getByText(/more than the Sales Order still needs/)).toBeVisible();
      await shot("FIX-over-demand-refused");
      assert.deepEqual(await snapshot(db), before, "refused edit changed the database");
      // Recover in place: the same screen saves a valid correction.
      log.fixes.overDemand.corrected = await setQuantity(2);
      assert.equal(log.fixes.overDemand.corrected.status, 200, JSON.stringify(log.fixes.overDemand.corrected.body));
      await page.waitForTimeout(800);
      await shot("FIX-over-demand-corrected");
      const after = await snapshot(db);
      const plan = after.productionOrders.find((p) => p.id === batch.id);
      log.fixes.overDemand.after = { revision: plan.revision, items: plan.items.map((i) => i.quantity), allocations: after.planAllocations.filter((a) => a.production_order_id === batch.id) };
      assert.deepEqual(after.salesOrders, before.salesOrders);
      assert.equal(after.stockMovements, 0);
      assert.equal(after.jobIssues, 0);
      save();
    }
    if (stage === "styles") {
      // Computed styles of every action (.tf-button/.tf-primary) on Production and More screens, for before/after CSS moves.
      const name = process.argv[3] || "styles";
      const plan = (await planFor(log.orders.o43.id))[0];
      const P = `/production?section=orders&entity=${entity}`;
      const visits = [
        ["production-home", `/production?entity=${entity}`, []],
        ["production-orders", P, []],
        ["production-new-order", P, ["New Production Order"]],
        ["production-c01", `${P}&order=${plan.id}`, []],
        ["production-c02", `${P}&order=${plan.id}`, ["Edit order"]],
        ["production-job-issue", `/production?entity=${entity}`, ["New Job Issue"]],
        ["production-transfers", `/production?section=transfer&entity=${entity}`, []],
        ["production-transfer-task", `/production?section=transfer&entity=${entity}`, ["New Transfer"]],
        ["production-receive", `/production?entity=${entity}`, ["Job Receive"]],
        ["production-plan-direct", P, ["New Production Order", "~without a Sales Order"]],
        ...["", "/products", "/customers", "/suppliers", "/staff", "/karigars", "/locations", "/purchases", "/production", "/stock-movements", "/naming-logic", "/settings", "/integrations", "/parties"]
          .map((path) => [`more${path.replace(/\//g, "-") || "-home"}`, `/more${path}`, []]),
      ];
      const props = ["height", "minHeight", "width", "borderRadius", "borderTopWidth", "borderTopColor", "fontSize", "fontWeight", "lineHeight", "paddingTop", "paddingLeft", "backgroundColor", "color", "opacity", "justifyContent"];
      const result = {};
      for (const [key, path, clicks] of visits) {
        await page.goto(base + path);
        await page.waitForLoadState("networkidle").catch(() => {});
        await page.waitForTimeout(1000);
        for (const click of clicks) { await page.getByRole("button", { name: click.startsWith("~") ? new RegExp(click.slice(1)) : click, exact: !click.startsWith("~") }).first().click().catch(() => {}); await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1000); }
        result[key] = await page.evaluate((props) => [...document.querySelectorAll(".tf-button, .tf-primary")].map((el, i) => {
          const s = getComputedStyle(el); return { i, text: el.textContent.trim().slice(0, 40), cls: el.className, ...Object.fromEntries(props.map((p) => [p, s[p]])) };
        }), props);
      }
      fs.writeFileSync(`${out}/${name}.json`, JSON.stringify(result, null, 1));
      console.log(Object.fromEntries(Object.entries(result).map(([k, v]) => [k, v.length])));
    }
    if (stage === "explore") {
      await page.goto(base + process.argv[3]);
      for (const click of process.argv.slice(4)) {
        await page.getByRole(click.startsWith("link:") ? "link" : "button", { name: click.replace(/^link:/, ""), exact: true }).first().click();
        await page.waitForTimeout(1500);
      }
      await page.waitForTimeout(2500);
      await shot("explore");
      console.log(page.url());
      console.log(await page.locator("body").ariaSnapshot());
    }
    console.log(JSON.stringify({ stage, errors }, null, 2));
  } finally {
    await browser.close();
    await db.end();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
