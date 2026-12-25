/* Operational Returns routes, fictional HTTP only. Native/API stock-money
 * proofs run separately. Browser plugin absent; installed Playwright/Chrome. */
const { chromium, expect: pwExpect } = require("@playwright/test");
const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync } = require("node:fs");
const {
  id,
  entity,
  location,
  initialStore,
  locations,
} = require("./fixtures/design-fidelity.cjs");
const { saleTax } = require("tsx/cjs/api").require(
  "../lib/tax/sales.ts",
  __filename,
);
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const mixedOnly=process.env.RETURN_BALANCE_FIRST_BROWSER==="1";
const out = process.env.THREADFLO_RETURN_OUTPUT || (mixedOnly?"/private/tmp/threadflo-sales-v2-qa/mixed-return-browser":"/private/tmp/threadflo-sales-v2-qa/minimal-returns");
mkdirSync(out, { recursive: true });
const expect = pwExpect.configure({ timeout: 30000 });
const nodes = {
  M02: "2515:10684",
  M03: "2515:10709",
  M04: "2515:10734",
  M05: "2515:10759",
  M06: "2515:10784",
  M09: "2516:10926",
  M10: "2519:10927",
  M11: "2519:10951",
  M12: "2519:10975",
  M13: "2519:10999",
  M14: "2519:11023",
  M15: "2519:11047",
  M16: "2519:11071",
  M17: "2519:11095",
  M18: "2519:11119",
  M19: "2519:11162",
  M20: "2519:11205",
  M21: "2519:11248",
  M22: "2519:11291",
  M23: "2519:11334",
  SC04: "2527:12260",
  SC05: "2527:12286",
  SC06: "2527:12312",
  SC07: "2527:12338",
  SC17: "2529:12479",
  SC18: "2529:12502",
  SC19: "2529:12538",
  SC20: "2529:12567",
};
const profile = {
  id: id(20002),
  effectiveFrom: "2017-07-01",
  status: "approved",
  hsn: "620442",
  description: "Fictional reviewed garment",
  category: "dress",
  form: "finished garment",
  construction: "woven",
  fibre: "cotton",
  rule: "apparel",
  treatment: "standard",
  source: "manual",
  reference: "Fictional review",
  evidence: "Mock HTTP only",
};
function source() {
  const visit = id(20000),
    line = {
      id: id(20001),
      pid: initialStore.products[0].id,
      name: "Cotton kurta",
      code: "CK18",
      qty: 2,
      rate: 1050,
      unit: "pcs",
      variant: "Navy / M",
      tax_profile: JSON.stringify(profile),
    };
  const document = {
    id: visit,
    form: "si",
    h: {
      company_entity_id: entity,
      godown: location,
      date: "2026-11-14",
      sale_type: "Retail",
      customer_name: "Aditi Sharma",
      mobile: "0000001234",
      party: id(980),
      tax_inclusive: true,
      supply_mode: "pickup",
      seller_gstin: "27AAACF1234A1Z3",
      issued_invoice_number: "SI-1125",
    },
    lines: [line],
    conf: {},
    history: [],
  };
  const tax = saleTax(document);
  assert.deepEqual(tax.issues, []);
  document.taxSnapshot = tax.snapshot;
  return {
    id: visit,
    company_entity_id: entity,
    customer_id: id(980),
    status: "confirmed",
    revision: 2,
    sale_id: id(20003),
    invoice_number: "SI-1125",
    total: 2100,
    paid: 2100,
    returned: 0,
    balance_due: 0,
    created_at: "2026-11-14T10:00:00Z",
    updated_at: "2026-11-14T10:00:00Z",
    fulfilled: true,
    document: {
      id: visit,
      revision: 2,
      status: "confirmed",
      createdAt: "2026-11-14T10:00:00Z",
      updatedAt: "2026-11-14T10:00:00Z",
      operator: "u-owner",
      document,
      context: { buyingFor: "", age: "", occasion: "", budget: "" },
      reactions: {},
      requests: [],
      filters: {
        query: "",
        category: "",
        occasion: "",
        liked: false,
        maxPrice: "",
      },
      view: "bill",
      scroll: 0,
      payments: [],
      noPurchaseReason: "",
    },
    lines: [
      {
        id: line.id,
        snapshot: line,
        quantity: 2,
        handed: 2,
        returned: 0,
        total: 2100,
        task_id: null,
        readiness: "Ready",
      },
    ],
    receipts: [
      {
        id: id(20004),
        event_id: id(20005),
        mode: "UPI",
        amount: 2100,
        status: "staff_recorded",
        created_at: "2026-11-14T10:00:00Z",
      },
    ],
    events: [],
    credits: [],
  };
}
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  const captures = [],
    measurements = {},
    errors = [],
    posts = [];
  try {
    let record = source(),
      readMode = "ok",
      writeMode = "ok",
      writeCount = 0,
      loadingReads = [];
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
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (url.pathname === "/api/workspace/bootstrap")
        return route.fulfill({
          json: {
            user: { id: "u-owner", role: "owner" },
            business: initialStore.businessGroup,
            entities: initialStore.companyEntities,
            locations,
            activeEntityId: entity,
          },
        });
      if (url.pathname === "/api/sales/visits") {
        if (req.method() === "GET") {
          if (readMode === "loading")
            await new Promise((resolve) => {
              loadingReads.push(resolve);
            });
          if (readMode === "error")
            return route.fulfill({
              status: 503,
              json: { error: "Fictional original read unavailable" },
            });
          return route.fulfill({ json: record });
        }
        const b = req.postDataJSON();
        posts.push(b);
        writeCount++;
        if (writeMode === "unknown")
          return route.fulfill({
            status: writeCount === 1 ? 503 : 403,
            json: {
              error:
                writeCount === 1
                  ? "Fictional result uncertain"
                  : "Fictional permission changed",
            },
          });
        const quantity=b.payload.lines[0].quantity,value=quantity*1050;
        record = {
          ...record,
          revision: record.revision + 1,
          ...(b.payload.returnAllocation?{paid:Number(record.paid)-b.payload.returnAllocation.excess,balance_due:Math.max(0,Number(record.balance_due)-b.payload.returnAllocation.balanceReduction)}:{}),
          returned: record.returned + value,
          lines: record.lines.map((l) => ({ ...l, returned: l.returned + quantity })),
          events: [
            ...record.events,
            {
              id: b.eventId,
              kind: "return",
              created_at: "2026-11-23T10:00:00Z",
            },
          ],
          credits: [
            ...record.credits,
            { event_id: b.eventId, line_id: record.lines[0].id, amount: value },
          ],
        };
        return route.fulfill({ json: record });
      }
      if (url.pathname === "/api/sales/amount-corrections")
        return route.fulfill({
          json: {
            record,
            finance: {
              version: 1,
              adjusted: 0,
              balanceDue: 0,
              adjustments: [],
              adjustmentCredits: [],
            },
            canCorrect: true,
          },
        });
      if (url.pathname === "/api/sales/refunds")
        return route.fulfill({
          json: { ledgerVersion: 1, payables: [], payments: [] },
        });
      if (url.pathname === "/api/sales/orders")
        return route.fulfill({ json: { orders: [], next: null } });
      if (url.pathname === "/api/sales/credits")
        return route.fulfill({ json: { version: 1, credits: [] } });
      if (url.pathname === "/api/sales/customers")
        return route.fulfill({ json: { customers: [], next: null } });
      if (url.pathname === "/api/operational/query")
        return route.fulfill({ json: { rows: [], next: null } });
      return route.fulfill({ json: {} });
    });
    async function capture(state) {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForFunction(() =>
        [...document.querySelectorAll(".tf-minimal-return img")].every(
          (img) => img.complete && img.naturalWidth > 0,
        ),
      );
      await page.locator(".tf-minimal-return").evaluate(async (root) => {
        await Promise.all(
          [...root.querySelectorAll("img")].map((img) => img.decode()),
        );
      });
      await page.screenshot({ path: out + "/" + state + ".png" });
      console.log("Captured", state);
      captures.push({
        state,
        node: nodes[state] || null,
        path: out + "/" + state + ".png",
      });
      measurements[state] = await page
        .locator(".tf-minimal-return")
        .evaluate((el) => ({
          font: getComputedStyle(el).fontFamily,
          overflow: el.scrollWidth > el.clientWidth,
          header: el.querySelector(".tf-task-header")?.getBoundingClientRect()
            .height,
          footer: el.querySelector("footer")?.getBoundingClientRect().height,
          card: el
            .querySelector(".tf-minimal-return-item")
            ?.getBoundingClientRect()
            .toJSON(),
          sheet: el
            .querySelector(".tf-sheet")
            ?.getBoundingClientRect()
            .toJSON(),
          sheetTitle: el
            .querySelector(".tf-sheet-head h2")
            ?.getBoundingClientRect()
            .toJSON(),
          subtitle: el
            .querySelector(".tf-minimal-return-subtitle")
            ?.getBoundingClientRect()
            .toJSON(),
          options: [
            ...el.querySelectorAll(".tf-minimal-return-options button"),
          ].map((option) => option.getBoundingClientRect().toJSON()),
          caption: el
            .querySelector(".tf-minimal-return-sheet-caption")
            ?.getBoundingClientRect()
            .toJSON(),
          removeVisibility: el.querySelector(".tf-minimal-return-remove")
            ? getComputedStyle(el.querySelector(".tf-minimal-return-remove"))
                .visibility
            : null,
          assets: [...el.querySelectorAll("img")].map((img) => ({
            src: img.getAttribute("src"),
            loaded: img.complete && img.naturalWidth > 0,
            width: img.getBoundingClientRect().width,
            height: img.getBoundingClientRect().height,
            visibility: getComputedStyle(img).visibility,
          })),
        }));
      const item = page.locator(".tf-minimal-return-item").first();
      measurements[state].detail = (await item.count())
        ? await item.evaluate((el) => ({
            style: {
              height: getComputedStyle(el).height,
              minHeight: getComputedStyle(el).minHeight,
              padding: getComputedStyle(el).padding,
              boxSizing: getComputedStyle(el).boxSizing,
            },
            children: [...el.children].map((c) => ({
              class: c.className,
              height: c.getBoundingClientRect().height,
              position: getComputedStyle(c).position,
              margin: getComputedStyle(c).margin,
            })),
          }))
        : null;
      writeFileSync(
        out + "/measurements.json",
        JSON.stringify(measurements, null, 2),
      );
      assert.equal(measurements[state].overflow, false);
      assert(
        measurements[state].assets.every(
          (asset) =>
            asset.loaded &&
            asset.width === 20 &&
            asset.height === 20 &&
            asset.visibility === "visible",
        ),
        "Every exact native Back/Close icon must load and render at20×20",
      );
      if (nodes[state]) {
        assert.equal(measurements[state].header, 81);
        assert.equal(measurements[state].footer, 128);
        if (measurements[state].card)
          assert.equal(measurements[state].card.height, 124);
      }
      if (["M10", "M11"].includes(state)) {
        assert.equal(measurements[state].sheet.y, 410);
        assert.equal(measurements[state].sheet.height, 434);
        assert.equal(measurements[state].options[0].y, 504);
        assert.equal(measurements[state].removeVisibility, "hidden");
      }
    }
    async function open(custom=source()) {
      record = custom;
      readMode = "ok";
      writeMode = "ok";
      writeCount = 0;
      await page.goto(base + "/sales/sales-returns?visit=" + record.id);
      await expect(
        page.getByRole("heading", { name: "Items on invoice", exact: true }),
      ).toBeVisible();
    }
    async function select(held = false) {
      await page
        .getByRole("button", { name: "+ Add to return", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Confirm return", exact: true }),
      ).toBeDisabled();
      await page
        .getByRole("button", {
          name: held ? "Not fit to sell" : "Good to sell",
          exact: true,
        })
        .click();
    }
    async function refund() {
      await page.getByRole("button", { name: /^Settlement/ }).click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: /^Refund Pay now/ })
        .click();
    }
    if(mixedOnly){
      const mixed=()=>({...source(),paid:600,balance_due:1500,returnAllocationVersion:1,receipts:[{...source().receipts[0],amount:600}]});
      await open(mixed());await select();
      await expect(page.locator('.tf-minimal-return-details')).toContainText('Invoice balance reduced');
      await expect(page.getByRole('button',{name:/^Settlement/})).toHaveCount(0);
      await page.getByRole('button',{name:'Confirm return',exact:true}).click();
      const firstReview=page.getByRole('dialog');await expect(firstReview).toContainText('₹1,050');await expect(firstReview).toContainText('Refund due');
      await expect(firstReview.getByRole('button',{name:'Confirm return',exact:true})).toBeEnabled();
      await capture('balance-only-review');await firstReview.getByRole('button',{name:'Confirm return',exact:true}).click();
      await expect(page).toHaveURL(/\/sales\?visit=.*&context=return/);
      assert.deepEqual(posts.at(-1).payload.returnAllocation,{version:1,dueBefore:1500,returnValue:1050,balanceReduction:1050,excess:0});assert.equal(posts.at(-1).payload.actualRefund,undefined);
      await open(mixed());await select();await page.getByLabel('Return quantity').fill('2');await refund();
      await page.getByRole('button',{name:/^Payment Later/}).click();await page.getByRole('dialog').getByRole('button',{name:/^UPI Money already/}).click();
      await page.getByRole('button',{name:'Confirm return',exact:true}).click();
      await expect(page.getByRole('dialog')).toContainText('Refund paid · UPI');await expect(page.getByRole('dialog')).toContainText('₹600');await expect(page.getByRole('dialog')).toContainText('₹1,500');
      await capture('excess-only-payout-review');await page.getByRole('dialog').getByRole('button',{name:'Confirm return + refund',exact:true}).click();await expect(page).toHaveURL(/\/sales\?visit=.*&context=return/);
      assert.equal(posts.at(-1).payload.returnAllocation.excess,600);assert.deepEqual(posts.at(-1).payload.actualRefund,{sent:true,reference:''});
      await open(mixed());await select();await page.getByLabel('Return quantity').fill('2');await page.getByRole('button',{name:/^Settlement/}).click();await page.getByRole('dialog').getByRole('button',{name:/^Store credit Keep/}).click();
      await page.getByRole('button',{name:'Review store credit',exact:true}).click();await expect(page.getByRole('dialog')).toContainText('₹600');await capture('excess-only-credit-review');await page.getByRole('dialog').getByRole('button',{name:'Confirm return + credit',exact:true}).click();await expect(page).toHaveURL(/\/sales\?visit=.*&context=return/);assert.equal(posts.at(-1).payload.returnAllocation.excess,600);assert.equal(posts.at(-1).payload.actualRefund,undefined);
      const old=mixed();delete old.returnAllocationVersion;await open(old);await select();await expect(page.locator('.tf-minimal-return-notice')).toContainText('database update');await expect(page.getByRole('button',{name:'Confirm return',exact:true})).toBeDisabled();await capture('old-schema-unavailable');
      assert.deepEqual(errors,[]);writeFileSync(out+'/results.json',JSON.stringify({scope:'Actual operational UI with fictional HTTP responses; native/API persistence tested separately',captures,measurements,posts,errors},null,2));console.log('PASS mixed-return browser4: native review rows reuse, due-first/excess-only money, explicit paid choice, store-credit excess, old-schema fail closed');return;
    }
    await open();
    await capture("M02");
    assert.equal(posts.length, 0);
    await page
      .getByRole("button", { name: "+ Add to return", exact: true })
      .click();
    await capture("M09");
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Items on invoice", exact: true }),
    ).toBeVisible();
    for (const held of [false, true]) {
      await open();
      await select(held);
      await capture(held ? "SC17" : "SC04");
      await page.getByRole("button", { name: /^Settlement/ }).click();
      await capture(held ? "SC18" : "SC05");
      await page
        .getByRole("dialog")
        .getByRole("button", { name: /^Store credit/ })
        .click();
      await capture(held ? "SC19" : "SC06");
      await page
        .getByRole("button", { name: "Review store credit", exact: true })
        .click();
      await capture(held ? "SC20" : "SC07");
      if (held)
        await expect(
          page
            .getByRole("dialog")
            .locator(".tf-minimal-return-review-datum")
            .nth(1)
            .locator("strong"),
        ).toHaveText("Kept aside");
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Close", exact: true })
        .click();
      await page.getByRole("button", { name: /^Settlement/ }).click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: /^Refund Pay now/ })
        .click();
      await capture(held ? "M04" : "M03");
      await page
        .getByRole("button", { name: "Confirm return", exact: true })
        .click();
      await capture(held ? "M06" : "M05");
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Close", exact: true })
        .click();
      await page.getByRole("button", { name: /^Payment/ }).click();
      await capture(held ? "M11" : "M10");
      assert.equal(
        await page
          .getByRole("dialog")
          .locator(".tf-minimal-return-options button")
          .count(),
        4,
      );
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Close", exact: true })
        .click();
      assert.equal(posts.length, 0);
      for (const [index, method] of ["Cash", "UPI", "Bank"].entries()) {
        await page.getByRole("button", { name: /^Payment/ }).click();
        await page
          .getByRole("dialog")
          .getByRole("button", {
            name: new RegExp("^" + method + " Money already"),
          })
          .click();
        await expect(
          page.getByRole("textbox", { name: "Refund payment reference" }),
        ).toHaveValue("");
        await expect(
          page.getByRole("button", { name: "Confirm return", exact: true }),
        ).toBeEnabled();
        await page
          .getByRole("textbox", { name: "Refund payment reference" })
          .fill(
            (method === "Bank" ? "UTR" : method.toUpperCase()) + "-RF-1125",
          );
        await page.locator(".tf-minimal-return-scroll h2").click();
        await capture("M" + String((held ? 15 : 12) + index));
        await page
          .getByRole("button", { name: "Confirm return", exact: true })
          .click();
        await capture("M" + String((held ? 21 : 18) + index));
        await expect(
          page.getByRole("dialog").getByRole("button", {
            name: "Confirm return + refund",
            exact: true,
          }),
        ).toBeEnabled();
        await page
          .getByRole("dialog")
          .getByRole("button", { name: "Close", exact: true })
          .click();
      }
    }
    assert.equal(
      posts.length,
      0,
      "All form, condition, location, method and review actions are draft-only",
    );
    await open();
    await select();
    const quantityInput = page.getByRole("spinbutton", {
      name: "Return quantity · Cotton kurta",
    });
    for (const invalid of ["3", "1.5"]) {
      await quantityInput.fill(invalid);
      await expect(
        page.getByRole("button", { name: "Confirm return", exact: true }),
      ).toBeDisabled();
    }
    await quantityInput.fill("2");
    await expect(
      page.getByRole("button", { name: "Confirm return", exact: true }),
    ).toBeEnabled();
    await quantityInput.fill("1");
    await page
      .getByRole("combobox", { name: "Receiving location" })
      .selectOption(locations[1].id);
    await page
      .getByRole("button", { name: "Confirm return", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toContainText("Retail Godown");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Close", exact: true })
      .click();
    assert.equal(posts.length, 0);
    record.customer_id = null;
    await page.reload();
    await select();
    await page.getByRole("button", { name: /^Settlement/ }).click();
    await expect(
      page.getByRole("dialog").getByRole("button", { name: /^Store credit/ }),
    ).toBeDisabled();
    await capture("supplemental-unidentified-customer");
    await open();
    record.adjusted = 200;
    record.remainingLineBasis = [
      {
        lineId: record.lines[0].id,
        quantity: 2,
        returned: 0,
        kept: 2,
        components: {
          amount: 190000,
          taxable: 180952,
          cgst: 4524,
          sgst: 4524,
          utgst: 0,
          igst: 0,
          reverseCharge: 0,
        },
      },
    ];
    await page.reload();
    await select();
    await refund();
    await expect(
      page.getByRole("button", { name: "Change return settlement" }),
    ).toContainText("₹950");
    await page
      .getByRole("button", { name: "Confirm return", exact: true })
      .click();
    await expect(
      page.getByRole("dialog").locator(".tf-minimal-return-review-item b"),
    ).toHaveText("₹950");
    await capture("supplemental-corrected-remaining-value");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Close", exact: true })
      .click();
    record.remainingLineBasis = [];
    await page.reload();
    await select();
    await expect(
      page.getByRole("button", { name: "Confirm return", exact: true }),
    ).toBeDisabled();
    await expect(page.locator(".tf-minimal-return [role=alert]")).toContainText(
      "corrected remaining invoice value could not be verified",
    );
    await capture("supplemental-missing-value-basis");
    await open();
    record.document.document.h.godown = id(99998);
    await page.reload();
    await select();
    await expect(
      page.getByRole("button", { name: "Confirm return", exact: true }),
    ).toBeDisabled();
    await page
      .getByRole("combobox", { name: "Receiving location" })
      .selectOption(locations[1].id);
    await expect(
      page.getByRole("button", { name: "Confirm return", exact: true }),
    ).toBeEnabled();
    await capture("supplemental-location-required");
    await open();
    await select();
    await page
      .getByRole("combobox", { name: "Receiving location" })
      .selectOption(locations[1].id);
    await refund();
    await page.getByRole("button", { name: /^Payment/ }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Cash Money already/ })
      .click();
    await page
      .getByRole("button", { name: "Confirm return", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Confirm return + refund", exact: true })
      .click();
    await expect(page).toHaveURL(/\/sales\?visit=.*&context=return/);
    assert.equal(posts.length, 1);
    assert.deepEqual(posts[0].payload.actualRefund, {
      reference: "",
      sent: true,
    });
    assert.equal(posts[0].payload.lines[0].disposition, "Back to sale");
    assert.equal(posts[0].payload.location, locations[1].id);
    await open();
    await select(true);
    await page.getByRole("button", { name: /^Settlement/ }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Store credit/ })
      .click();
    await page
      .getByRole("button", { name: "Review store credit", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Confirm return + credit", exact: true })
      .click();
    await expect(page).toHaveURL(/\/sales\?visit=.*&context=return/);
    assert.equal(posts.length, 2);
    assert.equal(posts[1].payload.outcome, "Store credit");
    assert.equal(posts[1].payload.actualRefund, undefined);
    assert.equal(posts[1].payload.location, location);
    assert.equal(posts[1].payload.lines[0].disposition, "Hold for check");
    assert.equal(posts[1].payload.lines[0].checked, false);
    await open();
    await select(true);
    await refund();
    writeMode = "unknown";
    writeCount = 0;
    await page
      .getByRole("button", { name: "Confirm return", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Confirm return", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Retry same return", exact: true }),
    ).toBeVisible();
    const original = posts.at(-1);
    assert.equal(original.payload.lines[0].disposition, "Hold for check");
    assert.equal(original.payload.lines[0].checked, false);
    assert.equal(original.payload.actualRefund, undefined);
    await page
      .getByRole("button", { name: "Retry same return", exact: true })
      .click();
    await expect(page.locator(".tf-minimal-return [role=alert]")).toContainText(
      "permission changed",
    );
    assert.deepEqual(posts.at(-1), original);
    const retained = await page.evaluate(() =>
      Object.entries(localStorage).filter(([key]) =>
        key.startsWith("threadflo:sales:return:"),
      ),
    );
    assert.equal(retained.length, 1);
    assert.equal(JSON.parse(retained[0][1]).eventId, original.eventId);
    await expect(
      page.getByRole("button", { name: "Good to sell", exact: true }),
    ).toBeDisabled();
    await capture("supplemental-unknown-then403");
    await page
      .getByRole("button", { name: "Check saved return", exact: true })
      .click();
    await expect(page.locator(".tf-minimal-return [role=alert]")).toContainText(
      "No completed return found",
    );
    assert.equal(
      await page.evaluate(
        () =>
          Object.keys(localStorage).filter((key) =>
            key.startsWith("threadflo:sales:return:"),
          ).length,
      ),
      1,
    );
    record.events = [
      {
        id: original.eventId,
        kind: "return",
        created_at: "2026-11-23T10:00:00Z",
      },
    ];
    await page
      .getByRole("button", { name: "Check saved return", exact: true })
      .click();
    await expect(page.locator(".tf-minimal-return [role=alert]")).toContainText(
      "saved value could not be verified",
    );
    assert.equal(
      await page.evaluate(
        () =>
          Object.keys(localStorage).filter((key) =>
            key.startsWith("threadflo:sales:return:"),
          ).length,
      ),
      1,
    );
    record.credits = [
      { event_id: original.eventId, line_id: record.lines[0].id, amount: 1050 },
    ];
    await page
      .getByRole("button", { name: "Check saved return", exact: true })
      .click();
    await expect(page).toHaveURL(/\/sales\?visit=.*&context=return/);
    assert.equal(
      await page.evaluate(
        () =>
          Object.keys(localStorage).filter((key) =>
            key.startsWith("threadflo:sales:return:"),
          ).length,
      ),
      0,
    );
    await page.evaluate(() => {
      for (const key of Object.keys(localStorage))
        if (key.startsWith("threadflo:sales:return:"))
          localStorage.removeItem(key);
    });
    await open();
    record.lines = [];
    await page.reload();
    await expect(
      page.getByText("No handed-over pieces remain eligible for return."),
    ).toBeVisible();
    await capture("supplemental-empty");
    record = source();
    readMode = "loading";
    const loadingNavigation = page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByText("Loading original invoice…")).toBeVisible();
    await capture("supplemental-loading");
    readMode = "ok";
    loadingReads.splice(0).forEach((resolve) => resolve());
    await loadingNavigation;
    await expect(
      page.getByRole("heading", { name: "Items on invoice", exact: true }),
    ).toBeVisible();
    readMode = "error";
    await page.reload();
    await expect(
      page.getByRole("button", {
        name: "Reload original invoice",
        exact: true,
      }),
    ).toBeVisible();
    await capture("supplemental-read-error");
    readMode = "ok";
    await page
      .getByRole("button", { name: "Reload original invoice", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Items on invoice", exact: true }),
    ).toBeVisible();
    assert.deepEqual(errors, []);
    writeFileSync(
      out + "/evidence.json",
      JSON.stringify(
        {
          scope:
            "Mocked HTTP operational UI; no stock/money/hosted verification or parity certification",
          captures,
          measurements,
          posts: posts.map((p) => ({
            action: p.action,
            eventId: p.eventId,
            actualRefund: p.payload?.actualRefund,
          })),
          errors,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS Minimal Returns20 M form/sheet states +8 SC settlement states, no draft writes, optional actual refund, immutable unknown→403 retry, empty/loading/error/reload; screenshots390x844 saved. Source invoice9 M states are separately owned.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
