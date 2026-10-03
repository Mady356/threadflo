'use client';
import dynamic from 'next/dynamic';
import {useEffect,useRef,useState} from 'react';
import {useAuth} from '@/lib/auth';
import './passport.css';
const SharedPassport=dynamic(()=>import('./SharedPassport'),{loading:()=> <p className="pp-loading">Loading product…</p>});
export function PassportButton({productId,children='Product detail',returnLabel='Back to task'}:{productId:string;children?:React.ReactNode;returnLabel?:string}){
 const [open,setOpen]=useState(false),dialog=useRef<HTMLDialogElement>(null),auth=useAuth();
 const scope=`${auth.user?.id}:${auth.user?.businessId}`;
 useEffect(()=>{setOpen(false);},[scope]);
 useEffect(()=>{if(open)dialog.current?.showModal();else dialog.current?.close();},[open]);
 return <><button type="button" className="pp-link" onClick={e=>{e.stopPropagation();setOpen(true);}}>{children}</button>{open?<dialog className="pp-dialog" ref={dialog} onCancel={e=>{e.preventDefault();dialog.current?.dispatchEvent(new Event('passport-close'));}}><SharedPassport key={`${scope}:${productId}`} productId={productId} returnLabel={returnLabel} onClose={()=>setOpen(false)}/></dialog>:null}</>;
}
