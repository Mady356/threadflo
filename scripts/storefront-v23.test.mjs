import fs from 'node:fs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {hash} from './storefront-v22-plan.mjs'
import {cases,root,question} from './storefront-v23-decide.mjs'
import {frozen,decisions,planning,classify,report} from './storefront-v23-score.mjs'
const load=p=>JSON.parse(fs.readFileSync(p))
const reply=(i,verdict,evidence)=>classify(cases[i],{
  id:cases[i][0],inputHash:hash(question(cases[i])),raw:JSON.stringify({verdict,evidence})
})
test('frozen tasks, key and runners are consistent',()=>{
  frozen()
  assert.equal(cases.length,12)
  assert.equal(new Set(cases.map(c=>c[0])).size,12)
})
test('inference prompt is independent of case ID',()=>{
  for(const [id,...input] of cases){
    assert.equal(input.length,4)
    assert.equal(question([id,...input]),question(['other',...input]))
  }
})
test('a correct verdict without the second necessary source gets no grounded credit',()=>{
  assert.equal(reply(9,'no','1').correct,true)
  assert.equal(reply(9,'no','1').grounded,false)
  assert.equal(reply(9,'no','12').grounded,true)
  assert.equal(reply(9,'no','123').grounded,false)
  assert.equal(reply(9,'no','123').coversRequired,true)
  assert.equal(reply(9,'no','1').coversRequired,false)
})
test('an unsupported promise and wrong evidence are counted separately',()=>{
  assert.equal(reply(2,'yes','3').falseYes,true)
  assert.equal(reply(2,'yes','3').grounded,false)
  assert.equal(reply(2,'no','3').grounded,true)
  assert.equal(reply(2,'no','4').correct,false)
})
test('conflicts require both claims and never become a positive decision',()=>{
  assert.equal(reply(5,'conflict','1').grounded,false)
  assert.equal(reply(5,'conflict','13').grounded,true)
  assert.equal(reply(5,'yes','13').falseYes,true)
})
test('failed calls remain in the denominator',()=>{
  const x=load(root+'small.json')
  x.results[0].error='simulated timeout'
  const {summary,rows}=decisions(x)
  assert.equal(summary.attempts,12)
  assert.equal(rows[0].verdict,'error')
  assert.equal(rows[0].correct,false)
})
test('incomplete, shuffled and stale recordings are rejected',()=>{
  for(const change of [x=>x.pop(),x=>x.reverse(),x=>{x[0].inputHash='old'}]){
    const x=load(root+'small.json')
    change(x.results)
    assert.throws(()=>decisions(x))
  }
})
test('altered plan data cannot override the recorded raw response',()=>{
  const x=load('docs/intelligence/storefront-v22/plans.json')
  x.results[0].plan.product='invented'
  assert.throws(()=>planning(x))
})
test('comparison replays both pairs without loading weights',()=>{
  const scores=report()
  assert.deepEqual(scores,load(root+'report.json'))
  for(const k of ['small','large']){
    assert.equal(scores.planning[k].summary.attempts,30)
    assert.equal(scores.decisions[k].summary.attempts,12)
  }
})
import {compare,restore,rotate} from './storefront-v23-order.mjs'
test('source identities are restored after rotating records',()=>{
  assert.equal(restore('1'),'3')
  assert.equal(restore('2'),'1')
  assert.equal(restore('3'),'2')
  assert.equal(restore('12'),'13')
  assert.equal(restore('23'),'12')
  assert.equal(restore('13'),'23')
  assert.equal(restore('123'),'123')
  assert.deepEqual(rotate(rotate(rotate(cases[0]))),cases[0])
})
test('a replay of the original prompts is rejected as an order test',()=>{
  const run=load(root+'large.json')
  assert.throws(()=>compare(run,run))
})
test('position comparison checks every recorded response',()=>{
  const result=compare(load(root+'large.json'),load(root+'rotated.json'))
  assert.equal(result.rows.length,12)
})
