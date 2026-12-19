import assert from "node:assert/strict";
import { uploadPurchaseInvoice } from "../lib/threadflo/purchase-invoice-upload";
import { isInvoiceScanDraft, type PurchasePhoto, type transactPurchasePhotos } from "../lib/threadflo/purchase-photo-outbox";
import { finalizeScanSession, moveScanPage, removeScanPage, retainScanPage, scanSessionFrom, setScanCorners, type ScanCapture } from "../lib/threadflo/purchase-invoice-scan";
import type { Quad } from "../lib/smart-capture/scanner";
import type { saveAcquiredSource } from "../lib/smart-capture/client";
async function main() {
  const row: PurchasePhoto = {
    id: "test-invoice",
    scope: "test-scope",
    lineId: "__invoice__",
    createdAt: 1,
    status: "pending",
    target: {
      entity: "test",
      mode: "invoice",
      targetType: "draft",
      targetId: "test",
    },
    invoiceFiles: [
      new File(["first"], "1.png", { type: "image/png" }),
      new File(["second"], "2.png", { type: "image/png" }),
    ],
  };
  let saved = row,
    fail = true,
    firstUploads = 0,
    secondUploads = 0,
    jobs = 0;
  const io = {
    read: async () => [saved],
    store: async (r: PurchasePhoto) => {
      saved = r;
    },
    upload: async (f: File) => {
      if (f.name === "1.png") firstUploads++;
      else {
        secondUploads++;
        if (fail) throw Error("offline");
      }
      return {
        id: f.name,
        url: "/asset/" + f.name,
        pageId: f.name,
        version: 1,
      };
    },
    request: async (url: string) => {
      assert.equal(url, "/api/capture/invoices/start");
      jobs++;
      return { id: "run-1", stage: "queued", revision: 1 };
    },
  };
  await assert.rejects(uploadPurchaseInvoice(row, io), /offline/);
  assert.equal(saved.invoicePages?.length, 1);
  assert.equal(saved.status, "failed");
  assert.equal(saved.invoiceFiles?.length, 2);
  fail = false;
  await Promise.all([
    uploadPurchaseInvoice(saved, io),
    uploadPurchaseInvoice(saved, io),
  ]);
  assert.equal(firstUploads, 1);
  assert.equal(secondUploads, 2);
  assert.equal(jobs, 1);
  assert.equal(saved.status, "stored");
  assert.equal(saved.invoiceRun?.id, "run-1");
  assert.equal(saved.invoiceFiles, undefined);
  await uploadPurchaseInvoice(row, io);
  assert.equal(jobs, 1);
  let attached: PurchasePhoto = {...row, id: "manual-attachment", invoiceSourceOnly: true};
  const verified: string[] = [];
  const attachmentIO = {
    ...io,
    read: async () => [attached],
    store: async (value: PurchasePhoto) => { attached = value; },
    reserve: async () => { throw Error("A manual attachment must not reserve extraction"); },
    request: async () => { throw Error("A manual attachment must not start OCR"); },
    upload: async (file: File, _target: PurchasePhoto["target"], options?: Parameters<typeof saveAcquiredSource>[3]) => {
      assert.equal(options?.deferVerification, false);
      verified.push(file.name);
      return {id: file.name, url: "/asset/" + file.name, pageId: file.name, version: 1};
    },
  };
  await uploadPurchaseInvoice(attached, attachmentIO);
  await uploadPurchaseInvoice(attached, attachmentIO);
  assert.deepEqual(verified, ["1.png", "2.png"]);
  assert.deepEqual(attached.invoicePages?.map(page => page.name), verified);
  assert.equal(attached.status, "stored");
  assert.equal(attached.invoiceRun, undefined);
  assert.equal(attached.invoiceFiles, undefined);
  // Page 2 finishes after page 1 fails: preserve its exact position across retry.
  const gapRow={...row,id:'gap-invoice'};
  let gapSaved:PurchasePhoto=gapRow,firstFails=true,active=0,peak=0;
  const uploads:string[]=[];
  const gapIO={
    read:async()=>[gapSaved],
    store:async(r:PurchasePhoto)=>{gapSaved=r;},
    upload:async(f:File)=>{
      uploads.push(f.name);active++;peak=Math.max(peak,active);
      try {
        await new Promise(resolve=>setTimeout(resolve,f.name==='1.png'?1:10));
        if(f.name==='1.png'&&firstFails)throw Error('first page offline');
        return {id:f.name,url:'/asset/'+f.name,pageId:f.name,version:1};
      }finally{active--;}
    },
    request:async(_url:string,body?:unknown)=>{
      assert.deepEqual((body as {assetIds:string[]}).assetIds,['1.png','2.png']);
      return {id:'gap-run',stage:'queued'};
    },
  };
  await assert.rejects(uploadPurchaseInvoice(gapRow,gapIO),/first page offline/);
  assert.equal(peak,2);assert.equal(gapSaved.status,'failed');
  assert.equal(gapSaved.invoicePages?.length,0);
  assert.equal(gapSaved.invoicePageSlots?.[1].id,'2.png');
  firstFails=false;await uploadPurchaseInvoice(gapSaved,gapIO);
  assert.deepEqual(uploads,['1.png','2.png','1.png']);
  assert.equal(gapSaved.invoicePageSlots,undefined);
  assert.equal(gapSaved.invoiceRun?.id,'gap-run');
  // An interrupted camera upload must reuse its reservation after IDB reload
  // (the recovered File is a new object, so a WeakMap alone cannot recover it).
  let cameraSaved:PurchasePhoto={...row,id:'camera-recovery',invoiceFiles:[new File(['jpeg'],'invoice.jpg',{type:'image/jpeg'})]};
  let interrupted=true;
  const cameraIO={
    read:async()=>[structuredClone(cameraSaved)],
    store:async(value:PurchasePhoto)=>{cameraSaved=structuredClone(value);},
    upload:async(_file:File,_target:unknown,options?:Parameters<typeof saveAcquiredSource>[3])=>{
      if(interrupted){
        await options?.onCheckpoint?.({target:JSON.stringify(row.target),session:{id:'same-camera-asset'},uploaded:false,uploadUrl:'https://storage.example/resume'});
        throw Error('connection interrupted');
      }
      assert.equal(options?.checkpoint?.session.id,'same-camera-asset');
      assert.equal(options?.checkpoint?.uploadUrl,'https://storage.example/resume');
      return {id:'same-camera-asset',pageId:'page',version:1,url:'/asset/camera'};
    },
    request:async()=>({id:'camera-run',stage:'queued'}),
  };
  await assert.rejects(uploadPurchaseInvoice(cameraSaved,cameraIO),/connection interrupted/);
  assert.equal(cameraSaved.invoiceUploadCheckpoints?.[0].session.id,'same-camera-asset');
  interrupted=false;
  await uploadPurchaseInvoice(cameraSaved,cameraIO);
  assert.equal(cameraSaved.invoiceUploadCheckpoints,undefined);
  assert.equal(cameraSaved.invoiceRun?.id,'camera-run');
  // ---- Multi-page invoice scanning: local-first session in the same outbox ----
  // IndexedDB keeps File objects (with names); Node's structuredClone would reduce them to Blobs.
  const clone=<T,>(v:T):T=>(v instanceof Blob?v:Array.isArray(v)?v.map(clone):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,clone(x)])):v) as T;
  const stored=new Map<string,PurchasePhoto>();let storageDown=false,ids=0,clockAt=1000;
  const transact=(async(scope,change)=>{
    if(storageDown)throw Error('Device storage is unavailable or full.');
    const next=change([...stored.values()].filter(r=>r.scope===scope).map(r=>clone(r)));
    next.put?.forEach(r=>stored.set(r.id,clone(r)));next.remove?.forEach(id=>stored.delete(id));return next.result;
  }) as typeof transactPurchasePhotos;
  const clock={id:()=>`id-${++ids}`,now:()=>++clockAt};
  const scope='business:user:branch:draft-1',target=row.target,corners:Quad=[{x:.1,y:.1},{x:.9,y:.1},{x:.9,y:.9},{x:.1,y:.9}];
  const shot=(text:string,c:Quad|null=corners):ScanCapture=>({file:new File([text],'invoice.jpg',{type:'image/jpeg'}),corners:c,method:'camera_still',width:4032,height:3024,automatic:true});
  let scan=await retainScanPage(scope,target,shot('page-one'),undefined,transact,clock);
  scan=await retainScanPage(scope,target,shot('page-two'),undefined,transact,clock);
  scan=await retainScanPage(scope,target,shot('page-three',null),undefined,transact,clock);
  assert.equal(scan.pages.length,3);assert.equal(new Set(scan.pages.map(p=>p.page.pageId)).size,3);
  assert([...stored.values()].every(isInvoiceScanDraft),'nothing is an upload row before Done');
  // Retake keeps position + logical page id, adds a version, and keeps the superseded capture.
  const second=scan.pages[1];scan=await retainScanPage(scope,target,shot('page-two-sharper'),second.rowId,transact,clock);
  assert.equal(scan.pages.length,3);assert.equal(scan.pages[1].page.pageId,second.page.pageId);assert.equal(scan.pages[1].page.version,2);
  assert.equal(await scan.pages[1].file.text(),'page-two-sharper');const superseded=stored.get(second.rowId)?.invoiceScan;assert(superseded?.role==='page','superseded capture is kept');assert.equal(superseded.active,false);
  await assert.rejects(retainScanPage(scope,target,shot('x'),second.rowId,transact,clock),/no longer in this scan/,'a stale retake cannot replace another page');
  // Failed local retention does not count a page and leaves the session intact.
  storageDown=true;await assert.rejects(retainScanPage(scope,target,shot('page-four'),undefined,transact,clock),/storage/);storageDown=false;
  assert.equal(scanSessionFrom([...stored.values()])?.pages.length,3);
  scan=await moveScanPage(scope,scan.pages[2].rowId,-1,transact,clock);assert.deepEqual(await Promise.all(scan.pages.map(p=>p.file.text())),['page-one','page-three','page-two-sharper']);
  await assert.rejects(setScanCorners(scope,scan.pages[1].rowId,[corners[0],corners[0],corners[2],corners[3]],transact,clock));
  scan=await setScanCorners(scope,scan.pages[1].rowId,corners,transact,clock);assert.deepEqual(scan.pages[1].page.corners,corners);assert.equal(scan.pages[1].page.version,1);
  const extra=await retainScanPage(scope,target,shot('page-four'),undefined,transact,clock);scan=await removeScanPage(scope,extra.pages[3].rowId,transact,clock);assert.equal(scan.pages.length,3);
  // Reload: the same draft scope resumes the same session and order; no duplicate session.
  const resumed=scanSessionFrom(clone([...stored.values()]))!;assert.equal(resumed.id,scan.id);assert.deepEqual(resumed.pages.map(p=>p.rowId),scan.pages.map(p=>p.rowId));
  assert.equal([...stored.values()].filter(r=>r.invoiceScan?.role==='session').length,1);
  assert.equal(scanSessionFrom([...stored.values()].map(r=>({...r,scope:'other'})).filter(r=>r.scope===scope)),null,'another draft never sees these pages');
  for(let i=0;i<5;i++)scan=await retainScanPage(scope,target,shot(`fill-${i}`),undefined,transact,clock);
  await assert.rejects(retainScanPage(scope,target,shot('ninth'),undefined,transact,clock),/Eight pages/);
  for(let i=0;i<5;i++)scan=await removeScanPage(scope,scan.pages.at(-1)!.rowId,transact,clock);
  // Done twice (double tap / second tab): one upload row, same reservation identity, ordered originals.
  const [doneA,doneB]=await Promise.all([finalizeScanSession(scope,scan.id,transact,clock),finalizeScanSession(scope,scan.id,transact,clock)]);
  assert.equal(doneA.id,scan.id);assert.equal(doneB.id,scan.id);assert(!isInvoiceScanDraft(doneA));
  assert.deepEqual(await Promise.all(doneA.invoiceFiles!.map(f=>f.text())),['page-one','page-three','page-two-sharper'],'original bytes in active order');
  assert.deepEqual(doneA.invoiceScanPages!.map(p=>p.corners),[corners,corners,corners]);assert.equal(doneA.invoiceScanPages![2].version,2);
  assert.equal([...stored.values()].filter(r=>r.scope===scope).length,1,'page rows released into the single upload row');
  const nextScan=await retainScanPage(scope,target,shot('replacement'),undefined,transact,clock);assert.notEqual(nextScan.id,scan.id,'a replacement invoice gets its own identity');
  // ---- Derivative before OCR: scan id recorded before the run is queued; originals still uploaded ----
  const order:string[]=[];let scanSaved:PurchasePhoto={...doneA,scope:'scan-scope',invoiceFiles:doneA.invoiceFiles!.slice(0,2),invoiceScanPages:[doneA.invoiceScanPages![0],{...doneA.invoiceScanPages![1],corners:null}]};
  let correctionFails:0|503|400=503,startBody:unknown;
  const scanIO={
    read:async()=>[clone(scanSaved)],store:async(v:PurchasePhoto)=>{scanSaved=clone(v);},
    upload:async(f:File)=>{order.push(`upload:${f.name}`);return {id:`asset-${f.name}`,url:'/a',pageId:f.name,version:1};},
    correct:async(id:string,c:Quad)=>{order.push(`correct:${id}`);assert.deepEqual(c,corners);if(correctionFails)throw Object.assign(Error('derivative failed'),{status:correctionFails});return `scan-of-${id}`;},
    request:async(url:string,body?:unknown)=>{order.push(`start:${url}`);startBody=body;return {id:'scan-run',stage:'queued'};},
  };
  await assert.rejects(uploadPurchaseInvoice(scanSaved,scanIO),/derivative failed/,'one transient correction failure pauses before reading');
  assert.equal(scanSaved.status,'failed');assert.equal(scanSaved.invoicePages?.length,2);assert(!order.some(o=>o.startsWith('start')));
  correctionFails=0;await uploadPurchaseInvoice(scanSaved,scanIO);
  assert.deepEqual(order,['upload:invoice-page-1.jpg','upload:invoice-page-2.jpg','correct:asset-invoice-page-1.jpg','correct:asset-invoice-page-1.jpg','start:/api/capture/invoices/start'],'no reupload; correction precedes reading');
  assert.equal(scanSaved.invoiceScanPages?.[0].scan,'scan-of-asset-invoice-page-1.jpg');assert.equal(scanSaved.invoiceScanPages?.[1].scan,undefined,'page without corners reads its original');
  assert.deepEqual((startBody as {assetIds:string[]}).assetIds,['asset-invoice-page-1.jpg','asset-invoice-page-2.jpg']);
  await uploadPurchaseInvoice(scanSaved,scanIO);assert.equal(order.length,5,'retry after enqueue neither re-corrects nor re-queues');
  // A rejected crop (4xx) falls back to the original rather than blocking reading.
  let rejectedSaved:PurchasePhoto={...doneA,id:'rejected-crop',scope:'rejected',invoiceFiles:doneA.invoiceFiles!.slice(0,1),invoiceScanPages:doneA.invoiceScanPages!.slice(0,1)};correctionFails=400;
  await uploadPurchaseInvoice(rejectedSaved,{...scanIO,read:async()=>[clone(rejectedSaved)],store:async(v:PurchasePhoto)=>{rejectedSaved=clone(v);}});
  assert.equal(rejectedSaved.invoiceScanPages?.[0].scan,null);assert.match(rejectedSaved.invoiceScanPages?.[0].scanError||'',/derivative failed/);assert.equal(rejectedSaved.invoiceRun?.id,'scan-run');
  console.log(
    "PASS invoice retry checkpoints, same-tab duplicate suppression, original retention until enqueue, and completed-run recovery without reupload; scan sessions retain/retake/reorder/recover locally, finalize once, and derive the corrected page before reading with original fallback.",
  );
}
void main();
