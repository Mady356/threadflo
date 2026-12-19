/** Actual operational routes, fictional HTTP/local-store fixtures. Not hosted integration. */
const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict"),
  { mkdirSync, writeFileSync } = require("node:fs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3185",
  before = process.env.FINAL_BEFORE === "1",
  out = process.env.FINAL_TEST_OUT || "/private/tmp/threadflo-final-qa";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
mkdirSync(out, { recursive: true });
const {
  id,
  entity,
  location,
  retail,
  now,
  locations,
  products,
  initialStore,
  workers,
  jobs,
  production,
  doc,
} = require("./fixtures/design-fidelity.cjs");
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
      ({ initialStore }) => {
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
            JSON.stringify(initialStore),
          );
      },
      { initialStore },
    );
    const page = await context.newPage(),
      errors = [],
      stages = [],
      writes = [],
      visits = new Map();
    let batchRequest,
      batchAttempts = 0;
    page.setDefaultTimeout(45000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error("PAGE ERROR", page.url(), e.stack);
    });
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
          business: initialStore.businessGroup,
          entities: initialStore.companyEntities,
          locations,
          activeEntityId: entity,
        },
      }),
    );
    await page.route("**/api/capture/profiles**", (r) =>
      r.fulfill({ json: { profiles: [] } }),
    );
    await page.route("**/api/sales/pieces**", (route) => {
      const pid = new URL(route.request().url()).searchParams.get("product"),
        unit = initialStore.inventoryUnits.find((u) => u.product_id === pid);
      return route.fulfill({
        json: {
          pieces: unit
            ? [
                {
                  id: unit.id,
                  quantity: unit.quantity,
                  colour: unit.metadata.pieceColour,
                  size: unit.metadata.pieceSize,
                  retailPreset: unit.selling_price,
                  revision: 0,
                  unit: "pcs",
                  serialized: false,
                  barcode: unit.barcode,
                },
              ]
            : [],
          hasMore: false,
        },
      });
    });
    await page.route("**/api/purchase-invoices/worklist", (r) => {
      const body = r.request().postDataJSON();
      stages.push(body.stage);
      return r.fulfill({
        json: {
          drafts:
            body.stage === "draft"
              ? [
                  {
                    document: doc,
                    draft_key: `threadflo:draft:v1:demo-palki-2026:u-owner:${entity}:pe:${doc.id}`,
                    saved_at: Date.parse(now),
                    item_count: 2,
                  },
                ]
              : [],
          receipts:
            body.stage === "posted"
              ? [
                  {
                    draft_id: id(202),
                    document: {
                      ...doc,
                      id: id(202),
                      h: {
                        ...doc.h,
                        supplier_name: "Recorded supplier",
                        bill_no: "REC-1",
                      },
                    },
                    purchase_id: id(203),
                    received_at: now,
                    stage: "posted",
                  },
                ]
              : [],
          discarded: [],
          resolved: [],
          cleanup: [],
          next: null,
        },
      });
    });
    await page.route("**/api/visual-decomposition/draft**", (route) =>
      route.fulfill({
        json:
          route.request().method() === "GET"
            ? { savedAt: Date.parse(now), doc }
            : route.request().postDataJSON(),
      }),
    );
    await page.route("**/api/purchase-invoices/identity", (route) =>
      route.fulfill({
        json: { document: route.request().postDataJSON().document },
      }),
    );
    await page.route("**/api/purchase-invoices/tax-review", (route) =>
      route.fulfill({ json: { warnings: {} } }),
    );
    await page.route("**/api/production/home**", (r) =>
      r.fulfill({ json: production }),
    );
    await page.route("**/api/production/jobs/**", (r) => {
      const job = jobs.find((j) =>
        new URL(r.request().url()).pathname.endsWith(j.id),
      );
      return r.fulfill({ json: { ...production, job } });
    });
    await page.route("**/api/production/receive-batch", (r) => {
      const body = r.request().postDataJSON();
      writes.push(body);
      if (!batchRequest) batchRequest = body;
      else
        assert.deepEqual(
          body,
          batchRequest,
          "Retry must retain exact batch/child identities",
        );
      batchAttempts++;
      if (batchAttempts === 1)
        return r.fulfill({
          status: 503,
          json: { error: "Fixture lost acknowledgement" },
        });
      return r.fulfill({
        json: {
          version: 1,
          entity,
          operation: body.operation,
          results: body.commands.map((c) => ({
            operationId: c.operationId,
            job: {
              ...jobs.find((j) => j.id === c.id),
              revision: c.revision + 1,
              status: "completed",
            },
          })),
        },
      });
    });
    await page.route("**/api/sales/visits**", (r) => {
      const request = r.request(),
        url = new URL(request.url());
      if (request.method() === "GET") {
        const key = url.searchParams.get("id");
        return r.fulfill({
          status: visits.has(key) ? 200 : 404,
          json: visits.get(key) || { error: "Not found" },
        });
      }
      const b = request.postDataJSON(),
        old = visits.get(b.id),
        record = {
          id: b.id,
          company_entity_id: entity,
          document: b.document,
          revision: (old?.revision || 0) + 1,
          status: "active",
          updated_at: now,
          total: 0,
          paid: 0,
          returned: 0,
          events: [...(old?.events || []), { id: b.eventId, kind: "save" }],
        };
      visits.set(b.id, record);
      return r.fulfill({ json: record });
    });
    const order = {
      id: id(300),
      entity,
      reference: "SO-2048",
      revision: 1,
      status: "open",
      customer: { id: id(301), name: "Fictional customer", phone: "" },
      neededBy: "",
      lines: [
        {
          id: id(302),
          kind: "custom",
          name: "Cotton kurta",
          code: "REF-1",
          colour: "Navy",
          quantity: 5,
          unit: "pcs",
          estimatedRate: 1050,
          fulfilment: "Make",
          instructions: "Retain approved reference",
          instructionVersion: 1,
          invoiced: 3,
          cancelled: 0,
        },
      ],
    };
    await page.route("**/api/sales/orders**", (r) =>
      r.fulfill({
        json: new URL(r.request().url()).searchParams.has("id")
          ? { order, revisions: [] }
          : { orders: [order], next: null },
      }),
    );
    let unreadableStock = !before;
    await page.route("**/api/workspace/stock?**", route => {
      if (unreadableStock) return route.fulfill({json:{}});
      const place = new URL(route.request().url()).searchParams.get("location");
      if(new URL(route.request().url()).searchParams.get("view") === "movements") return route.fulfill({json:{rows:[],next:null}});
      const rows = place === location ? [{
        id:id(800), family:id(800), title:"Fixture garment", design:"Fixture garment", design_code:"FG",
        code:"FG-M", colour:"Navy", size:"M",unit:"pcs",available:2,
      }] : [];
      return route.fulfill({json:{rows,next:null}});
    });
    await page.route("**/api/workspace/locations**", (r) => {
      const request = r.request(),
        url = new URL(request.url());
      if (request.method() === "GET")
        return r.fulfill({
          json: {
            locations: locations.filter(
              (l) =>
                !url.searchParams.has("id") ||
                l.id === url.searchParams.get("id"),
            ),
            next: null,
          },
        });
      const body = request.postDataJSON();
      writes.push(body);
      const row = {
        id: body.id,
        name: body.name,
        company_entity_id: entity,
        location_type: "godown",
        detail_revision: (body.revision || 0) + 1,
        location_note: body.note,
      };
      const existing = locations.findIndex((l) => l.id === row.id);
      if (existing < 0) locations.push(row);
      else locations[existing] = row;
      return r.fulfill({ json: row });
    });
    async function applyFilters() {
      const done = page.getByRole("button", { name: "Done", exact: true });
      if (await done.count()) await done.click();
      await page
        .getByRole("button", { name: "Show items", exact: true })
        .click();
    }
    async function shot(name) {
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          [...document.images]
            .filter((img) => img.getBoundingClientRect().width)
            .map((img) => img.decode().catch(() => {})),
        );
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
      });
      if (name === "orders") {
        await expect(page.locator(".tf-tabbar")).toBeVisible();
        const nav = await page.locator(".tf-tabbar").boundingBox();
        assert(
          nav.y + nav.height <= 844,
          "Orders module navigation must stay inside the viewport",
        );
      }
      if (!before && ["sell", "orders"].includes(name)) {
        const nav = await page.locator(".tf-tabbar").boundingBox();
        assert(
          nav.y + nav.height <= 844 && nav.y >= 0,
          "Module navigation within viewport",
        );
        assert(
          await page.evaluate(() =>
            Boolean(document.elementFromPoint(48, 796)?.closest(".tf-tabbar")),
          ),
          "Module navigation cannot be occluded",
        );
        const color = await page
          .locator(".sv-footer .tf-primary")
          .evaluateAll((nodes) => nodes.map((e) => getComputedStyle(e).color));
        assert(
          color.every((value) => value === "rgb(26, 26, 46)"),
          "Cart action uses approved Ajrakh ink",
        );
      }
      await page.screenshot({
        path: `${out}/${before ? "before-" : ""}${name}-390.png`,
      });
    }
    await page.goto(base + "/purchase");
    await page.getByText("Example Textiles", { exact: true }).waitFor();
    await shot("purchase");
    if (!before) {
      assert.deepEqual([...new Set(stages)], ["draft"]);
      assert.equal(
        await page
          .getByRole("button", { name: "Recorded", exact: true })
          .count(),
        0,
      );
      assert.equal(
        await page.locator(".tf-approved-purchase-stage").count(),
        0,
      );
      await page.getByText("Example Textiles", { exact: true }).click();
      await page.waitForURL((u) => u.searchParams.get("draft") === doc.id);
      await expect(page.getByRole("heading", { name: "Review purchase", exact: true })).toBeVisible();
      await page
        .locator(".purchase-review-content")
        .getByText("Cotton kurta", { exact: true })
        .waitFor();
      await shot("purchase-resumed");
      await page.goto(base + "/more");
      await page
        .getByRole("link", { name: "Purchase records", exact: true })
        .click();
      await page.getByText("Recorded supplier", { exact: true }).waitFor();
      assert.equal(
        await page.getByText("Example Textiles", { exact: true }).count(),
        0,
      );
      await shot("purchase-records");
    }
    await page.goto(base + "/production");
    await page.getByText("Ramesh · Embroidery", { exact: true }).waitFor();
    await shot("jobs");
    await page
      .getByRole("button", { name: "Job Receive", exact: true })
      .click();
    if (before) {
      await shot("receive-picker");
    } else {
      const next = page.getByRole("button", { name: /^Continue with \d+ issues?$/ }),
        ramesh = page.getByRole("checkbox", { name: "Ramesh · JI-501" }),
        salim = page.getByRole("checkbox", { name: "Salim · JI-503" });
      await expect(next).toBeDisabled();
      await shot("jobs-selection-none");
      await ramesh.click();
      await expect(next).toHaveText("Continue with 1 issue");
      await salim.click();
      await expect(next).toHaveText("Continue with 2 issues");
      await ramesh.click();
      await expect(salim).toBeChecked();
      await expect(ramesh).not.toBeChecked();
      await next.click();
      await page
        .getByLabel("Came back Cotton lining", { exact: true })
        .waitFor();
      await expect(page.locator("dialog[open] .pr-detail-facts")).toContainText(
        "JI-503",
      );
      await shot("receive-salim");
      await page
        .getByRole("button", { name: "Back from Job Receive", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Back to Production", exact: true })
        .click();
      if (
        await page.getByRole("button", { name: "Cancel", exact: true }).count()
      )
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
      await page
        .getByRole("button", { name: "Job Receive", exact: true })
        .click();
      await ramesh.click();
      await salim.click();
      await shot("jobs-selection-both");
      await next.click();
      await page
        .getByRole("heading", { name: "2 Job Issues selected", exact: true })
        .waitFor();
      assert.equal(writes.length, 0, "Selection and Continue cannot post");
      await page
        .getByRole("button", { name: "+ Add received item", exact: true })
        .click();
      await expect(
        page.getByRole("dialog", { name: "Source Job Issue", exact: true }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Close", exact: true }).click();
      for (const [index, job] of jobs.entries()) {
        await page
          .getByRole("button", { name: /^Enter receipt details/ })
          .nth(0)
          .click();
        for (const input of job.inputs)
          await page
            .getByLabel(`Came back ${input.name}`, { exact: true })
            .fill(index ? "3" : "0");
        await page
          .getByRole("button", {
            name: "Use these receipt details",
            exact: true,
          })
          .click();
      }
      await shot("multi-receive");
      await page
        .getByRole("button", { name: "Review received items", exact: true })
        .click();
      await shot("multi-review");
      assert.equal(writes.length, 0);
      await page
        .getByRole("button", { name: "Back to edit", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Review received items", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Confirm Job Receive", exact: true })
        .click();
      await page
        .getByText("Fixture lost acknowledgement", { exact: true })
        .waitFor();
      await page.reload();
      await page
        .getByRole("button", {
          name: "Retry original Job Receive",
          exact: true,
        })
        .click();
      await page
        .getByRole("heading", { name: "Job Receive recorded", exact: true })
        .waitFor();
      assert.equal(batchAttempts, 2);
      assert.equal(batchRequest.commands[0].payload.materials[0].used, 6);
      assert.equal(batchRequest.commands[1].payload.materials[0].used, 17);
      assert.equal(batchRequest.commands[0].payload.location, location);
      await shot("multi-recorded");
      await page
        .getByRole("button", { name: "Back to Production", exact: true })
        .click();
    }
    await page.goto(base + "/sales");
    await page.locator(".wf-catalogue-grid").waitFor();
    await shot("sell");
    if (!before) {
      const inventory = page.locator(".wf-catalogue-grid");
      await page
        .getByRole("button", { name: "Add Cotton kurta", exact: true })
        .click();
      await expect(page.getByRole("status").filter({hasText: "Added to cart"})).toBeVisible();
      await page.locator(".sv-footer").getByRole("button", {name: /View cart/}).click();
      await page.getByRole("button", {name:"Continue to invoice checkout", exact:true}).click();
      await page.getByRole("button", {name:"Select exact piece · Cotton kurta", exact:true}).click();
      await expect(page.getByRole("heading", {name:"Select piece or lot", exact:true})).toBeVisible();
      await page.getByRole("button", {name:/UF-EX-0/}).first().click();
      await page.getByRole("button", {name:"Back",exact:true}).click();
      await page.getByRole("button", {name:"Close cart",exact:true}).click();
      await expect(page.locator(".sv-footer").getByRole("button", {name:/View cart/})).toBeVisible();
      const gridOriginal = await inventory.boundingBox();
      await page
        .getByRole("button", { name: "Filter sales inventory", exact: true })
        .click();
      await shot("filters");
      let dialog = page.getByRole("dialog", { name: "Filters", exact: true });
      const popup = await dialog.boundingBox(),
        cart = await page.locator(".sv-footer").boundingBox();
      assert(
        Math.abs(popup.y + popup.height - 844) <= 1,
        "Filter sheet anchors to the screen bottom",
      );
      const gridBefore = await inventory.boundingBox();
      assert.equal(
        gridBefore.y,
        gridOriginal.y,
        "Modal filter must not reflow catalogue",
      );
      await dialog.getByRole("button", { name: /^Colour/ }).click();
      await page.getByRole("button", { name: "Navy", exact: true }).click();
      await page
        .getByRole("button", { name: "Back to filters", exact: true })
        .click();
      await dialog.getByRole("button", { name: /^Size/ }).click();
      await page.getByRole("button", { name: "L", exact: true }).click();
      await applyFilters();
      await expect(
        page.getByRole("heading", { name: "No matching products", exact: true }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: /^(Clear filters$|Clear search)/ })
        .first()
        .click();
      await inventory.waitFor();
      await page
        .getByRole("button", { name: "Filter sales inventory", exact: true })
        .click();
      await dialog.getByRole("button", { name: /^Category/ }).click();
      await page.getByRole("button", { name: "Kurtas", exact: true }).click();
      await page.getByRole("button", { name: "Shirts", exact: true }).click();
      await page
        .getByRole("button", { name: "Back to filters", exact: true })
        .click();
      await dialog.getByRole("button", { name: /^Fabric/ }).click();
      await page.getByRole("button", { name: "Cotton", exact: true }).click();
      await page
        .getByRole("button", { name: "Back to filters", exact: true })
        .click();
      await dialog.getByRole("button", { name: /^Availability/ }).click();
      await page
        .getByRole("button", { name: "Available here", exact: true })
        .click();
      await applyFilters();
      await expect(page.locator(".wf-catalogue-card")).toHaveCount(3);
      await expect(page.locator(".sv-footer")).toContainText("1 pcs");
      await page
        .getByRole("button", { name: /^(Clear filters$|Clear search)/ })
        .first()
        .click();
      await inventory.waitFor();
      assert.equal(await page.locator(".wf-catalogue-card").count(), 4);
      await expect(page.locator(".sv-footer")).toContainText("1 pcs");
      await page
        .getByRole("button", { name: "Sort sales inventory", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Price high–low", exact: true })
        .click();
      await applyFilters();
      await expect(page.locator(".wf-catalogue-card").first()).toContainText(
        "Cotton kurta Rust",
      );
      await page
        .getByRole("button", { name: "Filter sales inventory", exact: true })
        .click();
      await dialog.getByRole("button", { name: /^Price/ }).click();
      await page
        .getByRole("button", { name: "Enter maximum…", exact: true })
        .click();
      await page
        .getByRole("spinbutton", { name: "Maximum price", exact: true })
        .fill("800");
      await shot("price");
      await applyFilters();
      await expect(page.locator(".wf-catalogue-card")).toHaveCount(2);
      await expect(page.locator(".sv-footer")).toContainText("1 pcs");
      await page
        .getByRole("button", { name: "Filter sales inventory", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Close filters", exact: true })
        .click();
      await expect(page.locator(".wf-catalogue-card")).toHaveCount(2);
      await expect(page.locator(".sv-footer")).toContainText("1 pcs");
      const visit = new URL(page.url()).searchParams.get("visit");
      await page.getByRole("button", { name: "Sales Orders", exact: true }).click();
      await page.getByRole("link", { name: /SO-2048/ }).waitFor();
      await shot("orders");
      await page.getByRole("button", { name: "Filter Sales Orders", exact: true }).click();
      const orderOptions = page.getByRole("dialog", { name: "Filter Sales Orders", exact: true });
      await orderOptions.getByText("Sales views and actions", { exact: true }).click();
      await orderOptions.getByRole("button", { name: "New sale", exact: true }).click();
      const newSaleGuard = page.getByRole("dialog", {name:"Start a new sale?"});
      await expect(newSaleGuard).toContainText("1 piece");
      await newSaleGuard.getByRole("button", {name:"Save draft & start new sale"}).click();
      await page.locator(".wf-catalogue-grid").waitFor();
      await expect.poll(() => new URL(page.url()).searchParams.get("visit")).not.toBe(visit);
      await expect(inventory).toBeVisible();
      await expect(page.locator(".sv-footer")).toHaveCount(0);
      assert.equal(visits.get(visit).document.document.lines.length, 1, "The original cart is saved");
      assert.notEqual(
        new URL(page.url()).searchParams.get("visit"),
        visit,
        "Orders New sale creates an independent sale, not the old cart",
      );
      await page.goto(base + `/sales/orders?fromVisit=${visit}`);
      await page.getByRole("link", { name: /SO-2048/ }).click();
      await page
        .getByRole("heading", { name: "Order details", exact: true })
        .waitFor();
      await expect(page).toHaveURL(new RegExp("id=" + order.id));
      await page.goto(base + `/sales/orders?fromVisit=${visit}`);
      await page.getByRole("link", { name: "Sell", exact: true }).click();
      await expect(page.locator(".wf-catalogue-card")).toHaveCount(2);
      await page
        .getByRole("button", { name: /^(Clear filters$|Clear search)/ })
        .first()
        .click();
      await inventory.waitFor();
      await page
        .getByRole("button", { name: "Filter sales inventory", exact: true })
        .click();
      await dialog.getByRole("button", { name: /^Stock location/ }).click();
      await page
        .getByRole("button", { name: "Retail Godown", exact: true })
        .click();
      await applyFilters();
      await expect(
        page.getByRole("heading", { name: "No matching products", exact: true }),
      ).toBeVisible();
      const retained = await page.evaluate(() =>
        Object.entries(localStorage)
          .filter(
            ([key]) =>
              key.startsWith("threadflo:sales:v3:") &&
              !key.endsWith(":operation"),
          )
          .map(([, value]) => JSON.parse(value))
          .find((v) => v.document.lines.length),
      );
      assert.equal(
        retained.document.h.godown,
        location,
        "Browsing location never changes invoice stock source",
      );
      assert.equal(
        retained.document.lines.length,
        1,
        "Filtering never clears the cart",
      );
      await page
        .getByRole("button", { name: /^(Clear filters$|Clear search)/ })
        .first()
        .click();
      await inventory.waitFor();
      for (const [width, height] of [
        [360, 844],
        [412, 844],
        [1440, 1000],
        [390, 490],
      ]) {
        await page.setViewportSize({ width, height });
        await page
          .getByRole("button", { name: "Filter sales inventory", exact: true })
          .click();
        const box = await page
          .getByRole("dialog", { name: "Filters", exact: true })
          .boundingBox();
        assert(
          box.x >= 0 &&
            box.x + box.width <= width &&
            box.y >= 0 &&
            box.y + box.height <= height,
          "Bottom sheet viewport bounds",
        );
        await page.keyboard.press("Escape");
        assert.equal(
          await page
            .getByRole("dialog", { name: "Filters", exact: true })
            .count(),
          0,
        );
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth > innerWidth,
          ),
          false,
        );
      }
      await page.setViewportSize({ width: 390, height: 844 });
    }
    await page.goto(base + "/more/locations");
    await page
      .getByRole("heading", {
        name: "Godowns",
        exact: true,
      })
      .waitFor();
    if (!before) {
      await expect(page.getByRole("alert").filter({has:page.getByRole("button",{name:"Retry stock"})})).toContainText("The stock list could not be verified");
      await expect(page.getByText("No stock records at this godown")).toHaveCount(0);
      unreadableStock = false;
      await page.getByRole("button",{name:"Retry stock"}).click();
      await expect(page.getByRole("heading",{name:"Fixture garment"})).toBeVisible();
    }
    await shot("godowns");
    if (!before) {
      await page.getByRole("button", { name: "+ New", exact: true }).click();
      await page
        .getByRole("textbox", { name: "Godown name", exact: true })
        .fill("Overflow Godown");
      await page
        .getByRole("textbox", { name: "Location note", exact: true })
        .fill("Unit 2 · Back entrance");
      await shot("add-godown");
      await page
        .getByRole("button", { name: "Save godown", exact: true })
        .click();
      await expect(page.getByText("New godown saved",{exact:true})).toBeVisible();
      const created = page.getByRole("button",{name:/Overflow Godown/});
      await expect(created).toContainText("No stock yet");
      assert.equal(writes.filter(row=>row.name==="Overflow Godown").length,1);
      assert.equal(initialStore.inventoryUnits.length,3,"Location creation cannot create stock");
      const locationId = locations.find(row=>row.name==="Overflow Godown").id;
      await created.click();
      await expect(page.getByText("Unit 2 · Back entrance",{exact:true})).toBeVisible();
      await page.getByRole("button",{name:"Back to godowns"}).click();
      await created.click();
      await page.getByRole("button",{name:/Edit details/}).click();
      await page.getByRole("textbox",{name:"Location note"}).fill("Unit 2 · Side entrance");
      await page.getByRole("button",{name:"Save changes",exact:true}).click();
      await expect(page.getByText("Changes saved",{exact:true})).toBeVisible();
      await expect(page.getByText("Unit 2 · Side entrance",{exact:true})).toBeVisible();
      assert.equal(locations.find(row=>row.name==="Overflow Godown").id,locationId,"Editing cannot change location identity");
      assert.equal(initialStore.inventoryUnits.length,3);
      await shot("godown-detail");
      await page.getByRole("button",{name:"Back to godowns"}).click();
      await expect(page.getByRole("heading",{name:"Godowns",exact:true})).toBeVisible();
    }
    assert.deepEqual(errors, []);
    writeFileSync(
      `${out}/${before ? "before-" : ""}browser-results.json`,
      JSON.stringify(
        {
          result: "PASS",
          mocked: true,
          errors,
          batchAttempts,
          stages,
          writes: writes.length,
          checks: before
            ? ["baseline screenshots"]
            : [
                "unfinished-only and recorded destination",
                "resume correct purchase",
                "selection none/one/both/deselect correct issue",
                "no selection/review writes",
                "multi original-unit isolation",
                "lost acknowledgement refresh same request",
                "restored bottom sheet, staged facets, dismissal and cart retention",
                "same-variant AND/OR and numeric price",
                "staged close without applying",
                "Orders real source, independent New sale and retained Sell draft",
                "360/390/412/1440/keyboard-height bounds",
                "godown New/create/detail/edit/list retains identity and no stock",
              ],
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS " +
        (before ? "baseline captures" : "final redesign browser contracts") +
        " " +
        out,
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
