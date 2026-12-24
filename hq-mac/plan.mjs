import {targets} from './performance.mjs';
import {tallyPath} from './tally.mjs';
import {galleryPath} from './gallery.mjs';
import {parseV3} from './contract.mjs';
import {Stop,sensitive} from './handoff.mjs';
import {salesPath} from './sales.mjs';
import {openBuilders} from './local.mjs';
function must(ok,why){if(!ok)throw new Stop(why)}
export function parseBatch(brief,first,rest){
 must(brief.provider==='claude'&&['HQ V4: batch','HQ V4: investigate'].includes(first),'V4 requires the Claude Code HQ queue and an exact batch header.');
 const goal=rest.shift();
 must(goal?.startsWith('Goal: ')&&goal.slice(6).trim()&&!sensitive(goal),'Give the batch one goal.');
 const scopes=rest.join('\n').split('\n---\n');
 must(scopes.length<=3,'Choose one to three tasks.');
 const seen=[];
 const tasks=scopes.map((text,i)=>{
  const [paths='',checks='',...lines]=text.split('\n');
  const task=goal+'\n'+(lines.join('\n').trim()||'Implement the goal within this scope.');
  const performance=checks.startsWith('Checks: ')?checks.slice(8):'';
  const generated=performance==='array-reads';
  const inventory=Object.hasOwn(targets,performance);
  const sales=checks==='Checks: sales-liked',gallery=checks==='Checks: gallery',tally=checks==='Checks: tally';
  const parsed=parseV3(brief,'HQ V3: review with codex',[paths,(generated||inventory||sales||gallery||tally)?'Checks: static':checks,task],true);
  if(generated){
   must(parsed.files.length===1&&/^(lib|app\/api)\/.+\.ts$/.test(parsed.files[0]),'Choose a single TypeScript source for generated cases.');
   parsed.checks={mode:'array-reads'};
  }
  if(inventory){
   must(parsed.files.length===1&&parsed.files[0]===targets[performance],'Invalid inventory benchmark target.');
   parsed.checks={mode:performance};
  }
  if(tally){
   must(parsed.files.length===1&&parsed.files[0]===tallyPath,'Use tally only for shop reconciliation.');
   parsed.checks={mode:'tally'};
  }
  if(gallery){
   must(parsed.files.length===1&&parsed.files[0]===galleryPath,'Use gallery only for the product media module.');
   parsed.checks={mode:'gallery'};
  }
  if(sales){
   must(parsed.files.length===1&&parsed.files[0]===salesPath,'Use sales-liked only for the Sales catalogue module.');
   parsed.checks={mode:'sales-liked'};
  }
  for(const file of parsed.files){
   const f=file.toLowerCase();
   must(!f.endsWith('/')&&!f.includes('//')&&!seen.some(p=>p===f||p.startsWith(f+'/')||f.startsWith(p+'/')),'File scopes overlap or are ambiguous. Use disjoint tasks.');
   seen.push(f);
  }
  return {task,files:parsed.files,checks:parsed.checks};
 });
 must(seen.length<=16,'Limit the whole batch to 16 files.');
 return {v3:true,v4:true,investigate:first.endsWith('investigate'),tasks,goal:goal.slice(6)};
}
export function route(plan,policy){
 const allowed=p=>policy.enabled.includes(p)&&policy.receipts[p]?.status==='Passed';
 if(plan.routing){
  must(plan.routing.length===plan.tasks.length,'Missing approved routing.');
  return plan.tasks.map((t,i)=>{
   const {builder,reviewer,backup}=plan.routing[i];
   // An open model (local or cloud) may build. It never reviews.
   must(['claude','codex','gemini','cursor','local','cloud'].includes(builder)&&['claude','codex','gemini','cursor'].includes(reviewer)&&builder!==reviewer&&allowed(builder)&&allowed(reviewer),'Check independent builder and reviewer availability.');
   // The backup of an open model: a subscription agent, never the one that reviews.
   must(backup===undefined||openBuilders.includes(builder)&&['claude','codex','gemini','cursor'].includes(backup)&&backup!==reviewer&&allowed(backup),'Check backup builder availability.');
   return {...t,builder,reviewer,...(backup?{backup}:{}),v3:true,v4:true};
  });
 }
 must(allowed('claude')&&allowed('codex'),'Enable verified Claude Code and Codex accounts for V4.');
 const cursor=policy.v3.cursor===true;
 if(cursor)must(allowed('cursor'),'Cursor review was selected. Verify and enable Cursor.');
 return plan.tasks.map((t,i)=>{
  const backend=t.files.some(p=>/^(lib\/server\/|app\/api\/)/.test(p));
  const builder=plan.v5?((plan.offset+i)%2?'codex':'claude'):backend?'claude':(t.checks.mode==='receipt'||i%2===1)?'codex':'claude';
  const reviewer=cursor&&t.checks.mode==='static'?'cursor':builder==='claude'?'codex':'claude';
  return {...t,v3:true,v4:true,builder,reviewer};
 });
}
