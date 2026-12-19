import {Stop,safePath,sensitive} from './handoff.mjs';
function requireThat(value,message){if(!value)throw new Stop(message)}
function fields(obj,keys){
 return obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.split(' ').length&&keys.split(' ').every(k=>Object.hasOwn(obj,k));
}
function plain(value,size=480){return typeof value==='string'&&value.trim()&&value.length<=size&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)&&!sensitive(value)}
export const drillTask='Implement receipt(ordered, received, credited) in hq-checks/receipt-v3.mjs as a standalone named export function. Accept only nonnegative safe integers with credited <= received <= ordered, otherwise throw RangeError. Return {available: received - credited, pending: ordered - received}. Credits do not reopen an order.';
export function parseV3(brief,first,rest,typed=false){
 const builder=brief.provider;
 const match=first.match(/^HQ V3: (review|receipt drill) with (codex|claude|cursor)$/);
 requireThat(match&&['claude','codex'].includes(builder)&&builder!==match[2],'Choose a V3 builder and a different reviewer.');
 const reviewer=match[2];
 if(match[1]==='receipt drill'){
  requireThat(!rest.length,'Use the receipt drill header by itself.');
  return {v3:true,drill:true,builder,reviewer,task:drillTask,files:['hq-checks/receipt-v3.mjs'],checks:{mode:'receipt',fn:'receipt'}};
 }
 const [paths='',suite='',...body]=rest;
 const task=body.join('\n').trim();
 requireThat(paths.startsWith('Files: ')&&suite.startsWith('Checks: ')&&plain(task,2300),'Specify Files, Checks and the task on separate lines.');
 const files=paths.slice(7).split(',').map(p=>p.trim());
 requireThat(files.length<=16&&new Set(files).size===files.length,'Choose up to 16 distinct file paths.');
 for(const path of files){
  safePath(path);
  requireThat(/^[A-Za-z0-9_@()[\].\/-]+$/.test(path)&&!path.split('/').some(p=>p.startsWith('.')),'Choose exact relative paths without hidden files or wildcards.');
 }
 const test=suite.slice(8);
 let checks;
 if(test==='static')checks={mode:'static'};
 else if(test==='receipt')checks={mode:'receipt',fn:'receipt'};
 else{
  let spec;try{spec=JSON.parse(test)}catch{}
  requireThat(fields(spec,'fn cases')&&typeof spec.fn==='string'&&/^[a-zA-Z_]\w{0,60}$/.test(spec.fn)&&Array.isArray(spec.cases)&&spec.cases.length&&spec.cases.length<=50,'Invalid test cases. Use static, receipt or a function and examples.');
  const rows=spec.cases.map(row=>{
   requireThat(Array.isArray(row)&&row.length===2&&Array.isArray(row[0])&&row[0].length<=16,'Each case needs an argument array and expected JSON value.');
   return {args:row[0],expected:{value:row[1]}};
  });
  checks={mode:'cases',fn:spec.fn,rows};
 }
 if(checks.mode!=='static')requireThat(files.length===1&&(files[0].endsWith('.mjs')||typed&&files[0].endsWith('.ts')),'Behavior checks require exactly one standalone .mjs file (or .ts on V4).');
 return {v3:true,builder,reviewer,files,task,checks};
}
// A recommendation is a constrained suggestion for the Mac runner. Neither its
// prose nor the reviewer's choice adds a file, permission, check or launch.
function recommendation(value,loop,check){
 const keys=['outcome','reason','target','next','opportunity','decision'];
 const controls=/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/;
 const confidential=/Bearer\s|github_pat_|\/Users\/|-----BEGIN|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|\b(?:sk-|gh[pousr]_|AKIA)[\w-]{12,}|(?:password|api[_-]?key|secret|access[_-]?token)\s*[:=]/i;
 check(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>keys.includes(k)),'unexpected recommendation format.');
 check(['completed','diminishing','decision','extend'].includes(value.outcome),'unknown recommendation outcome.');
 for(const key of ['reason','next','opportunity','decision']){
  if(key!=='reason'&&!Object.hasOwn(value,key))continue;
  const line=value[key];
  check(typeof line==='string'&&!sensitive(line)&&!confidential.test(line),'sensitive or invalid recommendation '+key+'.');
  check(line.length>0&&line.length<=300&&line===line.trim()&&!controls.test(line),'unsafe or missing recommendation '+key+'.');
 }
 if(value.outcome==='extend'){
  const key=value.target;
  check(loop.intent.autonomy==='extend'&&typeof key==='string'&&/^[a-f0-9]{64}$/.test(key)&&
   key!==loop.current&&loop.intent.scope.includes(key)&&loop.choices.some(x=>x.key===key),'extension was not offered in the approved scope.');
 }else check(!Object.hasOwn(value,'target'),'only an extension can name a target.');
}
export function verdict(report,draft,loop){
 const check=(ok,msg)=>requireThat(ok,'Review rejected: '+msg);
 check(typeof report==='string'&&report.trim(),'empty response.');
 check(report.length<=6000,'response exceeds 6000 characters.');
 check(!sensitive(report),'sensitive response.');
 check(plain(report,6000),'invalid control character.');
 check(!report.trim().startsWith('\x60\x60\x60'),'Markdown fence. Expected bare JSON.');
 let v;
 try{v=JSON.parse(report)}catch{check(false,'malformed JSON or surrounding prose.')}
 const linkedPass=loop&&v?.verdict==='pass';
 check(fields(v,linkedPass?'sha256 verdict summary findings recommendation':'sha256 verdict summary findings'),
  linkedPass?'expected sha256, verdict, summary, findings and recommendation.':'expected exactly sha256, verdict, summary and findings.');
 if(linkedPass)recommendation(v.recommendation,loop,check);
 // JSON.parse collapses repeated keys. Count the original key tokens too.
 const names=[...report.matchAll(/"(?:[^"\\]|\\.)*"\s*:/g)].map(m=>m[0].slice(0,-1).trim());
 check(!names.some(k=>k.includes('\\')),'escaped property name.');
 check(Array.isArray(v.findings)&&v.findings.length<=6,'findings must be an array of at most six entries.');
 check(names.length===4+4*v.findings.length+(linkedPass?1+Object.keys(v.recommendation).length:0),'duplicate or malformed fields.');
 check(v.sha256===draft.sha256,'SHA-256 does not match the staged patch.');
 check(['pass','fix','escalate'].includes(v.verdict),'unknown verdict.');
 check(plain(v.summary,600),'summary missing, unsafe or over 600 characters.');
 check(v.verdict==='escalate'||(v.verdict==='fix')===(v.findings.length>0),'pass must have no findings and fix needs at least one.');
 for(const [i,f] of v.findings.entries()){
  const at='finding '+(i+1)+' ';
  check(fields(f,'file line issue fix'),at+'requires file, line, issue and fix.');
  check(draft.files.includes(f.file),at+'refers to a file outside the patch.');
  check(Number.isSafeInteger(f.line)&&f.line>=1,at+'needs a positive line number.');
  check(plain(f.issue)&&plain(f.fix),at+'needs a safe issue and fix of at most 480 characters each.');
 }
 return v;
}
