/* Approved ADV01–29 actual operational route. Browser plugin not available;
 * installed Playwright/Chrome fallback. Fictional intercepted HTTP, not DB proof. */
const { chromium, expect: pwExpect } = require("@playwright/test");
const assert = require("node:assert/strict"),
  fs = require("node:fs");
const {
  id,
  entity,
  initialStore,
  locations,
} = require("./fixtures/design-fidelity.cjs");
const { fulfilmentFixture } = require("./fixtures/sales-fulfilment-v2.cjs");
const expect = pwExpect.configure({ timeout: 30000 });
const base = process.env.FINAL_TEST_BASE || "http://localhost:3199";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const out = process.env.ADVANCE_TEST_OUT || "/private/tmp/threadflo-sales-v2-qa/advance";
const frames = JSON.parse(
  fs.readFileSync("docs/sales-v2/manage-advance-source.json", "utf8"),
).frames;
fs.mkdirSync(out, { recursive: true });
const clone = (v) => JSON.parse(JSON.stringify(v));
const fixture = fulfilmentFixture("issued"),
  order = fixture.state.order;
const received = {
  id: id(8501),
  kind: "received",
  amount: 3000,
  recordedAt: "2026-11-20T10:00:00Z",
  date: "2026-11-20",
  method: "UPI",
  reference: "",
  sourceOrderId: order.id,
  sourceOrderReference: order.reference,
  targetOrderId: null,
  targetOrderReference: null,
  visitId: null,
  invoiceOrdinal: 0,
  quantities: {},
  ready: 0,
  custom: 0,
  remainingAfter: 3000,
  payableId: null,
  payableRemaining: null,
};
const applied = {
  ...received,
  id: id(8502),
  kind: "applied",
  amount: 2000,
  recordedAt: "2026-11-21T10:00:00Z",
  date: "2026-11-21",
  method: null,
  reference: "SI-0101",
  visitId: id(2411),
  invoiceOrdinal: 1,
  quantities: { pcs: 3 },
  ready: 3,
  remainingAfter: 1000,
};
function initial() {
  return {
    version: 2,
    orderId: order.id,
    entity,
    order: clone(order),
    orderRevision: order.revision,
    fulfilmentRevision: fixture.state.revision,
    received: 3000,
    applied: 2000,
    remaining: 1000,
    resolved: 0,
    refundDue: 0,
    refunded: 0,
    converted: 0,
    transferIn: 0,
    transferOut: 0,
    funding: [
      {
        id: received.id,
        kind: "receipt",
        amount: 3000,
        remaining: 1000,
        method: "UPI",
        reference: "",
        date: "2026-11-20",
        rootAdvanceId: received.id,
        sourceOrderId: order.id,
        sourceOrderReference: order.reference,
      },
    ],
    payables: [],
    events: [clone(received), clone(applied)],
    next: null,
    offset: 0,
    snapshot: "a".repeat(32),
  };
}
const target = {
  id: id(8504),
  reference: "SO-2081",
  customerId: order.customer.id,
  customerName: order.customer.name,
  revision: 2,
  fulfilmentRevision: 1,
  neededBy: "2026-11-28",
};
let state = initial(),
  apiMode = "normal",
  held = null,
  postMode = "normal",
  operationMode = "normal",
  targetMode = "normal",
  postCount = 0;
const operations = new Map(),
  posts = [],
  captures = [],
  checks = [],
  errors = [],
  consoleErrors = [];
