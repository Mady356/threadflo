/** Unedited runtime originals with separate Figma comparison canvases. */
import sharp from 'sharp';
import { copyFile, mkdir, readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
const root='docs/implementation/evidence/purchase';
const fixture=process.env.PURCHASE_QA_DIR||'/private/tmp/threadflo-purchase-strict-final';
const run='strict-2026-11-23';
const runtimeDir=join(root,'runtime',run),comparisonDir=join(root,'comparisons',run);
await Promise.all([mkdir(runtimeDir,{recursive:true}),mkdir(comparisonDir,{recursive:true})]);
const files=await readdir(fixture),pairs=[],ancillary=[];
const exists=async(path)=>stat(path).then(()=>true).catch(()=>false);
const xml=(value)=>String(value).replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));
for(const file of files.filter(name=>name.endsWith('.png.json')).sort()){
 const evidence=JSON.parse(await readFile(join(fixture,file),'utf8'));
 if(!await exists(join(fixture,evidence.file)))throw Error(`Missing genuine screenshot ${evidence.file}`);
 await Promise.all([copyFile(join(fixture,evidence.file),join(runtimeDir,evidence.file)),copyFile(join(fixture,file),join(runtimeDir,file))]);
 const record={...evidence,runtime:`runtime/${run}/${evidence.file}`,provenance:`runtime/${run}/${file}`,visualParity:'NOT VERIFIED',functionalParity:'NOT VERIFIED'};
 if(!evidence.figmaNode){ancillary.push({...record,issue:'Additional recovery/interaction evidence; no exact standalone Figma frame is claimed.'});continue;}
 const key=evidence.figmaNode.replace(':','-'),latest=`figma/${key}-2026-11-24.png`,archival=`figma/${key}.png`;
 const source=await exists(join(root,latest))?latest:await exists(join(root,archival))?archival:null;
 record.figma=source;record.sourceFreshness=source===latest?'Current connected Figma read':'Archival reference; current visual acceptance requires verification';
 if(source&&evidence.viewport.width===390){
  const sourceMeta=await sharp(join(root,source)).metadata(),runtimeMeta=await sharp(join(fixture,evidence.file)).metadata();
  // Only the illustrative source OS strip is normalized. Neither original is
  // overwritten, resized, retouched or given replacement application text.
  const strip=sourceMeta.height===844?32:0;
  const figma=await sharp(join(root,source)).extract({left:0,top:strip,width:sourceMeta.width,height:sourceMeta.height-strip}).png().toBuffer();
  const label=Buffer.from(`<svg width="812" height="88"><rect width="812" height="88" fill="white"/><text x="8" y="18" font-family="Arial" font-size="12">Figma ${xml(evidence.figmaNode)} (source ${strip}px OS strip excluded)</text><text x="414" y="18" font-family="Arial" font-size="12">Actual ${xml(evidence.viewport.width)} × ${xml(evidence.viewport.height)}</text><text x="8" y="38" font-family="Arial" font-size="10">Unaltered originals retained separately. Runtime is ${strip}px taller after source normalization.</text><text x="414" y="38" font-family="Arial" font-size="9">${xml(evidence.state)}</text><text x="8" y="58" font-family="Arial" font-size="9">${xml(evidence.route.split('?')[0])}</text><text x="8" y="76" font-family="Arial" font-size="9">Fixture: ${xml(evidence.fixtureIdentity)}</text></svg>`);
  const comparison=`comparisons/${run}/${evidence.state}-${evidence.viewport.width}.png`;
  await sharp({create:{width:812,height:88+Math.max(sourceMeta.height-strip,runtimeMeta.height)+8,channels:3,background:'#e5dee7'}}).composite([{input:label,top:0,left:0},{input:figma,top:88,left:8},{input:join(fixture,evidence.file),top:88,left:414}]).png().toFile(join(root,comparison));
  record.comparison=comparison;record.sourceStatusStripExcluded=strip;
 }
 pairs.push(record);
}
const before=[];
for(const [file,node]of [['home-no-matches-390.png','2387:581'],['return-picker-none-390.png','2387:596'],['return-picker-selected-390.png','2387:609']]){
 const path=join('/private/tmp/threadflo-purchase-strict-baseline',file);if(!await exists(path))continue;
 const name=`before-${file}`;await copyFile(path,join(runtimeDir,name));
 before.push({node,runtime:`runtime/${run}/${name}`,route:'/purchase',viewport:{width:390,height:844},fixtureIdentity:'Pre-correction consolidated fictional EX-1042-FIXTURE fixture',baseCommit:'16c7af60cd6b7690e3587a8d357f1bf4f91c715a',capturedAt:(await stat(path)).mtime.toISOString(),scope:'Original Home component at PR audit head; screenshot content unchanged.'});
}
for(const file of ['results.json','purchase-results.json']) {
 if(await exists(join(fixture,file)))await copyFile(join(fixture,file),join(runtimeDir,file));
}
const beforePdf='/private/tmp/threadflo-purchase-document-before.png';
if(await exists(beforePdf)){
 const name='before-purchase-entry-D01.png';await copyFile(beforePdf,join(runtimeDir,name));
 const metadata=await sharp(beforePdf).metadata();
 before.push({node:'2387:8409',runtime:`runtime/${run}/${name}`,route:null,origin:'Poppler render of the actual pre-correction purchaseEntryPdf output',viewport:{width:metadata.width,height:metadata.height},fixtureIdentity:'purchase-entry-pdf-tests · pdf-fixture · PUR-1042',baseCommit:'16c7af60cd6b7690e3587a8d357f1bf4f91c715a',scope:'Original generated PDF render; no pixel or text edits.'});
}
const manifest={schemaVersion:2,generatedAt:new Date().toISOString(),viewport:{width:390,height:844},method:'Actual-route screenshots and sidecar provenance; originals copied without pixel edits. Comparison canvases only crop the Figma32px illustrative OS strip, retain native dimensions and label fixture/route. No automatic visual certification.',pairs,ancillary,before,pdf:{node:'2387:8409',figma:'figma/2387-8409-2026-11-24.png',runtime:'runtime/purchase-entry-D01.png',document:'runtime/purchase-entry-D01.pdf',longDocument:'runtime/purchase-entry-pagination.pdf',comparison:'comparisons/purchase-entry-A4.png',origin:'Actual purchaseEntryPdf output, rendered by Poppler at72dpi; not a browser screenshot',route:null,fixtureIdentity:'scripts/purchase-entry-pdf-tests.ts · pdf-fixture · PUR-1042',pageSize:{width:595,height:842},visualParity:'NOT VERIFIED'}};
await writeFile(join(root,'comparison-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log(`Prepared ${pairs.length} current evidence entries, ${ancillary.length} ancillary states and ${before.length} before screenshots. Independent inspection must set matrix acceptance.`);
