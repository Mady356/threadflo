/* Browser plugin unavailable. Preserve native/app PNGs unscaled; this produces
 * reviewer artifacts, never application fixtures or substituted product data. */
const fs=require('node:fs'),path=require('node:path'),{chromium}=require('@playwright/test');
const root='/private/tmp/threadflo-production-completion-qa',out=path.resolve('docs/design-review/production-completion');
const nodeIds=[4388,4418,4439,4474,4504,4542,4611,4642,4685,4715,4745,4767,4791,4823,4845,4869,4901,4924,4948,4981,5004,5028,5061,5079,5088,5104,5150,5173,5196,5233,5257,5289,5323,5351,5380,5404,5425,5454,5478,5499,5528,5549,5578,5599,5628,5661,5682,5690,5698,5706,5727,5756,5780,5807,5831,5854,5878,7183,7206,7227,7287,7324,7348];
async function main(){
 fs.mkdirSync(out,{recursive:true});const captures=new Map();
 for(const area of ['browser','issues','plans','transfers']){const report=JSON.parse(fs.readFileSync(`${root}/${area}/results.json`));for(const capture of report.captures||report.snapshots||[])captures.set(capture.state,capture.path);}
 const additional={P17:'material-only-edit',P18:'material-only-review',P19:'material-only-recorded',P21:'finished-output-review',P22:'finished-output-recorded',P55:'multiple-issues-edit',P56:'multiple-issues-review',P57:'multiple-issues-recorded'};
 for(const [state,name]of Object.entries(additional))captures.set(state,`${root}/receives/${name}.png`);
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}),page=await browser.newPage({viewport:{width:812,height:902},deviceScaleFactor:1});
 const matrix=[];
 try{for(let index=0;index<63;index++){
  const state=`P${String(index+1).padStart(2,'0')}`,node=`2435:${nodeIds[index]}`,native=`${root}/native/${state}.png`,app=captures.get(state),text=fs.readFileSync(`${root}/design/${state}.txt`,'utf8'),name=(/data-name="(P\d+[^\"]+)"/.exec(text)||[])[1]||state;
  const row={state,node,name,route:index<46||index>49?'/production':'/production?records=1',visual:'NOT VERIFIED',functional:app?'PASS':'NOT VERIFIED',functionalScope:app?'Named operational UI assertions with fictional HTTP; actual database proofs listed separately.':'No complete current operational UI capture/assertion packet.',comparison:null,differences:[]};
  if(app&&fs.existsSync(app)){
   fs.copyFileSync(native,`${out}/${state}-figma.png`);fs.copyFileSync(app,`${out}/${state}-app.png`);
   const data=p=>`data:image/png;base64,${fs.readFileSync(p).toString('base64')}`;
   await page.setContent(`<style>body{margin:0;font:12px sans-serif;color:#1a1a2e;background:#e2e7ef}header{height:42px;padding:8px;box-sizing:border-box}main{display:flex;gap:16px;padding:0 8px}figure{margin:0;width:390px}figcaption{height:16px}img{display:block;width:390px;height:844px}</style><header>${state} · ${node} · Unscaled. Native32px device chrome is not app content.</header><main><figure><figcaption>Approved Figma</figcaption><img src="${data(native)}"></figure><figure><figcaption>Actual operational route · fictional data</figcaption><img src="${data(app)}"></figure></main>`);
   await page.locator('img').evaluateAll(async images=>Promise.all(images.map(image=>image.decode())));
   await page.screenshot({path:`${out}/${state}-comparison.png`});row.comparison=`${state}-comparison.png`;
  }
  // Known differences stay FAIL until inspected and corrected. Existence of a
  // screenshot or a passed build is never visual parity acceptance.
  if(['P29','P30','P31','P32','P35','P38','P50','P52','P61','P62','P63'].includes(state)){row.visual='FAIL';row.differences.push(['P35','P38','P50','P52'].includes(state)?'Truthful deltas; exact historical before/after location totals are not yet recorded under the transaction.':'Source-specific quantity editing/media/linked-Edit or detail layout requires final canonical comparison; immutable source allocations cannot be silently merged.');}
  if(['P30','P31','P61','P62','P63'].includes(state)){row.functional='NOT VERIFIED';row.functionalScope='Creation/read-only original records tested; the complete approved linked-Edit/media actions are not accepted.';}
  matrix.push(row);
 }}finally{await browser.close();}
 fs.writeFileSync(`${out}/matrix.json`,JSON.stringify({scope:'63 canonical Production frames; checkpoint, not full parity acceptance',matrix},null,2));
 console.log(`Created ${matrix.filter(row=>row.comparison).length} unscaled pairs and an honest63-frame matrix. Visual acceptance is separate.`);
}
main().catch(error=>{console.error(error);process.exitCode=1;});
