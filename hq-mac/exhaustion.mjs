// A subscription that ran out of tokens, recognised from the CLI's own failure
// text, and remembered on this Mac (hq-usage.json) so planning can avoid it.
// Conservative: only the usage-limit messages each CLI prints for a signed-in
// subscription. A plain 429, a server capacity error or anything unknown is not
// exhaustion and stays a generic failure. Read only after a CLI failed, never on
// a successful answer, so text a model writes cannot trigger it.
//
// Sources (inspected 19 December 2026):
// - Codex CLI 0.179.0 (binary strings): "You've hit your usage limit. … or try
//   again at <time>." and the error code usage_limit_reached. <time> is "6:30 PM"
//   the same day, else "Dec 20th, 2026 6:30 PM".
// - Claude Code 2.1.353 (binary strings): "You've hit your limit", "You've hit
//   your usage limit", "You've hit your session limit", "Usage limit reached", the
//   footer "· resets 6pm" / "resets 6:30pm (Asia/Kolkata)", and older builds'
//   "Claude AI usage limit reached|<epoch seconds>".
// - Gemini CLI 0.74.1 (bundle): TerminalQuotaError with reason QUOTA_EXHAUSTED,
//   "You have exhausted your daily quota on this model.", the server's "Your quota
//   will reset after 2h30m15s." and "Usage limit reached for <model>.". Not
//   MODEL_CAPACITY_EXHAUSTED or "capacity exceeded": that is Google's capacity, not
//   this account's quota.
// - The open model in the cloud (cloud.mjs) is different: it is a free tier, and
//   its rate limit or daily quota IS the exhaustion. Codex 0.179.0 surfaces a
//   provider's HTTP 429 as "exceeded retry limit, last status: 429 Too Many
//   Requests" or "unexpected status 429 Too Many Requests: <body>", and has the
//   error codes rate_limit_exceeded and "Quota exceeded. Check your plan and billing
//   details.". OpenRouter's 429 body is {"error":{"code":429,"message":"Rate limit
//   exceeded…","metadata":{…}}} and may carry X-RateLimit-Reset (epoch ms) or a
//   Retry-After hint. Without a time it counts for 60 minutes, like the others.
import {readFileSync,writeFileSync,renameSync} from 'node:fs';
import {randomUUID} from 'node:crypto';

