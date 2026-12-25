// Big or small (docs/architecture/hq-shared-worker.md, "Big and small jobs"). A person confirms every
// big job on this Mac. A small one may start by itself, but only where a person switched on "Run small
// jobs without asking" in this Mac's menu. The plan judged here is the one this Mac derived again itself,
// never something HQ, a chat or Slack says about it. Whatever cannot be read is big.
//
// HQ shows the same rule as a hint (lib/living-map/hq-job-size.ts). The tests hold the two together.
import {safePath} from './handoff.mjs';
import {sensitive} from './difficulty.mjs';

export const sizeLimits={tasks:2,starts:12};
// difficulty.mjs already lists money, stock, sign-in, access, database and server paths. It is the list that keeps
// work from open models and from GitHub, so a job is never small when its result could not leave this Mac. Added
// here: a few words it misses, and everything that decides what is built, installed, checked or deployed.
const alsoSensitive=/bank|cash|checkout|payroll|wage|barcode|staff|invite|credential|crypto|founder|zoho|upi(?![a-z])/i;
const settings=[/^\.|\/\./,/^(?:scripts|e2e|supabase|hq-mac|hq-whatsapp-mac|bridge-agent)\//i,/(?:^|\/)(?:package|vercel|tsconfig[^/]*|components|manifest)\.json$/i,
 /(?:^|\/)[^/]*(?:lock|lock\.json|lock\.ya?ml|lockb)$/i,/\.config\.[cm]?[jt]s$/i,/\.(?:sql|sh|ya?ml|toml|plist|swift)$/i,/(?:^|\/)(?:dockerfile|makefile|procfile|next-env\.d\.ts|instrumentation\.[jt]s)$/i];
const text=v=>typeof v==='string'&&v.length>0;
const whole=v=>typeof v==='string'&&/^[1-9][0-9]{0,3}$/.test(v)?Number(v):null;
const safe=f=>{try{safePath(f);return true}catch{return false}};
const big=reason=>({size:'big',reason});
const small=reason=>({size:'small',reason});
const agents=['claude','codex','gemini','cursor','local'],reviewers=['claude','codex','gemini','cursor'];

/** {size:'big'|'small', reason}. The reason is plain words for a person. */
export function jobSize(plan){
 try{
  if(!plan||typeof plan!=='object'||Array.isArray(plan))return big('its plan could not be read');
  // Read-only jobs: agents judge, or fixed code checks. Nothing is built, so nothing can be pushed.
  if(plan.format==='threadflo-hq-mac/assess/1')return small('it only reads and judges');
  if(plan.format==='threadflo-hq-mac/steward/1')return small('it only reads and reports');
  if(plan.format==='threadflo-hq-mac/part/1')return big('it builds a whole part of a plan');
  if(plan.format!=='threadflo-hq-mac/v5-objective/1')return big('its plan could not be read');
  const {tasks,limits,loop}=plan;
  if(!Array.isArray(tasks)||!tasks.length||!tasks.every(t=>Array.isArray(t?.files)&&t.files.length&&t.files.every(f=>text(f)&&safe(f))&&text(t.checks)))return big('its plan could not be read');
  if(plan.openModel!==undefined||tasks.some(t=>t.builder==='cloud'))return big('it sends code to an outside model');
  if(!tasks.every(t=>agents.includes(t.builder)&&reviewers.includes(t.reviewer)&&(t.backup===undefined||reviewers.includes(t.backup))))return big('its plan could not be read');
  if(loop!==undefined&&!Array.isArray(loop?.until))return big('its plan could not be read');
  if(loop?.until.length)return big('it runs the app’s own tests on this Mac');
  const files=tasks.flatMap(t=>t.files);
  if(files.some(f=>settings.some(p=>p.test(f))))return big('it changes settings, scripts or the database');
  if(files.some(f=>sensitive(f)||alsoSensitive.test(f)))return big('it touches money, stock, sign-in, access or server files');
  if(tasks.length>sizeLimits.tasks)return big('it has more than '+sizeLimits.tasks+' tasks');
  const starts=whole(limits?.maxStarts);
  if(starts===null)return big('its plan could not be read');
  if(starts>sizeLimits.starts)return big('it could start agents '+starts+' times');
  return small((tasks.length===1?'1 task':tasks.length+' tasks')+', at most '+starts+' agent starts, and no sensitive files');
 }catch{return big('its plan could not be read')}
}
/** The switch, as saved on this Mac. Only exactly {smallJobs:true} is on. */
export const smallJobsOn=raw=>{try{const v=JSON.parse(raw);return v!==null&&typeof v==='object'&&Object.keys(v).join()==='smallJobs'&&v.smallJobs===true}catch{return false}};
