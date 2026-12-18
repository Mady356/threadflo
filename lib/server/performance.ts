import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID} from 'node:crypto';
import {acceptTrace, diagnosisEnabled, recordRouteTiming, withRequestTrace} from '@/lib/performance/diagnosis';

type Timing={name:string;ms:number};
type Store=Timing[]&{queries?:number};
const context=new AsyncLocalStorage<Store>();
export const performanceEnabled=()=>process.env.THREADFLO_PERF==='1'||(process.env.NODE_ENV==='development'&&process.env.THREADFLO_PERF!=='0');
/** Labels must be static: never pass record IDs, SQL, names, tokens or request bodies. */
/** Call beside a real database request. A span name is not a query count. */
export function noteDatabaseQuery(){const timings=context.getStore();if(!timings)return;timings.queries=(timings.queries??0)+1;}
export async function perfSpan<T>(name:string,work:()=>PromiseLike<T>|T):Promise<T>{
 const timings=context.getStore();if(!timings)return await work();const start=performance.now();
 try{return await work();}finally{if(timings.length<64)timings.push({name,ms:performance.now()-start});}
}
function traceFrom(args: unknown[]) {
 const request = args[0];
 if (!request || typeof request !== 'object' || !('headers' in request)) return null;
 const headers = (request as { headers?: { get?: (name: string) => string | null } }).headers;
 return acceptTrace(headers?.get?.('x-threadflo-trace'));
}
export function instrumentRoute<A extends unknown[],R extends Response>(name:string,handler:(...args:A)=>Promise<R>,options?:{always?:boolean}){
 return async(...args:A):Promise<R>=>{
  const collect=options?.always||performanceEnabled()||diagnosisEnabled();
  if(!collect)return handler(...args);
  const timings:Store=[],start=performance.now();
  timings.queries=0;
  const trace=traceFrom(args)??randomUUID();
  return withRequestTrace(trace,()=>context.run(timings,async()=>{
   try{const response=await handler(...args);timings.push({name:'total',ms:performance.now()-start});
    response.headers.set('Server-Timing',timings.map(t=>`${t.name.replace(/[^a-zA-Z0-9_-]/g,'_')};dur=${t.ms.toFixed(1)}`).join(', '));
    const bytes = Number(response.headers.get('content-length'));
    recordRouteTiming({ route: name, trace, ok: true, status: response.status, timings, bytes: Number.isFinite(bytes) ? bytes : undefined, queries: timings.queries });
    if(performanceEnabled()||options?.always)console.info('[threadflo-perf]',{route:name,status:response.status,timings:timings.map(t=>({name:t.name,ms:+t.ms.toFixed(1)}))});
    return response;
    }catch(error){recordRouteTiming({ route: name, trace, ok: false, status: 500, timings: [...timings, { name: 'total', ms: performance.now()-start }], queries: timings.queries });
    if(performanceEnabled()||options?.always)console.info('[threadflo-perf]',{route:name,failed:true,totalMs:Math.round(performance.now()-start)});throw error;}
  }));
 };
}
