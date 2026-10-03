"use client";
import { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus } from 'lucide-react';
import { useOSStore } from '@/lib/os-store';
import { type VoucherLine } from '@/lib/threadflo/voucher-config';
import { Alert, Button, Field } from './ui';
import { Choices } from './OperationFlow';
import { COLOURS, DECORATION, FABRICS, NECKLINES, PRODUCT_TYPES } from '@/lib/threadflo/photo-review';
import { suggestItemBusinessCode } from '@/lib/worker-item-details';
import { ClothingEnrichment } from '@/components/vision/ClothingEnrichment';
import {retainProductPhoto,uploadProductPhoto} from '@/lib/passport/photo-upload';
import {purchasePhotos,type PurchasePhoto} from '@/lib/threadflo/purchase-photo-outbox';
import {useAuth} from '@/lib/auth';

/** Shared photo-first editor, used in-place over a purchase and standalone. */
export function ItemCapture({line,supplierId,draftId,onSaved,beforeUpload}:{line?:VoucherLine;draftId?:string;supplierId?:string;onSaved:(line:VoucherLine)=>void;beforeUpload?:()=>Promise<void>}){
 const s=useOSStore(),files=useRef<HTMLInputElement>(null);
 const auth=useAuth();
 const [pendingPhoto,setPendingPhoto]=useState<PurchasePhoto>();
 const identityKey=`threadflo:item-capture:${auth.user?.id||s.activeUser.id}:${s.businessGroup.id}:${s.activeEntityId}`;
 const [lineId]=useState(()=>{if(line?.id)return line.id;try{const saved=sessionStorage.getItem(identityKey);if(saved&&/^[0-9a-f-]{36}$/i.test(saved))return saved;const id=crypto.randomUUID();sessionStorage.setItem(identityKey,id);return id;}catch{return crypto.randomUUID();}});
 const [profileId,setProfileId]=useState(String(line?.clothingProfileId||""));
 const target={entity:s.activeEntityId,mode:"product" as const,targetType:line?.pid?'product' as const:'draft' as const,targetId:line?.pid||draftId||`item:${lineId}`,lineId};
 const photoScope=`item-capture:${auth.user?.id}:${s.businessGroup.id}:${target.entity}:${target.targetId}:${lineId}`;
 const supplierCode=String(line?.supplierCode||line?.code||'');
 const [name,setName]=useState(line?.name||''),[stage,setStage]=useState('Finished goods'),[rate,setRate]=useState(String(line?.rate||0)),[photo,setPhoto]=useState(line?.photo||''),[category,setCategory]=useState(String(line?.visualType||line?.category||'')),[colour,setColour]=useState(String(line?.visualColorName||'')),[neckline,setNeckline]=useState(String(line?.visualCollar||'')),[decoration,setDecoration]=useState(String(line?.visualDecoration||'')),[fabric,setFabric]=useState(String(line?.visualFabric||'')),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [imageId,setImageId]=useState(String(line?.visualImageId||'')),[jobId,setJobId]=useState(String(line?.visualJobId||'')),[analysis,setAnalysis]=useState(String(line?.visualStatus||''));
 useEffect(()=>{
  let active=true;
  void purchasePhotos(photoScope).then(async rows=>{
   let latest=rows.sort((a,b)=>b.createdAt-a.createdAt)[0];if(!latest||!active)return;
   if(latest.status==='pending'){try{await beforeUpload?.();latest=await uploadProductPhoto(latest);}catch(e){if(active){setPendingPhoto(latest);setError(e instanceof Error?e.message:'Photo attachment needs attention.');}return;}}
   if(!active)return;
   if(latest.productPhoto?.attached&&latest.asset){setPhoto(latest.asset.url);setImageId(latest.asset.id);setProfileId(latest.productPhoto.profileId!);setJobId(latest.productPhoto.runId!);}
   else{setPendingPhoto(latest);setError(latest.error||'Retry the retained photo.');}
  }).catch(e=>{if(active)setError(e.message);});
  return()=>{active=false;};
  // The durable identity, not parent callback identity, controls recovery.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[photoScope]);
 async function upload(file?:File){setBusy(true);setError('');try{
  const retained=file?await retainProductPhoto(file,target,{category:category||'unknown',role:'overview',makeMain:false},photoScope):pendingPhoto;
  if(!retained)throw Error('Choose a photo first.');setPendingPhoto(retained);
  await beforeUpload?.();const saved=await uploadProductPhoto(retained);setPhoto(saved.asset!.url);setImageId(saved.asset!.id);setProfileId(saved.productPhoto!.profileId!);setJobId(saved.productPhoto!.runId!);setAnalysis('processing');setPendingPhoto(undefined);
 }catch(e){const retained=(await purchasePhotos(photoScope)).sort((a,b)=>b.createdAt-a.createdAt)[0];if(retained)setPendingPhoto(retained);setError(e instanceof Error?e.message:'Could not save photo');}finally{setBusy(false);}}
 function save(){setBusy(true);setError('');try{const item=s.createItemMaster({item_name:name,supplier_id:supplierId||null,supplier_item_code:supplierCode||null,supplier_item_description:line?.name||name,category:category||'Uncategorised',colour,fabric,neck:neckline,embroidery:decoration,default_rate:Number(rate)||0,sale_rate:Number(rate)||0,default_unit:String(line?.unit||'pcs'),notes:JSON.stringify({inventoryStage:stage,photo,neckline,decoration,clothingProfileId:profileId}),inventory_class:stage==='Raw material'?'raw':stage==='Work in progress'?'semi_finished':'finished'});if(!item)throw Error('Could not create the item.');const supplier=s.parties.find(party=>party.id===supplierId);const businessCode=suggestItemBusinessCode({item,supplier,existingCodes:[...s.itemMasters.flatMap(existing=>[existing.business_item_code,existing.barcode]),...s.products.flatMap(product=>[product.business_product_code,product.barcode_value,product.barcode])]});if(businessCode)s.updateItemMaster(item.id,{business_item_code:businessCode});if(!line?.id){try{sessionStorage.removeItem(identityKey);}catch{/* Saved item identity remains in its profile. */}}onSaved({...line,id:lineId,clothingProfileId:profileId,pid:line?.pid||'',name,code:businessCode||item.business_item_code||'',supplierCode,photo,itemMasterId:item.id,category:category||'Uncategorised',visualType:category||'Not identified',visualColorName:colour||'Not identified',visualCollar:neckline||'Not identified',visualDecoration:decoration||'Not identified',visualFabric:fabric||'Not identified',visualImageId:imageId,visualJobId:jobId,visualStatus:analysis||'',visualReview:line?.visualReview||'skipped',needsSetup:false,matchStatus:'added',highlight:true,qty:line?.qty||0,rate:Number(rate)||0});}catch(e){setError(e instanceof Error?e.message:'Could not save item');}finally{setBusy(false);}}
 return <div className="tf-stack tf-item-capture">{error?<Alert title={error} tone="urgent"/>:null}{photo?<div className="tf-capture-photo"><img src={photo} alt={name||'Item photo'}/><button className="tf-button" onClick={()=>files.current?.click()}>Change photo</button></div>:<div className="tf-photo-slot"><Camera/><h2>Main photo</h2><p className="tf-cap">A clear photo helps identify this item next time.</p><Button variant="primary" onClick={()=>{if(files.current){files.current.setAttribute('capture','environment');files.current.click();}}}><Camera/>Take photo</Button><button className="tf-link" onClick={()=>{files.current?.removeAttribute('capture');files.current?.click();}}><ImagePlus/>Add photo</button></div>}
 <input className="tf-file" type="file" accept="image/*" ref={files} onChange={e=>{const file=e.target.files?.[0];if(file)void upload(file);e.target.value='';}}/>
 {pendingPhoto?<Button disabled={busy} onClick={()=>void upload()}>Retry retained photo</Button>:null}
 <div className="tf-fields"><Field label="Item name" value={name} onChange={v=>setName(String(v))}/>{supplierCode?<Field label="Supplier code" value={supplierCode} readOnly/>:null}<Field label="Your item code" value="Generated when saved" readOnly/><Field label="Rate" value={rate} type="number" onChange={v=>setRate(String(v))}/></div>
 <Choices label="Inventory stage" value={stage} options={['Raw material','Work in progress','Finished goods']} onChange={setStage}/>
 {analysis==='processing'?<Alert title="Analysing clothing attributes">Suggestions will appear here automatically. You can choose details now or save while analysis continues.</Alert>:analysis==='failed'?<Alert title="Photo analysis needs another try" tone="watch">Choose the attributes manually and save the item.</Alert>:photo?<p className="tf-cap">Confirm the suggested attributes. Choose Other when the exact value is not listed.</p>:null}
 <Choices label="Product type" value={category} options={PRODUCT_TYPES} onChange={setCategory}/><Choices label="Colour" value={colour} options={COLOURS} onChange={setColour}/>{category.toLowerCase()!=="saree"&&category.toLowerCase()!=="dupatta"?<Choices label="Neckline" value={neckline} options={NECKLINES} onChange={setNeckline}/>:null}<Choices label="Decoration" value={decoration} options={DECORATION} onChange={setDecoration}/><Choices label="Fabric / trade label (entered text, not verified fibre)" value={fabric} options={FABRICS} onChange={setFabric}/>
 <ClothingEnrichment target={target} name={name} profileId={profileId} onProfile={setProfileId} onPhoto={setPhoto} beforeUpload={beforeUpload}/>
 <Button variant="primary" disabled={busy||!name.trim()} onClick={save}>{busy?'Saving item…':line?'Save item and continue':'Save item'}</Button>
 </div>;
}
