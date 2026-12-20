// A recommendation can choose one approved key. It cannot define a task or a check.
// Build requests always use the Mac's local discovery result on the approved commit.
import {isDeepStrictEqual} from 'node:util';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {Stop,fingerprint} from './handoff.mjs';
import {privateText} from './sync.mjs';

const must=(ok,msg)=>{if(!ok)throw new Stop(msg)};
const key=k=>typeof k==='string'&&/^[a-f0-9]{64}$/.test(k);
const clean=(s,max=300,multiline=false)=>typeof s==='string'&&s.length<=max&&s.trim().length>0&&
 !privateText(s)&&!/[\x00-\x09\x0b-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]|Bearer\s|-----BEGIN|\b(?:sk-|gh[pousr]_|AKIA)[\w-]{12,}|(?:password|api[_-]?key|secret|access[_-]?token)\s*[:=]\s*\S+/i.test(s)&&
 (multiline||!s.includes('\n'));
export function intentOK(p){
 const i=p.intent;
 return !!i&&typeof i==='object'&&Object.keys(i).length===(i.context===undefined?6:7)&&(i.context===undefined||clean(i.context))&&p.replay===undefined&&p.components.length===1&&
  typeof i.goalId==='string'&&i.goalId.length<=100&&/^[a-z]+:[a-z0-9.-]+$/.test(i.goalId)&&
  clean(i.goal)&&clean(i.prompt,600,true)&&i.prompt.trim()===i.prompt&&
  ['execute','extend'].includes(i.autonomy)&&Array.isArray(i.scope)&&i.scope.length>=1&&i.scope.length<=4&&
  i.scope.every(key)&&new Set(i.scope).size===i.scope.length&&key(i.first)&&i.scope.includes(i.first)&&
  (i.autonomy==='extend'||(p.tasks===1&&i.scope.length===1));
}
// Swift may reorder JSON object properties. Preserve the exact ordering of arrays.
// Keep the previous digest for v8 replay and recovery of an interrupted journal.
export function policyHash(p){
 const ordered=[p.base,p.components,p.starts,p.minutes,p.tasks,p.repairs,p.mode,p.replay||[]];
 const i=p.intent;
 if(i!==undefined)ordered.push([i.goalId,i.goal,i.prompt,i.autonomy,i.first,i.scope,...(i.context?[i.context]:[])]);
 return fingerprint(ordered);
}
const pair=r=>r.path+' | '+r.check;
const exact=(p,r)=>r&&r.key===fingerprint([p.base,r.path,r.check])&&r.component===p.components[0]&&
 !r.blocked&&!r.overlaps.length&&!r.branches.length&&clean(r.reason,500);
const separate=(a,b)=>a.path.toLowerCase()!==b.path.toLowerCase()&&!a.depends.includes(b.key)&&!b.depends.includes(a.key);
export function pinScope(p,supported){
 must(intentOK(p),'Select a goal, prompt and first check in Loops.');
 const i=p.intent,keys=[i.first,...i.scope.filter(k=>k!==i.first)];
 const rows=keys.map(k=>supported.find(r=>r.key===k));
 must(rows.every((r,n)=>exact(p,r)&&rows.slice(0,n).every(a=>separate(a,r))),
  'A selected check is stale, blocked or dependent. Review the latest scan.');
 return rows.map(({key,path,check,reason})=>({key,path,check,reason}));
}
export function previewIntent(i,pinned){
 return [
  'Product goal · '+i.goalId,i.goal,
  ...(i.context?['Prior local result (background only)',i.context]:[]),
  'Original prompt',...i.prompt.split('\n').map(s=>'    '+s),
  i.autonomy==='extend'
   ?'Extend · Continue only when a verified result supports another listed check for this same prompt.'
   :'Execute · Complete the first check and stop. No extensions.',
  'A product decision stops the affected work. Other suggestions stay in HQ. The product goal stays open.',
  ...pinned.map((r,n)=>(n?'Possible extension':'First check')+' · '+pair(r)+'\n'+r.reason)
 ];
}
// Eligibility may shrink between steps. Never choose a fallback after a nomination.
export function selectStep(p,pinned,supported,attempted,target){
 const remaining=pinned.flatMap(pin=>{
  if(attempted.includes(pin.path))return [];
  const row=supported.find(r=>r.key===pin.key&&pair(r)===pair(pin)&&r.reason===pin.reason);
  if(!exact(p,row)||!attempted.every(path=>{
   const prior=supported.find(r=>r.path===path);
   return prior&&separate(prior,row);
  }))return [];
  return [row];
 });
 const item=remaining.find(r=>r.key===target);
 must(item,'The selected check is no longer available. Inspect overlaps and saved drafts before continuing.');
 const choices=p.intent.autonomy==='extend'?remaining.filter(r=>r!==item&&separate(item,r))
  .map(({key,path,check,reason})=>({key,path,check,reason})):[];
 return {item,choices};
}

