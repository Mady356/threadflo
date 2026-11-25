/* F33–F39 real operational routes with explicitly fictional HTTP. The separate
 * combined native/API/browser fixture proves actual stock and invoice writes. */
const assert = require("node:assert/strict"),
  fs = require("node:fs");
const { chromium, expect: nativeExpect } = require("@playwright/test");
const fixture = require("./fixtures/design-fidelity.cjs"),
  { fulfilmentFixture } = require("./fixtures/sales-fulfilment-v2.cjs");
const { reviewedOutputIdentities } = require("tsx/cjs/api").require(
  "../lib/server/production-output-identities.ts",
  __filename,
);
const expect = nativeExpect.configure({ timeout: 30000 }),
  base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = "/private/tmp/threadflo-sales-v2-qa/production-bridge";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
fs.mkdirSync(out, { recursive: true });
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  const captures = [],
    errors = [],
    consoleHealth = [],
    writes = [];
  try {
    async function setup(stage = "held") {
      const state = fulfilmentFixture(stage),
        order = state.state.order,
        custom = order.lines.find((line) => line.fulfilment === "Make"),
        source = {
          id: order.id,
          sourceKind: "order",
          reference: order.reference,
          revision: order.revision,
          customer: order.customer.name,
          neededBy: order.neededBy,
          lines: [{ ...custom, planned: 0 }],
        };
      const plan = {
        id: fixture.id(2460),
        entity: fixture.entity,
        reference: "PRD-312",
        name: "Aditi · custom garments",
        workType: "Stitching",
        due: "",
        revision: 1,
        status: "planned",
        planningVersion: 2,
        sourceAllocations: [
          {
            orderId: order.id,
            lineId: custom.id,
            revision: order.revision,
            itemId: fixture.id(38001),
            quantity: 2,
            reference: order.reference,
            customer: order.customer,
          },
        ],
        items: [
          {
            id: fixture.id(38001),
            description: custom.name,
            quantity: 2,
            unit: "pcs",
            instructions: {
              text: "Maroon · full sleeves · floor length",
              version: 1,
              attachmentIds: [],
              sourceLineId: custom.id,
              sourceRevision: order.revision,
              sourceSnapshot: custom,
            },
          },
        ],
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
              role: "owner",
              name: "Fictional owner",
              email: "fixture@example.invalid",
              source: "development",
            }),
          );
          localStorage.setItem(
            "satvaseekr_os_local_data_v1",
            JSON.stringify(store),
          );
        },
        { store: fixture.initialStore },
      );
      const page = await context.newPage();
      page.setDefaultTimeout(30000);
      page.setDefaultNavigationTimeout(120000);
      await page.clock.setFixedTime(new Date("2026-11-22T10:00:00Z"));
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => {
        if (["error", "warning"].includes(m.type()))
          consoleHealth.push(m.text());
      });
      const flags = {
        saved: false,
        failure: "",
        foreign: false,
        lost: false,
        denied: false,
        original: null,
        productMode: "valid",
        productGate: null,
        receiptRequests: [],
        prepared: null,
      };
      const job = structuredClone(fixture.jobs[0]);
      Object.assign(job, {
        reference: "JI-612",
        worker: fixture.id(40),
        process: "Stitching",
        name: "Custom lehengas",
        receiptWorkflowVersion: 2,
        receiptReconciliation: "incremental",
        rate: {
          status: "to_agree",
          rate: null,
          basis: "accepted",
          due: "approval",
          approved: 0,
          version: 1,
        },
      });
      job.orderGroups[0].snapshot = plan;
      job.orderGroups[0].orderId = plan.id;
      job.inputs = [
        {
          ...job.inputs[0],
          name: "Production inputs",
          quantity: 2,
          orderItemId: plan.items[0].id,
        },
      ];
      job.outputs = [];
      const production = {
        ...fixture.production,
        jobs: [job],
        workers: [
          {
            id: job.worker,
            name: "Workshop",
            party_type: "karigar",
            metadata: {},
          },
        ],
      };
      await page.route("**/*", async (route) => {
        const req = route.request(),
          url = new URL(req.url());
        if (url.origin !== base) return route.abort();
        if (!url.pathname.startsWith("/api/")) return route.continue();
        if (url.pathname === "/api/workspace/bootstrap")
          return route.fulfill({
            json: {
              user: { id: "u-owner", role: "owner" },
              business: fixture.initialStore.businessGroup,
              entities: fixture.initialStore.companyEntities,
              locations: fixture.locations,
              activeEntityId: fixture.entity,
            },
          });
        if (url.pathname === "/api/production/home")
          return route.fulfill({ json: production });
        if (url.pathname.startsWith("/api/production/jobs/"))
          return route.fulfill({ json: { ...production, job } });
        if (url.pathname === "/api/production/orders/history")
          return route.fulfill({ json: { jobs: [], next: null } });
        if (url.pathname === "/api/production/orders/amendments") {
          assert.equal(req.method(), "GET");
          assert.equal(
            production.jobs.length,
            0,
            "These two source-entry cases explicitly have no Job Issue",
          );
          return route.fulfill({
            json: {
              version: 1,
              order: plan,
              issues: [],
              requests: [],
              items: plan.items.map((item) => ({
                id: item.id,
                issued: 0,
                unissued: item.quantity,
                ambiguous: false,
              })),
            },
          });
        }
        if (url.pathname === "/api/production/orders") {
          if (req.method() === "GET")
            return route.fulfill({
              json: {
                orders: flags.saved || url.searchParams.has("id") ? [plan] : [],
                pending: flags.saved ? [] : [source],
              },
            });
          const body = req.postDataJSON();
          writes.push(body);
          if (flags.original) assert.deepEqual(body, flags.original);
          else flags.original = body;
          assert.equal(body.planLines.length, 1);
          assert.equal(body.planLines[0].lineId, custom.id);
          assert.equal(body.workType, "Stitching");
          assert.equal(body.planLines[0].quantity, 2);
          if (flags.denied)
            return route.fulfill({
              status: 403,
              json: {
                error:
                  "Fictional permission changed; original request retained",
              },
            });
          flags.saved = true;
          state.state.overview = {
            plans: [
              {
                lineId: custom.id,
                quantity: 2,
                productionOrderId: plan.id,
                reference: plan.reference,
                issued: false,
              },
            ],
            workState: { unplanned: 0 },
          };
          if (flags.lost)
            return route.fulfill({
              status: 503,
              json: {
                error: "Fictional lost acknowledgement; retry original plan",
              },
            });
          return route.fulfill({ json: { order: plan } });
        }
        if (url.pathname === "/api/sales/fulfilment") {
          if (flags.failure)
            return route.fulfill({
              status: 503,
              json: { error: flags.failure },
            });
          const value = structuredClone(state.state);
          if (flags.foreign) value.order.id = fixture.id(38999);
          return route.fulfill({ json: value });
        }
        if (
          url.pathname.includes("/evidence") ||
          url.pathname.endsWith("/media")
        )
          return route.fulfill({
            json: { version: 1, attachments: [], assets: [] },
          });
        if (url.pathname === "/api/production/products/search") {
          assert.equal(url.searchParams.get("entity"), fixture.entity);
          if (flags.productGate) await flags.productGate;
          if (flags.productMode === "error")
            return route.fulfill({
              status: 503,
              json: { error: "Fictional Item Master search unavailable" },
            });
          if (flags.productMode === "empty")
            return route.fulfill({ json: { products: [], next: null } });
          if (flags.productMode === "malformed")
            return route.fulfill({
              json: {
                products: [
                  {
                    id: fixture.products[0].id,
                    title: "Malformed master",
                    metadata: { colour: 42 },
                  },
                ],
                next: null,
              },
            });
          return route.fulfill({
            json: {
              products: [
                {
                  ...fixture.products[0],
                  title: "Actual Maroon M",
                  colour: "Maroon",
                  metadata: {
                    colour: "Maroon",
                    size: "M",
                    business_product_code: "ACTUAL-MAROON-M",
                  },
                },
              ],
              next: null,
            },
          });
        }
        if (url.pathname === "/api/production/receive-batch/prepare") {
          const body = req.postDataJSON();
          flags.prepared = {
            ...body,
            version: 1,
            commands: body.commands.map((command) => ({
              ...command,
              payload: {
                ...command.payload,
                identityReview: reviewedOutputIdentities(
                  {
                    business: "fictional-business",
                    group: "fictional-group",
                    entity: fixture.entity,
                  },
                  command,
                ),
              },
            })),
          };
          return route.fulfill({ json: flags.prepared });
        }
        if (url.pathname === "/api/production/receive-batch") {
          flags.receiptRequests.push(req.postDataJSON());
          return route.fulfill({
            status: 503,
            json: {
              error:
                "Fictional receipt acknowledgement unavailable; original retained",
            },
          });
        }
        assert.equal(req.method(), "GET", url.pathname);
        return route.fulfill({ json: {} });
      });
      return { context, page, state, source, plan, flags, job, production };
    }
    async function shot(page, name) {
      await page.evaluate(() => {
        document.activeElement?.blur();
        return document.fonts.ready;
      });
      await page
        .locator("dialog[open] img")
        .evaluateAll((images) =>
          Promise.all(images.map((image) => image.decode())),
        );
      assert(
        await page
          .locator("dialog[open] img")
          .evaluateAll((images) =>
            images.every((image) => image.complete && image.naturalWidth > 0),
          ),
        "Native action icons must decode before a parity capture",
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
      captures.push(name);
    }
    for (const [stage, name] of [
      ["held", "F37"],
      ["handed", "F38"],
    ]) {
      const { context, page, state, flags } = await setup(stage),
        order = state.state.order;
      await page.goto(
        `${base}/production?section=orders&entity=${fixture.entity}&sourceOrder=${order.id}&sourceContext=fulfilment`,
      );
      const task = page.locator(".fulfilment-demand-plan");
      await expect(
        task.getByRole("heading", { name: "Plan production", exact: true }),
      ).toBeVisible();
      await expect(
        task.getByText("Ready-made · 3 pieces", { exact: true }),
      ).toBeVisible();
      await expect(
        task.getByRole("button", {
          name: "Create Production Order",
          exact: true,
        }),
      ).toBeEnabled();
      await shot(page, name);
      assert.equal(writes.length, stage === "held" ? 0 : 1);
      await task
        .getByRole("button", { name: "Create Production Order", exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "Work type", exact: true }),
      ).toBeVisible();
      await expect(
        page.locator(".tf-sheet").getByRole("button", {
          name: "Create Production Order",
          exact: true,
        }),
      ).toBeDisabled();
      await shot(page, `${name}-actual-work-required`);
      await page
        .getByRole("textbox", { name: "Work type", exact: true })
        .fill("Stitching");
      await page
        .locator(".tf-sheet")
        .getByRole("button", { name: "Create Production Order", exact: true })
        .click();
      await expect(page).toHaveURL(
        new RegExp(`/sales/orders/fulfilment\\?id=${order.id}`),
      );
      await expect(
        page
          .locator(".sales-v2-fulfilment-overview")
          .getByRole("link", { name: "View Production Order", exact: true }),
      ).toBeVisible();
      await shot(
        page,
        stage === "handed" ? "F39" : "F37-saved-actual-fulfilment",
      );
      assert(flags.saved);
      await context.close();
    }
    {
      const { context, page, state, flags } = await setup();
      flags.failure = "Fictional original source unavailable";
      await page.goto(
        `${base}/production?section=orders&entity=${fixture.entity}&sourceOrder=${state.state.order.id}&sourceContext=fulfilment`,
      );
      const task = page.locator(".fulfilment-demand-plan");
      await expect(
        task.getByRole("button", { name: "Retry source" }),
      ).toBeVisible();
      await expect(
        task.getByRole("button", {
          name: "Create Production Order",
          exact: true,
        }),
      ).toBeDisabled();
      await shot(page, "F37-source-error");
      flags.failure = "";
      flags.foreign = true;
      await task.getByRole("button", { name: "Retry source" }).click();
      await expect(task.getByRole("alert")).toContainText(
        "could not be verified",
      );
      await expect(
        task.getByRole("button", {
          name: "Create Production Order",
          exact: true,
        }),
      ).toBeDisabled();
      await shot(page, "F37-foreign-source-rejected");
      flags.foreign = false;
      await task.getByRole("button", { name: "Retry source" }).click();
      await expect(task.getByText("Ready-made · 3 pieces")).toBeVisible();
      await page.setViewportSize({ width: 320, height: 568 });
      await shot(page, "F37-short-320");
      await expect(
        task.getByRole("button", {
          name: "Create Production Order",
          exact: true,
        }),
      ).toBeInViewport();
      await task.getByRole("button", { name: "Back", exact: true }).click();
      await expect(page).toHaveURL(/sales\/orders\/fulfilment/);
      await context.close();
    }
    {
      const { context, page, state, flags } = await setup();
      const cache = `threadflo:demand-plan:v1:u-owner:${fixture.entity}`;
      flags.lost = true;
      await page.goto(
        `${base}/production?section=orders&entity=${fixture.entity}&sourceOrder=${state.state.order.id}&sourceContext=fulfilment`,
      );
      await page
        .locator(".fulfilment-demand-plan")
        .getByRole("button", { name: "Create Production Order", exact: true })
        .click();
      await page
        .getByRole("textbox", { name: "Work type", exact: true })
        .fill("Stitching");
      await page
        .locator(".tf-sheet")
        .getByRole("button", { name: "Create Production Order", exact: true })
        .click();
      await expect(
        page.getByText("Planning result not confirmed", { exact: true }),
      ).toBeVisible();
      await expect(page.locator(".production-error[role=alert]")).toContainText(
        "lost acknowledgement",
      );
      const retained = await page.evaluate(
        (key) => localStorage.getItem(key),
        cache,
      );
      assert.deepEqual(JSON.parse(retained).pending, flags.original);
      await shot(page, "F37-unknown-retains-original");
      flags.denied = true;
      await page
        .getByRole("button", {
          name: "Check / retry original plan",
          exact: true,
        })
        .click();
      await expect(page.locator(".production-error[role=alert]")).toContainText(
        "permission changed",
      );
      assert.deepEqual(
        JSON.parse(
          await page.evaluate((key) => localStorage.getItem(key), cache),
        ).pending,
        flags.original,
      );
      await shot(page, "F37-unknown-then403-preserves-request");
      await page.reload();
      await expect(
        page.getByRole("button", {
          name: "Check / retry original plan",
          exact: true,
        }),
      ).toBeVisible();
      assert.equal(
        flags.saved,
        true,
        "Already saved plan is absent from pending-demand projection on reload",
      );
      assert.deepEqual(
        JSON.parse(
          await page.evaluate((key) => localStorage.getItem(key), cache),
        ).pending,
        flags.original,
      );
      await shot(page, "F37-unknown-reload-with-no-pending-demand");
      flags.denied = false;
      flags.lost = false;
      await page
        .getByRole("button", {
          name: "Check / retry original plan",
          exact: true,
        })
        .click();
      await expect(page).toHaveURL(
        new RegExp(`/sales/orders/fulfilment\\?id=${state.state.order.id}`),
      );
      await expect(
        page.getByRole("link", { name: "View Production Order", exact: true }),
      ).toBeVisible();
      assert.equal(
        await page.evaluate((key) => localStorage.getItem(key), cache),
        null,
      );
      await shot(page, "F37-original-acknowledged-returns-to-source");
      await context.close();
    }
    {
      const { context, page, job, flags } = await setup();
      let release;
      flags.productGate = new Promise((resolve) => {
        release = resolve;
      });
      await page.goto(`${base}/production?entity=${fixture.entity}`);
      await page
        .getByRole("button", { name: "Receive", exact: true })
        .first()
        .click();
      await page
        .getByRole("button", { name: "Add finished item", exact: true })
        .click();
      const sheet = page.getByRole("dialog", {
          name: "Add finished item",
          exact: true,
        }),
        picker = sheet.locator(".pr-output-variant-picker");
      await sheet
        .getByRole("combobox", { name: "Original planned item" })
        .selectOption(
          `${job.orderGroups[0].id}:${job.orderGroups[0].snapshot.items[0].id}`,
        );
      await expect(
        picker.getByText("Searching…", { exact: true }),
      ).toBeVisible();
      await expect(
        sheet.getByRole("button", { name: "Add finished item", exact: true }),
      ).toBeDisabled();
      await shot(page, "F34-master-search-loading");
      flags.productMode = "error";
      release();
      flags.productGate = null;
      await expect(picker.getByRole("alert")).toContainText(
        "search unavailable",
      );
      await shot(page, "F34-master-search-error");
      flags.productMode = "empty";
      await picker
        .getByRole("button", { name: "Retry search", exact: true })
        .click();
      await expect(
        picker.getByText("No matching Item Master variants.", { exact: true }),
      ).toBeVisible();
      await shot(page, "F34-master-search-empty");
      flags.productMode = "malformed";
      await picker.getByRole("textbox").fill("Malformed");
      await expect(picker.getByRole("alert")).toContainText(
        "could not be verified",
      );
      await expect(picker.locator(".retail-row")).toHaveCount(0);
      await expect(
        sheet.getByRole("button", { name: "Add finished item", exact: true }),
      ).toBeDisabled();
      await shot(page, "F34-malformed-master-rejected");
      flags.productMode = "valid";
      await picker
        .getByRole("button", { name: "Retry search", exact: true })
        .click();
      await picker.getByRole("button", { name: /Actual Maroon M/ }).click();
      await expect(
        sheet.getByRole("button", { name: "Add finished item", exact: true }),
      ).toBeEnabled();
      await shot(page, "F34-actual-master-variant-selected");
      // A changed query disables stale selectable rows before debounce/fetch.
      flags.productGate = new Promise((resolve) => {
        release = resolve;
      });
      await picker.getByRole("textbox").fill("Different query");
      await expect(
        picker.getByRole("button", { name: /Actual Maroon M/ }),
      ).toBeDisabled();
      release();
      flags.productGate = null;
      await expect(
        picker.getByRole("button", { name: /Actual Maroon M/ }),
      ).toBeEnabled();
      await sheet
        .getByRole("button", { name: "Add finished item", exact: true })
        .click();
      await page
        .getByRole("spinbutton", {
          name: "Production inputs used",
          exact: true,
        })
        .fill("1");
      await page
        .getByRole("button", { name: "Review Job Receive", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Confirm Job Receive", exact: true })
        .click();
      await expect(page.locator(".production-error[role=alert]")).toContainText(
        "original retained",
      );
      assert.equal(flags.receiptRequests.length, 1);
      const output = flags.receiptRequests[0].commands[0].payload.outputs[0];
      assert.equal(output.productId, fixture.products[0].id);
      assert.equal(output.colour, "Maroon");
      assert.equal(output.size, "M");
      assert.equal(output.orderItemId, job.orderGroups[0].snapshot.items[0].id);
      await shot(page, "F34-verified-variant-in-retained-command");
      assert(flags.receiptRequests[0].commands[0].payload.identityReview);
      const retainedKey = `threadflo:incremental-receive:v2:u-owner:${fixture.entity}:${job.id}`;
      const retainedRaw = await page.evaluate(
        (key) => localStorage.getItem(key),
        retainedKey,
      );
      assert.deepEqual(
        JSON.parse(retainedRaw).pending,
        flags.receiptRequests[0],
      );
      await page.reload();
      await expect(
        page.getByRole("button", {
          name: "Retry original confirmation",
          exact: true,
        }),
      ).toBeVisible();
      await page
        .getByRole("button", {
          name: "Retry original confirmation",
          exact: true,
        })
        .click();
      await expect(page.locator(".production-error[role=alert]")).toContainText(
        "original retained",
      );
      assert.equal(flags.receiptRequests.length, 2);
      assert.deepEqual(
        flags.receiptRequests[1],
        flags.receiptRequests[0],
        "Unknown receipt retries exact reviewed IDs/hash and original operation",
      );
      await shot(
        page,
        "F34-unknown-reload-preserves-exact-reviewed-identities",
      );
      await context.close();
    }
    for (const [stage, name] of [
      ["held", "F33"],
      ["handed", "F35"],
    ]) {
      const { context, page, state, plan, flags, production } =
        await setup(stage);
      flags.saved = true;
      production.jobs = [];
      state.state.overview = {
        plans: [
          {
            lineId: state.state.order.lines.find(
              (line) => line.kind === "custom",
            ).id,
            quantity: 2,
            productionOrderId: plan.id,
            reference: plan.reference,
            issued: false,
          },
        ],
        workState: { unplanned: 0 },
      };
      const before = writes.length;
      await page.goto(
        `${base}/sales/orders/fulfilment?id=${state.state.order.id}&entity=${fixture.entity}`,
      );
      const linkedPlan = page.getByRole("link", {
        name: "View Production Order",
        exact: true,
      });
      await expect(linkedPlan).toBeVisible();
      await linkedPlan.click();
      const record = page.locator(".production-amendment-task");
      await expect(
        record.locator('[data-figma-node="2774:6085"]'),
      ).toBeVisible();
      await expect(
        record.getByRole("button", { name: "Edit order", exact: true }),
      ).toBeEnabled();
      await expect(
        record.getByRole("button", { name: "Request change", exact: true }),
      ).toBeDisabled();
      await expect(page.locator(".production-plan-record")).toHaveCount(0);
      await expect(record).toContainText("PRD-312");
      await expect(
        record.getByRole("button", { name: "Create Job Issue", exact: true }),
      ).toHaveCount(0);
      await shot(page, `C01-from-${name}-source-entry`);
      await record.getByRole("button", { name: "Back", exact: true }).click();
      await expect(page).toHaveURL(
        `${base}/sales/orders/fulfilment?id=${state.state.order.id}&entity=${fixture.entity}`,
      );
      await expect(page.locator(".sales-v2-order-context")).toBeVisible();
      assert.equal(
        writes.length,
        before,
        "Viewing a saved PRD does not create a Job Issue or stock",
      );
      assert.equal(
        state.state.handoverCount || 0,
        name === "F35" ? 1 : 0,
        "The two source contexts are independently traversed, not image aliases",
      );
      await context.close();
    }
    for (const name of ["F34", "F36"]) {
      const { context, page, job, flags } = await setup(
        name === "F36" ? "handed" : "held",
      );
      const key = `threadflo:incremental-receive:v2:u-owner:${fixture.entity}:${job.id}`,
        edit = {
          materials: job.inputs.map((input) => ({
            inputId: input.id,
            used: "2",
            unused: "0",
            allocations: [{ location: fixture.location, quantity: "0" }],
          })),
          outputs: [
            {
              id: fixture.id(38090),
              orderGroupId: job.orderGroups[0].id,
              orderItemId: job.orderGroups[0].snapshot.items[0].id,
              name: "Custom lehengas",
              productId: fixture.products[0].id,
              unit: "pcs",
              quantity: "2",
              stage: "finished",
              allocations: [{ location: fixture.location, quantity: "2" }],
            },
          ],
        };
      await page.addInitScript(
        ({ key, job, edit }) =>
          localStorage.setItem(
            key,
            JSON.stringify({
              jobs: [job],
              edits: { [job.id]: edit },
              pending: null,
              result: null,
            }),
          ),
        { key, job, edit },
      );
      await page.goto(`${base}/production?entity=${fixture.entity}`);
      await page
        .getByRole("button", { name: "Receive", exact: true })
        .first()
        .click();
      await page
        .getByRole("button", { name: "Review Job Receive", exact: true })
        .click();
      await expect(
        page.locator('[data-figma-node="2471:10399"]'),
      ).toBeVisible();
      await expect(
        page.getByText("Exact output barcodes", { exact: true }),
      ).toBeVisible();
      assert(flags.prepared);
      for (const piece of flags.prepared.commands[0].payload.identityReview
        .outputs[0].pieces)
        await expect(
          page.locator(".production-reviewed-barcodes"),
        ).toContainText(piece.barcode);
      await expect(
        page.getByRole("button", { name: "Confirm Job Receive", exact: true }),
      ).toBeInViewport();
      await shot(page, name);
      await context.close();
    }
    assert.deepEqual(errors, []);
    const unexpected = consoleHealth.filter(
      (text) =>
        !text.includes("Failed to load resource") &&
        !text.includes("Download the React DevTools"),
    );
    assert.deepEqual(unexpected, []);
    fs.writeFileSync(
      `${out}/browser-results.json`,
      JSON.stringify(
        {
          captures,
          writes: writes.length,
          errors,
          consoleHealth,
          proof: "Fictional HTTP only; not persistence",
          differences: [
            "F37/F38 missing actual work type uses the approved O09 chooser before commit; no inferred Stitching",
            "F34/F36 show exact server-allocated future UF UUID barcodes; full real identity length wraps the native field beyond the short TF sample card height; no stock/printing before confirmation",
            "Owner's 25 November approval supersedes the former F33/O38/F35 linked detail layouts with C01. Both fulfilment source contexts open actual C01 and Back returns to the exact source. With no actual Job Issue, Edit is enabled and Request change is disabled. No unapproved Create Job Issue button is added to C01; existing Jobs issue navigation remains available. C02 and saved-order entry have separate scoped evidence.",
          ],
        },
        null,
        2,
      ),
    );
    console.log(
      `PASS ${captures.length} F bridge captures, two actual-context planning paths, required explicit work type, real result/back links, unavailable/foreign sources fail closed, short viewport and truthful receipt identity preview. Fictional HTTP only.`,
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
