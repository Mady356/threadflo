import {AsyncLocalStorage} from 'node:async_hooks';

type Timing={name:string;ms:number};
const context=new AsyncLocalStorage<Timing[]>();
export const performanceEnabled=()=>process.env.THREADFLO_PERF==='1'||(process.env.NODE_ENV==='development'&&process.env.THREADFLO_PERF!=='0');
/** Labels must be static: never pass record IDs, SQL, names, tokens or request bodies. */
export async function perfSpan<T>(name:string,work:()=>PromiseLike<T>|T):Promise<T>{
 const timings=context.getStore();if(!timings)return await work();const start=performance.now();
 try{return await work();}finally{if(timings.length<64)timings.push({name,ms:performance.now()-start});}
}
export function instrumentRoute<A extends unknown[],R extends Response>(name:string,handler:(...args:A)=>Promise<R>,options?:{always?:boolean}){
 return async(...args:A):Promise<R>=>{
  if(!options?.always&&!performanceEnabled())return handler(...args);
  const timings:Timing[]=[],start=performance.now();
  return context.run(timings,async()=>{
   try{const response=await handler(...args);timings.push({name:'total',ms:performance.now()-start});
    response.headers.set('Server-Timing',timings.map(t=>`${t.name.replace(/[^a-zA-Z0-9_-]/g,'_')};dur=${t.ms.toFixed(1)}`).join(', '));
    console.info('[threadflo-perf]',{route:name,status:response.status,timings:timings.map(t=>({name:t.name,ms:+t.ms.toFixed(1)}))});return response;
   }catch(error){console.info('[threadflo-perf]',{route:name,failed:true,totalMs:Math.round(performance.now()-start)});throw error;}
  });
 };
}
