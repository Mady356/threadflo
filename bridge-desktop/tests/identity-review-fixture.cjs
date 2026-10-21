const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {build} = require("esbuild");
const {chromium} = require("playwright");

// Actual desktop component, isolated adapter and no network/accounting writes.
(async()=>{
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),"bridge-identity-review-"));
  const browser = await chromium.launch();
  try {
    await build({absWorkingDir:path.resolve(__dirname,"../.."),tsconfigRaw:{compilerOptions:{jsx:"react-jsx"}},
      stdin:{contents:`
        import React from "react";
        import {createRoot} from "react-dom/client";
        import {TallyReview} from "./components/bridge/desktop/TallyReview";
        const rows=[
          {id:"supplier",kind:"supplier",source_id:"supplier-guid",source_version:"209",evidence:{name:"Fixture Supplier"},decision:"pending",canonical_id:null},
          {id:"product",kind:"product",source_id:"product-guid",source_version:"211",evidence:{name:"Fixture Item"},decision:"pending",canonical_id:null}
        ];
        window.fixtureCalls=[];
        const adapter={tallyReview:async(_id,operation,json)=>{
          const p=JSON.parse(json);
          if(operation==="search")return [{id:"canonical-supplier",name:"Fixture Supplier"}];
          if(operation==="identity"){
            window.fixtureCalls.push(p);
            if(!p.confirm || p.note.trim().length<3)throw Error("Review reason required");
            if(p.note==="Failed test reason")throw Error("Fixture save rejected; review retained");
            const row=rows.find(r=>r.id===p.recordId);
            row.decision=p.decision;row.canonical_id=p.canonicalId;
          }
          return structuredClone({identity:{rows,pending:rows.filter(r=>r.decision==="pending").length,baseline:null},receipts:[],outbox:[],jobs:[],mappings:[],branches:[],automation:null});
        }};
        createRoot(document.getElementById("root")).render(<TallyReview adapter={adapter} id="fixture"/>);
      `,resolveDir:path.resolve(__dirname,"../.."),loader:"tsx"},
      outfile:path.join(temp,"app.js"),bundle:true,platform:"browser",jsx:"automatic",
      define:{"process.env.NODE_ENV":'"test"'}
    });
    await fs.writeFile(path.join(temp,"index.html"),'<div id="root"></div><script src="./app.js"></script>');
    const page=await browser.newPage();
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    let accept=true;
    page.on("dialog",d=>accept?d.accept():d.dismiss());
    await page.goto(pathToFileURL(path.join(temp,"index.html")).href);
    await page.getByText("2 master identities pending",{exact:false}).waitFor();
    await page.getByText("Master identities",{exact:true}).click();
    await page.getByRole("button",{name:"Match existing record",exact:true}).first().click();
    await page.getByText("Source GUID supplier-guid · version 209",{exact:true}).waitFor();
    const reason=page.getByRole("textbox",{name:"Verification or exclusion reason"});
    await page.getByRole("button",{name:"Search",exact:true}).click();
    const choice=page.getByRole("button",{name:"Fixture Supplier",exact:true});
    await choice.waitFor();
    assert.equal(await choice.isDisabled(),true);
    await reason.fill(" x ");
    assert.equal(await choice.isDisabled(),true);
    await reason.fill("Verified supplier fixture");
    accept=false;
    await choice.click();
    assert.equal((await page.evaluate(()=>window.fixtureCalls)).length,0);
    assert.equal(await reason.inputValue(),"Verified supplier fixture");
    accept=true;
    await reason.fill("Failed test reason");
    await choice.click();
    await page.getByRole("alert").filter({hasText:"Fixture save rejected"}).waitFor();
    assert.equal(await reason.inputValue(),"Failed test reason");
    await reason.fill("  Verified supplier fixture  ");
    await choice.click();
    await page.getByText("supplier: Fixture Supplier · linked",{exact:false}).waitFor();
    assert.equal(await reason.count(),0);
    await page.getByRole("button",{name:"Exclude",exact:true}).click();
    assert.equal(await reason.inputValue(),"");
    const exclude=page.getByRole("button",{name:"Confirm exclusion",exact:true});
    assert.equal(await exclude.isDisabled(),true);
    await reason.fill("Outside fixture baseline");
    await exclude.click();
    await page.getByText("product: Fixture Item · excluded",{exact:false}).waitFor();
    const calls=await page.evaluate(()=>window.fixtureCalls);
    assert.equal(calls.length,3);
    assert.deepEqual(calls[1],{action:"review",recordId:"supplier",decision:"linked",canonicalId:"canonical-supplier",note:"Verified supplier fixture",confirm:true});
    assert.deepEqual(calls[2],{action:"review",recordId:"product",decision:"excluded",canonicalId:null,note:"Outside fixture baseline",confirm:true});
    assert.deepEqual(errors,[]);
    console.log("Desktop identity reason/link/exclusion/cancel/failed-save regression passed (simulated adapter).");
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
