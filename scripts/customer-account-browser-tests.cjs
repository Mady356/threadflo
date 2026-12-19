/** Operational UI/API contracts with fictional records; not hosted integration.
 * Browser plugin not available; regular Playwright used. */
const { chromium, expect: assertions } = require("@playwright/test");
const expect = assertions.configure({ timeout: 30000 });
const assert = require("node:assert/strict");
const { mkdirSync } = require("node:fs");
const base = process.env.THREADFLO_PACKAGE_TEST_BASE || "http://localhost:3184";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const out = "/private/tmp/threadflo-customer-account-qa";
mkdirSync(out, { recursive: true });
const id = (n) => `99100000-0000-4000-8000-${String(n).padStart(12, "0")}`;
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
    const capture = async (name) => {
      await page.locator("img").evaluateAll(async (images) => {
        await Promise.all(images.map((img) => img.decode()));
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
      });
      await page.screenshot({ path: out + "/" + name, animations: "disabled" });
    };
    page.on("console", (message) => {
      if (
        message.type() === "error" &&
        !/Failed to load resource: the server responded with a status of (403|503)/.test(
          message.text(),
        )
      )
        consoleErrors.push(message.text());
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
    let contacts = [
        {
          id: id(10),
          name: "Fictional Meera",
          phone: "9876543210",
          type: "Retail",
          code: "CUS-F10",
          contactNote: "",
          address: "",
          gstin: "",
          state: "",
          revision: 1,
        },
      ],
      originalCreate,
      unavailable = false,
      creationAttempts = 0,
      legacy = false;
    contacts.push({
      ...contacts[0],
      id: id(11),
      name: "Fictional wholesale customer with an intentionally long business name for wrapping",
      phone: "",
      code: "CUS-F11",
      type: "Wholesale",
    });
    const profile = (c) => ({
      customer: c,
      purchases: [],
      notes: [],
      orders: [],
    });
    await page.route("**/api/workspace/customers**", async (r) => {
      if (r.request().method() === "POST") {
        const body = r.request().postDataJSON();
        writes.push(body);
        creationAttempts++;
        if (!originalCreate) {
          originalCreate = body;
          return r.fulfill({
            status: 503,
            json: { error: "Fixture interrupted acknowledgement" },
          });
        }
        assert.deepEqual(
          body,
          originalCreate,
          "Original creation survives refresh and retry",
        );
        if (creationAttempts === 2)
          return r.fulfill({
            status: 403,
            json: {
              error:
                "Fixture temporarily revoked access; original save status unknown",
            },
          });
        const customer = { ...body.doc, id: body.id, revision: 1, code: "" };
        contacts.push(customer);
        return r.fulfill({ json: { customer } });
      }
      const q = new URL(r.request().url()).searchParams.get("q") || "";
      return r.fulfill({
        json: {
          customers: contacts.filter((c) =>
            `${c.name} ${c.phone} ${c.code}`
              .toLowerCase()
              .includes(q.toLowerCase()),
          ),
          next: null,
        },
      });
    });
    await page.route("**/api/sales/customer-profile**", (r) => {
      const body =
        r.request().method() === "POST" ? r.request().postDataJSON() : null;
      if (body) {
        writes.push(body);
        const index = contacts.findIndex((c) => c.id === body.customer);
        assert.equal(body.revision, contacts[index].revision);
        contacts[index] = {
          ...contacts[index],
          ...body.doc,
          revision: body.revision + 1,
        };
        return r.fulfill({ json: profile(contacts[index]) });
      }
      return r.fulfill({
        json: profile(
          contacts.find(
            (c) =>
              c.id === new URL(r.request().url()).searchParams.get("customer"),
          ),
        ),
      });
    });
    await page.route("**/api/workspace/party-account**", (r) => {
      assert.equal(r.request().method(), "GET", "Account viewing is read-only");
      if (unavailable)
        return r.fulfill({
          status: 503,
          json: { error: "Fixture account temporarily unavailable" },
        });
      const params = new URL(r.request().url()).searchParams,
        supplier = params.get("kind") === "supplier";
      return r.fulfill({
        json: {
          contact: supplier
            ? { name: "Fictional Textiles", code: "SUP-F20", type: "Supplier" }
            : contacts.find((c) => c.id === params.get("party")),
          summary: supplier
            ? {
                balanceDue: 700,
                supplierCredit: 200,
                purchases: 2000,
                payments: 1000,
                returnCredit: 500,
                creditsApplied: 300,
                invoices: 2,
              }
            : {
                balanceDue: 0,
                spendableCredit: 20,
                returnCredit: 170,
                refundRecorded: 100,
                refundDue: 0,
                invoices: 1,
                legacyInvoices: legacy ? 1 : 0,
              },
          entries: [
            {
              key: "fixture-invoice",
              kind: supplier ? "purchase" : "invoice",
              source_id: id(30),
              invoice_id: id(30),
              reference: supplier ? "PUR-F100" : "SI-F100",
              date: "2026-11-18",
              amount: 1000,
              mode: "",
              balance: supplier ? 700 : 0,
              due_date: "2026-12-02",
              status: "Issued",
            },
            ...(legacy && !supplier
              ? [
                  {
                    key: "fixture-legacy",
                    kind: "legacy_invoice",
                    source_id: id(31),
                    invoice_id: id(31),
                    reference: "LEGACY-F100",
                    date: "2026-10-01",
                    amount: 200,
                    mode: "",
                    balance: null,
                    due_date: null,
                    status: "Balance needs reconciliation",
                  },
                ]
              : []),
          ],
          next: null,
        },
      });
    });
    await page.goto(base + "/more");
    await expect(
      page.getByRole("link", { name: "Customers", exact: true }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Customers", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Customers", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Fictional Meera", { exact: true }),
    ).toBeVisible();
    await capture("customers-390.png");
    await page.getByRole("button", { name: "+ New", exact: true }).click();
    let form = page.getByRole("dialog", { name: "New customer", exact: true });
    await expect(form).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("dialog", { name: "New customer", exact: true }),
    ).toHaveCount(0);
    assert.equal(writes.length, 0, "Cancelling a new form has no write");
    await page.getByRole("button", { name: "+ New", exact: true }).click();
    form = page.getByRole("dialog", { name: "New customer", exact: true });
    await expect(form).toBeVisible();
    await form.getByLabel("Name", { exact: true }).fill("Fictional Anika");
    await form
      .getByLabel("Customer type", { exact: true })
      .selectOption("Wholesale");
    await form
      .getByLabel("Address (optional)", { exact: true })
      .fill("Test lane, fictional district");
    await form
      .getByRole("heading", { name: "New customer", exact: true })
      .click();
    await capture("customer-new-390.png");
    await page.keyboard.press("Tab");
    assert.equal(
      await form.evaluate((dialog) => dialog.contains(document.activeElement)),
      true,
      "Native modal keeps keyboard focus within the task",
    );
    assert.deepEqual(
      await form
        .locator("img")
        .evaluateAll((images) =>
          images.map((img) => ({
            naturalWidth: img.naturalWidth,
            width: img.getBoundingClientRect().width,
            height: img.getBoundingClientRect().height,
          })),
        ),
      [{ naturalWidth: 20, width: 20, height: 20 }],
    );
    assert.equal(
      await form
        .getByRole("button", { name: "Save customer", exact: true })
        .evaluate((b) => getComputedStyle(b).backgroundColor),
      "rgb(139, 158, 196)",
    );
    await form
      .getByRole("button", { name: "Save customer", exact: true })
      .click();
    await expect(form.getByRole("alert")).toContainText("interrupted");
    assert.equal(writes.length, 1);
    await page.reload();
    await page.getByRole("button", { name: "+ New", exact: true }).click();
    form = page.getByRole("dialog", { name: "New customer", exact: true });
    await expect(form.getByLabel("Name", { exact: true })).toBeDisabled();
    await form
      .getByRole("button", {
        name: "Check original customer save",
        exact: true,
      })
      .click();
    await expect(form.getByRole("alert")).toContainText("revoked");
    await expect(form.getByLabel("Name", { exact: true })).toBeDisabled();
    await form
      .getByRole("button", {
        name: "Check original customer save",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("heading", { name: "Customer details", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Fictional Anika", { exact: true }),
    ).toBeVisible();
    assert.equal(writes.length, 3);
    assert.equal(originalCreate.doc.phone, "");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    form = page.getByRole("dialog", { name: "Edit customer", exact: true });
    await form
      .getByLabel("Name", { exact: true })
      .fill("Fictional Anika Updated");
    await form
      .getByLabel("Contact note (optional)", { exact: true })
      .fill("Prefers a call");
    await form.getByText("Address & tax details", { exact: true }).click();
    await expect(
      form.getByLabel("Address (optional)", { exact: true }),
    ).toHaveValue("Test lane, fictional district");
    await form.getByText("Address & tax details", { exact: true }).click();
    await form
      .getByRole("heading", { name: "Edit customer", exact: true })
      .click();
    await form
      .getByRole("button", { name: "Back from customer form", exact: true })
      .screenshot({ path: out + "/edit-back-control.png" });
    await capture("customer-edit-390.png");
    await form
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(
      page.getByText("Fictional Anika Updated", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByText("Prefers a call", { exact: true }),
    ).toBeVisible();
    await page.getByRole("link", { name: /Transactions/ }).click();
    await expect(page.getByRole("heading", {name:"Transactions",exact:true})).toBeVisible();
    await expect(page.getByRole("link",{name:/SI-F100/})).toHaveAttribute("href",/visit=/);
    await capture("customer-transactions-390.png");
    await page.getByRole("link",{name:"Back to customer details",exact:true}).click();
    await page.getByRole("link",{name:/Customer account/}).click();
    await expect(
      page.getByRole("heading", { name: "Customer account", exact: true }),
    ).toBeVisible();
    const writeCount = writes.length;
    const currentSource = page.getByRole("link", {
      name: /SI-F100 · Sales invoice/,
    });
    const currentSourceUrl = new URL(
      await currentSource.getAttribute("href"),
      base,
    );
    assert.equal(currentSourceUrl.pathname, "/sales");
    assert.equal(currentSourceUrl.searchParams.get("visit"), id(30));
    assert.equal(
      currentSourceUrl.searchParams.has("action"),
      false,
      "Viewing a source never starts a collection",
    );
    const retainedAccount = new URL(
      currentSourceUrl.searchParams.get("accountReturn"),
      base,
    );
    assert.equal(
      retainedAccount.pathname,
      `/more/customers/${originalCreate.id}/account`,
    );
    assert.equal(retainedAccount.searchParams.get("entity"), id(1));
    await expect(page.locator(".tf-customer-account-summary")).toContainText(
      "₹0",
    );
    assert.equal(writes.length, writeCount);
    await capture("customer-account-390.png");
    legacy = true;
    await page.reload();
    await expect(
      page.getByText(
        /earlier invoices need balance reconciliation; their balances are not included above/,
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /LEGACY-F100 · Earlier sales invoice/ }),
    ).toHaveAttribute("href", `/r/${id(31)}`);
    await expect(page.locator(".tf-customer-account-summary")).toContainText(
      "₹0",
    );
    assert.equal(writes.length, writeCount);
    legacy = false;
    unavailable = true;
    await page.reload();
    await expect(
      page.locator(".tf-customer-linked-account").getByRole("alert"),
    ).toContainText("not confirmed");
    await expect(page.locator(".tf-customer-account-summary")).toHaveCount(0);
    await expect(page.locator(".tf-customer-account-events")).toHaveCount(0);
    unavailable = false;
    await page
      .getByRole("button", { name: "Retry account", exact: true })
      .click();
    await expect(page.locator(".tf-customer-account-summary")).toBeVisible();
    await page
      .getByRole("link", { name: "Back from customer account", exact: true })
      .click();
    await page
      .getByRole("link", { name: "Back to Customers", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Customers", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("textbox", { name: "Search customers", exact: true })
      .fill("Fictional Anika");
    await page.getByRole("link", { name: /Fictional Anika Updated/ }).click();
    await page
      .getByRole("link", { name: "Back to Customers", exact: true })
      .click();
    await expect(
      page.getByRole("textbox", { name: "Search customers", exact: true }),
    ).toHaveValue("Fictional Anika");
    for (const width of [360, 390, 412, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(
        page.getByRole("heading", { name: "Customers", exact: true }),
      ).toBeVisible();
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      );
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + `/more/parties/${id(20)}/account`);
    await expect(
      page.getByRole("heading", { name: "Supplier account", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Unapplied supplier credit", { exact: true }),
    ).toBeVisible();
    await capture("supplier-account-390.png");
    await page.getByRole("button", { name: /Purchase invoice/ }).click();
    const entry = page.getByRole("dialog", {
      name: "Purchase invoice",
      exact: true,
    });
    await expect(
      entry.getByRole("link", { name: "Open original invoice", exact: true }),
    ).toHaveAttribute(
      "href",
      `/r/${id(30)}?${new URLSearchParams({ return: `/more/parties/${id(20)}/account` })}`,
    );
    assert.equal(writes.length, writeCount);
    assert.deepEqual(errors, []);
    assert.deepEqual(consoleErrors, []);
    assert.match(await page.title(), /Threadflo/i);
    await expect(page.getByText("Runtime Error", { exact: true })).toHaveCount(
      0,
    );
    for (const surface of [page.locator(".wf-people"), entry])
      assert.equal(
        await surface
          .locator("img")
          .evaluateAll((images) =>
            images.every(
              (img) =>
                img.complete &&
                img.naturalWidth === 20 &&
                img.getBoundingClientRect().width === 20 &&
                img.getBoundingClientRect().height === 20,
            ),
          ),
        true,
        "Every visible approved asset is loaded at its 20px root geometry",
      );
    console.log(
      "PASS mocked operational More → Customers → optional-phone create → interrupted save/refresh/original retry → shared edit → persisted detail → read-only account/source links → search/back; supplier account; failed read never shows zero; 360/390/412/1440 overflow; no runtime errors.",
    );
  } catch (error) {
    for (const context of browser.contexts())
      for (const page of context.pages()) {
        await page.screenshot({ path: out + "/failure.png" });
        console.error(await page.locator("body").innerText());
      }
    throw error;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
