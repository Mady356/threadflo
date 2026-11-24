/* Operational Production routes, fictional intercepted reads. Browser plugin
 * absent; use installed Playwright/Chrome. No DB/hosted/external writes. */
const { chromium, expect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
const f = require("./fixtures/design-fidelity.cjs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = "/private/tmp/threadflo-sales-v2-qa/plan-record";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
fs.mkdirSync(out, { recursive: true });
const plan = {
  id: f.id(22200),
  entity: f.entity,
  reference: "PRD-310",
  name: "Aditi · custom lehenga",
  workType: "Stitching",
  due: "2026-11-29",
  revision: 1,
  status: "planned",
  workState: "planned",
  sourceOrderId: f.id(22201),
  sourceReference: "SO-2048",
  preferredWorkerId: f.workers[0].id,
  items: [
    {
      id: f.id(22202),
      description: "Custom lehenga",
      quantity: 1,
      unit: "pcs",
      instructions: {
        text: "Maroon, full sleeves, floor-length",
        version: 1,
        attachmentIds: [],
        sourceLineId: f.id(22203),
        sourceSnapshot: {
          code: "REF-LH12",
          sourceOrderId: f.id(22201),
          referenceAssets: [],
          attachments: [],
        },
      },
    },
  ],
};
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
      { store: f.initialStore },
    );
    const page = await context.newPage(),
      captures = [],
      errors = [],
      consoleErrors = [],
      commands = [];
    let historyMode = "empty",
      planMode = "ready",
      historyReads = 0;
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (m) => {
      if (["error", "warning"].includes(m.type())) consoleErrors.push(m.text());
    });
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      if (url.pathname === "/api/workspace/bootstrap")
        return route.fulfill({
          json: {
            user: { id: "u-owner", role: "owner" },
            business: f.initialStore.businessGroup,
            entities: f.initialStore.companyEntities,
            locations: f.locations,
            activeEntityId: f.entity,
          },
        });
      if (url.pathname === "/api/production/home")
        return route.fulfill({ json: f.production });
      if (url.pathname === "/api/production/orders") {
        if (planMode === "loading")
          await new Promise((resolve) => setTimeout(resolve, 1500));
        if (planMode === "error")
          return route.fulfill({
            status: 503,
            json: { error: "Fictional PRD read interrupted" },
          });
        return route.fulfill({
          json: {
            orders: planMode === "empty" ? [] : [plan],
            pending: [],
            next: null,
          },
        });
      }
      if (url.pathname === "/api/production/orders/history") {
        historyReads++;
        if (historyMode === "loading")
          await new Promise((r) => setTimeout(r, 1400));
        if (historyMode === "error")
          return route.fulfill({
            status: 503,
            json: { error: "Actual linked work unavailable" },
          });
        if (historyMode === "malformed")
          return route.fulfill({
            json: {
              jobs: [
                { id: "not-saved", reference: "fabricated", status: "draft" },
              ],
              next: null,
            },
          });
        if (historyMode === "actual")
          return route.fulfill({
            json: {
              jobs: [
                {
                  id: f.jobs[0].id,
                  reference: f.jobs[0].reference,
                  status: "active",
                },
              ],
              next: null,
            },
          });
        return route.fulfill({ json: { jobs: [], next: null } });
      }
      if (url.pathname === "/api/production/workers/search")
        return route.fulfill({ json: { workers: f.workers, next: null } });
      if (url.pathname === "/api/production/workspace") {
        commands.push(req.postDataJSON());
        return route.fulfill({
          status: 503,
          json: {
            error: "Fictional command intentionally unavailable",
            outcome: "not_applied",
          },
        });
      }
      return route.fulfill({ json: {} });
    });
    async function shot(state) {
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
        return document.fonts.ready;
      });
      await page
        .locator(".tf-app img")
        .evaluateAll((images) =>
          Promise.all(images.map((image) => image.decode())),
        );
      await page.screenshot({
        path: `${out}/${state}.png`,
        animations: "disabled",
      });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      captures.push({ state, path: `${out}/${state}.png` });
    }
    async function open() {
      await page.goto(
        base + `/production?section=orders&entity=${f.entity}&order=${plan.id}`,
      );
      await expect(page.locator(".production-plan-record")).toBeVisible();
    }
    await open();
    const record = page.locator(".production-plan-record");
    await expect(record).toContainText("No Job Issue yet");
    await expect(record).toContainText("1 piece · REF-LH12");
    await expect(
      record.getByRole("button", { name: "Create Job Issue", exact: true }),
    ).toBeEnabled();
    await shot("O38");
    await record.getByText("Photos & instructions ›", { exact: true }).click();
    await expect(record).toContainText("No original attachments");
    await shot("O38-actual-saved-instructions");
    await record.getByText("Photos & instructions ›", { exact: true }).click();
    assert.equal(commands.length, 0);
    await record
      .getByRole("button", { name: "Create Job Issue", exact: true })
      .click();
    const issue = page.locator(".production-issue-entry");
    await expect(issue).toBeVisible();
    await expect(issue.getByLabel("Karigar", { exact: true })).toHaveValue(
      f.workers[0].id,
    );
    await expect(issue).toContainText("Custom lehenga");
    await expect(
      issue.getByRole("button", { name: "Confirm Job Issue", exact: true }),
    ).toBeEnabled();
    assert.equal(
      commands.length,
      0,
      "Opening draft from plan does not confirm handover",
    );
    await shot("O41-from-actual-plan");
    await issue.getByRole("button", { name: "Back", exact: true }).click();
    for (const mode of ["loading", "error", "malformed", "actual"]) {
      historyMode = mode;
      await open();
      if (mode === "loading") {
        await expect(record.getByRole("status")).toContainText(
          "Loading linked work",
        );
        await expect(
          record.getByRole("button", { name: "Create Job Issue", exact: true }),
        ).toBeDisabled();
        await shot("O38-loading");
        await expect(record).toContainText("No Job Issue yet");
      } else if (["error", "malformed"].includes(mode)) {
        await expect(record.getByRole("alert")).toBeVisible();
        await expect(record).not.toContainText("No Job Issue yet");
        await expect(
          record.getByRole("button", { name: "Create Job Issue", exact: true }),
        ).toBeDisabled();
        await shot("O38-" + mode);
      } else {
        await expect(
          record.getByRole("link", {
            name: "View Job Issue / Receipt",
            exact: true,
          }),
        ).toHaveAttribute("href", new RegExp(f.jobs[0].id));
        await expect(record).not.toContainText("No Job Issue yet");
        await shot("F33-actual-linked-job");
      }
    }
    historyMode = "empty";
    await open();
    await page.setViewportSize({ width: 320, height: 600 });
    await shot("O38-320-short");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + "/production");
    await page.evaluate(
      ({ entity, location, worker }) =>
        localStorage.setItem(
          `threadflo:issue-composer:v1:u-owner:${entity}`,
          JSON.stringify({
            id: "20000000-0000-4000-8000-000000022299",
            entity,
            revision: 0,
            reference: "",
            name: "Ramesh · festive embroidery",
            worker,
            process: "Embroidery",
            source: location,
            issueDate: "2026-11-03",
            due: "",
            mode: "different",
            status: "draft",
            inputs: [],
            outputs: [],
            orderGroups: [],
            instructions: "",
            references: [],
            notes: "",
            rate: {},
            costs: [],
            charges: [],
            payments: [],
            createdAt: "2026-11-03T10:00:00Z",
            updatedAt: "2026-11-03T10:00:00Z",
          }),
        ),
      { entity: f.entity, location: f.location, worker: f.workers[0].id },
    );
    await page
      .getByRole("button", { name: "New Job Issue", exact: true })
      .click();
    await expect(issue.getByLabel("Issue name", { exact: true })).toHaveValue(
      "Ramesh · festive embroidery",
    );
    await shot("O41");
    await expect(
      issue.getByRole("button", { name: "Confirm Job Issue", exact: true }),
    ).toBeDisabled();
    await expect(
      issue.getByRole("button", { name: "Save draft", exact: true }),
    ).toBeEnabled();
    const retained = await page.evaluate(
      ({ entity }) =>
        JSON.parse(
          localStorage.getItem(`threadflo:issue-composer:v1:u-owner:${entity}`),
        ),
      { entity: f.entity },
    );
    await issue
      .getByRole("button", { name: "Save draft", exact: true })
      .click();
    await expect(issue).toHaveCount(0);
    assert.equal(
      commands.length,
      0,
      "Incomplete native draft is local only, not a Job Issue",
    );
    await page
      .getByRole("button", { name: "New Job Issue", exact: true })
      .click();
    await expect(issue.getByLabel("Issue name", { exact: true })).toHaveValue(
      "Ramesh · festive embroidery",
    );
    assert.equal(
      await page.evaluate(
        ({ entity }) =>
          JSON.parse(
            localStorage.getItem(
              `threadflo:issue-composer:v1:u-owner:${entity}`,
            ),
          ).id,
        { entity: f.entity },
      ),
      retained.id,
      "Explicit local save/reopen preserves original identity",
    );
    await shot("O41-incomplete-draft-restored");
    await issue.getByRole("button", { name: "Due date", exact: true }).click();
    await page.getByLabel("Due date value", { exact: true }).fill("2026-11-30");
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await expect(
      issue.getByRole("button", { name: "Due date", exact: true }),
    ).toContainText("30 Nov");
    await shot("O41-due-date");
    await issue.getByLabel("Find Production Order", { exact: true }).click();
    await expect(
      page.getByRole("dialog", { name: "Find Production Order", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("dialog", { name: "Find Production Order", exact: true })
      .getByRole("button", { name: /Aditi.*PRD-310/ })
      .click();
    await expect(issue).toContainText("Custom lehenga");
    await expect(
      page.getByRole("dialog", { name: "Find Production Order", exact: true }),
    ).toHaveCount(0);
    assert.equal(commands.length, 0, "PRD selection does not move stock");
    await shot("O41-selected-plan");
    await issue
      .getByRole("button", { name: "Confirm Job Issue", exact: true })
      .click();
    await expect(issue.getByRole("alert")).toContainText(
      "physically handed over",
    );
    assert.equal(commands.length, 0);
    await shot("O41-no-material-confirm-blocked");
    await page.setViewportSize({ width: 320, height: 600 });
    await shot("O41-320-short");
    await page.setViewportSize({ width: 390, height: 844 });
    await issue
      .getByRole("button", { name: "Remove order section", exact: true })
      .click();
    for (const mode of ["loading", "error", "empty"]) {
      await issue.getByRole("button", { name: "Back", exact: true }).click();
      planMode = mode;
      await page
        .getByRole("button", { name: "New Job Issue", exact: true })
        .click();
      await issue.getByLabel("Find Production Order", { exact: true }).click();
      const dialog = page.getByRole("dialog", {
        name: "Find Production Order",
        exact: true,
      });
      if (mode === "loading") {
        await expect(dialog.getByRole("status")).toContainText(
          "Reading available",
        );
        await expect(dialog).not.toContainText(
          "No available Production Orders.",
        );
        await shot("O41-plans-loading");
        await expect(
          dialog.getByRole("button", { name: /Aditi.*PRD-310/ }),
        ).toBeVisible();
      } else if (mode === "error") {
        await expect(dialog.getByRole("alert")).toContainText(
          "Fictional PRD read interrupted",
        );
        await expect(dialog).not.toContainText(
          "No available Production Orders.",
        );
        await shot("O41-plans-error");
        planMode = "ready";
        await dialog
          .getByRole("button", { name: "Retry Production Orders", exact: true })
          .click();
        await expect(
          dialog.getByRole("button", { name: /Aditi.*PRD-310/ }),
        ).toBeVisible();
      } else {
        await expect(dialog).toContainText("No available Production Orders.");
        await shot("O41-plans-empty");
      }
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
    }
    assert.deepEqual(errors, []);
    const unexpected = consoleErrors.filter(
      (value) => !value.includes("503 (Service Unavailable)"),
    );
    assert.deepEqual(unexpected, []);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          source:
            "Actual operational routes, fictional HTTP, not DB persistence",
          captures,
          historyReads,
          commands: commands.length,
          pageErrors: errors,
          unexpectedConsole: unexpected,
          unresolved: [
            "Native linked Edit has no approved target/fields or safe linked revision command; original remains readonly",
            "F33 no-job View Job Issue CTA cannot point to a nonexistent record; Create used only after verified empty history",
          ],
        },
        null,
        2,
      ),
    );
    console.log(
      `PASS plan record/issue ${captures.length} captures; actual source/evidence/worker/date/plan navigation, verified history, no invented JI or stock movement.`,
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
