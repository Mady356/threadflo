// Browser plugin not available. Actual purchase export component with an
// isolated response-loss/recovery fixture; no network or financial writes.
const assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
const { pathToFileURL } = require("node:url"),
  { build } = require("esbuild"),
  { chromium } = require("playwright");
(async () => {
  const root = path.resolve(__dirname, "../.."),
    temp = await fs.mkdtemp(
      path.join(os.tmpdir(), "threadflo-purchase-export-ui-"),
    );
  const browser = await chromium.launch();
  try {
    await build({
      absWorkingDir: root,
      alias: { "@": root },
      tsconfigRaw: { compilerOptions: { jsx: "react-jsx" } },
      stdin: {
        resolveDir: root,
        loader: "tsx",
        contents: `
      import React from 'react';import {createRoot} from 'react-dom/client';
      import {PurchaseTallyExport} from './components/threadflo/purchase-entry/PurchaseTallyExport';
      import './components/threadflo/threadflo.css';import './components/threadflo/purchase-entry/purchase-entry.css';
      let reads=0,accepted=false;window.fixtureCalls=[];
      window.fetch=async(_url,options={})=>{
        if(!options.body){
          window.fixtureCalls.push({statusOnly:true});
          if(location.hash==='#automatic')return {ok:true,json:async()=>++reads===1?{state:'automatic',automatic:true,status:'pending',company:'Fixture Tally Company'}:{state:'export',automatic:true,status:'completed',jobId:'same-job',company:'Fixture Tally Company'}};
          return {ok:true,json:async()=>accepted?{state:'export',status:'completed',jobId:'same-job',company:'Fixture Tally Company'}:{state:'manual',automatic:false,status:'not_queued',company:'Fixture Tally Company'}};
        }
        const body=JSON.parse(options.body);window.fixtureCalls.push(body);
        if(location.hash==='#mapping')return {ok:false,json:async()=>({error:'Choose the purchase account and input GST ledgers in Threadflo Bridge first.'})};
        if(location.hash==='#present')return {ok:true,json:async()=>({state:'already_present',status:'review',company:'Fixture Tally Company'})};
        if(body.confirm){accepted=true;throw Error('Response lost. Check saved status before continuing.');}
        const result=accepted?{state:'export',status:'completed',jobId:'same-job',company:'Fixture Tally Company'}:++reads===1?{state:'check',status:'queued',checkJobId:'check',company:'Fixture Tally Company'}:{state:'ready',checkJobId:'check',company:'Fixture Tally Company',invoice:'TEST-P-1',supplier:'Fixture Supplier',quantity:2,total:210};
        return {ok:true,json:async()=>result};
      };
      createRoot(document.getElementById('root')).render(<main className="tf-app"><section className="pe-design pe-posted"><h1>Purchase posted</h1><PurchaseTallyExport purchaseId="fixture-purchase"/></section></main>);
    `,
      },
      outfile: path.join(temp, "app.js"),
      bundle: true,
      platform: "browser",
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
    });
    await fs.writeFile(
      path.join(temp, "index.html"),
      '<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>',
    );
    const page = await browser.newPage({
        viewport: { width: 1080, height: 740 },
      }),
      errors = [];
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error("Fixture page error:", e.message);
    });
    const url = pathToFileURL(path.join(temp, "index.html")).href;
    await page.goto(url);
    await page
      .getByRole("button", { name: "Export to Tally", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Send purchase to Tally" })
      .waitFor();
    assert.match(
      await page.getByRole("dialog").innerText(),
      /TEST-P-1.*Fixture Supplier/,
    );
    await page.getByRole("button", { name: "Send purchase to Tally" }).click();
    await page
      .getByRole("alert")
      .filter({ hasText: "Response lost" })
      .waitFor();
    assert.equal(
      await page
        .getByRole("button", { name: "Send purchase to Tally" })
        .count(),
      0,
      "unknown writes require a status refresh",
    );
    await page.getByRole("button", { name: "Check saved status" }).click();
    await page.getByText("Purchase sent to Tally.", { exact: true }).waitFor();
    assert.equal(
      await page.evaluate(
        () => window.fixtureCalls.filter((x) => x.confirm).length,
      ),
      1,
      "response loss never resubmits the financial write",
    );
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Close", exact: true })
      .last()
      .click();
    await page
      .getByRole("button", { name: "Sent to Tally", exact: true })
      .click();
    await page.getByText("Purchase sent to Tally.", { exact: true }).waitFor();
    assert.equal(
      await page.evaluate(
        () => window.fixtureCalls.filter((x) => x.confirm).length,
      ),
      1,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.getByRole("dialog").isVisible());
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.goto(url + "#present");
    await page.reload();
    await page
      .getByRole("button", { name: "Export to Tally", exact: true })
      .click();
    await page
      .getByText("A matching voucher is already in Tally.", { exact: false })
      .waitFor();
    assert.equal(
      await page
        .getByRole("button", { name: "Send purchase to Tally" })
        .count(),
      0,
    );
    await page.goto(url + "#mapping");
    await page.reload();
    await page
      .getByRole("button", { name: "Export to Tally", exact: true })
      .click();
    await page
      .getByRole("alert")
      .filter({ hasText: "input GST ledgers" })
      .waitFor();
    await page.setViewportSize({width:1080,height:740});
    await page.goto(url + "#automatic");await page.reload();
    await page.getByText("This purchase is queued for automatic Tally export.",{exact:true}).waitFor();
    await page.screenshot({path:path.join(os.tmpdir(),"threadflo-purchase-auto-status.png")});
    await page.getByRole("button",{name:"Sent to Tally",exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.fixtureCalls.filter(x=>!x.statusOnly).length),0,"automatic status requires no export click or browser write");
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:path.join(os.tmpdir(),"threadflo-purchase-auto-mobile.png")});
    assert.deepEqual(errors, []);
    console.log(
      "Purchase export UI passed: automatic status without clicks or writes, explicit recovery, lost-response recovery, one write, existing-voucher refusal, mapping errors and mobile layout.",
    );
  } finally {
    await browser.close();
    await fs.rm(temp, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
