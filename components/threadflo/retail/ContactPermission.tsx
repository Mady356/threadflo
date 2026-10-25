'use client';
import {useEffect,useState} from 'react';
import {Button} from '../ui';
export function ContactPermission({entity,customer,withdraw}:{entity:string;customer:string;withdraw:()=>void}){
 const [permission,setPermission]=useState<{allowed:boolean;recorded_at:string}|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 useEffect(()=>{let live=true;void fetch(`/api/sales/customer-permission?entity=${entity}&customer=${customer}`,{cache:'no-store'}).then(async r=>{const b=await r.json();if(!r.ok)throw Error(b.error||'Could not load permission.');if(live)setPermission(b.permission);}).catch(e=>{if(live)setError(e.message);}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[entity,customer]);
 return <div className="retail-form">{loading?<p role="status">Checking permission…</p>:error?<p role="alert" className="retail-error">{error}</p>:<p>{permission?.allowed?'Permission given for saved items and visits.':'No permission to contact about saved items or visits.'}</p>}{permission?<small className="retail-muted">Recorded {new Date(permission.recorded_at).toLocaleString()}</small>:null}<Button onClick={withdraw}>Withdraw permission</Button></div>;
}
