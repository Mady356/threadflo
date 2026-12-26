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
    // What was given out is a different item from what the order plans to make.
    input.productId = fixture.id(900 + index * 10 + i);
  });
  job.orderGroups[0].snapshot.items = job.inputs.map((input, i) => ({
    id: input.orderItemId,
    productId: fixture.products[i % fixture.products.length].id,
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
                input.loss += row.lost || 0;
              });
              job.revision++;
              job.status = job.inputs.every(
                (input) => input.quantity === input.used + input.unused + input.loss,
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
      await page.getByRole("button", { name: /^Receive from / }).first().waitFor();
      const screenshot = async (label) => {
        const title = label === "recorded" ? "Job receipt" : "Job Receive";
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
    const openFirst = page => page.getByRole("button", { name: /^Receive from / }).first().click();
    const confirm = page => page.getByRole("button", { name: "Confirm Job Receive", exact: true }).click();
    const summary = page => page.locator(".production-footer-summary");
    const recorded = async page => {
      const slip = page.getByRole("dialog", { name: "Job receipt", exact: true });
      await expect(slip).toBeVisible();
      return slip;
    };
    const back = (page, name) => page.getByRole("spinbutton", { name: `${name} came back`, exact: true });
    const used = (page, name) => page.getByRole("spinbutton", { name: `${name} used`, exact: true });
    const received = (page, name) => page.getByRole("spinbutton", { name: `${name} received quantity`, exact: true });
    await scenario("material-only", async ({ page, requests, screenshot }) => {
      await openFirst(page);
      await expect(received(page, "Embroidered kurta")).toHaveValue("6");
      await back(page, "Cotton kurta").fill("6");
      await back(page, "Red dupatta").fill("4");
      await expect(received(page, "Embroidered kurta")).toHaveValue("0");
      await expect(used(page, "Cotton kurta")).toHaveValue("0");
      await expect(summary(page)).toHaveText("0 finished · 10 pcs came back · job complete");
      await screenshot("edit");
      await confirm(page);
      await expect(page.locator('.production-error[role="alert"]')).toContainText("acknowledgement lost");
      await expect(page.getByRole("button", { name: "Save draft", exact: true })).toHaveCount(0);
      await expect(back(page, "Cotton kurta")).toBeDisabled();
      await page.reload();
      const check = page.getByRole("button", { name: "Check this receipt", exact: true });
      await expect(check).toBeVisible();
      await expect(back(page, "Cotton kurta")).toHaveValue("6");
      await check.click();
      const slip = await recorded(page);
      await expect(slip.locator(".production-record-status")).toHaveText("Nothing finished · job complete");
      await expect(slip.getByRole("button", { name: /Print labels/ })).toHaveCount(0);
      assert.equal(requests.length, 2);
      assert.equal(requests[0].commands[0].payload.outputs.length, 0);
      assert.equal(requests[0].commands[0].payload.materials[0].used, 0);
      await screenshot("recorded");
      await page.getByRole("button", { name: "Done", exact: true }).click();
      await expect(page.getByRole("button", { name: "New Job Issue", exact: true })).toBeVisible();
    }, { unknown: true });
    for (const partial of [false, true]) await scenario(partial ? "partial-output" : "finished-output", async ({ page, requests, screenshot }) => {
      await openFirst(page);
      if (partial) {
        await received(page, "Embroidered kurta").fill("3");
        await received(page, "Tasselled dupatta").fill("2");
      }
      // Used material follows what was received; staff do not type it twice.
      await expect(used(page, "Cotton kurta")).toHaveValue(partial ? "3" : "6");
      await expect(used(page, "Red dupatta")).toHaveValue(partial ? "2" : "4");
      await expect(summary(page)).toHaveText(partial ? "5 of 10 pcs received · 5 still with karigar" : "10 of 10 pcs received · job complete");
      await screenshot("edit");
      await confirm(page);
      const slip = await recorded(page);
      assert.equal(requests.length, 1);
      assert.equal(requests[0].commands[0].payload.outputs[0].orderItemId, jobs[0].inputs[0].orderItemId);
      assert.deepEqual(requests[0].commands[0].payload.outputs.map(row => row.quantity), partial ? [3, 2] : [6, 4]);
      await expect(slip.locator(".production-record-status")).toHaveText(partial ? "5 pcs still with karigar" : "Job complete");
      await expect(slip.getByRole("button", { name: /Print labels/ })).toContainText(partial ? "5 new pieces" : "10 new pieces");
      await screenshot("recorded");
      await slip.getByRole("button", { name: /Print labels/ }).click();
      await expect(page.getByRole("dialog", { name: "Print labels", exact: true }).getByRole("checkbox")).toHaveCount(partial ? 5 : 10);
      await page.keyboard.press("Escape");
      await slip.getByRole("button", { name: /Karigar’s rate/ }).click();
      await expect(page.getByRole("dialog", { name: "Karigar’s rate", exact: true })).toBeVisible();
    });
    await scenario("spoiled-piece-and-rate", async ({ page, requests, screenshot }) => {
      await openFirst(page);
      await page.getByRole("button", { name: "+ Record lost or spoiled", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: "Lost or spoiled", exact: true });
      await sheet.getByLabel("Lost or spoiled quantity").fill("7");
      await expect(sheet.getByRole("button", { name: /^Record 7/ })).toBeDisabled();
      await sheet.getByLabel("Lost or spoiled quantity").fill("1");
      await sheet.getByRole("button", { name: "Record 1 pc", exact: true }).click();
      await expect(received(page, "Embroidered kurta")).toHaveValue("5");
      await expect(used(page, "Cotton kurta")).toHaveValue("5");
      await expect(summary(page)).toHaveText("9 of 10 pcs received · 1 spoiled · complete");
      await page.getByRole("button", { name: /Karigar’s rate/ }).click();
      const rate = page.getByRole("dialog", { name: "Karigar’s rate", exact: true });
      await rate.getByLabel("Karigar’s rate in rupees").fill("180");
      await expect(rate).toContainText("₹1,620");
      await rate.getByRole("button", { name: "Save rate", exact: true }).click();
      await screenshot("edit");
      await confirm(page);
      const slip = await recorded(page), payload = requests[0].commands[0].payload;
      assert.deepEqual([payload.materials[0].lost, payload.materials[0].lossReason, payload.materials[0].used], [1, "Spoiled in work", 5]);
      assert.deepEqual(payload.quote, { rate: 180, basis: "accepted" });
      await expect(slip.locator(".production-record-status")).toHaveText("Job complete · 1 pc spoiled");
      await screenshot("recorded");
    });
    await scenario("two-locations", async ({ page, requests, screenshot }) => {
      await openFirst(page);
      const output = page.locator(".purchase-receipt-card").filter({ has: received(page, "Embroidered kurta") });
      await output.getByRole("button", { name: "Add location", exact: true }).click();
      await output.getByLabel("Embroidered kurta received at location 1", { exact: true }).fill("4");
      await output.getByLabel("Embroidered kurta received at location 2", { exact: true }).fill("1");
      await confirm(page);
      await expect(page.locator('.production-error[role="alert"]')).toContainText("Location quantities must equal");
      assert.equal(requests.length, 0);
      await output.getByLabel("Embroidered kurta received at location 2", { exact: true }).fill("2");
      await screenshot("edit");
      await confirm(page);
      const slip = await recorded(page);
      await expect(slip.locator(".tf-review-value").filter({ hasText: locations[1].name })).toHaveText("Embroidered kurta2 pcs · " + locations[1].name);
      assert.deepEqual(requests[0].commands[0].payload.outputs[0].allocations.map(a => [a.location, a.quantity]), [[fixture.locations[0].id, 4], [fixture.locations[1].id, 2]]);
      await screenshot("recorded");
    });
    const unnamed = structuredClone(defaultJobs);
    delete unnamed[0].orderGroups[0].snapshot.items[0].productId;
    await scenario("choose-item", async ({ page, requests }) => {
      await openFirst(page);
      await confirm(page);
      await expect(page.locator('.production-error[role="alert"]')).toContainText("Choose the item for Embroidered kurta");
      assert.equal(requests.length, 0);
      await page.getByRole("button", { name: "+ Choose item", exact: true }).click();
      const picker = page.getByRole("dialog", { name: "Choose item", exact: true });
      await picker.locator(".pr-output-variant-picker .retail-row").first().click();
      await picker.getByRole("button", { name: "Use this item", exact: true }).click();
      await confirm(page);
      await recorded(page);
      assert.equal(requests[0].commands[0].payload.outputs[0].productId, fixture.products[0].id);
    }, { jobs: unnamed });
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
      // The pieces from the declined change are already chosen; each stays selectable by its barcode.
      await expect(editor.getByRole("button",{pressed:true})).toHaveCount(2);
      await editor.getByRole("button", {name:new RegExp(pieces[0].barcode)}).click();
      await expect(summary(page)).toHaveText("1 pc coming back · 9 still with karigar");
      await editor.getByRole("button", {name:new RegExp(pieces[0].barcode)}).click();
      await expect(summary(page)).toHaveText("2 pcs coming back · 8 still with karigar");
      await screenshot("edit");
      assert.equal(requests.length,0);
      await confirm(page);
      const saved = page.getByRole("dialog",{name:"Job receipt",exact:true});
      for (const piece of pieces) await expect(saved.getByText(piece.barcode,{exact:true})).toBeVisible();
      await expect(saved.locator(".production-record-status")).toHaveText("8 pcs still with karigar");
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
          const action = page.getByRole("button",{name:`Continue with ${count} ${count === 1 ? "job" : "jobs"}`,exact:true});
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
            name: "Continue with 2 jobs",
            exact: true,
          })
          .click();
        const materials = page.locator(".production-material-details");
        await expect(materials).toHaveCount(2);
        for (const section of await materials.all()) await section.locator("summary").click();
        await back(page, "Cotton kurta").fill("2");
        await expect(received(page, "Embroidered kurta")).toHaveValue("4");
        await back(page, "Cotton lining").fill("3");
        await expect(used(page, "Cotton lining")).toHaveValue("17");
        await screenshot("edit");
        await confirm(page);
        await recorded(page);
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
