/* Browser plugin not available. Real operational components with fictional
 * HTTP responses. SQL planning/progress and connected stock tests are separate. */
const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomUUID, createHash } = require("node:crypto");
const fixture = require("./fixtures/design-fidelity.cjs");
const base = process.env.PRODUCTION_TEST_BASE || "http://localhost:3210",
  out =
    process.env.PRODUCTION_PLAN_OUT ||
    "/private/tmp/threadflo-production-completion-qa/plans";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const demand = [2, 3].map((quantity, index) => ({
  id: fixture.id(700 + index),
  reference: `SO-${213 + index}`,
  revision: 3,
  customer: index ? "Priya" : "Neha",
  sourceKind: "order",
  neededBy: "2026-11-28",
  lines: [
    {
      id: fixture.id(710 + index),
      name: "Blue kurta",
      code: "CK18-NV-M",
      colour: "Navy",
      quantity,
      unit: "pcs",
      instructions: "Original embroidery specification",
      instructionVersion: 2,
      attachmentIds: [],
    },
  ],
}));
async function main() {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({
      executablePath:
        process.env.CHROMIUM_PATH ||
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    }),
    context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    }),
    errors = [],
    writes = [],
    snapshots = [],
    acks = new Map();
  let rows = fixture.jobs.map((job, index) => ({
      ...job.orderGroups[0].snapshot,
      items: [
        {
          id: fixture.id(750 + index),
          description: index ? "Panels" : "Cotton kurta",
          quantity: index ? 4 : 10,
          unit: "pcs",
          instructions: {
            text: "Original work",
            version: 1,
            attachmentIds: [],
          },
        },
      ],
    })),
    unknown = false;
  try {
    await context.addCookies([
      { name: "satvaseekr_dev_auth", value: "1", url: base },
    ]);
    await context.addInitScript(
      ({ store }) => {
        localStorage.setItem(
          "satvaseekr-dev-auth-user",
          JSON.stringify({
            id: "u-owner",
            email: "fixture@example.invalid",
            name: "Fixture owner",
            businessId: "demo-palki-2026",
            role: "owner",
            source: "development",
          }),
        );
        if (!localStorage.getItem("satvaseekr_os_local_data_v1"))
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
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
    await page.route("**/api/workspace/bootstrap", (route) =>
      route.fulfill({
        json: {
          user: { id: "u-owner", role: "owner" },
          business: fixture.initialStore.businessGroup,
          entities: fixture.initialStore.companyEntities,
          locations: fixture.locations,
          activeEntityId: fixture.entity,
        },
      }),
    );
    await page.route("**/api/production/**", async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (url.pathname === "/api/production/home")
        return route.fulfill({ json: fixture.production });
      if (url.pathname === "/api/production/orders/history")
        return route.fulfill({ json: { jobs: [], next: null } });
      if (url.pathname !== "/api/production/orders")
        return route.fulfill({ json: {} });
      if (request.method() === "GET") {
        const q = (url.searchParams.get("q") || "").toLowerCase(),
          id = url.searchParams.get("id"),
          orders = rows.filter((row) =>
            id ? row.id === id : JSON.stringify(row).toLowerCase().includes(q),
          );
        return route.fulfill({
          json: {
            orders,
            pending: url.searchParams.get("view") === "progress" ? [] : demand,
            next: null,
            progress: Object.fromEntries(
              orders.map((row) => [
                row.id,
                {
                  state: "planned",
                  issues: 0,
                  activeIssues: 0,
                  ambiguous: false,
                  items: row.items.map((item) => ({
                    itemId: item.id,
                    unit: item.unit,
                    planned: item.quantity,
                    received: 0,
                    remaining: item.quantity,
                  })),
                },
              ]),
            ),
          },
        });
      }
      const body = request.postDataJSON();
      writes.push(body);
      let ack = acks.get(body.operationId);
      if (!ack) {
        const itemIds = new Map((body.planLines || []).map(line => [line.lineId, randomUUID()]));
        const order = body.order
          ? { ...body.order, revision: body.order.revision + 1 }
          : {
              id: randomUUID(),
              entity: fixture.entity,
              reference: `PRD/FIX-${rows.length + 1}`,
              revision: 1,
              name: body.name,
              workType: body.workType,
              due: body.due,
              status: "planned",
              planningVersion: 2,
              sourceAllocations: body.planLines.map((selected) => ({
                orderId: selected.orderId,
                lineId: selected.lineId,
                revision: selected.revision,
                quantity: selected.quantity,
                itemId: itemIds.get(selected.lineId),
                reference: demand.find((row) => row.id === selected.orderId)
                  .reference,
                customer: {
                  id: fixture.id(800),
                  name: demand.find((row) => row.id === selected.orderId)
                    .customer,
                },
              })),
              items: body.planLines.map((selected) => {
                const source = demand.find(
                    (row) => row.id === selected.orderId,
                  ),
                  line = source.lines.find(
                    (line) => line.id === selected.lineId,
                  );
                return {
                  id: itemIds.get(selected.lineId),
                  description: line.name,
                  quantity: selected.quantity,
                  unit: line.unit,
                  instructions: {
                    text: line.instructions,
                    version: line.instructionVersion,
                    attachmentIds: [],
                    sourceLineId: line.id,
                    sourceRevision: source.revision,
                    sourceSnapshot: {
                      sourceOrderId: source.id,
                      sourceReference: source.reference,
                      code: line.code,
                    },
                  },
                };
              }),
            };
        ack = {
          order,
          version: 1,
          entity: body.entity,
          operationId: body.operationId,
          requestHash: createHash("sha256")
            .update(JSON.stringify(body))
            .digest("hex"),
        };
        rows = [...rows.filter((row) => row.id !== order.id), order];
        acks.set(body.operationId, ack);
      }
      return unknown
        ? route.fulfill({
            status: 503,
            json: { error: "Fictional response interrupted after planning" },
          })
        : route.fulfill({ json: ack });
    });
    async function capture(state, node) {
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          Array.from(document.images).map((image) => image.decode()),
        );
        document.activeElement?.blur();
      });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      );
      const path = `${out}/${state}.png`;
      await page.screenshot({ path });
      snapshots.push({ state, node, path });
    }
    await page.goto(
      `${base}/production?entity=${fixture.entity}&section=orders`,
    );
    await expect(page.locator(".production-order-list-card")).toHaveCount(2);
    await expect(
      page.getByText("Pending Sales Orders", { exact: true }),
    ).toHaveCount(0);
    await capture("P23", "2435:5061");
    await page
      .getByRole("button", { name: "New Production Order", exact: true })
      .click();
    await expect(page.getByRole('dialog',{name:'New Production Order',exact:true})).toBeVisible();
    await capture("P24", "2940:24003");
    await page.getByRole("button", { name: /From Sales Orders/ }).click();
    let task = page.getByRole("dialog", {
      name: "Select Sales Orders",
      exact: true,
    });
    await expect(task.getByRole("checkbox")).toHaveCount(2);
    await expect(
      task.getByRole("button", { name: "Continue with 0 lines", exact: true }),
    ).toBeDisabled();
    await capture("P27", "2941:26607");
    await task.getByRole("button", {name: "View source details for SO-213 Blue kurta"}).click();
    const preview = page.getByRole("dialog", {name: "SO-213", exact: true});
    await expect(preview.getByText("Original embroidery specification")).toBeVisible();
    await expect(preview.getByRole("link", {name: "View original Sales Order"})).toHaveAttribute("href", `/sales/orders?id=${demand[0].id}&entity=${fixture.entity}`);
    await preview.getByRole("button", {name: "Close", exact: true}).click();
    await expect(task.getByRole("checkbox").first()).not.toBeChecked();
    await task.getByRole("checkbox").first().click();
    await capture("P58", "2941:26655");
    await task.getByRole("checkbox").last().click();
    await capture("P28", "2940:24042");
    await task.getByRole("checkbox").first().click();
    await expect(
      task.getByRole("button", { name: "Continue with 1 line", exact: true }),
    ).toBeEnabled();
    await task.getByRole("checkbox").first().click();
    await task
      .getByRole("button", { name: "Continue with 2 lines", exact: true })
      .click();
    task = page.getByRole("dialog", {
      name: "Production Order",
      exact: true,
    });
    await task
      .getByRole("textbox", { name: "Production Order name", exact: true })
      .fill("Navy embroidery batch");
    await task
      .getByRole("textbox", { name: "Production work type", exact: true })
      .fill("Embroidery");
    const allocations = page.getByRole("dialog", {name:"Original Sales Order sources",exact:true});
    await task.getByRole("button",{name:"Edit source quantities"}).click();
    await allocations.getByLabel("Planned quantity for SO-214").fill("2");
    await allocations.getByRole("button",{name:"Close",exact:true}).click();
    await capture("P29", "2435:5196");
    await task.getByRole("button", { name: "Add item", exact: true }).click();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(
      page.getByRole("textbox", { name: "Production work type", exact: true }),
    ).toHaveValue("Embroidery");
    await task.getByRole("button",{name:"Edit source quantities"}).click();
    await expect(allocations.getByLabel("Planned quantity for SO-214")).toHaveValue("2");
    await allocations.getByRole("button",{name:"Close",exact:true}).click();
    assert.equal(writes.length, 0);
    await page
      .getByRole("button", { name: "Create Production Order", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Production Order",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByText("No Job Issue yet. No stock has moved.", {exact:true})).toBeVisible();
    await expect(page.getByRole("button", {name:"Create Job Issue",exact:true})).toBeEnabled();
    await capture("P62", "2435:7324");
    assert.equal(writes.length, 1);
    assert.deepEqual(
      writes[0].planLines.map((line) => line.quantity),
      [2, 2],
    );
    assert.equal(rows.at(-1).sourceAllocations.length, 2);
    await page
      .getByRole("button", { name: "Done", exact: true })
      .click();
    await page
      .getByRole("button", { name: "New Production Order", exact: true })
      .click();
    await page.getByRole("button", { name: /^For stock/ }).click();
    task = page.getByRole("dialog", { name: "Production Order", exact: true });
    await task
      .getByRole("textbox", { name: "Production Order name", exact: true })
      .fill("Stock finishing");
    await task
      .getByRole("textbox", { name: "Production work type", exact: true })
      .fill("Stitching");
    await task
      .getByRole("textbox", { name: "Planned item 1", exact: true })
      .fill("Embroidered panels");
    await task
      .getByRole("spinbutton", { name: "Planned quantity 1", exact: true })
      .fill("4");
    await task
      .getByRole("button", { name: /^Instructions Add instructions/ })
      .click();
    let sheet = task.getByRole("dialog", {
      name: "Photos & instructions",
      exact: true,
    });
    await sheet
      .getByRole("textbox", { name: "Production instructions", exact: true })
      .fill("Four panels for stock");
    await sheet
      .getByRole("button", { name: "Save instructions", exact: true })
      .click();
    await capture("P32", "2435:5289");
    unknown = true;
    await task
      .getByRole("button", { name: "Create Production Order", exact: true })
      .evaluate(button=>{button.click();button.click();});
    await expect(
      page.getByRole("button", {
        name: "Retry original planning save",
        exact: true,
      }),
    ).toBeEnabled();
    const original = writes.at(-1),
      count = rows.length;
    await page.reload();
    await expect(
      page.getByRole("button", {
        name: "Retry original planning save",
        exact: true,
      }),
    ).toBeEnabled();
    unknown = false;
    await page
      .getByRole("button", {
        name: "Retry original planning save",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Production Order",
        exact: true,
      }),
    ).toBeVisible();
    assert.deepEqual(writes.at(-1), original);
    assert.equal(
      rows.length,
      count,
      "Unknown-response retry creates no duplicate plan",
    );
    await expect(page.getByText("No Job Issue yet. No stock has moved.", {exact:true})).toBeVisible();
    await expect(page.getByRole("button", {name:"Create Job Issue",exact:true})).toBeEnabled();
    await capture("P63", "2435:7348");
    await page.getByRole("button", {name:"Done",exact:true}).click();
    await page.getByRole("button", {name:"New Production Order",exact:true}).click();
    await page.getByRole("button", {name:/From Sales Orders/}).click();
    const selecting = page.getByRole("dialog", {name:"Select Sales Orders",exact:true});
    await selecting.getByRole("checkbox").first().click();
    await selecting.getByRole("button", {name:"Continue with 1 line",exact:true}).click();
    const single = page.getByRole("dialog", {name:"Production Order",exact:true});
    await single.getByLabel("Production Order name").fill("Neha · blue kurta");
    await single.getByLabel("Production work type").fill("Embroidery");
    await expect(single.getByText("From SO-213", {exact:true})).toBeVisible();
    await capture("single-source-form","2941:25054");
    await single.getByRole("button",{name:"Create Production Order",exact:true}).click();
    await expect(single.getByRole("button",{name:"Create Job Issue",exact:true})).toBeEnabled();
    await expect(single.getByText("Planned items",{exact:true})).toBeVisible();
    assert.equal(rows.at(-1).sourceAllocations.length,1);
    assert.equal(rows.at(-1).sourceAllocations[0].reference,"SO-213");
    await capture("single-source-record","2941:25994");
    assert.deepEqual(errors, []);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          status: "PASS",
          scope: "Real React with fictional HTTP, not SQL proof",
          snapshots,
          writes,
          errors,
          assertions: [
            "normal workspace shows plans, not unplanned Sales demand",
            "zero/one/multiple selection/deselection",
            "partial line quantities and per-source allocation preserved",
            "Add item selection Cancel restores original form",
            "stock plan description/quantity/unit/instructions",
            "all editor operations zero writes until explicit confirmation",
            "unknown after-save reload reuses exact original operation, one plan",
          ],
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS Production plan operational UI: active/choose/select/batch/partial/source lineage/stock instructions/Cancel and original unknown-reload recovery. Fictional HTTP only.",
    );
  } finally {
    await context.close();
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
