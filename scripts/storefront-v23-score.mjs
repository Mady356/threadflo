import fs from 'node:fs'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { root,cases,question,schema } from './storefront-v23-decide.mjs'
import { hash,tasks,prompt } from './storefront-v22-plan.mjs'
import { investigate } from './storefront-v22-tools.mjs'
import { verify } from './storefront-v22-eval.mjs'

const load=path=>JSON.parse(fs.readFileSync(path))
const key=load(root+'key.json')
const sum=(items,f)=>items.reduce((n,x)=>n+Number(f(x)),0)
const time=items=>{
  const times=items.map(x=>x.ms).sort((a,b)=>a-b)
  return {attempts:items.length,errors:sum(items,x=>!!x.error),
    p50ms:times[Math.ceil(.5*times.length)-1],p95ms:times[Math.ceil(.95*times.length)-1],
    input:sum(items,x=>x.tokens.usedInputTokens),output:sum(items,x=>x.tokens.usedOutputTokens)}
}
export function frozen(){
  const files=fs.readFileSync(root+'freeze.sha256','utf8').trim().split('\n')
  const expected=[root+'cases.json',root+'key.json','scripts/storefront-v23-decide.mjs','scripts/storefront-v22-plan.mjs']
  assert.equal(files.length,expected.length)
  files.forEach((line,i)=>assert.equal(line,hash(fs.readFileSync(expected[i]))+'  '+expected[i]))
  assert.deepEqual(cases.map(x=>x[0]),Object.keys(key))
}
export function classify(item,result){
  const [id]=item
  assert.equal(result.id,id)
  assert.equal(result.inputHash,hash(question(item)))
  const [gold,lines]=key[id]
  const required=lines.join('')
  const answer=result.error?{}:JSON.parse(result.raw)
  const valid=schema.properties.evidence.enum.includes(answer.evidence) &&
    schema.properties.verdict.enum.includes(answer.verdict)
  const verdict=valid?answer.verdict:'error'
  const evidence=valid?answer.evidence:''
  return {id,gold,required,verdict,evidence,correct:verdict===gold,
    grounded:verdict===gold && evidence===required,
    // Secondary diagnostic added after observing over-citation. Keep the exact score.
    coversRequired:verdict===gold && [...required].every(n=>evidence.includes(n)),
    falseYes:verdict==='yes' && gold!=='yes'}
}
export function decisions(run){
  assert.equal(run.runner,hash(fs.readFileSync('scripts/storefront-v23-decide.mjs')))
  assert.equal(run.results.length,cases.length)
  const rows=cases.map((item,i)=>classify(item,run.results[i]))
  return {summary:{...time(run.results),correct:sum(rows,x=>x.correct),
    grounded:sum(rows,x=>x.grounded),coversRequired:sum(rows,x=>x.coversRequired),
    falseYes:sum(rows,x=>x.falseYes),
    unknown:sum(rows,x=>x.verdict==='unknown')},rows}
}
const principal=({state,reason,citations,rows})=>({state,reason,citations,rows})
export function planning(run){
  const data=tasks()
  assert.equal(run.runner,hash(fs.readFileSync('scripts/storefront-v22-plan.mjs')))
  assert.equal(run.results.length,data.length)
  const rows=data.map((task,i)=>{
    const p=run.results[i]
    assert.equal(p.id,task.id)
    assert.equal(p.sha,task.sha)
    assert.equal(p.inputHash,hash(prompt(task.question)))
    const plan=p.error?null:JSON.parse(p.raw)
    if(!p.error)assert.deepEqual(plan,p.plan)
    const result=investigate(task,plan),control=investigate(task,null)
    assert.ok(verify(task,result))
    const {extra,missing,requested}=result.plan
    return {id:p.id,error:!!p.error,extra,missing,
      lookups:requested.length-control.plan.requested.length,
      changed:JSON.stringify(principal(result))!==JSON.stringify(principal(control))}
  })
  return {summary:{...time(run.results),exact:sum(rows,r=>!r.error&&!r.missing.length&&!r.extra.length),
    missing:sum(rows,r=>r.missing.length>0),extra:sum(rows,r=>r.extra.length>0),
    lookups:sum(rows,r=>r.lookups),changed:sum(rows,r=>r.changed)},rows}
}
export function report(){
  frozen()
  const small=load(root+'small.json'),large=load(root+'large.json')
  const baseline=load('docs/intelligence/storefront-v22/plans.json'),candidate=load(root+'large-plans.json')
  assert.equal(baseline.modelSha,'6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e')
  assert.equal(candidate.modelSha,'dfce12e3862a5283ccfb88221b48480e58745165de856439950d0f22590580db')
  assert.equal(small.model,'model.gguf')
  assert.equal(large.model,'qwen2.5-7b-instruct-q4_k_m-00001-of-00002.gguf')
  return {planning:{small:planning(baseline),large:planning(candidate)},
    decisions:{small:decisions(small),large:decisions(large)}}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const data=report()
  if(process.argv[2]==='--record')fs.writeFileSync(root+'report.json',JSON.stringify(data,null,2)+'\n',{flag:'wx'})
  else assert.deepEqual(data,load(root+'report.json'))
  for(const [name,arms] of Object.entries(data))console.log(name,arms.small.summary,arms.large.summary)
}
