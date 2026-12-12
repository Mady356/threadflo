(async()=>{
 const cdp=await page.context().newCDPSession(page); await cdp.send("Emulation.setCPUThrottlingRate",{rate:4});
 const w=fixture.worker; console.log("W worker",JSON.stringify(w));
 const wid=w.id||w, wname=w.name||"";
 const urls=[["productionHistory",`/production?entity=${branch}&worker=${wid}`, ()=>page.getByText(wname,{exact:false}).first()],
             ["workerCharges",`/more/parties/${wid}?view=charges&entity=${branch}`, ()=>page.getByText(/Payable|Balance|balance|payable/).first()]];
 for(let run=0;run<3;run++) for(const [name,u,ready] of urls){
  const reqs=[]; const on=async r=>{const p=new URL(r.url()).pathname;if(!p.startsWith("/api/")&&r.request().resourceType()!=="document"&&!r.url().includes("_rsc"))return;let s=0;try{s=(await r.request().sizes()).responseBodySize}catch{};reqs.push(`${p}${r.url().includes("_rsc")?"(rsc)":""} ${s}B`)};
  page.on("response",on); const t0=Date.now(); await page.goto(base+u); let ok=true; try{await ready().waitFor({timeout:60000})}catch(e){ok=false}
  const ms=Date.now()-t0; await page.waitForLoadState("networkidle").catch(()=>{}); const idle=Date.now()-t0; page.off("response",on);
  console.log("W",name,"run",run,ok?ms:"TIMEOUT","ms visible;",idle,"ms idle;",reqs.length,"requests"); if(run===0) console.log("   ",reqs.join(" | "));
  if(run===0) await page.screenshot({path:`/tmp/probe/${name}.png`});
 }
})()
