/** Non-runtime QA artifacts. Never import Figma screenshots into application UI. */
import sharp from 'sharp';
import { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const root='docs/implementation/evidence/purchase',fixture=process.env.PURCHASE_QA_DIR||'/private/tmp/threadflo-purchase-consolidated-qa';
await mkdir(join(root,'comparisons'),{recursive:true});await mkdir(join(root,'runtime'),{recursive:true});
for(const file of await readdir(fixture,{withFileTypes:true}))if(file.isFile()&&file.name.endsWith('.png'))await copyFile(join(fixture,file.name),join(root,'runtime',file.name));
const pairs=[
 ['home','2387-557','home-populated-390.png'],
 ['manual-details','2387-5612','manual-details-390.png'],
 ['item-first-review','2387-2047','review-collapsed-items-390.png'],
 ['received-items','2387-4680','received-existing-20-of-20-390.png'],
 ['recorded-purchase','2387-4739','same-record-received-complete-390.png'],
 ['optional-item-details','2387-2230','more-item-details-390.png'],
 ['return-items','2387-9352','return-multiple-items-locations-390.png'],
 ['review-return','2387-9762','return-review-390.png'],
 ['return-recorded','2387-9882','return-recorded-390.png'],
 ['amount-correction','2387-10003','amount-correction-390.png'],
 ['correction-recorded','2387-10041','correction-recorded-390.png'],
 ['supplier-credit','2387-10137','supplier-credit-note-390.png'],
 ['camera','2387-1550','camera-empty-390.png'],
 ['reading-paused','2387-1557','reading-paused-390.png'],
 ['label-quantities','2387-7604','purchase-label-quantities-390.png'],
 ['label-preview','2387-7640','purchase-label-preview-390.png'],
];
for(const [name,node,filename]of pairs){
 await copyFile(join(fixture,filename),join(root,'runtime',filename));
 const figma=await sharp(join(root,'figma',`${node}.png`)).resize(390,844).png().toBuffer(),actual=await sharp(join(root,'runtime',filename)).resize(390,844).png().toBuffer();
 const labels=Buffer.from(`<svg width="812" height="64"><rect width="812" height="64" fill="#fff"/><text x="12" y="21" font-family="Arial" font-size="14">Approved Figma · ${node.replace('-',':')}</text><text x="412" y="21" font-family="Arial" font-size="14">Actual route · fictional fixture · 390 × 844</text><text x="12" y="47" font-family="Arial" font-size="11" fill="#685f6d">Figma includes 32px preview-only OS chrome. Runtime has no fabricated status strip. Values / selected states may differ.</text></svg>`);
 await sharp({create:{width:812,height:920,channels:3,background:'#e5dee7'}}).composite([{input:labels,top:0,left:0},{input:figma,top:64,left:8},{input:actual,top:64,left:414}]).png().toFile(join(root,'comparisons',`${name}.png`));
}
const a4Source=await sharp(join(root,'figma','2387-8409.png')).resize(595,842).toBuffer(),a4Runtime=await sharp(join(root,'runtime','purchase-entry-D01.png')).resize(595,842).toBuffer();
await sharp({create:{width:1206,height:884,channels:3,background:'#e5dee7'}}).composite([{input:a4Source,top:32,left:4},{input:a4Runtime,top:32,left:607},{input:Buffer.from('<svg width="1206" height="28"><rect width="1206" height="28" fill="white"/><text x="8" y="19" font-family="Arial" font-size="13">Approved D01 · 595 × 842</text><text x="610" y="19" font-family="Arial" font-size="13">Generated PDF · rendered by Poppler · same A4 geometry</text></svg>'),top:0,left:0}]).png().toFile(join(root,'comparisons','purchase-entry-A4.png'));
await writeFile(join(root,'comparison-manifest.json'),JSON.stringify({generatedAt:new Date().toISOString(),viewport:{width:390,height:844},method:'Unaltered source and actual-route screenshots, side by side. Fixture data and intentional latest-user overrides are not pixel equality. No automatic parity certification.',pairs:pairs.map(([screen,node,file])=>({screen,node:node.replace('-',':'),runtime:`runtime/${file}`,comparison:`comparisons/${screen}.png`})),pdf:'comparisons/purchase-entry-A4.png'},null,2));
console.log(`Prepared ${pairs.length} actual-route comparisons plus the rendered A4 PDF. Inspect them before recording acceptance; artifacts alone do not certify parity.`);
