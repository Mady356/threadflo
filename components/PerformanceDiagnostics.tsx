"use client";
import {Profiler,useEffect,type ReactNode} from 'react';
import {usePathname} from 'next/navigation';

type Sample={kind:string;screen:string;ms:number;bytes?:number};
declare global {interface Window {__threadfloPerf?:Sample[];}}
const enabled=process.env.NEXT_PUBLIC_THREADFLO_PERF==='1'||(process.env.NODE_ENV==='development'&&process.env.NEXT_PUBLIC_THREADFLO_PERF!=='0');
// An allowlisted label, not the pathname: IDs, query text and names stay out of logs.
export function screenLabel(path:string){
 if(path.startsWith('/api/')){const group=path.split('/')[2];return ['operational','auth','ocr','uploads','capture','visual-decomposition','sales','purchase-invoices','intelligence'].includes(group)?`api:${group}`:'api:other';}
 if(path.startsWith('/r/'))return 'record-detail';
 if(path.startsWith('/more/'))return ['products','items','customers','suppliers','parties'].includes(path.split('/')[2])?`master:${path.split('/')[2]}`:'more';
 return ['purchase','sales','production','search','intelligence','login'].includes(path.split('/')[1])?`${path.split('/')[1]}${path.split('/').length>2?':form':''}`:'home';
}
function report(sample:Sample){const rows=window.__threadfloPerf||(window.__threadfloPerf=[]);rows.push(sample);if(rows.length>200)rows.shift();console.debug('[threadflo-perf]',sample);}
let navigation:{at:number;to:string}|null=null;
export function PerformanceBoundary({children}:{children:ReactNode}){
 const pathname=usePathname();
 return enabled?<Profiler id={screenLabel(pathname)} onRender={(id,_phase,actualDuration)=>report({kind:'react-render',screen:id,ms:+actualDuration.toFixed(1)})}>{children}</Profiler>:<>{children}</>;
}
export function PerformanceDiagnostics(){
 const pathname=usePathname();
 useEffect(()=>{if(!enabled)return;
  const click=(event:MouseEvent)=>{if(event.defaultPrevented||event.metaKey||event.ctrlKey||event.shiftKey||event.button!==0)return;const a=(event.target as Element)?.closest?.('a[href]');if(!a)return;const url=new URL(a.getAttribute('href')!,location.href);if(url.origin===location.origin&&url.pathname!==location.pathname)navigation={at:performance.now(),to:url.pathname};};
  document.addEventListener('click',click);
  const observer=new PerformanceObserver(list=>{for(const entry of list.getEntries()){if(entry.entryType==='resource'){const r=entry as PerformanceResourceTiming,url=new URL(r.name);if(url.origin===location.origin&&url.pathname.startsWith('/api/'))report({kind:'request',screen:screenLabel(url.pathname),ms:+r.duration.toFixed(1),bytes:r.encodedBodySize});}else if(entry.entryType==='longtask')report({kind:'longtask',screen:screenLabel(location.pathname),ms:+entry.duration.toFixed(1)});}});
  observer.observe({entryTypes:PerformanceObserver.supportedEntryTypes.filter(t=>['resource','longtask'].includes(t))});
  return()=>{document.removeEventListener('click',click);observer.disconnect();};
 },[]);
 useEffect(()=>{if(!enabled)return;let second=0;const first=requestAnimationFrame(()=>{second=requestAnimationFrame(()=>{const pending=navigation;if(pending?.to===pathname){report({kind:'navigation-to-paint',screen:screenLabel(pathname),ms:+(performance.now()-pending.at).toFixed(1)});navigation=null;}else report({kind:'route-commit',screen:screenLabel(pathname),ms:+performance.now().toFixed(1)});});});return()=>{cancelAnimationFrame(first);cancelAnimationFrame(second);};},[pathname]);
 return null;
}
