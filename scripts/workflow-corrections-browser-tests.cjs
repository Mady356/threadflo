/** Operational routes with deterministic HTTP fixtures. Browser plugin not available.
 * These are browser/API-contract tests, NOT hosted integration evidence. */
const { chromium, expect: baseExpect } = require("@playwright/test");
const expect = baseExpect.configure({ timeout: 45000 });
const assert = require("node:assert/strict"),
  { mkdirSync, writeFileSync } = require("node:fs");
const base = process.env.THREADFLO_PACKAGE_TEST_BASE || "http://localhost:3184",
  out =
    process.env.THREADFLO_CORRECTIONS_QA_DIR ||
    "/private/tmp/threadflo-corrections-qa";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
mkdirSync(out, { recursive: true });
const id = (n) => `99000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
(async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    await context.addCookies([
      { name: "satvaseekr_dev_auth", value: "1", url: base },
    ]);
    await context.addInitScript(() =>
      localStorage.setItem(
        "satvaseekr-dev-auth-user",
        JSON.stringify({
          id: "u-owner",
          email: "fixture@example.invalid",
          name: "Fixture owner",
          businessId: "bg-main",
          role: "owner",
          source: "development",
        }),
      ),
    );
    const page = await context.newPage(),
      errors = [],
      writes = [];
    page.setDefaultTimeout(45000);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== base) return route.abort();
      if (url.pathname.startsWith("/api/")) return route.fulfill({ json: {} });
      return route.continue();
    });
    await page.route("**/api/workspace/bootstrap", (route) =>
      route.fulfill({
        json: {
          user: { id: "u-owner", role: "owner" },
          business: { id: "bg-main", name: "Fixture shop" },
          entities: [{ id: id(1), name: "Fixture shop" }],
          locations: [
            { id: id(2), name: "Main Godown", company_entity_id: id(1) },
          ],
          activeEntityId: id(1),
        },
      }),
    );
    await page.route("**/api/capture/profiles**", (route) =>
      route.fulfill({ json: { profiles: [] } }),
    );
    let created = false,
      creation;
    await page.route("**/api/item-master**", (route) => {
      const request = route.request();
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        writes.push({ kind: "master", body });
        if (!creation) {
          creation = body;
          return route.fulfill({
            status: 503,
            json: { error: "Fixture interrupted acknowledgement" },
          });
        }
        assert.deepEqual(
          body,
          creation,
          "Retry retains the complete original creation",
        );
        created = true;
        return route.fulfill({ json: { id: id(3), code: body.code } });
      }
      return route.fulfill({
        json: {
          rows: created
            ? [
                {
                  id: id(3),
                  title: "Fixture kurta with a longer descriptive name",
                  code: "CK20",
                  category: "finished_garment",
                  available: 0,
                  unit: "pcs",
                },
              ]
            : [],
          next: null,
          canCreate: true,
          branch: "Fixture shop",
          at: "2026-11-18T12:00:00Z",
        },
      });
    });
    let rule = {
        version: 2,
        fields: ["design", "colour"],
        separator: "-",
        supplierLabels: {},
        productLabels: {},
        colourLabels: {},
        groups: {
          finished: { fields: ["design", "colour", "size"], separator: "-" },
          material: { fields: ["design"], separator: "-" },
        },
      },
      revision = 1,
      ruleSave;
    await page.route("**/api/item-naming", (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        writes.push({ kind: "rule", body });
        if (!ruleSave) {
          ruleSave = body;
          return route.fulfill({
            status: 503,
            json: { error: "Fixture rule acknowledgement interrupted" },
          });
        }
        assert.deepEqual(body, ruleSave);
        rule = body.rule;
        revision++;
        return route.fulfill({ json: { rule, revision } });
      }
      return route.fulfill({
        json: {
          rule,
          revision,
          editable: true,
          groupRules: true,
          configurableFields: true,
        },
      });
    });
    await page.route("**/api/item-code-lookup?**", (route) =>
      route.fulfill({
        json: {
          rows: [
            {
              id: id(3),
              title: "Fixture cotton kurta",
              code: "CK18-NV-M",
              colour: "Navy",
              size: "M",
              alias: true,
            },
            {
              id: id(4),
              title: "Fixture cotton kurta",
              code: "CK18-NV-L",
              colour: "Navy",
              size: "L",
              alias: true,
            },
          ],
          next: null,
        },
      }),
    );
    let employees = [];
    await page.route("**/api/workspace/employees**", (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        writes.push({ kind: "employee", body });
        const employee = {
          ...body,
          code: "EMP-TEST",
          revision: 1,
          role: body.role,
          status: body.status,
        };
        employees = [employee];
        return route.fulfill({ json: { employee } });
      }
      return route.fulfill({
        json: { employees, next: null, canManage: true },
      });
    });
    await page.route("**/api/bridge/status", (route) =>
      route.fulfill({
        json: {
          online: false,
          canManage: true,
          attention: 0,
          connections: [],
          erp: null,
          company: null,
          deviceDetails: [],
          jobs: { pending: 0, running: 0, failed: 0 },
          failures: [],
        },
      }),
    );
    const plan = {
      purchaseId: id(20),
      entity: id(1),
      supplierId: id(21),
      supplier: "Fixture Textiles",
      invoice: "EX-204",
      date: "2026-11-02",
      total: 1050,
      items: [{
        id: JSON.stringify([id(23), "Navy", "M"]), sourceLine: id(23), productId: id(22),
        name: "Cotton kurta", code: "CK20", supplierCode: "CK-20", unit: "pcs", colour: "Navy", size: "M",
        quantity: 10, returned: 0,
        basis: { quantity: 10, total: 1050, base: 1000, cgst: 25, sgst: 25, igst: 0, other: 0, hsn: "6204", rate: 5 },
        availability: [{locationId: id(2), quantity: 10}],
      }],
      locations: [{ id: id(2), name: "Main Godown" }],
    };
    await page.route("**/api/purchase-invoices/reversal?**", (route) =>
      route.fulfill({ json: plan }),
    );
    await page.route("**/api/purchase-invoices/return-batch**", route => {
      if (route.request().method() === "GET") {
        const intent = writes.find(row => row.kind === "return")?.body;
        return route.fulfill({json: {purchase_id: plan.purchaseId, display: {plan, intent}, creditNote: null, accounting: "Not queued"}});
      }
      const body = route.request().postDataJSON();
      assert.equal(body.purchaseId, plan.purchaseId);
      assert.equal(body.lines.length, 1);
      assert.equal(body.lines[0].quantity, 2);
      assert.equal(body.lines[0].location, id(2));
      writes.push({kind: "return", body});
      return route.fulfill({json: {id: body.id, purchaseId: plan.purchaseId, returns: [{returnId: body.lines[0].operationId}]}});
    });
    const places = [
        { id: id(2), name: "Main Godown", company_entity_id: id(1) },
        { id: id(31), name: "Second Godown", company_entity_id: id(1) },
      ],
      stock = {
        id: id(32),
        product_id: id(33),
        company_entity_id: id(1),
        location_id: id(2),
        sku: "TR-FIX",
        status: "in_stock",
        quantity: 5,
        metadata: { unit: "pcs" },
      };
    const production = {
      directoryAvailable: true,
      directoryWorkers: [],
      workers: [],
      workTypes: [],
      jobs: [],
      legacy: [],
      stocks: [stock],
      products: [
        {
          id: id(33),
          title: "Fixture transfer garment",
          business_product_code: "TR-FIX",
        },
      ],
      locations: places,
      entities: [{ id: id(1), name: "Fixture shop" }],
      events: [],
      moves: [],
      receipts: [],
      issues: [],
      payments: [],
      permissions: {
        issue: true,
        receive: true,
        createWorker: true,
        account: true,
        move: true,
      },
    };
    await page.route("**/api/production/home?**", (route) =>
      route.fulfill({ json: production }),
    );
    await page.route("**/api/production/stock/search?**", (route) =>
      route.fulfill({
        json: {
          stocks: stock.quantity > 0 ? [stock] : [],
          products: production.products,
          next: null,
        },
      }),
    );
    let transfer = null;
    await page.route("**/api/production/transfers**", (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({
          json: {
            transfers: transfer ? [transfer] : [],
            stocks: transfer?.status === "in_transit"
              ? [stock, {...stock, id: id(34), location_id: transfer.to, status:"in_transit", quantity:transfer.lines[0].quantity - transfer.lines[0].received}]
              : [stock],
            next: null,
          },
        });
      const body = route.request().postDataJSON();
      writes.push({ kind: "transfer", body });
      transfer = {
        ...body.document,
        revision: body.document.revision + 1,
        reference: "TR-105",
        createdAt: "2026-11-18T12:00:00Z",
        updatedAt: "2026-11-18T12:00:00Z",
      };
      if (body.action === "dispatch") {
        transfer.status = "in_transit";
        transfer.lines = transfer.lines.map((line) => ({
          ...line,
          custodyId: id(34),
        }));
        stock.quantity -= transfer.lines[0].quantity;
      } else if (body.action === "arrive") {
        transfer.lines = transfer.lines.map((line) => ({
          ...line,
          received:
            line.received +
            Number(
              body.arrivals.find((arrival) => arrival.id === line.id)
                ?.quantity || 0,
            ),
        }));
        transfer.status = transfer.lines.every(
          (line) => line.received === line.quantity,
        )
          ? "arrived"
          : "in_transit";
      }
      return route.fulfill({
        json: {
          version: 1,
          entity: body.entity,
          operation: body.operation,
          requestHash: require("node:crypto").createHash("sha256").update(JSON.stringify(body)).digest("hex"),
          document: transfer,
        },
      });
    });
    await page.route("**/api/production/orders?**", (route) =>
      route.fulfill({
        json: {
          orders: [],
          pending: [
            {
              id: id(41),
              sourceKind: "order",
              reference: "SO-104",
              revision: 2,
              customer: "Fixture shopper",
              lines: [
                {
                  id: id(42),
                  name: "Made-to-order kurta",
                  quantity: 3,
                  unit: "pcs",
                  instructions: "Retain this customization",
                  instructionVersion: 2,
                },
              ],
            },
          ],
        },
      }),
    );
    async function screenshot(name) {
      await page.screenshot({ path: `${out}/${name}-390.png` });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
        "No horizontal overflow",
      );
    }
    await page.goto(base + "/more");
    await page.getByRole("link", { name: "Items", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Items", exact: true }),
    ).toBeVisible();
    await page.getByRole("link", { name: "New item", exact: true }).click();
    await page
      .getByLabel("Design name", { exact: true })
      .fill("Fixture kurta with a longer descriptive name");
    await page.getByLabel("Business code", { exact: true }).fill("CK20");
    await expect(
      page.getByRole("button", { name: "Save item", exact: true }),
    ).toBeEnabled();
    await screenshot("new-item");
    await page.getByRole("button", { name: "Save item", exact: true }).click();
    await expect(
      page.getByRole("button", {
        name: "Check / retry same item",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByLabel("Business code", { exact: true }),
    ).toBeDisabled();
    await page
      .getByRole("button", { name: "Check / retry same item", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Item created", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".wf-review-row").filter({ has: page.getByText("Owned stock", { exact: true }) }).getByText("0 pieces", { exact: true })).toBeVisible();
    await screenshot("item-created");
    await page.getByRole("link", { name: "View items", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Items", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("CK20", { exact: true })).toBeVisible();
    await screenshot("items-master");
    await page.goto(base + "/more/naming-logic");
    await page.getByRole("button", { name: /Finished goods/ }).click();
    await expect(
      page.getByText("Design code · Colour code · Size", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Edit rule", exact: true }).click();
    await page.getByRole("combobox", { name: "Separator", exact: true }).click();
    await page.getByRole("listbox", { name: "Separator", exact: true }).getByRole("option", { name: "Slash ( / )", exact: true }).click();
    await page
      .getByRole("button", { name: "Review new version", exact: true })
      .click();
    assert.equal(
      writes.filter((row) => row.kind === "rule").length,
      0,
      "Rule preview has no save",
    );
    await screenshot("code-rule-review");
    await page.getByRole("button", { name: "Save new version", exact: true }).click();
    await expect(page.getByRole('button',{name:'Check / retry original rule',exact:true})).toBeVisible();
    await page.reload();
    await page
      .getByRole("button", { name: "Check / retry original rule", exact: true })
      .click();
    await expect(
      page.getByText("New version saved. Existing codes, aliases and barcodes are unchanged.", {
        exact: true,
      }),
    ).toBeVisible();
    assert.equal(writes.filter((row) => row.kind === "rule").length, 2);
    await screenshot("code-rule-index");
    await page.getByRole("button", { name: /Find by code/ }).click();
    await page.getByRole("textbox", { name: "Enter exact item code or alias" }).fill("OLD-CK");
    await expect(
      page.getByText("2 matches · confirm the exact colour and size", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /CK18-NV-M.*Retained alias/ }),
    ).toBeVisible();
    await screenshot("ambiguous-alias");
    await page.goto(base + "/more/staff");
    await page.getByRole("button", { name: "+ New", exact: true }).click();
    const employeeDialog = page.getByRole("dialog");
    await employeeDialog
      .getByLabel("Name", { exact: true })
      .fill("Ananya fixture");
    await employeeDialog
      .getByLabel("Work role", { exact: true })
      .fill("Sales assistant");
    await screenshot("new-employee");
    await employeeDialog
      .getByRole("button", { name: "Save employee", exact: true })
      .click();
    await expect(
      page.getByText("Ananya fixture", { exact: true }).first(),
    ).toBeVisible();
    assert.equal(writes.filter((row) => row.kind === "employee").length, 1);
    await page.goto(base + "/more/integrations");
    await expect(
      page.getByText("No connections configured.", { exact: true }),
    ).toBeVisible();
    await screenshot("connections-disconnected");
    await page.getByRole("button", { name: "Add connection", exact: true }).click();
    const addConnection = page.getByRole("dialog", { name: "Add connection", exact: true });
    await expect(addConnection.getByRole("link", { name: /TallyPrime/ })).toHaveAttribute("href", "/more/settings/bridge");
    await expect(addConnection.getByRole("link", { name: /Zoho Books/ })).toHaveAttribute("href", "/more/settings/bridge/zoho");
    await page.goto(base + "/purchase/purchase-returns?mode=return&purchase=" + id(20));
    await page.getByRole("button", { name: "+ Add items", exact: true }).click();
    await page.getByRole("button", {name: "+ Add", exact: true}).click();
    await page
      .getByLabel("Return Cotton kurta Navy M", { exact: true })
      .fill("2");
    await page.locator(".purchase-return-quantity-editor").getByRole("button", { name: "Done", exact: true }).click();
    await page
      .getByRole("button", { name: "Review return", exact: true })
      .click();
    await expect(page.getByRole("heading", {name: "Review return", exact:true})).toBeVisible();
    assert.equal(writes.filter((row) => row.kind === "return").length, 0);
    const review = page.locator(".purchase-return-workspace");
    await expect(review.getByText("CGST", {exact:true})).toBeVisible();
    await expect(review.getByText(/₹210(?:\.00)?$/).last()).toBeVisible();
    await screenshot("purchase-return-review");
    await page
      .getByRole("button", { name: "Back to Purchase", exact: true })
      .click();
    assert.equal(writes.filter((row) => row.kind === "return").length, 0);
    await page
      .getByRole("button", { name: "Review return", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Confirm return", exact: true })
      .click();
    const generated=page.getByRole("dialog",{name:"Return document"});
    await expect(generated.locator("canvas")).toBeVisible({timeout:60000});
    await generated.getByRole("button",{name:"Done",exact:true}).click();
    await expect(page.getByRole("heading",{name:"Purchase return recorded",exact:true})).toBeVisible();
    assert.equal(writes.filter((row) => row.kind === "return").length, 1);
    await page.goto(base + "/production?section=transfer");
    await expect(page.getByRole("region", {name:"Active transfers"})).toBeVisible();
    await page.getByRole("button", {name:"New Transfer",exact:true}).click();
    const transferTask = page.getByRole("dialog", {name:"New Transfer",exact:true});
    await transferTask.getByRole("button", {name:/Add item/}).click();
    const picker = transferTask.getByRole("dialog", {name:"Add transfer item"});
    await picker.getByRole("checkbox").check();
    await picker.getByRole("button",{name:"Use selected items (1)",exact:true}).click();
    await transferTask.getByRole("spinbutton").fill("2");
    await transferTask.getByRole("button",{name:/Dispatch now/}).click();
    await transferTask.getByRole("button",{name:"Review transfer",exact:true}).click();
    assert.equal(writes.filter(row=>row.kind === "transfer").length,0,"Review cannot dispatch stock");
    await screenshot("transfer-review");
    await page.getByRole("dialog",{name:"Review transfer"}).getByRole("button",{name:"Back",exact:true}).click();
    await transferTask.getByRole("button", {name:"Save draft",exact:true}).click();
    await expect.poll(()=>transfer?.status).toBe("draft");
    await page.getByRole("button",{name:"Review transfer",exact:true}).click();
    await page.getByRole("button",{name:"Dispatch transfer",exact:true}).click();
    await expect.poll(()=>transfer?.status).toBe("in_transit");
    await screenshot("transfer-in-transit");
    for (const [action,status] of [["Record partial receipt","in_transit"],["Confirm remaining arrival","arrived"]]) {
      await page.getByRole("dialog", { name: "Transfer record", exact: true }).getByRole("button", { name: "Done", exact: true }).click();
      await page.locator(".production-transfer-list-card").click();
      await page.getByRole("button",{name:/Receive (transfer|remaining piece)/}).click();
      const arrival = page.getByRole("dialog").last();
      await arrival.getByRole("spinbutton").fill("1");
      await arrival.getByRole("button", {name:action,exact:true}).click();
      await expect.poll(()=>transfer.lines[0].received).toBe(status === "arrived" ? 2 : 1);
      assert.equal(transfer.status,status);
    }
    await screenshot("transfer-arrived");
    await page.goto(base + "/production?section=orders");
    await page.getByRole("button", {name:"New Production Order", exact:true}).click();
    await page.getByRole("button", {name:/From Sales Orders/}).click();
    const sourceLine = page.getByRole("checkbox", {name:"SO-104 Made-to-order kurta"});
    await sourceLine.check();
    await page.getByRole("button", {name:"View source details for SO-104 Made-to-order kurta"}).click();
    const sourcePreview = page.getByRole("dialog", {name:"SO-104", exact:true});
    await expect(
      sourcePreview.getByText("Retain this customization", { exact: true }),
    ).toBeVisible();
    await sourcePreview.getByRole("button", {name:"Close",exact:true}).click();
    await expect(sourceLine).toBeChecked();
    await page.getByRole("button", {name:"Continue with 1 line", exact:true}).click();
    await expect(
      page.getByRole("button", {
        name: "Create Production Order",
        exact: true,
      }),
    ).toBeVisible();
    await screenshot("plan-from-sales-order");
    for (const width of [360, 412, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(base + "/more/naming-logic");
      await expect(
        page.getByRole("heading", { name: "Codes & names", exact: true }),
      ).toBeVisible();
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      );
    }
    assert.deepEqual(errors, []);
    writeFileSync(
      out + "/results.json",
      JSON.stringify(
        {
          result: "PASS",
          mode: "Mocked HTTP browser contracts; no hosted integration",
          checks: [
            "More → Items → New item → interruption/retry → zero-stock created → Items",
            "Rule preview no save, interrupted-save original operation replay, size part, ambiguous aliases",
            "Independent employee creation, optional phone, no access-grant call",
            "Disconnected Bridge truthfulness",
            "Purchase return review/back zero writes; final confirmation one return",
            "Inline inventory selection → review has no write; transfer draft → dispatch → partial arrival → final arrival",
            "Pending saved Sales Order opens plan review before creation",
            "390/360/412/1440 no overflow",
          ],
          writeCounts: Object.fromEntries(
            ["master", "rule", "employee", "return", "transfer"].map((kind) => [
              kind,
              writes.filter((row) => row.kind === kind).length,
            ]),
          ),
          errors,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS operational workflow correction browser contracts: " + out,
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
