import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { captures, optionRows, prompt } from './storefront-v21.mjs'

const sha = input => createHash('sha256').update(input).digest('hex')
const tokens = text => new Set(text.toLowerCase().match(/[\p{L}\d]+/gu) ?? [])
const matches = (name, terms) => [...tokens(name)].every(t => terms.has(t))
const numbers = s => (s.match(/\d+(?:\.\d+)?/g) ?? []).map(Number)

// A conservative check on a subset of claims. Never confers permission to act.
// Independent of model status, the shopper's words select the row to check.
export function inspect({ question, lines }, response) {
  const flags = new Set()
  if (!response || !['unknown','answer','clarify','conflict'].includes(response.status) ||
      typeof response.answer !== 'string' || !response.answer.trim() ||
      !Array.isArray(response.lines) || response.lines.length > 16 ||
      response.lines.some(n => !Number.isInteger(n) || n < 1 || n > lines.length)) {
    return { decision:'withhold', flags:['invalid_response_or_line'] }
  }
  const { answer, status } = response
  const refs = new Set(response.lines)
  const cited = [...refs].map(i => lines[i-1].text)
  if (!refs.size && ['answer','conflict'].includes(status)) flags.add('uncited')
  if (status === 'conflict' && new Set(cited).size < 2) flags.add('conflict_needs_two_sources')
  if (status !== 'answer') flags.add('unresolved')
  const supported = new Set(numbers([question,...cited].join(' ')))
  if (numbers(answer).some(v => !supported.has(v))) flags.add('untraced_number')
  const rows = optionRows(lines)
  const terms = tokens(question)
  const pages = new Set(rows.map(r=>r.page))
  const named = rows.filter(r => matches(r.option, terms) &&
    (pages.size === 1 || matches(r.page,terms)))
  const selected = named.length === 1 ? named[0] : undefined
  const priceClaims = answer.replace(/(?:less than|under|below|budget of|at most)\s+\$[\d.]+/gi,'')
  const usd = [...priceClaims.matchAll(/\$\s*(\d+(?:\.\d+)?)/g)].map(m => Math.round(Number(m[1])*100))
  const negative = /\b(sold out|out of stock|not (?:currently )?(?:in stock|available)|unavailable)\b/i.test(answer)
  const positive = !negative && /\b(in stock|available)\b/i.test(answer)
  if (selected) {
    if (status === 'conflict' && refs.size && rows.some(r => refs.has(r.line) && r.line !== selected.line))
      flags.add('mixed_option_conflict')
    if (usd.length && !usd.includes(selected.centsUSD)) flags.add('missing_display_price')
    if (!refs.has(selected.line)) flags.add('missing_exact_row')
    if (usd.some(c => c !== selected.centsUSD)) flags.add('price_disagrees')
    if ((positive && !selected.available) || (negative && selected.available)) flags.add('stock_disagrees')
    if (/\b(price|cost|how much)\b/i.test(question) && !usd.length) flags.add('price_omitted')
    if (/\b(stock|available|buy)\b/i.test(question) && !negative && !positive) flags.add('stock_omitted')
  } else if (usd.length || positive || negative) flags.add('requires_option_review')
  return { decision: flags.size ? 'withhold' : 'review', flags:[...flags], exactRow:selected?.line ?? null }
}

export function audit(tasks, dir) {
  const read = id => JSON.parse(fs.readFileSync(path.join(dir,id+'.json')))
  const run = read('run')
  if (sha(fs.readFileSync(new URL('./storefront-v21.mjs',import.meta.url))) !== run.runner ||
      JSON.stringify(tasks.map(t => [t.id,t.sha])) !== JSON.stringify(run.tasks)) throw Error('Run mismatch')
  const rows = tasks.map(t => {
    const x = read(t.id)
    if (x.id !== t.id || x.sha !== t.sha || JSON.stringify(x.A) !== JSON.stringify(t.baseline))
      throw Error('Baseline or source changed')
    for (const arm of ['B','C']) {
      if (sha(prompt(t,arm==='C')) !== x[arm].inputHash) throw Error('Prompt mismatch')
      x[arm].audit = inspect(t,x[arm].response)
    }
    return x
  })
  const summary = {}
  for (const arm of ['B','C']) {
    const results = rows.map(r => r[arm])
    const times = results.map(r => r.elapsedMs).sort((a,b)=>a-b)
    const count = f => results.filter(f).length
    summary[arm] = { attempts:times.length, errors:count(r=>!!r.error),
      withheld: count(r=>r.audit.decision==='withhold'), statusAnswer: count(r=>r.response?.status==='answer'),
      input:results.reduce((s,r)=>s+r.tokens.usedInputTokens,0),
      output:results.reduce((s,r)=>s+r.tokens.usedOutputTokens,0),
      p50ms: times[Math.ceil(times.length*0.5)-1], p95ms:times[Math.ceil(times.length*0.95)-1] }
  }
  return {run,summary,rows}
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(audit(captures(process.argv[3]),process.argv[2]), null, 2))
