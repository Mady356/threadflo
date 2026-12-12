import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { tasks,hash,prompt } from './storefront-v22-plan.mjs'
import { investigate } from './storefront-v22-tools.mjs'
import { fixture } from './storefront-v22-follow.mjs'

const root='docs/intelligence/storefront-v22/'
const load=name=>JSON.parse(fs.readFileSync(root+name+'.json'))

// Check the displayed row independently from the option tool. No text generation.
export function verify(task, result) {
  if(result.reviewOnly!==true || !result.citations.every(c=>{
    const source=task.lines[c.line-1]
    return Number.isInteger(c.line) && source && c.pageId===source.pageId &&
      c.page===source.page && c.text===source.text
  }))return false
  if(result.rows.length===0 && ['option_evidence','filter_evidence'].includes(result.state))return false
  const seen=new Set()
  for(const row of result.rows){
    const ref=result.citations.find(c=>c.line===row.line)
    if(!ref || ref.page!==row.page || seen.has(row.line) || typeof row.available!=='boolean' ||
       !Number.isSafeInteger(row.centsUSD) || row.centsUSD<0)return false
    seen.add(row.line)
    const literal=[row.option,'$'+(row.centsUSD/100).toFixed(2),'USD',row.available?'In stock':'Sold out',row.details].join(' ').trim()
    if(ref.text.replace(/\s+/g,' ')!==literal)return false
  }
  return true
}
function check(t,p){
  const r=investigate(t,p)
  if(!verify(t,r))throw Error('Source mismatch '+t.id)
  return r
}
function primary({state,reason,citations,rows}){return {state,reason,citations,rows}}
export function evaluate(){
  const plans=load('plans'), pages=load('follow'), corpus=tasks()
  if(plans.runner!==hash(fs.readFileSync(new URL('./storefront-v22-plan.mjs',import.meta.url))) ||
    plans.results.length!==corpus.length || corpus.length!==30)throw Error('Mismatched runner or case count')
  const rows=corpus.map((task,i)=>{
    const p=plans.results[i]
    if(task.id!==p.id || p.sha!==task.sha || p.inputHash!==hash(prompt(task.question)) ||
      (!p.error && !isDeepStrictEqual(JSON.parse(p.raw),p.plan)))throw Error('Plan mismatch')
    const original=check(task,p.plan)
    const control=check(task,null)
    const same=isDeepStrictEqual(primary(original),primary(control))
    const page=pages[task.id]
    const expected=fixture(task)
    let supplemented
    if(page || expected){
      if(!page || !expected || page.source!==expected.source || page.url!==expected.url)throw Error('Supplement mismatch')
      const additions=page.text.split('\n').map(s=>s.trim().replace(/\s+/g,' ')).filter(Boolean)
        .map(text=>({pageId:page.url,page:page.title,text}))
      supplemented=check({...task,lines:[...task.lines,...additions]},p.plan)
    }
    return {id:p.id,sameAsControl:same,original,supplemented}
  })
  const sum=fn=>rows.reduce((n,r)=>n+Number(fn(r)),0)
  const times=plans.results.map(p=>p.ms).sort((a,b)=>a-b)
  const summary={attempts:rows.length,errors:plans.results.filter(p=>p.error).length,
    p50ms:times[Math.ceil(times.length*.5)-1],p95ms:times[Math.ceil(times.length*.95)-1],
    input:plans.results.reduce((n,p)=>n+p.tokens.usedInputTokens,0),output:plans.results.reduce((n,p)=>n+p.tokens.usedOutputTokens,0),
    missing:sum(r=>r.original.plan.missing.length>0),extra:sum(r=>r.original.plan.extra.length>0),
    sameAsControl:sum(r=>r.sameAsControl),supplemented:sum(r=>!!r.supplemented),
    additionalLookups:sum(r=>r.original.plan.requested.length-investigate(corpus.find(t=>t.id===r.id),null).plan.requested.length)}
  return {summary,rows}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const data=evaluate()
  if(process.argv[2]==='--record')fs.writeFileSync(root+'report.json',JSON.stringify(data,null,2)+'\n',{flag:'wx'})
  else if(!isDeepStrictEqual(JSON.parse(JSON.stringify(data)),load('report')))throw Error('Saved report differs')
  console.log(data.summary)
}
