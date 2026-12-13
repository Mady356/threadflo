import test from 'node:test'
import assert from 'node:assert/strict'
import {demo,checkBudget,singleRupeeAmount} from './storefront-v24-budget.mjs'
import {at,scope} from './storefront-v24-matrix.mjs'
test('the original 8B decision disagrees with the two cited amounts',()=>{
  const {checked,proposal}=demo()
  assert.equal(proposal.verdict,'yes')
  assert.equal(checked.result.verdict,'no')
  assert.equal(checked.result.claims[0].value,202900)
})
test('a changed fee invalidates the old citation snapshot',()=>{
  const {records,roles,budget,proposal}=demo()
  records[1].quote='₹1'
  assert.equal(checkBudget(scope,records,roles,budget,proposal,at).state,'invalid')
})
test('missing mandatory shipping cannot support a conclusion',()=>{
  const {records,roles,budget,proposal}=demo()
  proposal.citation.records.pop()
  assert.equal(checkBudget(scope,records,roles,budget,proposal,at).state,'missing_source')
})
test('narrow rupee parser rejects unsupported formats and multiple amounts',()=>{
  assert.equal(singleRupeeAmount('₹1,000.08'),100008)
  for(const s of ['₹20 and ₹5','₹5.9','₹10,00','-₹1','₹1.234','USD 7'])assert.equal(singleRupeeAmount(s),null)
})
