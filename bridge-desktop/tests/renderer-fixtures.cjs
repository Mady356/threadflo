const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1080, height: 740 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (["error", "warning"].includes(m.type())) errors.push(m.text());
  });
  page.on("dialog", (d) => d.accept());
  await page.addInitScript(() => {
    let paired = false,
      added = false,
      connected = false,
      automation = false,
      read = false,
      failRead = false,
      failDiscovery = false,
      singleCompany = false,
      initialHealthReads = 2;
    const rows = ["customer", "supplier", "product"].map((kind, i) => ({
      id: kind,
      kind,
      source_id: `private-source-guid-${i}`,
      source_version: "1",
      evidence: {
        name: ["Rajesh Shah", "Shree Fabrics", "LINEN-KURTA-001"][i],
      },
      decision: "pending",
      canonical_id: null,
    }));
    const ledgers = [
      { name: "Sales Accounts", parent: "Sales Accounts" },
      { name: "Purchase Accounts", parent: "Purchase Accounts" },
      ...[
        "Output CGST",
        "Output SGST",
        "Output IGST",
        "Input CGST",
        "Input SGST",
        "Input IGST",
      ].map((name) => ({ name })),
      { name: "Round Off" },
    ];
    const printer = {
      id: "printer",
      name: "Fixture Zebra ZD420",
      systemName: "Fixture ZDesigner",
      purpose: "labels",
      purposeLabel: "Product labels",
      online: true,
      statusLabel: "Connected",
      deviceId: "device",
    };
    window.fixtureCalls = [];
    window.fixtureFailure = () => {
      failRead = true;
    };
    window.fixtureDiscoveryFailure = () => {
      failDiscovery = true;
      singleCompany = true;
    };
    window.threadfloBridge = {
      status: async () => ({
        paired,
        online: paired,
        version: "0.3.0",
        desktopVersion: "0.3.0",
        deviceId: "device",
        osVersion: "Windows 11",
        printers: [
          {
            systemName: "Fixture ZDesigner",
            driver: "Fixture driver",
            status: "online",
          },
        ],
      }),
      workspace: async () => ({
        printers: added ? [printer] : [],
        jobs: [],
        connections: connected
          ? [
              {
                id: "tally",
                provider: "tally",
                config: {
                  company: "Threadflo Test Textiles",
                  companyGuid: "private-company-guid",
                },
                statusLabel: "Connected",
                setupComplete: automation,
                pendingReview: rows.filter((r) => r.decision === "pending")
                  .length,
              },
            ]
          : [],
      }),
      pair: async (code, name) => {
        window.fixtureCalls.push({ operation: "pair", code, name });
        paired = true;
      },
      unpair: async () => {
        paired = false;
      },
      discover: async () => {},
      addPrinter: async () => {
        added = true;
      },
      printerAction: async () => {},
      disconnectErp: async () => {
        connected = false;
      },
      tallyDiscover: async () => {
        await new Promise((r) => setTimeout(r, 300));
        if (failDiscovery) {
          failDiscovery = false;
          throw Error("Diagnostic-only: private port 9000 unavailable");
        }
        return {
          xml: `<ENVELOPE><BODY><DATA><COLLECTION><COMPANY NAME="Threadflo Test Textiles"><GUID>private-company-guid</GUID><STARTINGFROM>20260401</STARTINGFROM></COMPANY>${singleCompany ? "" : '<COMPANY NAME="Palki Wholesale"><GUID>private-other-guid</GUID></COMPANY>'}</COLLECTION></DATA></BODY></ENVELOPE>`,
        };
      },
      tallyConnect: async () => {
        connected = true;
        return { id: "tally" };
      },
      tallyReview: async (_id, operation, json) => {
        const p = JSON.parse(json);
        window.fixtureCalls.push({ operation, ...p });
        if (operation === "search")
          return [
            {
              id: `canonical-${p.kind}`,
              name: {
                customer: "Rajesh Shah",
                supplier: "Shree Fabrics",
                product: "Linen Kurta",
              }[p.kind],
            },
            {
              id: `other-${p.kind}`,
              name: {
                customer: "Rajesh Kumar Shah",
                supplier: "Shree Fabrics Pvt Ltd",
                product: "Linen Kurta – Blue",
              }[p.kind],
            },
          ];
        if (operation === "masters") read = true;
        if (operation === "identity" || operation === "createIdentity") {
          if (!p.confirm || p.note.trim().length < 3)
            throw Error("Review reason required");
          if (failRead) {
            failRead = false;
            throw Error("Unknown network outcome");
          }
          const row = rows.find((r) => r.id === p.recordId);
          row.decision = p.decision;
          row.canonical_id = p.canonicalId;
        }
        if (operation === "complete") {
          if (
            rows.some((r) => r.decision === "pending") ||
            !p.confirm ||
            p.mappings.some((m) => m.localKey !== "round_off" && !m.remoteValue)
          )
            throw Error("Incomplete setup");
          automation = true;
        }
        return structuredClone({
          identity: {
            rows,
            unresolved: rows.filter((r) => r.decision === "pending"),
            pending: rows.filter((r) => r.decision === "pending").length,
            snapshots: read
              ? ["customer", "supplier", "product"].map((kind) => ({
                  kind,
                  count: 1,
                }))
              : [],
            counts: ["customer", "supplier", "product"].map((kind) => ({
              kind,
              matched: rows.filter(
                (r) => r.kind === kind && r.decision === "linked",
              ).length,
              pending: rows.filter(
                (r) => r.kind === kind && r.decision === "pending",
              ).length,
            })),
            baseline: automation ? { id: "baseline" } : null,
          },
          ledgers: read ? ledgers : [],
          ledgerReady: read,
          setupJobs:
            !read && initialHealthReads-- > 0
              ? [{ id: "initial-health", status: "queued" }]
              : [],
          receipts: [],
          outbox: [],
          jobs: [],
          mappings: [],
          automation: automation ? { enabled: true } : null,
        });
      },
    };
  });
  const shot = async (name) =>
    page.screenshot({ path: path.join(os.tmpdir(), `bridge-${name}.png`) });
  try {
    await page.goto(
      pathToFileURL(path.resolve(__dirname, "../dist/index.html")).href,
    );
    assert.equal(await page.title(), "Threadflo Bridge");
    await page
      .getByRole("heading", { name: "Connect this computer", exact: true })
      .waitFor();
    assert.equal(await page.getByRole("navigation").count(), 0);
    assert.equal(await page.getByRole("textbox").count(), 1);
    await shot("pairing");
    await page.getByLabel("Pairing code").fill("TF-7XQ-9MP");
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await page
      .getByRole("heading", { name: "Computer connected", exact: true })
      .waitFor();
    await shot("paired");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page
      .getByRole("heading", { name: "ERP Connections", exact: true })
      .waitFor();
    await shot("erp");
    const zoho = page.getByRole("link", {
      name: "Connect or manage Zoho Books",
      exact: true,
    });
    assert.equal(
      await zoho.getAttribute("href"),
      "https://app.threadflo.in/more/settings/bridge/zoho",
    );
    assert.equal(await zoho.getAttribute("target"), "_blank");

    assert.equal(
      await page.getByText("QuickBooks", { exact: true }).count(),
      0,
    );
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await page
      .getByRole("heading", { name: "Connect TallyPrime", exact: true })
      .waitFor();
    await shot("discovery");
    await page
      .getByRole("heading", { name: "Select Tally company", exact: true })
      .waitFor();
    assert.equal(await page.getByRole("radio", { checked: true }).count(), 0);
    assert.equal(
      await page.getByText("private-company-guid", { exact: true }).count(),
      0,
    );
    await page.getByRole("radio").first().check();
    await shot("company");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page
      .getByRole("heading", { name: "Customers", exact: true })
      .waitFor();
    const next = page.getByRole("button", { name: "Next", exact: true });
    await page.getByRole("radio").first().check();
    assert.equal(await next.isDisabled(), true);
    const reason = page.getByLabel("Verification or exclusion reason");
    await reason.fill("Verified exact customer");
    await shot("customers");
    await page.evaluate(() => window.fixtureFailure());
    await next.click();
    await page.getByRole("alert").waitFor();
    assert.equal(await reason.inputValue(), "Verified exact customer");
    assert.equal(await next.isDisabled(), true);
    await page
      .getByRole("button", { name: "Refresh review", exact: true })
      .click();
    await next.click();
    await page
      .getByRole("heading", { name: "Suppliers", exact: true })
      .waitFor();
    await page
      .getByRole("radio", { name: "Create new supplier", exact: true })
      .check();
    await reason.fill("New verified supplier");
    await shot("suppliers");
    await next.click();
    await page
      .getByRole("heading", { name: "Products", exact: true })
      .waitFor();
    await page
      .getByRole("radio", { name: "Don’t sync this item", exact: true })
      .check();
    await reason.fill("Item is outside this store");
    await shot("products");
    await next.click();
    await page
      .getByRole("heading", { name: "Accounting mappings", exact: true })
      .waitFor();
    await shot("mappings");
    await page
      .getByRole("combobox", { name: "Sales account", exact: true })
      .selectOption("");
    assert.equal(
      await page
        .getByRole("button", { name: "Connect", exact: true })
        .isDisabled(),
      true,
    );
    await page
      .getByRole("combobox", { name: "Sales account", exact: true })
      .selectOption("Sales Accounts");
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await page
      .getByRole("heading", { name: "ERP Connections", exact: true })
      .waitFor();
    await page.getByText("Connected", { exact: true }).waitFor();
    await shot("connected");
    assert.equal(await page.getByRole("combobox").count(), 0);
    assert.equal(
      await page.getByText("Sync & reconciliation", { exact: true }).count(),
      0,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await shot("connected-mobile");
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
    );
    await page.setViewportSize({ width: 1080, height: 740 });
    await page.getByLabel("TallyPrime actions").click();
    await page.getByRole("button", { name: "Disconnect", exact: true }).click();
    await page.getByText("Not connected", { exact: true }).waitFor();
    await page.evaluate(() => window.fixtureDiscoveryFailure());
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await page
      .getByRole("heading", { name: "TallyPrime not found", exact: true })
      .waitFor();
    assert.equal(
      await page
        .getByText("Diagnostic-only: private port 9000 unavailable", {
          exact: true,
        })
        .isVisible(),
      false,
    );
    await shot("not-found");
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page
      .getByRole("heading", { name: "Select Tally company", exact: true })
      .waitFor();
    assert.equal(await page.getByRole("radio", { checked: true }).count(), 1);
    await page.getByLabel("Back to ERP connections").click();
    await page
      .getByRole("button", { name: "Printers & Queue", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Add printer", exact: true })
      .first()
      .click();
    await page.getByRole("dialog").waitFor();
    await page.getByRole("radio").check();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Add printer", exact: true })
      .click();
    await page.getByText("Fixture Zebra ZD420", { exact: true }).waitFor();
    await page.getByRole("tab", { name: /Failed/ }).click();
    await page
      .getByRole("heading", { name: "No matching jobs", exact: true })
      .waitFor();
    await page
      .getByRole("button", { name: "Bridge settings", exact: true })
      .click();
    await page.getByText("Native engine version", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    const calls = await page.evaluate(() => window.fixtureCalls);
    assert.equal(calls.filter((c) => c.operation === "complete").length, 1);
    assert.ok(calls.every((c) => !("entityId" in c)));
    console.log(
      "Guided renderer fixtures passed: code-only pairing, gated navigation, companies, customer recovery, supplier creation, product exclusion, required mappings, connected state, responsive layout and printer regression. Simulated adapters; no hardware or accounting writes.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
