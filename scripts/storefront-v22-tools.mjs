// Offline evidence tools. All output is for investigation review only.
import { optionRows } from './storefront-v21.mjs'

const vocabulary = {
  price: /\$|\b(price|costs?|how much|budget)\b/i,
  stock: /\b(stock|available|buy (?:today|that option now)|order today)\b/i,
  measurement: /\b(dimensions?|measurement|clearance|width|gsm|cm|hours)\b/i,
  material: /\b(contains?|materials?|plastic|leather|wool)\b/i,
  feature: /\b(comes with|plug|dimmable|tassels|drying|bleeding|burn|keep soup hot)\b/i,
  returns: /\b(return|send it back)\b/i,
  shipping: /\b(shipping|reach|delivery)\b/i,
  care: /\b(wash|cleaning)\b/i,
  fit: /\b(fit|fits)\b/i
}
const words = s => s.toLowerCase().match(/[\p{L}\d]+/gu) ?? []
const includes = (text,phrase) => (' '+words(text).join(' ')+' ').includes(' '+words(phrase).join(' ')+' ')
const all = (text,phrase) => words(phrase).length>0 && words(phrase).every(w=>words(text).includes(w))
const unique = xs => [...new Set(xs)]
const tools = {price:'option',stock:'option',measurement:'dimensions',material:'description',
  feature:'specification',returns:'returns',shipping:'delivery',care:'care',fit:'sizing'}

export function compile(question, plan) {
  const explicit = Object.keys(vocabulary).filter(key=>vocabulary[key].test(question))
  const suggested = unique(Array.isArray(plan?.needs) ? plan.needs.filter(k=>typeof k==='string' && Object.hasOwn(tools,k)) : [])
  const missing = explicit.filter(k=>!suggested.includes(k))
  const extra = suggested.filter(k=>!explicit.includes(k))
  const requested = unique([...suggested,...missing].map(k=>tools[k]))
  const excluded = question.match(/\b(?:avoid|leave out|do not want|except)\s+([^.!?,]+)/i)?.[1] ?? ''
  const budget = question.match(/\b(under|below|less than|no more than|at most)\s*\$(\d+(?:\.\d{1,2})?)(?!\d|\.\d)/i)
    ?? question.match(/\$(\d+(?:\.\d{1,2})?) or less/i)
  const amount = budget && Number(budget[2]??budget[1])
  const cap = budget && { cents:Math.round(amount*100), inclusive:!/^under|^less than|^below/i.test(budget[0]) }
  return {explicit,suggested,missing,extra,requested,excluded,cap,
    modelProduct:typeof plan?.product==='string' && all(question,plan.product)?plan.product:null,
    exclusionSupported:!!excluded && typeof plan?.exclude==='string' && includes(excluded,plan.exclude) && !!plan.exclude.trim()}
}

function select(question, lines, plan) {
  const rows = optionRows(lines)
  const pages = unique(rows.map(r=>r.page))
  const named = pages.filter(title=>words(title).every(w=>words(question).some(x=>x===w || x===w+'s')))
  if(named.length!==1) return {rows:[], issue:'identify_product'}
  const page = named[0]
  const candidates = rows.filter(r=>r.page===page)
  if(unique(candidates.map(r=>lines[r.line-1].pageId)).length!==1 ||
    unique(candidates.map(r=>words(r.option).sort().join(' '))).length!==candidates.length)
    return {page,rows:[],issue:'ambiguous_rows'}
  const exact = candidates.filter(r=>all(question,r.option) && !words(plan.excluded).some(w=>words(r.option).includes(w)))
  const list = /\b(every|all combinations)\b/i.test(question)
  const compare = /\bcompare\b/i.test(question)
  if(compare && exact.length<2) return {page,rows:[],issue:'incomplete_comparison'}
  if(!list && !compare && exact.length>1) return {page,rows:[],issue:'ambiguous_option'}
  const selected = list ? candidates : exact
  return {page,rows:selected, candidates, list,compare}
}

function factsFor(question, plan, row) {
  const checks = []
  const add = (key,ok) => checks.push([key,ok])
  if(plan.cap) add('budget',plan.cap.inclusive ? row.centsUSD<=plan.cap.cents : row.centsUSD<plan.cap.cents)
  if(plan.excluded) add('exclusion',!words(plan.excluded).some(w=>words(row.option).includes(w)))
  if(/\bin[- ]stock\b|buy today/i.test(question)) add('available',row.available)
  if(/no plastic/i.test(question)) add('contact',/no plastic contact/i.test(row.details)?true:/plastic contact/i.test(row.details)?false:null)
  if(/quick.drying/i.test(question)) add('drying',/quick.drying/i.test(row.details)?true:null)
  if(/\bdimmable\b/i.test(question)) add('dimmable',/not dimmable/i.test(row.details)?false:/dimmable/i.test(row.details)?true:null)
  if(/wall plug/i.test(question)) add('plug',/no wall plug/i.test(row.details)?false:/wall plug included/i.test(row.details)?true:null)
  const minimum=question.match(/at least (\d+(?:\.\d+)?) (cm|gsm)\b/i)
  if(minimum){
    const values=unique([...row.details.matchAll(/(\d+(?:\.\d+)?) (cm|gsm)\b/gi)]
      .filter(m=>m[2].toLowerCase()===minimum[2].toLowerCase()).map(m=>Number(m[1])))
    add('minimum',values.length===1 ? values[0]>=Number(minimum[1]):null)
  }
  if(/without tassels/i.test(question))add('tassels',/no tassels/i.test(row.details)?true:/tassels/i.test(row.details)?false:null)
  const space=question.match(/(\d+) cm of space/i)
  if(space){
    const heights=unique([...row.details.matchAll(/(\d+) cm/gi)].map(m=>Number(m[1])))
    add('clearance',/clearance/i.test(row.details)&&heights.length===1?heights[0]>=Number(space[1]):null)
  }
  const dims = question.match(/at least (\d+) (?:by|×|x) (\d+) cm/i)
  if(dims){
    const actual=row.details.match(/(\d+)\s*[×x]\s*(\d+) cm/i)
    add('dimensions',actual?Number(actual[1])>=Number(dims[1]) && Number(actual[2])>=Number(dims[2]):null)
  }
  const size=question.match(/(\d+(?:\.\d+)?) cm head/i)
  if(size) {
    const range=row.details.match(/from (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) cm/i)
    add('size_range',range?Number(range[1])<=Number(size[1]) && Number(size[1])<=Number(range[2]):null)
  }
  return {...row, checks}
}

