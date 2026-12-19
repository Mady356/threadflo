/* Operational Production route, fictional intercepted HTTP. Native migration
 * and actual-HTTP tests separately prove authorization and transaction rules. */
const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict"),
  fs = require("node:fs");
const fixture = require("./fixtures/design-fidelity.cjs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = process.env.DESIGN_TEST_OUT || "/private/tmp/threadflo-sales-v2-qa/linked-planning";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
fs.mkdirSync(out, { recursive: true });
const source = (quantity, index = 0) => ({
  id: fixture.id(1900 + index * 10),
  sourceKind: "order",
  reference: `SO-${2048 + index}`,
  revision: 1,
  customer: index ? "Priya" : "Aditi Sharma",
  neededBy: "2026-11-28",
  lines: [
    {
      id: fixture.id(1901 + index * 10),
      kind: "custom",
      fulfilment: "Make",
      name: "Custom lehenga",
      code: "REF-LH12",
      colour: "Maroon",
      size: "",
      quantity,
      unit: "pcs",
      estimatedRate: 1050,
      instructions: "Identical approved stitching specifications",
      instructionVersion: 1,
      referenceAssets: [],
      attachments: [],
      invoiced: 0,
      cancelled: 0,
    },
  ],
});
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
  });
  const captures = [],
    errors = [],
    consoleErrors = [],
    writes = [];
  try {
    async function setup(pending) {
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
        { store: fixture.initialStore },
      );
      const state = {
        workers: "ok",
        lost: false,
        denied: false,
        saved: null,
        request: null,
        mediaMode: "ready",
        mediaUploads: [],
        storedUploads: new Set(),
        loseUpload: false,
        denyUpload: false,
        delayUpload: false,
      };
      const page = await context.newPage();
      page.setDefaultTimeout(30000);
      page.setDefaultNavigationTimeout(120000);
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (m) => {
        if (["error", "warning"].includes(m.type()))
          consoleErrors.push(m.text());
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
              business: fixture.initialStore.businessGroup,
              entities: fixture.initialStore.companyEntities,
              locations: fixture.locations,
              activeEntityId: fixture.entity,
            },
          });
        if (url.pathname === "/api/production/home")
          return route.fulfill({ json: fixture.production });
        if (url.pathname === "/api/production/workers/search") {
          if (state.workers === "loading")
            await new Promise((r) => setTimeout(r, 1200));
          if (state.workers === "error")
            return route.fulfill({
              status: 503,
              json: { error: "Worker directory unavailable" },
            });
          if (state.workers === "malformed")
            return route.fulfill({ json: { workers: [null], next: null } });
          return route.fulfill({
            json: {
              workers:
                state.workers === "empty"
                  ? []
                  : [
                      {
                        id: fixture.id(1990),
                        name: "Actual chosen worker",
                        party_type: "tailor",
                        metadata: {},
                      },
                    ],
              next: null,
            },
          });
        }
        if (url.pathname === "/api/production/orders") {
          if (req.method() === "GET")
            return route.fulfill({
              json: { orders: state.saved ? [state.saved] : [], pending },
            });
          const body = req.postDataJSON();
          writes.push(body);
          if (state.request)
            assert.deepEqual(
              body,
              state.request,
              "Ambiguous original intent must survive later403/reload unchanged",
            );
          else state.request = body;
          if (state.denied)
            return route.fulfill({
              status: 403,
              json: {
                error: "Role changed; original request remains retained",
              },
            });
          state.saved ||= {
            id: fixture.id(1980),
            entity: fixture.entity,
            reference: "PRD-103",
            name: body.name,
            workType: body.workType,
            due: body.due,
            status: "planned",
            revision: 1,
            planningVersion: 2,
            ...(body.preferredWorkerId
              ? {
                  preferredWorkerId: body.preferredWorkerId,
                  preferredWorker: {
                    id: body.preferredWorkerId,
                    name: "Actual chosen worker",
                  },
                }
              : {}),
            sourceAllocations: body.planLines.map((r, index) => ({
              orderId: r.orderId,
              lineId: r.lineId,
              revision: r.revision,
              itemId: fixture.id(1981 + index),
              quantity: r.quantity,
              reference: pending.find((o) => o.id === r.orderId).reference,
              customer: {
                id: fixture.id(1960 + index),
                name: pending.find((o) => o.id === r.orderId).customer,
              },
            })),
            items: body.planLines.map((r, index) => {
              const line = pending
                .find((o) => o.id === r.orderId)
                .lines.find((l) => l.id === r.lineId);
              return {
                id: fixture.id(1981 + index),
                description: r.description || line.name,
                quantity: r.quantity,
                unit: line.unit,
                instructions: {
                  text: r.instructions ?? line.instructions,
                  version: 1,
                  attachmentIds: [],
                  sourceSnapshot: line,
                  sourceLineId: r.lineId,
                  sourceRevision: 1,
                  ...(r.executionAttachments
                    ? { executionAttachments: r.executionAttachments }
                    : {}),
                },
              };
            }),
          };
          if (state.lost) {
            state.lost = false;
            return route.abort("failed");
          }
          return route.fulfill({ json: { order: state.saved } });
        }
        if (url.pathname === "/api/sales/order-attachments") {
          if (req.method() === "GET")
            return route.fulfill({
              status: state.mediaMode === "error" ? 503 : 200,
              json:
                state.mediaMode === "error"
                  ? { error: "Fictional private storage unavailable" }
                  : { version: 1, executionAttachmentVersion: 1 },
            });
          if (req.method() === "PUT") {
            if (state.delayUpload) {
              state.delayUpload = false;
              await new Promise((resolve) => setTimeout(resolve, 1200));
            }
            state.storedUploads.add(url.searchParams.get("asset"));
            if (state.loseUpload) {
              state.loseUpload = false;
              state.denyUpload = true;
              return route.abort("failed");
            }
            return route.fulfill({ json: { status: "stored" } });
          }
          const b = req.postDataJSON();
          state.mediaUploads.push(b);
          assert.equal(b.productionDemand, true);
          assert.equal(b.revision, 1);
          assert(
            pending.some(
              (o) => o.id === b.order && o.lines.some((l) => l.id === b.line),
            ),
          );
          if (state.denyUpload)
            return route.fulfill({
              status: 403,
              json: {
                error: "Fictional upload scope denied; original retained",
              },
            });
          return route.fulfill({
            json: state.storedUploads.has(b.id)
              ? { id: b.id, status: "stored" }
              : {
                  id: b.id,
                  status: "uploading",
                  localUploadUrl: `/api/sales/order-attachments?asset=${b.id}`,
                },
          });
        }
        return route.fulfill({ json: {} });
      });
      return { context, page, state };
    }
    async function shot(page, name) {
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
        return document.fonts.ready;
      });
      await page
        .locator(".demand-planning img")
        .evaluateAll((images) =>
          Promise.all(images.map((image) => image.decode())),
        );
      assert(
        await page
          .locator(".demand-planning img")
          .evaluateAll((images) =>
            images.every((image) => image.complete && image.naturalWidth > 0),
          ),
        "All actual UI icons must decode before a visual capture",
      );
      await page.screenshot({
        path: `${out}/${name}.png`,
        animations: "disabled",
      });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      captures.push(name);
    }
    const one = source(1),
      { context, page, state } = await setup([one]);
    await page.goto(`${base}/production?section=orders&sourceOrder=${one.id}`);
    const task = page.locator(".demand-planning");
    await expect(
      task.getByRole("heading", { name: "New production", exact: true }),
    ).toBeVisible();
    await expect(
      task.getByText("FROM SALES ORDER", { exact: true }),
    ).toBeVisible();
    await shot(page, "O09-unassigned");
    assert.equal(writes.length, 0);
    await task.getByRole("button", { name: "Choose ›", exact: true }).click();
    await page
      .getByRole("textbox", { name: "Work type", exact: true })
      .fill("Stitching");
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await shot(page, "O09");
    await task.getByRole("button", { name: "28 Nov ›", exact: true }).click();
    await page.locator('input[aria-label="Target date"]').fill("2026-11-30");
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await expect(
      task.getByRole("button", { name: "30 Nov ›", exact: true }),
    ).toBeVisible();
    assert.equal(writes.length, 0);
    for (const mode of ["loading", "empty", "error", "malformed"]) {
      state.workers = mode;
      await task
        .getByRole("button", { name: "Choose later ›", exact: true })
        .click();
      if (mode === "loading")
        await expect(
          page.getByText("Loading workers…", { exact: true }),
        ).toBeVisible();
      else if (mode === "empty")
        await expect(page.getByText(/No active workers found/)).toBeVisible();
      else
        await expect(
          page.locator(".demand-worker-picker [role=alert]"),
        ).toBeVisible();
      await shot(page, `supplemental-worker-${mode}`);
      await page
        .getByRole("button", { name: "Choose later", exact: true })
        .click();
    }
    state.workers = "ok";
    await task
      .getByRole("button", { name: "Choose later ›", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Actual chosen worker", exact: true })
      .click();
    await expect(
      task.getByRole("button", { name: "Actual chosen worker ›", exact: true }),
    ).toBeVisible();
    await shot(page, "supplemental-worker-chosen");
    await page.setViewportSize({ width: 320, height: 844 });
    await shot(page, "supplemental-direct-320");
    await page.setViewportSize({ width: 390, height: 600 });
    await shot(page, "supplemental-direct-short");
    await page.setViewportSize({ width: 390, height: 844 });
    state.lost = true;
    await task
      .getByRole("button", { name: "Create production order", exact: true })
      .click();
    await expect(
      task.getByText("Planning result not confirmed", { exact: true }),
    ).toBeVisible();
    assert.equal(state.request.preferredWorkerId, fixture.id(1990));
    assert.equal(state.request.due, "2026-11-30");
    state.denied = true;
    await task
      .getByRole("button", { name: "Check / retry original plan", exact: true })
      .click();
    await expect(task.getByRole("alert")).toContainText("Role changed");
    await page.reload();
    await expect(
      page.getByText("Planning result not confirmed", { exact: true }),
    ).toBeVisible();
    await shot(page, "supplemental-direct-unknown-after-403-reload");
    state.denied = false;
    await page
      .getByRole("button", { name: "Check / retry original plan", exact: true })
      .click();
    await expect(
      task.getByRole("heading", {
        name: "Production Order",
        exact: true,
      }),
    ).toBeVisible();
    await shot(page, "O43-single-created");
    await context.close();
    // The Sales entry opens a source picker when an order has multiple Make lines.
    const batchOrigin = source(2);
    batchOrigin.lines.push({...batchOrigin.lines[0], id:fixture.id(3101), name:"Unselected belt", code:"REF-BELT"});
    const grouped = await setup([batchOrigin, source(3, 1)]);
    await grouped.page.goto(`${base}/production?section=orders`);
    await grouped.page
      .getByRole("button", { name: "New Production Order", exact: true })
      .click();
    await grouped.page
      .getByRole("button", { name: /^From Sales Orders\s*Choose/ })
      .click();
    const productionSource = grouped.page.getByRole("checkbox", {name:"SO-2048 Custom lehenga", exact:true});
    await productionSource.check();
    await expect(productionSource).toBeChecked();
    await grouped.page.goto(base + "/production?section=orders&sourceOrder=" + batchOrigin.id);
    for (const n of [2048, 2049])
      await grouped.page
        .getByRole("button", {
          name: `Select SO-${n} · Custom lehenga`,
          exact: true,
        })
        .click();
    await grouped.page
      .getByRole("button", { name: "Continue with 2 lines", exact: true })
      .click();
    const g = grouped.page.locator(".demand-planning");
    await g.getByLabel("Work type", { exact: true }).fill("Stitching");
    await expect(g.locator(".demand-planned-item")).toHaveCount(1);
    await expect(
      g.getByRole("button", {
        name: "Edit source quantities for Custom lehenga",
        exact: true,
      }),
    ).toHaveText("5");
    assert.equal(
      await g
        .getByRole("button", {
          name: "Edit source quantities for Custom lehenga",
          exact: true,
        })
        .evaluate((element) => element.getBoundingClientRect().height),
      44,
      "Source quantity text keeps its native baseline inside a44px target",
    );
    await shot(grouped.page, "O27-identical-spec-aggregate");
    assert.equal(grouped.state.request, null);
    await g
      .getByRole("button", {
        name: "Edit source quantities for Custom lehenga",
        exact: true,
      })
      .click();
    await grouped.page
      .getByLabel("Make SO-2048 Custom lehenga", { exact: true })
      .fill("1");
    await grouped.page
      .getByRole("button", { name: "Done", exact: true })
      .click();
    await expect(
      g.getByRole("button", {
        name: "Edit source quantities for Custom lehenga",
        exact: true,
      }),
    ).toHaveText("4");
    await shot(grouped.page, "supplemental-aggregate-source-quantities");
    await g
      .getByRole("button", { name: "Create Production Order", exact: true })
      .click();
    await expect(
      g.getByRole("heading", { name: "Production Order", exact: true }),
    ).toBeVisible();
    assert.deepEqual(
      grouped.state.request.planLines.map((l) => l.quantity),
      [1, 3],
    );
    assert.equal(grouped.state.saved.sourceAllocations.length, 2);
    await expect(g.locator(".demand-created-item")).toHaveCount(1);
    await shot(grouped.page, "O28-aggregate-created");
    await grouped.context.close();
    const arjun = source(4),
      priya = source(3, 1);
    arjun.reference = "SO-2055";
    arjun.customer = "Arjun Textiles";
    Object.assign(arjun.lines[0], {
      name: "Embroidered kurtas",
      code: "REF-KR21",
      colour: "Ivory",
      needed: 10,
      planned: 6,
      unplanned: 4,
      instructions:
        "Follow SO reference. Ivory fabric, neck and sleeve embroidery.",
    });
    priya.reference = "SO-2060";
    priya.customer = "Priya";
    priya.neededBy = "";
    priya.lines[0].instructions = "";
    priya.lines[0].name = "Blue kurta";
    priya.lines[0].code = "REF-BL20";
    arjun.lines.push({...arjun.lines[0],id:fixture.id(3102),name:"Unselected blouse",code:"REF-BL02"});
    const partial = await setup([arjun, priya]);
    await partial.page.goto(`${base}/production?section=orders`);
    await partial.page
      .getByRole("button", { name: "New Production Order", exact: true })
      .click();
    await partial.page
      .getByRole("button", { name: /^From Sales Orders\s*Choose/ })
      .click();
    const productionLine = partial.page.getByRole("checkbox", {name:"SO-2055 Embroidered kurtas",exact:true});
    await productionLine.check();
    await expect(productionLine).toBeChecked();
    await partial.page.goto(base + "/production?section=orders&sourceOrder=" + arjun.id);
    await partial.page
      .getByRole("button", {
        name: "Select SO-2055 · Embroidered kurtas",
        exact: true,
      })
      .click();
    await shot(partial.page, "2464-15783-O39-four-unplanned-selected");
    await partial.page
      .getByRole("button", { name: "Continue with 1 line", exact: true })
      .click();
    const partialTask = partial.page.locator(".demand-planning");
    await partialTask
      .getByLabel("Work type", { exact: true })
      .fill("Embroidery");
    await expect(
      partialTask.getByLabel("Make SO-2055 Embroidered kurtas", {
        exact: true,
      }),
    ).toHaveValue("4");
    await shot(partial.page, "2464-15806-O40-four-remaining-plan");
    assert.equal(
      partial.state.request,
      null,
      "Selecting and editing remaining demand never creates a plan or JI",
    );
    partial.state.mediaMode = "error";
    await partialTask
      .getByRole("button", { name: "Add ›", exact: true })
      .click();
    let media = partial.page.getByRole("dialog", {
      name: "Instructions",
      exact: true,
    });
    await expect(media.getByRole("alert")).toContainText(
      "Fictional private storage unavailable",
    );
    await expect(
      media.getByRole("button", { name: "＋ Photo", exact: true }),
    ).toBeDisabled();
    await shot(partial.page, "O40-media-unavailable-no-upload");
    await partial.page.keyboard.press("Escape");
    partial.state.mediaMode = "ready";
    await partialTask
      .getByRole("button", { name: "Add ›", exact: true })
      .click();
    media = partial.page.getByRole("dialog", {
      name: "Instructions",
      exact: true,
    });
    await expect(
      media.getByRole("button", { name: "＋ Photo", exact: true }),
    ).toBeEnabled();
    const png = await require("sharp")({
      create: { width: 8, height: 8, channels: 3, background: "#ffffff" },
    })
      .png()
      .toBuffer();
    const originals = [
      ["Photo", "fixture-plan.png", "image/png", png],
      [
        "Voice",
        "fixture-plan.wav",
        "audio/wav",
        Buffer.from("RIFF0000WAVEfictional"),
      ],
      ["Measurements", "fixture-measure.png", "image/png", png],
      [
        "Photo",
        "fixture-plan.mp4",
        "video/mp4",
        Buffer.from("0000ftypisomfictional"),
      ],
    ];
    for (const [label, name, mimeType, buffer] of originals) {
      if (name === "fixture-plan.png") partial.state.delayUpload = true;
      const chooser = partial.page.waitForEvent("filechooser");
      await media
        .getByRole("button", { name: `＋ ${label}`, exact: true })
        .click();
      await (await chooser).setFiles({ name, mimeType, buffer });
      if (name === "fixture-plan.png") {
        await expect(
          media
            .getByRole("status")
            .filter({ hasText: "Saving exact original" }),
        ).toBeVisible();
        await expect(
          media.getByRole("button", { name: "Close", exact: true }),
        ).toBeDisabled();
        await partial.page.keyboard.press("Escape");
        await expect(media).toBeVisible();
        await expect(partialTask).toBeVisible();
        await shot(partial.page, "O40-upload-pending-escape-cannot-dismiss");
      }
      await expect(
        media.getByRole("button", { name: "Done", exact: true }),
      ).toBeEnabled();
    }
    await expect(media).toContainText("Plan execution attachments · 4 /16");
    assert.deepEqual(
      partial.state.mediaUploads
        .filter((u) => u.action === "reserve")
        .map((u) => u.kind),
      ["photo", "voice", "measurement", "video"],
    );
    await shot(partial.page, "O40-media-four-original-types");
    await media.getByRole("button", { name: "Done", exact: true }).click();
    await expect(
      partialTask.getByRole("button", { name: "4 attached ›", exact: true }),
    ).toBeVisible();
    await partial.page.reload();
    await expect(
      partialTask.getByRole("button", { name: "4 attached ›", exact: true }),
    ).toBeVisible();
    await partialTask
      .getByRole("button", { name: "4 attached ›", exact: true })
      .click();
    media = partial.page.getByRole("dialog", {
      name: "Instructions",
      exact: true,
    });
    partial.state.loseUpload = true;
    const retainedFile = {
      name: "fixture-retained.png",
      mimeType: "image/png",
      buffer: png,
    };
    const originalChooser = partial.page.waitForEvent("filechooser");
    await media.getByRole("button", { name: "＋ Photo", exact: true }).click();
    await (await originalChooser).setFiles(retainedFile);
    await expect(media.getByRole("alert")).toContainText("Failed to fetch");
    const retainedId = partial.state.mediaUploads.at(-1).id;
    await media
      .getByRole("button", { name: "Retry retained original", exact: true })
      .click();
    await expect(media.getByRole("alert")).toContainText(
      "Fictional upload scope denied",
    );
    assert.equal(partial.state.mediaUploads.at(-1).id, retainedId);
    await partial.page.reload();
    await expect(
      partialTask.getByRole("button", {
        name: "Create Production Order",
        exact: true,
      }),
    ).toBeDisabled();
    await partialTask
      .getByRole("button", {
        name: "Review retained execution attachment",
        exact: true,
      })
      .click();
    media = partial.page.getByRole("dialog", {
      name: "Instructions",
      exact: true,
    });
    await expect(
      media.getByRole("button", {
        name: "Reselect retained original",
        exact: true,
      }),
    ).toBeEnabled();
    const prior = partial.state.mediaUploads.length;
    const wrongChooser = partial.page.waitForEvent("filechooser");
    await media
      .getByRole("button", { name: "Reselect retained original", exact: true })
      .click();
    await (
      await wrongChooser
    ).setFiles({ ...retainedFile, buffer: Buffer.from("different bytes") });
    await expect(media.getByRole("alert")).toContainText(
      "same retained original",
    );
    assert.equal(partial.state.mediaUploads.length, prior);
    // The mismatching file is never sent and must not replace the retained File.
    await media.locator("input[type=file]").setInputFiles(retainedFile);
    await expect(media.getByRole("alert")).toContainText(
      "Fictional upload scope denied",
    );
    assert.equal(partial.state.mediaUploads.at(-1).id, retainedId);
    partial.state.denyUpload = false;
    await media
      .getByRole("button", { name: "Retry retained original", exact: true })
      .click();
    await expect(media).toContainText("Plan execution attachments · 5 /16");
    await expect(
      media.getByRole("button", { name: "Done", exact: true }),
    ).toBeEnabled();
    assert.equal(partial.state.mediaUploads.at(-1).id, retainedId);
    await shot(
      partial.page,
      "O40-media-lost-response-403-reload-exact-original",
    );
    await media.getByRole("button", { name: "Done", exact: true }).click();
    partial.state.lost = true;
    await partialTask
      .getByRole("button", { name: "Create Production Order", exact: true })
      .click();
    await expect(
      partialTask.getByText("Planning result not confirmed", { exact: true }),
    ).toBeVisible();
    assert.equal(
      partial.state.request.planLines[0].executionAttachments.length,
      5,
    );
    partial.state.denied = true;
    await partialTask
      .getByRole("button", { name: "Check / retry original plan", exact: true })
      .click();
    await partial.page.reload();
    await expect(
      partialTask.getByText("Planning result not confirmed", { exact: true }),
    ).toBeVisible();
    partial.state.denied = false;
    await partialTask
      .getByRole("button", { name: "Check / retry original plan", exact: true })
      .click();
    await expect(
      partialTask.getByRole("heading", {
        name: "Production Order",
        exact: true,
      }),
    ).toBeVisible();
    assert.equal(
      partial.state.saved.items[0].instructions.executionAttachments.length,
      5,
    );
    assert.equal(
      arjun.lines[0].attachments.length,
      0,
      "Execution additions never edit original SO attachments",
    );
    await shot(
      partial.page,
      "O40-media-plan-unknown-403-reload-same-operation",
    );
    await partial.context.close();
    assert.deepEqual(errors, []);
    const unexpected = consoleErrors.filter(
      (s) =>
        !s.includes("net::ERR_FAILED") &&
        !s.includes("403 (Forbidden)") &&
        !s.includes("503 (Service Unavailable)"),
    );
    assert.deepEqual(unexpected, []);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          scope:
            "Actual operational routes with fictional intercepted HTTP; native PostgreSQL assignment tests separate",
          captures,
          writes: writes.length,
          pageErrors: errors,
          unexpectedConsole: unexpected,
        },
        null,
        2,
      ),
    );
    console.log(
      `PASS linked planning ${captures.length} captures: O09 real worker/date controls, empty/loading/unavailable/malformed picker,320/short, lost response→403→reload exact request, O43, identical2+3 aggregate and source-safe1+3 partial O27/O28; zero page/unexpected console errors.`,
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
