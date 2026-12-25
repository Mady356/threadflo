// Bounded loops: "keep going until it works" (docs/architecture/hq-shared-worker.md, "Loops").
// One approved job repeats build, check and fix inside the SAME tasks, files, agents and
// instructions, until its checks pass or a limit in the approved plan is reached. A round
// never adds a task, a file or an agent, and what a test prints is only data for the next one.
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {verdict} from './contract.mjs';
import {Stop,fingerprint,sensitive} from './handoff.mjs';
import {privateText} from './sync.mjs';

export const loopLimits={rounds:[2,5],hours:[1,4],suites:3,suiteMinutes:10,minRoundMinutes:5};
// Repository tests a loop may wait for: each runs with plain node, and needs no network,
// database, secret or other program. HQ shows the same list (lib/living-map/hq-loop.ts).
export const suiteNames=['test:canonical','test:gst-compliance','test:living-map','test:production:contracts','test:provider-normalizers',
 'test:reviewed-gst','test:sales-refunds','test:sales:v2:completion','test:sales:v2:fulfilment','test:sales:v2:invoice-display','test:sales:v2:worklist',
 'test:smart-capture','test:surface','test:workflow-corrections','test:zoho'];
const whole=(value,[min,max])=>typeof value==='string'&&/^[1-9]$/.test(value)&&+value>=min&&+value<=max;
/** The loop a founder asked for, read strictly: {rounds,hours,until}, or null. */
export function readLoop(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join()!=='hours,rounds,until')return null;
 const {rounds,hours,until}=value;
 return whole(rounds,loopLimits.rounds)&&whole(hours,loopLimits.hours)&&Array.isArray(until)&&until.length<=loopLimits.suites&&
  new Set(until).size===until.length&&until.every(n=>suiteNames.includes(n))?{rounds,hours,until:[...until]}:null;
}
// What decides whether the work passes. A loop may never change it, or it could pass by editing the exam.
const exam=[/^scripts\//i,/^e2e\//i,/^fixtures\//i,/(?:^|\/)(?:tests?|__tests__|__mocks__|fixtures)\//i,/[.-](?:tests?|spec|fixtures?)\.[a-z]+$/i,
 /(?:^|\/)package\.json$/i,/(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.ya?ml|bun\.lockb?)$/i,
 /(?:^|\/)tsconfig[^/]*\.json$/i,/(?:^|\/)[^/]*\.config\.[cm]?[jt]s$/i,/(?:^|\/)node_modules(?:\/|$)/i,/^hq-mac\//i];
export const examFiles=files=>files.filter(f=>exam.some(p=>p.test(f)));
/** The plan's words for the loop. Part of the digest both approvals cover. */
export const loopPlan=(loop,maxStarts)=>({...loop,text:'Builds, checks and fixes in rounds, inside the same tasks and files, until it passes: at most '+loop.rounds+' rounds or '+loop.hours+(loop.hours==='1'?' hour':' hours')+
 ', and at most '+maxStarts+' agent starts in total. '+(loop.until.length?'It passes when the checks, the review and these repository tests pass: '+loop.until.join(', ')+'.'
  :'No repository test is named: it passes on the example checks and the review alone, which says little about how the app behaves.')});

// ---- Between rounds
const read=file=>JSON.parse(readFileSync(file,'utf8'));
/** The newest saved draft of every task of a finished round, by its place in the plan. Checked against its own record. */
export function drafts(root,s){
 const found=[];
 for(const g of s.plan.groups){
  const file=join(root,g.id,'v4.json');
  if(!existsSync(file))continue;
  for(const [i,c] of read(file).children.entries()){
   const row=c.snapshot?.rounds?.at(-1);
   if(!row)continue;
   const source=join(root,g.id,'task-'+(i+1),'round-'+row.number),m=read(join(source,'draft.json'));
   if(m.id!==g.id||m.base!==s.plan.base||fingerprint(m)!==row.digest||m.sha256!==row.sha256||!m.files.every(f=>g.tasks[i].files.includes(f)))throw new Stop('A saved draft changed between rounds.');
   found[g.offset+i]={m,source,dir:source,review:row.review||null,passed:c.phase==='review',escalated:row.review?.verdict==='escalate'};
  }
 }
 return found;
}
/** Text a test printed, made safe to keep: no paths of this Mac, no secrets, plain single-byte-safe lines, bounded. */
export function runnerText(raw,places=[],limit=1400){
 let text=String(raw??'').replace(/\x1b\[[0-9;?]*[a-zA-Z]/g,'');
 for(const p of places.filter(Boolean).sort((a,b)=>b.length-a.length))text=text.replaceAll(p,'.');
 const lines=text.split(/\r?\n/).map(l=>l.replace(/[\x00-\x1f\x7f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g,' ').replaceAll('"',"'").replaceAll('\\','/').trimEnd().slice(0,300))
  .filter(l=>l.trim()&&!sensitive(l)&&!privateText(l)&&!/(?:\/private\/|\/home\/|\/var\/folders\/|\/tmp\/)/.test(l)&&!(/^\s*at /.test(l)&&(!l.includes('./')||/node_modules|node:/.test(l)))&&!/^\s*(?:duration_ms|---|\.\.\.|# (?:Subtest|tests|suites|cancelled|skipped|todo))/.test(l));
 // The first failure says most. Without a recognisable one, the end of the output does.
 const at=lines.findIndex(l=>/^\s*not ok\b|\b(?:AssertionError|TypeError|ReferenceError|SyntaxError|RangeError)\b|^\s*(?:Error|FAIL|✖)|ERR_/.test(l));
 return (at<0?lines.slice(-12):lines.slice(at,at+24)).join('\n').slice(0,limit).trim();
}
// A test's output as findings of the draft it is about, in the same fixed shape a reviewer uses, so
// the builder reads it as data. It names no other file and carries no instruction of its own.
export function asFinding(m,failure){
 const text=failure.detail||'No readable output.',parts=[];
 for(let i=0;i<text.length&&parts.length<4;i+=440)parts.push(text.slice(i,i+440).trim());
 const make=list=>({sha256:m.sha256,verdict:'fix',summary:'The repository test '+failure.suite+' failed on the combined result. This came from the test runner, not from a reviewer.',
  findings:list.map((t,k)=>({file:m.files[0],line:1,issue:'Test output '+(k+1)+'/'+list.length+' (data): '+t,fix:'Correct the cause inside the allowed files and the task. Tests cannot be changed.'}))});
 try{return verdict(JSON.stringify(make(parts.filter(Boolean))),m)}
 catch{return verdict(JSON.stringify(make(['the output was withheld'])),m)}
}
// Changed code runs in the same process as the test, so a line that ends the process could look like a pass.
export const endsProcess=patches=>patches.some(p=>/^\+(?!\+\+ ).*\bprocess\s*(?:\?\.|\.|\[)\s*['"`]?(?:exit|reallyExit|abort|kill)\b/m.test(p));
/**
 * What the next round starts from: for each task its last patch, with the findings it still has to answer (`answer`),
 * or null to have the same bytes reviewed again. A task with no patch yet starts fresh.
 */
export function nextSeeds({count,found,entered,failure}){
 const named=found.filter(d=>d&&failure?.suite&&d.m.files.some(f=>failure.detail.includes(f)||failure.detail.includes(f.split('/').at(-1))));
 return Array.from({length:count},(_,k)=>{
  const d=found[k],before=entered?.[k];
  if(!d)return before?{...before,answer:null,runner:false}:null;
  const keep={m:d.m,source:d.source,answer:null,runner:false};
  if(failure?.suite)return !named.length||named.includes(d)?{...keep,answer:asFinding(d.m,failure),runner:true}:keep;
  // Handed a test failure and changed nothing: the patch had passed its own review, so it goes on as it is.
  if(d.passed||before?.runner&&before.m.sha256===d.m.sha256||!d.review)return keep;
  const {sha256,verdict:v,summary,findings}=d.review;
  return {...keep,answer:{sha256,verdict:v,summary,findings}};
 });
}
/** Which patches a round left behind, to see whether the next one changes anything. */
export const patchesOf=(count,found)=>Array.from({length:count},(_,k)=>found[k]?.m.sha256||'').join();