function result(intent) {
  const r = intent.request,
    before = state.remaining;
  state = clone(state);
  state.fulfilmentRevision++;
  state.snapshot = "b".repeat(32);
  const e = {
    ...received,
    id: intent.operation,
    amount: r.amount,
    date: r.date,
    recordedAt: r.date + "T12:00:00Z",
    method: null,
    reference: null,
    remainingAfter: null,
    sourceOrderId: order.id,
    sourceOrderReference: order.reference,
  };
  if (r.action !== "refund_payment") {
    state.remaining -= r.amount;
    state.funding[0].remaining -= r.amount;
  }
  if (r.action === "transfer") {
    state.transferOut += r.amount;
    Object.assign(e, {
      kind: "transfer_out",
      targetOrderId: r.targetOrderId,
      targetOrderReference: target.reference,
      remainingAfter: state.remaining,
    });
  } else if (r.action === "refund_due") {
    state.resolved += r.amount;
    state.refundDue += r.amount;
    const p = {
      id: id(8505 + postCount),
      amount: r.amount,
      paid: 0,
      remaining: r.amount,
      revision: 1,
      date: r.date,
    };
    state.payables.push(p);
    Object.assign(e, {
      kind: "refund_due",
      payableId: p.id,
      payableRemaining: p.remaining,
      remainingAfter: state.remaining,
    });
  } else {
    if (r.action === "refund_payment") {
      const p = state.payables.find((p) => p.id === r.payableId);
      assert(p);
      assert.equal(p.revision, r.payableRevision);
      p.remaining -= r.amount;
      p.paid += r.amount;
      p.revision++;
      state.refundDue -= r.amount;
      Object.assign(e, { payableId: p.id, payableRemaining: p.remaining });
    } else {
      state.resolved += r.amount;
      state.payables.push({
        id: id(8505 + postCount),
        amount: r.amount,
        paid: r.amount,
        remaining: 0,
        revision: 2,
        date: r.date,
      });
    }
    state.refunded += r.amount;
    Object.assign(e, {
      kind: "refund_paid",
      method: r.method,
      reference: "RF-0201",
      remainingAfter: state.remaining,
    });
  }
  assert.equal(
    state.received +
      state.transferIn -
      state.transferOut -
      state.applied -
      state.resolved,
    state.remaining,
  );
  state.events.push(e);
  const reply = {
    version: 2,
    operation: intent.operation,
    orderId: order.id,
    entity,
    action: r.action,
    amount: r.amount,
    allocations: [
      {
        sourceAdvanceId: received.id,
        amount: r.amount,
        resolutionId: r.action === "transfer" ? null : id(8550),
        paymentId: ["refund_payment", "refund_paid"].includes(r.action)
          ? id(8551)
          : null,
        targetAdvanceId: r.action === "transfer" ? id(8552) : null,
        transferId: r.action === "transfer" ? id(8553) : null,
      },
    ],
    state: clone(state),
  };
  operations.set(intent.operation, { request: clone(r), result: clone(reply) });
  assert(before >= 0);
  return reply;
}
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
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error" && !/Failed to load resource/.test(m.text()))
        consoleErrors.push(m.text());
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
      if (u.pathname === "/api/sales/fulfilment") {
        assert.equal(req.method(), "GET");
        return route.fulfill({ json: fixture.state });
      }
      if (u.pathname === "/api/sales/advance-aftercare") {
        if (req.method() === "POST") {
          const intent = req.postDataJSON();
          posts.push(clone(intent));
          postCount++;
          assert.equal(intent.version, 2);
          assert.equal(intent.entity, entity);
          assert.equal(intent.orderId, order.id);
          if (held) await held;
          if (postMode === "lost") return route.abort("failed");
          if (postMode === "forbidden")
            return route.fulfill({
              status: 403,
              json: { error: "Fictional permission denied" },
            });
          if (postMode === "stale") {
            state = initial();
            state.applied = 3000;
            state.remaining = 0;
            state.funding[0].remaining = 0;
            state.fulfilmentRevision++;
            state.events.push({
              ...applied,
              id: id(8560),
              amount: 1000,
              reference: "SI-0102",
              remainingAfter: 0,
              invoiceOrdinal: 2,
            });
            return route.fulfill({
              status: 409,
              json: {
                error: "Advance source changed. Attempt not posted.",
                rejectedUncommitted: true,
              },
            });
          }
          return route.fulfill({ json: result(intent) });
        }
        assert.equal(u.searchParams.get("management"), "1");
        if (u.searchParams.has("operation")) {
          if (operationMode === "forbidden")
            return route.fulfill({
              status: 403,
              json: { error: "Fictional permission denied; keep original" },
            });
          const operation = u.searchParams.get("operation"),
            saved = operations.get(operation);
          if(u.searchParams.get("document") === "refund") {
            if(saved?.request.action !== "refund_payment") return route.fulfill({status:404,json:{error:"Missing original payout"}});
            const s=saved.result.state, r=saved.request;
            return route.fulfill({json:{context:s.order.reference,reference:operation,issuer:initialStore.companyEntities[0].name,
              rows:[["Customer",s.order.customer.name],["Original order",s.order.reference],["Refund paid","₹"+r.amount.toLocaleString("en-IN")],["Method",r.method],["Refund remaining","₹"+s.refundDue.toLocaleString("en-IN")]],
              notes:["No new tax invoice or stock movement."]}});
          }
          return route.fulfill({
            json: {
              version: 2,
              orderId: order.id,
              entity,
              operation,
              confirmedAbsent: !saved,
              request: saved?.request || null,
              result: saved?.result || null,
            },
          });
        }
        if (u.searchParams.get("targets")) {
          const query = u.searchParams.get("q") || "",
            offset = Number(u.searchParams.get("offset") || 0);
          if (targetMode === "unavailable")
            return route.fulfill({
              status: 503,
              json: { error: "Eligible orders unavailable" },
            });
          return route.fulfill({
            json: {
              version: 2,
              orderId: order.id,
              entity,
              customerId: order.customer.id,
              query,
              offset,
              next: null,
              targets:
                query === "no-match"
                  ? []
                  : [
                      {
                        ...target,
                        ...(targetMode === "foreign"
                          ? { customerId: id(8599) }
                          : {}),
                      },
                    ],
            },
          });
        }
        if (held) await held;
        if (apiMode === "unavailable")
          return route.fulfill({
            status: 503,
            json: {
              error: "Original advance unavailable; no balance inferred",
            },
          });
        return route.fulfill({
          json:
            apiMode === "malformed" ? { ...state, entity: id(8599) } : state,
        });
      }
      assert.equal(req.method(), "GET", `Unexpected mutation ${u.pathname}`);
      return route.fulfill({ json: {} });
    });
    const url = `${base}/sales/orders/fulfilment?id=${order.id}&entity=${entity}&view=advance`;
    const screen = page.locator(".tf-advance-management"),
      dialog = () => page.getByRole("dialog");
    const recoveryKey = `threadflo:advance-management:v2:demo-palki-2026:u-owner:${entity}:${order.id}`;
    async function open(reset = true) {
      console.log("Open ADV source",reset?"fresh":"retained");
      if (reset) {
        state = initial();
        apiMode = "normal";
        postMode = "normal";
        operationMode = "normal";
        targetMode = "normal";
        operations.clear();
        if (page.url().startsWith(base))
          await page.evaluate(
            (key) => localStorage.removeItem(key),
            recoveryKey,
          );
      }
      await page.goto(url);
      console.log("ADV route loaded");
      await expect(
        screen.getByRole("heading", { name: "Order advance", exact: true }),
      ).toBeVisible();
      await expect(screen.locator(".advance-summary, .advance-ledger-summary")).toBeVisible();
    }
    async function shot(name, interaction, native = true) {
      console.log("Capture",name);
      if (native)
        await page.evaluate(() => {
          if (document.activeElement instanceof HTMLElement)
            document.activeElement.blur();
        });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          [...document.images].map(async (im) => {
            if (!im.complete)
              await new Promise((resolve, reject) => {
                im.addEventListener("load", resolve, { once: true });
                im.addEventListener("error", reject, { once: true });
              });
            await im.decode();
            if (!im.naturalWidth) throw Error("Empty static asset");
          }),
        );
      });
      await expect(page).toHaveTitle(/Threadflo/i);
      assert.equal(
        await page
          .locator("nextjs-portal [data-nextjs-dialog-overlay]")
          .count(),
        0,
      );
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      const frame = frames.find((f) => f.state === name);
      const approved = {
        ADV01:"2959:31931", ADV02:"2959:31984", ADV03:"2959:32015", ADV05:"2959:32050", ADV06:"2959:32088",
        ADV07:"2959:32248", ADV09:"2959:32287", ADV10:"2959:32330", ADV11:"2959:32386", ADV14:"2959:32127",
        ADV15:"2959:32165", ADV16:"2959:32248", ADV25:"2959:32127", ADV26:"2959:32127", ADV27:"2959:32127",
        ADV28:"2959:32165", ADV29:"2959:32165", "payout-receipt":"2959:32202"
      };
      const currentFrame = approved[name];
      if (currentFrame) {
        await expect(screen).toHaveAttribute("data-figma-node",currentFrame);
        const surface = await dialog().isVisible() ? dialog() : screen;
        await expect(surface.getByRole("heading",{level:1}).first()).toBeVisible();
        const header = surface.locator(">header");
        const size = await surface.boundingBox();
        assert.equal(size.height,page.viewportSize().height);
        if (name === "ADV01" || name === "ADV02") {
          await expect(surface.locator(".tf-directory-identity strong").first()).toHaveCSS("font-size","14px");
          await expect(surface.locator(".tf-directory-identity small").first()).toHaveCSS("font-size","12px");
          assert.equal((await surface.locator(".tf-directory-row").first().boundingBox()).height,61);
          assert.equal((await header.boundingBox()).height,81);
        }
        if(name === "ADV01") await expect(screen.locator(".advance-ledger-summary dd")).toHaveText(["₹1,000","₹3,000","₹2,000"]);
        if(name === "ADV05") await expect(surface).toContainText("Not yet sent");
        if(name === "ADV09") await expect(surface).toContainText("Target advance increase");
        if(name === "ADV28") await expect(surface).toContainText("UPI-EXAMPLE-214");
      } else if (native) {
        assert(frame);
        await expect(screen).toHaveAttribute("data-figma-node", frame.node);
        const font = async (selector, size, weight) => {
          const element = screen.locator(selector).first();
          if (!(await element.count())) return;
          const actual = await element.evaluate((e) => ({
            family: getComputedStyle(e).fontFamily,
            size: getComputedStyle(e).fontSize,
            weight: getComputedStyle(e).fontWeight,
          }));
          assert(
            actual.family.includes("Manrope"),
            `${name} ${selector} font family`,
          );
          assert.equal(actual.size, size, `${name} ${selector} font size`);
          assert.equal(
            actual.weight,
            weight,
            `${name} ${selector} font weight`,
          );
        };
        await font(".tf-task-header h1", "18px", "600");
        await font(".advance-source", "15px", "600");
        await font(".advance-summary>strong", "23px", "600");
        await font(".advance-event strong", "13px", "600");
        await font(".advance-event b", "12px", "600");
        await font(".advance-event>p", "11px", "400");
        await font(".advance-event>small", "10px", "400");
        await font(".tf-primary", "13px", "500");
        if (await screen.locator(".advance-summary").isVisible()) assert.equal(
          (await screen.locator(".advance-summary").boundingBox()).height,
          104,
        );
        for (const element of await screen.locator(".advance-event").all())
          assert.equal((await element.boundingBox()).height, 83);
        for (const element of await screen
          .locator(".advance-field input")
          .all()) {
          if (await element.evaluate(input => Boolean(input.closest(".advance-current-content")))) {
            assert((await element.locator("xpath=ancestor::label[1]").boundingBox()).height >= 44);
          } else assert.equal((await element.boundingBox()).height, 48);
          assert.equal(
            await element.evaluate((e) => getComputedStyle(e).textAlignLast),
            "left",
          );
        }
        for (const element of await screen.locator(".tf-primary").all())
          if (await element.evaluate(input => Boolean(input.closest(".advance-current-content")))) {
            assert((await element.locator("xpath=ancestor::label[1]").boundingBox()).height >= 44);
          } else assert.equal((await element.boundingBox()).height, 48);
        if (await dialog().count()) {
          const sheetKind = await screen
            .locator(".advance-sheet")
            .getAttribute("class");
          await font(
            ".tf-sheet-head h2",
            /review|method/.test(sheetKind) ? "19px" : "18px",
            "600",
          );
          assert.equal(
            (await dialog().boundingBox()).height,
            sheetKind.includes("review")
              ? 430
              : sheetKind.includes("method")
                ? 434
                : 322,
          );
        }
      }
      const path = `${out}/${name}.png`;
      await page.screenshot({ path, animations: "disabled" });
      captures.push({
        name,
        node: currentFrame || frame?.node || null,
        url: page.url(),
        viewport: page.viewportSize(),
        path,
        native: frame?.native || null,
        interaction,
      });
    }
    async function refund() {
      await screen
        .getByRole("button", { name: "Manage advance", exact: true })
        .click();
      await dialog()
        .getByRole("button", { name: /Refund advance/ })
        .click();
    }
    async function choose(method) {
      const tender = screen.getByRole("group", { name: "Paid via" });
      if (await tender.isVisible()) {
        await tender.getByRole("button", {name:method,exact:true}).click();
        return;
      }
      await screen
        .getByRole("button", { name: /Refund handling/ })
        .click();
      await dialog()
        .getByRole("button", {
          name: new RegExp("^" + method + "\\b"),
        })
        .click();
    }
    async function reference(method) {
      await screen
        .getByLabel(
          method === "UPI"
            ? "UPI transaction ID"
            : method === "Bank"
              ? "Bank UTR/reference"
              : "Payout reference",
        )
        .fill(
          method === "UPI"
            ? "UPI-EXAMPLE-214"
            : method === "Bank"
              ? "UTR-EXAMPLE-214"
              : "POS-EXAMPLE-214",
        );
    }
    async function reviewForm() {
      await screen
        .locator(".advance-footer")
        .getByRole("button", {
          name: /Review refund|Review payout|Review transfer/,
        })
        .click();
      await expect(dialog()).toBeVisible();
    }
    async function confirm() {
      const before = posts.length;
      await dialog()
        .getByRole("button", { name: /^Confirm |^Record ₹/ })
        .click();
      await expect(dialog()).toHaveCount(0);
      assert.equal(posts.length, before + 1);
    }

    await open();
    await expect(screen.locator(".advance-ledger-entry")).toHaveCount(2);
    await shot(
      "ADV01",
      "Opens original SO, exact source balance and real allocation link; no write.",
    );
    await expect(
      screen.getByRole("link", { name: /Applied to SI-0101/ }),
    ).toHaveAttribute("href", `/sales?visit=${applied.visitId}`);
    await screen
      .getByRole("button", { name: "Manage advance", exact: true })
      .click();
    await shot("ADV02", "Manage action opens two approved choices; no write.");
    const beforeChoice = posts.length;
    await page.keyboard.press("Escape");
    await expect(dialog()).toHaveCount(0);
    assert.equal(posts.length, beforeChoice);
    await refund();
    await shot("ADV03", "Refund amount editable; no command before review.");
    await screen.getByRole("button", { name: /Refund handling/ }).click();
    await shot(
      "ADV04",
      "All four native handling methods; Close/Escape preserves form.",
    );
    await dialog()
      .getByRole("button", { name: /^Record for later/ })
      .click();
    await reviewForm();
    await shot("ADV05", "Refund due review explicitly has no cash payout.");
    await confirm();
    assert.equal(posts.at(-1).request.action, "refund_due");
    assert.equal(state.remaining, 0);
    assert.equal(state.refundDue, 1000);
    await shot(
      "ADV06",
      "Confirm once records linked due, not money paid; exposes payout entry.",
    );
    await screen
      .locator(".advance-footer")
      .getByRole("button", { name: "Record payout" })
      .click();
    await reference("Cash");
    await shot(
      "ADV14",
      "Existing due selected; actual payout reference required, no second advance deduction.",
    );
    const payoutMethods = screen.getByRole("group", {name:"Paid via"});
    await expect(payoutMethods.getByRole("button")).toHaveCount(3);
    await expect(payoutMethods.getByRole("button",{name:"Cash",exact:true})).toHaveAttribute("aria-pressed","true");
    await shot(
      "ADV25",
      "Existing due has exactly Cash, UPI and Bank, no second Later/credit option.",
    );
    await payoutMethods
      .getByRole("button", { name: "UPI", exact: true })
      .click();
    await reference("UPI");
    await shot(
      "ADV26",
      "UPI due payout edit preserves source payable and amount.",
    );
    await reviewForm();
    await shot(
      "ADV28",
      "UPI due review shows actual reference and due reduction only.",
    );
    await dialog().locator("footer").getByRole("button", { name: "Back", exact: true }).click();
    await choose("Bank");
    await reference("Bank");
    await shot("ADV27", "Bank due payout actual UTR field.");
    await reviewForm();
    await shot("ADV29", "Bank due review source and payment evidence.");
    await page.keyboard.press("Escape");
    await choose("Cash");
    await reference("Cash");
    await reviewForm();
    await shot(
      "ADV15",
      "Cash due review, actual sent attestation is reviewed explicit action.",
    );
    await confirm();
    assert.equal(posts.at(-1).request.action, "refund_payment");
    assert.equal(state.resolved, 1000);
    assert.equal(state.refunded, 1000);
    assert.equal(state.refundDue, 0);
    await expect(screen.getByRole("heading",{name:"Advance refund receipt",exact:true})).toBeVisible();
    await shot("payout-receipt", "Actual confirmed payout and the remaining refund balance.");
    checks.push("Due payout does not consume advance twice");

    for (const [method, editId, reviewId, resultId] of [
      ["Cash", "ADV23", "ADV12", "ADV13"],
      ["UPI", "ADV17", "ADV19", "ADV21"],
      ["Bank", "ADV18", "ADV20", "ADV22"],
    ]) {
      await open();
      await refund();
      await choose(method);
      await expect(
        screen
          .locator(".advance-footer")
          .getByRole("button", { name: "Review refund" }),
      ).toBeDisabled();
      await reference(method);
      await shot(
        editId,
        `${method} requires actual reference; no payment inferred from method selection.`,
      );
      await reviewForm();
      await shot(
        reviewId,
        `${method} refund review uses immutable source amount and actual payout evidence.`,
      );
      await confirm();
      assert.equal(posts.at(-1).request.action, "refund_paid");
      assert.equal(posts.at(-1).request.sent, true);
      assert.equal(state.refunded, 1000);
      assert.equal(state.remaining, 0);
      await shot(
        resultId,
        `${method} successful recorded source result; exactly one command.`,
      );
    }
    await open();
    await screen
      .getByRole("button", { name: "Manage advance", exact: true })
      .click();
    await dialog()
      .getByRole("button", { name: /Transfer advance/ })
      .click();
    await shot(
      "ADV07",
      "Transfer disabled until actual target chosen; no collection action.",
    );
    await expect(
      screen
        .locator(".advance-footer")
        .getByRole("button", { name: "Review transfer" }),
    ).toBeDisabled();
    await screen.getByRole("button", { name: /To Sales Order/ }).click();
    await expect(
      dialog().getByRole("button", { name: /SO-2081/ }),
    ).toBeVisible();
    await shot(
      "ADV08",
      "Eligible actual same-customer order and search entry.",
    );
    await dialog()
      .getByRole("button", { name: /^Search eligible orders/ })
      .click();
    await dialog().getByLabel("Search eligible Sales Orders").fill("SO-2081");
    await expect(
      dialog().getByRole("button", { name: /SO-2081/ }),
    ).toBeEnabled();
    await shot(
      "ADV24",
      "Search request echoes original customer/source; selects only verified target.",
    );
    await dialog()
      .getByRole("button", { name: /SO-2081/ })
      .click();
    await shot("ADV16", "Selected target can be edited; review now enabled.");
    await reviewForm();
    await shot(
      "ADV09",
      "Transfer review source/target revisions; no cash or invoice created.",
    );
    await confirm();
    assert.equal(posts.at(-1).request.targetOrderId, target.id);
    assert.equal(state.received, 3000);
    assert.equal(state.transferOut, 1000);
    assert.equal(state.remaining, 0);
    await shot("ADV10", "Transfer records linked event; cash total unchanged.");

    await open();
    await refund();
    await reviewForm();
    postMode = "stale";
    await confirm();
    await expect(screen).toHaveAttribute("data-figma-node", "2959:32386");
    await shot(
      "ADV11",
      "Known rollback refreshes actual changed balance; no replacement write.",
    );
    assert.equal(state.remaining, 0);
    await screen.getByRole("button", { name: "Refresh advance" }).click();
    await expect(
      screen.getByRole("button", { name: "Done", exact: true }),
    ).toBeVisible();

    await open();
    await refund();
    await screen.getByLabel("Amount to refund").fill("400");
    await reviewForm();
    await confirm();
    assert.equal(state.remaining, 600);
    assert.equal(state.refundDue, 400);
    await screen
      .getByRole("button", { name: /Refund due · pending payout/ })
      .click();
    await expect(
      screen.getByRole("heading", { name: "Record payout" }),
    ).toBeVisible();
    await expect(screen.getByLabel("Amount paid")).toHaveValue("₹400");
    await shot(
      "partial-due-access",
      "Exact existing payable row opens payout while other advance remains; no arbitrary first payable.",
      false,
    );

    await open();
    await refund();
    await choose("Cash");
    await reference("Cash");
    await reviewForm();
    postMode = "lost";
    await dialog()
      .getByRole("button", { name: /^Confirm / })
      .click();
    await expect(screen.locator(".advance-recovery")).toBeVisible();
    const original = clone(posts.at(-1));
    operationMode = "forbidden";
    await screen
      .getByRole("button", { name: "Check original advance request" })
      .click();
    await expect(screen.getByRole("alert")).toContainText("keep original");
    assert.equal(
      (
        await page.evaluate(
          (key) => JSON.parse(localStorage.getItem(key)),
          recoveryKey,
        )
      ).intent.operation,
      original.operation,
    );
    await page.reload();
    await expect(screen.locator(".advance-recovery")).toBeVisible();
    operationMode = "normal";
    postMode = "normal";
    await screen
      .getByRole("button", { name: "Check original advance request" })
      .click();
    await expect(screen.locator(".advance-recovery")).toHaveCount(0);
    assert.deepEqual(posts.at(-1), original);
    await shot(
      "lost-response-403-reload-same-operation",
      "Unknown→403→reload→strict absence retries exact original operation and request.",
      false,
    );
    await open(); await refund(); await reviewForm(); postMode="lost";
    await dialog().getByRole("button",{name:"Confirm refund due"}).click();
    await expect(screen.locator(".advance-recovery")).toBeVisible();
    const rejectedOriginal=clone(posts.at(-1)); postMode="stale";
    await screen.getByRole("button",{name:"Check original advance request"}).click();
    await expect(screen.locator(".advance-recovery")).toHaveCount(0);
    await expect(screen).toHaveAttribute("data-figma-node","2959:32386");
    assert.deepEqual(posts.at(-1),rejectedOriginal);
    assert.equal(await page.evaluate(key=>localStorage.getItem(key),recoveryKey),null);
    await shot("confirmed-absent-known-rollback", "Only explicit operation absence plus exact retry known rollback clears original, allowing fresh balance review.", false);

    await open();
    await refund();
    await reviewForm();
    let release;
    held = new Promise((resolve) => {
      release = resolve;
    });
    const beforeBusy = posts.length;
    await dialog().getByRole("button", { name: "Confirm refund due" }).click();
    await expect(
      dialog().locator("footer").getByRole("button", { name: "Back", exact: true }),
    ).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog()).toBeVisible();
    assert.equal(posts.length, beforeBusy + 1);
    held = null;
    release();
    await expect(dialog()).toHaveCount(0);
    checks.push("In-flight Escape and Close locked, one command only");

    await open();
    await refund();
    await screen.getByLabel("Amount to refund").fill("1000.001");
    await expect(
      screen
        .locator(".advance-footer")
        .getByRole("button", { name: "Review refund" }),
    ).toBeDisabled();
    await screen.getByLabel("Amount to refund").fill("0");
    await expect(
      screen
        .locator(".advance-footer")
        .getByRole("button", { name: "Review refund" }),
    ).toBeDisabled();
    await screen.getByLabel("Amount to refund").fill("1000.50");
    await expect(
      screen
        .locator(".advance-footer")
        .getByRole("button", { name: "Review refund" }),
    ).toBeDisabled();
    checks.push("Zero, fractional paise and excessive amounts rejected");
    await open();
    await page.evaluate(
      (key) => localStorage.setItem(key, "{broken"),
      recoveryKey,
    );
    await page.reload();
    await expect(screen.getByRole("alert")).toContainText(
      "retained advance request could not be verified",
    );
    await expect(
      screen.getByRole("button", { name: "Manage advance", exact: true }),
    ).toBeDisabled();
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), recoveryKey),
      "{broken",
    );
    await shot(
      "corrupt-cache-fail-closed",
      "Corrupt retained intent blocks all replacement writes and is not erased.",
      false,
    );
    await page.evaluate((key) => localStorage.removeItem(key), recoveryKey);
    await open();
    apiMode = "unavailable";
    await page.reload();
    await expect(screen.getByRole("alert")).toContainText(
      "no balance inferred",
    );
    await shot(
      "unavailable",
      "Read failure never displayed as zero; reload control remains.",
      false,
    );
    apiMode = "normal";
    await open();
    apiMode = "malformed";
    await page.reload();
    await expect(screen.getByRole("alert")).toContainText(
      "could not be verified",
    );
    await shot(
      "foreign-source",
      "Cross-store source rejected before writable state.",
      false,
    );
    apiMode = "normal";
    await open();
    let releaseLoad;
    held = new Promise((resolve) => {
      releaseLoad = resolve;
    });
    await page.reload();
    await expect(
      screen.getByText("Opening original order advance…"),
    ).toBeVisible();
    await shot(
      "loading-no-assumed-balance",
      "Loading source is visibly pending, never zero or writable.",
      false,
    );
    held = null;
    releaseLoad();
    await expect(screen.locator(".advance-summary, .advance-ledger-summary")).toBeVisible();
    state = {
      ...initial(),
      received: 0,
      applied: 0,
      remaining: 0,
      funding: [],
      events: [],
    };
    await page.reload();
    await expect(
      screen.getByText("No advance activity recorded for this order."),
    ).toBeVisible();
    await expect(
      screen.getByRole("button", { name: "Manage advance", exact: true }),
    ).toHaveCount(0);
    await shot(
      "empty-ledger",
      "Verified empty source has no invented funding, refund or transfer.",
      false,
    );
    await open();
    await screen
      .getByRole("button", { name: "Manage advance", exact: true })
      .click();
    await dialog()
      .getByRole("button", { name: /Transfer advance/ })
      .click();
    targetMode = "foreign";
    await screen.getByRole("button", { name: /To Sales Order/ }).click();
    await expect(dialog().getByRole("alert")).toContainText(
      "could not be verified",
    );
    await expect(dialog().getByRole("button", { name: /SO-2081/ })).toHaveCount(
      0,
    );
    await shot(
      "foreign-target-rejected",
      "Cross-customer target rejected before selection.",
      false,
    );
    targetMode = "normal";
    await dialog()
      .getByRole("button", { name: /Search eligible orders/ })
      .click();
    await dialog().getByLabel("Search eligible Sales Orders").fill("no-match");
    await expect(
      dialog().getByText("No eligible open orders for this customer."),
    ).toBeVisible();
    await shot(
      "empty-target-search",
      "Empty same-customer search is truthful and does not permit transfer.",
      false,
    );
    await dialog().getByRole("button", { name: "Clear order search" }).click();
    await expect(
      dialog().getByRole("button", { name: /SO-2081/ }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await open();
    fixture.state.order.status = "cancelled";
    state.order.status = "cancelled";
    await page.reload();
    await expect(
      screen.getByRole("button", { name: "Manage advance", exact: true }),
    ).toBeEnabled();
    await refund();
    await reviewForm();
    await shot(
      "cancelled-source-financial-aftercare",
      "Cancelled demand does not prevent separately authorised advance refund; review is not a new invoice.",
      false,
    );
    await page.keyboard.press("Escape");
    fixture.state.order.status = "open";
    await open();
    state.order.customer.name =
      "Aditi Sharma · original customer with a very long saved full legal name";
    await page.reload();
    await refund();
    await reviewForm();
    const confirmBounds = await dialog()
      .getByRole("button", { name: "Confirm refund due" })
      .boundingBox();
    assert(
      confirmBounds.y >= 0 && confirmBounds.y + confirmBounds.height <= 844,
    );
    assert.equal(confirmBounds.height, 48);
    await shot(
      "long-source-review-reachable",
      "Full saved source text remains visible/scrollable;48px confirmation remains in viewport.",
      false,
    );
    await page.keyboard.press("Escape");
    await open();
    await page.setViewportSize({ width: 320, height: 720 });
    await refund();
    await choose("UPI");
    await reference("UPI");
    await reviewForm();
    await shot(
      "supplemental-320",
      "Native form/sheet remain scrollable and usable at narrow width.",
      false,
    );
    await page.setViewportSize({ width: 390, height: 500 });
    await shot(
      "supplemental-short",
      "Short viewport review retains final action through internal scrolling.",
      false,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await open();
    await page.addInitScript(() => {
      const user = JSON.parse(localStorage.getItem("satvaseekr-dev-auth-user"));
      localStorage.setItem(
        "satvaseekr-dev-auth-user",
        JSON.stringify({ ...user, role: "employee" }),
      );
    });
    await page.reload();
    await expect(
      screen.getByRole("button", { name: "Manage advance", exact: true }),
    ).toBeDisabled();
    const readOnlyPosts = posts.length;
    await page.evaluate(
      ({ key, intent }) =>
        localStorage.setItem(
          key,
          JSON.stringify({
            version: 1,
            business: "demo-palki-2026",
            actor: "u-owner",
            intent,
          }),
        ),
      { key: recoveryKey, intent: original },
    );
    await page.reload();
    await screen
      .getByRole("button", { name: "Check original advance request" })
      .click();
    await expect(screen.getByRole("alert")).toContainText("authorised manager");
    assert.equal(posts.length, readOnlyPosts);
    await shot(
      "readonly-recovery-no-resubmit",
      "Read-only staff can inspect original-operation absence but cannot resubmit money command; retained request is preserved.",
      false,
    );
    assert.equal(
      new Set(
        captures.filter((c) => c.name.startsWith("ADV")).map((c) => c.name),
      ).size,
      29,
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(consoleErrors, []);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          scope:
            "Actual operational routes with fictional intercepted HTTP; not DB/hosted/payment proof",
          captures,
          checks,
          posts,
          errors,
          consoleErrors,
          browserFallback:
            "Browser plugin not available; existing Playwright/Chrome",
        },
        null,
        2,
      ),
    );
    console.log(
      `PASS ADV29 native states + ${captures.length - 29} supplemental captures; exact source/target/action, no-write navigation, known rollback and unknown→403→reload immutable replay; no runtime/unexpected console errors.`,
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
