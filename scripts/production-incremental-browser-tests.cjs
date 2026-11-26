/** Actual operational routes/components at 390x844. Fictional HTTP fixtures:
 * these checks are not a connected browser -> hosted/local database acceptance. */
const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const {createHash}=require('node:crypto');
const { mkdirSync, writeFileSync } = require("node:fs");
const fixture = require("./fixtures/design-fidelity.cjs");
const { reviewedOutputIdentities } = require("tsx/cjs/api").require(
  "../lib/server/production-output-identities.ts",
  __filename,
);
const base = process.env.PRODUCTION_TEST_BASE || "http://localhost:3197";
const out =
  process.env.PRODUCTION_TEST_OUT ||
  "/private/tmp/threadflo-production-figma.CWZuTQ/.threadflo-local/browser";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
mkdirSync(out, { recursive: true });
const jobs = structuredClone(fixture.jobs);
jobs.forEach((job, index) => {
  job.receiptWorkflowVersion = 2;
  job.receiptReconciliation = "incremental";
  job.name = index ? "Cotton lining" : "Festive embroidery";
  job.rate = {
    status: "to_agree",
    rate: null,
    basis: "accepted",
    due: "approval",
    approved: 0,
    version: 1,
  };
  job.inputs.forEach((input, i) => {
    if (!index && !i) input.name = "Cotton kurta";
    input.orderItemId = fixture.id(300 + index * 10 + i);
  });
  job.orderGroups[0].snapshot.items = job.inputs.map((input) => ({
    id: input.orderItemId,
    description: input.name,
    quantity: input.quantity,
    unit: input.unit,
    instructions: {
      text: "Original specification",
      version: 1,
      attachmentIds: [],
    },
  }));
});
(async () => {
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  });
  const report = [];
  try {
    async function scenario(name, run, { unknown = false } = {}) {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        reducedMotion: "reduce",
      });
      const errors = [],
        requests = [];
      let original, ack;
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
      await page.clock.setFixedTime(new Date("2026-11-18T18:00:00Z"));
      page.on("pageerror", (error) => errors.push(error.message));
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
      await page.route("**/api/production/home?**", (route) =>
        route.fulfill({ json: { ...fixture.production, jobs } }),
      );
      await page.route("**/api/production/jobs/**", (route) => {
        const id = new URL(route.request().url()).pathname.split("/").at(-1);
        return route.fulfill({
          json: {
            ...fixture.production,
            jobs,
            job: jobs.find((job) => job.id === id),
          },
        });
      });
      await page.route("**/api/production/products/search?**", (route) =>
        route.fulfill({ json: { products: fixture.products, next: null } }),
      );
      await page.route("**/api/production/receive-batch", (route) => {
        const body = route.request().postDataJSON();
        requests.push(body);
        if (original)
          assert.deepEqual(
            body,
            original,
            "Unknown outcome retries the byte-equivalent original operation",
          );
        else {
          original = body;
          ack = {
            requestHash:createHash('sha256').update(JSON.stringify(body)).digest('hex'),
            version: 1,
            entity: body.entity,
            operation: body.operation,
            results: body.commands.map((command, index) => {
              const job = structuredClone(
                jobs.find((job) => job.id === command.id),
              );
              command.payload.materials.forEach((row) => {
                const input = job.inputs.find(
                  (input) => input.id === row.inputId,
                );
                input.used += row.used;
                input.unused += row.unused;
              });
              job.revision++;
              job.status = job.inputs.every(
                (input) => input.quantity === input.used + input.unused,
              )
                ? "completed"
                : "active";
              return {
                operationId: command.operationId,
                job,
                recordedAt: "2026-11-18T18:00:00Z",
                receipt: {
                  id: fixture.id(600 + index),
                  reference: `JR-${601 + index}`,
                  jobId: job.id,
                  date: "2026-11-18",
                },
                event: { payload: { received: command.payload.outputs } },
              };
            }),
          };
          if (unknown)
            return route.fulfill({
              status: 503,
              json: {
                error: "Fixture: acknowledgement lost. Retry original request.",
              },
            });
        }
        return route.fulfill({ json: ack });
      });
      await page.route("**/api/production/receive-batch/prepare", (route) => {
        const body = route.request().postDataJSON();
        return route.fulfill({
          json: {
            ...body,
            version: 1,
            commands: body.commands.map((command) => ({
              ...command,
              payload: {
                ...command.payload,
                identityReview: reviewedOutputIdentities(
                  {
                    business: "fictional-business",
                    group: "fictional-group",
                    entity: fixture.entity,
                  },
                  command,
                ),
              },
            })),
          },
        });
      });
      await page.goto(`${base}/production?entity=${fixture.entity}`);
      await page
        .getByRole("button", { name: "Receive", exact: true })
        .first()
        .waitFor();
      const screenshot = async (label) => {
        await page.locator(".production-task-content").evaluate((element) => {
          element.scrollTop = 0;
          document.activeElement?.blur();
        });
        await page.screenshot({ path: `${out}/${name}-${label}.png` });
      };
      await run({ page, requests, screenshot });
      assert.deepEqual(errors, [], "No browser render exceptions");
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
        "No horizontal overflow",
      );
      report.push({
        scenario: name,
        status: "passed",
        requests: requests.length,
        viewport: "390x844",
        mockedHTTP: true,
      });
      await context.close();
    }
    await scenario(
      "material-only",
      async ({ page, requests, screenshot }) => {
        await page
          .getByRole("button", { name: "Receive", exact: true })
          .first()
          .click();
        await expect(
          page.getByRole("heading", { name: "Job Receive", exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Review Job Receive", exact: true }),
        ).toBeDisabled();
        await page
          .getByRole("spinbutton", {
            name: "Cotton kurta came back",
            exact: true,
          })
          .fill("6");
        await page
          .getByRole("spinbutton", {
            name: "Red dupatta came back",
            exact: true,
          })
          .fill("4");
        await screenshot("edit");
        await page
          .getByRole("button", { name: "Review Job Receive", exact: true })
          .click();
        await expect(
          page.getByText("0 finished · 10 pcs returned", { exact: true }),
        ).toBeVisible();
        await screenshot("review");
        await page
          .getByRole("button", { name: "Confirm Job Receive", exact: true })
          .click();
        await expect(
          page.locator('.production-error[role="alert"]'),
        ).toContainText("acknowledgement lost");
        await expect(
          page.getByRole("button", { name: "Back", exact: true }),
        ).toBeDisabled();
        await page.reload();
        await expect(
          page.getByRole("button", {
            name: "Retry original confirmation",
            exact: true,
          }),
        ).toBeVisible();
        await page
          .getByRole("button", {
            name: "Retry original confirmation",
            exact: true,
          })
          .click();
        await expect(
          page.getByRole("heading", { name: "Receipt recorded", exact: true }),
        ).toBeVisible();
        assert.equal(requests.length, 2);
        assert.equal(requests[0].commands[0].payload.outputs.length, 0);
        assert.equal(requests[0].commands[0].payload.materials[0].used, 0);
        await screenshot("recorded");
        await page
          .getByRole("button", { name: "Back to Jobs", exact: true })
          .click();
        await expect(
          page.getByRole("button", { name: "New Job Issue", exact: true }),
        ).toBeVisible();
      },
      { unknown: true },
    );
    await scenario(
      "partial-material",
      async ({ page, requests, screenshot }) => {
        await page
          .getByRole("button", { name: "Receive", exact: true })
          .first()
          .click();
        await page
          .getByRole("spinbutton", {
            name: "Cotton kurta came back",
            exact: true,
          })
          .fill("2");
        await page
          .getByRole("button", { name: "Review Job Receive", exact: true })
          .click();
        await expect(
          page.getByText("Back 2 · Worker 4", { exact: true }),
        ).toBeVisible();
        await screenshot("review");
        await page.getByRole("button", { name: "Back", exact: true }).click();
        await expect(
          page.getByRole("spinbutton", {
            name: "Cotton kurta came back",
            exact: true,
          }),
        ).toHaveValue("2");
        await page
          .getByRole("button", { name: "Review Job Receive", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Confirm Job Receive", exact: true })
          .click();
        await expect(
          page.getByRole("heading", { name: "Receipt recorded", exact: true }),
        ).toBeVisible();
        assert.equal(requests[0].commands[0].payload.materials[1].used, 0);
        await screenshot("recorded");
      },
    );
    await scenario(
      "finished-output",
      async ({ page, requests, screenshot }) => {
        await page
          .getByRole("button", { name: "Receive", exact: true })
          .first()
          .click();
        await page
          .getByRole("button", { name: "Add finished item", exact: true })
          .click();
        const sheet = page.getByRole("dialog", {
          name: "Add finished item",
          exact: true,
        });
        await sheet
          .getByRole("combobox", { name: "Original planned item" })
          .selectOption(
            `${jobs[0].orderGroups[0].id}:${jobs[0].inputs[0].orderItemId}`,
          );
        await sheet
          .locator(".pr-output-variant-picker .retail-row")
          .first()
          .click();
        await sheet
          .getByRole("button", { name: "Add finished item", exact: true })
          .click();
        await page
          .getByRole("spinbutton", { name: "Cotton kurta used", exact: true })
          .fill("6");
        await page
          .getByRole("spinbutton", {
            name: "Red dupatta came back",
            exact: true,
          })
          .fill("4");
        await page
          .getByRole("button", { name: "Review Job Receive", exact: true })
          .click();
        await screenshot("review");
        await page
          .getByRole("button", { name: "Confirm Job Receive", exact: true })
          .click();
        await expect(
          page.getByRole("heading", { name: "Receipt recorded", exact: true }),
        ).toBeVisible();
        assert.equal(
          requests[0].commands[0].payload.outputs[0].orderItemId,
          jobs[0].inputs[0].orderItemId,
        );
        assert.equal(requests[0].commands[0].payload.outputs[0].quantity, 1);
        await screenshot("recorded");
      },
    );
    await scenario(
      "multiple-issues",
      async ({ page, requests, screenshot }) => {
        await page
          .getByRole("button", { name: "Job Receive", exact: true })
          .click();
        await page.getByRole("checkbox").nth(0).click();
        await page.getByRole("checkbox").nth(1).click();
        await page
          .getByRole("button", {
            name: "Continue Job Receive (2)",
            exact: true,
          })
          .click();
        await page
          .getByRole("spinbutton", {
            name: "Cotton kurta came back",
            exact: true,
          })
          .fill("2");
        await page
          .getByRole("spinbutton", {
            name: "Cotton lining came back",
            exact: true,
          })
          .fill("3");
        await screenshot("edit");
        await page
          .getByRole("button", { name: "Review Job Receive", exact: true })
          .click();
        await screenshot("review");
        await page
          .getByRole("button", { name: "Confirm Job Receive", exact: true })
          .click();
        await expect(
          page.getByRole("heading", { name: "Receipt recorded", exact: true }),
        ).toBeVisible();
        assert.equal(requests[0].commands.length, 2);
        assert.equal(requests[0].commands[0].payload.materials[0].unused, 2);
        assert.equal(requests[0].commands[1].payload.materials[0].unused, 3);
        await screenshot("recorded");
      },
    );
    writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
    console.log(
      JSON.stringify(
        { status: "passed", scenarios: report, output: out },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
