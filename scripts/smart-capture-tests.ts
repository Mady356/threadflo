import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {analyzePixels,stableHint,detailFeedbackHint,validatePhoto,ITEM_CAMERA_SIZE} from '../lib/smart-capture/photo-quality';
import {captureRole,isDesignDetail} from '../lib/smart-capture/photo-purpose';
function pixels(value:number,noise=false){const p=new Uint8ClampedArray(64*64*4);for(let i=0;i<p.length;i+=4){p[i]=p[i+1]=p[i+2]=noise?(i/4%2?30:210):value;p[i+3]=255;}return p;}
assert.equal(analyzePixels(pixels(15),64,64,2000,2000,'overview').issue,'low_light');
assert.equal(analyzePixels(pixels(255),64,64,2000,2000,'overview').issue,'glare');
const plain=analyzePixels(pixels(120),64,64,2000,2000,'overview');assert.equal(plain.issue,null);assert.equal(plain.textureAssessable,false);
assert.equal(analyzePixels(pixels(120,true),64,64,2400,3000,'design_detail').design_detail_adequacy,'no_warning');
const low=analyzePixels(pixels(120),64,64,500,500,'design_detail');assert.equal(low.issue,'resolution');assert.equal(low.overview_adequacy,'no_warning');
// Purchase's own camera must give a close-up big enough for the check above. With no size asked, browsers gave 640 x 480 and every close-up failed it.
const cameraCheck=(width:number,height:number)=>analyzePixels(pixels(120),64,64,width,height,'design_detail').issue;
assert.equal(cameraCheck(640,480),'resolution');assert.equal(cameraCheck(ITEM_CAMERA_SIZE.width.ideal,ITEM_CAMERA_SIZE.height.ideal),null);
const itemCamera=readFileSync('components/threadflo/purchase-entry/PurchaseCamera.tsx','utf8').replace(/\s+/g,'');
assert(itemCamera.includes('.getUserMedia({video:{facingMode:"environment",...ITEM_CAMERA_SIZE}'),'Purchase asks the camera for a size');
let state={candidate:null,count:0,shown:null} as Parameters<typeof stableHint>[0];state=stableHint(state,'glare');assert.equal(state.shown,null);state=stableHint(state,'glare');state=stableHint(state,'glare');assert.equal(state.shown,'glare');
assert.equal(detailFeedbackHint(),null);assert.equal(detailFeedbackHint({analysisId:'run',status:'completed',motifQuality:'unknown'}),null);
assert.throws(()=>validatePhoto(new File(['bad'],'bad.gif',{type:'image/gif'})));
assert.equal(captureRole('design_detail'),'material_detail');assert.equal(captureRole('overview'),'overview');
assert.equal(isDesignDetail({productPhoto:{category:'unknown',role:'material_detail',makeMain:false,capturePurpose:'design_detail'}}),true);
const purchase=readFileSync('components/threadflo/purchase-entry/PurchaseEntry.tsx','utf8').replace(/\s+/g,'');
assert(purchase.includes('if(isDesignDetail(row))return;'));assert(purchase.includes('.filter(row=>!isDesignDetail(row)&&!isInvoiceScanDraft(row))'),'design details and unfinished scan pages stay out of the invoice restore loop');assert(purchase.includes('saveInvoice(files)'));
const camera=readFileSync('components/vision/GuidedProductCamera.tsx','utf8').replace(/\s+/g,'');
assert(camera.includes('onRetain(file,purpose,quality)'));assert(camera.includes('getTracks()')&&camera.includes('t.stop()'));assert(camera.includes('document.hidden'));
assert(!camera.includes('captureJSON'));assert(!camera.includes('ocr'));assert(!camera.includes('run_dino'));
console.log('PASS Smart Capture quality, purpose separation, hysteresis, future feedback and integration guards (browser tests cover decode/retention/cleanup).');
