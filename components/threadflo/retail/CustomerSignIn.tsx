'use client';
import {useEffect,useRef,useState} from 'react';
import {Button} from '../ui';
import {SalesCustomer} from '../sales/SalesCustomer';
export type RetailCustomer={id:string;name:string;phone:string;verificationId?:string;context:'verified'|'staff';consent?:{commandId?:string;allowed:boolean;wording:string;scope:string;at:string}};
const CONSENT='Allow this shop to contact me about saved items and visits.';
export function CustomerSignIn({entity,onSelect,onWalkIn}:{entity:string;onSelect:(c:RetailCustomer)=>void;onWalkIn:()=>void}){
 const [step,setStep]=useState<'phone'|'code'|'name'|'staff'>('phone'),[phone,setPhone]=useState(''),[code,setCode]=useState(''),[name,setName]=useState(''),[permission,setPermission]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[retryAt,setRetryAt]=useState(0);
 const challenge=useRef(''),permissionId=useRef(crypto.randomUUID());
 const [now,setNow]=useState(Date.now);useEffect(()=>{if(!retryAt)return;const t=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(t);},[retryAt]);
 async function request(action:string){if(busy)return;setBusy(true);setError('');try{
  const r=await fetch('/api/sales/customer-verification',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,entity,phone,code,id:challenge.current,name})}),b=await r.json();
  if(!r.ok)throw Error(b.error||'Verification unavailable.');
  if(action==='issue'){challenge.current=b.id;setRetryAt(Date.now()+Number(b.retryAfter||60)*1000);setStep('code');}
  else if(b.customer)onSelect({...b.customer,verificationId:b.verificationId,context:'verified',consent:{...(permission?{commandId:permissionId.current}:{}),allowed:permission,wording:CONSENT,scope:'saved_items_and_visits',at:new Date().toISOString()}});
  else setStep('name');
 }catch(e){setError(e instanceof Error?e.message:'Verification unavailable.');}finally{setBusy(false);}}
 if(step==='staff')return <><p className="retail-muted" style={{padding:'0 16px'}}>Authorised staff lookup · this does not verify the customer.</p><SalesCustomer select={c=>onSelect({...c,context:'staff'})}/><Button onClick={()=>setStep('phone')}>Back to customer sign-in</Button></>;
 return <div className="retail-form">
 {step==='phone'?<label>Mobile number<input autoFocus type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={e=>setPhone(e.target.value)}/></label>:step==='code'?<><label>Verification code<input autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))}/></label><Button disabled={busy||now<retryAt} onClick={()=>void request('issue')}>Resend code</Button></>:<label>Name<input autoFocus autoComplete="name" value={name} maxLength={150} onChange={e=>setName(e.target.value)}/></label>}
 <label className="retail-opt-in"><input type="checkbox" checked={permission} onChange={e=>setPermission(e.target.checked)}/>{CONSENT}</label>
 {error?<p role="alert" className="retail-error">{error}</p>:null}
 <Button variant="primary" disabled={busy||(step==='code'&&code.length!==6)||(step==='name'&&!name.trim())} onClick={()=>void request(step==='phone'?'issue':step==='code'?'verify':'register')}>{busy?'Checking…':step==='phone'?'Send code':step==='code'?'Verify':'Continue'}</Button>
 <Button disabled={busy} onClick={onWalkIn}>Continue as a walk-in</Button><button className="tf-link" onClick={()=>setStep('staff')}>Staff customer lookup</button>
 </div>;
}
