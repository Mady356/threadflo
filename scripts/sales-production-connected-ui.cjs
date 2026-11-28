/* Sole-agent combined acceptance. Every SO/PRD/JI/JR below is created through
 * the actual rendered UI → Next route → native PG contract. Only shell,
 * bootstrap and development identity reads are intercepted. No workflow row
 * is seeded, and a failed run retains its operation trace and browser state. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium, expect: nativeExpect } = require("@playwright/test");
const { Pool } = require("pg");
const { initialStore } = require("./fixtures/design-fidelity.cjs");
const base = process.env.BRIDGE_CONNECTED_BASE || "http://127.0.0.1:3210";
const database = process.env.THREADFLO_PRODUCTION_FIXTURE_DATABASE_URL || "";
const url = new URL(database);
const out =
  process.env.BRIDGE_CONNECTED_OUT ||
  "/private/tmp/threadflo-sales-v2-qa/production-bridge/combined-ui-c01";
assert.equal(base, "http://127.0.0.1:3210");
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.port, "55498");
assert.match(
  url.pathname,
  /^\/threadflo_production_fixture_sales_bridge_combined_ui_c0[1-4]$/,
);
assert(out.startsWith("/private/tmp/threadflo-sales-v2-qa/production-bridge/"));
fs.mkdirSync(out, { recursive: true });
const id = (n) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const entity = id(4),
  expect = nativeExpect.configure({ timeout: 30000 });
const traceFile = out + "/production-ui-trace.json";
const trace = fs.existsSync(traceFile)
  ? JSON.parse(fs.readFileSync(traceFile, "utf8"))
  : { database: url.pathname, requests: [], captures: [], assertions: [] };
assert.equal(trace.database, url.pathname);
const save = () => fs.writeFileSync(traceFile, JSON.stringify(trace, null, 2));
(async () => {
  const db = new Pool({ connectionString: database });
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  });
  const stateFile = out + "/production-browser-state.json";
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
    ...(fs.existsSync(stateFile) ? { storageState: stateFile } : {}),
    extraHTTPHeaders: {
      "x-sales-test-token": process.env.THREADFLO_SALES_TEST_TOKEN,
      "x-production-test-token": process.env.THREADFLO_PRODUCTION_TEST_TOKEN,
    },
  });
  const locations = [
    {
      id: id(5),
      company_entity_id: entity,
      name: "Main Godown",
      location_type: "store",
      is_default: true,
    },
    {
      id: id(6),
      company_entity_id: entity,
      name: "Back Godown",
      location_type: "warehouse",
    },
  ];
  const entities = [
    {
      id: entity,
      business_group_id: id(3),
      name: "Fictional bridge studio",
      gstin: "27AAACF1234A1Z3",
    },
  ];
  const user = {
    id: id(1),
    businessId: id(2),
    name: "Fictional owner",
    email: "bridge@example.invalid",
    role: "owner",
    source: "development",
  };
  const workspace = {
    user,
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
    users: [{ ...user, default_company_entity_id: entity }],
    activeUserId: id(1),
    activeEntityId: entity,
    products: [],
    itemMasters: [],
    inventoryUnits: [],
  };
  const page = await context.newPage(),
    errors = [],
    responses = [];
  page.setDefaultTimeout(30000);
  page.setDefaultNavigationTimeout(120000);
  await context.addCookies([
    { name: "satvaseekr_dev_auth", value: "1", url: base },
  ]);
  await context.addInitScript(
    ({ user, store }) => {
      localStorage.setItem("satvaseekr-dev-auth-user", JSON.stringify(user));
      localStorage.setItem(
        "satvaseekr_os_local_data_v1",
        JSON.stringify(store),
      );
    },
    { user, store },
  );
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", async (response) => {
    const request = response.request(),
      path = new URL(response.url()).pathname;
    if (!path.startsWith("/api/") || request.method() === "GET") return;
    try {
      const row = {
        path,
        status: response.status(),
        body: request.postDataJSON(),
        result: await response.json(),
      };
      trace.requests.push(row);
      responses.push(row);
      save();
    } catch {
      /* An interrupted response is proved by the retained request + DB checks below. */
    }
  });
  await page.route("**/*", (route) => {
    const path = new URL(route.request().url());
    if (path.origin !== base) return route.abort();
    if (path.pathname === "/api/workspace/bootstrap")
      return route.fulfill({ json: workspace });
    if (path.pathname === "/api/auth/me")
      return route.fulfill({ json: { user } });
    if (path.pathname === "/api/operational/query")
      return route.fulfill({ json: { data: store, complete: true } });
    return route.continue();
  });
  async function shot(name) {
    await page.evaluate(async () => {
      document.activeElement?.blur();
      await document.fonts.ready;
    });
    await page.screenshot({
      path: out + "/" + name + ".png",
      animations: "disabled",
    });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    if (!trace.captures.includes(name)) trace.captures.push(name);
    save();
  }
  async function actual(path) {
    const response = await context.request.get(base + path);
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  }
  const counts = async () =>
    (
      await db.query(
        "select (select count(*) from sales_orders)::int orders,(select count(*) from production_orders)::int plans,(select count(*) from job_issue_slips)::int issues,(select count(*) from job_receive_records)::int receipts,(select count(*) from inventory_movements)::int movements,(select coalesce(sum(quantity),0) from inventory_units where status='in_production') worker",
      )
    ).rows[0];
  try {
    const orders = [];
    for (const [index, quantity] of [2, 3].entries()) {
      const existing = (
        await db.query(
          "select document from sales_orders where customer_id=$1",
          [id(10 + index)],
        )
      ).rows;
      assert(existing.length <= 1);
      if (existing.length) {
        const order = existing[0].document;
        assert(
          trace.requests.some(
            (row) =>
              row.path === "/api/sales/orders" &&
              row.status === 200 &&
              row.body.order.id === order.id,
          ),
          "No seeded or unrelated SO accepted",
        );
        orders.push(order);
        continue;
      }
      await page.goto(base + "/sales/orders?new=1&custom=1");
      let sheet = page.getByRole("dialog", {
        name: "Custom item",
        exact: true,
      });
      await expect(sheet).toBeVisible();
      await sheet
        .getByLabel("Custom item name", { exact: true })
        .fill("Fictional custom lehenga");
      await sheet
        .getByLabel("Custom quantity", { exact: true })
        .fill(String(quantity));
      await sheet
        .getByLabel("Requested changes", { exact: true })
        .fill("Original customer " + index + " instructions");
      await sheet.getByRole("button", { name: "Make", exact: true }).click();
      await sheet.getByLabel("Quoted price", { exact: true }).fill("1050");
      await sheet
        .getByRole("button", { name: /Reference design.*Edit/ })
        .click();
      sheet = page.getByRole("dialog", {
        name: "Reference design",
        exact: true,
      });
      await sheet
        .getByLabel("Reference code", { exact: true })
        .fill("REF-LH12");
      await sheet
        .getByLabel("Requested colour", { exact: true })
        .fill("Maroon");
      await sheet.getByLabel("Requested size", { exact: true }).fill("M");
      await sheet.getByRole("button", { name: "Done", exact: true }).click();
      await page
        .getByRole("button", { name: "Save custom item", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Choose customer", exact: true })
        .click();
      await page
        .getByLabel("Search by name or phone", { exact: true })
        .fill("Fictional customer " + (index ? "B" : "A"));
      await page
        .locator(".sv-customer-results button")
        .filter({ hasText: "Fictional customer " + (index ? "B" : "A") })
        .click();
      await page
        .getByRole("button", { name: "Use this customer", exact: true })
        .click();
      await shot("SO-" + index + "-before-save");
      await page
        .getByRole("button", { name: "Save sales order", exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "Order details", exact: true }),
      ).toBeVisible();
      const order = (
        await db.query(
          "select document from sales_orders where customer_id=$1",
          [id(10 + index)],
        )
      ).rows[0].document;
      assert.equal(order.lines.length, 1);
      assert.equal(order.lines[0].quantity, quantity);
      assert.equal(order.lines[0].code, "REF-LH12");
      assert.equal(order.lines[0].fulfilment, "Make");
      orders.push(order);
      await shot("SO-" + index + "-actual-saved");
    }
    assert.equal((await counts()).movements, 0);
    let plans = (await db.query("select document from production_orders")).rows;
    assert(plans.length <= 1);
    if (!plans.length) {
      await page.goto(base + "/production?section=orders&entity=" + entity);
      await page
        .getByRole("button", { name: "New Production Order", exact: true })
        .click();
      await page.getByRole("button", { name: /From Sales Orders/ }).click();
      for (const order of orders)
        await page
          .getByRole("checkbox", {
            name: order.reference + " Fictional custom lehenga",
            exact: true,
          })
          .click();
      await shot("PRD-two-original-source-selections");
      await page
        .getByRole("button", { name: "Continue with 2 lines", exact: true })
        .click();
      await page
        .getByLabel("Production Order name", { exact: true })
        .fill("Fictional two-customer batch");
      await page
        .getByLabel("Production work type", { exact: true })
        .fill("Stitching");
      await shot("PRD-batch-before-confirm");
      await page
        .getByRole("button", { name: "Create Production Order", exact: true })
        .click();
      // The saved confirmation identifies the new source-linked plan.
      await expect(
        page.getByRole("heading", {
          name: "Production Order",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByText("No Job Issue yet", { exact: true }),
      ).toBeVisible();
      await expect(page.locator('[data-figma-node="2774:6085"]')).toHaveCount(
        0,
      );
      plans = (await db.query("select document from production_orders")).rows;
      await shot("PRD-actual-source-linked-created");
    }
    let plan = plans[0].document;
    await page.goto(
      `${base}/production?section=orders&entity=${entity}&order=${plan.id}`,
    );
    await expect(
      page.getByRole("heading", { name: "Production Order", exact: true }),
    ).toBeVisible();
    if (
      !(
        await db.query(
          "select id from production_jobs where workspace->'orderGroups' @> $1::jsonb",
          [JSON.stringify([{ orderId: plan.id }])],
        )
      ).rows.length
    )
      await expect(
        page.getByRole("button", { name: "Request change", exact: true }),
      ).toBeDisabled();
    assert(
      trace.requests.some(
        (row) =>
          row.path === "/api/production/orders" &&
          row.status === 200 &&
          row.result.order.id === plan.id,
      ),
    );
    assert.equal(plan.sourceAllocations.length, 2);
    assert.deepEqual(
      plan.sourceAllocations.map((row) => row.orderId).sort(),
      orders.map((row) => row.id).sort(),
    );
    assert.equal((await counts()).movements, 0);
    if (/combined_ui_c0[2-4]$/.test(url.pathname)) {
      trace.planEdits ||= [];
      for (let index = 0; index < 2; index++) {
        let command = trace.planEdits[index]?.request;
        if (!command) {
          const current = await actual(
            `/api/production/orders/amendments?entity=${entity}&order=${plan.id}`,
          );
          assert.equal(current.issues.length, 0);
          command = {
            version: 1,
            entity,
            orderId: plan.id,
            operationId: crypto.randomUUID(),
            revision: current.order.revision,
            action: "edit",
            due: current.order.due,
            contact: "Fictional Production contact",
            internalNotes: "Source-linked unissued quantity review",
            items: current.order.items.map((item, n) => ({
              id: item.id,
              description: item.description,
              instructions: item.instructions.text,
              quantity: n === 0 ? (index === 0 ? 1 : 2) : item.quantity,
            })),
          };
          trace.planEdits[index] = { request: command };
          save();
        }
        const response = await context.request.post(
          base + "/api/production/orders/amendments",
          { data: command },
        );
        assert.equal(response.status(), 200, await response.text());
        const result = await response.json();
        assert.equal(result.operationId, command.operationId);
        assert.equal(result.order.revision, command.revision + 1);
        trace.planEdits[index].result = result;
        save();
        plan = (
          await db.query("select document from production_orders where id=$1", [
            plan.id,
          ])
        ).rows[0].document;
      }
      assert.deepEqual(
        (
          await db.query(
            "select document from sales_orders order by customer_id",
          )
        ).rows.map((row) => row.document),
        orders,
        "Production edits preserve both actual original Sales Orders byte-for-byte",
      );
      assert.equal(
        (await counts()).movements,
        0,
        "Editing unissued source allocations never moves stock",
      );
      assert.deepEqual(
        plan.items.map((item) => item.quantity),
        [2, 3],
      );
      trace.assertions.push(
        "Actual source-linked unissued quantity decreased/restored under source locks; original Sales Orders and stock unchanged",
      );
      save();
    }
    let jobs = (await db.query("select workspace from production_jobs")).rows;
    assert(jobs.length <= 1);
    if (!jobs.length) {
      await page.goto(base + "/production?entity=" + entity);
      await page
        .getByRole("button", { name: "New Job Issue", exact: true })
        .click();
      let task = page.getByRole("dialog", { name: "Job Issue", exact: true });
      if (
        await task
          .getByRole("button", { name: /Fictional bridge Workshop.*Edit/ })
          .count()
      )
        await task
          .getByRole("button", { name: /Fictional bridge Workshop.*Edit/ })
          .click();
      await task
        .getByLabel("Issue name", { exact: true })
        .fill("Fictional two-customer batch");
      await task
        .getByLabel("Issue source location", { exact: true })
        .selectOption(id(5));
      await task
        .getByRole("button", {
          name: /Karigar (Search name or phone|Fictional bridge Workshop)/,
        })
        .click();
      let sheet = page.getByRole("dialog", {
        name: "Select karigar",
        exact: true,
      });
      await sheet
        .getByRole("button", { name: /Fictional bridge Workshop/ })
        .click();
      await sheet
        .getByRole("button", {
          name: "Use selected karigar",
          exact: true,
        })
        .click();
      if (
        await task.getByLabel("Find Production Order", { exact: true }).count()
      ) {
        await task.getByLabel("Find Production Order", { exact: true }).click();
        sheet = page.getByRole("dialog", {
          name: "Select Production Orders",
          exact: true,
        });
        await sheet
          .getByRole("button", { name: new RegExp(plan.reference) })
          .click();
        await sheet.getByRole("button", { name: "Add selected orders", exact: true }).click();
      } else
        await task
          .getByRole("button", { name: "Done editing", exact: true })
          .click();
      for (const item of plan.items) {
        await task
          .getByRole("button", { name: "Add material", exact: true })
          .click();
        sheet = page.getByRole("dialog", { name: "Add material", exact: true });
        await sheet
          .getByRole("button")
          .filter({ hasText: "Fictional cotton production input" })
          .click();
        await sheet
          .getByLabel("For planned item", { exact: true })
          .selectOption(item.id);
        await sheet
          .getByLabel("Send material quantity", { exact: true })
          .fill(String(item.quantity));
        await sheet
          .getByRole("button", { name: "Add to Job Issue", exact: true })
          .click();
      }
      assert.equal((await counts()).movements, 0);
      await shot("JI-two-explicit-source-allocations");
      await task
        .getByRole("button", { name: "Confirm Job Issue", exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "Job Issue recorded", exact: true }),
      ).toBeVisible();
      jobs = (await db.query("select workspace from production_jobs")).rows;
      await shot("JI-actual-worker-custody");
    }
    let job = jobs[0].workspace;
    assert.equal(job.inputs.length, 2);
    assert.equal(new Set(job.inputs.map((row) => row.orderItemId)).size, 2);
    assert(
      trace.requests.some(
        (row) =>
          row.path === "/api/production/workspace" &&
          row.status === 200 &&
          row.body.command.action === "issue" &&
          row.result.job.id === job.id,
      ),
    );
    const originalSnapshots = JSON.stringify(job.orderGroups);
    for (
      let receipt = Number((await counts()).receipts);
      receipt < 2;
      receipt++
    ) {
      await page.goto(base + "/production?entity=" + entity);
      await page
        .locator(".production-job-list")
        .getByRole("button", { name: "Receive", exact: true })
        .click();
      const task = page.getByRole("dialog", {
        name: "Job Receive",
        exact: true,
      });
      await expect(task).toBeVisible();
      const rows = receipt
        ? plan.items.map((item) => ({
            item,
            quantity: item.quantity - (item.id === plan.items[0].id ? 1 : 0),
          }))
        : [{ item: plan.items[0], quantity: 1 }];
      for (const row of rows) {
        await task
          .getByRole("button", { name: "Add finished item", exact: true })
          .click();
        const sheet = page.getByRole("dialog", {
          name: "Add finished item",
          exact: true,
        });
        await sheet
          .getByLabel("Original planned item", { exact: true })
          .selectOption(job.orderGroups[0].id + ":" + row.item.id);
        await sheet
          .locator(".pr-output-variant-picker")
          .getByRole("textbox")
          .fill("REF-LH12");
        await sheet
          .getByRole("button", { name: /Fictional custom lehenga/ })
          .click();
        await sheet
          .getByRole("button", { name: "Add finished item", exact: true })
          .click();
        await task
          .getByLabel("Fictional custom lehenga received quantity", {
            exact: true,
          })
          .last()
          .fill(String(row.quantity));
      }
      const used = task.getByLabel("Fictional cotton production input used", {
        exact: true,
      });
      await used.nth(0).fill("1");
      await used.nth(1).fill(receipt ? "3" : "0");
      await shot(
        receipt
          ? "JR-final-original-materials"
          : "JR-partial-original-materials",
      );
      const before = await counts();
      await task
        .getByRole("button", { name: "Review Job Receive", exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "Review Job Receive", exact: true }),
      ).toBeVisible();
      const reviewed = await counts();
      assert.deepEqual(
        reviewed,
        before,
        "Review/identity preparation never posts stock",
      );
      const linkedReview = page.locator('[data-figma-node="2957:29820"] .production-linked-receipt');
      const reviewedCodes = receipt ? (await linkedReview.innerText()).match(/UF-[A-F0-9]{32}/g) || [] : [];
      if (receipt) {
        assert.equal(reviewedCodes.length, rows.reduce((n, row) => n + row.quantity, 0));
        assert.equal(new Set(reviewedCodes).size, reviewedCodes.length);
        await expect(linkedReview.getByText("0 outstanding", { exact: true })).toBeVisible();
      }
      await shot(
        receipt
          ? "JR-final-exact-future-identities"
          : "JR-partial-exact-future-identities",
      );
      if (receipt) {
        await page.route(
          "**/api/production/receive-batch",
          async (route) => {
            const original = route.request().postDataJSON();
            trace.interruptedOriginal = original;
            save();
            const response = await route.fetch();
            assert.equal(response.status(), 200, await response.text());
            await route.abort("failed");
            await page.unroute("**/api/production/receive-batch");
          },
          { times: 1 },
        );
      }
      await page
        .getByRole("button", { name: "Confirm Job Receive", exact: true })
        .click();
      if (receipt) {
        const retry = page.getByRole("button", {
          name: "Retry original confirmation",
          exact: true,
        });
        await expect(retry).toBeEnabled();
        assert.equal(
          Number((await counts()).receipts),
          2,
          "Lost reply committed exactly one final receipt",
        );
        await shot("JR-lost-final-response-retained");
        await retry.click();
      }
      await expect(
        page.getByRole("heading", { name: "Job receipt", exact: true }),
      ).toBeVisible();
      assert.equal(Number((await counts()).receipts), receipt + 1);
      job = (await db.query("select workspace from production_jobs")).rows[0]
        .workspace;
      assert.equal(
        JSON.stringify(job.orderGroups),
        originalSnapshots,
        "Issued source snapshots remain byte-identical",
      );
      assert.equal(Number((await counts()).worker), receipt ? 0 : 4);
      if (receipt) {
        const linkedRecord = page.locator('[data-figma-node="2957:29871"] .production-linked-receipt');
        const recordedCodes = await linkedRecord.locator(".production-linked-item strong").allTextContents();
        assert.deepEqual(recordedCodes.sort(), [...reviewedCodes].sort());
        const destinations = await linkedRecord.getByRole("link", { name: /Linked Sales Order/ }).evaluateAll(links =>
          links.map(link => new URL(link.href).searchParams.get("id")).sort()
        );
        assert.deepEqual(destinations, orders.map(order => order.id).sort());
        const posted = await db.query("select barcode from inventory_units where barcode = any($1::text[])", [recordedCodes]);
        assert.deepEqual(posted.rows.map(row => row.barcode).sort(), recordedCodes);
      }
      await shot(
        receipt
          ? "JR-final-recovered-original-ack"
          : "JR-partial-stock-with-custody-balance",
      );
      await page
        .getByRole("button", { name: "Done", exact: true })
        .click();
      await context.storageState({ path: stateFile });
    }
    const stocks = (
      await db.query(
        "select id,barcode,quantity,metadata from inventory_units where metadata->>'salesOrder' is not null order by id",
      )
    ).rows;
    assert.equal(stocks.length, 5);
    assert.equal(new Set(stocks.map((row) => row.barcode)).size, 5);
    for (const order of orders)
      assert.equal(
        stocks.filter((row) => row.metadata.salesOrder === order.id).length,
        order.lines[0].quantity,
      );
    assert.equal(
      Number(
        (
          await db.query("select quantity from inventory_units where id=$1", [
            id(23),
          ])
        ).rows[0].quantity,
      ),
      15,
    );
    assert.deepEqual(errors, []);
    trace.assertions = [
      "Two actual browser-created SOs",
      "Shared atomic PRD with two original source lines",
      "No stock effect until issue",
      "One JI and two distinct material allocations from the same lot",
      "5m actual worker custody",
      "Read-only output identity preparation",
      "Partial receipt leaves4m at worker",
      "Final receipt returns0m balance",
      "Lost final response retries original command without duplicate receipt",
      "Five permanent distinct original-order-bound physical identities",
      "Original issued snapshots immutable",
    ];
    save();
    fs.writeFileSync(
      out + "/actual-flow.json",
      JSON.stringify(
        {
          database: url.pathname,
          results: { completedProduction: { orders, job, stocks } },
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS actual browser→Next→native PG: two SOs→shared PRD→one JI→5m custody→partial/final JR→five exact original-order-bound identities; lost final reply recovered once.",
    );
  } catch (error) {
    await shot("production-connected-failure");
    fs.writeFileSync(
      out + "/production-connected-failure.json",
      JSON.stringify(
        {
          url: page.url(),
          body: await page.locator("body").innerText(),
          errors,
          responses,
        },
        null,
        2,
      ),
    );
    throw error;
  } finally {
    await context.storageState({ path: stateFile });
    await context.close();
    await browser.close();
    await db.end();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
