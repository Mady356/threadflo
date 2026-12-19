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
const locations = fixture.locations.map((location, i) => i === 1 ? { ...location, name: "Showroom" } : location);
const defaultJobs = structuredClone(fixture.jobs);
defaultJobs.forEach((job, index) => {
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
  job.orderGroups[0].snapshot.items = job.inputs.map((input, i) => ({
    id: input.orderItemId,
    description: index ? input.name : ["Embroidered kurta", "Tasselled dupatta"][i] || input.name,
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
    async function scenario(name, run, { unknown = false, jobs = defaultJobs } = {}) {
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
        { store: { ...fixture.initialStore, locations } },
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
            locations,
            activeEntityId: fixture.entity,
          },
        }),
      );
      await page.route("**/api/production/home?**", (route) =>
        route.fulfill({ json: { ...fixture.production, locations, jobs } }),
      );
      await page.route("**/api/production/jobs/**", (route) => {
        const id = new URL(route.request().url()).pathname.split("/").at(-1);
        return route.fulfill({
          json: {
            ...fixture.production,
            locations,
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
        const title = label === "review" ? "Review Job Receive" : label === "recorded" ? "Job receipt" : "Job Receive";
        await expect(page.getByRole("dialog",{name:title,exact:true})).toBeVisible();
        await page.locator(".production-task-content").evaluate((element) => {
          element.scrollTop = 0;
          document.activeElement?.blur();
        });
        const file = `${out}/${name}-${label}.png`;
        await page.screenshot({path:file});
        const {pathname, search} = new URL(page.url());
        writeFileSync(file + ".json", JSON.stringify({route:pathname + search}));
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
    const jobs = defaultJobs;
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
          page.getByText("0 finished · 10 source pieces returned", { exact: true }),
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
          page.getByRole("heading", { name: "Job receipt", exact: true }),
        ).toBeVisible();
        assert.equal(requests.length, 2);
        assert.equal(requests[0].commands[0].payload.outputs.length, 0);
        assert.equal(requests[0].commands[0].payload.materials[0].used, 0);
        await screenshot("recorded");
        await page
          .getByRole("button", { name: "Done", exact: true })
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
          page.locator(".receipt-review-line").filter({hasText:"Cotton kurta"}).filter({hasText:"2 pcs · Main Godown"}),
        ).toBeVisible();
        await page.getByText("Remaining materials", {exact:true}).click();
        await expect(page.locator("details .receipt-review-line").filter({hasText:"Cotton kurta"})).toContainText("4 pcs");
        await page.getByText("Remaining materials", {exact:true}).click();
        await screenshot("review");
        await page.getByRole("button", { name: "Back to receipt", exact: true }).click();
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
          page.getByRole("heading", { name: "Job receipt", exact: true }),
        ).toBeVisible();
        assert.equal(requests[0].commands[0].payload.materials[1].used, 0);
        await screenshot("recorded");
      },
    );
    async function addOutput(page, jobIndex, inputIndex, quantity) {
      const job = jobs[jobIndex], source = job.inputs[inputIndex];
      const section = page.locator(".production-receive-section").nth(jobIndex);
      await section.getByRole("button", { name: "Add finished item", exact: true }).click();
      const picker = page.getByRole("dialog", { name: "Add finished item", exact: true });
      await picker.getByLabel("Original planned item").selectOption(job.orderGroups[0].id + ":" + source.orderItemId);
      await picker.locator(".pr-output-variant-picker .retail-row").nth(inputIndex).click();
      await picker.getByRole("button", { name: "Add finished item", exact: true }).click();
      const planned = job.orderGroups[0].snapshot.items.find(item => item.id === source.orderItemId);
      await section.getByLabel(planned.description + " received quantity", {exact:true}).fill(String(quantity));
    }
    for (const partial of [false, true]) await scenario(
      partial ? "partial-output" : "finished-output",
      async ({ page, requests, screenshot }) => {
        await page
          .getByRole("button", { name: "Receive", exact: true })
          .first()
          .click();
        await addOutput(page, 0, 0, partial ? 3 : 6);
        await addOutput(page, 0, 1, partial ? 2 : 4);
        await page
          .getByRole("spinbutton", { name: "Cotton kurta used", exact: true })
          .fill(partial ? "3" : "6");
        await page
          .getByRole("spinbutton", {
            name: "Red dupatta used",
            exact: true,
          })
          .fill(partial ? "2" : "4");
        await screenshot("edit");
        await page
          .getByRole("button", { name: "Review Job Receive", exact: true })
          .click();
        await screenshot("review");
        await page
          .getByRole("button", { name: "Confirm Job Receive", exact: true })
          .click();
        await expect(
          page.getByRole("heading", { name: "Job receipt", exact: true }),
        ).toBeVisible();
        assert.equal(
          requests[0].commands[0].payload.outputs[0].orderItemId,
          jobs[0].inputs[0].orderItemId,
        );
        assert.deepEqual(requests[0].commands[0].payload.outputs.map(row => row.quantity), partial ? [3, 2] : [6, 4]);
        const slip = page.getByRole("dialog", {name: "Job receipt", exact: true});
        await expect(slip.getByText(partial ? "Still with worker" : "Source materials used", {exact:true}).locator("+ dd")).toHaveText(partial ? "5 pcs" : "10 pcs");
        await expect(slip.locator(".production-receipt-status")).toHaveText(partial ? "Partial receipt · job remains active" : "Complete · 10 finished pieces");
        await screenshot("recorded");
      },
    );
    await scenario("two-locations", async ({page,requests,screenshot}) => {
      await page.getByRole("button",{name:"Receive",exact:true}).first().click();
      await addOutput(page,0,0,6);
      await addOutput(page,0,1,4);
      const output = page.locator(".production-receive-card").filter({has:page.getByLabel("Embroidered kurta received quantity")});
      await output.getByRole("button",{name:"Add location",exact:true}).click();
      await output.getByLabel("Received at location 1",{exact:true}).fill("4");
      await output.getByLabel("Received at location 2",{exact:true}).fill("2");
      for (const [name, qty] of [["Cotton kurta", "6"], ["Red dupatta", "4"]]) {
        const summary = page.locator("summary").filter({hasText:name + " · "});
        await summary.click();
        await page.getByLabel(name + " used",{exact:true}).fill(qty);
        await summary.click();
        await expect(summary).toContainText(qty + " used");
      }
      const width = await output.getByLabel("Embroidered kurta received quantity").evaluate(input =>
        input.closest("label").getBoundingClientRect().width / input.closest("article").getBoundingClientRect().width);
      assert.ok(width > 0.9, "The split-location received quantity spans the output row");
      await screenshot("edit");
      await page.getByRole("button",{name:"Review Job Receive",exact:true}).click();
      const review = page.getByRole("dialog", { name: "Review Job Receive" });
      await expect(review.getByRole("heading", {name: "Embroidered kurta · 6 pcs"})).toBeVisible();
      await expect(review.getByRole("heading", {name: "Tasselled dupatta · 4 pcs"})).toBeVisible();
      await expect(review.locator(".tf-review-value").filter({hasText: locations[1].name})).toHaveText(locations[1].name + "2 pcs");
      await screenshot("review");
      await page.getByRole("button",{name:"Confirm Job Receive",exact:true}).click();
      await expect(page.getByRole("heading",{name:"Job receipt",exact:true})).toBeVisible();
      assert.deepEqual(requests[0].commands[0].payload.outputs[0].allocations.map(a=>[a.location,a.quantity]),
        [[fixture.locations[0].id,4],[fixture.locations[1].id,2]]);
      await screenshot("recorded");
    });
    // Two affected physical pieces share a product and order item but retain distinct stock IDs.
    const declinedJob = structuredClone(defaultJobs[0]);
    const originalInput = declinedJob.inputs[0];
    declinedJob.inputs = [0, 1, 2].map(index => ({
      ...originalInput, id: fixture.id(810 + index), stockId: fixture.id(820 + index),
      quantity: index === 2 ? 8 : 1,
    }));
    const changeId = fixture.id(830);
    const orderId = declinedJob.orderGroups[0].orderId;
    const pieces = declinedJob.inputs.slice(0, 2).map((input, index) => ({
      stockId: input.stockId, itemId: input.orderItemId, barcode: `CK-00018${4 + index}`,
      code: input.code, changeBlocked: "return_required",
    }));
    await scenario("declined-pieces", async ({page, requests, screenshot}) => {
      await page.route("**/api/production/orders/amendments?**", route => route.fulfill({json:{
        version: 1, order: {id: orderId, entity: fixture.entity},
        issues: [{id: declinedJob.id, status:"active", pieces}],
        requests: [{id: changeId, jobId:declinedJob.id, orderId, pieces, response:{accepted:false}}],
      }}));
      await page.goto(base + "/production/job-receive?" + new URLSearchParams({
        entity:fixture.entity, job:declinedJob.id, order:orderId, change:changeId,
      }));
      const editor = page.getByRole("dialog", {name:"Job Receive",exact:true});
      await expect(editor.locator(".declined-piece")).toHaveCount(2);
      for (const piece of pieces) await editor.getByRole("button", {name:new RegExp(piece.barcode)}).click();
      await expect(editor.getByRole("button",{pressed:true})).toHaveCount(2);
      await screenshot("edit");
      await editor.getByRole("button",{name:"Review Job Receive",exact:true}).click();
      const review = page.getByRole("dialog",{name:"Review Job Receive",exact:true});
      for (const piece of pieces) await expect(review.getByText(piece.barcode,{exact:true})).toBeVisible();
      await screenshot("review");
      assert.equal(requests.length,0);
      await review.getByRole("button",{name:"Confirm Job Receive",exact:true}).click();
      const saved = page.getByRole("dialog",{name:"Job receipt",exact:true});
      for (const piece of pieces) await expect(saved.getByText(piece.barcode,{exact:true})).toBeVisible();
      await expect(saved.getByText("8 pcs",{exact:true})).toBeVisible();
      await screenshot("recorded");
      assert.equal(requests.length,1);
      const payload=requests[0].commands[0].payload;
      assert.deepEqual(payload.outputs,[]);
      assert.deepEqual(payload.materials.filter(row=>row.unused>0).map(row=>row.inputId),declinedJob.inputs.slice(0,2).map(row=>row.id));
    }, {jobs:[declinedJob]});
    await scenario(
      "multiple-issues",
      async ({ page, requests, screenshot }) => {
        await page
          .getByRole("button", { name: "Job Receive", exact: true })
          .click();
        const choices = page.getByRole("checkbox");
        for (const [count, node] of [[0,"2940-23104"], [1,"2941-27073"], [2,"2940-23180"]]) {
          if (count) await choices.nth(count - 1).click();
          const action = page.getByRole("button",{name:`Continue with ${count} ${count === 1 ? "issue" : "issues"}`,exact:true});
          if (count) await expect(action).toBeEnabled();
          else await expect(action).toBeDisabled();
          await expect(page.getByRole("checkbox",{checked:true})).toHaveCount(count);
          await page.evaluate(async () => {
            await document.fonts.ready;
            await Promise.all([...document.images].map(img => img.decode().catch(() => {})));
          });
          await page.screenshot({path:`${out}/${node}.png`});
          const {pathname, search} = new URL(page.url());
          writeFileSync(`${out}/${node}.png.json`, JSON.stringify({route:pathname + search}));
        }
        await page
          .getByRole("button", {
            name: "Continue with 2 issues",
            exact: true,
          })
          .click();
        const sourceSections = page.locator(".production-receive-section details").filter({has:page.locator("summary", {hasText:"Source materials used"})});
        await expect(sourceSections).toHaveCount(2);
        for (const section of await sourceSections.all()) await section.locator("summary").click();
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
        await addOutput(page, 0, 0, 4);
        await page.getByLabel("Cotton kurta used", {exact:true}).fill("4");
        await addOutput(page, 1, 0, 3);
        await page.getByLabel("Cotton lining used", {exact:true}).fill("17");
        for (const section of await sourceSections.all()) await section.locator("summary").click();
        await expect(sourceSections.first().locator("summary")).toContainText("4 pcs");
        await expect(sourceSections.nth(1).locator("summary")).toContainText("17 m");
        await screenshot("edit");
        await page
          .getByRole("button", { name: "Review Job Receive", exact: true })
          .click();
        await screenshot("review");
        await page
          .getByRole("button", { name: "Confirm Job Receive", exact: true })
          .click();
        await expect(
          page.getByRole("heading", { name: "Job receipt", exact: true }),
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
