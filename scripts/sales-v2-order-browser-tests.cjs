/* Native operational SO components, fictional HTTP responses only. Actual
 * allocation/revision/photo guards are exercised in the native SQL suite. */
const { chromium, expect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  { mkdirSync, writeFileSync, readFileSync } = require("node:fs");
const {
  id,
  entity,
  location,
  initialStore,
  locations,
} = require("./fixtures/design-fidelity.cjs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = process.env.SALES_ORDER_TEST_OUT || "/private/tmp/threadflo-sales-v2-qa/orders";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
mkdirSync(out, { recursive: true });
const nativeFrames = JSON.parse(
  readFileSync("docs/sales-v2/figma-registry.json", "utf8"),
).sections.flatMap((section) => section.frames);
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
      { store: initialStore },
    );
    const cartId = id(1600),
      customers = [
        { id: id(1501), name: "Aditi Sharma", phone: "0000001234" },
        { id: id(1601), name: "Aditi Sharma", phone: "0000008821" },
      ];
    const cart = {
      id: cartId,
      revision: 1,
      status: "active",
      document: {
        id: cartId,
        form: "si",
        h: {
          company_entity_id: entity,
          party: "",
          customer_name: "",
          mobile: "",
          date: "2026-11-23",
          godown: location,
        },
        lines: [
          {
            id: id(1602),
            pid: initialStore.products[0].id,
            name: "Cotton kurta",
            code: "CK18",
            qty: 2,
            rate: 1050,
            unit: "pcs",
            pieceColour: "Navy",
            pieceSize: "M",
          },
        ],
        conf: {},
        history: [],
      },
    };
    let order = {
      id: id(1500),
      entity,
      reference: "SO-2048",
      revision: 1,
      status: "open",
      customer: { id: id(1501), name: "Aditi Sharma", phone: "0000001234" },
      neededBy: "2026-11-28",
      lines: [
        {
          id: id(1502),
          kind: "ready",
          productId: initialStore.products[0].id,
          name: "Ready-made",
          code: "CK18",
          colour: "Navy",
          quantity: 2,
          unit: "pcs",
          estimatedRate: 1050,
          fulfilment: "Ready",
          instructions: "",
          instructionVersion: 1,
          invoiced: 0,
          cancelled: 0,
        },
        {
          id: id(1503),
          kind: "custom",
          name: "Custom lehenga",
          code: "REF-LH12",
          colour: "Maroon",
          size: "M",
          referenceAssets: [],
          quantity: 1,
          unit: "pcs",
          estimatedRate: 8000,
          fulfilment: "Make",
          instructions: "Maroon, full sleeves, floor-length",
          instructionVersion: 1,
          invoiced: 0,
          cancelled: 0,
        },
      ],
    };
    const readyLine = order.lines[0];
    order.lines.splice(
      1,
      0,
      {
        ...readyLine,
        id: id(1510),
        productId: initialStore.products[1]?.id || id(1512),
        name: "Kids shirt",
        quantity: 1,
        estimatedRate: 630,
      },
      {
        ...readyLine,
        id: id(1511),
        productId: initialStore.products[2]?.id || id(1513),
        name: "Festive kurta",
        quantity: 1,
        estimatedRate: 1950,
      },
    );
    let workOrders = null,
      workSummaries = {};
    let orderOverview = {
      version: 1,
      plans: [],
      reserved: 0,
      advanceReceived: 3000,
      impacts: [],
    };
    const uploads = [],
      writes = [],
      errors = [],
      consoleErrors = [],
      captures = [],
      captureDetails = [],
      page = await context.newPage();
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (["error", "warning"].includes(m.type())) consoleErrors.push(m.text());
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
            business: initialStore.businessGroup,
            entities: initialStore.companyEntities,
            locations,
            activeEntityId: entity,
          },
        });
      if (u.pathname === "/api/sales/order-attachments") {
        if (req.method() === "PUT")
          return route.fulfill({ json: { status: "stored" } });
        const body = req.postDataJSON();
        uploads.push(body);
        return route.fulfill({
          json:
            body.action === "reserve"
              ? {
                  id: body.id,
                  status: "uploading",
                  localUploadUrl: "/api/sales/order-attachments?fixture=1",
                }
              : { id: body.id, status: "stored" },
        });
      }
      if (u.pathname === "/api/sales/fulfilment") {
        // The one Sales Order page reads the order through the fulfilment projection.
        if (u.searchParams.get("view") === "progress")
          return route.fulfill({
            json: { version: 1, snapshot: "b".repeat(32), order, total: 0, quantity: 0, handed: 0, returned: 0, containsUnrelatedItems: false, next: null, invoices: [] },
          });
        return route.fulfill({
          json: {
            version: 1, sourceProjectionVersion: 1, handoverCount: 0, order, preference: "together", revision: 1,
            pieces: [], hasMore: false, reservations: [], invoices: [], advances: [], advanceUsage: [], overview: orderOverview,
          },
        });
      }
      if (u.pathname === "/api/sales/visits")
        return route.fulfill({ json: { document: cart, status: "active" } });
      if (u.pathname === "/api/sales/customers")
        return route.fulfill({ json: { customers, next: null } });
      if (u.pathname === "/api/sales/orders") {
        if (req.method() === "GET")
          return route.fulfill({
            json: u.searchParams.has("id")
              ? {
                  order,
                  revisions: [],
                  overview: orderOverview,
                  ...(u.searchParams.get("review") === "cancellation"
                    ? { version: 1, advanceRemaining: 3000 }
                    : {}),
                }
              : {
                  orders: (workOrders || [order]).filter((o) => {
                    const filters = JSON.parse(
                      u.searchParams.get("filters") || "{}",
                    );
                    return (
                      !filters.work?.length ||
                      filters.work.some((w) =>
                        w === "production"
                          ? workSummaries[o.id]?.needsProduction > 0
                          : w === "ready"
                            ? workSummaries[o.id]?.readyToInvoice
                            : true,
                      )
                    );
                  }),
                  summaries: workSummaries,
                  next: null,
                },
          });
        const body = req.postDataJSON();
        writes.push(body);
        if (body.action === "cancel") {
          order = {
            ...order,
            status: "cancelled",
            revision: order.revision + 1,
            lines: order.lines.map((l) => ({
              ...l,
              cancelled: l.quantity - l.invoiced,
            })),
          };
          return route.fulfill({ json: { order, operation: body.operation } });
        }
        if (body.action === "preview")
          return route.fulfill({
            json: {
              impacts: [
                {
                  allocationId: id(1504),
                  productionOrderId: id(1505),
                  productionReference: "PRD-FICTIONAL-330",
                  lineId: id(1503),
                  original: {
                    instructions: order.lines.find((l) => l.kind === "custom")
                      .instructions,
                    instructionVersion: 1,
                  },
                  requested: {
                    instructions: body.order.lines.find(
                      (l) => l.kind === "custom",
                    ).instructions,
                  },
                  issues: [
                    {
                      id: id(1506),
                      reference: "JI-FICTIONAL-630",
                      version: 1,
                      status: "active",
                    },
                  ],
                },
              ],
            },
          });
        order = {
          ...body.order,
          reference: body.order.reference || "SO-2061",
          revision: body.order.revision + 1,
          lines: body.order.lines.map((l) => ({
            ...l,
            instructionVersion: l.id === id(1503) ? 2 : l.instructionVersion,
          })),
        };
        return route.fulfill({ json: { order, operation: body.operation } });
      }
      return route.fulfill({ json: {} });
    });
    async function shot(name) {
      captures.push(name);
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
        return document.fonts.ready;
      });
      await page
        .locator(".tf-app img")
        .evaluateAll((imgs) =>
          Promise.all(imgs.map((i) => i.decode().catch(() => undefined))),
        );
      assert.deepEqual(
        await page
          .locator('.tf-app img[src^="/approved/"]')
          .evaluateAll((images) =>
            images
              .filter((image) => !image.complete || image.naturalWidth <= 0)
              .map((image) => image.getAttribute("src")),
          ),
        [],
        "Every visible approved asset must be decoded, not omitted from the screenshot",
      );
      const state =
        name.match(/(?:^|-)([A-Z]+\d{2})(?:-|$)/)?.[1] ||
        (name === "order-actions-destination-390" ? "O29" : null);
      const node =
        name
          .match(/^(\d+)-(\d+)-/)
          ?.slice(1)
          .join(":") ||
        nativeFrames.find((frame) => frame.name.includes(`· ${state} ·`))?.id ||
        null;
      captureDetails.push({
        name,
        state,
        node,
        path: `${out}/${name}.png`,
        url: page.url(),
        viewport: page.viewportSize(),
      });
      await page.screenshot({
        path: `${out}/${name}.png`,
        animations: "disabled",
      });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      const task = page.locator(".sales-v2-order-revision");
      if (await task.count()) {
        await expect(
          page.getByRole("navigation", {
            name: "Main navigation",
            exact: true,
          }),
        ).toBeHidden();
        assert.match(
          await task.evaluate((e) => getComputedStyle(e).fontFamily),
          /Manrope/,
        );
        const header = await task.locator("> .tf-task-header").boundingBox(),
          footer = await task.locator("> footer").boundingBox();
        const environment = page.locator(".tf-environment");
        const banner = await environment.isVisible() ? await environment.boundingBox() : null;
        assert.equal(header.y, banner ? banner.y + banner.height : 0);
        const issuedReview = node === "2957:28805";
        assert.equal(header.height, issuedReview ? 81 : 76);
        const dockHeight = issuedReview ? 128 : 123;
        assert.equal(footer.height, dockHeight);
        assert.equal(footer.y, page.viewportSize().height - dockHeight);
        for (const action of await task.locator("footer > .tf-button").all()) {
          assert.equal((await action.boundingBox()).height, 48);
        }
        assert.equal(
          (await task.locator(issuedReview ? ".sales-issued-revision" : ".sales-v2-source-context").boundingBox()).width,
          page.viewportSize().width - (issuedReview ? 40 : 36),
        );
      }
    }
    // A saved order opens on the one Sales Order page (details and fulfilment together).
    const orderPage = `/sales/orders/fulfilment?id=${order.id}&entity=${entity}`;
    const screen = page.locator(".sales-v2-fulfilment-overview");
    const openOrder = async (query = "") => {
      await page.goto(`${base}/sales/orders?id=${order.id}${query}`);
      await expect(page).toHaveURL(base + orderPage);
      await expect(
        page.getByRole("heading", { name: "Sales Order", exact: true }),
      ).toBeVisible();
    };
    const itemDetail = (name) =>
      screen.locator(".sales-v2-fulfilment-line").filter({ hasText: name }).locator("small");
    await openOrder("&saved=1");
    await expect(screen.locator(".sales-v2-order-context > span")).toHaveText("Open · 1 piece to make");
    await expect(
      page.getByRole("link", { name: "Create Production Order", exact: true }),
    ).toBeVisible();
    assert.equal(
      await page
        .locator('.sales-v2-overview-footer [data-tf-action="primary"]')
        .count(),
      1,
    );
    await expect(screen.getByText("More details", { exact: true })).toHaveCount(0);
    await shot("saved-order-390");
    const originalOrder = structuredClone(order);
    await openOrder();
    await expect(itemDetail("Custom lehenga")).toHaveText("1 to make · not planned yet");
    await expect(
      page.getByRole("link", { name: "Create Production Order", exact: true }),
    ).toHaveAttribute(
      "href",
      `/production?section=orders&entity=${entity}&sourceOrder=${order.id}&sourceContext=fulfilment`,
    );
    await shot("2957-28419-order-needs-planning-390");
    order.lines.find((l) => l.kind === "custom").quantity = 10;
    order.lines.find((l) => l.kind === "custom").name = "Embroidered kurtas";
    order.lines.find((l) => l.kind === "custom").estimatedRate = 2500;
    order.reference = "SO-2055";
    order.customer = { name: "Arjun Textiles", id: id(1520), phone: "" };
    orderOverview = {
      ...orderOverview,
      plans: [
        {
          lineId: id(1503),
          quantity: 6,
          productionOrderId: id(1530),
          reference: "PRD-103",
          issued: false,
        },
      ],
      workState: { unplanned: 4 },
    };
    await openOrder();
    // Partly planned: the rest can still be planned, and the planned work can be opened.
    await expect(itemDetail("Embroidered kurtas")).toHaveText("4 to make · 6 planned");
    await expect(
      screen.locator("footer").getByRole("link", { name: "Create Production Order", exact: true }),
    ).toBeVisible();
    await expect(
      screen.getByRole("link", { name: "Open Production Order", exact: true }),
    ).toHaveAttribute(
      "href",
      `/production?section=orders&entity=${entity}&order=${id(1530)}&returnTo=${encodeURIComponent(orderPage)}`,
    );
    await shot("order-partly-planned-390");
    orderOverview = {
      ...orderOverview,
      plans: [
        ...orderOverview.plans,
        {
          lineId: id(1503),
          quantity: 4,
          productionOrderId: id(1531),
          reference: "PRD-108",
          issued: false,
        },
      ],
      workState: { unplanned: 0 },
    };
    await openOrder();
    await expect(itemDetail("Embroidered kurtas")).toHaveText("10 planned · PRD-103 · PRD-108");
    await expect(
      page.getByRole("link", { name: "View Production Orders", exact: true }),
    ).toHaveAttribute(
      "href",
      `/production?section=orders&entity=${entity}&sourceOrderFilter=${order.id}&returnTo=${encodeURIComponent(orderPage)}`,
    );
    await shot("order-fully-planned-390");
    order = structuredClone(originalOrder);
    orderOverview = {
      ...orderOverview,
      plans: [
        {
          lineId: id(1503),
          quantity: 1,
          productionOrderId: id(1530),
          reference: "PRD-310",
          issued: false,
        },
      ],
      workState: { unplanned: 0 },
    };
    await openOrder();
    await expect(itemDetail("Custom lehenga")).toHaveText("1 planned · PRD-310");
    await expect(
      page.getByRole("link", { name: "View Production Order", exact: true }),
    ).toHaveAttribute(
      "href",
      `/production?section=orders&entity=${entity}&order=${id(1530)}&returnTo=${encodeURIComponent(orderPage)}`,
    );
    await shot("order-linked-plan-390");
    order.lines = order.lines.filter((l) => l.kind === "ready");
    order.reference = "SO-2060";
    orderOverview = {
      ...orderOverview,
      plans: [],
      advanceReceived: 0,
      workState: { unplanned: 0 },
    };
    await openOrder();
    // Nothing is ready and nothing needs making: the page offers only Done.
    await expect(screen.locator(".sales-v2-order-context > span")).toHaveText("Open");
    await expect(screen.locator("footer a")).toHaveCount(1);
    await expect(
      screen.locator("footer").getByRole("link", { name: "Done", exact: true }),
    ).toHaveAttribute("href", "/sales/orders");
    await shot("order-ready-only-390");
    order = originalOrder;
    orderOverview = {
      version: 1,
      plans: [],
      reserved: 0,
      advanceReceived: 3000,
      impacts: [],
    };
    assert.equal(
      await page.getByText("Order actions", { exact: true }).count(),
      0,
      "Do not invent the entry the owner explicitly reserved for redesign",
    );
    await page.goto(`${base}/sales/orders?id=${order.id}&actions=1`);
    await expect(
      page.getByRole("button", { name: "Change instructions", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Cancel remaining", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Opening screen…", { exact: true }),
    ).toHaveCount(0);
    await shot("order-actions-destination-390");
    await page
      .getByRole("button", { name: "Change instructions", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Change instructions", exact: true }),
    ).toBeVisible();
    await page
      .getByLabel("New instructions", { exact: true })
      .fill("Change sleeves to 3/4 length");
    await shot("2464-14490-edit-instructions-390");
    await page
      .getByRole("button", {
        name: "Add new photo or measurements ›",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Custom item", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Make it", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await shot("custom-make-390");
    await page.getByRole("button", { name: "Buy it", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Buy it", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await shot("custom-source-390");
    await page.getByRole("button", { name: "Make it", exact: true }).click();
    await page
      .getByRole("button", { name: /^Details and attachments/ })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Instructions", exact: true }),
    ).toBeVisible();
    await page
      .getByLabel("What should be different?", { exact: true })
      .fill(
        "Maroon instead of the reference colour.\nFull sleeves. Floor-length finish.",
      );
    await shot("2464-13915-instructions-390");
    const instructions = page.getByRole("dialog", {
      name: "Instructions",
      exact: true,
    });
    assert.equal((await instructions.boundingBox()).height, 622);
    assert.equal(
      (
        await instructions
          .getByRole("button", { name: "Save instructions", exact: true })
          .boundingBox()
      ).y,
      762,
    );
    assert.match(
      await instructions
        .getByLabel("What should be different?", { exact: true })
        .evaluate((e) => getComputedStyle(e).fontFamily),
      /Manrope/,
    );
    const invalidChooser = page.waitForEvent("filechooser");
    await instructions
      .getByRole("button", { name: "＋ Photo", exact: true })
      .click();
    await (
      await invalidChooser
    ).setFiles({
      name: "not-a-supported-original.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Fictional unsupported attachment"),
    });
    await expect(instructions.getByRole("alert")).toContainText(
      "supported original",
    );
    await expect(
      instructions.getByRole("button", {
        name: "Save instructions",
        exact: true,
      }),
    ).toBeDisabled();
    await instructions
      .getByRole("button", { name: "Retry retained original", exact: true })
      .click();
    await expect(instructions.getByRole("alert")).toContainText(
      "supported original",
    );
    assert.equal(
      uploads.length,
      0,
      "Invalid media is rejected before any upload reservation or inference request",
    );
    await instructions
      .getByRole("button", { name: "Discard failed attachment", exact: true })
      .click();
    await expect(instructions.getByRole("alert")).toHaveCount(0);
    const png = await require("sharp")({
      create: { width: 8, height: 8, channels: 3, background: "#ffffff" },
    })
      .png()
      .toBuffer();
    for (const [label, name, mimeType, buffer] of [
      ["＋ Photo", "fictional-photo.png", "image/png", png],
      [
        "＋ Voice",
        "fictional-voice.wav",
        "audio/wav",
        Buffer.from("RIFF0000WAVEfictional"),
      ],
      ["＋ Measurements", "fictional-measurements.png", "image/png", png],
      [
        "＋ Photo",
        "fictional-video.mp4",
        "video/mp4",
        Buffer.from("0000ftypisomfictional"),
      ],
    ]) {
      const chooser = page.waitForEvent("filechooser");
      await instructions
        .getByRole("button", { name: label, exact: true })
        .click();
      await (await chooser).setFiles({ name, mimeType, buffer });
      await expect(
        instructions.getByRole("button", {
          name: "Save instructions",
          exact: true,
        }),
      ).toBeEnabled();
    }
    assert.deepEqual(
      uploads.filter((u) => u.action === "reserve").map((u) => u.kind),
      ["photo", "voice", "measurement", "video"],
    );
    await expect(
      instructions.getByText("4 attachments", { exact: true }),
    ).toBeVisible();
    await shot("instructions-four-media-types-390");
    await page.setViewportSize({ width: 390, height: 500 });
    await instructions
      .getByRole("button", { name: "Save instructions", exact: true })
      .scrollIntoViewIfNeeded();
    await shot("instructions-short-screen-reachable");
    await page
      .getByRole("button", { name: "Save instructions", exact: true })
      .click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: /^Reference design/ }).click();
    await page.getByLabel("Requested size", { exact: true }).fill("L");
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await page
      .getByLabel("Requested changes", { exact: true })
      .fill("Maroon, full sleeves, floor-length, size L");
    await page
      .getByRole("button", { name: "Save custom item", exact: true })
      .click();
    assert.equal(
      writes.length,
      0,
      "Editing draft custom specs does not start Production or reserve anything",
    );
    // The work is already with a karigar, so "Save change" first shows what is affected.
    await page
      .getByRole("button", { name: "Save change", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Change order", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".sales-issued-revision-status")).toHaveText(
      "Work is with the karigar",
    );
    const issuedWork = page.getByRole("link", { name: /JI-FICTIONAL-630/ });
    await expect(issuedWork).toContainText("Karigar has the first instructions");
    await expect(issuedWork).toHaveAttribute("href", "/production?" + new URLSearchParams({ entity, job: id(1506) }));
    await expect(page.getByText("Change asked for", {exact:true})).toBeVisible();
    await expect(page.locator(".sales-issued-revision")).toContainText(
      "karigar has not agreed yet",
    );
    await expect(page.locator(".sales-issued-revision-note")).toHaveText(
      "The karigar must agree before the work changes.",
    );
    assert.equal(writes.filter((w) => w.action === "save").length, 0);
    await shot("2957-28805-production-impact-review-390");
    await page
      .getByRole("button", {
        name: "Save change",
        exact: true,
      })
      .click();
    // A saved change goes straight back to the Sales Order.
    await expect(page).toHaveURL(base + orderPage);
    await expect(
      page.getByRole("heading", { name: "Sales Order", exact: true }),
    ).toBeVisible();
    assert.equal(writes.filter((w) => w.action === "save").length, 1);
    assert.deepEqual(
      writes
        .find((w) => w.action === "save")
        .order.lines.find((l) => l.kind === "custom")
        .attachments.map((a) => a.kind),
      ["photo", "voice", "measurement", "video"],
    );
    assert.deepEqual(
      writes.find((w) => w.action === "save").order.productionImpactReview,
      { revision: 1, allocationIds: [id(1504)] },
    );
    await page.goto(base + "/sales/orders?new=1&custom=1");
    await expect(
      page.getByRole("dialog", { name: "Custom item", exact: true }),
    ).toBeVisible();
    await page
      .getByLabel("Custom item name", { exact: true })
      .fill("New custom request");
    await page
      .getByRole("button", { name: "Save custom item", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Choose customer", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Choose customer", exact: true }),
    ).toBeVisible();
    assert.equal(
      writes.filter((w) => w.action === "save").length,
      1,
      "Named customer guard stops a new SO before a write",
    );
    await shot("named-customer-guard-390");
    await page.setViewportSize({ width: 320, height: 720 });
    await shot("named-customer-guard-320");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/sales/orders?new=1&fromVisit=${cartId}`);
    await expect(
      page.getByRole("heading", { name: "New Sales Order", exact: true }),
    ).toBeVisible();
    await page.getByLabel("Needed by", { exact: true }).fill("2026-11-28");
    await expect(page.locator(".so-ready-group")).toContainText(
      "1 design · 2 pieces",
    );
    await expect(page.locator(".so-customer")).toContainText("Walk-in");
    await shot("2464-15424-O34-cart-customer-required");
    await page
      .getByRole("button", { name: "Choose customer", exact: true })
      .click();
    await page
      .getByLabel("Search by name or phone", { exact: true })
      .fill("Aditi");
    await expect(page.locator(".sv-customer-results button")).toHaveCount(2);
    await shot("2464-15520-O36-customer-search-results");
    // One tap chooses the customer; there is no second confirm button.
    await page.locator(".sv-customer-results button").first().click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".so-customer")).toContainText("Aditi Sharma");
    await shot("2464-15602-O37-customer-selected");
    orderOverview = {
      version: 1,
      plans: [],
      reserved: 0,
      advanceReceived: 0,
      impacts: [],
      workState: { unplanned: 0 },
    };
    await page
      .getByRole("button", { name: "Save Sales Order", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Sales Order", exact: true }),
    ).toBeVisible();
    // The saved order opens on the one Sales Order page.
    await expect(page).toHaveURL(
      `${base}/sales/orders/fulfilment?id=${order.id}&entity=${entity}`,
    );
    await expect(itemDetail("Ready-made")).toBeVisible();
    await shot("O35-ready-two-saved");
    assert.equal(writes.filter((w) => w.action === "save").length, 2);
    order = {
      ...structuredClone(originalOrder),
      reference: "SO-2048",
      lines: originalOrder.lines.map((l) => ({
        ...l,
        ...(l.kind === "custom" ? { fulfilment: "Source" } : {}),
      })),
    };
    orderOverview = {
      version: 1,
      plans: [],
      reserved: 0,
      advanceReceived: 3000,
      impacts: [],
      workState: { needsPurchase: 1, unplanned: 0 },
    };
    // A sourced order opens on its waiting page; the full order page is one tap away.
    await page.goto(`${base}/sales/orders?id=${order.id}&saved=1`);
    await expect(page.locator(".source-mixed-status")).toHaveText(
      "Waiting for the supplier",
    );
    await expect(
      page.getByRole("button", { name: "Choose received item", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /^Ready-made/ }),
    ).toHaveAttribute(
      "href",
      `/sales/orders/fulfilment?id=${order.id}&entity=${entity}&view=order`,
    );
    await shot("2957-28492-source-order-saved");
    await page.goto(base + "/manifest.json");
    const draft = {
      ...structuredClone(originalOrder),
      id: id(1650),
      reference: "",
      revision: 0,
      initialAdvance: {
        amount: 3000,
        method: "UPI",
        reference: "",
        date: "2026-11-23",
        received: true,
      },
    };
    await page.evaluate(
      ({ draft, entity }) =>
        localStorage.setItem(
          `threadflo:sales-order:v1:demo-palki-2026:u-owner:${entity}:new`,
          JSON.stringify({ draft }),
        ),
      { draft, entity },
    );
    await page.goto(base + "/sales/orders?new=1");
    await expect(page.getByRole("button", {name:"Expand ready-made items"})).toContainText(
      "3 designs · 4 pieces",
    );
    await shot("2957-28163-new-ready-custom");
    await page.getByRole("button", { name: /Custom lehenga.*to make.*REF-LH12/ }).click();
    await expect(
      page.getByRole("dialog", { name: "Custom item", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Make it", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await shot("O04-initial-order-custom-make");
    await page
      .getByRole("button", { name: /^Details and attachments/ })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Instructions", exact: true }),
    ).toBeVisible();
    await shot("O05-initial-order-instructions");
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("dialog", { name: "Instructions", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("dialog", { name: "Custom item", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Buy it", exact: true }).click();
    await shot("O06-initial-order-custom-source");
    await page
      .getByRole("button", { name: "Save custom item", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Custom item", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", {name:/Custom lehenga.*to buy/}),
    ).toContainText("to buy · REF-LH12");
    await shot("2957-28234-source-editor");
    assert.equal(
      writes.filter((w) => w.action === "save").length,
      2,
      "Editing a new Source request creates no Purchase, plan, stock or SO command",
    );
    cart.document.h.party = id(1603);
    cart.document.h.customer_name = "Meera Textiles";
    cart.document.h.mobile = "0000007788";
    cart.document.lines.push({
      id: id(1604),
      pid: initialStore.products[2].id,
      name: "Kids shirt",
      code: "KS20",
      qty: 1,
      rate: 630,
      unit: "pcs",
      pieceColour: "Navy",
      pieceSize: "S",
    });
    await page.goto(`${base}/sales/orders?new=1&fromVisit=${cartId}`);
    await page.getByLabel("Needed by", { exact: true }).fill("2026-11-28");
    await expect(page.locator(".so-ready-group")).toContainText(
      "2 designs · 3 pieces",
    );
    await shot("2464-13787-O03-cart-three-pieces");
    order = structuredClone(originalOrder);
    order.lines[0].invoiced = 2;
    order.lines[1].invoiced = 1;
    orderOverview = {
      version: 1,
      plans: [
        {
          lineId: id(1503),
          quantity: 1,
          productionOrderId: id(1505),
          reference: "PRD-330",
          issued: true,
        },
      ],
      reserved: 0,
      advanceReceived: 3000,
      impacts: [],
    };
    await page.goto(`${base}/sales/orders?id=${order.id}&actions=1`);
    await expect(
      page.getByText("Work already started", { exact: true }),
    ).toBeVisible();
    await expect(page.locator(".sales-v2-order-actions-summary")).toContainText(
      "5 ordered · 3 invoiced · 2 open",
    );
    await expect(page.locator(".sales-v2-order-actions-line")).toHaveCount(2);
    await expect(
      page.locator(".sales-v2-order-actions-line").first(),
    ).toContainText("PRD-330 started · 1 still unbilled");
    await expect(
      page.locator(".sales-v2-order-actions-line").last(),
    ).toContainText("1 ready-made piece still unbilled");
    await shot("O29-issued-work-actions");
    order = structuredClone(originalOrder);
    order.lines[0].invoiced = 1;
    orderOverview = {
      version: 1,
      plans: [
        {
          lineId: id(1503),
          quantity: 1,
          productionOrderId: id(1505),
          reference: "PRD-310",
          issued: true,
        },
      ],
      reserved: 0,
      advanceReceived: 3000,
      impacts: [],
    };
    await page.goto(`${base}/sales/orders?id=${order.id}&cancel=1`);
    await expect(
      page.getByRole("button", { name: "Cancel these items", exact: true }),
    ).toBeEnabled();
    await shot("2464-14591-O20-cancellation-review");
    await page
      .getByRole("button", { name: "Cancel these items", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Order cancellation", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Audit history retained", { exact: true }),
    ).toBeVisible();
    await shot("2464-14630-O21-cancellation-recorded");
    assert.equal(writes.filter((w) => w.action === "cancel").length, 1);
    const arjun = {
      ...structuredClone(originalOrder),
      id: id(1670),
      reference: "SO-2055",
      customer: { id: id(1671), name: "Arjun Textiles", phone: "" },
    };
    arjun.lines.find((l) => l.kind === "custom").quantity = 10;
    const meera = {
      ...structuredClone(originalOrder),
      id: id(1672),
      reference: "SO-2060",
      customer: { id: id(1603), name: "Meera Textiles", phone: "" },
      lines: [{ ...structuredClone(originalOrder.lines[0]), quantity: 3 }],
    };
    workOrders = [structuredClone(originalOrder), arjun, meera];
    workSummaries = Object.fromEntries(
      workOrders.map((o, i) => [
        o.id,
        {
          ordered: i === 0 ? 5 : i === 1 ? 14 : 3,
          remaining: i === 0 ? 5 : i === 1 ? 14 : 3,
          quantities: { pcs: i === 0 ? 5 : i === 1 ? 14 : 3 },
          needsProduction: i === 0 ? 1 : i === 1 ? 10 : 0,
          needsPurchase: 0,
          readyToInvoice: i === 2,
          awaitingFulfilment: i !== 2,
          planned: i === 1 ? 6 : 0,
          unplanned: i === 0 ? 1 : i === 1 ? 4 : 0,
          reserved: 0,
        },
      ]),
    );
    await page.goto(base + "/sales/orders");
    await expect(page.locator(".so-order-row")).toHaveCount(3);
    assert.equal(
      await page
        .locator(".final-sales-orders")
        .evaluate((element) => getComputedStyle(element).backgroundColor),
      "rgb(255, 255, 255)",
    );
    assert.equal(
      await page
        .locator(".so-worklist")
        .evaluate((element) => getComputedStyle(element).backgroundColor),
      "rgb(255, 255, 255)",
    );
    await shot("2956-27156-all-open");
    const neha = {
      ...structuredClone(originalOrder),
      id: id(1673),
      reference: "SO-213",
      customer: { id: id(1674), name: "Neha", phone: "" },
      lines: [
        {
          ...structuredClone(
            originalOrder.lines.find((l) => l.kind === "custom"),
          ),
          name: "Blue kurta",
          quantity: 2,
        },
      ],
    };
    const meeraCustom = {
      ...structuredClone(neha),
      id: id(1675),
      reference: "SO-2051",
      customer: { id: id(1676), name: "Meera Shah", phone: "" },
      lines: [{ ...neha.lines[0], quantity: 1 }],
    };
    workOrders = [neha, meeraCustom, arjun];
    for (const [i, o] of [neha, meeraCustom].entries())
      workSummaries[o.id] = {
        ordered: 2 - i,
        remaining: 2 - i,
        quantities: { pcs: 2 - i },
        needsProduction: 2 - i,
        needsPurchase: 0,
        readyToInvoice: false,
        awaitingFulfilment: true,
        planned: 0,
        unplanned: 2 - i,
        reserved: 0,
      };
    await page
      .getByRole("button", { name: "Filter Sales Orders", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Needs production", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Show matching orders", exact: true })
      .click();
    await expect(
      page.getByRole("link", {name: /Arjun Textiles/}).filter({hasText: "4 custom pieces to plan · 6 planned"}),
    ).toBeVisible();
    await expect(page.getByRole("heading", {name:"Needs production",exact:true})).toBeVisible();
    await shot("2956-27244-needs-production");
    const filter = page.getByRole("button", {name:"Filter Sales Orders",exact:true});
    const box = await filter.boundingBox();
    assert(box && box.width >= 44 && box.height >= 44);
    await filter.click();
    await expect(page.getByRole("button", {name:"Needs production",exact:true})).toHaveAttribute("aria-pressed","true");
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
    assert.deepEqual(consoleErrors, []);
    writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          scope: "Actual SO UI with fictional HTTP fixtures, not DB E2E",
          errors,
          writes: writes.map((w) => w.action),
          screenshots: captures.length,
          captures,
          captureDetails,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS native custom Make/Source, structured size, draft-only edit, explicit Production impact review flag and named-customer guard; no karigar acknowledgement or resolution is invented. " +
        out,
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
