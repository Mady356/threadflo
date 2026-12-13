// Offline review only. Inputs come from trusted typed adapters, never a model.
// Hashes bind a quote to one source revision. They do not authenticate a source.
import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'

const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const scopeKeys=['businessId','entityId','storeId','productId','variantId']
const id=x=>typeof x==='string' && x.trim().length>0
const scoped=x=>scopeKeys.every(k=>id(x?.[k]))
const money=x=>Number.isSafeInteger(x)&&x>=0
const number=x=>Number.isFinite(x)&&x>0
const validators={
  selling:money, mandatoryShipping:money, stock:money,
  headRange:x=>Array.isArray(x)&&x.length===2&&x.every(number)&&x[0]<=x[1],
  returnable:x=>typeof x==='boolean'
}
const accepted={selling:'inventory',mandatoryShipping:'delivery',stock:'inventory',
  headRange:'merchant_measurement',returnable:'reviewed_policy'}
const monetary=new Set(['selling','mandatoryShipping'])
const time=s=>typeof s==='string'?Date.parse(s):NaN
function validFact(row,scope,at){
  if(!scoped(row)||scopeKeys.some(k=>row[k]!==scope[k])||row.verified!==true||
    !id(row.sourceId)||!id(row.revision)||!id(row.reference)||
    !Object.hasOwn(validators,row.field)||row.kind!==accepted[row.field]||
    !validators[row.field](row.value))return false
  if(!(time(row.recordedAt)<=time(row.retrievedAt)&&time(row.retrievedAt)<=time(at)&&time(at)<time(row.validUntil)))return false
  if(monetary.has(row.field)&&row.currency!=='INR')return false
  if(['returnable','mandatoryShipping'].includes(row.field)&&
    (!id(scope.termsId)||row.termsId!==scope.termsId))return false
  return true
}
export function bind(row){
  const quote=JSON.stringify([row.field,row.value,row.currency??null,row.termsId??null])
  const sourceKey=digest([...scopeKeys.map(k=>row[k]),row.sourceId,row.kind,row.reference,row.field,row.termsId??null])
  const version=digest([sourceKey,row.revision,row.recordedAt,row.validUntil,quote])
  return {sourceKey,version,sourceId:row.sourceId,revision:row.revision,reference:row.reference,
    recordedAt:row.recordedAt,validUntil:row.validUntil,quote}
}
function fieldReader(rows,scope,at){
  return field=>{
    const values=new Map()
    for(const row of rows){
      if(row?.field!==field||!validFact(row,scope,at))continue
      const ref=bind(row)
      values.set(ref.version,{ref,value:row.value})
    }
    const records=[...values.values()].sort((a,b)=>a.ref.version.localeCompare(b.ref.version))
    const refs=records.map(x=>x.ref)
    if(!records.length)return {state:'unknown',refs}
    if(records.some(x=>!isDeepStrictEqual(x.value,records[0].value)))return {state:'conflict',refs}
    return {state:'known',value:records[0].value,refs}
  }
}
const claim=(field,record,pass)=>({
  field,state:record.state==='known'?(pass(record.value)?'yes':'no'):record.state,
  ...(record.state==='known'?{value:structuredClone(record.value)}:{}),refs:record.refs
})
export function review(scope,rows,request,at){
  if(!scoped(scope)||!Number.isFinite(time(at))||!Array.isArray(rows))throw Error('Missing scope, timestamp or rows')
  const keys=Object.keys(request)
  if(!keys.length||keys.some(k=>!['headCm','inStock','budget','returnable'].includes(k)))throw Error('Unsupported objective')
  const read=fieldReader(rows,scope,at)
  const claims=[]
  if(keys.includes('headCm')){
    if(!number(request.headCm))throw Error('Invalid head size')
    claims.push(claim('headRange',read('headRange'),([a,b])=>request.headCm>=a&&request.headCm<=b))
  }
  if(keys.includes('inStock')){
    if(request.inStock!==true)throw Error('Invalid availability objective')
    claims.push(claim('stock',read('stock'),v=>v>0))
  }
  if(keys.includes('budget')){
    const b=request.budget
    if(!b||!money(b.paise)||b.currency!=='INR'||!['lt','lte'].includes(b.operator)||
      typeof b.includeShipping!=='boolean')throw Error('Invalid budget')
    const parts=[read('selling')]
    if(b.includeShipping)parts.push(read('mandatoryShipping'))
    const state=parts.some(p=>p.state==='conflict')?'conflict':parts.some(p=>p.state==='unknown')?'unknown':'known'
    const total=state==='known'?parts.reduce((s,p)=>s+p.value,0):null
    if(state==='known'&&!money(total))throw Error('Unsafe total')
    claims.push(claim('budget',{state,value:total,refs:parts.flatMap(p=>p.refs)},v=>b.operator==='lt'?v<b.paise:v<=b.paise))
  }
  if(keys.includes('returnable')){
    if(request.returnable!==true)throw Error('Invalid policy objective')
    claims.push(claim('returnable',read('returnable'),v=>v))
  }
  const verdict=['conflict','no','unknown','yes'].find(s=>claims.some(c=>c.state===s))
  return {reviewOnly:true,scope:structuredClone(scope),request:structuredClone(request),claims,verdict}
}
// Rebuild from fresh trusted records so omitted claims, stale facts, changed
// thresholds and correct verdicts with borrowed sources all fail validation.
export function validate(proposal,scope,rows,request,at){
  return isDeepStrictEqual(proposal,review(scope,rows,request,at))
}
