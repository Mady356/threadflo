/** Assemble original, uncropped captures; never normalise away discrepancies. */
import sharp from 'sharp';
import {copyFile,mkdir,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const root=new URL('../docs/implementation/2026-11-19/completion/evidence/',import.meta.url);
const source='/private/tmp/threadflo-completion-qa';
const pairs=[
 ['2188-23232','order-matched-390','matched-order'],
 ['2188-23211','order-item-picker-390','item-picker'],
 ['2188-23148','order-match-review-390','match-review'],
 ['2188-23281','order-invoice-selection-390','invoice-selection'],
 ['2188-24921','order-partially-invoiced-390','partial-invoice'],
];
await mkdir(new URL('figma/',root),{recursive:true});
await mkdir(new URL('runtime/',root),{recursive:true});
await mkdir(new URL('comparisons/',root),{recursive:true});
for(const [node,capture,name] of pairs){
 const left=`${source}/figma/${node}.png`,right=`${source}/screenshots/${capture}.png`;
 for(const path of [left,right]){
  const size=await sharp(path).metadata();
  if(size.width!==390||size.height!==844)throw Error(`Unexpected capture size: ${path}`);
 }
 await copyFile(left,new URL(`figma/${node}.png`,root));
 await copyFile(right,new URL(`runtime/${capture}.png`,root));
 const labels=Buffer.from(`<svg width="796" height="40"><rect width="796" height="40" fill="white"/><g font-family="sans-serif" font-size="13" fill="#1a1a2e"><text x="12" y="25">Figma ${node.replace('-',':')} · original export</text><text x="418" y="25">Actual route · 390 × 844</text></g></svg>`);
 await sharp({create:{width:796,height:884,channels:4,background:'#e5dee7'}}).composite([{input:labels,left:0,top:0},{input:left,left:0,top:40},{input:right,left:406,top:40}]).png().toFile(fileURLToPath(new URL(`comparisons/${name}.png`,root)));
}
for(const name of ['order-before-match-390','order-item-picker-loading-390','order-item-picker-empty-390','order-item-picker-unavailable-390','order-checkout-draft-390','order-error-390'])await copyFile(`${source}/screenshots/${name}.png`,new URL(`runtime/${name}.png`,root));
await copyFile(`${source}/screenshots/order-browser-results.json`,new URL('browser-results.json',root));
const results=JSON.parse(await readFile(new URL('browser-results.json',root),'utf8'));
console.log({comparisons:pairs.length,viewport:results.referenceViewport,note:'Original images preserved without cropping, scaling, colour or status-bar edits.'});
