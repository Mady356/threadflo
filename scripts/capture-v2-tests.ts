import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PDFDocument} from 'pdf-lib';
import {validateProfile,validateVisual,validateCapture,acceptedProjection,registry} from '../lib/smart-capture/validation';
import {appendVisual,appendManual,reviewCandidate,extendStructure,catalogueSelections} from '../lib/smart-capture/profile';
import {selectedSearchText} from '../lib/smart-capture/catalogue';
import {currentViews,stableJSON} from '../lib/smart-capture/views';
import {controlledScanner,homography,mapPoint,StablePage,type Quad} from '../lib/smart-capture/scanner';
import {inspectCapturePDF} from '../lib/server/capture-pdf';
import {invoiceFixture} from './fixtures/invoice';
import {reviewInvoice} from '../lib/vision/contracts';
import {invoiceToPurchaseFields} from '../lib/intelligence/ocr-contract';
async function fixture(name:string){return JSON.parse(await readFile(`lib/smart-capture/contracts/examples/${name}.json`,'utf8'));}
async function main(){
 for(const name of ['saree.partial-profile','saree.reanalysis-conflict','kurta-set.component-profile','basic.no-photos'])validateProfile(await fixture(name));
 const p=validateProfile(await fixture('saree.partial-profile')),raw=await fixture('visual.raw-proposal');validateVisual(raw,['overview','border_photo'],p);validateCapture(await fixture('invoice.capture-asset'));
 assert.equal(stableJSON({views:[{a:1,b:2}],category:'saree'}),stableJSON({category:'saree',views:[{b:2,a:1}]}));
 const components=extendStructure(p,{action:'component',category:'blouse',label:'Associated blouse'},'blouse-new');assert.equal(components.components.at(-1)?.role,'associated');assert(!components.observations.some(o=>o.target.component_id==='blouse-new'&&o.attribute_key==='package.relationship'));
 const regions=extendStructure(components,{action:'region',componentId:'saree',kind:'border',label:'Second border'},'border-second');assert(regions.components[0].region_slots.some(r=>r.region_id==='border-second'));assert.throws(()=>extendStructure(p,{action:'region',componentId:'saree',kind:'neckline',label:'Not valid'},'neck'));
 assert.equal(registry.attributes.length,40);assert.equal(registry.attributes.filter(a=>a.allowed_basis.includes('visual_inference')).length,19);
 const charged=structuredClone(invoiceFixture);charged.items=[{...charged.items[0],quantity:11,rate:9900,discount_percent:0,discount_amount:0,gst_percent:5,cgst_percent:0,sgst_percent:0,igst_percent:5,tax_amount:5445,line_amount:114345},{...charged.items[0],quantity:1,rate:12500,discount_percent:0,discount_amount:0,gst_percent:5,cgst_percent:0,sgst_percent:0,igst_percent:5,tax_amount:625,line_amount:13125}];charged.charges=[{description:'Freight and packing',kind:'freight',amount:1100,gst_percent:5,tax_amount:55,page_number:1}];charged.totals={subtotal:121400,discount:6070,tax:5821.5,rounding:.5,grand_total:122252};assert.equal(reviewInvoice(charged).filter(i=>i.field.startsWith('totals')).length,0);assert.equal(invoiceToPurchaseFields(charged,'source').freight_amount,1100);
 assert.throws(()=>validateVisual({...raw,review_events:[]},['overview','border_photo']));
 for(const attr of ['materials.fibre_composition','package.relationship','provenance.zari_composition']){const r=structuredClone(raw);r.observations[0].attribute_key=attr;assert.throws(()=>validateVisual(r,['overview','border_photo']));}
 assert.throws(()=>validateVisual(raw,['overview']));
 const clone=structuredClone(p);clone.components[0].region_slots.push({region_id:'neck',kind:'neckline',label:'Neck'});assert.throws(()=>validateProfile(clone));
 const next=appendVisual(p,raw,{id:'new-run',model:'fixture-only',assetIds:['overview','border_photo'],at:'2026-09-29T12:00:00Z'});
 assert.deepEqual(Array.from(acceptedProjection(next).values()),Array.from(acceptedProjection(p).values()));
 const candidate=next.observations.find(o=>o.observation_id==='new-run:o0')!;
 const accepted=reviewCandidate(next,{revision:next.revision,action:'accept',observationId:candidate.observation_id},'authenticated-actor','new-review','2026-09-29T12:01:00Z');
 assert.equal(accepted.review_events.at(-1)?.actor_user_id,'authenticated-actor');assert.throws(()=>reviewCandidate(accepted,{revision:next.revision,action:'accept',observationId:candidate.observation_id},'actor','stale','2026-09-29T12:02:00Z'));
 const manual=appendManual(p,{target:{component_id:'saree',region_id:null},attribute_key:'materials.fibre_composition',availability:'value',value:{constituents:[{fibre:'silk',percentage:null}],percentages_complete:false},basis:'supplier_declared',note:'Supplier says silk; percentages unspecified'},'actor','declared','2026-09-29T12:00:00Z');
 const reviewed=reviewCandidate(manual,{revision:manual.revision,action:'accept',observationId:'declared'},'actor','declared-review','2026-09-29T12:01:00Z');assert.equal(reviewed.observations.at(-1)?.basis,'supplier_declared');assert.equal((reviewed.observations.at(-1)?.value as any).constituents[0].percentage,null);
 const search=(profile:typeof p)=>selectedSearchText({productId:'test-product',profileId:profile.profile_id,selected:catalogueSelections(profile)});
 const unreviewed={...manual,review_events:[]};const selected=reviewCandidate(unreviewed,{revision:unreviewed.revision,action:'accept',observationId:'declared'},'actor','selected-search','2026-09-29T12:01:00Z');
 assert(!search(unreviewed).includes('silk'));assert(search(selected).includes('silk'));
 const cleared=reviewCandidate(selected,{revision:selected.revision,action:'clear',observationId:'declared'},'actor','clear-search','2026-09-29T12:02:00Z');assert(!search(cleared).includes('silk'));
 const retake=structuredClone(p);const old=retake.assets[0];retake.assets.push({...old,asset_id:'new-photo',asset_version:'2'});assert(!currentViews(retake).some(a=>a.asset_id===old.asset_id));assert(retake.assets.some(a=>a.asset_id===old.asset_id));validateProfile(retake);
 const q:Quad=[{x:.1,y:.2},{x:.9,y:.1},{x:.8,y:.9},{x:.2,y:.8}],m=homography(q);for(const [i,x,y] of [[0,0,0],[1,1,0],[2,1,1],[3,0,1]]){const p=mapPoint(m,x,y);assert(Math.abs(p.x-q[i].x)<1e-9&&Math.abs(p.y-q[i].y)<1e-9);}
 const white=new Uint8ClampedArray(120*160*4).fill(255);assert.equal(controlledScanner.detect({data:white,width:120,height:160} as ImageData),null);
 const pixels=new Uint8ClampedArray(120*160*4).fill(30);for(let y=20;y<140;y++)for(let x=20;x<100;x++)for(let c=0;c<3;c++)pixels[(y*120+x)*4+c]=245;
 const shifted=new Uint8ClampedArray(120*160*4).fill(30);for(let y=25;y<145;y++)for(let x=25;x<105;x++)for(let c=0;c<3;c++)shifted[(y*120+x)*4+c]=245;
 assert.notDeepEqual(controlledScanner.detect({data:pixels,width:120,height:160} as ImageData),controlledScanner.detect({data:shifted,width:120,height:160} as ImageData),'Boundary must follow pixels, not a fixed guide');
 assert(controlledScanner.detect({data:pixels,width:120,height:160} as ImageData));const steady=new StablePage();assert.equal(Array.from({length:20},()=>steady.sample(q)).filter(Boolean).length,1);steady.sample(null);assert.equal(Array.from({length:10},()=>steady.sample(q)).filter(Boolean).length,0);for(let i=0;i<3;i++)steady.sample(null);assert.equal(Array.from({length:10},()=>steady.sample(q)).filter(Boolean).length,1);steady.rearm();assert.equal(Array.from({length:10},()=>steady.sample(q)).filter(Boolean).length,1);
 const pdf=await PDFDocument.create();pdf.addPage();const bytes=Buffer.from(await pdf.save());const original=Buffer.from(bytes);assert.equal(await inspectCapturePDF(bytes),1);assert(bytes.equals(original));await assert.rejects(inspectCapturePDF(Buffer.from('%PDF-invalid')));for(let i=0;i<30;i++)pdf.addPage();await assert.rejects(inspectCapturePDF(Buffer.from(await pdf.save())));
 console.log('Capture v2: canonical fixtures, 40/19 registry, authority boundaries, review CAS, retained declarations, retakes, source mappings, white paper, stable-frame suppression and bounded PDF parser passed. Synthetic tests only; no model accuracy claim.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
