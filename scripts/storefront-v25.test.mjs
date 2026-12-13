import test from 'node:test'
import assert from 'node:assert/strict'
import {demoInput,scan,prepare} from './storefront-v25-scan.mjs'
import {build} from './storefront-v25-build.mjs'
import {readFileSync} from 'node:fs'

const args=x=>[x.bundle,x.scope,x.at,x.signals]
const list=x=>scan(...args(x)).findings
const slate=x=>x.bundle.products[0].variants[0]
test('no question required, only supported proposals, no writes',()=>{
  const x=demoInput(),orig=structuredClone(x)
  const {summary,findings}=scan(...args(x))
  assert.deepEqual(summary,{pages:5,products:4,variants:5})
  assert.deepEqual(findings.map(f=>f.kind),['fit','discovery','measurement','measurement'])
  assert.deepEqual(findings.map(f=>f.signal?.count),[14,6,undefined,undefined])
  assert.ok(findings.every(f=>!f.publicationAllowed&&f.impact==='unmeasured'))
  for(let i=0;i<4;i++){
    const selected=findings.slice(0,2).filter((_,j)=>i&(1<<j))
    if(!selected.length)continue
    const original=prepare(...args(x),selected)
    const after=list({...x,bundle:{...x.bundle,original}})
    assert.deepEqual(after.map(f=>f.id),findings.filter(f=>!selected.includes(f)).map(f=>f.id))
    assert.throws(()=>prepare({...x.bundle,original},x.scope,x.at,x.signals,selected))
  }
  assert.deepEqual(x,orig)
})
test('signals affect order only within scope and time',()=>{
  for(const patch of [{businessId:'elsewhere'},{storeId:'other'},{entityId:'other'},{variantId:'other'},{productId:'other'},{pageId:'other'},{windowDays:31},{validUntil:demoInput().at},{observedAt:'2030-01-01'},{count:-1}]){
    const x=demoInput()
    Object.assign(x.signals[0],patch)
    assert.equal(list(x)[0].kind,'discovery')
    assert.equal(list(x)[1].signal,null)
  }
  const x=demoInput()
  x.signals[1].count=26
  assert.equal(list(x)[0].kind,'discovery')
  x.signals.push({...x.signals[1]})
  assert.equal(list(x)[0].kind,'fit')
  x.signals=[]
  assert.equal(list(x).length,4)
})
test('updated measurements drive the preview and invalidate previous drafts',()=>{
  const x=demoInput(),old=list(x)[0]
  slate(x).measurements[0].minCm=55
  assert.match(list(x)[0].action,/55–62/)
  assert.throws(()=>prepare(...args(x),[old]))
})
test('no missing, expired or foreign measurement can support fit',()=>{
  for(const mode of ['missing','expired','foreign']){
    const x=demoInput(),v=slate(x),s=x.bundle.sources.find(s=>s.id===v.measurements[0].sourceId)
    if(mode==='missing')v.measurements=[]
    if(mode==='expired')s.validUntil=x.at
    if(mode==='foreign')s.businessId='other'
    const f=list(x).find(f=>f.target.variantId===v.id)
    assert.equal(f.state,'needs_evidence')
    assert.equal(f.operations.length,0)
    assert.throws(()=>prepare(...args(x),[f]))
  }
})
test('inventory and visible claim mismatches block all drafts',()=>{
  for(const key of ['pricePaise','reserved','available','stale','fit']){
    const x=demoInput(),before=list(x),shown=x.bundle.original.products[0].variants[0]
    if(key==='stale')x.bundle.sources.find(s=>s.id===slate(x).stockSourceId).validUntil=x.at
    else if(key==='fit')shown.fit={minCm:45,maxCm:65,sourceIds:[]}
    else shown[key]++
    const issues=list(x)
    assert.ok(issues.length&&issues.every(f=>f.state==='blocked'&&!f.operations.length))
    assert.throws(()=>prepare(...args(x),[before[0]]))
  }
})
test('reject cross-store access, malformed pages and selections',()=>{
  const x=demoInput(),f=list(x)[0]
  for(const key of ['businessId','storeId','entityId'])assert.throws(()=>list({...x,scope:{...x.scope,[key]:'other'}}))
  for(const selection of [[],[f,f],[{...f,id:'other'}],[{...f,revision:'other'}],[{...f,operations:[]}]])assert.throws(()=>prepare(...args(x),selection))
  x.bundle.original.pages[0].productIds=['unknown']
  assert.throws(()=>list(x))
  const y=demoInput()
  y.bundle.original.pages.push(y.bundle.original.pages[0])
  assert.throws(()=>list(y))
})
test('published review matches rebuilt demo exactly',()=>{
  assert.equal(build(),readFileSync(new URL('../docs/intelligence/storefront-v25/review.html',import.meta.url),'utf8'))
})
