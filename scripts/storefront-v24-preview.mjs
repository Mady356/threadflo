// Synthetic adapter to the existing V1 preview engine, never its HTTP route.
import {registerHooks} from 'node:module'
import {pathToFileURL} from 'node:url'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {review,validate} from './storefront-v24-claims.mjs'
const base=new URL('../lib/intelligence/storefront/',import.meta.url)
const hooks=registerHooks({resolve(specifier,context,next){
  if(specifier==='./model' && context.parentURL===new URL('engine.ts',base).href)
    return next(new URL('model.ts',base).href,context)
  return next(specifier,context)
}})
const {buildInvestigation,verifyDocumentClaims}=await import(new URL('engine.ts',base))
const {createStorefrontFixtures}=await import(new URL('fixtures.ts',base))
const {renderStorefront}=await import(new URL('render.ts',base))
hooks.deregister()
export const now='2026-12-13T00:00:00.000Z'
export const scenarios=()=>createStorefrontFixtures(undefined,now).filter(x=>x.id.startsWith('fit-'))
export function project(bundle,target){
  const {businessId,entityId,storeId,revision}=bundle
  const {productId,variantId}=target
  const scope={businessId,entityId,storeId,productId,variantId}
  const product=bundle.products.find(p=>p.id===productId)
  const variant=product?.variants.find(v=>v.id===variantId)
  if(!variant || bundle.original.storeId!==storeId)throw Error('Invalid target')
  const rows=[]
  function add(sourceId,field,value,currency){
    const sources=bundle.sources.filter(s=>s.id===sourceId)
    if(sources.length!==1)return
    const s=sources[0]
    rows.push({businessId:s.businessId,entityId:s.entityId,storeId,productId:s.productId,
      variantId:s.variantId,verified:s.verified,sourceId,revision,reference:s.reference,
      kind:s.kind,recordedAt:s.recordedAt,retrievedAt:s.retrievedAt,validUntil:s.validUntil,field,value,currency})
  }
  add(variant.stockSourceId,'stock',variant.available)
  add(variant.priceSourceId,'selling',variant.pricePaise,variant.currency)
  for(const m of variant.measurements){
    if(m.kind==='head_circumference'&&m.verification==='merchant_confirmed'&&
      m.productId===productId&&m.variantId===variantId)add(m.sourceId,'headRange',[m.minCm,m.maxCm])
  }
  return {scope,rows}
}
export function preview({bundle,request},at=now){
  const original=JSON.stringify(bundle)
  const plan=buildInvestigation(bundle,request,at)
  assert.equal(JSON.stringify(bundle),original)
  const {scope,rows}=project(bundle,request.target)
  const objective={headCm:plan.success.targetCm}
  const evidence=review(scope,rows,objective,at)
  const fit=evidence.claims[0]
  const result={id:bundle.revision,decision:plan.decision,fit}
  if(plan.decision!=='preview')return result
  assert.equal(fit.state,'yes')
  assert.ok(validate(evidence,scope,rows,objective,at))
  assert.equal(plan.operations.length,1)
  const op=plan.operations[0]
  assert.equal(op.type,'add_product_information')
  assert.equal(op.section.variantId,scope.variantId)
  assert.equal(op.section.productId,scope.productId)
  assert.equal(op.pageId,request.target.pageId)
  const range=op.section.measurement
  assert.deepEqual([range.minCm,range.maxCm],fit.value)
  assert.ok(range.sourceIds.length>0 && range.sourceIds.every(id=>fit.refs.some(r=>r.sourceId===id)))
  const checks=verifyDocumentClaims(plan.proposed,bundle,at)
  assert.ok(checks.length&&checks.every(c=>c.passed))
  return {...result,original:plan.original,proposed:plan.proposed}
}
async function walk(){
  const {chromium}=await import('playwright')
  const browser=await chromium.launch(process.env.PROBE_CHROMIUM?{executablePath:process.env.PROBE_CHROMIUM}:{channel:'chrome'})
  const fixtures=scenarios()
  const outcomes=fixtures.map(s=>{const {id,decision,fit}=preview(s);return {id,decision,fit}})
  const scenario=fixtures.find(s=>s.id==='fit-measured')
  const pair=preview(scenario)
  const views=[]
  try{
    for(const width of [390,1440]){
      for(const state of ['original','proposed']){
        const ctx=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'})
        const errors=[]
        try{
          await ctx.route('**/*',route=>{errors.push(route.request().url());return route.abort()})
          const tab=await ctx.newPage()
          tab.on('pageerror',e=>errors.push(String(e)))
          tab.setDefaultTimeout(5000)
          await tab.setContent(renderStorefront(pair[state]))
          const fit=tab.locator('[data-fit-information]')
          assert.equal(await fit.count(),state==='original'?0:1)
          const range=state==='original'?null:await fit.innerText()
          if(range){
            assert.match(range,/56–62 cm/)
            assert.equal(await fit.getAttribute('data-variant-id'),scenario.request.target.variantId)
            assert.ok((await fit.locator('[data-source-ids]').getAttribute('data-source-ids')).split(',').includes(pair.fit.refs[0].sourceId))
          }
          const price=await tab.locator('[data-price]').getAttribute('data-price-minor')
          assert.equal(price,'180000')
          await tab.locator('[data-add-cart]').click()
          assert.match(await tab.locator('[data-cart-lines]').innerText(),/Slate/)
          await tab.locator('[data-variant-select]').selectOption({label:'Clay'})
          assert.equal(await fit.count(),0)
          assert.equal(await tab.locator('[data-price]').getAttribute('data-price-minor'),'225000')
          assert.ok(await tab.locator('[data-add-cart]').isDisabled())
          assert.deepEqual(errors,[])
          views.push({width,state,range,price,slateAdded:true,claySoldOut:true,clayFitShown:false})
        }finally{await ctx.close()}
      }
    }
  } finally {await browser.close()}
  fs.writeFileSync(process.argv[2],JSON.stringify({outcomes,views},null,2)+'\n',{flag:'wx'})
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await walk()
