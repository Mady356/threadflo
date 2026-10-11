import assert from 'node:assert/strict';

class MemoryStorage {
  private values=new Map<string,string>();
  get length(){return this.values.size;}
  key(index:number){return Array.from(this.values.keys())[index]??null;}
  getItem(key:string){return this.values.get(key)??null;}
  setItem(key:string,value:string){this.values.set(key,String(value));}
  removeItem(key:string){this.values.delete(key);}
  clear(){this.values.clear();}
}
const localStorage=new MemoryStorage();
// Object.keys(storage) is how the cache and clearAccountWorkspace enumerate keys.
const storage=new Proxy(localStorage,{ownKeys:target=>Array.from({length:target.length},(_,i)=>target.key(i)!),getOwnPropertyDescriptor:()=>({enumerable:true,configurable:true})});
(globalThis as any).window={localStorage:storage};

async function main(){
  const {readCache,writeCache,clearClientCache}=await import('../lib/client-cache');
  const prefix='threadflo:cache:v1:';

  // Scoped keys never leak between accounts.
  writeCache('sales-home:biz-a:user-a:entity','alpha');
  assert.equal(readCache('sales-home:biz-a:user-a:entity'),'alpha');
  assert.equal(readCache('sales-home:biz-b:user-b:entity'),null);
  assert.equal(readCache(''),null);

  // Persisted entries are read after a reload (nothing in memory yet).
  localStorage.setItem(prefix+'reload',JSON.stringify({at:Date.now(),data:{rows:[1,2]}}));
  assert.deepEqual(readCache('reload'),{rows:[1,2]});

  // Expired and corrupt entries are ignored.
  localStorage.setItem(prefix+'old',JSON.stringify({at:Date.now()-8*24*60*60*1000,data:'stale'}));
  assert.equal(readCache('old'),null);
  localStorage.setItem(prefix+'broken','{');
  assert.equal(readCache('broken'),null);

  // Persisted entries are capped, evicting the oldest.
  clearClientCache();
  for(let i=0;i<70;i++){localStorage.setItem(prefix+'seed'+i,JSON.stringify({at:i,data:i}));}
  writeCache('newest',1);
  const kept=Object.keys(storage).filter(key=>key.startsWith(prefix));
  assert.equal(kept.length,60);
  assert.ok(kept.includes(prefix+'newest'));
  assert.ok(!kept.includes(prefix+'seed0'));

  // Sign-out clears memory and storage, leaving unrelated keys alone.
  localStorage.setItem('threadflo:draft:keep','1');
  clearClientCache();
  assert.equal(readCache('newest'),null);
  assert.equal(readCache('sales-home:biz-a:user-a:entity'),null);
  assert.equal(Object.keys(storage).filter(key=>key.startsWith(prefix)).length,0);
  assert.equal(localStorage.getItem('threadflo:draft:keep'),'1');

  // Storage failures fall back to the in-memory copy.
  const failing=Object.assign(Object.create(storage),{setItem(){throw new Error('QuotaExceededError');}});
  (globalThis as any).window={localStorage:failing};
  writeCache('memory-only',{ok:true});
  assert.deepEqual(readCache('memory-only'),{ok:true});
  console.log('PASS client cache: account-scoped keys, reload persistence, expiry/corruption, bounded eviction, sign-out clearing, quota fallback');
}
main().catch(error=>{console.error(error);process.exit(1);});
