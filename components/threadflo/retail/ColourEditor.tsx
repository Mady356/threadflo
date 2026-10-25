'use client';
import {useEffect,useRef,useState} from 'react';
import dynamic from 'next/dynamic';
import {Camera} from 'lucide-react';
import {useAuth} from '@/lib/auth';
import {retainProductPhoto,uploadProductPhoto} from '@/lib/passport/photo-upload';
import type {PurchasePhoto} from '@/lib/threadflo/purchase-photo-outbox';
import {Button} from '../ui';
const GarmentCamera=dynamic(()=>import('@/components/vision/GuidedProductCamera').then(m=>m.GuidedProductCamera));
export function ColourEditor({product,entity,onSave,onCancel}:{product:string;entity:string;onSave:(name:string)=>void;onCancel:()=>void}){
 const auth=useAuth(),[name,setName]=useState(''),[camera,setCamera]=useState(false),[image,setImage]=useState<string>(),[row,setRow]=useState<PurchasePhoto>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>()=>{if(image)URL.revokeObjectURL(image);},[image]);
 const operation=useRef(crypto.randomUUID()),source=useRef<PurchasePhoto>();
 const scope=`retail-colour:${auth.user?.businessId}:${auth.user?.id}:${entity}:${product}:${operation.current}`;
 async function attach(file:File){
  setBusy(true);setError('');
  try{const retained=await retainProductPhoto(file,{entity,mode:'product',targetType:'product',targetId:product,lineId:'main'},{role:'detail',category:'',makeMain:false},scope);source.current=retained;setRow(retained);setImage(URL.createObjectURL(file));setCamera(false);await retryPhoto(retained);}
  catch(e){setError(e instanceof Error?e.message:'Photo retained; retry upload.');throw e;}finally{setBusy(false);}
 }
 async function retryPhoto(retained=source.current){if(!retained)return;const complete=await uploadProductPhoto(retained);source.current=complete;setRow(complete);}
 async function save(){if(busy||!name.trim())return;setBusy(true);setError('');try{
  const r=await fetch('/api/retail/colours',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({operationId:operation.current,entity,productId:product,name:name.trim(),assetId:row?.status==='stored'?row.asset?.id:undefined})}),b=await r.json();
  if(!r.ok)throw Error(b.error||'Could not save colour.');onSave(b.name||name.trim());
 }catch(e){setError(e instanceof Error?e.message:'Could not save colour.');}finally{setBusy(false);}}
 return <div className="retail-form"><label>Name<input autoFocus value={name} maxLength={80} onChange={e=>{setName(e.target.value);operation.current=crypto.randomUUID();}}/></label>
 {image?<img src={image} alt="Selected colour reference" style={{width:96,height:96,objectFit:'cover',borderRadius:10}}/>:null}
 <Button disabled={busy} onClick={()=>setCamera(true)}><Camera size={18}/>{image?'Replace photo':'Add photo'}</Button>
 {row&&row.status!=='stored'?<><p className="retail-muted">Photo retained on this device.</p><Button disabled={busy} onClick={()=>{setBusy(true);void retryPhoto().catch(e=>setError(e.message)).finally(()=>setBusy(false));}}>Retry retained photo</Button></>:null}
 {error?<p role="alert" className="retail-error">{error}</p>:null}
 <div className="retail-actions"><Button disabled={busy} onClick={onCancel}>Cancel</Button><Button variant="primary" disabled={busy||!name.trim()} onClick={()=>void save()}>{busy?'Saving…':'Save'}</Button></div>
 {camera?<GarmentCamera context="Colour reference" offerDetail={false} onClose={()=>setCamera(false)} onDone={()=>setCamera(false)} onRetain={file=>attach(file)}/>:null}
 </div>;
}
