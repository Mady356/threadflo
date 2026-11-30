/* Connected browser→real local Sales API→native PostgreSQL continuation.
 * Authentication/bootstrap, operational-shell and display-metadata reads use fixtures;
 * stock, pricing, classification, SO/PRD/JI/JR/SI, money and handover are real.
 * The preceding actual API flow created both SOs and real Production history. */
const assert = require("node:assert/strict"),
  fs = require("node:fs");
const { chromium, expect: nativeExpect } = require("@playwright/test"),
  { Pool } = require("pg");
const { initialStore } = require("./fixtures/design-fidelity.cjs");
const base = process.env.BRIDGE_CONNECTED_BASE || "http://127.0.0.1:3210",
  out =
    process.env.BRIDGE_CONNECTED_OUT ||
    "/private/tmp/threadflo-sales-v2-qa/production-bridge",
  flow = JSON.parse(
    fs.readFileSync(
      process.env.BRIDGE_CONNECTED_FLOW || `${out}/actual-flow.json`,
      "utf8",
    ),
  ),
  id = (n) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  entity = id(4);
const database = process.env.THREADFLO_PRODUCTION_FIXTURE_DATABASE_URL || "",
  url = new URL(database);
assert(
  ["127.0.0.1", "localhost"].includes(url.hostname) &&
    url.port === "55498" &&
    url.pathname === flow.database &&
    /^\/threadflo_production_fixture_sales_bridge_[a-z0-9_]+$/.test(
      url.pathname,
    ),
);
assert(flow.results.completedProduction);
assert(out.startsWith("/private/tmp/threadflo-sales-v2-qa/production-bridge"));
assert(
  base === "http://127.0.0.1:3210" ||
    (base === "http://127.0.0.1:3211" &&
      url.pathname ===
        "/threadflo_production_fixture_sales_bridge_reviewed_api_f06"),
);
fs.mkdirSync(out, { recursive: true });
const expect = nativeExpect.configure({ timeout: 30000 });
(async () => {
  const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH,
    }),
    db = new Pool({ connectionString: database }),
    captures = [],
    requests = [],
    errors = [],
    consoleHealth = [],
    failedResponses = [],
    metadataReads = [],
    completedVisitCommands = [],
    checkoutDrafts = new Map();
  const protectedState = async () =>
    (
      await db.query(
        `select jsonb_build_object(
          'orders', (select jsonb_agg(o order by id) from sales_orders o),
          'plans', (select jsonb_agg(p order by id) from production_orders p),
          'revisions', (select jsonb_agg(r order by id) from production_order_revisions r),
          'changeRequests', (select jsonb_agg(r order by id) from production_change_requests r),
          'jobs', (select jsonb_agg(j order by id) from production_jobs j),
          'stocks', (select jsonb_agg(s order by id) from inventory_units s),
          'moves', (select jsonb_agg(m order by id) from inventory_movements m),
          'issues', (select jsonb_agg(i order by id) from job_issue_slips i),
          'receipts', (select jsonb_agg(r order by id) from job_receive_records r),
          'money', (select jsonb_agg(t order by id) from accounting_transactions t),
          'invoices', (select jsonb_agg(i order by id) from sale_entries i),
          'visits', (select jsonb_agg(v order by id) from sales_visits v)
        ) state`,
      )
    ).rows[0].state;
  const entities = [
      {
        id: entity,
        business_group_id: id(3),
        name: "Fictional bridge studio",
        gstin: "27AAACF1234A1Z3",
      },
    ],
    locations = [
      {
        id: id(5),
        name: "Main Godown",
        company_entity_id: entity,
        location_type: "store",
      },
      {
        id: id(6),
        name: "Back Godown",
        company_entity_id: entity,
        location_type: "warehouse",
      },
    ],
    workspace = {
      user: { id: id(1), role: "owner" },
      business: { id: id(2), name: "Fictional bridge studio" },
      entities,
      locations,
      activeEntityId: entity,
    };
  const store = {
    ...structuredClone(initialStore),
    businessGroup: {
      id: id(2),
      name: "Fictional bridge studio",
      is_demo: true,
    },
    companyEntities: entities,
    locations,
    users: [
      {
        id: id(1),
        name: "Fictional owner",
        role: "owner",
        default_company_entity_id: entity,
      },
    ],
    activeUserId: id(1),
    activeEntityId: entity,
    products: [],
    itemMasters: [],
    inventoryUnits: [],
  };
  let context, page;
  try {
    const metadataProducts = (
      await db.query(
        `select p.id from products p join business_groups g on g.id=p.business_group_id
         where g.auth_business_id=$1 and p.business_group_id=$2 and p.current_entity_id=$3
         and p.id=any($4::uuid[]) order by p.id`,
        [workspace.business.id, id(3), entity, [id(20), id(21)]],
      )
    ).rows.map((product) => product.id);
    assert.deepEqual(metadataProducts, [id(20), id(21)]);
    context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
      extraHTTPHeaders: {
        "x-sales-test-token": process.env.THREADFLO_SALES_TEST_TOKEN,
        "x-production-test-token": process.env.THREADFLO_PRODUCTION_TEST_TOKEN,
      },
    });
    await context.addCookies([
      { name: "satvaseekr_dev_auth", value: "1", url: base },
    ]);
    await context.addInitScript(
      ({ store, user }) => {
        localStorage.setItem("satvaseekr-dev-auth-user", JSON.stringify(user));
        localStorage.setItem(
          "satvaseekr_os_local_data_v1",
          JSON.stringify(store),
        );
      },
      {
        store,
        user: {
          id: id(1),
          businessId: id(2),
          name: "Fictional owner",
          email: "bridge@example.invalid",
          role: "owner",
          source: "development",
        },
      },
    );
    page = await context.newPage();
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (["error", "warning"].includes(message.type()))
        consoleHealth.push(message.text());
    });
    page.on("response", (response) => {
      const request = response.request(), url = new URL(response.url());
      if (url.origin === base && url.pathname === "/api/sales/visits" &&
          request.method() === "POST" && response.ok()) {
        const { id, action } = request.postDataJSON();
        completedVisitCommands.push({ id, action, status: response.status() });
      }
      if (response.status() >= 400) {
        const visitId = url.searchParams.get("id");
        failedResponses.push({
          method: request.method(),
          path: url.pathname + url.search,
          status: response.status(),
          pendingDraft: url.origin === base && response.status() === 404 &&
            request.method() === "GET" && url.pathname === "/api/sales/visits" &&
            url.searchParams.size === 1 && visitId &&
            !completedVisitCommands.some((command) => command.id === visitId)
            ? visitId : null,
        });
      }
    });
    page.on("request", (request) => {
      if (
        new URL(request.url()).pathname.startsWith("/api/") &&
        request.method() !== "GET"
      )
        requests.push({
          path: new URL(request.url()).pathname,
          body: request.postDataJSON(),
        });
    });
    await page.route("**/*", (route) => {
      const request = route.request(),
        u = new URL(request.url());
      if (u.origin !== base) return route.abort();
      if (request.method() !== "GET") return route.continue();
      if (u.pathname === "/api/workspace/bootstrap")
        return route.fulfill({ json: workspace });
      if (u.pathname === "/api/auth/me")
        return route.fulfill({
          json: {
            user: {
              ...workspace.user,
              businessId: id(2),
              name: "Fictional owner",
              email: "bridge@example.invalid",
              source: "development",
            },
          },
        });
      if (u.pathname === "/api/operational/query")
        return route.fulfill({
          json: {
            data: store,
            complete: true,
          },
        });
      // The native financial fixture has no Supabase Capture session or catalogue
      // media. Only provide display metadata for its seeded business and products.
      // Other requests, including every write, reach their actual handlers.
      if (u.pathname === "/api/item-naming" && !u.search) {
        metadataReads.push({ path: u.pathname, business: workspace.business.id });
        return route.fulfill({ json: {
          rule: { version: 2, fields: ["who", "product", "design", "colour"],
            separator: "/", supplierLabels: {}, productLabels: {}, colourLabels: {} },
          revision: 0, editable: true, configurableFields: false, groupRules: false,
        } });
      }
      if (u.pathname === "/api/capture/profiles" && u.searchParams.size === 2 &&
          u.searchParams.get("entity") === entity && u.searchParams.has("ids")) {
        const ids = u.searchParams.get("ids").split(",");
        if (ids.length === new Set(ids).size && ids.every((id) => metadataProducts.includes(id))) {
          metadataReads.push({ path: u.pathname, entity, ids });
          return route.fulfill({ json: {
            rows: ids.map((productId) => ({ productId, profileId: "", selected: [], mediaUnavailable: false })),
            next: null,
          } });
        }
      }
      return route.continue();
    });
    async function actual(path) {
      const response = await context.request.get(base + path);
      assert.equal(response.status(), 200, await response.text());
      return response.json();
    }
    async function shot(name) {
      await page.evaluate(() => {
        document.activeElement?.blur();
        return document.fonts.ready;
      });
      await page.screenshot({
        path: `${out}/${name}.png`,
        animations: "disabled",
      });
      captures.push(name);
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    }
    for (const [
      index,
      order,
    ] of flow.results.completedProduction.orders.entries()) {
      let state = await actual(
        `/api/sales/fulfilment?entity=${entity}&order=${order.id}`,
      );
      assert.equal(state.order.customer.id, id(10 + index));
      if (!state.invoices.length) {
        const drafts = await actual(
            `/api/sales/visits?entity=${entity}&customer=${order.customer.id}`,
          ),
          retained = drafts.visits?.filter(
            (row) =>
              row.document.document.lines.length &&
              row.document.document.lines.every(
                (line) => line.sourceSalesOrderId === order.id,
              ),
          );
        assert(
          (retained?.length || 0) <= 1,
          "Resolve existing original source draft rather than choose between multiple operations",
        );
        if (retained?.length)
          await page.goto(`${base}/sales?visit=${retained[0].id}&checkout=1`);
        else {
          await page.goto(
            `${base}/sales/orders/fulfilment?id=${order.id}&entity=${entity}`,
          );
          const overview = page.locator(".sales-v2-fulfilment-overview");
          await expect(
            overview.locator(".sales-v2-order-context"),
          ).toBeVisible();
          await shot(`connected-order-${index}-real-received-stock`);
          await overview.locator("footer > .tf-primary").click();
          await expect(
            page.getByRole("button", {
              name: "Continue to checkout",
              exact: true,
            }),
          ).toBeEnabled();
          await shot(`connected-order-${index}-exact-produced-pieces`);
          await page
            .getByRole("button", { name: "Continue to checkout", exact: true })
            .click();
          await expect(page).toHaveURL(/sales\?visit=.*checkout=1/);
          const draftId = new URL(page.url()).searchParams.get("visit");
          assert.match(draftId, /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i);
          checkoutDrafts.set(draftId, order.customer.id);
        }
        await expect(
          page.getByRole("button", { name: "Review invoice", exact: true }),
        ).toBeVisible();
        while (
          await page
            .getByRole("button", { name: /Price pending.*Set invoice price/ })
            .count()
        ) {
          await page
            .getByRole("button", { name: /Price pending.*Set invoice price/ })
            .click();
          await page
            .getByRole("textbox", {
              name: /^Unit rate · GST (inclusive|exclusive)$/,
              exact: true,
            })
            .fill("1050");
          await page
            .getByRole("button", { name: "Apply rate", exact: true })
            .click();
        }
        // The current approved SO checkout uses its existing payment editor,
        // not the older standalone checkout's inline method buttons.
        const orderPayment = page.getByRole("button", { name: /^(New payment|UPI received)\b/ }),
          paymentAmount = order.lines.reduce((sum, line) => sum + line.quantity * line.estimatedRate, 0);
        await expect(
          orderPayment.or(
            page.getByRole("button", { name: "UPI", exact: true }),
          ),
        ).toBeVisible();
        if (await orderPayment.count()) {
          await orderPayment.click();
          const editor = page.getByRole("dialog", {
            name: "Payment",
            exact: true,
          });
          if (
            !(await editor
              .getByLabel("Payment method 1", { exact: true })
              .count())
          )
            await editor
              .getByRole("button", {
                name: "+ Add payment method",
                exact: true,
              })
              .click();
          await editor
            .getByLabel("Payment method 1", { exact: true })
            .selectOption("UPI");
          await editor
            .getByLabel("Amount received 1", { exact: true })
            .fill(String(paymentAmount));
          await editor
            .getByRole("button", { name: "Apply payment", exact: true })
            .click();
        } else
          await page.getByRole("button", { name: "UPI", exact: true }).click();
        await shot(`connected-order-${index}-checkout-real-price-tax`);
        await page
          .getByRole("button", { name: "Review invoice", exact: true })
          .click();
        const review = page.getByRole("dialog", { name: "Review invoice", exact: true });
        await expect(review).toBeVisible();
        const tender = review.locator(".tf-order-invoice-value").filter({
          has: page.getByText("UPI received", { exact: true }),
        });
        await expect(tender).toContainText("₹" + paymentAmount.toLocaleString("en-IN"));
        await shot(`connected-order-${index}-invoice-review`);
        const confirm = review.getByRole("button", {
          name: /Finalize invoice|Confirm.*invoice|Issue.*invoice/i,
        });
        await expect(confirm).toBeEnabled();
        await confirm.click();
        await expect(page.locator(".sales-v2-invoice-record")).toBeVisible();
        await shot(`connected-order-${index}-issued-actual-SI`);
        state = await actual(
          `/api/sales/fulfilment?entity=${entity}&order=${order.id}`,
        );
      }
      assert.equal(
        state.invoices.reduce((sum, row) => sum + row.quantity, 0),
        order.lines[0].quantity,
      );
      const visits = [...new Set(state.invoices.map((row) => row.visitId))];
      assert.equal(visits.length, 1, "One actual source invoice per order");
      await page.goto(`${base}/sales?visit=${visits[0]}&issued=1`);
      await expect(page.locator(".sales-v2-invoice-record")).toBeVisible();
      await shot(`connected-order-${index}-persisted-source-invoice`);
      if (state.invoices.some((row) => row.handed < row.quantity)) {
        await page.goto(
          `${base}/sales/orders/fulfilment?id=${order.id}&entity=${entity}&view=handover&visit=${visits[0]}`,
        );
        await expect(
          page.getByRole("heading", {
            name: "Record handover",
            exact: true,
          }),
        ).toBeVisible();
        await shot(`connected-order-${index}-handover-actual-SI`);
        const confirm = page.getByRole("button", {
          name: /Confirm final handover|Confirm .* handed over/,
        });
        await expect(confirm).toBeEnabled();
        await confirm.click();
        await expect(page).toHaveURL(
          new RegExp(`/sales/orders/fulfilment\\?id=${order.id}`),
        );
        await expect(
          page.getByRole("heading", { name: "Order fulfillment", exact: true }),
        ).toBeVisible();
        await shot(`connected-order-${index}-handover-acknowledged`);
      }
      state = await actual(
        `/api/sales/fulfilment?entity=${entity}&order=${order.id}`,
      );
      assert(state.invoices.every((row) => row.handed === row.quantity));
      await page.goto(
        `${base}/sales/orders/fulfilment?id=${order.id}&entity=${entity}`,
      );
      await expect(page.locator(".sales-v2-order-context")).toBeVisible();
      await shot(`connected-order-${index}-persisted-complete-fulfilment`);
      const beforeDetail = await protectedState();
      await page.goto(`${base}/sales/orders?id=${order.id}`);
      const linkedPlan = flow.results.completedProduction.plan || flow.results.completedProduction.order;
      assert(linkedPlan?.id, "Source API flow must identify the actual linked Production Order");
      const openPlan = page.getByRole("link", { name: "Open Production Order", exact: true });
      await expect(openPlan).toBeVisible();
      const link = new URL(await openPlan.getAttribute("href"), base);
      assert.equal(link.pathname, "/production");
      assert.equal(link.searchParams.get("order"), linkedPlan.id);
      assert.equal(link.searchParams.get("entity"), entity);
      assert.equal(link.searchParams.get("returnTo"), `/sales/orders?id=${order.id}`);
      await openPlan.click();
      await expect(page).toHaveURL(link.href);
      const detail = page.locator(".production-amendment-task");
      await expect(
        detail.locator('[data-figma-node="2774:6085"]'),
      ).toBeVisible();
      await expect(
        detail.getByRole("button", { name: "Edit order", exact: true }),
      ).toBeEnabled();
      await expect(page.locator(".production-plan-record")).toHaveCount(0);
      await shot(`C01-from-actual-Sales-order-${index}`);
      await detail
        .getByRole("button", { name: "Edit order", exact: true })
        .click();
      await expect(
        detail.getByLabel("Customer contact", { exact: true }),
      ).toBeVisible();
      await detail
        .getByLabel("Customer contact", { exact: true })
        .fill("Unsubmitted local draft");
      await detail.getByRole("button", { name: "Back", exact: true }).click();
      await expect(
        detail.locator('[data-figma-node="2774:6085"]'),
      ).toBeVisible();
      await detail.getByRole("button", { name: "Back", exact: true }).click();
      await expect(detail).toHaveCount(0);
      await expect(page).toHaveURL(`${base}/sales/orders?id=${order.id}`);
      assert.deepEqual(
        await protectedState(),
        beforeDetail,
        "C01 source navigation, Edit and Back change no persisted order/history/stock/custody/accounting/invoice",
      );
      await page.goto(
        `${base}/production?section=orders&entity=${entity}&order=${linkedPlan.id}`,
      );
      await expect(
        detail.locator('[data-figma-node="2774:6085"]'),
      ).toBeVisible();
      await expect(
        detail.getByRole("button", { name: "Edit order", exact: true }),
      ).toBeEnabled();
      await page.reload();
      await expect(
        detail.locator('[data-figma-node="2774:6085"]'),
      ).toBeVisible();
      await expect(
        detail.getByRole("button", { name: "Edit order", exact: true }),
      ).toBeEnabled();
      await shot(`C01-direct-reload-order-${index}`);
      assert.deepEqual(
        await protectedState(),
        beforeDetail,
        "Direct/reloaded C01 remains a read-only detail until explicit save",
      );
    }
    const rows = (
      await db.query(
        "select v.id,v.customer_id,v.total,v.paid,v.fulfilled,s.invoice_number,v.document from sales_visits v join sale_entries s on s.id=v.sale_id where v.business_id=$1 and v.status='confirmed' order by v.customer_id",
        [id(2)],
      )
    ).rows;
    assert.equal(rows.length, 2);
    assert.deepEqual(
      rows.map((row) => row.customer_id),
      [id(10), id(11)],
    );
    assert.equal(
      rows.reduce((sum, row) => sum + Number(row.total), 0),
      5250,
    );
    assert.equal(
      rows.reduce((sum, row) => sum + Number(row.paid), 0),
      5250,
    );
    assert(rows.every((row) => row.fulfilled));
    const stats = (
      await db.query(
        "select (select count(*) from job_issue_slips)::int issues,(select count(*) from job_receive_records)::int receipts,(select count(*) from sale_entries)::int invoices,(select coalesce(sum(quantity),0) from inventory_units where metadata->>'salesOrder' is not null and status in ('in_stock','reserved') and quantity>0) remaining_output,(select count(*) from inventory_units where metadata->>'salesOrder' is not null and status='sold')::int sold_pieces,(select coalesce(sum(quantity),0) from inventory_units where product_id=$1 and status='in_stock') raw_remaining",
        [id(20)],
      )
    ).rows[0];
    assert.equal(stats.issues, 1);
    assert.equal(stats.receipts, 2);
    assert.equal(stats.invoices, 2);
    assert.equal(Number(stats.remaining_output), 0);
    assert.equal(
      stats.sold_pieces,
      5,
      "Sold serial identities remain immutable audit records, not deleted or sold twice",
    );
    assert.equal(Number(stats.raw_remaining), 15);
    // useSalesVisit reconciles a new browser-created draft with the server. An
    // initial 404 is expected only if this same checkout saves, confirms, and
    // hands over an invoice for the original customer in the actual database.
    const expectedDraftLookups = failedResponses.filter(({ pendingDraft }) =>
      pendingDraft && checkoutDrafts.has(pendingDraft) &&
      rows.some((row) => row.id === pendingDraft &&
        row.customer_id === checkoutDrafts.get(pendingDraft) && row.fulfilled) &&
      ["save", "confirm", "handover"].every((action) =>
        completedVisitCommands.some((command) => command.id === pendingDraft && command.action === action)));
    const unexpectedResponses = failedResponses.filter((response) => !expectedDraftLookups.includes(response));
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpectedResponses, [], "Unexpected HTTP errors in connected two-order flow");
    fs.writeFileSync(
      `${out}/connected-results.json`,
      JSON.stringify(
        {
          captures,
          requests,
          errors,
          consoleHealth,
          failedResponses,
          expectedDraftLookups,
          unexpectedResponses,
          completedVisitCommands,
          metadataReads,
          stats,
          invoices: rows.map((row) => ({
            id: row.id,
            customer: row.customer_id,
            total: Number(row.total),
            paid: Number(row.paid),
            reference: row.invoice_number,
          })),
          proof:
            "Connected browser, actual Sales and Production APIs, native PostgreSQL. The local browser fixture supplies shell, authentication bootstrap, business naming and optional catalogue metadata GETs.",
        },
        null,
        2,
      ),
    );
    console.log(
      `PASS connected two-order Production→both SI→both physical handover: ${captures.length} current captures,actual JI/JR serial lineage,1050 explicit manager invoice rate+reviewed GST,5250 actual money,no double stock deduction,one issue/two receipts/two invoices. No hosted services.`,
    );
  } catch (error) {
    if (page) {
      await page.screenshot({ path: `${out}/connected-failure.png` });
      fs.writeFileSync(
        `${out}/connected-failure.json`,
        JSON.stringify(
          {
            url: page.url(),
            body: await page.locator("body").innerText(),
            requests,
            errors,
            consoleHealth,
            failedResponses,
            completedVisitCommands,
            checkoutDrafts: Object.fromEntries(checkoutDrafts),
            metadataReads,
            captures,
          },
          null,
          2,
        ),
      );
    }
    throw error;
  } finally {
    await context?.close();
    await browser.close();
    await db.end();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
