import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {scope,fact,at,matrix} from './storefront-v24-matrix.mjs'
import {review,validate,bind} from './storefront-v24-claims.mjs'
import {snapshot,cite,current,reconcile} from './storefront-v24-evidence.mjs'
import {scenarios,preview,now} from './storefront-v24-preview.mjs'
import {folder,evaluate,sources} from './storefront-v24-score.mjs'
import {cases} from './storefront-v23-decide.mjs'
const load=name=>JSON.parse(fs.readFileSync(folder+name+'.json'))
test('all generated records survive all six permutations and reject tampering',()=>{
  assert.deepEqual(matrix(),{scenarios:120,orders:720,verified:720,tamperingRejected:720})
})
test('retain the three supported claims and surface a missing policy',()=>{
  const rows=[fact('headRange',[55,61]),fact('stock',3),fact('selling',99900)]
  const request={inStock:true,headCm:60,returnable:true,budget:{currency:'INR',paise:150000,operator:'lt',includeShipping:false}}
  const r=review(scope,rows,request,at)
  assert.equal(r.verdict,'unknown')
  assert.deepEqual(r.claims.map(x=>x.state),['yes','yes','yes','unknown'])
  r.claims.pop()
  assert.equal(validate(r,scope,rows,request,at),false)
})
test('mandatory delivery is counted once and cannot default to zero',()=>{
  const price=fact('selling',194900),fee=fact('mandatoryShipping',8000)
  const request={budget:{currency:'INR',paise:200000,operator:'lt',includeShipping:true}}
  const r=review(scope,[price,fee,fee],request,at)
  assert.equal(r.verdict,'no')
  assert.equal(r.claims[0].value,202900)
  assert.equal(r.claims[0].refs.length,2)
  assert.equal(review(scope,[price],request,at).verdict,'unknown')
  assert.equal(review(scope,[price,{...fee,currency:'USD'}],request,at).verdict,'unknown')
  assert.throws(()=>review(scope,[fact('selling',Number.MAX_SAFE_INTEGER),fee],request,at))
})
test('scope, kind, time, amount and interval are checked before use',()=>{
  const row=fact('stock',1)
  for(const key of ['businessId','entityId','storeId','variantId','productId','kind','recordedAt','validUntil','retrievedAt']){
    assert.equal(review(scope,[{...row,[key]:'other'}],{inStock:true},at).verdict,'unknown')
  }
  for(const n of [1.5,-1,NaN,Infinity])assert.equal(review(scope,[fact('stock',n)],{inStock:true},at).verdict,'unknown')
  assert.equal(review(scope,[fact('headRange',[61,55])],{headCm:60},at).verdict,'unknown')
  assert.throws(()=>review(scope,[],{publish:true},at))
})
test('revision changes invalidate prior evidence even with identical numbers',()=>{
  const row=fact('stock',1),next={...row,revision:'r2'}
  assert.equal(bind(row).sourceKey,bind(next).sourceKey)
  assert.notEqual(bind(row).version,bind(next).version)
  assert.equal(validate(review(scope,[row],{inStock:true},at),scope,[next],{inStock:true},at),false)
})
test('stale evidence and contradictory claims cannot be confirmed',()=>{
  const a=fact('stock',2),b=fact('stock',0,'store')
  const r=review(scope,[a,b],{inStock:true},at)
  assert.equal(r.verdict,'conflict')
  assert.equal(r.claims[0].refs.length,2)
  assert.equal(review(scope,[a],{inStock:true},a.validUntil).verdict,'unknown')
})
test('text citations preserve source identity through shuffles and expire on edit',()=>{
  const rows=sources(cases[6])
  const snap=snapshot(scope,rows)
  const ref=cite(snap,[snap.records[0].key])
  assert.ok(current(snapshot(scope,[...rows].reverse()),ref))
  assert.throws(()=>snapshot(scope,[...rows,rows[0]]))
  assert.throws(()=>snapshot(scope,[{...rows[0],storeId:'foreign'}]))
  assert.throws(()=>cite(snap,['unknown']))
  assert.equal(current(snapshot(scope,[{...rows[0],quote:'edited'},...rows.slice(1)]),ref),false)
  ref.records[0].quote='altered'
  assert.equal(current(snap,ref),false)
})
test('a consistent answer can only enter review',()=>{
  const s=snapshot(scope,sources(cases[1]))
  const a={verdict:'yes',citation:cite(s,[s.records[0].key])}
  assert.equal(reconcile(s,a,a),'review')
  assert.equal(reconcile(s,a,{...a,verdict:'no'}),'unstable_verdict')
  assert.equal(reconcile(s,a,{...a,citation:cite(s,[s.records[1].key])}),'unstable_sources')
  assert.equal(reconcile(s,a,null),'invalid')
})
test('V1 merchant measurements cannot override storefront disagreement',()=>{
  const expected=['preview','needs_evidence','needs_evidence','needs_evidence','unsupported_fit','no_change','conflict','needs_evidence','conflict','preview']
  const results=scenarios().map(s=>preview(s))
  assert.deepEqual(results.map(r=>r.decision),expected)
  assert.deepEqual(results.map(({id,decision,fit})=>({id,decision,fit})),load('preview').outcomes)
  const expired=preview(scenarios()[0],new Date(Date.parse(now)+10*86400000).toISOString())
  assert.equal(expired.fit.state,'unknown')
  assert.ok(!expired.proposed)
})
test('browser recordings contain both widths and both states',()=>{
  const {views}=load('preview')
  assert.deepEqual(views.map(v=>[v.width,v.state]),[[390,'original'],[390,'proposed'],[1440,'original'],[1440,'proposed']])
  for(const v of views){
    assert.ok(v.claySoldOut && v.slateAdded && !v.clayFitShown)
    if(v.state==='original')assert.equal(v.range,null)
    else assert.match(v.range,/56–62 cm/)
  }
})
test('paired inference report replays from original responses',()=>{
  assert.deepEqual(evaluate(),load('report'))
})
