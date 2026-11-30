// Browser plugin not available. Actual shop UI, simulated API, no ERP effects.
const assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os");
const { build } = require("esbuild"),
  { chromium } = require("playwright"),
  { pathToFileURL } = require("node:url");
(async () => {
  const root = path.resolve(__dirname, "../.."),
    temp = await fs.mkdtemp(path.join(os.tmpdir(), "threadflo-shop-ui-")),
    browser = await chromium.launch();
  try {
    await build({
      absWorkingDir: root,
      stdin: {
        resolveDir: root,
        loader: "tsx",
        contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {DesktopWorkspace} from './components/bridge/desktop/DesktopWorkspace';
 window.calls=[];let accepted=null,approved=false;const row={source_id:'customer-guid',source_version:'1',dataset:'ledgers',name:'Fixture Customer',data:{GUID:'customer-guid',PARENT:'Sundry Debtors',CLOSINGBALANCE:'-55.00'}};
 const state=()=>({run:{id:'fixture-run',as_of:'2026-10-01',status:approved?'approved':'ready',issue:null,report:{hash:'report',blocking:0,counts:{ledgers:1,vouchers:8},balances:[{sourceId:'customer-guid',name:'Fixture Customer',kind:'customer',closing:-55,billTotal:-55,onAccount:0}],inventory:[],links:[{remoteId:'threadflo-original',state:'linked'}],issues:[]}},runs:[{id:'fixture-run',as_of:'2026-10-01',status:approved?'approved':'ready'}],tasks:[{status:'completed'}],rows:[row],next:null,branches:[{id:'branch',name:'Fixture branch'}]});
 const adapter={status:async()=>({paired:true,online:true,version:'0.5.1',printers:[]}),workspace:async()=>({printers:[],jobs:[],connections:[{id:'fixture-connection',provider:'tally',config:{company:'Fixture Textiles'},status:'connected',statusLabel:'Connected',setupComplete:true,syncEnabled:true}]}),tallyReview:async(id,op,payload)=>{const p=JSON.parse(payload);window.calls.push({op,p});if(op==='shopRead')return state();if(op==='shopScan'){if(!accepted){accepted=p.requestId;throw Error('Response lost after scan accepted');}accepted=p.requestId;return {id:accepted};}if(op==='shopApprove'){approved=true;return {runId:'fixture-run'};}if(op==='search')return [{id:'existing',name:'Fixture Customer'}];if(op==='shopMaster')return {id:'existing'};throw Error('Unsupported fixture operation '+op);}};
 createRoot(document.getElementById('root')).render(<DesktopWorkspace adapter={adapter} initialTab="erp"/>);`,
      },
      bundle: true,
      platform: "browser",
      jsx: "automatic",
      outfile: path.join(temp, "app.js"),
      tsconfig: path.join(root, "tsconfig.json"),
    });
    await fs.writeFile(
      path.join(temp, "index.html"),
      `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${pathToFileURL(path.join(root,"bridge-desktop/dist/renderer.css")).href}"></head><body><div id="root"></div><script src="app.js"></script></body></html>`,
    );
    const page = await browser.newPage({viewport:{width:1040,height:680}}),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(pathToFileURL(path.join(temp, "index.html")).href);
    await page.getByRole("button", { name: /^TallyPrime Fixture Textiles/ }).click();
    await page.getByRole("button", { name: /^Historical records/ }).click();
    const approve = page.getByRole("button",{name:"Import records",exact:true});
    await approve.waitFor();
    assert.equal(await approve.isEnabled(),false);
    assert((await approve.boundingBox()).y + (await approve.boundingBox()).height <= 680);
    await page.getByRole("button",{name:"Review balances and source records"}).click();
    await page.getByLabel("Saved shop scan").waitFor();
    await page.getByRole("button",{name:"Back",exact:true}).click();
    await page.evaluate(()=>document.fonts.ready);
    if (process.env.BRIDGE_SCREENSHOT_DIR)
      await page.screenshot({ path: path.join(process.env.BRIDGE_SCREENSHOT_DIR, "bridge-2915-10055.png") });
    await page.getByRole("heading", {name:"Review import",exact:true}).waitFor();
    await page.getByText("Scan another snapshot", {exact:true}).click();
    await page
      .getByRole("button", { name: "Read existing shop", exact: true })
      .click();
    await page
      .getByRole("alert")
      .filter({ hasText: "Response lost" })
      .waitFor();
    await page
      .getByRole("button", { name: "Read existing shop", exact: true })
      .click();
    let scans = await page.evaluate(() =>
      window.calls.filter((c) => c.op === "shopScan"),
    );
    assert.equal(scans.length, 2);
    assert.equal(scans[0].p.requestId, scans[1].p.requestId);
    await page
      .getByRole("checkbox", { name: "Reviewed shop snapshot" })
      .check();
    await page
      .getByRole("button", { name: "Import records" })
      .click();
    await page.getByRole("status").filter({ hasText: "approved" }).waitFor();
    await page
      .getByRole("button", { name: "Fixture Customer · customer-guid" })
      .click();
    await page.getByLabel("Master import branch").selectOption("branch");
    await page
      .getByRole("button", { name: "Find existing", exact: true })
      .click();
    await page
      .getByLabel("Existing shop master", { exact: true })
      .selectOption("existing");
    page.on("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Save verified master" }).click();
    await page.waitForFunction(() =>
      window.calls.some((c) => c.op === "shopMaster"),
    );
    assert.equal(
      (
        await page.evaluate(() =>
          window.calls.find((c) => c.op === "shopMaster"),
        )
      ).p.target,
      "existing",
    );
    await page
      .getByRole("button", { name: "Read existing shop", exact: true })
      .click();
    await page.waitForFunction(
      () => window.calls.filter((c) => c.op === "shopScan").length === 3,
    );
    scans = await page.evaluate(() =>
      window.calls.filter((c) => c.op === "shopScan"),
    );
    assert.notEqual(
      scans[2].p.requestId,
      scans[0].p.requestId,
      "An acknowledged completed scan can be intentionally refreshed on the same date",
    );
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({
        path: path.join(temp, "shop-" + width + ".png"),
        fullPage: true,
      });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        "horizontal overflow " + width,
      );
    }
    assert.deepEqual(errors, []);
    console.log(
      "Shop browser fixture passed: read, lost-response replay, reviewed baseline, existing-master link, desktop/mobile and runtime checks",
    );
    console.log("Screenshots: " + temp);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
