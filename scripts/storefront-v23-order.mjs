// Diagnostic follow-up. Rotate the same three records after the initial scoring.
// Execute the frozen inference file unchanged in a separate working directory.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import { pathToFileURL } from 'node:url'
import {root,cases,question} from './storefront-v23-decide.mjs'
import {hash} from './storefront-v22-plan.mjs'
import {frozen,decisions} from './storefront-v23-score.mjs'

export const rotate=([id,ask,first,second,third])=>[id,ask,third,first,second]
export function restore(code){
  assert.match(code,/^(1|2|3|12|13|23|123)$/)
  return [...code].map(n=>[0,3,1,2][Number(n)]).sort().join('')
}
function record(weights,dest){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'tf-order-'))
  try {
    fs.mkdirSync(path.join(tmp,root),{recursive:true})
    fs.writeFileSync(path.join(tmp,root,'cases.json'),JSON.stringify(cases.map(rotate)))
    execFileSync(process.execPath,[path.resolve('scripts/storefront-v23-decide.mjs'),
      path.resolve(weights),path.resolve(dest)],{cwd:tmp,stdio:'inherit'})
  } finally {fs.rmSync(tmp,{recursive:true,force:true})}
}
export function compare(base,rotated){
  assert.equal(base.model,rotated.model)
  const before=decisions(base)
  const normalized=structuredClone(rotated)
  normalized.results.forEach((r,i)=>{
    assert.equal(r.inputHash,hash(question(rotate(cases[i]))))
    r.inputHash=hash(question(cases[i]))
    if(!r.error){
      const ans=JSON.parse(r.raw)
      ans.evidence=restore(ans.evidence)
      r.raw=JSON.stringify(ans)
    }
  })
  const after=decisions(normalized)
  const changed=after.rows.filter((r,i)=>r.verdict!==before.rows[i].verdict).map(r=>r.id)
  const differentSources=after.rows.filter((r,i)=>r.evidence!==before.rows[i].evidence).map(r=>r.id)
  return {summary:after.summary,changed,differentSources,rows:after.rows}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  frozen()
  if(process.argv[2])record(process.argv[2],process.argv[3])
  else console.log(JSON.stringify(compare(...['large','rotated'].map(k=>JSON.parse(fs.readFileSync(root+k+'.json')))),null,2))
}
