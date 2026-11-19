'use client';
import {useEffect} from 'react';
import {usePathname,useSearchParams,useRouter} from 'next/navigation';
import {useAuth} from '@/lib/auth';
import {lastScreenKey,resumableScreen} from '@/lib/threadflo/last-screen';

export function LastScreenTracker() {
  const auth=useAuth(),path=usePathname(),params=useSearchParams();
  const user=auth.user?.id,business=auth.user?.businessId,query=params.toString();
  useEffect(()=>{
    if(auth.status!=='authenticated'||auth.needsRecovery||!user||!business)return;
    const screen=resumableScreen(`${path}${query?`?${query}`:''}`);
    if(screen)try{localStorage.setItem(lastScreenKey(user,business),screen);}catch{/* Navigation works without storage. */}
  },[auth.status,auth.needsRecovery,user,business,path,query]);
  return null;
}

export function ResumeLastScreen() {
  const auth=useAuth(),router=useRouter(),user=auth.user?.id,business=auth.user?.businessId;
  useEffect(()=>{
    if(auth.status!=='authenticated'||auth.needsRecovery||!user||!business)return;
    let href='/purchase';
    try{href=resumableScreen(localStorage.getItem(lastScreenKey(user,business))||'')||href;}catch{}
    router.replace(href);
  },[auth.status,auth.needsRecovery,user,business,router]);
  return <div className="tf-loading" role="status">Opening your last screen…</div>;
}
