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
    const readyLine=order.lines[0];
    order.lines.splice(1,0,{...readyLine,id:id(1510),productId:initialStore.products[1]?.id||id(1512),name:"Kids shirt",quantity:1,estimatedRate:630},{...readyLine,id:id(1511),productId:initialStore.products[2]?.id||id(1513),name:"Festive kurta",quantity:1,estimatedRate:1950});
    let orderOverview={version:1,plans:[],reserved:0,advanceReceived:3000,impacts:[]};
    const uploads = [], writes = [],
      errors = [], consoleErrors = [], captures = [],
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
      if(u.pathname==="/api/sales/order-attachments") {
        if(req.method()==="PUT")return route.fulfill({json:{status:"stored"}});
        const body=req.postDataJSON();uploads.push(body);
        return route.fulfill({json:body.action==="reserve"?{id:body.id,status:"uploading",localUploadUrl:"/api/sales/order-attachments?fixture=1"}:{id:body.id,status:"stored"}});
      }
      if (u.pathname === "/api/sales/orders") {
        if (req.method() === "GET")
          return route.fulfill({
            json: u.searchParams.has("id")
              ? {
                  order,
                  revisions: [],
                  overview: orderOverview,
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
                  original: { instructions: order.lines.find(l=>l.kind==='custom').instructions, instructionVersion: 1 },
                  requested: { instructions: body.order.lines.find(l=>l.kind==='custom').instructions },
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
      captures.push(name);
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
    await page.goto(`${base}/sales/orders?id=${order.id}&saved=1`);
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
    const originalOrder=structuredClone(order);
    await page.goto(`${base}/sales/orders?id=${order.id}`);
    await expect(page.getByRole("link",{name:"Create Production Order",exact:true})).toBeVisible();
    await shot("2464-14122-order-needs-planning-390");
    order.lines.find(l=>l.kind==='custom').quantity=10;
    order.lines.find(l=>l.kind==='custom').name="Embroidered kurtas";
    order.lines.find(l=>l.kind==='custom').estimatedRate=2500;
    order.reference="SO-2055";order.customer={name:"Arjun Textiles",id:id(1520),phone:""};
    orderOverview={...orderOverview,plans:[{lineId:id(1503),quantity:6,productionOrderId:id(1530),reference:"PRD-103",issued:false}],workState:{unplanned:4}};
    await page.goto(`${base}/sales/orders?id=${order.id}`);
    await expect(page.getByRole("link",{name:"Plan remaining 4 pcs",exact:true})).toBeVisible();
    await expect(page.locator('.sales-v2-order-progress small')).toHaveText('6 / 10 planned');
    await shot("2464-14260-order-partly-planned-390");
    orderOverview={...orderOverview,plans:[...orderOverview.plans,{lineId:id(1503),quantity:4,productionOrderId:id(1531),reference:"PRD-108",issued:false}],workState:{unplanned:0}};
    await page.goto(`${base}/sales/orders?id=${order.id}`);
    await expect(page.getByRole("link",{name:"View Production Orders",exact:true})).toHaveAttribute('href',`/production?section=orders&entity=${entity}&sourceOrderFilter=${order.id}`);
    await expect(page.locator('.sales-v2-order-progress small')).toHaveText('10 / 10 planned');
    await shot("2464-14308-order-fully-planned-390");
    order=structuredClone(originalOrder);
    orderOverview={...orderOverview,plans:[{lineId:id(1503),quantity:1,productionOrderId:id(1530),reference:"PRD-310",issued:false}],workState:{unplanned:0}};
    await page.goto(`${base}/sales/orders?id=${order.id}`);
    await expect(page.getByRole("link",{name:"Open Production Order",exact:true})).toHaveAttribute('href',`/production?section=orders&entity=${entity}&order=${id(1530)}`);
    await shot("2464-14212-order-linked-plan-390");
    order.lines=order.lines.filter(l=>l.kind==='ready');order.reference="SO-2060";
    orderOverview={...orderOverview,plans:[],advanceReceived:0,workState:{unplanned:0}};
    await page.goto(`${base}/sales/orders?id=${order.id}`);
    await expect(page.getByRole('link',{name:'Back to Sales Orders',exact:true})).toHaveAttribute('href','/sales/orders');
    await shot("2464-14877-order-ready-only-390");
    order=originalOrder;orderOverview={version:1,plans:[],reserved:0,advanceReceived:3000,impacts:[]};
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
    await expect(page.getByRole("dialog",{name:"Instructions",exact:true})).toBeVisible();
    await page.getByLabel("What should be different?",{exact:true}).fill("Maroon instead of the reference colour.\nFull sleeves. Floor-length finish.");
    await shot("2464-13915-instructions-390");
    const instructions=page.getByRole("dialog",{name:"Instructions",exact:true});
    assert.equal((await instructions.boundingBox()).height,622);
    assert.equal((await instructions.getByRole("button",{name:"Save instructions",exact:true}).boundingBox()).y,762);
    assert.match(await instructions.getByLabel("What should be different?",{exact:true}).evaluate(e=>getComputedStyle(e).fontFamily),/Manrope/);
    const invalidChooser=page.waitForEvent("filechooser");await instructions.getByRole("button",{name:"＋ Photo",exact:true}).click();await (await invalidChooser).setFiles({name:"not-a-supported-original.txt",mimeType:"text/plain",buffer:Buffer.from("Fictional unsupported attachment")});
    await expect(instructions.getByRole("alert")).toContainText("supported original");
    await expect(instructions.getByRole("button",{name:"Save instructions",exact:true})).toBeDisabled();
    await instructions.getByRole("button",{name:"Retry retained original",exact:true}).click();
    await expect(instructions.getByRole("alert")).toContainText("supported original");
    assert.equal(uploads.length,0,"Invalid media is rejected before any upload reservation or inference request");
    await instructions.getByRole("button",{name:"Discard failed attachment",exact:true}).click();
    await expect(instructions.getByRole("alert")).toHaveCount(0);
    const png=await require("sharp")({create:{width:8,height:8,channels:3,background:"#ffffff"}}).png().toBuffer();
    for(const [label,name,mimeType,buffer] of [
      ["＋ Photo","fictional-photo.png","image/png",png],
      ["＋ Voice","fictional-voice.wav","audio/wav",Buffer.from("RIFF0000WAVEfictional")],
      ["＋ Measurements","fictional-measurements.png","image/png",png],
      ["＋ Photo","fictional-video.mp4","video/mp4",Buffer.from("0000ftypisomfictional")],
    ]) {
      const chooser=page.waitForEvent("filechooser");await instructions.getByRole("button",{name:label,exact:true}).click();await (await chooser).setFiles({name,mimeType,buffer});
      await expect(instructions.getByRole("button",{name:"Save instructions",exact:true})).toBeEnabled();
    }
    assert.deepEqual(uploads.filter(u=>u.action==="reserve").map(u=>u.kind),["photo","voice","measurement","video"]);
    await expect(instructions.getByText("4 attachments",{exact:true})).toBeVisible();
    await shot("instructions-four-media-types-390");
    await page.setViewportSize({width:390,height:500});
    await instructions.getByRole("button",{name:"Save instructions",exact:true}).scrollIntoViewIfNeeded();
    await shot("instructions-short-screen-reachable");
    await page.getByRole("button",{name:"Save instructions",exact:true}).click();
    await page.setViewportSize({width:390,height:844});
    await page.getByRole("button",{name:/Reference design.*Edit/}).click();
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
    assert.deepEqual(writes.find(w=>w.action==="save").order.lines.find(l=>l.kind==='custom').attachments.map(a=>a.kind),["photo","voice","measurement","video"]);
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
          screenshots: captures.length,
          captures,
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
