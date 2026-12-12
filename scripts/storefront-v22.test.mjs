import test from 'node:test'
import assert from 'node:assert/strict'
import { tasks, prompt } from './storefront-v22-plan.mjs'
import { investigate, compile } from './storefront-v22-tools.mjs'
import { verify, evaluate } from './storefront-v22-eval.mjs'

const corpus=tasks()
const get=id=>corpus.find(t=>t.id===id)
const run=id=>investigate(get(id))
const report=evaluate()
const extra=id=>report.rows.find(r=>r.id===id).supplemented
test('matches the 12 displayed options across eight price and availability tasks',()=>{
  const expected=[
    [['Roomy Ochre',9800,true]],
    [['720 ml Screw',3600,false]],
    [['Wide Clay',6200,true]],
    [['Clamp Copper',7600,true]],
    [['Grid Linen',2400,true],['Dot Linen',2400,false]],
    [['Low Ash',3900,true],['Tall Ash',4900,true],['Low Charcoal',4200,false],['Tall Charcoal',5200,true]],
    [['Basket Fog',7200,true]],
    [['Unscented 240 g',2700,false]]
  ]
  for(const [i,rows] of expected.entries()){
    const result=run('F0'+(i+1))
    assert.equal(result.state,'option_evidence')
    assert.deepEqual(result.rows.map(r=>[r.option,r.centsUSD,r.available]),rows)
  }
})
test('shown garment chest, accessory, dimensions and unavailable price remain attached',()=>{
  assert.match(run('F01').rows[0].details,/116 cm/)
  assert.match(run('F04').rows[0].details,/wall plug included/)
  assert.match(run('F07').rows[0].details,/160 × 210 cm/)
  assert.equal(run('F08').rows[0].centsUSD,2700)
})
test('model sees the question alone and cannot invent scope or exclude options',()=>{
  const t=get('F02')
  assert.ok(!prompt(t.question).includes('Sold out'))
  const r=investigate(t,{needs:['constructor','returns','__proto__'],product:'Unseen',exclude:'Screw'})
  assert.equal(r.plan.modelProduct,null)
  assert.deepEqual(r.plan.requested,['returns','option'])
  assert.deepEqual(r.rows,run(t.id).rows)
})
test('changes to stock, prices, option ordering and labels bind to the new row',()=>{
  for(let i=0;i<64;i++){
    const name='Weave'+(i+1), price=10+i, available=i%2===0
    const rows=[name+' Sand $'+price+'.25 USD '+(available?'In stock':'Sold out'),
      name+' Slate $13.00 USD '+(available?'Sold out':'In stock')]
    if(i%3===0)rows.reverse()
    const t={question:'Is the Sand '+name+' Alder scarf available and what is the price?',
      lines:rows.map(text=>({text,page:'Alder scarf',pageId:'one'}))}
    const r=investigate(t)
    assert.equal(r.rows.length,1)
    assert.equal(r.rows[0].available,available)
    assert.equal(r.rows[0].centsUSD,100*price+25)
    assert.ok(verify(t,r))
    r.rows[0].available=!available
    assert.ok(!verify(t,r))
  }
})
test('mixed page identities, duplicate records and altered citations fail closed',()=>{
  const t=structuredClone(get('F03'))
  t.lines.push({...t.lines[32],pageId:'foreign'})
  assert.equal(investigate(t).state,'request')
  t.lines.pop()
  t.lines.push({...t.lines[32]})
  assert.equal(investigate(t).state,'request')
  const r=run('F03')
  r.citations[0].text='overwritten'
  assert.equal(verify(get('F03'),r),false)
})
test('inclusive ceilings and strict boundaries are different',()=>{
  assert.deepEqual(compile('under $27.').cap,{cents:2700,inclusive:false})
  assert.deepEqual(compile('at most $27.25').cap,{cents:2725,inclusive:true})
  assert.equal(compile('$27 or less').cap.inclusive,true)
  assert.equal(compile('under $2.345').cap,null)
})
test('price and stock conditions cannot be combined across rows',()=>{
  for(const id of ['P6','F12'])assert.ok(run(id).rows.every(r=>r.checks.some(([,ok])=>ok===false)))
})
test('missing specifications and conflicting measurements do not become recommendations',()=>{
  for(const id of ['F14','P5'])assert.equal(run(id).state,'conflict')
  for(const id of ['F19','P3','F23'])assert.equal(run(id).state,'request')
  assert.equal(run('F20').state,'clarify')
  assert.equal(run('P1').rows[0].checks.find(([k])=>k==='size_range')[1],true)
})
test('returns, care and shipping require policy review with actual clauses',()=>{
  for(const [id,re] of [['F22',/not eligible/i],['P4',/final sale/i],['F15',/dry-clean/i],['F18',/not guarantee/i]]){
    const r=run(id)
    assert.equal(r.state,'review_policy')
    assert.ok(r.citations.some(c=>re.test(c.text)))
  }
  assert.equal(run('F21').state,'request')
  assert.ok(extra('F21').citations.some(c=>/final sale/i.test(c.text)))
})
test('exclusions, missing details and conflict scope stay explicit',()=>{
  assert.deepEqual(run('F24').rows.filter(r=>r.checks.every(([,v])=>v)).map(r=>r.option),['Waffle Shell'])
  for(const id of ['P2','F11'])assert.equal(run(id).state,'review_material')
  assert.equal(run('F06').state,'option_evidence')
})
test('supplemental evidence is separate from all four collection-only captures',()=>{
  for(const id of ['F09','F13','F16','F17'])assert.equal(run(id).state,'request')
  for(const [id,want] of [['F09',['Roomy Ochre']],['F13',['Grid Linen']],['F16',[]],['F17',['Tall Charcoal']]]){
    assert.deepEqual(extra(id).rows.filter(r=>r.checks.every(([,v])=>v)).map(r=>r.option),want)
  }
})
test('all records are for review and never authorize a merchant change',()=>{
  assert.equal(report.rows.length,30)
  for(const r of report.rows)assert.ok(r.original.reviewOnly && (!r.supplemented||r.supplemented.reviewOnly))
})
