import {mapConcurrent} from '@/lib/async-work';
import type {CatalogueProfile} from './catalogue';

/** Per-mounted-scope cache: no retained cross-account results. */
export function createCatalogueLoader(ids:string[], read:(ids:string[])=>Promise<CatalogueProfile[]>, publish:(rows:CatalogueProfile[])=>void) {
  let active=true;
  const allowed=new Set(ids), touched=new Map<string,number>(), rows=new Map<string,CatalogueProfile>();
  const emit=()=>{if(active)publish(Array.from(rows.values()));};
  const batches=Array.from({length:Math.ceil(ids.length/100)},(_,i)=>ids.slice(i*100,i*100+100));
  const ready=mapConcurrent(batches,3,async batch=>{
    if(!active)return;
    const loaded=await read(batch);
    if(!active)return;
    for(const row of loaded)if(allowed.has(row.productId)&&batch.includes(row.productId)&&!touched.has(row.productId))rows.set(row.productId,row);
    emit();
  });
  async function refresh(id:string) {
    if(!active||!allowed.has(id))return;
    const revision=(touched.get(id)||0)+1;touched.set(id,revision);
    // Tombstone prevents cleared values falling back to legacy descriptions.
    rows.set(id,{productId:id,profileId:'',selected:[]});emit();
    const loaded=await read([id]);
    if(!active||touched.get(id)!==revision)return;
    rows.set(id,loaded.find(p=>p.productId===id)||{productId:id,profileId:'',selected:[]});emit();
  }
  return {ready,refresh,dispose(){active=false;}};
}
