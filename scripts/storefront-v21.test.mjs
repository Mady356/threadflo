import { test } from 'node:test'
import assert from 'node:assert/strict'
import { captures, optionRows, prompt } from './storefront-v21.mjs'
import { inspect } from './storefront-v21-audit.mjs'

const tasks = captures()
const task = tasks[1]
const good = { status:'answer',answer:'$36.00 USD, sold out.',lines:[33] }
test('all 24 deterministic synthetic receipts are readable', () => {
  assert.equal(tasks.length,24)
  assert.equal(new Set(tasks.map(t=>t.sha)).size,24)
})
test('input cannot leak baseline, answer key or internal task id', () => {
  const modified = {...task, id:'SECRET',baseline:{outcome:'SECRET'},oracle:'SECRET'}
  for (const hybrid of [false,true]) {
    assert.equal(prompt(modified,hybrid),prompt(task,hybrid))
    assert.ok(!prompt(modified,hybrid).includes('SECRET'))
  }
})
test('rows preserve the option relationship for two different lids', () => {
  const rows = optionRows(task.lines).filter(r=>r.option.startsWith('720'))
  assert.deepEqual(rows.map(r=>[r.option,r.centsUSD,r.available]),[
    ['720 ml Screw',3600,false],['720 ml Flip',3800,true]])
})
test('even a supported claim remains subject to review', () => {
  assert.equal(inspect(task,good).decision,'review')
})
test('borrowing stock or price from the flip lid is flagged', () => {
  const flags = inspect(task,{...good,answer:'$38.00, in stock',lines:[34]}).flags
  for (const f of ['missing_exact_row','price_disagrees','stock_disagrees']) assert.ok(flags.includes(f))
})
test('missing, invalid, fractional and invented lines fail closed', () => {
  for (const lines of [[],null,[0],[2.5],[9999],['33']])
    assert.equal(inspect(task,{...good,lines}).decision,'withhold')
})
test('a conflict cannot cite the same line twice', () => {
  assert.ok(inspect(task,{...good,lines:[33,33],status:'conflict'}).flags.includes('conflict_needs_two_sources'))
})
test('missing fields and hallucinated quantities are detected', () => {
  const flags = inspect(task,{...good,answer:'3.17 kilograms'}).flags
  for (const f of ['price_omitted','stock_omitted','untraced_number']) assert.ok(flags.includes(f))
})
test('unknown and malformed outputs cannot proceed', () => {
  for (const result of [undefined,{...good,status:'unknown'},{...good,status:'clarify'},
    {...good,status:'verified'},{...good,answer:''}]) assert.equal(inspect(task,result).decision,'withhold')
})
test('ambiguous options require review even for plausible prices', () => {
  const ambiguous = {...task,lines:[...task.lines,task.lines[32]]}
  assert.ok(inspect(ambiguous,good).flags.includes('requires_option_review'))
})
test('two options with different stock cannot alone prove conflict', () => {
  const result = inspect(task,{status:'conflict',answer:'$36.00 USD in stock',lines:[33,34]})
  assert.ok(result.flags.includes('mixed_option_conflict'))
  assert.ok(result.flags.includes('stock_disagrees'))
})
test('a shopper price ceiling does not replace an observed price', () => {
  const q = {...task,question:task.question+' My budget is under $40.'}
  assert.equal(inspect(q,{...good,answer:'$36.00, under $40, sold out'}).decision,'review')
  assert.ok(inspect(q,{...good,answer:'Under $40, sold out'}).flags.includes('price_omitted'))
})