// Only line numbers in this capture can be retrieved. No remote lookup or writes.
export function investigate({question,lines},modelPlan) {
  const plan=compile(question,modelPlan)
  const selected=select(question,lines,plan)
  const page=selected.page
  const local=lines.map((l,i)=>({...l,line:i+1})).filter(l=>l.page===page)
  const matches=(regex,scope=local)=>scope.filter(l=>regex.test(l.text)).map(l=>l.line)
  const observations=lines.map((l,i)=>({...l,line:i+1}))
  const evidence={}
  for (const tool of plan.requested) {
    switch(tool) {
      case 'option': evidence.option=selected.candidates?.map(r=>r.line)??[]; break
      case 'returns': evidence.returns=matches(/final sale|return shipping|eligible|return[s ]+within|may be returned/i,observations); break
      case 'delivery': evidence.delivery=matches(/delivery|dispatch|shipping/i,observations); break
      case 'care': evidence.care=matches(/wash|dry.clean/i,observations); break
      case 'dimensions': evidence.dimensions=matches(/\b(cm|gsm|hours|width)\b/i); break
      case 'description': evidence.description=matches(/free of|contains?|material|plastic/i); break
      case 'sizing': evidence.sizing=matches(/cm|measurements|fit/i); break
      case 'specification': evidence.specification=matches(/tested|burn|plug|drying|dimmable|tassels/i); break
    }
  }
  const result=(state,reason,refs=[],rows=[])=>({plan,evidence,state,reason,
    reviewOnly:true,
    citations:unique([...refs,...rows.map(r=>r.line)]).map(n=>({line:n,...lines[n-1]})),rows})
  if(selected.issue)return result('request',selected.issue)
  if(!plan.explicit.length)return result('request','unsupported_objective')
  const rows=selected.rows.map(r=>factsFor(question,plan,r))
  const has=key=>plan.explicit.includes(key)
  if(has('returns')||has('shipping')||has('care')){
    const refs=unique([...(has('returns')?evidence.returns:[]),...(has('shipping')?evidence.delivery:[]),...(has('care')?evidence.care:[])])
    if(!refs.length)return result('request','missing_policy')
    // A snippet cannot prove the entire policy applies. Escalate even with evidence.
    return result('review_policy','check_scope_and_exceptions',refs,rows)
  }
  if(has('fit')&&!/\d+ cm head/i.test(question)) return result('clarify','body_measurement_and_ease',evidence.sizing)
  if(has('measurement') && rows.some(r=>/clearance/i.test(r.details) && unique(r.details.match(/\d+(?:\.\d+)? cm/gi)??[]).length>1))
    return result('conflict','inconsistent_measurements',[],rows)
  if(/\b(width|wide)\b/i.test(question)&&/cm/i.test(question)){
    const refs=matches(/width.*\d+ cm/i)
    if(unique(refs.flatMap(n=>lines[n-1].text.match(/\d+(?:\.\d+)? cm/gi)??[])).length>1)
      return result('conflict','inconsistent_measurements',refs)
  }
  if(/\bhours\b/i.test(question) && !rows.some(r=>/\d+ hours/i.test(r.details)))
    return result('request','duration_unverified',[],rows)
  const untested=matches(/not (?:been )?tested/i)
  if(has('feature')&&untested.length)return result('request','performance_unverified',untested)
  if(has('material') && !/no plastic/i.test(question)) {
    const refs=matches(/free of|contains?|material/i)
    return result(refs.length?'review_material':'request','check_material_scope',refs)
  }
  if(rows.length && rows.some(r=>r.checks.some(([,ok])=>ok===null)))
    return result('request','unverified_condition',[],rows)
  if(rows.length) return result('option_evidence','inspect_exact_rows',[],rows)
  if(!selected.candidates.length) return result('request','missing_options')
  // Apply only option words actually present in the observed table.
  const namedTokens=unique(selected.candidates.flatMap(r=>words(r.option))).filter(w=>
    /^[a-z]{3,}$/.test(w) && words(question).includes(w) && !words(plan.excluded).includes(w))
  const checked=selected.candidates.map(r=>{
    const row=factsFor(question,plan,r)
    if(namedTokens.length)row.checks.push(['option_terms',namedTokens.every(w=>words(r.option).includes(w))])
    return row
  })
  if(!checked.some(r=>r.checks.length))return result('request','identify_option')
  // Partial filters are evidence, never a claim that the shopper qualifies.
  return result('filter_evidence','review_remaining_conditions',[],checked)
}
