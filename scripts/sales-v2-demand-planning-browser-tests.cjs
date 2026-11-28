/* Actual operational Production route; fictional HTTP only. SQL/native tests
 * separately prove scope, allocations, immutable sources and transaction replay. */
const { chromium, expect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
const fixture = require("./fixtures/design-fidelity.cjs");
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198",
  out = process.env.DESIGN_TEST_OUT || "/private/tmp/threadflo-sales-v2-qa/demand-planning";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
fs.mkdirSync(out, { recursive: true });
const captures = [];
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
      { store: fixture.initialStore },
    );
    const pending = [2, 3, 1].map((quantity, index) => ({
      id: fixture.id(1700 + index * 10),
      sourceKind: "order",
      reference: `SO-${213 + index}`,
      revision: 1,
      customer: ["Neha", "Priya", "Other customer"][index],
      neededBy: index ? "" : "2026-11-28",
      lines: [
        {
          id: fixture.id(1701 + index * 10),
          kind: "custom",
          name: index === 2 ? "Different lehenga" : "Blue kurta",
          code: index === 2 ? "DIFFERENT" : "CK18-NV-M",
          colour: "Navy",
          size: "M",
          quantity,
          unit: "pcs",
          instructions: index ? "" : "Embroidery · 2 pcs required",
          instructionVersion: 1,
        },
      ],
    }));
    // A Sales Order with more than one unplanned line opens the source selector.
    pending[0].lines.push({
      ...pending[0].lines[0], id: fixture.id(1702), name: "Navy lining",
      code: "LINING", quantity: 1, instructions: "Separate lining work",
    });
    let saved = null,
      postCount = 0,
      fail = false,
      firstRequest = null,
      rolesDenied = false;
    const errors = [],
      consoleErrors = [],
      writes = [],
      page = await context.newPage();
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (["error", "warning"].includes(message.type()))
        consoleErrors.push(message.text());
    });
    await page.route("**/*", async (route) => {
      const request = route.request(),
        url = new URL(request.url());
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
      if (url.pathname === "/api/production/workers/search")
        return route.fulfill({
          json: { workers: fixture.workers, next: null },
        });
      if (url.pathname === "/api/production/orders") {
        if (request.method() === "GET")
          return route.fulfill({
            json: { orders: saved ? [saved] : [], pending },
          });
        postCount++;
        const body = request.postDataJSON();
        writes.push(body);
        if (rolesDenied)
          return route.fulfill({
            status: 403,
            json: {
              error: "Role changed; original planning request retained.",
            },
          });
        if (firstRequest)
          assert.deepEqual(
            body,
            firstRequest,
            "Recovery must replay the exact operation and payload",
          );
        else firstRequest = body;
        saved ||= {
          id: fixture.id(1800),
          entity: fixture.entity,
          reference: "PRD-104",
          name: body.name,
          workType: body.workType,
          due: body.due,
          status: "planned",
          revision: 1,
          planningVersion: 2,
          sourceAllocations: body.planLines.map((row, index) => ({
            orderId: row.orderId,
            lineId: row.lineId,
            quantity: row.quantity,
            reference: pending[index].reference,
            itemId: fixture.id(1801 + index),
          })),
          items: body.planLines.map((row, index) => ({
            id: fixture.id(1801 + index),
            description: row.description || "Blue kurta",
            quantity: row.quantity,
            unit: "pcs",
            instructions: {
              text: row.instructions || pending[index].lines[0].instructions,
              version: 1,
              attachmentIds: [],
              sourceSnapshot: {
                ...pending[index].lines[0],
                sourceOrderId: row.orderId,
              },
              sourceLineId: row.lineId,
              sourceRevision: 1,
            },
          })),
        };
        if (fail) {
          fail = false;
          return route.abort("failed");
        }
        return route.fulfill({ json: { order: saved } });
      }
      return route.fulfill({ json: {} });
    });
    async function shot(name) {
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
        return document.fonts.ready;
      });
      await page.screenshot({
        path: `${out}/${name}.png`,
        animations: "disabled",
      });
      captures.push(name);
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      const task = page.locator(".demand-planning");
      assert.match(
        await task.evaluate((e) => getComputedStyle(e).fontFamily),
        /Manrope/,
      );
      const header = await task.locator(">.tf-task-header").boundingBox();
      assert.equal(header.y, 0);
      const confirmed = await task.locator('[data-figma-node="2941:25125"], [data-figma-node="2941:25994"]').count();
      // Both current record frames use the 81px header with the real PRD reference.
      assert.equal(header.height, confirmed ? 81 : 76);
      if (confirmed) await expect(task.locator(".tf-task-context-title")).toContainText(saved.reference);
      assert.equal((await task.boundingBox()).width, page.viewportSize().width);
    }
    await page.goto(`${base}/production?section=orders&sourceOrder=${pending[0].id}&entity=${fixture.entity}`);
    const task = page.getByRole("dialog", {
      name: "Select Sales Orders",
      exact: true,
    });
    await expect(task).toBeVisible();
    await expect(
      task.getByRole("button", { name: "Continue with 0 lines", exact: true }),
    ).toBeDisabled();
    await shot("2464-14959-unselected-390");
    await task
      .getByRole("button", { name: "Select SO-213 · Blue kurta", exact: true })
      .click();
    await expect(
      task.getByRole("button", { name: "Continue with 1 line", exact: true }),
    ).toBeEnabled();
    await shot("2464-15100-one-selected-390");
    await task
      .getByRole("button", {
        name: "Select SO-215 · Different lehenga",
        exact: true,
      })
      .click();
    await expect(task.getByRole("alert")).toContainText("compatible");
    await expect(
      task.getByRole("button", {
        name: "Select SO-215 · Different lehenga",
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "false");
    await task
      .getByRole("button", { name: "Select SO-214 · Blue kurta", exact: true })
      .click();
    await expect(task.getByRole("alert")).toHaveCount(0);
    await shot("2464-14982-two-selected-390");
    await task
      .getByRole("button", { name: "Select SO-214 · Blue kurta", exact: true })
      .click();
    await expect(
      task.getByRole("button", { name: "Continue with 1 line", exact: true }),
    ).toBeEnabled();
    await task
      .getByRole("button", { name: "Continue with 1 line", exact: true })
      .click();
    const editor = page.locator(".demand-planning");
    await expect(
      editor.getByRole("heading", { name: "Production Order", exact: true }),
    ).toBeVisible();
    await editor.getByLabel("Work type", { exact: true }).fill("Embroidery");
    await shot("2464-15123-single-plan-390");
    await editor.getByRole("button", { name: "Add item", exact: true }).click();
    await editor
      .getByRole("button", { name: "Select SO-214 · Blue kurta", exact: true })
      .click();
    await editor
      .getByRole("button", { name: "Continue with 2 lines", exact: true })
      .click();
    await expect(
      editor.getByRole("heading", {
        name: "Batch Production Order",
        exact: true,
      }),
    ).toBeVisible();
    await editor
      .getByLabel("Order name", { exact: true })
      .fill("Batch · Navy kurta embroidery");
    await editor
      .getByLabel("Make SO-213 Blue kurta", { exact: true })
      .fill("1");
    await editor
      .getByRole("button", { name: "Edit ›", exact: true })
      .first()
      .click();
    await page
      .getByLabel("Execution instructions", { exact: true })
      .fill("Reviewed blue cuff execution only");
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await expect(editor).toContainText("Reviewed blue cuff execution only");
    await shot("2464-15005-batch-plan-390");
    assert.equal(
      postCount,
      0,
      "Selecting/reviewing/editing instructions never plans stock",
    );
    await editor
      .getByRole("button", { name: "Save draft", exact: true })
      .click();
    await page.reload();
    await expect(
      page.getByRole("heading", {
        name: "Batch Production Order",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByLabel("Make SO-213 Blue kurta", { exact: true }),
    ).toHaveValue("1");
    assert.equal(postCount, 0);
    fail = true;
    await page
      .getByRole("button", { name: "Create Production Order", exact: true })
      .click();
    await expect(
      page.getByText("Planning result not confirmed", { exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel("Order name", { exact: true })).toBeDisabled();
    assert.equal(postCount, 1);
    rolesDenied = true;
    await page
      .getByRole("button", { name: "Check / retry original plan", exact: true })
      .click();
    await expect(editor.getByRole("alert")).toContainText("Role changed");
    assert.equal(postCount, 2);
    await page.reload();
    await expect(
      page.getByText("Planning result not confirmed", { exact: true }),
    ).toBeVisible();
    rolesDenied = false;
    await page
      .getByRole("button", { name: "Check / retry original plan", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Production Order",
        exact: true,
      }),
    ).toBeVisible();
    await shot("2464-15042-batch-created-390");
    assert.equal(postCount, 3);
    assert.equal(
      saved.items.reduce((n, item) => n + item.quantity, 0),
      4,
    );
    assert.equal(
      saved.items[0].instructions.sourceSnapshot.instructions,
      "Embroidery · 2 pcs required",
    );
    assert.equal(
      saved.items[0].instructions.text,
      "Reviewed blue cuff execution only",
    );
    await page
      .getByRole("button", { name: "Create Job Issue", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", {
        name: "Production Order",
        exact: true,
      }),
    ).toHaveCount(0);
    assert.equal(
      postCount,
      3,
      "Opening Job Issue does not submit another plan",
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(
      consoleErrors.filter(
        (message) =>
          !message.includes("net::ERR_FAILED") &&
          !message.includes("403 (Forbidden)"),
      ),
      [],
    );
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          scope:
            "Actual operational route, mocked HTTP; native SQL is separate",
          screenshots: 6,
          captures,
          viewport: "390x844",
          checks: [
            "selection/deselection",
            "compatibility",
            "partial per-source quantities",
            "instruction separation",
            "no pre-confirm writes",
            "saved draft reload",
            "lost-response exact replay after later 403",
            "created-plan Job Issue entry",
          ],
          errors,
          consoleErrors,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS native O25/O26/O27/O28/O30/O31 operational planning UI, partial/source-safe allocations, explicit confirmation, draft/recovery/role change and no unexpected browser errors.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
