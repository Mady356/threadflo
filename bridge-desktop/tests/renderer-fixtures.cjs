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
  await page.addInitScript(() => {
    let added = false, connected = false, automation = false;
    const printer = {
      id: "fixture-printer",
      name: "Fixture Zebra ZD420",
      systemName: "Fixture ZDesigner",
      purpose: "labels",
      purposeLabel: "Product labels",
      online: true,
      statusLabel: "Connected",
      deviceId: "fixture-device",
    };
    window.threadfloBridge = {
      preview: true,
      previewLabel:
        "SIMULATED UI FIXTURES · not hardware or accounting verification",
      status: async () => ({
        paired: true,
        online: true,
        version: "SIMULATED",
        desktopVersion: "SIMULATED",
        server: "https://staging.threadflo.example/api/bridge",
        deviceId: "fixture-device",
        osVersion: "Windows 11",
        lastContact: 1791720000,
        tallyReachable: connected,
        tallyCompany: connected ? "Fixture Textiles" : undefined,
        tallyCompanyGuid: connected ? "fixture-company-123" : undefined,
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
        jobs: added
          ? [
              {
                id: "fixture-job",
                title: "Fixture job slip",
                subtitle: "JI/TEST",
                startedAt: "2026-10-11T12:00:00Z",
                rawStatus: "completed",
                status: "Completed",
                progress: { done: 1, total: 1 },
                printerName: printer.name,
              },
            ]
          : [],
        connections: connected ? [{id:"fixture-tally",provider:"tally",config:{company:"Fixture Textiles",companyGuid:"fixture-company-123"},statusLabel:"Connected"}] : [],
      }),
      discover: async () => {},
      addPrinter: async () => {
        added = true;
      },
      printerAction: async () => {},
      disconnectErp: async () => {},
      pair: async () => {},
      unpair: async () => {},
      tallyDiscover: async () => {
        await new Promise((r) => setTimeout(r, 900));
        return {
          xml: '<ENVELOPE><BODY><DATA><COLLECTION><COMPANY NAME="Fixture Textiles"><NAME>Fixture Textiles</NAME><GUID>fixture-company-123</GUID></COMPANY><COMPANY NAME="Fixture Retail"><GUID>fixture-company-456</GUID></COMPANY></COLLECTION></DATA></BODY></ENVELOPE>',
        };
      },
      tallyConnect: async () => {connected=true;},
      tallyReview: async (_id, operation, payload) => {
        if(operation === "automation") automation=JSON.parse(payload).enabled;
        return {identity:{rows:[],pending:0,baseline:{id:"fixture-baseline"}},receipts:[],outbox:[],jobs:[],mappings:[],branches:[{id:"fixture-branch",name:"Fixture branch"}],automation:{enabled:automation,company_entity_id:"fixture-branch"}};
      },
    };
  });
  try {
    await page.goto(
      pathToFileURL(path.resolve(__dirname, "../dist/index.html")).href,
    );
    await page.getByRole("heading", { name: "No printer connected" }).waitFor();
    await page.screenshot({
      path: path.join(os.tmpdir(), "bridge-fixture-empty.png"),
    });
    await page
      .getByRole("button", { name: "Add printer", exact: true })
      .first()
      .click();
    await page.getByRole("dialog").waitFor();
    await page.screenshot({
      path: path.join(os.tmpdir(), "bridge-fixture-modal.png"),
    });
    await page.getByRole("radio").check();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Add printer", exact: true })
      .click();
    await page.getByText("Fixture Zebra ZD420", { exact: true }).waitFor();
    await page.screenshot({
      path: path.join(os.tmpdir(), "bridge-fixture-connected.png"),
    });
    await page.getByRole("tab", { name: /Failed/ }).click();
    await page.getByRole("heading", { name: "No matching jobs" }).waitFor();
    await page
      .getByRole("button", { name: "ERP Connection", exact: true })
      .click();
    await page.screenshot({
      path: path.join(os.tmpdir(), "bridge-fixture-erp.png"),
    });
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await page
      .getByRole("heading", { name: "Find TallyPrime", exact: true })
      .waitFor();
    await page.screenshot({
      path: path.join(os.tmpdir(), "bridge-fixture-discovery.png"),
    });
    await page
      .getByRole("heading", { name: "Select company", exact: true })
      .waitFor();
    assert.equal(await page.getByRole("radio", { checked: true }).count(), 0);
    await page.getByRole("radio").first().check();
    await page.screenshot({
      path: path.join(os.tmpdir(), "bridge-fixture-company.png"),
    });
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("heading", { name: "Connection saved" }).waitFor();
    await page.getByRole("button", {name:"Done",exact:true}).click();
    await page.getByRole("button", {name:"Manage",exact:true}).click();
    await page.getByRole("heading", {name:"Sync & reconciliation"}).waitFor();
    page.on("dialog", d=>d.accept());
    await page.getByRole("button", {name:"Enable automatic sync",exact:true}).click();
    await page.getByRole("button", {name:"Pause automatic sync",exact:true}).waitFor();
    await page.screenshot({path:path.join(os.tmpdir(),"bridge-fixture-review.png")});
    await page.getByRole("button", {name:"Close dialog"}).click();
    await page.getByRole("button", {name:"Bridge settings"}).click();
    await page.getByText("Native engine version", {exact:true}).waitFor();
    await page.getByText("Windows 11", {exact:true}).waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "Seven shared-renderer fixture states passed, including explicit automation opt-in. SIMULATED adapters; no hardware or financial writes.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
