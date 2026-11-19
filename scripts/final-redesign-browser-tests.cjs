/** Actual operational routes, fictional HTTP/local-store fixtures. Not hosted integration. */
const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict"),
  { mkdirSync, writeFileSync } = require("node:fs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3185",
  before = process.env.FINAL_BEFORE === "1",
  out = "/private/tmp/threadflo-final-qa";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
mkdirSync(out, { recursive: true });
const id = (n) => `75000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  entity = id(1),
  location = id(2),
  retail = id(3),
  now = "2026-11-18T10:00:00Z";
const locations = [
  {
    id: location,
    name: "Main Godown",
    company_entity_id: entity,
    location_type: "godown",
    detail_revision: 1,
    location_note: "",
  },
  {
    id: retail,
    name: "Retail Godown",
    company_entity_id: entity,
    location_type: "godown",
    detail_revision: 1,
    location_note: "",
  },
];
const products = [
  ["Cotton kurta", "Navy", "M", 1050],
  ["Cotton kurta Rust", "Rust", "L", 1500],
  ["Kids shirt", "Navy", "S", 630],
  ["Cotton dupatta", "Natural", "Free size", 790],
].map(([title, colour, size, price], i) => ({
  id: id(10 + i),
  title,
  colour,
  category: i === 3 ? "Dupattas" : i === 2 ? "Shirts" : "Kurtas",
  item_master_id: id(20 + i),
  business_product_code: `EX-${i + 1}`,
  status: "active",
  product_type: "finished_goods",
  current_entity_id: entity,
  origin_entity_id: entity,
  metadata: { size, colour, fabric: "Cotton", unit: "pcs" },
  price,
  barcode: `EX-${i + 1}`,
  color_note: colour,
  created_at: now,
  updated_at: now,
}));
const initialStore = {
  isSyntheticDemo: true,
  businessGroup: {
    id: "demo-palki-2026",
    name: "Fictional shop",
    is_demo: true,
  },
  companyEntities: [
    {
      id: entity,
      name: "Fictional shop",
      business_group_id: "demo-palki-2026",
    },
  ],
  locations,
  users: [
    {
      id: "u-owner",
      name: "Fixture owner",
      role: "owner",
      default_company_entity_id: entity,
    },
  ],
  activeUserId: "u-owner",
  activeEntityId: entity,
  products,
  itemMasters: products.map((p, i) => ({
    id: p.item_master_id,
    business_id: "demo-palki-2026",
    item_name: p.title,
    item_type: "finished_goods",
    category: p.category,
    business_item_code: p.business_product_code,
    gst_inclusive_retail_rate: p.price,
    wholesale_rate: i === 0 ? 700 : 500,
    colour: p.colour,
    size: p.metadata.size,
    fabric: "Cotton",
    status: "active",
    reorderable: true,
    default_unit: "pcs",
  })),
  inventoryUnits: products.slice(0, 3).map((p, i) => ({
    id: id(30 + i),
    product_id: p.id,
    company_entity_id: entity,
    location_id: location,
    sku: p.business_product_code,
    barcode: `UF-EX-${i}`,
    quantity: 10,
    status: "in_stock",
    selling_price: p.price,
    metadata: {
      pieceColour: p.colour,
      pieceSize: p.metadata.size,
      unit: "pcs",
    },
  })),
  media: [],
  parties: [],
  purchases: [],
  purchaseLines: [],
  saleEntries: [],
  saleLines: [],
  accounting: [],
};
const workers = [
  {
    id: id(40),
    name: "Ramesh",
    party_type: "karigar",
    metadata: { workTypes: ["Embroidery"] },
  },
  {
    id: id(41),
    name: "Salim",
    party_type: "karigar",
    metadata: { workTypes: ["Stitching"] },
  },
];
const jobs = workers.map((w, i) => ({
  id: id(50 + i),
  entity,
  revision: 2,
  reference: i ? "JI-503" : "JI-501",
  worker: w.id,
  process: i ? "Stitching" : "Embroidery",
  source: location,
  due: i ? "" : "2026-11-15",
  mode: "different",
  status: "active",
  receiptMode: "grouped",
  receiptReconciliation: "closed",
  createdAt: now,
  updatedAt: now,
  references: [],
  instructions: "Retain original instructions",
  notes: "",
  rate: {},
  costs: [],
  charges: [],
  payments: [],
  outputs: [],
  orderGroups: [
    {
      id: id(60 + i),
      orderId: id(70 + i),
      orderRevision: 1,
      snapshot: {
        id: id(70 + i),
        entity,
        reference: `PRD-${101 + i}`,
        name: i ? "Cotton lining" : "Cotton kurta",
        workType: i ? "Stitching" : "Embroidery",
        revision: 1,
        status: "planned",
        items: [],
      },
    },
  ],
  inputs: (i
    ? [["Cotton lining", 20, "m"]]
    : [
        ["Blue kurta", 6, "pcs"],
        ["Red dupatta", 4, "pcs"],
      ]
  ).map(([name, quantity, unit], j) => ({
    id: id(80 + i * 10 + j),
    stockId: id(100 + i * 10 + j),
    productId: products[i].id,
    name,
    code: products[i].business_product_code,
    quantity,
    unit,
    used: 0,
    unused: 0,
    scrap: 0,
    loss: 0,
    orderGroupId: id(60 + i),
  })),
}));
const production = {
  jobs,
  workers,
  locations,
  products,
  stocks: [],
  events: [],
  moves: [],
  receipts: [],
  issues: [],
  entities: initialStore.companyEntities,
  permissions: { issue: true, receive: true, createWorker: true, move: true },
  legacy: [],
  nextCursor: null,
};
const doc = {
  id: id(200),
  form: "pe",
  h: {
    company_entity_id: entity,
    godown: location,
    supplier_name: "Example Textiles",
    bill_no: "EX-1042",
    item_identity_version: 3,
  },
  lines: [
    { id: id(201), name: "Cotton kurta", qty: 2, unit: "pcs", rate: 100 },
  ],
  history: [],
  conf: {},
};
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
      if (!before && ["sell", "filters", "orders"].includes(name)) {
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
      await page
        .locator(".wf-item-first-purchase")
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
      const next = page.getByRole("button", { name: /^Continue Job Receive/ }),
        ramesh = page.getByRole("checkbox", { name: "Ramesh · JI-501" }),
        salim = page.getByRole("checkbox", { name: "Salim · JI-503" });
      await expect(next).toBeDisabled();
      await shot("jobs-selection-none");
      await ramesh.click();
      await expect(next).toHaveText("Continue Job Receive (1)");
      await salim.click();
      await expect(next).toHaveText("Continue Job Receive (2)");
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
    await page.locator(".sv-products").waitFor();
    await shot("sell");
    if (!before) {
      const inventory = page.locator(".sv-products");
      await page
        .getByRole("button", { name: "Add Cotton kurta", exact: true })
        .click();
      await page
        .getByRole("heading", { name: "Select piece or lot", exact: true })
        .waitFor();
      await page.getByRole("button", { name: /UF-EX-0/ }).click();
      await expect(page.locator(".sv-footer")).toContainText("1 pcs");
      const gridOriginal = await inventory.boundingBox();
      await page
        .getByRole("button", { name: "Filter sales inventory", exact: true })
        .click();
      await shot("filters");
      let dialog = page.getByRole("dialog", { name: "Filters", exact: true });
      const popup = await dialog.boundingBox(),
        cart = await page.locator(".sv-footer").boundingBox();
      assert(
        popup.y + popup.height <= cart.y + 1,
        "Popover must not cover cart",
      );
      const gridBefore = await inventory.boundingBox();
      assert.equal(
        gridBefore.y,
        gridOriginal.y,
        "Anchored filter must not reflow catalogue",
      );
      await dialog.getByRole("button", { name: /^Colour/ }).click();
      await page.getByRole("button", { name: "Navy", exact: true }).click();
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await dialog.getByRole("button", { name: /^Size/ }).click();
      await page.getByRole("button", { name: "L", exact: true }).click();
      await page
        .getByRole("button", { name: "Show items", exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "No matching items", exact: true }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Clear filters", exact: true })
        .first()
        .click();
      await inventory.waitFor();
      await page
        .getByRole("button", { name: "Filter sales inventory", exact: true })
        .click();
      await dialog.getByRole("button", { name: /^Category/ }).click();
      await page.getByRole("button", { name: "Kurtas", exact: true }).click();
      await page.getByRole("button", { name: "Shirts", exact: true }).click();
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await dialog.getByRole("button", { name: /^Fabric/ }).click();
      await page.getByRole("button", { name: "Cotton", exact: true }).click();
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await dialog.getByRole("button", { name: /^Availability/ }).click();
      await page
        .getByRole("button", { name: "Available here", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Show items", exact: true })
        .click();
      await expect(page.locator(".wf-catalogue-card")).toHaveCount(3);
      await expect(page.locator(".sv-footer")).toContainText("1 pcs");
      await page
        .getByRole("button", { name: "Clear filters", exact: true })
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
      await page
        .getByRole("button", { name: "Show items", exact: true })
        .click();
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
      await page
        .getByRole("button", { name: "Show items", exact: true })
        .click();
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
      await page.getByRole("button", { name: "Orders", exact: true }).click();
      await page.getByRole("link", { name: /SO-2048/ }).waitFor();
      await shot("orders");
      await page.getByRole("button", { name: "New sale", exact: true }).click();
      await page.locator(".sv-products").waitFor();
      await expect(page.locator(".sv-footer")).toContainText("0 pcs");
      assert.notEqual(
        new URL(page.url()).searchParams.get("visit"),
        visit,
        "Orders New sale creates an independent sale, not the old cart",
      );
      await page.goto(base + `/sales/orders?fromVisit=${visit}`);
      await page.getByRole("link", { name: /SO-2048/ }).click();
      await page
        .getByRole("heading", { name: "Sales order", exact: true })
        .waitFor();
      await page.goto(base + `/sales/orders?fromVisit=${visit}`);
      await page.getByRole("link", { name: "Sell", exact: true }).click();
      await expect(page.locator(".wf-catalogue-card")).toHaveCount(2);
      await page
        .getByRole("button", { name: "Clear filters", exact: true })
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
      await page
        .getByRole("button", { name: "Show items", exact: true })
        .click();
      await expect(
        page.getByRole("heading", { name: "No matching items", exact: true }),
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
        .getByRole("button", { name: "Clear filters", exact: true })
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
          "Popover viewport bounds",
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
        name: before ? "Branches and locations" : "Godowns",
        exact: true,
      })
      .waitFor();
    await shot("godowns");
    if (!before) {
      await page.getByRole("button", { name: "New", exact: true }).click();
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
      await page.getByRole("link", { name: /Overflow Godown/ }).waitFor();
      assert.equal(
        writes.filter((w) => w.name === "Overflow Godown").length,
        1,
      );
      assert.equal(
        initialStore.inventoryUnits.length,
        3,
        "Location creation cannot create stock",
      );
      const locationId = locations.at(-1).id;
      await page.getByRole("link", { name: /Overflow Godown/ }).click();
      await page
        .getByRole("button", { name: "Edit godown", exact: true })
        .click();
      await page
        .getByRole("textbox", { name: "Location note", exact: true })
        .fill("Unit 2 · Side entrance");
      await page
        .getByRole("button", { name: "Save godown", exact: true })
        .click();
      await page.getByText("Unit 2 · Side entrance", { exact: true }).waitFor();
      assert.equal(
        locations.at(-1).id,
        locationId,
        "Editing cannot change location identity",
      );
      assert.equal(initialStore.inventoryUnits.length, 3);
      await shot("godown-detail");
      await page.getByRole("link", { name: "Locations", exact: true }).click();
      await page
        .getByRole("heading", { name: "Godowns", exact: true })
        .waitFor();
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
                "anchored no reflow/cart occlusion",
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
