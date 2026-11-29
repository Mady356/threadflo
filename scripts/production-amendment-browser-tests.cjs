/* Browser plugin not available. Actual 390×844 React → localhost API → native
 * isolated PG. Only shell/auth bootstrap is fictional; no Production response
 * is mocked. A committed POST reply is deliberately lost to verify recovery. */
const { chromium, expect: baseExpect } = require("@playwright/test");
const expect = baseExpect.configure({ timeout: 30000 });
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { Client } = require("pg");
const fixture = require("./fixtures/design-fidelity.cjs");
const {
  base,
  output: out,
} = require("./fixtures/production-amendment-env.cjs");
const configured = process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL || "",
  token = process.env.THREADFLO_PRODUCTION_TEST_TOKEN;
const trace = JSON.parse(
    fs.readFileSync(out + "/actual-amendments.json", "utf8"),
  ),
  entity = "77000000-0000-4000-8000-000000000004",
  user = "00000000-0000-4000-8000-000000000001",
  group = "00000000-0000-4000-8000-000000000003";
assert.equal(new URL(configured).hostname, "127.0.0.1");
assert.equal(new URL(configured).pathname, trace.database);
assert(token);
async function main() {
  const db = new Client({ connectionString: configured });
  await db.connect();
  const browser = await chromium.launch({
    executablePath:
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage(),
    errors = [],
    writes = [],
    shots = [];
  page.setDefaultTimeout(20000);
  page.setDefaultNavigationTimeout(120000);
  const before = async () =>
    (
      await db.query(
        "select (select jsonb_agg(to_jsonb(s) order by id) from inventory_units s) stocks,(select count(*) from inventory_movements) moves,(select count(*) from job_receive_records) receipts,(select count(*) from job_issue_slips) issues,(select count(*) from accounting_transactions) accounting,(select count(*) from sale_entries) invoices",
      )
    ).rows[0];
  const unchanged = await before();
  try {
    const locations = (
      await db.query(
        "select * from inventory_locations where company_entity_id=$1",
        [entity],
      )
    ).rows;
    const store = {
      ...fixture.initialStore,
      businessGroup: {
        id: group,
        name: "Fictional Production fixture",
        is_demo: true,
      },
      companyEntities: [
        {
          id: entity,
          name: "Fictional fixture branch",
          business_group_id: group,
        },
      ],
      locations,
      products: [],
      inventoryUnits: [],
      itemMasters: [],
      users: [
        {
          id: user,
          name: "Fixture owner",
          role: "owner",
          default_company_entity_id: entity,
        },
      ],
      activeUserId: user,
      activeEntityId: entity,
    };
    await context.addCookies([
      { name: "satvaseekr_dev_auth", value: "1", url: base },
      {
        name: "threadflo_production_test_token",
        value: token,
        url: base,
        httpOnly: true,
      },
    ]);
    await context.addInitScript(
      ({ store, user }) => {
        localStorage.setItem(
          "satvaseekr-dev-auth-user",
          JSON.stringify({
            id: user,
            email: "fixture@example.invalid",
            name: "Fixture owner",
            businessId: "00000000-0000-4000-8000-000000000002",
            role: "owner",
            source: "development",
          }),
        );
        localStorage.setItem(
          "satvaseekr_os_local_data_v1",
          JSON.stringify(store),
        );
      },
      { store, user },
    );
    await page.route("**/api/workspace/bootstrap", (r) =>
      r.fulfill({
        json: {
          user: { id: user, role: "owner" },
          business: store.businessGroup,
          entities: store.companyEntities,
          locations,
          activeEntityId: entity,
        },
      }),
    );
    await page.route("**/api/auth/me", (r) =>
      r.fulfill({
        json: {
          user: {
            id: user,
            role: "owner",
            businessId: "00000000-0000-4000-8000-000000000002",
            source: "development",
          },
        },
      }),
    );
    await page.route("**/api/operational/query**", (r) =>
      r.fulfill({ json: {} }),
    );
    let unavailable = true,
      releaseRead;
    const readGate = new Promise((resolve) => {
      releaseRead = resolve;
    });
    await page.route("**/api/production/orders/amendments**", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      if (unavailable)
        return route.fulfill({
          status: 503,
          json: { error: "Fictional interrupted context read" },
        });
      await readGate;
      return route.continue();
    });
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (
        r.url().includes("/api/production/orders/amendments") &&
        r.method() === "POST"
      )
        writes.push(r.postDataJSON());
    });
    await page.goto(
      `${base}/production?entity=${entity}&section=orders&order=${trace.orderId}`,
    );
    let task = page.getByRole("dialog", {
      name: "Production Order",
      exact: true,
    });
    async function shot(name) {
      await expect(task.locator(".tf-task-header .tf-back")).toBeEnabled();
      await page.evaluate(() => {
        document.activeElement?.blur();
        return document.fonts.ready;
      });
      await page.screenshot({
        path: `${out}/${name}-app.png`,
        animations: "disabled",
      });
      shots.push(name);
    }
    await expect(
      task.getByRole("button", { name: "Retry original context", exact: true }),
    ).toBeVisible();
    await shot("PCE-read-unavailable");
    unavailable = false;
    await task
      .getByRole("button", { name: "Retry original context", exact: true })
      .click();
    await expect(
      task.getByText("Loading original issued work…", { exact: true }),
    ).toBeVisible();
    await shot("PCE-loading");
    releaseRead();
    await expect(
      task.getByRole("button", { name: "Edit order", exact: true }),
    ).toBeVisible();
    await expect(task.getByRole("heading",{name:"Issued work",exact:true})).toBeVisible();
    await expect(task.getByRole("button",{name:/remaining to issue/}).first()).toBeVisible();
    await shot("active-traceable-work");
    // Resume only this fixture's interrupted browser requests through the real
    // response controls; preserve every request and acknowledgement as history.
    const leftovers = (
      await db.query(
        "select r.* from production_change_requests r left join production_change_responses a on a.request_id=r.id where r.order_id=$1 and a.request_id is null order by r.revision",
        [trace.orderId],
      )
    ).rows;
    for (const record of leftovers) {
      assert.equal(record.requested_by, user);
      assert.equal(record.instructions, "Add gold trim to cuff of 2 kurtas");
      await task.getByText("Change requests", { exact: true }).click();
      await task
        .getByRole("button", {
          name: `Change ${record.revision} · Pending confirmation`,
          exact: false,
        })
        .click();
      let responseTask = page.getByRole("dialog", {
        name: "Change request",
        exact: true,
      });
      await responseTask
        .getByRole("button", { name: "Record karigar response", exact: true })
        .click();
      responseTask = page.getByRole("dialog", {
        name: "Record response",
        exact: true,
      });
      await responseTask
        .getByLabel("Confirmation method")
        .fill("Fictional test phone call");
      await responseTask
        .getByLabel("Staff note")
        .fill("Continuing the interrupted fictional browser response");
      await responseTask
        .getByRole("button", { name: "Record acceptance", exact: true })
        .click();
      await page
        .getByRole("dialog", { name: "Amendment", exact: true })
        .getByRole("button", { name: "Done", exact: true })
        .click();
      task = page.getByRole("dialog", {
        name: "Production Order",
        exact: true,
      });
    }
    await shot("PCE01");
    await task.getByRole("button", { name: "Edit order", exact: true }).click();
    task = page.getByRole("dialog", { name: "Edit order", exact: true });
    await expect(task.getByLabel("Internal notes")).toHaveValue(
      (
        await db.query(
          "select document->>'internalNotes' note from production_orders where id=$1",
          [trace.orderId],
        )
      ).rows[0].note,
    );
    await task
      .getByLabel("Internal notes")
      .fill("Customer prefers early pickup");
    await shot("PCE02");
    await task.getByRole("button", { name: /Edit unissued items/ }).click();
    task = page.getByRole("dialog", {
      name: "Edit unissued items",
      exact: true,
    });
    const firstQuantity = task.getByLabel("Planned quantity").first();
    const priorQuantity = await firstQuantity.inputValue();
    await expect(task.getByText("Unissued items only")).toBeVisible();
    await shot("PCE-unissued");
    const firstItem = task.locator("fieldset").filter({ visible: true }).first();
    const identity = firstItem.locator(".amendment-line-identity > summary");
    await identity.click();
    const nameInput = firstItem.getByLabel("Item", { exact: true });
    const originalName = await nameInput.inputValue();
    await nameInput.fill(originalName + " · draft edit");
    await identity.click();
    await expect(identity).toContainText(originalName + " · draft edit");
    await firstQuantity.fill(String(Number(priorQuantity) + 1));
    await task.getByRole("button", { name: "Cancel", exact: true }).click();
    task = page.getByRole("dialog", { name: "Edit order", exact: true });
    await task.getByRole("button", { name: /Edit unissued items/ }).click();
    task = page.getByRole("dialog", {
      name: "Edit unissued items",
      exact: true,
    });
    await expect(task.getByLabel("Planned quantity").first()).toHaveValue(
      priorQuantity,
    );
    await expect(task.locator(".amendment-line-identity > summary").first()).toContainText(originalName);
    await expect(task.getByText(originalName + " · draft edit", { exact: true })).toHaveCount(0);
    await task.getByRole("button", { name: "Cancel", exact: true }).click();
    task = page.getByRole("dialog", { name: "Edit order", exact: true });
    await task
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    task = page.getByRole("dialog", { name: "Production Order", exact: true });
    await task.getByText("Change requests", { exact: true }).click();
    await expect(
      task.getByRole("button", { name: "Request change", exact: true }),
    ).toBeEnabled();
    assert.deepEqual(await before(), unchanged);
    await task
      .getByRole("button", { name: "Request change", exact: true })
      .click();
    task = page.getByRole("dialog", { name: "Request change", exact: true });
    await expect(
      task.getByRole("button", { name: "Save change request", exact: true }),
    ).toBeDisabled();
    await task
      .getByRole("button", { name: "Change selection", exact: false })
      .click();
    task = page.getByRole("dialog", { name: "Select pieces", exact: true });
    const checks = task.getByRole("checkbox");
    await expect(checks).toHaveCount(3);
    await checks.nth(0).check();
    await checks.nth(1).check();
    await checks.nth(1).uncheck();
    await expect(
      task.getByRole("button", { name: "Done · 1 piece", exact: true }),
    ).toBeVisible();
    await checks.nth(1).check();
    await shot("PCE-select-pieces");
    const query = task.getByRole("textbox", { name: "Search or scan barcode" });
    await query.fill("UF-FIXTURE-1");
    await expect(checks).toHaveCount(1);
    await query.fill("");
    await expect(checks).toHaveCount(3);
    await task
      .getByRole("button", { name: "Done · 2 pieces", exact: true })
      .click();
    task = page.getByRole("dialog", { name: "Request change", exact: true });
    await task
      .getByLabel("Revised instructions")
      .fill("Add gold trim to cuff of 2 kurtas");
    await task
      .getByLabel("Reason", { exact: true })
      .fill("Customer requested a change");
    await shot("PCE03");
    let lost = false;
    await page.route("**/api/production/orders/amendments", async (route) => {
      if (
        !lost &&
        route.request().method() === "POST" &&
        route.request().postDataJSON().action === "request"
      ) {
        lost = true;
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        await route.abort("failed");
      } else await route.continue();
    });
    await task
      .getByRole("button", { name: "Save change request", exact: true })
      .click();
    await expect(
      task.getByRole("button", {
        name: "Retry original change request",
        exact: true,
      }),
    ).toBeVisible();
    await shot("PCE-recovery");
    const original = writes.at(-1);
    await page.reload();
    task = page.getByRole("dialog", { name: "Request change", exact: true });
    await expect(
      task.getByRole("button", {
        name: "Retry original change request",
        exact: true,
      }),
    ).toBeVisible();
    await task
      .getByRole("button", {
        name: "Retry original change request",
        exact: true,
      })
      .click();
    task = page.getByRole("dialog", { name: "Change request", exact: true });
    await expect(
      task.getByRole("button", {
        name: "Record karigar response",
        exact: true,
      }),
    ).toBeVisible();
    assert.deepEqual(writes.at(-1), original);
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from production_change_requests where id=$1",
          [original.operationId],
        )
      ).rows[0].n,
      1,
    );
    await shot("PCE04");
    assert.deepEqual(await before(), unchanged);
    await task
      .getByRole("button", {
        name: "Contact / share instructions",
        exact: false,
      })
      .click();
    let share = page.getByRole("dialog", {
      name: "Share change request",
      exact: true,
    });
    await expect(
      share.getByRole("button", { name: "Download", exact: true }),
    ).toBeEnabled();
    const pendingDownload = page.waitForEvent("download");
    await share.getByRole("button", { name: "Download", exact: true }).click();
    const pendingFile = await pendingDownload;
    await pendingFile.saveAs(`${out}/pending-request.pdf`);
    await share.getByRole("button", { name: "Close", exact: true }).click();
    await task
      .getByRole("button", { name: "Record karigar response", exact: true })
      .click();
    task = page.getByRole("dialog", { name: "Record response", exact: true });
    await expect(
      task.getByRole("button", { name: "Record acceptance", exact: true }),
    ).toBeDisabled();
    await task.getByLabel("Confirmation method").fill("Phone call");
    await task
      .getByLabel("Staff note")
      .fill("Fixture karigar confirmed the new cuff detail");
    await task.getByRole("radio", { name: /Yes · Karigar agreed/ }).check();
    const decline = task.getByRole("button",{name:"Record cannot accommodate",exact:true});
    await expect(decline).toBeEnabled();
    await shot("PCE05");
    const writesBeforeMismatch = writes.length;
    await decline.click();
    await expect(task.getByRole("alert")).toHaveText("Choose No · Return pieces to boutique before recording a refusal.");
    await expect(task.getByRole("radio", {name:/Yes · Karigar agreed/})).toBeChecked();
    assert.equal(writes.length, writesBeforeMismatch, "A conflicting action cannot record or change the selected response");
    await task
      .getByRole("button", { name: "Record acceptance", exact: true })
      .dblclick();
    task = page.getByRole("dialog", { name: "Amendment", exact: true });
    await expect(task.getByText(/^Accepted · /)).toBeVisible();
    await shot("PCE06");
    await task
      .getByRole("button", { name: "Share amended instructions", exact: true })
      .click();
    share = page.getByRole("dialog", {
      name: "Share amended instructions",
      exact: true,
    });
    await expect(
      share.getByRole("button", { name: "Download", exact: true }),
    ).toBeEnabled();
    const amendedDownload = page.waitForEvent("download");
    await share.getByRole("button", { name: "Download", exact: true }).click();
    const amendedFile = await amendedDownload;
    await amendedFile.saveAs(`${out}/accepted-amendment.pdf`);
    await share.getByRole("button", { name: "Close", exact: true }).click();
    assert.deepEqual(
      await before(),
      unchanged,
      "Browser edits, recovery, acceptance and sharing never move goods or money",
    );
    const persisted = (
      await db.query("select workspace from production_jobs where id=$1", [
        trace.jobId,
      ])
    ).rows[0].workspace;
    assert.deepEqual(persisted, trace.originalJob);
    await task.getByRole("button", { name: "Done", exact: true }).click();
    await expect(
      page.getByRole("dialog", { name: "Production Order", exact: true }),
    ).toBeVisible();
    task = page.getByRole("dialog", { name: "Production Order", exact: true });
    await task.getByText("Change requests", { exact: true }).click();
    await task
      .getByRole("button", { name: "Request change", exact: true })
      .click();
    task = page.getByRole("dialog", { name: "Request change", exact: true });
    await expect(
      task.getByText("Selected · 0 of 3", { exact: true }),
    ).toBeVisible();
    await task
      .getByRole("button", { name: "Change selection", exact: false })
      .click();
    task = page.getByRole("dialog", { name: "Select pieces", exact: true });
    await expect(task.getByRole("checkbox").nth(2)).toBeDisabled();
    await task.getByRole("checkbox").nth(0).check();
    await task
      .getByRole("button", { name: "Done · 1 piece", exact: true })
      .click();
    task = page.getByRole("dialog", { name: "Request change", exact: true });
    await task
      .getByLabel("Revised instructions")
      .fill("Fictional further change that the worker declines");
    await task
      .getByLabel("Reason", { exact: true })
      .fill("Testing the explicit refusal action");
    await task
      .getByRole("button", { name: "Save change request", exact: true })
      .click();
    task = page.getByRole("dialog", { name: "Change request", exact: true });
    await task
      .getByRole("button", { name: "Record karigar response", exact: true })
      .click();
    task = page.getByRole("dialog", { name: "Record response", exact: true });
    await task.getByRole("radio", { name: /No · Return pieces/ }).check();
    await task.getByLabel("Confirmation method").fill("Fictional phone call");
    await task
      .getByLabel("Staff note")
      .fill("Worker cannot accommodate; receive at boutique before new work");
    await task
      .getByRole("button", { name: "Record cannot accommodate", exact: true })
      .click();
    task = page.getByRole("dialog", { name: "Amendment", exact: true });
    await expect(
      task.getByText(/^Declined · return required · /),
    ).toBeVisible();
    const receiveAffected = task.getByRole("link", {name:"Receive affected pieces", exact:true});
    await expect(receiveAffected).toBeVisible();
    await shot("PCE-refused");
    assert.deepEqual(
      await before(),
      unchanged,
      "Explicit refusal cannot return a piece or release money",
    );
    await receiveAffected.click();
    const receive = page.getByRole("dialog",{name:"Job Receive",exact:true});
    task = receive;
    await expect(receive.getByRole("heading",{name:"Affected source pieces",exact:true})).toBeVisible();
    const affected = receive.locator(".declined-piece");
    await expect(affected).toHaveCount(1);
    await affected.click();
    await expect(affected).toHaveAttribute("aria-pressed","true");
    await expect(receive.getByRole("button",{name:"Review Job Receive",exact:true})).toBeEnabled();
    await shot("2940-24090");
    await receive.getByRole("button",{name:"Review Job Receive",exact:true}).click();
    const review = page.getByRole("dialog",{name:"Review Job Receive",exact:true});
    await expect(review.getByRole("button",{name:"Confirm Job Receive",exact:true})).toBeEnabled();
    assert.deepEqual(await before(), unchanged, "Selecting and reviewing a refused piece cannot move stock");
    await review.locator("footer").getByRole("button", { name: "Back", exact: true }).click();
    await expect(affected).toHaveAttribute("aria-pressed","true");
    assert.deepEqual(errors, []);
    assert.equal(
      await page
        .locator("nextjs-portal")
        .evaluateAll((roots) =>
          roots.some((root) =>
            root.shadowRoot?.querySelector(
              "[data-nextjs-dialog],[data-nextjs-error-dialog]",
            ),
          ),
        ),
      false,
      "No framework error dialog (the development toolbar itself is not an error)",
    );
    fs.writeFileSync(
      `${out}/browser-results.json`,
      JSON.stringify(
        {
          shots,
          writes,
          errors,
          page: page.url(),
          viewport: { width: 390, height: 844 },
          originalJobUntouched: true,
          stockAndMoneyUnchanged: true,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS actual eight-screen amendment browser flow at 390×844: selection/deselection, production-only metadata save, committed-reply loss+reload+same-operation retry, explicit acceptance, double-tap guard, linked pending/accepted PDF, Back, original JI/stock/money unchanged; no page errors.",
    );
  } finally {
    await browser.close();
    await db.end();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
