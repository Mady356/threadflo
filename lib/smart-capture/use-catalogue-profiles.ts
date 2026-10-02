'use client';
import {useEffect,useState} from 'react';
import {useAuth} from '@/lib/auth';
import {captureJSON} from './client';
import {createCatalogueLoader} from './catalogue-loader';
import type {CatalogueProfile} from './catalogue';

/** Exact-product reads; a review refreshes one product, not the whole branch. */
export function useCatalogueProfiles(entity:string, productIds:string[]) {
  const {user}=useAuth();
  const idsKey=Array.from(new Set(productIds)).sort().join(',');
  const scope=JSON.stringify([user?.id,user?.businessId,entity,idsKey]);
  const [state,setState]=useState<{scope:string;rows:CatalogueProfile[]}>({scope:'',rows:[]});
  useEffect(()=>{
    setState({scope,rows:[]});
    if(!user?.id||!user.businessId||!entity||!idsKey)return;
    const loader=createCatalogueLoader(idsKey.split(','),async batch=>{
      const r=await captureJSON(`/api/capture/profiles?entity=${encodeURIComponent(entity)}&ids=${encodeURIComponent(batch.join(','))}`,undefined,20000);
      return r.rows as CatalogueProfile[];
    },rows=>setState({scope,rows}));
    const changed=(event:Event)=>{
      const id=(event as CustomEvent<{productId?:string}>).detail?.productId;
      if(id)void loader.refresh(id).catch(()=>undefined);
    };
    window.addEventListener('passport-reviewed',changed);
    void loader.ready.catch(()=>undefined);
    return()=>{loader.dispose();window.removeEventListener('passport-reviewed',changed);};
  },[scope,idsKey,entity,user?.id,user?.businessId]);
  return state.scope===scope?state.rows:[];
}
