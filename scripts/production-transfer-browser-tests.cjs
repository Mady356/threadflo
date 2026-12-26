/* Browser plugin not available. Actual operational React at 390×844 with
 * fictional HTTP fixtures and the real pure transfer engine; NOT DB proof. */
const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomUUID, createHash } = require("node:crypto");
const { transferEffects } = require("../lib/production/transfers.ts");
const fixture = require("./fixtures/design-fidelity.cjs");
const base = process.env.PRODUCTION_TEST_BASE || "http://localhost:3210";
const out =
  process.env.PRODUCTION_TRANSFER_OUT ||
  "/private/tmp/threadflo-production-completion-qa/transfers";
assert(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
const id = (n) => `75000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({
      executablePath:
        process.env.CHROMIUM_PATH ||
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    }),
    context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
  const snapshots = [],
    errors = [],
    writes = [],
    results = new Map();
  let documents = [],
    mode = "normal",
    checkMode = "normal";
  let stocks = [
    {
      id: id(400),
      product_id: fixture.products[0].id,
      company_entity_id: fixture.entity,
      location_id: fixture.locations[0].id,
      quantity: 6,
      status: "in_stock",
      sku: "CK18-NV-M",
      barcode: "LOT-CK18",
      metadata: { unit: "pcs", pieceColour: "Navy", pieceSize: "M" },
      cost_price: 200,
      selling_price: 1000,
    },
  ];
  try {
    await context.addCookies([
      { name: "satvaseekr_dev_auth", value: "1", url: base },
    ]);
    await context.addInitScript(
      ({ store }) => {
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
            JSON.stringify(store),
          );
      },
      { store: fixture.initialStore },
    );
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.clock.setFixedTime(new Date("2026-11-18T18:00:00Z"));
    await page.route("**/api/**", (route) => route.fulfill({ json: {} }));
    await page.route("**/api/workspace/bootstrap", (route) =>
      route.fulfill({
        json: {
          user: { id: "u-owner", role: "owner" },
          business: fixture.initialStore.businessGroup,
          entities: fixture.initialStore.companyEntities,
          locations: fixture.locations,
          activeEntityId: fixture.entity,
        },
      }),
    );
    await page.route("**/api/production/**", async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (url.pathname === "/api/production/home")
        return route.fulfill({ json: { ...fixture.production, stocks } });
      if (url.pathname === "/api/production/stock/search") {
        const q = (url.searchParams.get("q") || "").toLowerCase(),
          location = url.searchParams.get("location");
        return route.fulfill({
          json: {
            stocks: stocks.filter(
              (row) =>
                row.quantity > 0 &&
                row.location_id === location &&
                ["in_stock", "reserved", "damaged"].includes(row.status) &&
                JSON.stringify(row).toLowerCase().includes(q),
            ),
            products: fixture.products,
            next: null,
          },
        });
      }
      if (url.pathname !== "/api/production/transfers")
        return route.fulfill({ json: {} });
      if (request.method() === "GET") {
        if (url.searchParams.has("operation")) {
          if (checkMode === "denied")
            return route.fulfill({
              status: 403,
              json: { error: "Fixture permission withdrawn" },
            });
          const operation = url.searchParams.get("operation"),
            result = results.get(operation);
          return route.fulfill({
            json: result || {
              version: 1,
              entity: fixture.entity,
              operation,
              requestHash: url.searchParams.get("hash"),
              notRecordedAtRead: true,
              retryOriginalOnly: true,
            },
          });
        }
        const requested = url.searchParams.get("id"),
          q = (url.searchParams.get("q") || "").toLowerCase(),
          completed = url.searchParams.get("state") === "completed";
        return route.fulfill({
          json: {
            transfers: documents.filter((row) =>
              requested
                ? row.id === requested
                : (row.status === "arrived") === completed &&
                  JSON.stringify(row).toLowerCase().includes(q),
            ),
            stocks,
            next: null,
          },
        });
      }
      const input = request.postDataJSON();
      writes.push(structuredClone(input));
      if (mode === "denied")
        return route.fulfill({
          status: 403,
          json: { error: "Fixture permission withdrawn" },
        });
      if (mode === "unknown-absent")
        return route.fulfill({
          status: 503,
          json: { error: "Fixture connection interrupted" },
        });
      const hash = createHash("sha256")
        .update(JSON.stringify(input))
        .digest("hex");
      let ack = results.get(input.operation);
      if (!ack) {
        const prepared = transferEffects(
          documents.find((row) => row.id === input.document.id) || null,
          input.document,
          input.action,
          input.arrivals || [],
          stocks,
          "u-owner",
          input.operation,
          "2026-11-18T18:00:00Z",
          randomUUID,
          input.discrepancy,
          input.writeOff,
          "Asha",
        );
        prepared.document.reference = `TR-FIX-${documents.length + 1}`;
        for (const change of prepared.effect.stocks) {
          stocks = stocks.filter((row) => row.id !== change.after.id);
          stocks.push(change.after);
        }
        documents = documents.filter((row) => row.id !== prepared.document.id);
        documents.push(prepared.document);
        ack = {
          ...prepared,
          version: 1,
          entity: fixture.entity,
          operation: input.operation,
          requestHash: hash,
        };
        results.set(input.operation, ack);
      }
      if (mode === "unknown-recorded")
        return route.fulfill({
          status: 503,
          json: { error: "Fixture response lost after commit" },
        });
      return route.fulfill({ json: ack });
    });
    const key = `threadflo:transfer:v2:demo-palki-2026:u-owner:${fixture.entity}`;
    async function capture(state, node) {
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          Array.from(document.images).map((image) => image.decode()),
        );
        document.activeElement?.blur();
      });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      );
      assert.equal(
        await page
          .locator("nextjs-portal [data-nextjs-dialog-overlay]")
          .count(),
        0,
      );
      const file = `${out}/${state}.png`;
      await page.screenshot({ path: file });
      snapshots.push({ state, node, path: file, url: page.url() });
    }
    await page.goto(
      `${base}/production?entity=${fixture.entity}&section=transfer`,
    );
    await expect(
      page.getByRole("button", { name: "New Transfer", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("No active transfers.", { exact: true }),
    ).toBeVisible();
    await capture("P33-empty", "2435:5323");
    async function compose(quantity, choice = "Receive now") {
      await page
        .getByRole("button", { name: "New Transfer", exact: true })
        .click();
      const task = page.getByRole("dialog", {
        name: "New Transfer",
        exact: true,
      });
      await task
        .getByRole("button", { name: "Add item", exact: false })
        .click();
      const picker = task.getByRole("dialog", { name: "Add transfer item" });
      await expect(picker.getByRole("checkbox")).toHaveCount(1);
      await picker.getByRole("checkbox").check();
      await picker
        .getByRole("button", { name: "Use selected items (1)", exact: true })
        .click();
      await task
        .getByRole("spinbutton", {
          name: "Quantity to move Cotton kurta",
          exact: true,
        })
        .fill(String(quantity));
      if (choice === "Dispatch now")
        await task.getByRole("button", { name: /Dispatch now/ }).click();
      return task;
    }
    let task = await compose(8);
    await expect(
      task.getByRole("button", { name: "Complete transfer", exact: true }),
    ).toBeDisabled();
    await capture("P53", "2435:5780");
    await task.getByRole("spinbutton").fill("2");
    await expect(
      task.getByRole("button", { name: "Complete transfer", exact: true }),
    ).toBeEnabled();
    await capture("P34", "2435:5351");
    // What stock will be is shown above the button, not on another screen.
    await expect(task.locator(".production-footer-summary")).toContainText("6 → 4");
    assert.equal(writes.length, 0, "Editing creates no stock transaction");
    await page
      .getByRole("button", { name: "Complete transfer", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Transfer", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".production-record-summary")).toContainText("Completed");
    await capture("P36", "2435:5404");
    assert.equal(writes.length, 1);
    assert.equal(documents[0].status, "arrived");
    await page
      .getByRole("button", { name: "Done", exact: true })
      .click();
    await expect(
      page.getByText("No active transfers.", { exact: true }),
    ).toBeVisible();
    task = await compose(2, "Dispatch now");
    await capture("P37", "2435:5425");
    await page
      .getByRole("button", { name: "Dispatch transfer", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Transfer", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("On the way · 2 pcs to receive",{exact:true})).toBeVisible();
    await capture("P39", "2435:5478");
    await page
      .getByRole("button", { name: "Done", exact: true })
      .click();
    await page.locator(".production-transfer-home .tf-directory-row[data-attention]").click();
    await page
      .getByRole("button", { name: "Receive transfer", exact: true })
      .click();
    task = page.getByRole("dialog", { name: "Receive transfer", exact: true });
    await expect(task.getByRole("spinbutton")).toHaveValue("");
    await task.getByRole("spinbutton").fill("1");
    await capture("P42", "2435:5549");
    await task
      .getByRole("button", { name: "Confirm arrival", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Transfer",
        exact: true,
      }),
    ).toBeVisible();
    await capture("P43", "2435:5578");
    await page
      .getByRole("button", { name: "Done", exact: true })
      .click();
    await page.locator(".production-transfer-home .tf-directory-row[data-attention]").click();
    await page
      .getByRole("button", { name: "Report missing piece", exact: false })
      .click();
    task = page.getByRole("dialog", {
      name: "Report missing piece",
      exact: true,
    });
    await task.getByRole("spinbutton").fill("1");
    await task
      .getByRole("textbox", { name: "Reason", exact: true })
      .fill("One piece did not arrive");
    await capture("P45", "2435:5628");
    const before = structuredClone(stocks);
    await task
      .getByRole("button", { name: "Save report", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Transfer", exact: true }),
    ).toBeVisible();
    await capture("P46", "2435:5661");
    assert.deepEqual(stocks, before, "Discrepancy has no physical effect");
    await page
      .getByRole("button", { name: "Done", exact: true })
      .click();
    await page.locator(".production-transfer-home .tf-directory-row[data-attention]").click();
    await page
      .getByRole("button", { name: "Receive piece if found", exact: true })
      .click();
    task = page.getByRole("dialog", {
      name: "Receive transfer",
      exact: true,
    });
    await task.getByRole("spinbutton").fill("1");
    await capture("P44", "2435:5599");
    await task
      .getByRole("button", { name: "Confirm arrival", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Transfer", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".production-record-summary").getByText("Completed", { exact: true })).toBeVisible();
    await capture("P60", "2435:7227");
    await page
      .getByRole("button", { name: "Done", exact: true })
      .click();
    // A piece that never arrives is closed by whoever checked it, with a reason.
    task = await compose(1, "Dispatch now");
    await page.getByRole("button", { name: "Dispatch transfer", exact: true }).click();
    await page.getByRole("button", { name: "Report missing piece", exact: false }).click();
    task = page.getByRole("dialog", { name: "Report missing piece", exact: true });
    await task.getByRole("spinbutton").fill("1");
    await task.getByRole("textbox", { name: "Reason", exact: true }).fill("Not found on delivery");
    await task.getByRole("button", { name: "Save report", exact: true }).click();
    await page.getByRole("button", { name: /Write off missing piece/ }).click();
    await capture("write-off", "3127:41198");
    await page.getByRole("button", { name: "Write off 1 pc", exact: true }).click();
    await expect(page.locator(".production-record-status")).toHaveText("1 pc written off");
    await expect(page.getByText("Recorded by Asha", { exact: true })).toBeVisible();
    await capture("write-off-closed", "3127:41436");
    assert.equal(stocks.filter((row) => row.metadata.condition === "lost").reduce((sum, row) => sum + row.quantity, 0), 1);
    stocks.find((row) => row.status === "in_stock" && row.quantity > 0 && row.location_id === fixture.locations[0].id).quantity++;
    await page.getByRole("button", { name: "Done", exact: true }).click();
    task = await compose(1);
    mode = "unknown-recorded";
    await page
      .getByRole("button", { name: "Complete transfer", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Check transfer status", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Check transfer status", exact: true }),
    ).toBeEnabled();
    await capture("P54", "2435:5807");
    const retained = await page.evaluate(
        (key) => localStorage.getItem(key),
        key,
      ),
      count = writes.length;
    assert(retained);
    checkMode = "denied";
    await page
      .getByRole("button", { name: "Check transfer status", exact: true })
      .click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
      "Fixture permission withdrawn",
    );
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), key),
      retained,
      "Later 403 cannot clear original intent",
    );
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Check transfer status", exact: true }),
    ).toBeVisible();
    checkMode = "normal";
    await page
      .getByRole("button", { name: "Check transfer status", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Transfer", exact: true }),
    ).toBeVisible();
    assert.equal(
      writes.length,
      count,
      "Recovery opens original result without another POST",
    );
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), key),
      null,
    );
    await page
      .getByRole("button", { name: "Done", exact: true })
      .click();
    task = await compose(1);
    mode = "unknown-absent";
    await page
      .getByRole("button", { name: "Complete transfer", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Check transfer status", exact: true }),
    ).toBeEnabled();
    const original = writes.at(-1);
    await page
      .getByRole("button", { name: "Check transfer status", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Send it again",
        exact: true,
      }),
    ).toBeEnabled();
    mode = "denied";
    await page
      .getByRole("button", { name: "Send it again", exact: true })
      .click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
      "Fixture permission withdrawn",
    );
    assert.deepEqual(
      writes.at(-1),
      original,
      "Original payload and identity reused after status read",
    );
    assert(await page.evaluate((key) => localStorage.getItem(key), key));
    mode = "normal";
    await page
      .getByRole("button", { name: "Check transfer status", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Send it again", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Transfer", exact: true }),
    ).toBeVisible();
    assert.deepEqual(writes.at(-1), original);
    const beforeRecords=writes.length;
    await page.goto(`${base}/production?entity=${fixture.entity}&records=1`);
    await expect(page.getByRole('heading',{name:'Production records',exact:true})).toBeVisible();
    await capture('P48','2435:5690');
    await page.getByRole('link',{name:/Transfers Completed moves/}).click();
    await expect(page.getByRole('heading',{name:'Transfers',exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:/TR-FIX-1/})).toBeVisible();
    await capture('P49','2435:5698');
    await page.getByRole('button',{name:/TR-FIX-1/}).click();
    await expect(page.getByRole('heading',{name:'Transfer',exact:true})).toBeVisible();
    await capture('P50','2435:5706');
    assert.equal(writes.length,beforeRecords,'Read-only history opens original records without another transaction');
    assert.deepEqual(errors, []);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          status: "PASS",
          scope:
            "Actual React + fictional HTTP and pure engine; NOT database proof",
          snapshots,
          assertions: [
            "invalid available quantity blocks review",
            "editing/review/Back zero writes",
            "atomic immediate and dispatch actions",
            "partial arrival, discrepancy zero physical effect, later final arrival",
            "unknown committed reload + denied check preserves original; result recovery zero extra POST",
            "unknown absent retry preserves identical operation/payload even after later 403",
            "decoded assets, Manrope, no overflow/overlay/runtime errors",
          ],
          writes,
          errors,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS transfer operational UI, immediate/dispatch/partial/final/discrepancy, invalid quantity, Back, original unknown/reload/403 recovery. Fictional HTTP, not DB proof.",
    );
  } finally {
    await context.close();
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