export const subscriptions=['codex','claude','gemini'];
// What the record on this Mac keeps: the subscriptions and the cloud free tier.
export const tracked=[...subscriptions,'cloud'];
const apostrophe="(?:'|\u2019)?";
const patterns={
 codex:[new RegExp('you'+apostrophe+'ve hit your usage limit','i'),/\busage_limit_reached\b/],
 claude:[/claude ai usage limit reached/i,new RegExp('you'+apostrophe+'ve hit your (?:usage |session |weekly |5-hour )?limit','i'),/\busage limit reached\b/i],
 gemini:[/\bQUOTA_EXHAUSTED\b/,/exhausted your daily quota/i,/your quota will reset after/i,/\busage limit reached for\b/i],
 cloud:[/last status: 429\b/i,/\b429 too many requests\b/i,/\brate limit exceeded\b/i,/\brate_limit_exceeded\b/i,/\bquota exceeded\b/i,/\binsufficient_quota\b/i,/\bfree-models-per-(?:day|min)\b/i]
};
const unit={ms:1,s:1000,sec:1000,second:1000,seconds:1000,m:60000,min:60000,minute:60000,minutes:60000,h:3600000,hour:3600000,hours:3600000};
const day=86400000;
const months=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
// The next local time at hour:minute after now.
function nextAt(now,hour,minute){
 const d=new Date(now);d.setSeconds(0,0);d.setHours(hour,minute);
 if(d.getTime()<=now)d.setDate(d.getDate()+1);
 return d.getTime();
}
const hour12=(h,ampm)=>(Number(h)%12)+(/pm/i.test(ampm)?12:0);
function until(provider,text,now){
 let m;
 if(provider==='claude'){
  if((m=text.match(/usage limit reached\|(\d{10})\b/i)))return Number(m[1])*1000;
  if((m=text.match(/\bresets (?:at )?(\d{1,2})(?::(\d{2}))?\s?(am|pm)\b/i)))return nextAt(now,hour12(m[1],m[3]),Number(m[2]||0));
 }
 if(provider==='codex'){
  if((m=text.match(/try again at (?:([a-z]{3}) (\d{1,2})(?:st|nd|rd|th)?, (\d{4}) )?(\d{1,2}):(\d{2}) ?(am|pm)\b/i))){
   const h=hour12(m[4],m[6]),min=Number(m[5]);
   if(!m[1])return nextAt(now,h,min);
   const month=months.indexOf(m[1].toLowerCase());
   if(month<0)return undefined;
   return new Date(Number(m[3]),month,Number(m[2]),h,min).getTime();
  }
 }
 if(provider==='gemini'){
  if((m=text.match(/reset after (?:(\d{1,3})h)?(?:(\d{1,2})m)?(?:(\d{1,2})(?:\.\d+)?s)?/i))&&(m[1]||m[2]||m[3]))
   return now+((Number(m[1]||0)*60+Number(m[2]||0))*60+Number(m[3]||0))*1000;
 }
 if(provider==='cloud'){
  if((m=text.match(/x-ratelimit-reset[^0-9]{1,6}(\d{10}|\d{13})\b/i)))return Number(m[1])*(m[1].length===10?1000:1);
  if((m=text.match(/(?:retry[- ]after|try again in)[^0-9a-z]{1,6}(\d{1,6}(?:\.\d+)?) ?(ms|seconds?|sec|s|minutes?|min|m|hours?|h)?\b/i)))
   return now+Math.ceil(Number(m[1])*unit[(m[2]||'s').toLowerCase()]);
 }
 return undefined;
}
// {provider, until?} or null. until is a time in ms, only when the CLI said when,
// and only within the next eight days.
export function exhaustion(provider,text,now=Date.now()){
 if(!Object.hasOwn(patterns,provider))return null;
 const t=String(text??'').slice(-32768);
 if(!patterns[provider].some(p=>p.test(t)))return null;
 const u=until(provider,t,now);
 return Number.isFinite(u)&&u>now&&u<=now+8*day?{provider,until:u}:{provider};
}
// When a CLI does not say when, treat it as out of tokens for an hour, then let
// the next start find out again.
export const unknownMs=60*60000;
export const names={codex:'Codex',claude:'Claude Code',gemini:'Gemini',cloud:'Cloud model'};
const spent=p=>p==='cloud'?' · free-tier limit reached ':' · out of tokens ';
const clock=(ms,now)=>{
 const d=new Date(ms),hm=String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
 return new Date(now).toDateString()===d.toDateString()?hm:d.toDateString().slice(4,10)+' '+hm;
};
// The record on this Mac. Only provider names and times, nothing from the CLI.
export function usageBook({file,now=Date.now}){
 let entries={};
 try{
  const saved=JSON.parse(readFileSync(file,'utf8'));
  for(const p of tracked){
   const e=saved?.[p];
   if(e&&Number.isSafeInteger(e.at)&&(e.until===null||Number.isSafeInteger(e.until)))entries[p]={at:e.at,until:e.until};
  }
 }catch{entries={}}
 const save=()=>{const tmp=file+'.'+randomUUID();writeFileSync(tmp,JSON.stringify(entries),{flag:'wx',mode:0o600});renameSync(tmp,file)};
 const ends=e=>e.until??e.at+unknownMs;
 function active(){
  const out={};
  for(const [p,e] of Object.entries(entries))if(ends(e)>now())out[p]={until:e.until};
  return out;
 }
 return {
  record(entry){
   if(!tracked.includes(entry?.provider))return;
   entries[entry.provider]={at:now(),until:Number.isSafeInteger(entry.until)?entry.until:null};save();
  },
  clear(provider){if(entries[provider]){delete entries[provider];save()}},
  active,
  // Sorted, for a plan: which subscriptions this Mac planned around.
  unavailable:()=>Object.keys(active()).sort(),
  // "Claude Code · out of tokens until 18:30", one line each, for the menu.
  lines:()=>Object.entries(active()).map(([p,e])=>names[p]+spent(p)+(e.until?'until '+clock(e.until,now()):'(reset time unknown, checking again after '+clock(entries[p].at+unknownMs,now())+')'))
 };
}
// The event HQ gets: the provider and, when known, when it resets. No other text.
export const exhaustedEvent=entry=>({provider:entry.provider,...(Number.isSafeInteger(entry.until)?{until:new Date(entry.until).toISOString()}:{})});
