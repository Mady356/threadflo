const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1040, height: 680 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("dialog", (dialog) => dialog.accept());
  await page.addInitScript(() => {
    let paired = false, available = false;
    const printers = [];
    const native = [
      { systemName: "Microsoft Print to PDF", driver: "Document printer", status: "online" },
      { systemName: "ZDesigner ZD421", driver: "Thermal label driver", status: "online" },
      { systemName: "Shipping desk", driver: "Office printer driver", status: "online" },
    ];
    const completed = { id: "doc", title: "Print document", printerName: "Removed office printer", rawStatus: "completed", printerArchived: true };
    const job = { id: "labels", title: "Print labels", subtitle: "Barcode labels · PUR-1042", rawStatus: "failed", printerName: "ZDesigner ZD421", printKind: "labels", progress: { done: 2, total: 12 }, remaining: 10, reviewToken: "fixture-token" };
    const test = { id: "sample", title: "Test print", rawStatus: "completed", printKind: "test", reviewToken: "fixture-test-token" };
    const view = (row) => ({ startedAt: "2026-10-21T19:08:00Z", status: "Queued", remaining: null, ...row });
    window.sent = [];
    window.showInstalledPrinters = () => { available = true; };
    window.threadfloBridge = {
      status: async () => ({ paired, online: paired, version: "0.5.2", businessName: "Fixture Textiles", deviceName: "Windows counter", printers: available ? native : [] }),
      workspace: async () => ({ printers, jobs: job.rawStatus === "failed" ? [view(job)] : [], connections: [] }),
      pair: async (code) => { if (code === "TF-AAA-AAA") throw Error("Expired pairing code"); paired = true; },
      unpair: async () => { paired = false; },
      discover: async () => {},
      addPrinter: async (name, purpose) => {
        printers.push({ id: name, name, systemName: name, purpose, purposeLabel: purpose === "labels" ? "Barcode / label printer" : "Invoice / document printer", online: true, statusLabel: "Connected" });
      },
      printerEdit: async (id, field, value) => {
        const printer = printers.find((p) => p.id === id);
        printer[field] = value;
        window.sent.push(["edit", id, field, value]);
      },
      printerAction: async (id, operation) => {
        window.sent.push([operation, id]);
        if (operation === "remove") printers.splice(printers.findIndex((p) => p.id === id), 1);
        return { jobId: test.id };
      },
      printQueue: async (which, cursor) => which === "test" ? { jobs: [view(test)], nextCursor: null } :
        cursor === "first" ? { jobs: [view(completed)], nextCursor: "older" } :
          { jobs: [view({ id: "older", title: "Earlier label job", rawStatus: "cancelled" })], nextCursor: null },
      printLabelPage: async () => ({labels: Array.from({length:12},(_,index)=>({
        index,barcode:"TF-"+String(1201+index).padStart(7,"0"),detail:"Cotton kurta · Navy"
      })),total:12,next:null}),
      reprintLabels: async (id,token,selection) => {window.sent.push(["selected",id,token,selection]); job.rawStatus="completed"; return {jobId:"child"};},
      printReview: async (id, token, operation) => {
        window.sent.push([operation, id, token]);
        if (id === job.id) job.rawStatus = "queued";
      },
    };
  });
  const shot = async (id) => {
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.screenshot({ animations: "disabled", path: path.join(process.env.BRIDGE_SCREENSHOT_DIR || os.tmpdir(), `desktop-${id}.png`) });
  };
  const button = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
  const heading = (name) => page.getByRole("heading", { name, exact: true });
  try {
    await page.goto(pathToFileURL(path.join(__dirname, "../dist/index.html")).href);
    assert.equal(await page.title(), "Threadflo Bridge");
    await heading("Set up this computer").waitFor();
    await shot("2915-10503");
    await button("Pair this computer").click();
    const connect = button("Connect"), back = button("Back");
    const [connectBox, backBox] = await Promise.all([connect.boundingBox(), back.boundingBox()]);
    assert.equal(connectBox.width, 180);
    assert.equal(backBox.width, 90);
    assert(Math.abs(connectBox.y - backBox.y) <= 2, "Pairing actions share a centered row");
    await shot("2915-10511");
    await page.getByLabel("Pairing code").fill("TF-AAA-AAA");
    await button("Connect").click();
    await page.getByRole("alert").waitFor();
    await shot("2915-10526");
    await page.getByLabel("Pairing code").fill("TF-7XQ-9MP");
    await button("Try again").click();
    await heading("Bridge connected").waitFor();
    await shot("2915-10542");
    await button("Done").click();
    await heading("Printers & Queue").waitFor();
    assert.equal(await page.getByRole("navigation").getByRole("button").count(), 2);
    await button("+ Add printer").click();
    await heading("No available printers").waitFor();
    await shot("2915-9823");
    await page.evaluate(() => window.showInstalledPrinters());
    await button("Refresh printers").click();
    await heading("Available printers").waitFor();
    await button(/^Microsoft Print to PDF/).click();
    await shot("2915-9584");
    await button(/^Invoices \/ documents/).click();
    await back.click();
    await button("+ Add printer").click();
    await page.getByText("Added", {exact:true}).waitFor();
    assert.equal((await button("Refresh").boundingBox()).width, 110);
    await shot("2915-9539");
    await button(/^ZDesigner ZD421/).click();
    await button(/^Barcode labels/).click();
    await page.getByText("Added", { exact: true }).nth(1).waitFor();
    await page.getByText("Barcode labels", {exact:true}).waitFor();
    await button(/^Shipping desk/).waitFor();
    await shot("2921-9912");
    await button("Back").click();
    await shot("2908-51348");
    for (const width of [1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 760 });
      await shot(`queue-${width}`);
    }
    await page.setViewportSize({ width: 1040, height: 680 });
    await button(/^ZDesigner ZD421/).click();
    await heading("Barcode printer").waitFor();
    await shot("2915-9627");
    await button(/^Printer name/).click();
    await page.getByLabel("Printer name").fill("Labels counter");
    await button("Save name").click();
    await button("Test print").click();
    await page.getByText("A sample label will be sent to ZDesigner ZD421.", {exact:true}).waitFor();
    assert.equal((await button("Cancel").boundingBox()).width, 90);
    await shot("2915-9671");
    await button("Print test label").click();
    await page.getByRole("heading", { name: "Sent to printer", exact: true }).waitFor();
    await shot("2915-9698");
    await button("Did not print").click();
    await heading("Barcode printer").waitFor();
    await button("Back").click();
    await button(/^Print labels/).click();
    await page.getByText("12 labels", {exact:true}).waitFor();
    await shot("2915-9731");
    const jobStatus = page.getByLabel("Status and print job actions");
    await jobStatus.click();
    await button("Close without reprinting").waitFor();
    await button("Review whole batch or remainder").click();
    await button("Reprint 12 labels").waitFor();
    await button(/^Only what may not have printed/).click();
    await button("Reprint 10 labels").waitFor();
    await button("Cancel").click();
    await button("Review reprint").click();
    assert.equal(await button("Reprint 0 labels").isEnabled(),false);
    await button(/^TF-0001201/).click();
    await button(/^TF-0001202/).click();
    await button("Cancel").click();
    assert.equal((await page.evaluate(()=>window.sent)).filter(row=>row[0]==="selected").length,0);
    await button("Review reprint").click();
    await button(/^TF-0001201/).click();
    await button(/^TF-0001202/).click();
    assert.equal(await button(/^TF-0001203/).getAttribute("aria-pressed"),"false");
    await shot("2915-9777");
    await button("Reprint 2 labels").click();
    await page.getByText("No pending print jobs", { exact: true }).waitFor();
    await shot("2910-9527");
    await button("History").click();
    await page.getByText("Removed office printer", { exact: false }).waitFor();
    await shot("2910-9495");
    await button("Load older jobs").click();
    await page.getByText("Earlier label job", { exact: true }).waitFor();
    await button("Back to queue").click();
    await button(/^Labels counter/).click();
    await button("Remove printer").click();
    await heading("Remove Labels counter?").waitFor();
    await button("Remove printer").click();
    await heading("Printers & Queue").waitFor();
    await button("Bridge settings").click();
    await shot("2915-10551");
    await button("Unpair this computer").click();
    await shot("2915-10593");
    await button("Unpair").click();
    await heading("Set up this computer").waitFor();
    assert.deepEqual(await page.evaluate(() => window.sent), [
      ["edit", "ZDesigner ZD421", "name", "Labels counter"], ["test", "ZDesigner ZD421"], ["missing", "sample", "fixture-test-token"],
      ["selected", "labels", "fixture-token","0300"], ["remove", "ZDesigner ZD421"],
    ]);
    assert.deepEqual(errors, []);
    console.log("Desktop print and device fixtures passed at 1024, 1280 and 1440px.");
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
