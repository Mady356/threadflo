/* Browser plugin not available. Real operational React and pure engine behind
 * fictional HTTP; this proves UI behavior, not database persistence. */
const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const fixture = require("./fixtures/design-fidelity.cjs");
const { applyProduction } = require("../lib/production/workspace.ts");
const base = process.env.PRODUCTION_TEST_BASE || "http://localhost:3210",
  out =
    process.env.PRODUCTION_ISSUE_OUT ||
    "/private/tmp/threadflo-production-completion-qa/issues";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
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
    }),
    errors = [],
    writes = [],
    snapshots = [];
  const plans = fixture.jobs.map((job, index) => ({
    ...job.orderGroups[0].snapshot,
    items: job.inputs.map((input, i) => ({
      id: fixture.id(600 + index * 10 + i),
      description: input.name,
      quantity: input.quantity,
      unit: input.unit,
      instructions: {
        text: "Original approved instruction",
        version: 2,
        attachmentIds: [],
      },
    })),
  }));
  let stocks = fixture.jobs.flatMap((job) =>
      job.inputs.map((input) => ({
        id: input.stockId,
        product_id: input.productId,
        company_entity_id: fixture.entity,
        location_id: fixture.location,
        quantity: input.quantity,
        status: "in_stock",
        sku: input.code,
        barcode: input.code,
        metadata: { unit: input.unit },
        cost_price: 100,
      })),
    ),
    jobs = [];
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
        return route.fulfill({
          json: { ...fixture.production, permissions: { issue: true, receive: true, createWorker: true, account: true, move: true, approveRate: true }, jobs, stocks, today: "2026-11-18" },
        });
      if (url.pathname.startsWith("/api/production/jobs/"))
        return route.fulfill({
          json: {
            ...fixture.production,
            permissions: { issue: true, receive: true, createWorker: true, account: true, move: true, approveRate: true },
            job: jobs.find((job) => job.id === url.pathname.split("/").at(-1)),
            jobs,
            stocks,
          },
        });
      if (url.pathname === "/api/production/orders")
        return route.fulfill({ json: { orders: plans, next: null } });
      if (url.pathname === "/api/production/workers/search")
        return route.fulfill({
          json: { workers: fixture.workers, next: null },
        });
      if (url.pathname === "/api/production/stock/search")
        return route.fulfill({
          json: { stocks, products: fixture.products, next: null },
        });
      if (
        url.pathname === "/api/production/workspace" &&
        request.method() === "POST"
      ) {
        const { command } = request.postDataJSON();
        writes.push(command);
        const before = jobs.find((job) => job.id === command.id) || null,
          prepared = applyProduction(
            before,
            command,
            {
              now: "2026-11-18T18:00:00Z",
              actor: "u-owner",
              role: "owner",
              stocks,
              products: fixture.products,
              locations: fixture.locations.map((location) => location.id),
              locationEntities: Object.fromEntries(
                fixture.locations.map((location) => [
                  location.id,
                  fixture.entity,
                ]),
              ),
              workers: fixture.workers.map((worker) => worker.id),
            },
            randomUUID,
          );
        for (const change of prepared.stocks) {
          stocks = stocks.filter((stock) => stock.id !== change.after.id);
          stocks.push(change.after);
        }
        jobs = jobs.filter((job) => job.id !== prepared.job.id);
        jobs.push(prepared.job);
        return route.fulfill({
          json: {
            ...prepared,
            entity: fixture.entity,
            operation: command.operationId,
            action: command.action,
          },
        });
      }
      return route.fulfill({ json: {} });
    });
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
      const path = `${out}/${state}.png`;
      await page.screenshot({ path });
      snapshots.push({ state, node, path });
    }
    await page.goto(`${base}/production?entity=${fixture.entity}`);
    await page
      .getByRole("button", { name: "New Job Issue", exact: true })
      .click();
    const task = page.getByRole("dialog", { name: "Job Issue", exact: true });
    await task
      .getByRole("textbox", { name: "Issue name", exact: true })
      .fill("Festive embroidery");
    await expect(
      task.getByRole("button", { name: "Confirm Job Issue", exact: true }),
    ).toBeDisabled();
    await capture("P02", "2435:4418");
    await task
      .getByRole("button", { name: /Karigar Search name or phone/ })
      .click();
    let sheet = page.getByRole("dialog", {
      name: "Select karigar",
      exact: true,
    });
    await sheet
      .getByRole("textbox", { name: "Search name or phone", exact: true })
      .fill("Ramesh");
    await sheet
      .getByRole("button", { name: /^Ramesh.*Embroidery/ })
      .click();
    // One tap chooses the karigar and returns to the job.
    await expect(sheet).toHaveCount(0);
    await task.getByRole("button", { name: /Karigar’s rate/ }).click();
    await page.getByLabel("Karigar’s rate in rupees").fill("150");
    await page.getByRole("button", { name: "Save rate", exact: true }).click();
    await expect(task.getByRole("button", { name: /Karigar’s rate/ })).toContainText("Asked for ₹150 for each piece");
    await capture("P03", "2940:22772");
    await task
      .getByRole("textbox", { name: "Find Production Order", exact: true })
      .click();
    sheet = page.getByRole("dialog", {
      name: "Select Production Orders",
      exact: true,
    });
    await sheet.getByRole("button", { name: /Cotton kurta.*PRD-101/ }).click();
    await sheet.getByRole("button", { name: "Add selected orders", exact: true }).click();
    async function addMaterial(index, quantity, item) {
      await task
        .getByRole("button", { name: "+ Add material", exact: true })
        .last()
        .click();
      sheet = page.getByRole("dialog", { name: "Add material", exact: true });
      await sheet
        .getByRole("button")
        .filter({ has: page.locator("span") })
        .filter({ hasText: fixture.products[index].title })
        .first()
        .click();
      if (
        await sheet
          .getByRole("combobox", { name: "For planned item", exact: true })
          .count()
      )
        await sheet
          .getByRole("combobox", { name: "For planned item", exact: true })
          .selectOption(item);
      await sheet
        .getByRole("spinbutton", {
          name: "Send material quantity",
          exact: true,
        })
        .fill(String(quantity));
      await capture("P06", "2435:4542");
      await sheet
        .getByRole("button", { name: "Add to Job Issue", exact: true })
        .click();
    }
    await addMaterial(0, 2, plans[0].items[0].id);
    await capture("P04", "2435:4474");
    await task.getByRole("textbox", { name: "Find Production Order", exact: true }).click();
    sheet = page.getByRole("dialog", {
      name: "Select Production Orders",
      exact: true,
    });
    await sheet
      .getByRole("button", { name: /Cotton lining.*PRD-102/ })
      .click();
    await sheet.getByRole("button", { name: "Add selected orders", exact: true }).click();
    await addMaterial(1, 2, plans[1].items[0].id);
    await capture("P05", "2435:4504");
    assert.equal(
      writes.length,
      0,
      "Selections and material entry never issue stock",
    );
    await expect(
      task.getByRole("button", { name: "Confirm Job Issue", exact: true }),
    ).toBeEnabled();
    await task
      .getByRole("button", { name: "Confirm Job Issue", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Issue slip", exact: true }),
    ).toBeVisible();
    await capture("P07", "2940:23017");
    assert.equal(
      writes.length,
      2,
      "One draft save followed by one confirmed handover",
    );
    assert.equal(writes[1].action, "issue");
    assert.equal(jobs[0].inputs.length, 2);
    assert(jobs[0].inputs.every((input) => input.orderItemId));
    assert.deepEqual(
      jobs[0].orderGroups.map(
        (group) => group.snapshot.items[0].instructions.version,
      ),
      [2, 2],
    );
    assert.deepEqual([jobs[0].quote.rate, jobs[0].quote.by, jobs[0].rate.status], [150, "u-owner", "to_agree"], "An asked rate is not an agreement");
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Production", exact: true }),
    ).toBeVisible();
    assert.equal(writes.length, 2);
    // The job's own page: late first on Home, then a loss and the owner's decision on the rate.
    jobs[0].due = "2026-11-15";
    await page.reload();
    await expect(page.getByRole("heading", { name: "Late", exact: true })).toBeVisible();
    const row = page.locator(".production-job-row").first();
    await expect(row).toContainText("3 days late");
    await capture("late-home", "2940:22547");
    await row.locator(".production-job-source").click();
    let work = page.getByRole("dialog", { name: "Job", exact: true });
    await expect(work.locator(".production-record-status")).toHaveText("3 days late");
    await capture("job-late", "3123:40664");
    await work.getByRole("button", { name: /Lost or spoiled material/ }).click();
    await page.getByLabel("Why it was lost or spoiled").selectOption("Lost by karigar");
    await capture("job-lost", "3125:40683");
    await page.getByRole("button", { name: "Record 1 pc", exact: true }).click();
    await expect(work.locator("strong", { hasText: "Lost by karigar" })).toBeVisible();
    assert.equal(writes.at(-1).action, "write_off_material");
    await work.getByRole("button", { name: /Karigar’s rate/ }).click();
    const approve = page.getByRole("dialog", { name: "Approve rate", exact: true });
    await approve.getByRole("button", { name: "Change rate", exact: true }).click();
    await page.getByLabel("Karigar’s rate in rupees").fill("140");
    await page.getByRole("button", { name: "Save rate", exact: true }).click();
    await expect(work.getByRole("button", { name: /Karigar’s rate/ })).toContainText("₹140");
    await work.getByRole("button", { name: /Karigar’s rate/ }).click();
    await capture("job-approve", "3125:40653");
    await approve.getByRole("button", { name: "Approve rate", exact: true }).click();
    await expect(work.getByRole("button", { name: /Karigar’s rate/ })).toContainText("Approved · ₹140 for each piece");
    assert.deepEqual([jobs[0].rate.rate, jobs[0].rate.due, jobs[0].quote], [140, "acceptance", undefined]);
    assert.deepEqual(errors, []);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          status: "PASS",
          scope: "Actual React with fictional HTTP; not DB proof",
          snapshots,
          assertions: [
            "empty confirm disabled",
            "worker selection",
            "two original plans, exact stock/material/item selections",
            "material sheet and original instructions",
            "no stock before confirmation",
            "one issue, original plan snapshots retained",
            "recorded state/slip/Back do not repost",
          ],
          writes,
          errors,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS Issue P02–08 operational UI: selection/material quantities/multiple plans/immutable instructions/one handover/recorded/slip/Back. Fictional HTTP only.",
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
