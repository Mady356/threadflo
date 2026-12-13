import fs from 'node:fs'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {cases,root} from './storefront-v23-decide.mjs'
import {frozen,decisions} from './storefront-v23-score.mjs'
import {compare} from './storefront-v23-order.mjs'
import {scope,matrix,orders} from './storefront-v24-matrix.mjs'
import {snapshot,cite,reconcile} from './storefront-v24-evidence.mjs'
export const folder='docs/intelligence/storefront-v24/'
const load=path=>JSON.parse(fs.readFileSync(path))
// Synthetic source IDs are assigned once at ingestion and travel with the
// respective records. V2.3's order scorer restores original source indices.
export function sources([id,,...quotes]){
  return quotes.map((quote,i)=>({...scope,sourceId:id+'-record-'+(i+1),revision:'frozen-v23',quote}))
}
export function paired(base,rotated){
  const before=decisions(base),after=compare(base,rotated)
  const rows=cases.map((item,i)=>{
    const records=sources(item)
    const s=snapshot(scope,records)
    for(const order of orders)assert.deepEqual(snapshot(scope,order.map(n=>records[n])),s)
    function proposal(r){
      if(!r.evidence)return null
      const keys=[...r.evidence].map(n=>s.records.find(x=>x.sourceId===records[Number(n)-1].sourceId).key)
      return {verdict:r.verdict,citation:cite(s,keys)}
    }
    const first=proposal(before.rows[i]),second=proposal(after.rows[i])
    const disposition=reconcile(s,first,second)
    return {id:item[0],disposition,first,second,
      bothGrounded:before.rows[i].grounded && after.rows[i].grounded}
  })
  return {original:before.summary,rotated:after.summary,changedVerdicts:after.changed,
    changedSources:after.differentSources,review:rows.filter(r=>r.disposition==='review').map(r=>r.id),
    bothGrounded:rows.filter(r=>r.bothGrounded).map(r=>r.id),rows}
}
export function evaluate(){
  frozen()
  const q3=load(folder+'q3.json')
  assert.equal(q3.model,'Qwen3-8B-Q4_K_M.gguf')
  return {matrix:matrix(),q25:paired(load(root+'large.json'),load(root+'rotated.json')),
    q3:paired(q3,load(folder+'q3-rotated.json'))}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const data=evaluate()
  if(process.argv[2]==='--record')fs.writeFileSync(folder+'report.json',JSON.stringify(data,null,2)+'\n',{flag:'wx'})
  else assert.deepEqual(data,load(folder+'report.json'))
  for(const model of ['q25','q3']){
    const {rows,...summary}=data[model]
    console.log(model,summary)
  }
}
