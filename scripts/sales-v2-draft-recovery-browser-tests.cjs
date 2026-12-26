/* Browser plugin not available: existing Playwright/installed Chrome fallback.
 * Actual Draft Sales route and visible controls, fictional intercepted HTTP.
 * This is UI command-retention proof, not database commit/idempotency proof. */
const { chromium, expect: baseExpect } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {
  id,
  entity,
  location,
  initialStore,
  locations,
} = require("./fixtures/design-fidelity.cjs");
const expect = baseExpect.configure({ timeout: 30000 });
const base = process.env.FINAL_TEST_BASE || "http://localhost:3198";
const out = "/private/tmp/threadflo-sales-v2-qa/draft-recovery";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
fs.mkdirSync(out, { recursive: true });
const scope = `demo-palki-2026:u-owner:${entity}`;
const operationKey = `threadflo:sales-draft-operation:v1:${scope}`;
const draftId = id(8100);
const savedAt = "2026-11-23T10:00:00Z";
const document = {
  id: draftId,
  revision: 1,
  status: "active",
  createdAt: savedAt,
  updatedAt: savedAt,
  operator: "Fictional operator",
  document: {
    id: draftId,
    form: "si",
    h: {
      company_entity_id: entity,
      godown: location,
      draft_state: "parked",
      customer_name: "Aditi Sharma",
      party: id(8101),
      date: "2026-11-23",
      sale_type: "Retail",
      tax_inclusive: true,
    },
    lines: [
      {
        id: id(8102),
        pid: initialStore.products[0].id,
        name: "Cotton kurta",
        qty: 1,
        rate: 1050,
        unit: "pcs",
      },
    ],
    conf: {},
    history: [],
  },
  context: { buyingFor: "", age: "", occasion: "", budget: "" },
  reactions: {},
  requests: [],
  filters: {
    query: "",
    category: "",
    occasion: "",
    liked: false,
    maxPrice: "",
  },
  view: "items",
  scroll: 0,
  payments: [],
  noPurchaseReason: "",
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
            name: "Fictional operator",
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
      { store: initialStore },
    );
    const page = await context.newPage(),
      errors = [],
      consoleHealth = [],
      captures = [],
      writes = [],
      operations = new Map();
    let mode = "known-denial",
      revision = 1,
      renameCommits = 0;
    const row = {
      id: draftId,
      revision: 1,
      status: "active",
      company_entity_id: entity,
      document: structuredClone(document),
      updated_at: savedAt,
    };
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (reason) => errors.push(reason.message));
    page.on("console", (message) => {
      if (!["warning", "error"].includes(message.type())) return;
      const text = message.text(),
        url = message.location().url;
      const expected =
        url.startsWith(`${base}/api/sales/drafts`) &&
        /^Failed to load resource: (?:the server responded with a status of (?:403|503)\b|net::ERR_FAILED)/.test(
          text,
        );
      consoleHealth.push({
        level: message.type(),
        text,
        url,
        classification: expected
          ? "expected-fictional-resource-failure"
          : "review-required",
      });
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
            business: initialStore.businessGroup,
            entities: initialStore.companyEntities,
            locations,
            activeEntityId: entity,
          },
        });
      if (url.pathname === "/api/sales/drafts") {
        if (request.method() === "GET") {
          assert.equal(url.searchParams.get("entity"), entity);
          const rows =
            url.searchParams.get("discarded") === "1"
              ? []
              : [structuredClone(row)];
          return route.fulfill({
            json: {
              drafts: rows,
              count: rows.length,
              next: null,
              retained: [],
            },
          });
        }
        const body = request.postDataJSON();
        writes.push(structuredClone(body));
        assert.equal(body.entity, entity);
        assert.equal(body.id, draftId);
        assert.equal(body.action, "rename");
        if (mode === "known-denial" || mode === "later-denial")
          return route.fulfill({
            status: 403,
            json: {
              error: "Fictional draft action denied",
              outcome: "not_applied",
            },
          });
        if (!operations.has(body.operation)) {
          assert.equal(body.revision, revision);
          revision++;
          renameCommits++;
          row.revision = revision;
          row.document.revision = revision;
          row.document.document.h.draft_name = body.name;
          operations.set(body.operation, {
            fingerprint: JSON.stringify(body),
            result: { draft: structuredClone(row) },
          });
        }
        const prior = operations.get(body.operation);
        assert.equal(
          JSON.stringify(body),
          prior.fingerprint,
          "A recovery must retain the exact original rename identity and payload",
        );
        if (mode === "commit-lost-response") return route.abort("failed");
        assert.equal(mode, "success");
        return route.fulfill({ json: prior.result });
      }
      assert.equal(
        request.method(),
        "GET",
        `Unexpected mutation: ${url.pathname}`,
      );
      return route.fulfill({ json: {} });
    });
    const cachedOperation = () =>
      page.evaluate(
        (key) => JSON.parse(localStorage.getItem(key) || "null"),
        operationKey,
      );
    async function shot(name) {
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveTitle(/Threadflo/i);
      assert.equal(new URL(page.url()).pathname, "/sales/drafts");
      assert(
        (await page.locator(".sales-v2-drafts").innerText()).trim().length > 30,
      );
      assert.equal(
        await page
          .locator("nextjs-portal [data-nextjs-dialog-overlay]")
          .count(),
        0,
      );
      assert(await page.evaluate(() => document.fonts.check("13px Manrope")));
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await page.screenshot({
        path: `${out}/${name}.png`,
        animations: "disabled",
      });
      captures.push({ name, viewport: page.viewportSize() });
    }
    await page.goto(`${base}/sales/drafts`);
    await expect(
      page.getByRole("button", { name: "Open Aditi Sharma", exact: true }),
    ).toBeEnabled();
    await page.getByRole("button", { name: "Rename", exact: true }).click();
    await page
      .getByRole("button", { name: "Rename Aditi Sharma", exact: true })
      .click();
    await page
      .getByLabel("Draft name", { exact: true })
      .fill("Known denied label");
    await page.getByRole("button", { name: "Save name", exact: true }).click();
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "Fictional draft action denied" })
        .first(),
    ).toBeVisible();
    assert.equal(
      await cachedOperation(),
      null,
      "A definitive first-attempt403 may unlock the uncommitted action",
    );
    assert.equal(renameCommits, 0);
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Open Aditi Sharma", exact: true }),
    ).toBeEnabled();
    await shot("draft-known-first403-unlocked-390");
    mode = "commit-lost-response";
    await page.getByRole("button", { name: "Rename", exact: true }).click();
    await page
      .getByRole("button", { name: "Rename Aditi Sharma", exact: true })
      .click();
    await page
      .getByLabel("Draft name", { exact: true })
      .fill("Aditi — wedding");
    await page.getByRole("button", { name: "Save name", exact: true }).click();
    await expect.poll(async () => Boolean(await cachedOperation())).toBe(true);
    await expect(
      page.getByRole("button", { name: "Save name", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", {
        name: "Check again",
        exact: true,
      }),
    ).toBeEnabled();
    await page.keyboard.press("Escape");
    const original = await cachedOperation();
    assert.equal(original.name, "Aditi — wedding");
    assert.equal(renameCommits, 1);
    await expect(
      page.getByRole("button", {
        name: "Check again",
        exact: true,
      }),
    ).toBeVisible();
    await shot("draft-lost-response-original-retained-390");
    mode = "later-denial";
    await page
      .getByRole("button", {
        name: "Check again",
        exact: true,
      })
      .click();
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "Fictional draft action denied" })
        .first(),
    ).toBeVisible();
    assert.deepEqual(
      await cachedOperation(),
      original,
      "A later403 cannot prove the ambiguous original rename did not commit",
    );
    await expect(page.getByRole("button", { name: /^Open / })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Rename", exact: true })).toBeDisabled();
    await shot("draft-later403-keeps-original-390");
    await page.reload();
    await expect(
      page.getByRole("button", {
        name: "Check again",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Open Aditi — wedding", exact: true }),
    ).toBeDisabled();
    assert.deepEqual(await cachedOperation(), original);
    await page.setViewportSize({ width: 320, height: 568 });
    await shot("draft-unknown-denial-reload-320");
    await page.setViewportSize({ width: 390, height: 844 });
    mode = "success";
    await page
      .getByRole("button", {
        name: "Check again",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("button", { name: "Open Aditi — wedding", exact: true }),
    ).toBeEnabled();
    assert.equal(await cachedOperation(), null);
    assert.equal(renameCommits, 1);
    assert.equal(revision, 2);
    assert.equal(writes.length, 4);
    assert.deepEqual(writes.slice(1), [original, original, original]);
    assert.equal(
      row.document.document.h.customer_name,
      "Aditi Sharma",
      "Renaming a draft cannot rename the actual customer",
    );
    await shot("draft-original-replayed-once-390");
    const corrupt = { ...original, operation: "not-an-operation-id" },
      corruptJSON = JSON.stringify(corrupt);
    await page.evaluate(({ key, value }) => localStorage.setItem(key, value), {
      key: operationKey,
      value: corruptJSON,
    });
    await page.reload();
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: /retained|original|recover/i })
        .first(),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /^Open / })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Rename", exact: true })).toBeDisabled();
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), operationKey),
      corruptJSON,
      "Corrupt retained identities remain available for recovery rather than silently cleared",
    );
    assert.equal(
      writes.length,
      4,
      "Corrupt recovery must never allocate a replacement operation",
    );
    await shot("draft-corrupt-original-fail-closed-390");
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          scope:
            "Actual local-only Draft Sales UI; fictional HTTP, not native database proof",
          captures,
          errors,
          consoleHealth,
          renameCommits,
          writes: writes.map((write) => ({
            action: write.action,
            id: write.id,
            operation: write.operation,
          })),
        },
        null,
        2,
      ),
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(
      consoleHealth.filter(
        (message) => message.classification === "review-required",
      ),
      [],
    );
    console.log(
      `PASS Draft Sales recovery: ${captures.length} captures; first403 known non-application, committed-lost response→later403→reload→exact original replay, one fictional rename, customer identity retained, corrupt original fails closed,390/320 layouts, no runtime/unexpected console errors. Fictional HTTP is not database proof.`,
    );
  } finally {
    await browser.close();
  }
})().catch((reason) => {
  console.error(reason);
  process.exitCode = 1;
});
