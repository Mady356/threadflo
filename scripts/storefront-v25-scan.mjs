// Offline, read-only V1 document scan. A trusted caller supplies the authorized
// store scope, source bundle, evaluation time and optional aggregate signals.
import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {scenarios,project} from './storefront-v24-preview.mjs'
import {review} from './storefront-v24-claims.mjs'
const {buildInvestigation,applyOperations,verifiedMeasurements,verifiedClosure,
  verifyDocumentClaims,evidenceFingerprint}=await import('../lib/intelligence/storefront/engine.ts')
const hash=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex')
const requireValue=(ok,reason)=>{if(!ok)throw Error(reason)}
const unique=items=>new Set(items).size===items.length
const scopeKeys=['businessId','entityId','storeId']
const matches=(s,t)=>scopeKeys.every(k=>typeof s[k]==='string' && s[k] && s[k]===t[k])
const validTime=(s,at)=>Date.parse(s.observedAt)<=Date.parse(at)&&Date.parse(s.validUntil)>Date.parse(at)
const byId=(a,b)=>a.id.localeCompare(b.id)
export function scan(bundle,scope,at,signals=[]){
  requireValue(matches(bundle,scope)&&bundle.original.storeId===scope.storeId,'Wrong store')
  requireValue(Number.isFinite(Date.parse(at)) && Date.parse(bundle.capturedAt)<=Date.parse(at),'Invalid snapshot time')
  // V1 accepts equality at expiry. Use V2.4's exclusive upper bound
  // consistently, including for discovery plans built by the V1 engine.
  bundle={...bundle,sources:bundle.sources.map(s=>Date.parse(s.validUntil)===Date.parse(at)?{...s,verified:false}:s)}
  const doc=bundle.original
  const pages=doc.pages.map(p=>p.id)
  requireValue(unique(pages)&&pages.includes(doc.landingPageId)&&pages.every(Boolean),'Invalid page identity')
  requireValue(unique(doc.products.map(p=>p.id))&&unique(doc.products.flatMap(p=>p.variants.map(v=>v.id))),'Duplicate storefront identity')
  const products=new Map(bundle.products.map(p=>[p.id,p]))
  for(const page of doc.pages){
    requireValue(unique(page.productIds)&&page.productIds.every(id=>products.has(id)&&doc.products.some(p=>p.id===id)),'Invalid page membership')
  }
  const failures=verifyDocumentClaims(doc,bundle,at).filter(c=>!c.passed)
  const fingerprint=evidenceFingerprint(bundle)
  const findings=[]
  function emit(kind,state,page,product,variant,title,detail,action,sourceIds=[],plan=null){
    const target={pageId:page?.id,productId:product?.id,variantId:variant?.id}
    const id=hash([scope.businessId,scope.entityId,scope.storeId,kind,target])
    const related=signals.filter(s=>matches(scope,s)&&s.kind===kind&&
      s.productId===target.productId&&s.variantId===target.variantId&&s.pageId===target.pageId&&
      validTime(s,at)&&s.windowDays===30&&Number.isSafeInteger(s.count)&&s.count>0&&
      typeof s.id==='string'&&s.id.trim().length)
    // Multiple summaries can overlap. Use only one unambiguous aggregate.
    const signal=related.length===1?{id:related[0].id,count:related[0].count,observedAt:related[0].observedAt}:null
    const sources=bundle.sources.filter(s=>sourceIds.includes(s.id)&&s.businessId===scope.businessId&&s.entityId===scope.entityId)
      .map(({id,kind,label,recordedAt,validUntil})=>({id,kind,label,recordedAt,validUntil})).sort(byId)
    const operations=plan?.operations??[]
    const revision=hash([id,fingerprint,state,detail,action,sources,operations,signal])
    findings.push({id,revision,kind,state,target,title,detail,action,signal,sources,operations,
      impact:'unmeasured',publicationAllowed:false})
  }
  // V1 previews validate the entire document. Block all drafts on any existing
  // mismatch, including stale inventory and untrusted visible claims.
  for(const failure of failures){
    const pair=bundle.products.flatMap(p=>p.variants.map(v=>[p,v])).find(([,v])=>failure.key==='inventory:'+v.id)
    if(pair){
      const [p,v]=pair
      const shown=doc.products.find(x=>x.id===p.id)?.variants.find(x=>x.id===v.id)
      const binding=project(bundle,{productId:p.id,variantId:v.id})
      const current=review(binding.scope,binding.rows,
        {inStock:true,budget:{includeShipping:false,currency:'INR',operator:'lte',paise:v.pricePaise}},at)
      const reliable=current.claims.every(c=>['yes','no'].includes(c.state))
      const mismatches=[]
      if(shown&&reliable){
        if(shown.pricePaise!==v.pricePaise||shown.currency!==v.currency)mismatches.push('price')
        if(shown.available!==v.available||shown.reserved!==v.reserved)mismatches.push('stock')
      }
      emit('inventory','blocked',undefined,p,v,p.name+' · '+v.label,
        mismatches.length?'The displayed '+mismatches.join(' and ')+' differs from the verified inventory record.':'Current inventory could not be verified.',
        'Confirm price, availability and reservations before preparing any changes.')
    }else emit('validation-'+failure.key,'blocked',undefined,null,null,failure.label,failure.detail,'Resolve the source disagreement and run the review again.')
  }
  const summary={pages:pages.length,products:doc.products.length,variants:doc.products.reduce((n,p)=>n+p.variants.length,0)}
  if(!failures.length)for(const page of doc.pages){
    if(page.kind==='product'){
      for(const pid of page.productIds){
        const p=products.get(pid)
        for(const v of p.variants){
          if(v.available<=0)continue
          const target={pageId:page.id,productId:pid,variantId:v.id}
          const approved=verifiedMeasurements(bundle,p,v,at)
          const label=p.name+' · '+v.label
          if(!approved.length){
            const closure=verifiedClosure(bundle,p,v,at)
            emit('measurement','needs_evidence',page,p,v,label,
              'No current, confirmed head measurement is available for this colourway.'+
              (!closure?' Its closure is also unverified.':''),
              'Confirm the minimum and maximum head circumference in centimetres'+(!closure?' and the closure type.':'.'))
            continue
          }
          const {scope:binding,rows}=project(bundle,target)
          // Probe a real endpoint of the confirmed interval. It is a test value,
          // never a claim about the size or preferences of a shopper.
          const headCm=approved[0].minCm
          const fit=review(binding,rows,{headCm},at).claims[0]
          if(fit.state!=='yes'){
            emit('measurement','blocked',page,p,v,label,'The measurement records disagree.',
              'Reconcile the range for this colourway.',approved.map(m=>m.sourceId))
            continue
          }
          const plan=buildInvestigation(bundle,{target,entryPoint:'selected_page',objective:'Check head fit at '+headCm+' cm.'},at)
          if(plan.decision==='no_change')continue
          if(plan.decision!=='preview'){
            emit('measurement','needs_evidence',page,p,v,label,plan.summary,'Check the size range manually.')
            continue
          }
          const range=plan.operations[0].section.measurement
          requireValue(isDeepStrictEqual(fit.value,[range.minCm,range.maxCm]),'Invalid preview range')
          emit('fit','preview',page,p,v,label,
            'Shoppers cannot check the head size range on this product page.',
            'Show the verified '+range.minCm+'–'+range.maxCm+' cm range next to the colourway selector.',
            [...range.sourceIds,v.priceSourceId,v.stockSourceId],plan)
        }
      }
    }else if(page.kind==='collection' && page.productIds.length>1){
      const plan=buildInvestigation(bundle,{target:{pageId:page.id},entryPoint:'selected_page',
        objective:'Find available adjustable caps.'},at)
      if(plan.decision!=='preview')continue
      const variants=bundle.products.flatMap(p=>p.variants).filter(v=>plan.affectedVariants.includes(v.id))
      emit('discovery','preview',page,null,null,page.title,
        'Shoppers have to open individual caps to check which adjustable styles are in stock.',
        'Add a closure filter and an availability toggle. In-stock adjustable options include '+variants.map(v=>v.label).join(', ')+'.',
        variants.flatMap(v=>[v.stockSourceId,v.priceSourceId,...v.closure.sourceIds]),plan)
    }
  }
  const rank={blocked:0,preview:1,needs_evidence:2}
  findings.sort((a,b)=>rank[a.state]-rank[b.state]||(b.signal?.count??0)-(a.signal?.count??0)||byId(a,b))
  return {summary,findings,fingerprint,at,checks:failures.length,coverage:'controlled_cap_catalogue'}
}
export function prepare(bundle,scope,at,signals,selected){
  const report=scan(bundle,scope,at,signals)
  requireValue(!report.checks&&selected.length>0&&unique(selected.map(s=>s.id)),'Invalid selection')
  const operations=selected.flatMap(proposal=>{
    const actual=report.findings.find(f=>f.id===proposal.id)
    requireValue(actual?.state==='preview'&&actual.revision===proposal.revision&&
      isDeepStrictEqual(actual.operations,proposal.operations),'Stale or unauthorized draft')
    return actual.operations
  })
  const proposed=applyOperations(bundle.original,operations,bundle,at)
  requireValue(verifyDocumentClaims(proposed,bundle,at).every(c=>c.passed),'Preview verification failed')
  return proposed
}
export function demoInput(){
  const {bundle}=structuredClone(scenarios().find(s=>s.id==='fit-measured'))
  const scope=Object.fromEntries(scopeKeys.map(k=>[k,bundle[k]]))
  const [page,collection]=bundle.original.pages
  for(const p of bundle.products.slice(1))bundle.original.pages.push({...structuredClone(page),id:p.id+'-detail',title:p.name,productIds:[p.id]})
  const signal={...scope,observedAt:bundle.capturedAt,validUntil:'2026-12-20T00:00:00Z',windowDays:30}
  const p=bundle.products[0]
  const signals=[{...signal,id:'sample-size',kind:'fit',pageId:page.id,productId:p.id,variantId:p.variants[0].id,count:14},
    {...signal,id:'sample-browse',kind:'discovery',pageId:collection.id,count:6}]
  return {bundle,scope,at:bundle.capturedAt,signals}
}
