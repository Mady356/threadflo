// Diagnostic after observing a calculation error. A trusted adapter supplies
// the transaction scope, price roles and threshold. No automated role inference.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import fs from 'node:fs'
import {scope,at,fact} from './storefront-v24-matrix.mjs'
import {review} from './storefront-v24-claims.mjs'
import {snapshot,current} from './storefront-v24-evidence.mjs'
import {cases} from './storefront-v23-decide.mjs'
import {frozen,decisions} from './storefront-v23-score.mjs'
import {cite} from './storefront-v24-evidence.mjs'
import {sources,folder} from './storefront-v24-score.mjs'

export function singleRupeeAmount(text){
  // Narrow display format. Unrecognised separators and extra amounts fail closed.
  if(typeof text!=='string'||text.split('₹').length!==2)return null
  const match=text.match(/₹([1-9]\d{0,2}(?:,\d{3})+|0|[1-9]\d*)(?:\.(\d{2}))?(?=\s|$|\.$)/)
  if(!match||/[-−]\s*₹/.test(text))return null
  const paise=Number(match[1].replaceAll(',',''))*100+Number(match[2]??0)
  return Number.isSafeInteger(paise)?paise:null
}
export function checkBudget(target,records,roles,budget,proposal,when){
  const s=snapshot(target,records)
  if(!current(s,proposal.citation))return {state:'invalid'}
  if(!budget.includeShipping || roles.selling===roles.mandatoryShipping)return {state:'invalid'}
  const rows=[]
  for(const field of ['selling','mandatoryShipping']){
    const record=s.records.find(r=>r.sourceId===roles[field])
    if(!record || !proposal.citation.records.some(r=>r.key===record.key))return {state:'missing_source'}
    const amount=singleRupeeAmount(record.quote)
    if(amount===null)return {state:'unparsed'}
    const source=records.find(r=>r.sourceId===record.sourceId)
    rows.push({...source,reference:record.version,field,value:amount,currency:'INR'})
  }
  const result=review(target,rows,{budget},when)
  return {state:!['yes','no'].includes(result.verdict)?'unresolved':
    proposal.verdict===result.verdict?'review':'disagrees',result}
}
export function demo(){
  frozen()
  const t=cases.find(x=>x[0]==='I10')
  const records=sources(t).map((r,i)=>({...fact(i===1?'mandatoryShipping':'selling',0),...r}))
  const s=snapshot(scope,records)
  const run=decisions(JSON.parse(fs.readFileSync(folder+'q3.json')))
  const raw=run.rows.find(x=>x.id===t[0])
  const proposal={verdict:raw.verdict,citation:cite(s,[...raw.evidence].map(n=>
    s.records.find(r=>r.sourceId===records[Number(n)-1].sourceId).key))}
  const roles={selling:records[0].sourceId,mandatoryShipping:records[1].sourceId}
  const budget={currency:'INR',paise:200000,operator:'lt',includeShipping:true}
  const checked=checkBudget(scope,records,roles,budget,proposal,at)
  assert.equal(checked.state,'disagrees')
  assert.equal(checked.result.claims[0].value,202900)
  return {records,roles,budget,proposal,checked}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(demo(),null,2))
