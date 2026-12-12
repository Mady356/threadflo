(async()=>{
 const r=await page.evaluate(async()=>{const x=await fetch('/api/operational/query',{cache:'no-store'});const j=await x.json();const d=j.data||j;const out={};for(const [k,v] of Object.entries(d)){out[k]=[Array.isArray(v)?v.length:typeof v,JSON.stringify(v).length]}return [x.status,Object.keys(j),out];});
 console.log("Z",r[0],JSON.stringify(r[1]));
 for(const [k,[n,b]] of Object.entries(r[2]).sort((a,b)=>b[1][1]-a[1][1]).slice(0,25)) console.log("Z",k.padEnd(32),String(n).padStart(6),b);
})()
