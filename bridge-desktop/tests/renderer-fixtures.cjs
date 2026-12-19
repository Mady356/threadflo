const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1040, height: 680 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (["error", "warning"].includes(m.type())) errors.push(m.text());
  });
  page.on("dialog", (d) => d.accept());
  await page.addInitScript(() => {
    let connectionNeedsAttention = false, failSetup = false;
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
    const payments = new Map();
    ledgers.push({ name: "Cash drawer", parent: "Cash-in-hand" }, { name: "Trading bank", parent: "Bank Accounts" });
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
    let zoho = null;
    window.fixtureZoho = (label,company=null,sync=null) => { zoho = {label, configured:label !== "Setup unavailable", company, sync}; };
    window.fixtureCalls = [];
    window.fixtureAmbiguousSales = () => {
      ledgers.splice(0, 1, {name:"Retail Sales",parent:"Sales Accounts"}, {name:"Retail Sales GST",parent:"Sales Accounts"});
    };
    window.fixtureSetupFailure = () => { failSetup = true; };
    window.fixtureConnectionAttention = () => { connectionNeedsAttention = true; };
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
        zoho,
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
                statusLabel: connectionNeedsAttention ? "Needs attention" : "Connected",
                status: connectionNeedsAttention ? "needs_attention" : "connected",
                syncEnabled: automation,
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
        if (operation === "read" && failSetup) { failSetup = false; throw Error("Fixture ledger read unavailable"); }
        if (operation === "shopRead") return { run: null, runs: [], rows: [], tasks: [], branches: [] };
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
        if (operation === "paymentMappings") {
          assertPaymentRequest(p);
          for (const {localKey, remoteValue} of p.mappings) payments.set(localKey, remoteValue);
        }
        function assertPaymentRequest(request) {
          if (!request.confirm || request.mappings.length !== 4 ||
              request.mappings.some(row => row.remoteValue && !ledgers.some(ledger => ledger.name === row.remoteValue))) {
            throw Error("Invalid payment destination");
          }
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
          mappings: Array.from(payments, ([local_key, remote_value]) => ({ kind: "payment_ledger", local_key, remote_value })),
          automation: automation ? { enabled: true } : null,
        });
      },
    };
  });
  const shot = async (name) => {
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({animations:"disabled", path:path.join(process.env.BRIDGE_SCREENSHOT_DIR || os.tmpdir(), `bridge-${name}.png`)});
  };
  try {
    await page.goto(
      pathToFileURL(path.resolve(__dirname, "../dist/index.html")).href,
    );
    assert.equal(await page.title(), "Threadflo Bridge");
    await page.getByRole("button", { name: "Pair this computer", exact: true }).click();
    await page
      .getByRole("heading", { name: "Pair this computer", exact: true })
      .waitFor();
    assert.equal(await page.getByRole("navigation").count(), 0);
    assert.equal(await page.getByRole("textbox").count(), 1);
    await shot("pairing");
    await page.getByLabel("Pairing code").fill("TF-7XQ-9MP");
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await page
      .getByRole("heading", { name: "Bridge connected", exact: true })
      .waitFor();
    await shot("paired");
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await page.getByRole("button", { name: "ERP Connections", exact: true }).click();
    await page
      .getByRole("heading", { name: "ERP Connections", exact: true })
      .waitFor();
    await shot("2908-51395");
    await page.getByRole("button", { name: /^Zoho Books/ }).click();
    const zoho = page.getByRole("link", {
      name: "Open Threadflo settings",
      exact: true,
    });
    assert.equal(
      await zoho.getAttribute("href"),
      "https://app.threadflo.in/more/settings/bridge/zoho",
    );
    assert.equal(await zoho.getAttribute("target"), "_blank");
    // Exercise the installed renderer with real workspace status transitions. The
    // owner browser destination is checked locally without opening a provider.
    await page.evaluate(() => {
      document.addEventListener("click", event => {
        if (event.target.closest('a[target="_blank"]')) event.preventDefault();
      }, true);
      window.fixtureZoho("Not connected");
    });
    const connectZoho = page.getByRole("link",{name:"Connect Zoho Books"});
    await connectZoho.waitFor({timeout:20000});
    assert.equal(await connectZoho.getAttribute("href"),"https://app.threadflo.in/more/settings/bridge/zoho");
    await shot("2973-98613");
    await connectZoho.click();
    await page.getByRole("heading",{name:"Waiting for authorization"}).waitFor();
    assert.equal(await page.getByRole("link",{name:"Open Zoho again"}).getAttribute("href"),"https://app.threadflo.in/more/settings/bridge/zoho");
    await shot("2973-98635");
    await page.getByRole("button",{name:"Cancel",exact:true}).click();
    await connectZoho.waitFor();
    await connectZoho.click();
    await page.evaluate(() => window.fixtureZoho("Setup unavailable"));
    await page.getByRole("heading",{name:"Setup unavailable"}).waitFor({timeout:20000});
    await shot("2973-98702");
    await page.evaluate(() => window.fixtureZoho("Connected","Fixture Textiles","Setup incomplete"));
    await page.getByRole("button",{name:"Try again",exact:true}).click();
    await page.getByText("Connected",{exact:true}).first().waitFor();
    const mapping = page.getByRole("link",{name:/Account mapping/});
    assert.equal(await mapping.getAttribute("href"),"https://app.threadflo.in/more/settings/bridge/zoho");
    await page.getByText("Fixture Textiles",{exact:true}).waitFor();
    await shot("2973-98678");
    await page.evaluate(() => window.fixtureZoho("Connected","Fixture Textiles","Active for configured store"));
    const pause = page.getByRole("link",{name:"Pause sync"});
    await pause.waitFor({timeout:20000});
    for (const action of [pause,page.getByRole("link",{name:/Accounting setup/}),page.getByRole("link",{name:/Sync activity/})]) {
      assert.equal(await action.getAttribute("href"),"https://app.threadflo.in/more/settings/bridge/zoho");
      assert.equal(await action.getAttribute("target"),"_blank");
    }
    await shot("2973-99379");
    await page.getByRole("button",{name:"Disconnect",exact:true}).click();
    await page.getByRole("heading",{name:"Disconnect Fixture Textiles?",exact:true}).waitFor();
    await shot("2973-99457");
    assert.equal(await page.getByRole("link",{name:"Disconnect",exact:true}).getAttribute("href"),"https://app.threadflo.in/more/settings/bridge/zoho");
    await page.getByRole("button",{name:"Cancel",exact:true}).click();
    await pause.waitFor();


    assert.equal(
      await page.getByText("QuickBooks", { exact: true }).count(),
      0,
    );
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: /^TallyPrime/ }).click();
    const endpoint = page.getByLabel("Local TallyPrime connection");
    assert.equal(await endpoint.locator("dd").allTextContents().then(values => values.join(":")), "127.0.0.1:9000");
    await shot("2915-9850");
    await page.getByRole("button", { name: "Test connection", exact: true }).click();
    await page
      .getByRole("status").filter({ hasText: "Finding TallyPrime" })
      .waitFor();
    await shot("discovery");
    await page
      .getByRole("heading", { name: "Select company", exact: true })
      .waitFor();
    assert.equal(await page.getByRole("radio", { checked: true }).count(), 0);
    assert.equal(
      await page.getByText("private-company-guid", { exact: true }).count(),
      0,
    );
    await page.getByRole("radio").first().check();
    await shot("2915-9881");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("heading", { name: "Preparing accounting setup", exact: true }).waitFor();
    await shot("2923-9960");
    await page.getByRole("button", { name: /^Customers, suppliers and items/ }).waitFor();
    await shot("2915-9916");
    await page.getByRole("button", { name: /^Customers, suppliers and items/ }).click();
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
    await shot("2923-9984");
    await page.getByRole("button", { name: "Review & continue", exact: true }).click();
    await page.getByRole("heading", { name: "Review all mappings", exact: true }).waitFor();
    const paymentGroup = page.getByRole("button", { name: /^Payment accounts/ });
    await paymentGroup.click();
    for (const [method, destination] of [["Cash", "Cash drawer"], ["UPI", "Trading bank"]]) {
      await page.getByRole("button", { name: new RegExp("^" + method + " Not configured") }).click();
      await page.getByRole("button", { name: new RegExp("^" + destination + " ") }).click();
    }
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await page.getByRole("button", { name: /Payment accounts Cash drawer · Trading bank/ }).waitFor();
    await shot("2923-10017");
    await page.getByRole("button", { name: /^Sales and purchases/ }).click();
    await page.getByRole("button", { name: /^Sales account/ }).click();
    await shot("2915-9973");
    await page.getByRole("button", { name: /^Sales Accounts/ }).click();
    await page.getByRole("button", { name: "Confirm selection", exact: true }).click();
    await page.getByRole("button", { name: "Back to mappings", exact: true }).click();
    await page.getByRole("button", { name: "Approve mappings", exact: true }).click();
    await page.getByRole("heading", { name: "Review synchronization", exact: true }).waitFor();
    await page.getByText("Threadflo Test Textiles", {exact:true}).waitFor();
    await shot("2915-10101");
    await page.getByRole("button", { name: /^Historical records/ }).click();
    await page.getByRole("heading", { name: "Import historical records", exact: true }).waitFor();
    await page.getByRole("button", { name: "Review import", exact: true }).waitFor();
    await page.getByLabel("From date", { exact: true }).waitFor();
    await page.getByLabel("To date", { exact: true }).waitFor();
    await shot("2915-10011");
    await shot("2973-99062");
    await page.getByRole("button", { name: "Skip for now", exact: true }).click();
    await page.getByRole("heading", { name: "Review synchronization", exact: true }).waitFor();
    await page.getByRole("button", {name: /Historical records.*Skipped/}).waitFor();
    await shot("2973-99117");
    await page.getByRole("button", { name: "Enable sync", exact: true }).click();
    await page.getByRole("heading", { name: "TallyPrime", exact: true }).waitFor();
    await page.getByText("Connected", { exact: true }).waitFor();
    await shot("2915-10145");
    await page.getByRole("button", {name:/^Accounting setup/}).click();
    await page.getByRole("button", {name:/^Suggested mappings/}).click();
    await paymentGroup.click();
    await page.getByRole("button", { name: /^Cash/ }).waitFor();
    await page.getByRole("button", {name:/^UPI Trading bank/}).waitFor();
    assert.equal(await page.getByRole("button", {name:/^Bank transfer/}).isVisible(), true);
    await shot("2923-10315");
    await page.locator(".bd-actions").getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", {name: "Finish later",exact:true}).click();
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
    await page.setViewportSize({ width: 1040, height: 680 });
    await page.evaluate(() => window.fixtureAmbiguousSales());
    await page.getByRole("button", {name:/^Accounting setup/}).click();
    await page.getByRole("heading", {name:"Needs attention · 1",exact:true}).waitFor();
    assert.equal(await page.getByRole("button", {name:"Review & continue",exact:true}).isDisabled(), true);
    await shot("one-ledger-choice");
    await page.getByRole("button", {name:/^Sales account/}).click();
    const search = page.getByLabel("Search ledgers");
    await search.fill("Retail");
    assert.equal(await page.getByRole("button", {name:/^Retail Sales/}).count(), 2);
    assert.equal(await page.getByRole("button", {name:"Confirm selection",exact:true}).isDisabled(), true);
    await search.blur();
    await shot("two-retail-ledgers");
    await page.getByRole("button", {name:/^Retail Sales GST/}).click();
    await page.getByRole("button", {name:"Confirm selection",exact:true}).click();
    await page.getByRole("heading", {name:"All required matches found",exact:true}).waitFor();
    await page.getByRole("button", {name:"Finish later",exact:true}).click();
    await page.evaluate(() => window.fixtureSetupFailure());
    await page.getByRole("button", { name: /^Accounting setup/ }).click();
    await page.getByRole("heading", { name: "Could not read accounting setup", exact: true }).waitFor();
    await shot("2923-10288");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.evaluate(() => window.fixtureConnectionAttention());
    await page.getByRole("heading", { name: "Check your connection", exact: true }).waitFor({ timeout: 15000 });
    await shot("2908-51423");
    await page.evaluate(() => window.fixtureZoho("Not connected"));
    await page.getByRole("button",{name:"Back",exact:true}).click();
    await page.getByRole("button",{name:/^Zoho Books.*Not connected.*Connect/}).waitFor({timeout:20000});
    await shot("2973-98519");
    await page.getByRole("button",{name:/^TallyPrime.*Needs attention/}).click();
    await page.getByRole("button",{name:/^Company.*Change/}).click();
    await page.getByText(/To choose a different company/).waitFor();
    await page.getByRole("button", { name: "Disconnect", exact: true }).click();
    await page.getByRole("heading", { name: "Disconnect TallyPrime" }).waitFor();
    await page.getByRole("button", { name: "Disconnect", exact: true }).click();
    await page.getByRole("button",{name:/^TallyPrime.*Not connected/}).waitFor();
    await page.evaluate(() => window.fixtureDiscoveryFailure());
    await page.getByRole("button", { name: /^TallyPrime/ }).click();
    await page.getByRole("button", { name: "Test connection", exact: true }).click();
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
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await page
      .getByRole("heading", { name: "Select company", exact: true })
      .waitFor();
    assert.equal(await page.getByRole("radio", { checked: true }).count(), 1);
    await page
      .getByRole("button", { name: "Printers & Queue", exact: true })
      .click();
    await page.getByRole("button", { name: "+ Add printer", exact: true }).click();
    await page.getByRole("button", { name: /^Fixture ZDesigner/ }).click();
    await page.getByRole("button", { name: /^Barcode labels/ }).click();
    await page.getByText("Added", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByText("Fixture Zebra ZD420", { exact: true }).waitFor();
    await page.getByText("No pending print jobs", { exact: true }).waitFor();
    await page
      .getByRole("button", { name: "Bridge settings", exact: true })
      .click();
    await page.getByText("Diagnostics & startup", { exact: true }).click();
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
