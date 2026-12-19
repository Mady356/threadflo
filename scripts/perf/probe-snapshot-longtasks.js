(async()=>{
 const cdp=await page.context().newCDPSession(page); await cdp.send("Emulation.setCPUThrottlingRate",{rate:4});
 await page.addInitScript(()=>{window.__lt=[];new PerformanceObserver(l=>{for(const e of l.getEntries())window.__lt.push([Math.round(e.startTime),Math.round(e.duration)])}).observe({type:"longtask",buffered:true});});
 const reqs=[]; page.on("requestfinished",async r=>{const u=new URL(r.url());if(u.pathname.startsWith("/api/")){const t=r.timing();let s=0;try{s=(await r.sizes()).responseBodySize}catch{};reqs.push([u.pathname,Math.round(t.startTime-T0),Math.round(t.responseEnd),s])}});
 const T0=Date.now(); await page.goto(base+(process.env.START||"/more")); await page.waitForTimeout(+(process.env.WAIT||12000));
 const lts=await page.evaluate(()=>window.__lt);
 console.log("S longtasks",lts.length,"total",lts.reduce((a,[,d])=>a+d,0),"ms; >200ms:",JSON.stringify(lts.filter(([,d])=>d>200)));
 for(const r of reqs) console.log("S",r.join(" "));
})()
