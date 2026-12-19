/* Browser plugin not available. Transfer UI -> actual localhost API -> native
 * isolated PostgreSQL. Only the shell bootstrap is fictional; Production HTTP
 * is never fulfilled by a fixture. No hosted database or external provider. */
const { chromium, expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { Client } = require("pg");
const { createHash, randomUUID } = require("node:crypto");
const base = process.env.PRODUCTION_TEST_BASE || "http://localhost:3211",
  configured = process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL || "",
  token = process.env.THREADFLO_PRODUCTION_TEST_TOKEN || "",
  seed = JSON.parse(
    fs.readFileSync(
      process.env.PRODUCTION_SEED ||
        "/private/tmp/threadflo-production-connected-seed.json",
      "utf8",
    ),
  ),
  out =
    process.env.PRODUCTION_CONNECTED_OUT ||
    "/private/tmp/threadflo-production-completion-qa/connected-transfer";
assert(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
assert(
  ["localhost", "127.0.0.1"].includes(new URL(configured).hostname) &&
    /^\/threadflo_production_isolated_[a-z0-9_]+$/.test(
      new URL(configured).pathname,
    ),
);
assert(token, "Explicit isolated server test token required");
async function main() {
  const db = new Client({ connectionString: configured });
  await db.connect();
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
    commands = [],
    responses = [];
  fs.mkdirSync(out, { recursive: true });
  try {
    const stock = async () =>
      (
        await db.query(
          "select id,product_id,barcode,quantity::float,status,location_id,metadata,cost_price::float from inventory_units where company_entity_id=$1 order by barcode,id",
          [seed.entity],
        )
      ).rows;
    const before = await stock();
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from godown_transfers where company_entity_id=$1",
          [seed.entity],
        )
      ).rows[0].n,
      0,
      "Requires a new fictional transfer fixture",
    );
    const locations = (
        await db.query(
          "select * from inventory_locations where company_entity_id=$1 order by name",
          [seed.entity],
        )
      ).rows,
      products = (
        await db.query("select * from products where business_group_id=$1", [
          seed.group,
        ])
      ).rows;
    const fixture = require("./fixtures/design-fidelity.cjs"),
      store = {
        ...fixture.initialStore,
        businessGroup: {
          id: seed.group,
          name: "Fictional Production fixture",
          is_demo: true,
        },
        companyEntities: [
          {
            id: seed.entity,
            name: "Fictional fixture branch",
            business_group_id: seed.group,
          },
        ],
        locations,
        products:[],
        inventoryUnits:[],
        itemMasters:[],
        users: [
          {
            id: seed.user,
            name: "Fixture owner",
            role: "owner",
            default_company_entity_id: seed.entity,
          },
        ],
        activeUserId: seed.user,
        activeEntityId: seed.entity,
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
      ({ store, seed }) => {
        localStorage.setItem(
          "satvaseekr-dev-auth-user",
          JSON.stringify({
            id: seed.user,
            email: "fixture@example.invalid",
            name: "Fixture owner",
            businessId: seed.business,
            role: "owner",
            source: "development",
          }),
        );
        localStorage.setItem(
          "satvaseekr_os_local_data_v1",
          JSON.stringify(store),
        );
      },
      { store, seed },
    );
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (error) => {errors.push(error.message);console.error(error.stack);});
    page.on("request", (request) => {
      if (
        request.url().includes("/api/production/transfers") &&
        request.method() === "POST"
      )
        commands.push(request.postDataJSON());
    });
    page.on("response", (response) => {
      if (response.url().includes("/api/production/"))
        responses.push({
          path: new URL(response.url()).pathname,
          status: response.status(),
        });
    });
    await page.route("**/api/workspace/bootstrap", (route) =>
      route.fulfill({
        json: {
          user: { id: seed.user, role: "owner" },
          business: store.businessGroup,
          entities: store.companyEntities,
          locations,
          activeEntityId: seed.entity,
        },
      }),
    );
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({
        json: {
          user: {
            id: seed.user,
            role: "owner",
            businessId: seed.business,
            source: "development",
          },
        },
      }),
    );
    await page.route("**/api/operational/query**", (route) =>
      route.fulfill({ json: {} }),
    );
    await page.goto(
      `${base}/production?entity=${seed.entity}&section=transfer`,
    );
    await expect(
      page.getByText("No active transfers.", { exact: true }),
    ).toBeVisible({ timeout: 60_000 });
    await page
      .getByRole("button", { name: "New Transfer", exact: true })
      .click();
    let task = page.getByRole("dialog", { name: "New Transfer", exact: true });
    await task.getByRole("button", { name: "Add item", exact: false }).click();
    let picker = task.getByRole("dialog", {
      name: "Add transfer item",
      exact: true,
    });
    for (const barcode of seed.barcodes.slice(0, 2))
      await picker
        .locator("label")
        .filter({ hasText: barcode })
        .getByRole("checkbox")
        .check();
    await picker
      .getByRole("button", { name: "Use selected items (2)", exact: true })
      .click();
    await expect(task.getByRole("spinbutton")).toHaveValue("2");
    await task.getByRole("button", { name: /Dispatch now/ }).click();
    await task
      .getByRole("button", { name: "Review transfer", exact: true })
      .click();
    assert.deepEqual(
      await stock(),
      before,
      "Review is not a physical handover",
    );
    await page
      .getByRole("button", { name: "Dispatch transfer", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Transfer record", exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: `${out}/dispatched.png` });
    const original = commands[0];
    assert(original && original.action === "dispatch");
    let stored = (
      await db.query("select document from godown_transfers where id=$1", [
        original.document.id,
      ])
    ).rows[0].document;
    assert.equal(stored.status, "in_transit");
    assert.equal(stored.createdBy, seed.user);
    let live = (await stock()).filter(
      (row) =>
        Number(row.quantity) > 0 &&
        seed.barcodes.slice(0, 2).includes(row.barcode),
    );
    assert.equal(live.length, 2);
    assert(live.every((row) => row.status === "in_transit"));
    assert(live.every((row) => row.cost_price === 200));
    let response = await page.request.post(`${base}/api/production/transfers`, {
      data: original,
    });
    assert.equal(response.status(), 200);
    const replay = await response.json();
    assert.deepEqual(replay.document, stored);
    response = await page.request.post(`${base}/api/production/transfers`, {
      data: {
        ...original,
        document: { ...original.document, to: original.document.from },
      },
    });
    assert.equal(
      response.status(),
      409,
      "Changed payload under the same identity rejected",
    );
    const hash = createHash("sha256")
      .update(JSON.stringify(original))
      .digest("hex");
    response = await page.request.get(
      `${base}/api/production/transfers?${new URLSearchParams({ entity: seed.entity, id: stored.id, operation: original.operation, hash })}`,
    );
    assert.equal(response.status(), 200);
    assert.deepEqual(
      (await response.json()).document,
      stored,
      "Exact immutable status read",
    );
    await page
      .getByRole("button", { name: "Done", exact: true })
      .click();
    await page.locator(".production-transfer-list-card").click();
    await page
      .getByRole("button", { name: "Receive transfer", exact: true })
      .click();
    task = page.getByRole("dialog", { name: "Receive transfer", exact: true });
    await task.getByText("Receipt options",{exact:true}).click();
    await task.getByRole("spinbutton").first().fill("1");
    await expect(
      task.getByRole("button", { name: "Record partial receipt", exact: true }),
    ).toBeDisabled();
    async function scanBarcode(barcode) {
      await task
        .getByRole("button", { name: /Verify arrived barcode/ })
        .click();
      const scanner = task.getByRole("dialog", {
        name: "Verify arrived barcode",
        exact: true,
      });
      await scanner
        .getByPlaceholder("Type product, barcode, or supplier item code")
        .fill(barcode);
      await scanner
        .getByRole("button", { name: "Add item", exact: true })
        .click();
      await scanner
        .getByRole("button", { name: "Close scanner", exact: true })
        .click();
    }
    await scanBarcode(seed.barcodes[0]);
    await expect(
      task.getByRole("button", { name: "Record partial receipt", exact: true }),
    ).toBeEnabled();
    await task
      .getByRole("button", { name: "Record partial receipt", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Transfer record",
        exact: true,
      }),
    ).toBeVisible();
    await page.screenshot({ path: `${out}/partial-arrival.png` });
    stored = (
      await db.query("select document from godown_transfers where id=$1", [
        stored.id,
      ])
    ).rows[0].document;
    assert.deepEqual(stored.lines.map((line) => line.received).sort(), [0, 1]);
    live = (await stock()).filter(
      (row) =>
        Number(row.quantity) > 0 &&
        seed.barcodes.slice(0, 2).includes(row.barcode),
    );
    assert.equal(
      live.find((row) => row.barcode === seed.barcodes[0]).location_id,
      seed.to,
    );
    assert.equal(
      live.find((row) => row.barcode === seed.barcodes[1]).status,
      "in_transit",
    );
    await page
      .getByRole("button", { name: "Done", exact: true })
      .click();
    await page.locator(".production-transfer-list-card").click();
    await page
      .getByRole("button", { name: "Report discrepancy", exact: false })
      .click();
    task = page.getByRole("dialog", {
      name: "Report discrepancy",
      exact: true,
    });
    await expect(task.getByRole("checkbox", { name: "Not received " + seed.barcodes[1], exact: true })).toBeChecked();
    await task
      .getByRole("textbox", { name: "Discrepancy reason", exact: true })
      .fill("Fictional second piece not delivered yet");
    const beforeReport = await stock();
    await task
      .getByRole("button", { name: "Record discrepancy", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Transfer record", exact: true }),
    ).toBeVisible();
    assert.deepEqual(
      await stock(),
      beforeReport,
      "Actual discrepancy transaction does not write off or release stock",
    );
    await page
      .getByRole("button", { name: "Done", exact: true })
      .click();
    await page.locator(".production-transfer-list-card").click();
    await page
      .getByRole("button", { name: "Receive remaining piece", exact: true })
      .click();
    task = page.getByRole("dialog", {
      name: "Receive transfer",
      exact: true,
    });
    await scanBarcode(seed.barcodes[1]);
    await task
      .getByRole("button", { name: "Confirm arrival", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Transfer record", exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: `${out}/final-arrival.png` });
    stored = (
      await db.query("select document from godown_transfers where id=$1", [
        stored.id,
      ])
    ).rows[0].document;
    assert.equal(stored.status, "arrived");
    assert.equal(
      stored.lines.every((line) => line.received === 1),
      true,
    );
    live = (await stock()).filter(
      (row) =>
        Number(row.quantity) > 0 &&
        seed.barcodes.slice(0, 2).includes(row.barcode),
    );
    assert.equal(live.length, 2);
    assert(
      live.every(
        (row) =>
          row.status === "in_stock" &&
          row.location_id === seed.to &&
          row.metadata.physicalIdentityVersion === 1 &&
          row.cost_price === 200,
      ),
    );
    const movements = (
      await db.query(
        "select * from inventory_movements where related_entity_id=$1 order by created_at,id",
        [stored.id],
      )
    ).rows;
    assert.equal(movements.length, 4);
    assert(
      movements.every(
        (row) =>
          row.authorized_by === seed.user && row.created_by === seed.user,
      ),
    );
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from operational_idempotency_keys where operation=$1 and business_id=$2",
          ["godown_transfer", seed.business],
        )
      ).rows[0].n,
      4,
    );
    assert.deepEqual(errors, []);
    fs.writeFileSync(
      `${out}/results.json`,
      JSON.stringify(
        {
          status: "PASS",
          scope:
            "Actual browser -> real local Production routes -> fresh native PostgreSQL; shell bootstrap only is fictional; not hosted/auth-platform acceptance",
          database: new URL(configured).pathname.slice(1),
          transfer: stored,
          original,
          live,
          movementIds: movements.map((row) => row.id),
          commands,
          responses,
          errors,
          assertions: [
            "review no stock effects",
            "exact two barcodes dispatched, unavailable in transit",
            "strict original replay and changed-payload rejection",
            "exact operation status result",
            "manual quantity cannot bypass serial barcode verification",
            "one exact piece partially received, other stays in transit",
            "discrepancy adds evidence with zero physical effect",
            "final original barcode received, one live copy, exact cost preserved",
            "four physical movements/four unique commands, actor attribution",
          ],
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS connected transfer browser -> actual API -> native PostgreSQL: exact serialized identities/custody, partial/final/discrepancy, replay/status recovery, unchanged costs and actor attribution.",
    );
  } finally {
    await context.close();
    await browser.close();
    await db.end();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
