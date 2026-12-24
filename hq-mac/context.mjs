// What HQ adds to a job for the agent that plans it (docs/architecture/hq-shared-worker.md, "What HQ tells
// the planner"): background from HQ, and the founder's picture. Both are data. Pure, no side effects.
// The limits are the ones in lib/living-map/hq-job-context-view.ts and hq-picture.ts; a test holds them together.
import {createHash} from 'node:crypto';

export const contextKinds=['done','decision','question','job','research','chat'];
export const contextLimits={text:260,by:120,total:2800,items:18};
export const sawLimit=600,pictureBytes=3000000;
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
// Exactly the shape HQ makes, or null. An unknown field would be shown to nobody, so it is refused.
export function readContext(value){
 if(!plain(value)||Object.keys(value).join()!=='items'||!Array.isArray(value.items)||!value.items.length||value.items.length>contextLimits.items)return null;
 let total=0;
 for(const x of value.items){
  if(!plain(x)||Object.keys(x).join()!=='kind,date,by,text'||!contextKinds.includes(x.kind)||typeof x.date!=='string'||!/^(?:\d{4}-\d{2}-\d{2})?$/.test(x.date)||
   typeof x.by!=='string'||!x.by||x.by.length>contextLimits.by||typeof x.text!=='string'||!x.text||x.text.length>contextLimits.text||
   /[\x00-\x1f\x7f]/.test(x.by+x.text))return null;
  total+=x.text.length+x.by.length+x.date.length;
 }
 return total<=contextLimits.total?value:null;
}
// The founders' longer words behind the entries, one for each and empty where there are none. Beside the
// context, so an app from before this still accepts it.
export const detailLimits={text:640,total:4000};
export function readDetails(value,items){
 if(!Array.isArray(value)||value.length!==items||!value.some(Boolean)||!value.every(x=>typeof x==='string'&&x.length<=detailLimits.text&&!/[\x00-\x1f\x7f]/.test(x)))return null;
 return value.reduce((n,x)=>n+x.length,0)<=detailLimits.total?value:null;
}
// ---- Open pull requests, for the notes every agent of a job reads. Work on them is not in the checkout.
export const noteLimits={pulls:30,title:140,about:600,total:5000,cannotSend:700};
const common=new Set('the and for with that this from into when what which where who how why can will not are was has have been its you your make add fix new one two job plan only file code open pull request draft main build part parts each step steps'.split(' '));
const topics=text=>new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)||[]).filter(w=>!common.has(w)).map(w=>w.length>4?w.replace(/(?:ings?|ed|es|s)$/,''):w));
// rows: what GitHub answered. prose: the founder's goal. clean(text,limit): one safe line, or ''. Those the goal names come
// first, then those that share its words; the rest keep their title. Null when GitHub could not be read.
export function notePulls(rows,prose,clean){
 if(!Array.isArray(rows))return null;
 const named=new Set([...prose.matchAll(/(?:#|\bPRs?\s*#?|\bpull requests?\s*#?)(\d{1,6})\b/gi)].map(m=>m[1])),words=topics(prose);
 const share=text=>{let n=0;for(const w of topics(text))if(words.has(w))n++;return n};
 const ranked=rows.filter(p=>Number.isSafeInteger(p?.number)&&p.number>0&&p.number<1e6&&typeof p.title==='string').map(p=>{
  const body=typeof p.body==='string'?p.body.slice(0,6000):'';
  return {p,body,score:(named.has(String(p.number))?1000:0)+3*share(p.title)+share(body.slice(0,2000))};
 }).sort((a,b)=>b.score-a.score||b.p.number-a.p.number).slice(0,noteLimits.pulls);
 let room=noteLimits.total;
 const kept=ranked.map(({p,body,score},at)=>{
  const title=clean(p.title,noteLimits.title)||'Title not shown';
  room-=title.length;
  return {row:{number:String(p.number),state:p.draft===true?'draft':'open',title,about:''},body,close:score>=1000||at<6&&score>=4};
 }).filter((_,at,all)=>all.slice(0,at+1).reduce((n,x)=>n+x.row.title.length,0)<=noteLimits.total);
 for(const x of kept)if(x.close&&room>80){x.row.about=clean(x.body,Math.min(noteLimits.about,room))||'';room-=x.row.about.length}
 return kept.map(x=>x.row);
}
export function readNotes(value,context){
 if(!plain(value)||!['pulls,cannotSend','details,pulls,cannotSend'].includes(Object.keys(value).join()))return null;
 if(value.details!==undefined&&!(context&&readDetails(value.details,context.items.length)))return null;
 if(typeof value.cannotSend!=='string'||!value.cannotSend||value.cannotSend.length>noteLimits.cannotSend)return null;
 if(value.pulls===null)return value;
 if(!Array.isArray(value.pulls)||value.pulls.length>noteLimits.pulls||!value.pulls.every(p=>plain(p)&&Object.keys(p).join()==='number,state,title,about'&&/^\d{1,6}$/.test(p.number)&&['open','draft'].includes(p.state)&&
  typeof p.title==='string'&&p.title&&p.title.length<=noteLimits.title&&typeof p.about==='string'&&p.about.length<=noteLimits.about))return null;
 return value.pulls.reduce((n,p)=>n+p.title.length+p.about.length,0)<=noteLimits.total?value:null;
}
// What an agent is handed, from the approved plan. Null for a plan without notes.
export function agentNotes(plan){
 const notes=plan?.notes?readNotes(plan.notes,plan.context||null):null;
 if(!notes)return null;
 return {background:(plan.context?.items||[]).map((x,i)=>({...x,...(notes.details?.[i]?{details:notes.details[i]}:{})})),
  openPullRequests:notes.pulls??'GitHub could not be read on this Mac. Say so wherever it matters.',hqJobsCannotSend:notes.cannotSend};
}
export const pictureFile=p=>plain(p)&&Object.keys(p).join()==='file'&&typeof p.file==='string'&&/^F[A-Z0-9]{6,20}$/.test(p.file)?p.file:null;

// The bytes HQ handed over, checked again here: whole, small enough, and really a picture.
export function readPicture(reply){
 if(!plain(reply)||typeof reply.data!=='string'||reply.data.length>pictureBytes*4/3+4||!/^[A-Za-z0-9+/]+={0,2}$/.test(reply.data))return null;
 const data=Buffer.from(reply.data,'base64'),at=(k,...b)=>b.every((v,n)=>data[k+n]===v);
 if(data.length<16||data.length>pictureBytes||createHash('sha256').update(data).digest('hex')!==reply.sha256)return null;
 const type=at(0,0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a)?'png':at(0,0xff,0xd8,0xff)?'jpg':at(0,0x52,0x49,0x46,0x46)&&at(8,0x57,0x45,0x42,0x50)?'webp':'';
 return type&&type===reply.type?{type,data}:null;
}
// The planner's own sentence about the picture. Numbers and addresses that could be a customer's are taken
// out here as well, because this text goes to HQ and Slack while the picture does not.
export function readSaw(line){
 const text=line.replace(/[\x00-\x1f\x7f]/g,' ').replace(/[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[A-Za-z]{2,}/g,'[email address]').replace(/\+?\d(?:[ ().-]?\d){7,}/g,'[number]').replace(/\s+/g,' ').trim();
 return text&&text.length<=sawLimit?text:null;
}
export const contextLines=context=>context.items.map(x=>({done:'Done means',decision:'Decision',question:'Open question',job:'Earlier job',research:'Research',chat:'Saved chat'})[x.kind]+(x.date?' · '+x.date:'')+' · '+x.by+'\n'+x.text);
export const noteLines=plan=>!plan.notes?[]:[...(plan.notes.details||[]).filter(Boolean).map(x=>'More on a decision\n'+x),...(plan.notes.pulls||[]).map(p=>'Open pull request '+p.number+(p.state==='draft'?' (draft)':'')+'\n'+p.title+(p.about?'\n'+p.about:'')),plan.notes.cannotSend];
