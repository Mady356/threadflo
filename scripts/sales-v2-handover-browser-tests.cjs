/* Native F12/F19/F26 on actual operational routes, fictional HTTP. Browser
 * plugin not available; installed Playwright/Chrome. DB proof is separate. */
const { chromium, expect: baseExpect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
const {
    entity,
    initialStore,
    locations,
  } = require("./fixtures/design-fidelity.cjs"),
  { handoverFixture } = require("./fixtures/sales-fulfilment-v2.cjs");
const expect = baseExpect.configure({ timeout: 30000 }),
  base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = "/private/tmp/threadflo-sales-v2-qa/physical-handover";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
fs.mkdirSync(out, { recursive: true });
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
    const page = await context.newPage(),
      errors = [],
      captures = [];
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
    let fixture = handoverFixture(),
      gate = null,
      failure = "",
      lost = false,
      deny = false,
      hideEvent = false,
      writes = 0,
      posts = 0,
      originalRequest = null;
    const scope = () =>
      `threadflo:sales:v3:demo-palki-2026:u-owner:${entity}:${fixture.visitId}`;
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
      if (url.pathname === "/api/sales/fulfilment") {
        assert.equal(req.method(), "GET");
        if (gate) await gate;
        if (failure)
          return route.fulfill({ status: 503, json: { error: failure } });
        return route.fulfill({ json: fixture.state });
      }
      if (url.pathname === "/api/sales/visits") {
        if (req.method() === "GET")
          return route.fulfill({
            json: hideEvent
              ? { ...fixture.record, events: [] }
              : fixture.record,
          });
        posts++;
        const body = req.postDataJSON();
        assert.equal(body.action, "handover");
        assert.equal(body.id, fixture.visitId);
        assert.equal(body.payload.handover.orderId, fixture.state.order.id);
        if (originalRequest)
          assert.deepEqual(
            body,
            originalRequest,
            "The exact original request survives an ambiguous commit and later denial",
          );
        else originalRequest = body;
        if (deny)
          return route.fulfill({
            status: 403,
            json: { error: "Store temporarily denied" },
          });
        if (!fixture.record.events.some((e) => e.id === body.eventId)) {
          writes++;
          for (const chosen of body.payload.lines) {
            const line = fixture.record.lines.find((l) => l.id === chosen.id);
            assert(line);
            assert(
              chosen.quantity > 0 &&
                chosen.quantity <= line.quantity - line.handed,
            );
            line.handed += chosen.quantity;
            const allocation = fixture.state.invoices.find(
              (i) => i.invoiceLineId === chosen.id,
            );
            allocation.handed = line.handed;
          }
          fixture.record.revision++;
          fixture.record.events.push({
            id: body.eventId,
            kind: "handover",
            created_at: "2026-11-23T10:00:00Z",
          });
        }
        if (lost) {
          lost = false;
          return route.abort("failed");
        }
        return route.fulfill({ json: fixture.record });
      }
      assert.equal(
        req.method(),
        "GET",
        "No other mutation belongs in a handover",
      );
      return route.fulfill({ json: {} });
    });
    const url = () =>
      `${base}/sales/orders/fulfilment?id=${fixture.state.order.id}&entity=${entity}&view=handover&visit=${fixture.visitId}`;
    const screen = page.locator(".sales-v2-physical-handover"),
      alert = screen.locator('[role="alert"]');
    async function shot(name, geometry = true) {
      await page.evaluate(() => document.fonts.ready);
      if (geometry) {
        const h = await screen.locator(">header").boundingBox(),
          dock = await screen.locator(">footer").boundingBox();
        assert.equal(h.y, 0);
        assert.equal(dock.y + dock.height, page.viewportSize().height);
        assert.equal(
          (await screen.locator("footer > .tf-primary").boundingBox()).height,
          48,
        );
        for (const row of await screen
          .locator(".sales-v2-exact-selection")
          .all())
          assert((await row.boundingBox()).height >= 61);
        assert.equal(
          (await screen.locator(".sales-v3-custody-fields").boundingBox())
            .width,
          page.viewportSize().width - 40,
        );
      }
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await page.screenshot({
        path: `${out}/${name}.png`,
        animations: "disabled",
      });
      captures.push(name);
    }
    async function open(kind = "first") {
      fixture = handoverFixture(kind);
      originalRequest = null;
      await page.goto(url());
      await expect(
        screen.getByRole("heading", { name: /invoiced pieces|Invoiced items/ }),
      ).toBeVisible();
    }
    await open();
    await shot("F19-native-first-three-390");
    await expect(screen.locator(".sales-v2-exact-selection")).toHaveCount(3);
    const search = screen.getByPlaceholder("Scan or search piece");
    await search.fill("TF-001B");
    await expect(screen.locator(".sales-v2-exact-selection")).toHaveCount(1);
    await screen.getByRole("button",{name:/TF-001B/}).click();
    await expect(screen.locator("footer>strong")).toHaveText("2 verified pieces");
    await search.fill("");
    await screen.getByRole("button",{name:/TF-001A/}).click();
    await expect(screen.locator("footer>strong")).toHaveText(
      "1 verified piece",
    );
    await screen.getByRole("button", { name: /TF-002C/ }).click();
    await expect(screen.locator("footer>.tf-primary")).toBeDisabled();
    await shot("F19-deselected-none-390");
    await screen.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page).not.toHaveURL(/view=handover/);
    assert.equal(posts, 0);
    await open();
    await screen.getByText("Handover details",{exact:true}).click();
    await screen.getByRole("button", { name: /Handover method/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Received by").fill("Fictional recipient");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(
      screen.getByLabel("Received by", { exact: true }),
    ).toHaveValue("Aditi Sharma");
    assert.equal(posts, 0);
    await screen.getByRole("button", { name: /Handover method/ }).click();
    await dialog
      .getByLabel("Handover method")
      .fill("Handed to named representative at counter");
    await dialog.getByLabel("Received by").fill("Fictional recipient");
    await dialog.getByRole("button", { name: "Save handover details" }).click();
    await expect(
      screen.getByLabel("Received by", { exact: true }),
    ).toHaveValue("Fictional recipient");
    assert.equal(posts, 0);
    await screen
      .getByRole("button", {
        name: "Confirm 3 pieces handed over",
        exact: true,
      })
      .click();
    await expect(page).not.toHaveURL(/view=handover/);
    assert.equal(writes, 1);
    assert.equal(
      originalRequest.payload.handover.recipient,
      "Fictional recipient",
    );
    assert.equal(originalRequest.payload.lines.length, 3);
    await open("combined");
    await shot("F12-native-combined-five-390");
    await expect(screen.locator("footer>.tf-primary")).toHaveText(
      "Confirm 5 pieces handed over",
    );
    await open("final");
    await shot("F26-native-final-two-390");
    await expect(screen.locator("footer>.tf-primary")).toHaveText(
      "Confirm 2 pieces handed over",
    );
    await screen.getByRole("button",{name:/TF-003D/}).click();
    await expect(screen.locator("footer>.tf-primary")).toHaveText("Confirm 1 piece handed over");
    await screen.getByRole("button",{name:/TF-003E/}).click();
    await expect(screen.locator("footer>.tf-primary")).toBeDisabled();
    await open();
    fixture.record.lines[0].handed = 1;
    await page.reload();
    await expect(alert).toContainText("quantities changed");
    await expect(screen.locator("footer")).toHaveCount(0);
    await shot("F19-stale-source-fails-closed-390", false);
    fixture = handoverFixture();
    failure = "Original handover source unavailable";
    await page.reload();
    await expect(alert).toContainText(failure);
    await shot("F19-unavailable-390", false);
    failure = "";
    await screen
      .getByRole("button", { name: "Reload original handover" })
      .click();
    await expect(
      screen.getByRole("heading", { name: /invoiced pieces|Invoiced items/ }),
    ).toBeVisible();
    let release;
    gate = new Promise((r) => (release = r));
    await page.reload();
    await expect(screen.getByRole("status")).toHaveText(
      "Opening original handover…",
    );
    await shot("F19-loading-390", false);
    gate = null;
    release();
    await expect(
      screen.getByRole("heading", { name: /invoiced pieces|Invoiced items/ }),
    ).toBeVisible();
    fixture.record.lines[0].readiness = "Awaiting work";
    fixture.record.lines[1].readiness = "Awaiting work";
    await page.reload();
    await expect(
      screen.getByRole("button", { name: /TF-001A/ }),
    ).toBeDisabled();
    await expect(screen.locator("footer>strong")).toHaveText(
      "1 verified piece",
    );
    await shot("F19-not-ready-390");
    await open();
    fixture.state.order.customer.name =
      "Fictional customer with a very long account name that must wrap";
    fixture.record.document.document.h.customer_name =
      fixture.state.order.customer.name;
    fixture.record.lines[0].snapshot.name =
      "Fictional long garment description with exact retained source and barcode";
    await page.setViewportSize({ width: 320, height: 568 });
    await page.reload();
    await expect(
      screen.getByRole("heading", { name: /invoiced pieces|Invoiced items/ }),
    ).toBeVisible();
    await shot("F19-short-long-source-320", false);
    await screen.getByLabel("Received by").scrollIntoViewIfNeeded();
    await expect(screen.getByLabel("Received by")).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await open();
    const key = scope() + ":operation";
    await page.evaluate(
      (k) => localStorage.setItem(k, "{broken original identity"),
      key,
    );
    await page.reload();
    await expect(alert).toContainText(
      "original operation identity could not be recovered",
    );
    await expect(screen.locator("footer>.tf-primary")).toBeDisabled();
    assert.equal(
      await page.evaluate((k) => localStorage.getItem(k), key),
      "{broken original identity",
    );
    await shot("F19-corrupt-recovery-retained-390");
    await page.evaluate((k) => localStorage.removeItem(k), key);
    await open();
    const baseline = writes;
    lost = true;
    hideEvent = true;
    await screen
      .getByRole("button", {
        name: "Confirm 3 pieces handed over",
        exact: true,
      })
      .click();
    await expect(alert).toContainText("Result uncertain");
    assert.equal(writes, baseline + 1);
    deny = true;
    await screen.getByRole("button", { name: "Retry same handover" }).click();
    await expect(alert).toContainText("Store temporarily denied");
    assert(
      await page.evaluate(
        (k) => localStorage.getItem(k),
        scope() + ":operation",
      ),
    );
    await page.reload();
    await expect(
      screen.getByRole("button", { name: "Check saved handover" }),
    ).toBeVisible();
    await shot("F19-lost-response-denial-reload-390");
    hideEvent = false;
    deny = false;
    await screen.getByRole("button", { name: "Check saved handover" }).click();
    await expect(page).not.toHaveURL(/view=handover/);
    assert.equal(writes, baseline + 1);
    assert.equal(
      await page.evaluate(
        (k) => localStorage.getItem(k),
        scope() + ":operation",
      ),
      null,
    );
    assert.deepEqual(errors, []);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          captures,
          writes,
          posts,
          errors,
          source: "fictional HTTP / actual operational routes",
          browser:
            "Browser plugin not available; Playwright / installed Chrome",
        },
        null,
        2,
      ),
    );
    console.log(
      `PASS native handover actual routes: ${captures.length} captures; combined/first/final, deselection/empty, source/readiness/loading/unavailable/stale/short-long/corrupt/lost-response-denial-reload states; method/recipient staged until explicit confirmation; original event replay; no inferred invoice/payment operations. Fictional HTTP is not persistence proof.`,
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
