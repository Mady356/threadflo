/** Fictional HTTP-contract fixtures, not hosted DB evidence.
 * Browser plugin not available; regular Playwright used. */
const { chromium, expect: baseExpect } = require("@playwright/test");
const expect = baseExpect.configure({ timeout: 45000 }),
  assert = require("node:assert/strict"),
  { mkdirSync } = require("node:fs");
const base = process.env.THREADFLO_PACKAGE_TEST_BASE || "http://localhost:3184",
  out = "/private/tmp/threadflo-refund-qa";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
mkdirSync(out, { recursive: true });
const id = (n) => `99200000-0000-4000-8000-${String(n).padStart(12, "0")}`;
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
      writes = [],
      consoleErrors = [];
    page.setDefaultTimeout(45000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (
        m.type() === "error" &&
        !/Failed to load resource: the server responded with a status of (403|503)/.test(
          m.text(),
        )
      )
        consoleErrors.push(m.text());
    });
    await page.route("**/*", (r) => {
      const u = new URL(r.request().url());
      if (u.origin !== base) return r.abort();
      if (u.pathname.startsWith("/api/")) return r.fulfill({ json: {} });
      return r.continue();
    });
    await page.route("**/api/workspace/bootstrap", (r) =>
      r.fulfill({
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
    const source = {
      id: id(10),
      revision: 2,
      status: "confirmed",
      customer_id: id(20),
      sale_id: id(11),
      invoice_number: "SI-F1042",
      created_at: "2026-11-18T10:00:00Z",
      updated_at: "2026-11-18T10:00:00Z",
      total: 1050,
      paid: 1050,
      returned: 0,
      fulfilled: true,
      document: {
        id: id(10),
        status: "confirmed",
        document: {
          h: {
            company_entity_id: id(1),
            godown: id(2),
            customer_name: "Fictional Meera",
            party: id(20),
            date: "2026-11-18",
            issued_invoice_number: "SI-F1042",
          },
          lines: [],
        },
      },
      lines: [
        {
          id: id(12),
          snapshot: { name: "Cotton kurta", code: "CK-F1", unit: "pcs" },
          quantity: 1,
          handed: 1,
          returned: 0,
          total: 1050,
        },
      ],
      events: [],
    };
    let payable = null,
      payments = [],
      originalPayment,
      finalPayment,
      tries = 0,
      unavailable = false;
    await page.route("**/api/sales/visits**", (r) => {
      if (r.request().method() === "POST") {
        const body = r.request().postDataJSON();
        writes.push(body);
        assert.equal(body.payload.refundPayableVersion, 1);
        assert.equal(body.action, "return");
        assert.equal(body.payload.outcome, "Refund");
        assert.equal(
          body.payload.actualRefund,
          undefined,
          "Record for later cannot attest or create an actual payment",
        );
        assert.deepEqual(
          body.payload.lines.map(
            ({ id, quantity, condition, disposition, checked }) => ({
              id,
              quantity,
              condition,
              disposition,
              checked,
            }),
          ),
          [
            {
              id: id(12),
              quantity: 1,
              condition: "Damaged",
              disposition: "Hold for check",
              checked: false,
            },
          ],
          "Damaged goods remain in QC hold, not available stock or implicitly approved by the current owner",
        );
        source.returned = 1050;
        source.paid = 0;
        source.revision++;
        source.lines[0].returned = 1;
        source.events.push({ id: body.eventId, kind: "return" });
        source.credits = [
          ...(source.credits || []),
          { event_id: body.eventId, line_id: source.lines[0].id, amount: 1050 },
        ];
        payable = {
          id: body.eventId,
          visit_id: source.id,
          amount: 1050,
          paid: 0,
          remaining: 1050,
          planned_method: body.payload.refundMethod,
          revision: 1,
          accounting_date: "2026-11-18",
          created_at: "2026-11-18T10:00:00Z",
        };
        return r.fulfill({ json: source });
      }
      return r.fulfill({ json: source });
    });
    await page.route("**/api/sales/refunds**", (r) => {
      if (r.request().method() === "POST") {
        const body = r.request().postDataJSON();
        writes.push(body);
        tries++;
        if (!originalPayment) {
          assert.equal(body.version, 1);
          assert.equal(body.visit, source.id);
          assert.equal(body.payable, payable.id);
          assert.equal(body.revision, 1);
          assert.deepEqual(
            body.payments,
            [{ method: "UPI", amount: 700, reference: "F-UPI-775" }],
            "The first payment records only the actual explicit UPI amount, never a default cash refund",
          );
          originalPayment = body;
          payable = { ...payable, paid: 700, remaining: 350, revision: 2 };
          payments = [
            {
              id: id(30),
              amount: 700,
              method: "UPI",
              reference: "F-UPI-775",
              payable: payable.id,
              date: "2026-11-18",
              created_at: "2026-11-18T10:01:00Z",
            },
          ];
          return r.fulfill({
            status: 503,
            json: { error: "Fixture acknowledgement lost after commit" },
          });
        }
        if (tries === 2) {
          assert.deepEqual(body, originalPayment);
          return r.fulfill({
            status: 403,
            json: { error: "Fixture access temporarily revoked" },
          });
        }
        if (tries === 3) {
          assert.deepEqual(
            body,
            originalPayment,
            "Refresh and permission error preserve original payment identity",
          );
          return r.fulfill({ json: { payable, receiptIds: [id(30)] } });
        }
        assert.notEqual(body.operation, originalPayment.operation);
        assert.equal(body.revision, 2);
        assert.deepEqual(
          body.payments.map((p) => [p.method, p.amount]),
          [
            ["Bank transfer", 250],
            ["Cash", 100],
          ],
        );
        if (finalPayment) {
          assert.deepEqual(body, finalPayment);
          return r.fulfill({ json: { payable, receiptIds: [id(31), id(32)] } });
        }
        finalPayment = body;
        payable = { ...payable, paid: 1050, remaining: 0, revision: 3 };
        payments.push(
          {
            id: id(31),
            amount: 250,
            method: "Bank transfer",
            reference: "F-BANK",
            payable: payable.id,
            date: "2026-11-18",
            created_at: "2026-11-18T10:02:00Z",
          },
          {
            id: id(32),
            amount: 100,
            method: "Cash",
            reference: "",
            payable: payable.id,
            date: "2026-11-18",
            created_at: "2026-11-18T10:02:00Z",
          },
        );
        return r.fulfill({
          status: 503,
          json: { error: "Fixture final settlement acknowledgement lost" },
        });
      }
      return unavailable
        ? r.fulfill({
            status: 503,
            json: { error: "Fixture ledger unavailable" },
          })
        : r.fulfill({
            json: { payables: payable ? [payable] : [], payments, next: null },
          });
    });
    await page.route("**/api/workspace/party-account**", (r) =>
      r.fulfill({
        json: {
          contact: {
            id: id(20),
            name: "Fictional Meera",
            phone: "",
            code: "CUS-F20",
            type: "Retail",
          },
          summary: {
            balanceDue: 0,
            refundDue: payable?.remaining || 0,
            refundRecorded: payable?.paid || 0,
            returnCredit: 1050,
            spendableCredit: 0,
            invoices: 1,
          },
          entries: [
            {
              key: "invoice",
              kind: "invoice",
              source_id: source.id,
              invoice_id: source.id,
              reference: source.invoice_number,
              date: "2026-11-18",
              amount: 1050,
              mode: "",
              balance: 0,
              due_date: null,
              status: "Issued",
            },
          ],
          refundPayables: payable ? [payable] : [],
          next: null,
          refundNext: null,
        },
      }),
    );
    const capture = async (name) => {
      await page.locator("img:visible").evaluateAll(async (imgs) => {
        await Promise.all(imgs.map((img) => img.decode()));
        await new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        );
      });
      await page.screenshot({ path: out + "/" + name, animations: "disabled" });
    };
    await page.goto(base + "/sales/sales-returns?visit=" + source.id);
    await expect(
      page.getByRole("heading", { name: "Return goods", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "+ Add to return", exact: true })
      .click();
    await expect(page.getByLabel(/^Return quantity ·/)).toHaveValue(
      "1",
      "Add selects one original unit, never the full original line",
    );
    await page
      .getByRole("button", { name: "Not fit to sell", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Not fit to sell", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: /Settlement Refund/ }).click();
    await page
      .getByRole("dialog", { name: "How should we settle this?", exact: true })
      .getByRole("button", { name: /^Refund Pay now or record for later$/ })
      .click();
    await page
      .getByRole("button", { name: "Review return", exact: true })
      .click();
    let sheet = page.getByRole("dialog", {
      name: "Review return",
      exact: true,
    });
    await expect(sheet).toBeVisible();
    assert.equal(writes.length, 0, "Review does not restock or record payment");
    await capture("return-settlement-390.png");
    assert.deepEqual(
      await sheet.locator("img").evaluateAll((images) =>
        images.map((img) => ({
          natural: img.naturalWidth,
          width: img.getBoundingClientRect().width,
          height: img.getBoundingClientRect().height,
        })),
      ),
      [{ natural: 20, width: 20, height: 20 }],
      "Approved Close asset remains at its 20px root geometry",
    );
    await page.keyboard.press("Tab");
    assert.equal(
      await sheet.evaluate((dialog) => dialog.contains(document.activeElement)),
      true,
      "Native settlement dialog contains keyboard focus",
    );
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    assert.equal(writes.length, 0);
    await page
      .getByRole("button", { name: "Change return settlement", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "How should we settle this?", exact: true })
      .getByRole("button", { name: /^Store credit Keep/ })
      .click();
    await page
      .getByRole("button", { name: "Review store credit", exact: true })
      .click();
    let credit = page.getByRole("dialog", {
      name: "Review return",
      exact: true,
    });
    await expect(
      credit.getByText("For Fictional Meera · no cash refund", { exact: true }),
    ).toBeVisible();
    await capture("return-credit-review-390.png");
    await expect(credit.getByText("QC hold", { exact: true })).toBeVisible();
    assert.equal(writes.length, 0);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Settlement Store credit/ }).click();
    await page
      .getByRole("dialog", { name: "How should we settle this?", exact: true })
      .getByRole("button", { name: /^Refund Pay now or record for later$/ })
      .click();
    await page.getByRole("button", { name: /Payment Later/ }).click();
    await page
      .getByRole("dialog", { name: "Refund ₹1,050", exact: true })
      .getByRole("button", { name: /^Record for later Leave/ })
      .click();
    await page
      .getByRole("button", { name: "Review return", exact: true })
      .click();
    sheet = page.getByRole("dialog", {
      name: "Review return",
      exact: true,
    });
    await sheet
      .getByRole("button", { name: "Confirm return", exact: true })
      .click();
    await expect(page).toHaveURL(
      base + `/sales?visit=${source.id}&context=return`,
    );
    assert.equal(writes.length, 1);
    assert.equal(payments.length, 0);
    // Native M returns now finish on the immutable issued invoice, rather
    // than the superseded standalone Return recorded screen. Open the
    // existing refund ledger explicitly; source-card coverage lives in M.
    await page.goto(base + `/sales/refunds?visit=${source.id}`);
    await expect(
      page.getByText("Refund not yet paid", { exact: true }),
    ).toBeVisible();
    await capture("refund-payable-390.png");
    console.log(
      "PASS browser review/cancel/credit navigation and deferred payable; testing payment recovery.",
    );
    await page.getByRole("button", { name: /^Record remaining / }).click();
    let form = page.getByRole("dialog", { name: "Record refund", exact: true });
    await capture("record-refund-default-390.png");
    await form
      .getByRole("button", { name: "Change refund details", exact: true })
      .click();
    await form.getByLabel("Method", { exact: true }).selectOption("UPI");
    await form.getByLabel("Refund amount 1", { exact: true }).fill("700");
    await form
      .getByLabel("Payment reference (optional)", { exact: true })
      .fill("F-UPI-775");
    await capture("record-refund-390.png");
    const beforeQuotaWrites = writes.length;
    await page.evaluate(() => {
      window.refundOriginalSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith("threadflo:refund-payment:v1:"))
          throw new DOMException("Fixture quota", "QuotaExceededError");
        return window.refundOriginalSetItem.call(this, key, value);
      };
    });
    await form
      .getByRole("button", { name: "Record ₹700 refund", exact: true })
      .click();
    await expect(form.getByRole("alert")).toContainText(
      "No new request was sent",
    );
    await expect(
      form.getByLabel("Refund amount 1", { exact: true }),
    ).toBeEnabled();
    assert.equal(
      writes.length,
      beforeQuotaWrites,
      "No payment POST before safe local retention",
    );
    await page.evaluate(() => {
      Storage.prototype.setItem = window.refundOriginalSetItem;
    });
    await form
      .getByRole("button", { name: "Record ₹700 refund", exact: true })
      .click();
    await expect(form.getByRole("alert")).toContainText("lost after commit");
    await expect(
      form.getByLabel("Refund amount 1", { exact: true }),
    ).toBeDisabled();
    await page.reload();
    await expect(
      page.getByText("Partially refunded", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", {
        name: "Check retained payment request",
        exact: true,
      })
      .click();
    form = page.getByRole("dialog", { name: "Record refund", exact: true });
    await expect(
      form.getByLabel("Refund amount 1", { exact: true }),
    ).toHaveValue("700");
    await form
      .getByRole("button", { name: "Retry original payment", exact: true })
      .click();
    await expect(form.getByRole("alert")).toContainText("temporarily revoked");
    await form
      .getByRole("button", { name: "Retry original payment", exact: true })
      .click();
    await expect(form).toHaveCount(0);
    assert.equal(payments.length, 1);
    await capture("refund-partial-390.png");
    await page.getByRole("button", { name: /^Record remaining / }).click();
    form = page.getByRole("dialog", { name: "Record refund", exact: true });
    await form
      .getByRole("button", { name: "Change refund details", exact: true })
      .click();
    await form
      .getByLabel("Method", { exact: true })
      .selectOption("Bank transfer");
    await form.getByLabel("Refund amount 1", { exact: true }).fill("250");
    await form
      .getByLabel("Payment reference (optional)", { exact: true })
      .fill("F-BANK");
    await form
      .getByRole("button", { name: "Add another payment method", exact: true })
      .click();
    await form.getByLabel("Refund amount 2", { exact: true }).fill("100");
    await form
      .getByRole("button", { name: "Record ₹350 refund", exact: true })
      .click();
    await expect(form.getByRole("alert")).toContainText(
      "final settlement acknowledgement lost",
    );
    await page.reload();
    await expect(
      page.getByText("Refund settled", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", {
        name: "Check retained payment request",
        exact: true,
      })
      .click();
    form = page.getByRole("dialog", { name: "Record refund", exact: true });
    await form
      .getByRole("button", { name: "Retry original payment", exact: true })
      .click();
    await expect(form).toHaveCount(0);
    await expect(
      page.getByText("Refund settled", { exact: true }),
    ).toBeVisible();
    assert.equal(payments.length, 3);
    assert.equal(writes.filter((w) => w.action === "return").length, 1);
    unavailable = true;
    await page.reload();
    await expect(
      page.locator(".wf-refund-screen").getByRole("alert"),
    ).toContainText("not confirmed");
    await expect(
      page.getByText("Remaining refund due", { exact: true }),
    ).toHaveCount(0);
    unavailable = false;
    await page
      .getByRole("button", { name: "Reload refund details", exact: true })
      .click();
    await expect(
      page.getByText("Refund settled", { exact: true }),
    ).toBeVisible();
    for (const width of [360, 390, 412, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      );
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await capture("refund-settled-390.png");
    const beforeAccountWrites = writes.length;
    await page.goto(base + `/more/customers/${id(20)}/account`);
    await page.getByRole("link", { name: /Refund settled/ }).click();
    await expect(
      page.getByRole("heading", { name: "Refund details", exact: true }),
    ).toBeVisible();
    await page.goBack();
    await expect(
      page.getByRole("heading", { name: "Customer account", exact: true }),
    ).toBeVisible();
    assert.equal(
      writes.length,
      beforeAccountWrites,
      "Account/source navigation cannot record another refund",
    );
    await page.evaluate(
      (visit) =>
        localStorage.setItem(
          `threadflo:sales:return:bg-main:u-owner:${visit}`,
          "{invalid retained JSON",
        ),
      source.id,
    );
    await page.goto(base + "/sales/sales-returns?visit=" + source.id);
    await expect(
      page.getByRole("button", { name: "Retry same return", exact: true }),
    ).toBeDisabled();
    await expect(
      page.locator(".tf-minimal-return").getByRole("alert"),
    ).toContainText("Could not recover the previous return");
    assert.equal(
      writes.length,
      beforeAccountWrites,
      "Corrupt uncertain return state cannot create a fresh operation",
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(consoleErrors, []);
    assert.match(await page.title(), /Threadflo/i);
    console.log(
      "PASS operational return review/cancel/credit branch → deferred payable → partial refund → lost acknowledgement/refresh/403/exact original retry → split remaining payment; no duplicate physical return; failed ledger hides amounts; responsive overflow and no runtime errors.",
    );
  } catch (e) {
    for (const c of browser.contexts())
      for (const p of c.pages()) {
        await p.screenshot({ path: out + "/failure.png" });
        console.error(await p.locator("body").innerText());
      }
    throw e;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
