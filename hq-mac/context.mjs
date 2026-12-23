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
