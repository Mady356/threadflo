// Snapshots are issued by the caller from already authorized sources.
// No free-form text becomes a typed fact through this interface.
import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const required=xs=>xs.every(x=>typeof x==='string'&&x.trim().length>0)
const order=(a,b)=>a.key.localeCompare(b.key)
export function snapshot(scope,sources) {
  const {businessId,entityId,storeId,productId,variantId}=scope
  const target=[businessId,entityId,storeId,productId,variantId]
  if(!required(target)||!sources.length)throw Error('Missing scope or evidence')
  const keys=new Set()
  const records=sources.map(source=>{
    const {sourceId,revision,quote}=source
    if(!required([sourceId,revision,quote]) ||
      !isDeepStrictEqual(target,[source.businessId,source.entityId,source.storeId,source.productId,source.variantId]))
      throw Error('Invalid source scope')
    const key=digest([...target,sourceId])
    if(keys.has(key))throw Error('Duplicate source')
    keys.add(key)
    return {key,sourceId,revision,quote,version:digest([key,revision,quote])}
  }).sort(order)
  return {fingerprint:digest(records),records}
}
export function cite(snapshot,keys){
  if(!Array.isArray(keys)||!keys.length||keys.length!==new Set(keys).size)throw Error('Invalid references')
  const records=keys.map(key=>{
    const record=snapshot.records.find(r=>r.key===key)
    if(!record)throw Error('Missing source')
    return structuredClone(record)
  }).sort(order)
  return {fingerprint:snapshot.fingerprint,records}
}
export function current(snapshot,proposal){
  try{return isDeepStrictEqual(cite(snapshot,proposal.records.map(r=>r.key)),proposal)}
  catch{return false}
}
// For a replay, accept only stable evidence *and* verdict and a current source
// snapshot. This is a consistency check, never proof of semantic correctness.
export function reconcile(snapshot,a,b){
  if(!current(snapshot,a?.citation)||!current(snapshot,b?.citation))return 'invalid'
  if(!['yes','no','unknown','conflict'].includes(a.verdict)||a.verdict!==b.verdict)return 'unstable_verdict'
  if(!isDeepStrictEqual(a.citation,b.citation))return 'unstable_sources'
  return ['unknown','conflict'].includes(a.verdict)?'unresolved':'review'
}
