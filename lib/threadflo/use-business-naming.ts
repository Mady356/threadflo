"use client";
import {useEffect,useState} from 'react';
import {useAuth} from '@/lib/auth';
import {captureJSON} from '@/lib/smart-capture/client';
import {validNamingRule,type ItemNamingRule} from './item-naming';
export function useBusinessNamingRule(){
 const auth=useAuth(),scope=`${auth.user?.id || ''}:${auth.user?.businessId || ''}`;
 const [saved,setSaved]=useState<{scope:string;rule:ItemNamingRule}|null>(null);
 useEffect(()=>{if(auth.status!=='authenticated')return;let live=true;const load=()=>void captureJSON('/api/item-naming').then(r=>{if(live&&validNamingRule(r.rule))setSaved({scope,rule:r.rule});}).catch(()=>{if(live)setSaved(null);});load();window.addEventListener('focus',load);return()=>{live=false;window.removeEventListener('focus',load);};},[scope,auth.status]);
 return saved?.scope===scope?saved.rule:null;
}