function shorten(value,limit){
 if(value.length<=limit)return value;
 const text=value.slice(0,limit-1),space=text.lastIndexOf(' ');
 return (space>0?text.slice(0,space):text.replace(/[\ud800-\udbff]$/,'')).trimEnd()+'…';
}
function receiptText(proof){
 const m=proof.metric;
 const units={'sales-liked':'profile batches for 40 liked products','inventory-sale':'product ID reads',
  tally:'source ID reads',gallery:'simulated read stages'};
 const headline=proof.count+' synthetic cases passed independent replay.';
 if(m&&Object.hasOwn(units,m.kind)&&Number.isFinite(m.before)&&Number.isFinite(m.after))
  return headline+' '+m.before+' → '+m.after+' '+units[m.kind]+'.';
 return clean(proof.detail,2000)?shorten(headline+' '+proof.detail,300):headline;
}
export function verifiedReceipt(run,saved,draft,item,choices){
 const proof=saved.combined?.results?.[0],rec=run.recommendation;
 const review=JSON.parse(readFileSync(join(draft.dir,'review.json'),'utf8'));
 must(saved.id===run.id&&saved.combined?.tree===run.tree&&saved.combined?.results?.length===1&&
  proof.file===item.path&&proof.count===run.cases&&proof.sha256===draft.key&&
  review.sha256===proof.sha256&&review.verdict==='pass'&&
  saved.corrections===run.corrections&&Number.isSafeInteger(run.corrections)&&run.corrections>=0&&
  run.starts===2*(1+run.corrections)&&rec&&isDeepStrictEqual(rec,saved.recommendation)&&isDeepStrictEqual(rec,review.recommendation),
  'The recommendation does not match the verified patch. Check local receipts.');
 must(['completed','diminishing','decision','extend'].includes(rec.outcome)&&clean(rec.reason)&&
  [rec.next,rec.opportunity,rec.decision].every(v=>v===undefined||clean(v))&&
  (rec.outcome==='extend'?choices.some(x=>x.key===rec.target):rec.target===undefined),
  'The reviewer did not identify a valid next step. Check the local report.');
 const reason=receiptText(proof);
 const insights=[{kind:'verified',reason}];
 if(run.corrections)insights.push({kind:'correction',reason:run.corrections===1?
  'One correction passed a fresh independent review.':run.corrections+' corrections were reviewed again before this result passed.'});
 if(rec.opportunity)insights.push({kind:'opportunity',reason:rec.opportunity,next:rec.opportunity});
 if(rec.decision||rec.outcome==='decision')insights.push({kind:'decision',reason:rec.decision||rec.reason,
  ...(rec.outcome==='decision'&&rec.next?{next:rec.next}:{})});
 return {insights,proof:reason};
}
export function disposition(rec,choices,proof,canContinue){
 const hint=rec.next?{next:rec.next}:{};
 if(rec.outcome!=='extend')return {end:{kind:'outcome',outcome:rec.outcome,reason:rec.reason,...hint}};
 const selected=choices.find(x=>x.key===rec.target);
 must(selected,'The proposed extension is outside this approval.');
 const next=rec.next||shorten(selected.reason,300);
 if(!canContinue)return {
  opportunity:{kind:'opportunity',reason:rec.reason,next},
  end:{kind:'outcome',outcome:'budget',reason:'Another relevant check needs more tasks or agent starts than this approval allows.',next}
 };
 return {extension:{kind:'extension',target:selected.key,reason:rec.reason,next},
  prior:shorten(shorten(proof,150)+' · '+rec.reason,300)};
}
