/** The local session authenticates normally. Zoho responses and writes are simulated. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { expect } = require("@playwright/test");
const { base, openLocalOwner } = require("./v3-local-owner.cjs");

async function main() {
  const [config, out] = process.argv.slice(2);
  const { browser, context, branch } = await openLocalOwner(
    config,
    "ZohoOwner",
  );
  try {
    await fs.mkdir(out, { recursive: true });
    const page = await context.newPage();
    const routePath = "/more/settings/bridge/zoho";
    const operations = [],
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const orgs = [
      { id: "201", name: "Workshop Books", currency_code: "INR" },
      { id: "202", name: "Showroom Books", currency_code: "INR" },
    ];
    const issue = {
      id: randomUUID(),
      kind: "sales_return",
      record_id: "RET-102",
      status: "uncertain",
      error: "Check the existing credit note before retrying.",
      created_at: "2026-11-26T16:40:00Z",
    };
    const state = {
      configured: true,
      setupRequired: false,
      connection: {
        id: randomUUID(),
        status: "connected",
        organizationId: null,
        organizationName: null,
      },
      settings: null,
      branches: [{ id: branch, name: "Showroom" }],
      jobs: [
        issue,
        {
          id: randomUUID(),
          kind: "sale",
          record_id: "INV-203",
          status: "synced",
          created_at: "2026-11-26T16:30:00Z",
        },
      ],
      links: [],
      mappings: [],
      receipts: [],
    };
    const localIds = {
      supplier: randomUUID(),
      item: randomUUID(),
      customer: randomUUID(),
    };
    await page.route("**/api/integrations/zoho/organizations", (route) =>
      route.fulfill({ json: { organizations: orgs } }),
    );
    await page.route(
      "**/api/integrations/zoho/select-organization",
      async (route) => {
        const body = route.request().postDataJSON();
        const selected = orgs.find((row) => row.id === body.organizationId);
        assert(selected);
        operations.push({ action: "select", ...body });
        Object.assign(state.connection, {
          organizationId: selected.id,
          organizationName: selected.name,
        });
        await route.fulfill({ json: { saved: true } });
      },
    );
    let rejectDisconnect = true;
    const queries = [];
    const deviceAccessCalls = [],
      desktop = randomUUID(),
      connectedAt = new Date().toISOString();
    let desktopGrant = null;

    await page.route((url) => ["/api/bridge/zoho", "/api/bridge/zoho/desktop-access"].includes(url.pathname), async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (url.pathname.endsWith("/desktop-access")) {
        if (request.method() === "POST") {
          const decision = request.postDataJSON();
          assert.equal(decision.confirm, true);
          assert.equal(decision.device, desktop);
          assert.equal(decision.connection, state.connection.id);
          assert.equal(decision.connectedAt, connectedAt);
          assert.equal(decision.organization, null);
          assert.equal(decision.grant, desktopGrant);
          if (decision.action === "allow") {
            assert.equal(decision.entity, branch);
            assert.deepEqual(
              decision.organizations,
              orgs.map((o) => o.id),
            );
            desktopGrant = randomUUID();
          } else {
            assert.equal(decision.action, "revoke");
            desktopGrant = null;
          }
          deviceAccessCalls.push(decision.action);
          return route.fulfill({ json: { ok: true } });
        }
        return route.fulfill({
          json: {
            organization: null,
            organizationName: null,
            connection: state.connection.id,
            connectedAt,
            organizations: orgs,
            choices: [
              {
                id: desktop,
                name: "Paired fixture office",
                branches: state.branches,
                grant: desktopGrant,
                branch: desktopGrant ? branch : null,
              },
            ],
          },
        });
      }
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        operations.push(body);
        if (body.action === "disconnect" && rejectDisconnect) {
          rejectDisconnect = false;
          return route.fulfill({
            status: 409,
            json: { error: "Resolve the pending sync job first." },
          });
        }
        if (body.action === "disconnect") state.connection = null;
        else if (body.action === "retry") issue.status = "synced";
        else if (body.action === "configure")
          state.settings = {
            company_entity_id: body.entity,
            enabled: body.enabled,
          };
        else if (body.action === "mapping")
          state.mappings.push({
            mapping_kind: body.kind,
            local_key: body.key,
            remote_id: body.remoteId,
            remote_label: "Domestic sales",
          });
        else if (body.action === "link")
          state.links.push({
            local_entity_type: body.kind,
            local_entity_id: body.localId,
            remote_entity_id: body.remoteId,
          });
        else throw Error("Unexpected owner action " + body.action);
        return route.fulfill({ json: { saved: true } });
      }
      const resource = url.searchParams.get("resource"),
        kind = url.searchParams.get("kind");
      if (url.searchParams.has("local"))
        return route.fulfill({
          json: {
            rows: [
              {
                id: localIds[kind],
                name:
                  kind === "supplier"
                    ? "Cotton Mill"
                    : kind === "item"
                      ? "Cotton kurta"
                      : "Retail customer",
              },
            ],
            nextPage: null,
          },
        });
      if (resource) {
        queries.push([resource, url.searchParams.get("q")]);
        const rows =
          resource === "accounts"
            ? [{ account_id: "401", account_name: "Domestic sales" }]
            : resource === "suppliers"
              ? [{ contact_id: "701", contact_name: "Cotton Mill" }]
              : resource === "items"
                ? [{ item_id: "801", item_name: "Cotton kurta" }]
                : [];
        return route.fulfill({ json: { rows, nextPage: null } });
      }
      return route.fulfill({ json: state });
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const field = (name) => page.getByLabel(name, { exact: true });
    const shots = [];
    const shot = async (node, section) => {
      if (section)
        await section.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          [...document.images].map((i) => i.decode().catch(() => {})),
        );
      });
      await page.screenshot({
        path: path.join(out, node.replace(":", "-") + ".png"),
        animations: "disabled",
      });
      shots.push({ node, route: routePath });
    };
    await page.goto(base + routePath);
    await page.getByText("Bridge device access", { exact: true }).click();
    await button("Load paired computers").click();
    await page.getByLabel("Computer", { exact: true }).selectOption(desktop);
    await page.getByLabel("Store", { exact: true }).selectOption(branch);
    await expect(button("Authorize device for this store")).toBeDisabled();
    for (const org of orgs)
      await page.getByRole("checkbox", { name: new RegExp(org.name) }).check();
    await button("Authorize device for this store").click();
    await expect(button("Revoke device access")).toBeEnabled();
    await button("Revoke device access").click();
    await expect(button("Revoke device access")).toHaveCount(0);
    assert.deepEqual(deviceAccessCalls, ["allow", "revoke"]);
    await page.getByText("Bridge device access", { exact: true }).click();
    await button("Read organizations").click({ timeout: 45000 });
    await expect(button("Continue")).toBeDisabled();
    await page.getByRole("button", { name: /Showroom Books/ }).click();
    await shot("2973:98655");
    await button("Continue").click();
    await expect(button("Disconnect")).toBeVisible();
    assert.deepEqual(operations, [{ action: "select", organizationId: "202" }]);
    await field("Search Zoho accounts").fill("Domestic");
    await expect
      .poll(() =>
        queries.some(
          ([resource, q]) => resource === "accounts" && q === "Domestic",
        ),
      )
      .toBe(true);
    await field("Zoho account or tax").selectOption("401");
    await shot(
      "2973:99327",
      page.getByRole("heading", { name: "Accounting mappings" }),
    );
    await button("Save mapping").click();
    await expect.poll(() => operations.length).toBe(2);
    assert.deepEqual(operations.at(-1), {
      action: "mapping",
      kind: "account",
      key: "sales",
      remoteId: "401",
    });
    for (const [kind, remote, node] of [
      ["supplier", "701", "2973:99553"],
      ["item", "801", "2973:99603"],
    ]) {
      await field("Record type").selectOption(kind);
      await field("Threadflo record").selectOption(localIds[kind]);
      await field("Zoho record").selectOption(remote);
      const count = operations.length;
      await shot(
        node,
        page.getByRole("heading", {
          name: "Review customers, suppliers and items",
        }),
      );
      await button("Save reviewed link").click();
      await expect.poll(() => operations.length).toBe(count + 1);
      assert.deepEqual(operations.at(-1), {
        action: "link",
        kind,
        localId: localIds[kind],
        remoteId: remote,
      });
    }
    await field("Threadflo branch").selectOption(branch);
    await expect(button("Enable automatic posting")).toBeDisabled();
    await page
      .getByRole("checkbox", { name: /I reviewed this branch/ })
      .check();
    await button("Enable automatic posting").click();
    await expect(button("Enable sync")).toBeVisible();
    assert.equal(operations.length, 4);
    await shot("2973:99351");
    await button("Enable sync").click();
    await expect(
      page.getByText("Automatic posting enabled", { exact: true }),
    ).toBeVisible();
    assert.deepEqual(operations.at(-1), {
      action: "configure",
      entity: branch,
      enabled: true,
      reviewed: true,
    });
    await button("View sync activity").click();
    await expect(
      page.getByRole("heading", { name: "Sync activity" }),
    ).toBeVisible();
    await shot("2973:99407");
    await page.getByRole("button", { name: /RET-102/ }).click();
    await expect(page.getByText(issue.error, { exact: true })).toBeVisible();
    await shot("2973:99431");
    await button("Check existing Zoho record").click();
    await expect(
      page.getByRole("heading", { name: "Sync activity" }),
    ).toBeVisible();
    assert.deepEqual(operations.at(-1), { action: "retry", jobId: issue.id });
    await button("Back").click();
    await button("Disconnect").click();
    await shot("2973:99457");
    await button("Cancel").click();
    assert.equal(operations.length, 6);
    await button("Disconnect").click();
    await button("Disconnect").click();
    await expect(page.locator(".more-screen").getByRole("alert")).toHaveText(
      "Resolve the pending sync job first.",
    );
    await button("Disconnect").click();
    await expect(
      page.getByText("Not connected", { exact: true }),
    ).toBeVisible();
    assert.deepEqual(operations.slice(6), [
      { action: "disconnect" },
      { action: "disconnect" },
    ]);
    assert.deepEqual(errors, []);
    await fs.writeFile(
      path.join(out, "captures.json"),
      JSON.stringify(shots, null, 2),
    );
    console.log(
      "PASS 8 owner-browser states: organization selection, searched account mapping, exact supplier/item links, explicit sync review, activity, original-job check, cancel and rejected/confirmed disconnect. Real local owner session; simulated Zoho responses and writes.",
    );
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
