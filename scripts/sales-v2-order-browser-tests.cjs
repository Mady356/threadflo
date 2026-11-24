/* Native operational SO components, fictional HTTP responses only. Actual
 * allocation/revision/photo guards are exercised in the native SQL suite. */
const { chromium, expect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  { mkdirSync, writeFileSync } = require("node:fs");
const {
  id,
  entity,
  location,
  initialStore,
  locations,
} = require("./fixtures/design-fidelity.cjs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = "/private/tmp/threadflo-sales-v2-qa/orders";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
mkdirSync(out, { recursive: true });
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
    let order = {
      id: id(1500),
      entity,
      reference: "SO-FIXTURE-2048",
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
          quantity: 4,
          unit: "pcs",
          estimatedRate: 1170,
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
    const writes = [],
      errors = [], consoleErrors = [],
      page = await context.newPage();
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console",m=>{if(["error","warning"].includes(m.type()))consoleErrors.push(m.text());});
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
      if (u.pathname === "/api/sales/orders") {
        if (req.method() === "GET")
          return route.fulfill({
            json: u.searchParams.has("id")
              ? {
                  order,
                  revisions: [],
                  overview: {
                    version: 1,
                    plans: [],
                    reserved: 0,
                    advanceReceived: 3000,
                    impacts: [],
                  },
                }
              : { orders: [order], next: null },
          });
        const body = req.postDataJSON();
        writes.push(body);
        if (body.action === "preview")
          return route.fulfill({
            json: {
              impacts: [
                {
                  allocationId: id(1504),
                  productionOrderId: id(1505),
                  productionReference: "PRD-FICTIONAL-330",
                  lineId: id(1503),
                  original: { instructions: order.lines[1].instructions, instructionVersion: 1 },
                  requested: { instructions: body.order.lines[1].instructions },
                  issues: [{id:id(1506),reference:"JI-FICTIONAL-630",version:1,status:"active"}],
                },
              ],
            },
          });
        order = { ...body.order, revision: order.revision + 1, lines:body.order.lines.map(l=>({...l,instructionVersion:l.id===id(1503)?2:l.instructionVersion})) };
        return route.fulfill({ json: { order, operation: body.operation } });
      }
      return route.fulfill({ json: {} });
    });
    async function shot(name) {
      await page.evaluate(() => {if(document.activeElement instanceof HTMLElement)document.activeElement.blur();return document.fonts.ready;});
      await page
        .locator(".tf-app img")
        .evaluateAll((imgs) =>
          Promise.all(imgs.map((i) => i.decode().catch(() => undefined))),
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
      const task=page.locator('.sales-v2-order-revision');
      if(await task.count()){
        await expect(page.getByRole('navigation',{name:'Main navigation',exact:true})).toBeHidden();
        assert.match(await task.evaluate(e=>getComputedStyle(e).fontFamily),/Manrope/);
        const header=await task.locator('> .tf-task-header').boundingBox(),footer=await task.locator('> footer').boundingBox();
        assert.equal(header.y,0);assert.equal(header.height,74);assert.equal(footer.height,123);assert.equal(footer.y, page.viewportSize().height-123);
        for(const action of await task.locator('footer > .tf-button').all()){assert.equal((await action.boundingBox()).height,48);}
        assert.equal((await task.locator('.sales-v2-source-context').boundingBox()).width,page.viewportSize().width-36);
      }
    }
    await page.goto(`${base}/sales/orders?id=${order.id}`);
    await expect(
      page.getByRole("heading", { name: "Order details", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Plan production", exact: true }),
    ).toBeVisible();
    assert.equal(
      await page
        .locator('.sales-v2-order-details-footer [data-tf-action="primary"]')
        .count(),
      1,
    );
    await shot("saved-order-390");
    assert.equal(
      await page.getByText("Order actions", { exact: true }).count(),
      0,
      "Do not invent the entry the owner explicitly reserved for redesign",
    );
    await page.goto(`${base}/sales/orders?id=${order.id}&actions=1`);
    await shot("order-actions-destination-390");
    await page
      .getByRole("button", { name: "Change instructions", exact: true })
      .click();
    await expect(page.getByRole("heading", {name:"Edit instructions",exact:true})).toBeVisible();
    await page.getByLabel("New instruction",{exact:true}).fill("Change sleeves to 3/4 length");
    await shot("2464-14490-edit-instructions-390");
    await page
      .getByRole("button", {name:"Add new photo or measurements ›",exact:true})
      .click();
    await expect(
      page.getByRole("dialog", { name: "Custom item", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Make", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await shot("custom-make-390");
    await page.getByRole("button", { name: "Source", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Source", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await shot("custom-source-390");
    await page.getByRole("button", { name: "Make", exact: true }).click();
    await page
      .getByRole("button", { name: "Details & attachments ›", exact: true })
      .click();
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
    await page
      .getByRole("button", { name: "Review work impact", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Review changes",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText("JI-FICTIONAL-630 · sent to karigar", {exact:true}),
    ).toBeVisible();
    await shot("production-impact-review-390");
    await page
      .getByRole("button", {
        name: "Save revision & flag work",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("heading", { name: "Revision saved", exact: true }),
    ).toBeVisible();
    await shot("2464-14557-revision-saved-390");
    assert.equal(writes.filter((w) => w.action === "save").length, 1);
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
      .getByRole("button", { name: "Save sales order", exact: true })
      .click();
    await expect(page.locator('.so-body [role="alert"]')).toContainText(
      "Choose a customer",
    );
    assert.equal(
      writes.filter((w) => w.action === "save").length,
      1,
      "Named customer guard stops a new SO before a write",
    );
    await shot("named-customer-guard-390");
    await page.setViewportSize({ width: 320, height: 720 });
    await shot("named-customer-guard-320");
    assert.deepEqual(errors, []);
    assert.deepEqual(consoleErrors, []);
    writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          scope: "Actual SO UI with fictional HTTP fixtures, not DB E2E",
          errors,
          writes: writes.map((w) => w.action),
          screenshots: 7,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS native custom Make/Source, structured size, draft-only edit, explicit Production impact acknowledgement and named-customer guard. " +
        out,
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
