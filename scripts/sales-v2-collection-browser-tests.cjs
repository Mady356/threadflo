/* Real operational routes, explicitly mocked HTTP financial fixtures. Database
 * correctness is independently exercised in the native finance/API suites.
 * Browser plugin not available; installed Chrome + Playwright fallback. */
const { chromium, expect: pwExpect } = require("@playwright/test");
const expect = pwExpect.configure({ timeout: 30000 });
const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync } = require("node:fs");
const nativeFrames =
  require("../docs/sales-v2/figma-registry.json").sections.flatMap(
    (section) => section.frames,
  );
const {
  id,
  entity,
  location,
  locations,
  initialStore,
} = require("./fixtures/design-fidelity.cjs");
const accountOnly = process.env.COLLECTION_ACCOUNT_CONTEXT_ONLY === "1";
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = process.env.THREADFLO_COLLECTION_OUTPUT || `/private/tmp/threadflo-sales-v2-qa/${accountOnly ? "account-collections" : "collections"}`;
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
mkdirSync(out, { recursive: true });
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  let diagnosticPage;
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
        if (location.origin === "null") return;
        localStorage.setItem(
          "satvaseekr-dev-auth-user",
          JSON.stringify({
            id: "u-owner",
            businessId: "demo-palki-2026",
            name: "Fictional owner",
            role: "owner",
            source: "development",
            email: "fixture@example.invalid",
          }),
        );
        localStorage.setItem(
          "satvaseekr_os_local_data_v1",
          JSON.stringify(store),
        );
        window.fixtureShares = [];
        navigator.canShare = () => true;
        navigator.share = async (data) => {
          window.fixtureShares.push(data.title);
          throw new DOMException("Cancelled", "AbortError");
        };
      },
      { store: initialStore },
    );
    const visitId = id(2700),
      now = "2026-11-21T10:00:00Z",
      customer = id(980),
      reference = "SI-2056";
    const lines = [
      {
        id: id(2701),
        pid: initialStore.products[0].id,
        name: "Cotton kurta",
        code: "CK18",
        qty: 20,
        unit: "pcs",
        rate: 1000,
      },
      {
        id: id(2702),
        pid: initialStore.products[0].id,
        name: "Kids shirt",
        code: "KS10",
        qty: 20,
        unit: "pcs",
        rate: 630,
      },
    ];
    const doc = {
      id: visitId,
      revision: 1,
      status: "confirmed",
      createdAt: now,
      updatedAt: now,
      operator: "Fictional owner",
      document: {
        id: visitId,
        form: "si",
        h: {
          company_entity_id: entity,
          godown: location,
          date: "2026-11-21",
          customer_name: "Meera Textiles",
          party: customer,
          sale_type: "Wholesale",
          issued_invoice_number: reference,
          discount_ch: 600,
        },
        lines,
        history: [],
        conf: {},
      },
      context: {},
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
    };
    let record = {
      id: visitId,
      company_entity_id: entity,
      customer_id: customer,
      revision: 1,
      status: "confirmed",
      document: doc,
      sale_id: id(2750),
      invoice_number: reference,
      total: 32000,
      paid: 12000,
      adjusted: 100,
      balance_due: 19900,
      returned: 0,
      fulfilled: true,
      created_at: now,
      updated_at: now,
      lines: lines.map((snapshot, i) => ({
        id: snapshot.id,
        snapshot,
        quantity: 20,
        handed: 20,
        returned: 0,
        total: i ? 12000 : 20000,
        readiness: "Ready",
      })),
      receipts: [
        {
          id: id(2710),
          event_id: id(2711),
          amount: 12000,
          mode: "UPI",
          status: "staff_recorded",
          created_at: now,
        },
      ],
      events: [],
      collections: [],
      collectionDocumentsAvailable: true,
    };
    const page = await context.newPage(),
      errors = [],
      consoleErrors = [],
      expectedHttpErrors = [],
      writes = [],
      prints = [],
      geometry = {};
    diagnosticPage = page;
    if (accountOnly) {
      record.adjusted = 0;
      record.balance_due = 20000;
    }
    const sourceRecord = structuredClone(record);
    const captures = [];
    const accountPath = `/more/customers/${customer}/account?${new URLSearchParams({ entity, source: visitId })}`;
    function accountPacket() {
      const due = record.balance_due;
      return {
        contact: {
          id: customer,
          name: "Meera Textiles",
          phone: "987657788",
          type: "Wholesale",
          revision: 1,
          code: "",
          address: "",
          contactNote: "",
          gstin: "",
          state: "",
        },
        summary: {
          balanceDue: due,
          originalInvoiced: 32000,
          actualCollected: record.paid,
          outstandingInvoices: due ? 1 : 0,
          invoices: 1,
          legacyInvoices: 0,
          spendableCredit: 0,
          returnCredit: 0,
          refundRecorded: 0,
          refundDue: 0,
          amountCorrections: 0,
          unappliedAdvance: 0,
        },
        entries: [
          {
            key: `invoice:${visitId}`,
            kind: "invoice",
            source_id: visitId,
            invoice_id: visitId,
            reference,
            date: "2026-11-21",
            amount: 32000,
            mode: "",
            balance: due,
            due_date: null,
            status: "Issued",
            invoiceSource: {
              quantity: 40,
              units: ["pcs"],
              saleType: "Wholesale",
            },
          },
          ...record.collections.flatMap((rc) =>
            rc.snapshot.methods.map((method, n) => ({
              key: `receipt:${rc.event_id}:${n}`,
              kind: "receipt",
              source_id: id(2800 + n + record.collections.indexOf(rc) * 4),
              invoice_id: visitId,
              reference,
              date: rc.accounting_date,
              recorded_at: rc.created_at,
              amount: method.amount,
              mode: method.mode,
              balance: null,
              status: "staff_recorded",
              event_id: rc.event_id,
              collectionDocument: rc,
            })),
          ),
        ],
        next: null,
        sourceProjectionVersion: 1,
        linkedSourcesAvailable: true,
        collectionDocumentsAvailable: true,
        outstandingInvoice: due ? { id: visitId, reference } : null,
        focusInvoice: { id: visitId, reference },
      };
    }
    let permissionDenied = false;
    let recoveryScenario = false,
      readBlocked = false,
      failBeforeCommit = false,
      denyNextRetry = false;
    let lost = !accountOnly,
      printLost = true;
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (message) => {
      if (message.type() !== "error") return;
      if (
        /Failed to load resource: the server responded with a status of 503/.test(
          message.text(),
        ) ||
        ((permissionDenied || recoveryScenario) &&
          /Failed to load resource: the server responded with a status of 403/.test(
            message.text(),
          ))
      )
        expectedHttpErrors.push(message.text());
      else consoleErrors.push(message.text());
    });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (req.method() === "POST" && url.pathname === "/api/sales/visits") {
        const body = req.postDataJSON();
        writes.push(body);
        assert.equal(body.action, "payment");
        if (permissionDenied)
          return route.fulfill({
            status: 403,
            json: { error: "Current access cannot create this receipt." },
          });
        if (failBeforeCommit) {
          failBeforeCommit = false;
          return route.fulfill({
            status: 503,
            json: { error: "Fictional unknown before commit" },
          });
        }
        if (denyNextRetry) {
          denyNextRetry = false;
          return route.fulfill({
            status: 403,
            json: { error: "Fictional access changed after unknown response" },
          });
        }
        if (!record.events.some((e) => e.id === body.eventId)) {
          const amount = body.payload.payments.reduce(
              (s, p) => s + p.amount,
              0,
            ),
            before = record.balance_due,
            number = record.collections.length + 1;
          assert(amount <= before);
          record = structuredClone(record);
          record.paid += amount;
          record.balance_due -= amount;
          record.revision++;
          record.document.revision = record.revision;
          record.events.push({
            id: body.eventId,
            kind: "payment",
            created_at: now,
          });
          for (const p of body.payload.payments)
            record.receipts.push({
              id: id(2720 + record.receipts.length),
              event_id: body.eventId,
              amount: p.amount,
              mode: p.mode,
              status: "staff_recorded",
              created_at: now,
            });
          record.collections.push({
            event_id: body.eventId,
            reference: `RC/2627/00000${number}`,
            accounting_date: body.payload.accountingDate,
            amount,
            due_before: before,
            due_after: record.balance_due,
            actual_received_total: record.paid,
            created_at: now,
            snapshot: {
              invoice: record.invoice_number || reference,
              customer: "Meera Textiles",
              customerPhone: "0000007788",
              issuer: "Fictional Studio",
              recordedBy: "Fictional owner",
              locationId: location,
              location: "Main Godown",
              methods: body.payload.payments.map((p) => ({
                mode: p.mode,
                amount: p.amount,
                reference: p.reference || "",
              })),
              verification: "staff_recorded",
            },
          });
        }
        if (lost) {
          lost = false;
          return route.fulfill({
            status: 503,
            json: { error: "Fictional response lost after commit" },
          });
        }
        return route.fulfill({ json: record });
      }
      if (url.pathname === "/api/bridge/documents" && req.method() === "POST") {
        prints.push(req.postDataJSON());
        if (printLost) {
          printLost = false;
          return route.fulfill({
            status: 503,
            json: { error: "Fictional print queue response lost" },
          });
        }
        return route.fulfill({
          json: { id: id(2780), status: "queued", duplicate: true },
        });
      }
      if (req.method() !== "GET")
        throw Error(`Unexpected write ${url.pathname}`);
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
      if (url.pathname === "/api/sales/visits")
        if (readBlocked)
          return route.fulfill({
            status: 403,
            json: { error: "Fictional receipt verification unavailable" },
          });
      if (url.pathname === "/api/sales/visits")
        return route.fulfill({ json: record });
      if (url.pathname === "/api/workspace/party-account") {
        assert.equal(url.searchParams.get("entity"), entity);
        assert.equal(url.searchParams.get("party"), customer);
        return route.fulfill({ json: accountPacket() });
      }
      if (url.pathname.includes("/receipts/"))
        return route.fulfill({
          contentType: "application/pdf",
          body: "%PDF-1.7\nFictional UI only",
        });
      if (url.pathname === "/api/sales/credits")
        return route.fulfill({ json: { version: 1, credits: [] } });
      if (url.pathname === "/api/sales/customers")
        return route.fulfill({ json: { customers: [] } });
      if (url.pathname.startsWith("/api/erp/"))
        return route.fulfill({ json: { configured: false, items: [] } });
      return route.fulfill({ json: {} });
    });
    async function shot(name, node) {
      if (!node && /^[IT]\d{2}$/.test(name)) {
        const exact = nativeFrames.filter((frame) =>
          frame.name
            .split("·")
            .map((part) => part.trim())
            .includes(name),
        );
        assert.equal(
          exact.length,
          1,
          `${name}: one exact native frame ID, not inferred parity`,
        );
        node = exact[0].id;
      }
      await page.evaluate(() => document.fonts.ready);
      await page.locator("img").evaluateAll(async (images) => {
        await Promise.all(images.map((image) => image.decode()));
        if (images.some((image) => !image.complete || !image.naturalWidth))
          throw Error("A visible source asset has not decoded");
      });
      const primary = page.locator("footer > .tf-button.tf-primary");
      if (await primary.count())
        assert.equal(
          await primary.evaluate((el) => getComputedStyle(el).fontWeight),
          "500",
          `${name}: canonical Action V2 medium label`,
        );
      const receiptNumber = page
        .locator(".sales-v2-collection-receipt-summary > div > strong")
        .first();
      if (await receiptNumber.count())
        assert.equal(
          await receiptNumber.evaluate((el) => getComputedStyle(el).fontWeight),
          "600",
          `${name}: native receipt summary semibold, not nested strong bolder`,
        );
      await page.screenshot({ path: `${out}/${name}.png` });
      assert.equal(await page.locator(".nextjs-error-overlay").count(), 0);
      captures.push({
        name,
        node,
        path: `${out}/${name}.png`,
        url: page.url(),
      });
    }
    if (accountOnly) {
      async function openPaymentFromAccount() {
        await page.goto(base + accountPath);
        await expect(
          page.locator(".tf-customer-account-dock > a.tf-primary"),
        ).toBeVisible();
        const href = await page
          .locator(".tf-customer-account-dock > .tf-primary")
          .getAttribute("href");
        const dest = new URL(href, base);
        assert.equal(dest.searchParams.get("visit"), visitId);
        assert.equal(
          dest.searchParams.get("action"),
          null,
          "Account invoice navigation does not start a receipt",
        );
        assert.equal(dest.searchParams.get("accountReturn"), accountPath);
        await page.locator(".tf-customer-account-dock > .tf-primary").click();
        await expect(
          page.getByRole("heading", { name: "Invoice", exact: true }),
        ).toBeVisible();
        await page
          .getByRole("button", { name: /^Record (remaining )?payment$/ })
          .click();
        await expect(
          page.getByRole("heading", { name: "Record payment", exact: true }),
        ).toBeVisible();
        await expect(
          page.getByLabel("Amount received", { exact: true }),
        ).toHaveValue("");
      }
      await openPaymentFromAccount();
      await page.getByLabel("Amount received", { exact: true }).fill("8000");
      await page
        .getByRole("button", { name: "Change received date", exact: true })
        .click();
      await page.getByLabel("Customer payment date").fill("2026-11-21");
      await page.getByLabel("Customer payment date").blur();
      await shot("N25", "2488:15857");
      assert.equal(writes.length, 0, "Entering actual money is not a receipt");
      await page
        .getByRole("button", { name: "Review ₹8,000 payment", exact: true })
        .click();
      await shot("N26", "2488:15898");
      await page.getByRole("button", { name: "Close", exact: true }).click();
      assert.equal(writes.length, 0, "Closing review records nothing");
      await page
        .getByRole("button", { name: "Review ₹8,000 payment", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Confirm ₹8,000 received", exact: true })
        .click();
      await expect(
        page.getByRole("button", {
          name: "Return to customer account",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByText("Outstanding now · ₹12,000", { exact: true }),
      ).toBeVisible();
      await shot("N23", "2488:15795");
      await page.getByRole("button", { name: /^View payment receipt/ }).click();
      await expect(
        page.getByRole("heading", { name: "Payment receipt", exact: true }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: /^View linked sales invoice/ })
        .click();
      await expect(
        page.getByRole("heading", { name: "Invoice", exact: true }),
      ).toBeVisible();
      assert(
        !new URL(page.url()).pathname.startsWith("/more/customers"),
        "View invoice opens its actual invoice, not the account",
      );
      await openPaymentFromAccount();
      await page.getByLabel("Amount received", { exact: true }).fill("12000");
      await page.getByRole("button", { name: "Bank", exact: true }).click();
      await page
        .getByLabel("Bank payment reference", { exact: true })
        .fill("UTR 7281");
      await page
        .getByRole("button", { name: "Change received date", exact: true })
        .click();
      await page.getByLabel("Customer payment date").fill("2026-11-22");
      await page.getByLabel("Customer payment date").blur();
      await shot("N27", "2488:15958");
      await page
        .getByRole("button", { name: "Review final payment", exact: true })
        .click();
      await shot("N28", "2488:15999");
      await page
        .getByRole("button", { name: "Confirm final payment", exact: true })
        .click();
      await expect(
        page.getByRole("button", {
          name: "Return to customer account",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByText("Outstanding now · ₹0", { exact: true }),
      ).toBeVisible();
      await shot("N24", "2488:15826");
      await page
        .getByRole("button", {
          name: "Return to customer account",
          exact: true,
        })
        .click();
      await expect(page).toHaveURL(base + accountPath);
      await expect(
        page.getByRole("heading", { name: "Customer account", exact: true }),
      ).toBeVisible();
      await shot("account-after-both-receipts");
      assert.equal(record.balance_due, 0);
      assert.equal(record.paid, 32000);
      assert.equal(record.collections.length, 2);
      assert.equal(
        writes.length,
        2,
        "Only two explicitly reviewed actual-money commands",
      );
      assert.deepEqual(
        record.document.document.lines,
        sourceRecord.document.document.lines,
      );
      assert.deepEqual(
        record.lines,
        sourceRecord.lines,
        "Neither collection changes stock/handover",
      );
      record = structuredClone(sourceRecord);
      record.adjusted = 100;
      record.balance_due = 19900;
      await openPaymentFromAccount();
      await page.getByLabel("Amount received", { exact: true }).fill("19900");
      await page.getByRole("button", { name: "Bank", exact: true }).click();
      await page
        .getByLabel("Bank payment reference", { exact: true })
        .fill("UTR-ADJ-100");
      await page
        .getByRole("button", { name: "Review final payment", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Confirm final payment", exact: true })
        .click();
      await expect(
        page.locator(".sales-v2-record-task-footer small"),
      ).toHaveText("Meera Textiles · settled");
      assert.equal(record.paid, 31900, "Adjustment is not received money");
      assert.equal(record.adjusted, 100);
      assert.equal(record.balance_due, 0);
      assert.deepEqual(
        record.document.document.lines,
        sourceRecord.document.document.lines,
      );
      await shot("account-adjustment-settled-not-paid");
      assert.deepEqual(errors, []);
      assert.deepEqual(consoleErrors, []);
      writeFileSync(
        `${out}/results.json`,
        JSON.stringify(
          {
            captures,
            writes,
            geometry,
            errors,
            consoleErrors,
            differences: [
              "Actual fixture RC/2627 references retained rather than fabricating native RC-8201/8202",
              "Bank remains staff-recorded, not falsely provider-verified",
            ],
          },
          null,
          2,
        ),
      );
      console.log(
        `PASS account-origin N23–N28 partial/final receipts, reviewed amounts, immutable invoice/stock, actual View invoice destination and exact scoped customer return. ${out}`,
      );
      await context.close();
      return;
    }
    await page.goto(
      `${base}/sales/record-sale?visit=${visitId}&action=payment`,
    );
    await expect(
      page.getByRole("heading", { name: "Record payment", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByLabel("Amount received", { exact: true }),
    ).toHaveValue("");
    assert.equal(writes.length, 0);
    await expect(
      page.getByRole("button", { name: "Review payment", exact: true }),
    ).toBeDisabled();
    await page.getByLabel("Amount received", { exact: true }).fill("20000");
    await expect(
      page.getByRole("alert").filter({hasText:"Amount exceeds outstanding balance"}),
    ).toBeVisible();
    await page.getByLabel("Amount received", { exact: true }).fill("8000");
    await page.getByRole("heading", {name:"Record payment"}).scrollIntoViewIfNeeded();
    await page
      .getByRole("button", { name: "Change received date", exact: true })
      .click();
    await page.getByLabel("Customer payment date").fill("2026-11-21");
    await page.getByLabel("Customer payment date").blur();
    await expect(
      page.locator(".invoice-payment-projection").getByText("₹11,900", {exact:true}),
    ).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    geometry.amount = await page
      .locator(".sales-v2-collection-amount")
      .boundingBox();
    geometry.header = await page.locator(".tf-task-header").boundingBox();
    geometry.footer = await page.locator("footer").boundingBox();
    assert.equal(geometry.amount.x, 20);
    assert.equal(geometry.amount.width, 350);
    assert.equal(geometry.amount.height, 59);
    assert.equal(geometry.header.height, 81); // Context header, excluding the device status bar in 2959:31335.
    const amountOffset = geometry.amount.y - geometry.header.y;
    assert(amountOffset > geometry.header.height && amountOffset < 220, JSON.stringify(geometry));
    assert(geometry.footer.y > geometry.amount.y && geometry.footer.y + geometry.footer.height <= 845);
    assert(
      await page.evaluate(() =>
        [...document.fonts].some(
          (f) => f.family === "Manrope" && f.status === "loaded",
        ),
      ),
    );
    await shot("entry-390");
    await shot("T35");
    await page
      .getByRole("button", { name: "Split payment", exact: true })
      .click();
    await page.getByLabel("Cash amount received", { exact: true }).fill("6000");
    await page.getByLabel("UPI amount received", { exact: true }).fill("2000");
    await page.getByLabel("UPI payment reference").fill("FICTIONAL-UPI-123");
    await page.reload();
    await expect(page.getByLabel("UPI payment reference")).toHaveValue(
      "FICTIONAL-UPI-123",
    );
    assert.equal(writes.length, 0);
    await page
      .getByRole("button", { name: "Review payment", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(
      page.getByText("FICTIONAL-UPI-123", { exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    assert.equal(writes.length, 0);
    await expect(
      page.getByLabel("Cash amount received", { exact: true }),
    ).toHaveValue("6,000");
    await page
      .getByRole("button", { name: "Remove UPI split", exact: true })
      .click();
    await page.getByLabel("Amount received", { exact: true }).fill("8000");
    await page
      .getByRole("button", { name: "Review payment", exact: true })
      .click();
    const review = page.getByRole("dialog", {name: "Review payment"});
    geometry.review = await review.boundingBox();
    assert.equal(geometry.review.y, 0);
    assert.equal(geometry.review.height, 844);
    for (const [label, value] of [["Received", "₹8,000"], ["Method", "Cash"], ["Before", "₹19,900"], ["After", "₹11,900"]]) {
      await expect(review.locator("dl > div").filter({has: page.getByText(label, {exact:true})}).locator("dd")).toHaveText(value);
    }
    await expect(review.getByRole("button", {name:"Confirm payment", exact:true})).toBeEnabled();
    await shot("review-390");
    await shot("T36");
    await page
      .getByRole("button", { name: "Confirm payment", exact: true })
      .dblclick();
    await expect(
      page.getByRole("button", {
        name: "Check payment status",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: "Check payment status",
        exact: true,
      }),
    ).toBeVisible();
    await shot("I25");
    const unknown = page.getByRole("dialog",{name:"Check payment status",exact:true});
    const explanation = unknown.locator(".tf-review-value");
    await expect(explanation).toContainText("Original payment");
    await expect(explanation).toContainText("₹8,000");
    geometry.uncertain = await unknown.boundingBox();
    assert.equal(geometry.uncertain.y,0);
    assert.equal(geometry.uncertain.height,page.viewportSize().height);
    assert.equal(writes.length, 1, "Double tap creates one original command");
    assert.equal(
      await page
        .getByRole("heading", { name: "Payment receipt", exact: true })
        .count(),
      0,
    );
    // Closing/reloading after a lost committed response must reopen this exact
    // receipt, not a blank form inviting a second collection.
    await page.reload();
    await expect(
      page
        .getByRole("heading", { name: "Payment receipt", exact: true })
        .first(),
    ).toBeVisible();
    assert.equal(record.collections.length, 1);
    await shot("recorded-390");
    await shot("T37");
    const adjustedAfterFirst = structuredClone(record);
    await page
      .getByRole("button", {
        name: "View payment receipt details · RC/2627/000001",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("heading", { name: "Payment receipt", exact: true }),
    ).toBeVisible();
    await shot("receipt-detail-390");
    await shot("I15", "2475:9628");
    await shot("T40");
    await page
      .getByRole("button", { name: "Share payment receipt", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Share receipt", exact: true }),
    ).toBeVisible();
    assert.equal(prints.length, 0);
    await shot("receipt-share-390");
    await shot("I16", "2475:9666");
    geometry.receiptShareSummary = await page
      .locator(".sales-v2-receipt-share aside")
      .boundingBox();
    geometry.receiptShareFirstOption = await page
      .locator(".sales-v2-receipt-share .sales-v2-record-option")
      .first()
      .boundingBox();
    assert.equal(geometry.receiptShareSummary.y, 421);
    assert.equal(geometry.receiptShareSummary.height, 74);
    assert.equal(geometry.receiptShareFirstOption.y, 507);
    assert.equal(geometry.receiptShareFirstOption.height, 51);
    await expect(
      page.getByRole("link", { name: "Save receipt PDF", exact: true }),
    ).toHaveAttribute(
      "href",
      `/api/sales/visits/${visitId}/receipts/${record.collections[0].event_id}?download=1`,
    );
    await page
      .getByRole("button", { name: "Share with customer", exact: true })
      .click();
    await expect(
      page.getByText("Share cancelled.", { exact: true }),
    ).toBeVisible();
    assert.equal(await page.evaluate(() => window.fixtureShares.length), 1);
    await page
      .getByRole("button", { name: "Print via Bridge", exact: true })
      .click();
    await expect(
      page.getByText("Fictional print queue response lost", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Print via Bridge", exact: true })
      .click();
    await expect(
      page.getByText(
        "Queued in Bridge. Check the queue before requesting another copy.",
        { exact: true },
      ),
    ).toBeVisible();
    assert.equal(prints[0].requestId, prints[1].requestId);
    assert.equal(prints[0].receiptId, record.collections[0].event_id);
    await page
      .getByRole("button", { name: "Preview receipt", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Receipt preview", exact: true }),
    ).toBeVisible();
    await shot("receipt-preview-390");
    await shot("I17", "2475:9704");
    assert.equal(writes.length, 1);
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page
      .getByRole("button", {
        name: "View all payments on SI-2056",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Payment history",
        exact: true,
        level: 1,
      }),
    ).toBeVisible();
    await page.getByRole("button", { name: /RC\/2627\/000001/ }).click();
    await expect(
      page.getByRole("heading", { name: "Payment receipt", exact: true }),
    ).toBeVisible();
    await page.setViewportSize({ width: 320, height: 720 });
    await shot("receipt-detail-320");
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
    );
    await page.goto("about:blank");
    record = structuredClone(sourceRecord);
    permissionDenied = true;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(
      `${base}/sales/record-sale?visit=${visitId}&action=payment`,
    );
    await page.getByLabel("Amount received", { exact: true }).fill("8000");
    await page
      .getByRole("button", { name: "Review payment", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Confirm payment", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Payment access required",
        exact: true,
      }),
    ).toBeVisible();
    await shot("I26");
    assert.equal(record.collections.length, 0);
    await page
      .getByRole("button", {
        name: "View existing payment history",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Payment history",
        exact: true,
        level: 1,
      }),
    ).toBeVisible();
    assert.equal(
      writes.length,
      2,
      "One successful original command and one definitively denied command; viewing records adds none",
    );
    await page.goto("about:blank");
    permissionDenied = false;
    record = structuredClone(sourceRecord);
    recoveryScenario = true;
    failBeforeCommit = true;
    await page.goto(
      `${base}/sales/record-sale?visit=${visitId}&action=payment`,
    );
    await page.getByLabel("Amount received", { exact: true }).fill("8000");
    await page
      .getByRole("button", { name: "Review payment", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Confirm payment", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Check payment status",
        exact: true,
      }),
    ).toBeVisible();
    const originalPending = JSON.stringify(writes[2]);
    await page
      .getByRole("button", { name: "Check payment status", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Retry same operation", exact: true }),
    ).toBeVisible();
    readBlocked = true;
    await page
      .getByRole("button", { name: "Retry same operation", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Check payment status",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText("Fictional receipt verification unavailable", {
        exact: true,
      }),
    ).toBeVisible();
    assert.equal(
      writes.length,
      3,
      "An unavailable recheck cannot resend even the original request",
    );
    await shot("I25-unavailable-recheck");
    readBlocked = false;
    await page
      .getByRole("button", { name: "Check payment status", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Retry same operation", exact: true }),
    ).toBeVisible();
    denyNextRetry = true;
    await page
      .getByRole("button", { name: "Retry same operation", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Check payment status",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: "Payment access required",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect.poll(() => writes.length).toBe(4);
    assert.equal(
      JSON.stringify(writes[3]),
      originalPending,
      "Later403 cannot replace or clear an uncertain original command",
    );
    await shot("I25-later-denial");
    await page.reload();
    await expect(
      page.getByRole("heading", {
        name: "Check payment status",
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Check payment status", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Retry same operation", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Payment receipt",
        exact: true,
        level: 1,
      }),
    ).toBeVisible();
    await expect.poll(() => writes.length).toBe(5);
    assert.equal(JSON.stringify(writes[4]), originalPending);
    assert.equal(record.collections.length, 1);
    await page.goto("about:blank");
    recoveryScenario = false;
    record = structuredClone(sourceRecord);
    record.adjusted = 0;
    record.balance_due = 20000;
    await page.goto(
      `${base}/sales/record-sale?visit=${visitId}&action=payment`,
    );
    await page.getByLabel("Amount received", { exact: true }).fill("21000");
    await page
      .getByRole("button", { name: "Change received date", exact: true })
      .click();
    await page.getByLabel("Customer payment date").fill("2026-11-21");
    await page.getByLabel("Customer payment date").blur();
    await expect(
      page.getByRole("alert").filter({hasText:"Amount exceeds outstanding balance"}),
    ).toBeVisible();
    await shot("I24");
    await page
      .getByRole("button", { name: "Edit payment amount", exact: true })
      .click();
    await expect(
      page.getByLabel("Amount received", { exact: true }),
    ).toBeFocused();
    assert.equal(writes.length, 5);
    await page.goto("about:blank");
    record = structuredClone(sourceRecord);
    record.adjusted = 0;
    record.paid = 0;
    record.balance_due = 32000;
    record.receipts = [];
    record.invoice_number = "SI-2057";
    record.document.document.h.issued_invoice_number = "SI-2057";
    await page.goto(
      `${base}/sales/record-sale?visit=${visitId}&action=payment`,
    );
    await page.getByLabel("Amount received", { exact: true }).fill("12000");
    await page.getByRole("button", { name: "Bank", exact: true }).click();
    await page.getByLabel("Bank payment reference").fill("UTR 7342");
    await page
      .getByRole("button", { name: "Change received date", exact: true })
      .click();
    await page.getByLabel("Customer payment date").fill("2026-11-22");
    await page.getByLabel("Customer payment date").blur();
    await expect(
      page.locator(".invoice-payment-projection").getByText("₹20,000", {exact:true}),
    ).toBeVisible();
    await shot("I22");
    await page
      .getByRole("button", { name: "Review payment", exact: true })
      .click();
    await shot("I33");
    await page
      .getByRole("button", { name: "Confirm payment", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Payment receipt",
        exact: true,
        level: 1,
      }),
    ).toBeVisible();
    await expect(
      page.getByText("Issued sales invoice remains unchanged.", {
        exact: true,
      }),
    ).toBeVisible();
    await shot("I36");
    assert.equal(record.collections[0].snapshot.invoice, "SI-2057");
    await page
      .getByRole("button", { name: /View payment receipt details · RC/ })
      .click();
    await expect(
      page.getByText("UTR 7342 · Main Godown", { exact: true }),
    ).toBeVisible();
    await shot("I41");
    await expect(
      page.getByRole("button", { name: "View linked invoice", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Original fully-credit invoice SI-2057 remains issued and unchanged.",
        { exact: true },
      ),
    ).toBeVisible();
    assert.equal(writes.length, 6);
    await page.goto("about:blank");
    record = structuredClone(sourceRecord);
    record.adjusted = 0;
    record.balance_due = 20000;
    const initialReceipt = {
      event_id: id(2785),
      reference: "RC-8198",
      accounting_date: "2026-11-20",
      amount: 12000,
      due_before: 32000,
      due_after: 20000,
      actual_received_total: 12000,
      created_at: "2026-11-20T10:00:00Z",
      snapshot: {
        invoice: reference,
        customer: "Meera Textiles",
        customerPhone: "0000007788",
        issuer: "Fictional Studio",
        recordedBy: "Staff · Checkout operator",
        locationId: location,
        location: "Main Godown",
        methods: [
          { mode: "UPI", amount: 10000, reference: "" },
          { mode: "Bank transfer", amount: 2000, reference: "" },
        ],
        verification: "staff_recorded",
        origin: "invoice_issue",
      },
    };
    record.collections = [initialReceipt];
    record.receipts = initialReceipt.snapshot.methods.map((p, i) => ({
      id: id(2786 + i),
      event_id: initialReceipt.event_id,
      mode: p.mode,
      amount: p.amount,
      status: "staff_recorded",
      created_at: initialReceipt.created_at,
    }));
    await page.goto(
      `${base}/sales?visit=${visitId}&receipt=${initialReceipt.event_id}`,
    );
    await expect(
      page.getByRole("heading", { name: "Payment receipt", exact: true }),
    ).toBeVisible();
    const receipt = page.locator(".invoice-original-split");
    for (const [label, amount] of [
      ["UPI", "₹10,000"], ["Bank", "₹2,000"],
      ["Total received", "₹12,000"], ["Outstanding after receipt", "₹20,000"],
    ]) {
      await expect(receipt.locator("dl div").filter({
        has: page.getByText(label, { exact: true }),
      }).locator("dd")).toHaveText(amount);
    }
    await receipt.getByRole("button", { name: /View payment receipt details/ }).click();
    await expect(
      page.getByText("Split methods", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("UPI ₹10,000 · Bank ₹2,000", { exact: true }),
    ).toBeVisible();
    await shot("I40");
    await expect(
      page.getByRole("button", { name: "Share payment receipt", exact: true }),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "View linked invoice", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Invoice", exact: true, level: 1 }),
    ).toBeVisible();
    assert.equal(
      writes.length,
      6,
      "Opening the original initial receipt and linked invoice never collects again",
    );
    // The unadjusted I07–I13 path is distinct from T35–T45. Exercise both
    // with the saved original source, not changed labels on one fixture.
    await page.goto("about:blank");
    record = structuredClone(sourceRecord);
    record.adjusted = 0;
    record.balance_due = 20000;
    await page.goto(
      `${base}/sales/record-sale?visit=${visitId}&action=payment`,
    );
    await page.getByLabel("Amount received", { exact: true }).fill("8000");
    await page
      .getByRole("button", { name: "Change received date", exact: true })
      .click();
    await page.getByLabel("Customer payment date").fill("2026-11-21");
    await page.getByLabel("Customer payment date").blur();
    await shot("I07");
    await page
      .getByRole("button", { name: "Review payment", exact: true })
      .click();
    await shot("I08");
    await page
      .getByRole("button", { name: "Confirm payment", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Payment receipt",
        exact: true,
        level: 1,
      }),
    ).toBeVisible();
    await expect(
      page.locator(".invoice-receipt-body dl > div").filter({hasText:"Outstanding after receipt"}).getByText("₹12,000",{exact:true}),
    ).toBeVisible();
    await expect(page.getByRole("button",{name:"Share receipt",exact:true})).toBeEnabled();
    await expect(page.getByRole("button",{name:"Done",exact:true})).toBeEnabled();
    await shot("I09");
    assert.equal(writes.length, 7);
    await page.goto("about:blank");
    await page.goto(
      `${base}/sales/record-sale?visit=${visitId}&action=payment`,
    );
    await page.getByLabel("Amount received", { exact: true }).fill("12000");
    await page.getByRole("button", { name: "Bank", exact: true }).click();
    await page.getByLabel("Bank payment reference").fill("UTR 7281");
    await page
      .getByRole("button", { name: "Change received date", exact: true })
      .click();
    await page.getByLabel("Customer payment date").fill("2026-11-22");
    await page.getByLabel("Customer payment date").blur();
    await shot("I11");
    await page
      .getByRole("button", { name: "Review payment", exact: true })
      .click();
    await shot("I12");
    await page
      .getByRole("button", { name: "Confirm payment", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Payment receipt",
        exact: true,
        level: 1,
      }),
    ).toBeVisible();
    await expect(
      page.locator(".invoice-receipt-body dl > div").filter({hasText:"Outstanding after receipt"}).getByText("₹0",{exact:true}),
    ).toBeVisible();
    await shot("I13");
    await page
      .getByRole("button", { name: /View payment receipt details · RC/ })
      .click();
    await expect(
      page.getByRole("button", { name: "View linked invoice", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Final collection settles the invoice without changing the issued document.",
        { exact: true },
      ),
    ).toBeVisible();
    await shot("I37");
    assert.equal(writes.length, 8);
    await page.goto("about:blank");
    record = structuredClone(adjustedAfterFirst);
    await page.goto(
      `${base}/sales/record-sale?visit=${visitId}&action=payment`,
    );
    await page.getByLabel("Amount received", { exact: true }).fill("11900");
    await page.getByRole("button", { name: "Bank", exact: true }).click();
    await page.getByLabel("Bank payment reference").fill("UTR-8202");
    await page
      .getByRole("button", { name: "Change received date", exact: true })
      .click();
    await page.getByLabel("Customer payment date").fill("2026-11-23");
    await page.getByLabel("Customer payment date").blur();
    await expect(
      page.locator(".invoice-payment-projection").getByText("₹0", {exact:true}),
    ).toBeVisible();
    await shot("T41");
    await page
      .getByRole("button", { name: "Review payment", exact: true })
      .click();
    await shot("T42");
    await expect(page.getByRole("dialog", {name:"Review payment"}).getByText("₹0", {exact:true})).toBeVisible();
    await page
      .getByRole("button", { name: "Confirm payment", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Payment receipt",
        exact: true,
        level: 1,
      }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: /View payment receipt details · RC/ })
      .click();
    await expect(
      page.getByRole("button", { name: "Share payment receipt", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("UTR-8202 · Main Godown", { exact: true }),
    ).toBeVisible();
    await shot("T45");
    assert.equal(writes.length, 9);
    assert.equal(record.paid, 31900);
    assert.equal(record.balance_due, 0);
    assert.equal(record.adjusted, 100);
    assert.deepEqual(
      record.document.document.lines,
      sourceRecord.document.document.lines,
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(consoleErrors, []);
    writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          mockedHTTP: true,
          financialWrites: writes.length,
          printRequests: prints.length,
          geometry,
          errors,
          consoleErrors,
          expectedHttpErrors,
          captures,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS collection entry/review/result/receipt/share/preview, native I25 uncertain/I26 denied/I40 original split receipt, corrected balance, no inferred cash, overcollection gate, split/ref draft recovery, cancelled review no write, original identity after lost response, explicit stable print request/native share cancellation, 390/320 Manrope and geometry. HTTP fixture only; persistence proved separately.",
    );
  } catch (error) {
    if (diagnosticPage && !diagnosticPage.isClosed()) {
      await diagnosticPage
        .screenshot({ path: `${out}/failed-latest.png` })
        .catch(() => undefined);
      writeFileSync(
        `${out}/failed-latest.json`,
        JSON.stringify(
          {
            url: diagnosticPage.url(),
            body: await diagnosticPage
              .locator("body")
              .innerText()
              .catch(() => "Body unavailable"),
            error: String(error.stack || error),
          },
          null,
          2,
        ),
      );
    }
    throw error;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
