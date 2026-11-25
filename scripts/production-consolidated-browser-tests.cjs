/* Actual operational React routes and native source-frame comparisons.
 * Fictional intercepted HTTP is UI proof, never database persistence proof.
 * Browser plugin unavailable; use the existing installed Chrome/Playwright. */
const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fixture = require("./fixtures/design-fidelity.cjs");
const base = process.env.PRODUCTION_TEST_BASE || "http://localhost:3210";
const out =
  process.env.PRODUCTION_TEST_OUT ||
  "/private/tmp/threadflo-production-completion-qa/browser";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
async function main() {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  const errors = [],
    unexpectedConsole = [],
    writes = [],
    captures = [];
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
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") unexpectedConsole.push(m.text());
    });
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
    await page.route("**/api/production/**", (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (request.method() !== "GET") {
        writes.push({ url: url.pathname, body: request.postData() });
        return route.fulfill({
          status: 500,
          json: { error: "No posting permitted during selection test" },
        });
      }
      if (url.pathname === "/api/production/home")
        return route.fulfill({ json: fixture.production });
      if (url.pathname.startsWith("/api/production/jobs/"))
        return route.fulfill({
          json: {
            ...fixture.production,
            job: fixture.jobs.find(
              (j) => j.id === url.pathname.split("/").at(-1),
            ),
          },
        });
      if (url.pathname === "/api/production/transfers")
        return route.fulfill({ json: { transfers: [], next: null } });
      return route.fulfill({ json: {} });
    });
    await page.goto(`${base}/production?entity=${fixture.entity}`);
    const root = page.locator(".production-home");
    await expect(
      root.getByRole("heading", { name: "Production", exact: true }),
    ).toBeVisible();
    async function capture(state, node, behavior) {
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(Array.from(document.images).map((i) => i.decode()));
        document.activeElement?.blur();
      });
      assert.equal(
        await page
          .locator("nextjs-portal [data-nextjs-dialog-overlay]")
          .count(),
        0,
      );
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      );
      const geometry = await root.evaluate((el) => {
        const b = (s) => {
          const n = el.querySelector(s),
            r = n?.getBoundingClientRect();
          return r
            ? {
                x: r.x,
                y: r.y,
                width: r.width,
                height: r.height,
                font: getComputedStyle(n).fontFamily,
                size: getComputedStyle(n).fontSize,
                weight: getComputedStyle(n).fontWeight,
              }
            : null;
        };
        return {
          header: b(".tf-approved-home-header"),
          heading: b("h1"),
          tabs: b(".production-home-tabs"),
          search: b(".tf-approved-context-search"),
          dock: b(".production-home-dock"),
          primary: b(".production-home-dock>.tf-button"),
          first: b(".production-job-card"),
        };
      });
      assert.equal(geometry.header.height, 74);
      assert.equal(geometry.search.height, 52);
      assert.equal(geometry.primary.height, 44);
      assert.equal(geometry.primary.x, 18);
      assert.equal(geometry.primary.width, 354);
      assert.equal(geometry.dock.height, 69);
      assert.equal(geometry.heading.size, "22px");
      assert.match(geometry.heading.font, /Manrope/);
      const file = `${out}/${state}.png`;
      await page.screenshot({ path: file });
      captures.push({
        state,
        node,
        url: page.url(),
        viewport: { width: 390, height: 844 },
        path: file,
        behavior,
        geometry,
      });
    }
    await expect(
      root.getByRole("button", { name: "Job Receive", exact: true }),
    ).toBeVisible();
    await expect(
      root.getByRole("button", { name: "New Job Issue", exact: true }),
    ).toBeVisible();
    await expect(root.locator(".production-job-card")).toHaveCount(2);
    await capture(
      "P01",
      "2435:4388",
      "Active source-linked cards; contextual Job Receive above list and one New Job Issue footer; no writes.",
    );
    await root
      .getByRole("button", { name: "Job Receive", exact: true })
      .click();
    await expect(root.getByRole("checkbox")).toHaveCount(2);
    await expect(
      root.getByRole("button", {
        name: "Continue Job Receive (0)",
        exact: true,
      }),
    ).toBeDisabled();
    await capture(
      "P09",
      "2435:4685",
      "Enter selection in the Jobs list, zero selected; disabled continue.",
    );
    const first = root.getByRole("checkbox", {
      name: "Ramesh · JI-501",
      exact: true,
    });
    await first.click();
    await expect(first).toBeChecked();
    await expect(
      root.getByRole("button", {
        name: "Continue Job Receive (1)",
        exact: true,
      }),
    ).toBeEnabled();
    await capture(
      "P10",
      "2435:4715",
      "Select one exact original issue, enabled continue; selection makes no transaction.",
    );
    await root
      .getByRole("checkbox", { name: "Salim · JI-503", exact: true })
      .click();
    await expect(
      root.getByRole("button", {
        name: "Continue Job Receive (2)",
        exact: true,
      }),
    ).toBeEnabled();
    await first.click();
    await expect(first).not.toBeChecked();
    await expect(
      root.getByRole("button", {
        name: "Continue Job Receive (1)",
        exact: true,
      }),
    ).toBeEnabled();
    await root.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(root.getByRole("checkbox")).toHaveCount(0);
    await root
      .getByRole("button", { name: "Job Receive", exact: true })
      .click();
    await expect(
      root.getByRole("button", {
        name: "Continue Job Receive (0)",
        exact: true,
      }),
    ).toBeDisabled();
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpectedConsole, []);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          status: "PASS",
          scope:
            "Actual React routes with fictional intercepted HTTP; not DB or hosted proof",
          captures,
          assertions: [
            "selection/deselection/multiple issues",
            "cancel discards selection",
            "zero writes",
            "loaded Manrope/native field and action geometry",
            "decoded native assets",
            "no page/console errors",
          ],
          errors,
          unexpectedConsole,
          writes,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS Production P01/P09/P10, multiple selection/deselection/Cancel and zero writes; native geometry/assets/Manrope, no runtime errors.",
    );
  } finally {
    await context.close();
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
