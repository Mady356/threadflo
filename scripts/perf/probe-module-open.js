(async()=>{
 const cdp=await page.context().newCDPSession(page); await cdp.send("Emulation.setCPUThrottlingRate",{rate:+(process.env.CPU||4)});
 await page.addInitScript(()=>{window.__lt=[];new PerformanceObserver(l=>{for(const e of l.getEntries())window.__lt.push([Math.round(e.startTime),Math.round(e.duration)])}).observe({type:"longtask",buffered:true});});
 const ready={Sales:()=>page.getByRole("textbox",{name:"Search sales inventory"}),Production:()=>page.getByRole("button",{name:"Scan job slip"}),Purchase:()=>page.getByRole("button",{name:"New purchase",exact:true}),More:()=>page.getByRole("heading",{name:"More"})};
 await page.goto(base+"/more"); await page.waitForLoadState("networkidle"); await page.waitForTimeout(+(process.env.SETTLE||6000));
 for (const mod of (process.env.MODS||"Sales,Production,Purchase,Sales").split(",")) {
  const log=[]; const t0=Date.now(); const lt0=await page.evaluate(()=>performance.now());
  const onReq=r=>log.push(["req",Date.now()-t0,r.resourceType(),new URL(r.url()).pathname.slice(0,60)]);
  const onDone=async r=>{let s=0;try{s=(await r.sizes()).responseBodySize}catch{};log.push(["done",Date.now()-t0,r.resourceType(),new URL(r.url()).pathname.slice(0,60),s])};
  page.on("request",onReq); page.on("requestfinished",onDone);
  await page.getByRole("navigation",{name:"Main navigation"}).getByRole("link",{name:mod,exact:true}).click();
  await ready[mod]().first().waitFor({timeout:60000});
  const ms=Date.now()-t0;
  await page.waitForTimeout(200);
  const lts=await page.evaluate(t=>window.__lt.filter(([s])=>s>=t),lt0);
  page.off("request",onReq); page.off("requestfinished",onDone);
  console.log("M",mod,ms,"ms; longtasks",lts.length,"total",lts.reduce((a,[,d])=>a+d,0),"ms",JSON.stringify(lts.map(([s,d])=>[Math.round(s-lt0),d])));
  for(const l of log.filter(l=>l[2]!=="image"&&l[2]!=="stylesheet")) console.log("  ",l.join(" "));
  await page.waitForLoadState("networkidle"); await page.waitForTimeout(+(process.env.SETTLE||6000));
 }
})()
