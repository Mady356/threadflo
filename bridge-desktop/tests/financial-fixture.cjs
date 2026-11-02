// Browser plugin not available. Real payment/status components, simulated API;
// no production credentials, network, money or stock effects.
const assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
const { pathToFileURL } = require("node:url"),
  { build } = require("esbuild"),
  { chromium } = require("playwright");
(async () => {
  const root = path.resolve(__dirname, "../.."),
    temp = await fs.mkdtemp(path.join(os.tmpdir(), "threadflo-financial-ui-")),
    browser = await chromium.launch();
  try {
    await build({
      absWorkingDir: root,
      tsconfigRaw: {
        compilerOptions: {
          jsx: "react-jsx",
          baseUrl: root,
          paths: { "@/*": ["./*"] },
        },
      },
      stdin: {
        resolveDir: root,
        loader: "tsx",
        contents: `
 import React from 'react';import {createRoot} from 'react-dom/client';
 import {SupplierPayments} from './components/threadflo/purchase-entry/SupplierPayments';
 import {TallyFinancialStatus} from './components/threadflo/sales/TallyFinancialStatus';
 import './components/threadflo/threadflo.css';import './components/threadflo/purchase-entry/purchase-entry.css';import './components/threadflo/purchase-entry/purchase-journey.css';
 window.fixtureCalls=[];let statusReads=0;
 const saved=()=>JSON.parse(sessionStorage.getItem('fixture-payments')||'[]');
 window.fetch=async(url,opts={})=>{
  window.fixtureCalls.push({url,body:opts.body?JSON.parse(opts.body):null});
  if(url.includes('financial-status'))return {ok:true,json:async()=>({configured:true,items:[{id:'r',title:'Customer receipt',amount:50,status:++statusReads===1?'pending':'completed',error:null}]})};
  if(opts.body){const input=JSON.parse(opts.body);if(location.hash==='#reject')return {ok:false,json:async()=>({code:'payment_rejected',error:'The amount exceeds the remaining supplier balance.'})};
   const payments=saved();if(!payments.some(p=>p.id===input.eventId)){payments.push({id:input.eventId,amount:input.amount,mode:input.mode,accounting_date:input.date,status:'completed',error:null});sessionStorage.setItem('fixture-payments',JSON.stringify(payments));}
   throw Error('Response lost after acceptance.');
  }
  return {ok:true,json:async()=>({invoice:'FIXTURE-P-1',invoiceDate:'2026-10-01',balance:210-saved().reduce((n,p)=>n+p.amount,0),paid:saved().reduce((n,p)=>n+p.amount,0),credit:0,payments:saved(),returns:[]})};
 };
 createRoot(document.getElementById('root')).render(<main className="tf-app"><section className="pe-design pe-posted"><h1>Posted purchase</h1><SupplierPayments purchaseId="10000000-0000-4000-8000-000000000099"/><TallyFinancialStatus visitId="10000000-0000-4000-8000-000000000060" revision={2}/></section></main>);
 `,
      },
      plugins: [
        {
          name: "fixture-auth",
          setup(b) {
            b.onResolve({ filter: /^@\/lib\/auth$/ }, () => ({
              path: "auth",
              namespace: "fixture",
            }));
            b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
              contents:
                "export const useAuth=()=>({user:{id:'fixture-owner',businessId:'fixture-business',role:'owner'}});",
              loader: "js",
            }));
          },
        },
      ],
      outfile: path.join(temp, "app.js"),
      bundle: true,
      platform: "browser",
      define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
    });
    await fs.writeFile(
      path.join(temp, "index.html"),
      '<title>Financial integration fixture</title><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>',
    );
    const page = await browser.newPage({
        viewport: { width: 1080, height: 800 },
      }),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const url = pathToFileURL(path.join(temp, "index.html")).href;
    await page.goto(url);
    assert.equal(await page.title(), "Financial integration fixture");
    await page.getByRole("heading", { name: "Posted purchase" }).waitFor();
    await page.locator("summary").filter({ hasText: /^Accounting · (Queued|Synced)$/ }).click();
    await page.getByText(/Customer receipt.*Sent to Tally/).waitFor();
    await page.getByText("Accounting · Synced", { exact: true }).waitFor();
    assert.equal(
      await page.evaluate(
        () => window.fixtureCalls.filter((c) => c.body).length,
      ),
      0,
      "status reads never post",
    );
    await page
      .getByRole("button", { name: "Supplier payments", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("FIXTURE-P-1", { exact: true }).waitFor();
    await page.getByLabel("Supplier payment amount").fill("50");
    await page.getByLabel("Supplier payment date").fill("2026-10-01");
    await dialog
      .getByRole("button", { name: "Record payment", exact: true })
      .click();
    await dialog
      .getByRole("alert")
      .filter({ hasText: "Response lost" })
      .waitFor();
    assert.ok(await page.getByLabel("Supplier payment amount").isDisabled());
    await dialog
      .getByRole("button", { name: "Check saved payments", exact: true })
      .click();
    await dialog.getByText(/50.*Cash.*2026-10-01.*Sent to Tally/).waitFor();
    assert.equal(
      await page.evaluate(
        () => window.fixtureCalls.filter((c) => c.body).length,
      ),
      1,
    );
    await page.getByLabel("Supplier payment amount").fill("20");
    await dialog
      .getByRole("button", { name: "Record payment", exact: true })
      .click();
    await dialog
      .getByRole("button", { name: "Retry same payment", exact: true })
      .waitFor();
    const pending = await page.evaluate(() =>
      JSON.parse(
        localStorage.getItem(
          "threadflo:supplier-payment:v1:fixture-business:fixture-owner:10000000-0000-4000-8000-000000000099",
        ),
      ),
    );
    await page.reload();
    await page
      .getByRole("button", { name: "Supplier payments", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByText(/20.*Cash.*Sent to Tally/)
      .waitFor();
    assert.equal(
      await page.evaluate(
        () => window.fixtureCalls.filter((c) => c.body).length,
      ),
      0,
      "reload checks saved acceptance without reposting",
    );
    assert.ok(await page.getByLabel("Supplier payment amount").isEnabled());
    assert.equal(await page.getByLabel("Supplier payment amount").inputValue(),"","confirmed recovery clears the amount before another payment");
    assert.ok(
      await page.evaluate(
        (id) =>
          JSON.parse(sessionStorage.getItem("fixture-payments")).some(
            (p) => p.id === id,
          ),
        pending.eventId,
      ),
    );
    await page.screenshot({
      animations: "disabled",
      path: path.join(os.tmpdir(), "threadflo-supplier-payments-desktop.png"),
    });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.screenshot({
      animations: "disabled",
      path: path.join(os.tmpdir(), "threadflo-supplier-payments-mobile.png"),
    });
    await page.goto(url + "#reject");
    await page.reload();
    await page
      .getByRole("button", { name: "Supplier payments", exact: true })
      .click();
    await page.getByLabel("Supplier payment amount").fill("5");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Record payment", exact: true })
      .click();
    await page
      .getByRole("alert")
      .filter({ hasText: "remaining supplier balance" })
      .waitFor();
    assert.ok(
      await page.getByLabel("Supplier payment amount").isEnabled(),
      "definite rejection allows correction",
    );
    assert.deepEqual(errors, []);
    console.log(
      "Financial UI passed: automatic read-only status, canonical payment entry, response-loss/reload recovery without duplicates, definite rejection, desktop/mobile, no runtime errors.",
    );
  } finally {
    await browser.close();
    await fs.rm(temp, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
