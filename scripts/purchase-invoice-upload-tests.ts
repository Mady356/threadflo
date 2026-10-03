import assert from "node:assert/strict";
import { uploadPurchaseInvoice } from "../lib/threadflo/purchase-invoice-upload";
import type { PurchasePhoto } from "../lib/threadflo/purchase-photo-outbox";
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
  console.log(
    "PASS invoice retry checkpoints, same-tab duplicate suppression, original retention until enqueue, and completed-run recovery without reupload.",
  );
}
void main();
