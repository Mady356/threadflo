// Cursor as an HQ builder. Cursor's CLI applies edits in print mode only with
// --force, which also lets it run commands. HQ never passes --force: Cursor runs
// in ask mode with its sandbox on, as for a review, and returns its edits as data.
// This file checks every edit against the task's allowed files and writes them
// into the throwaway clone. Nothing is written unless all of them are valid.
import {lstatSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {safePath} from './handoff.mjs';

export const editLimits={edits:200,bytes:400000};
export const editFormat='\nYou cannot edit files or run commands here. HQ applies your edits. This replaces the response format given in instructions: answer with one JSON object and nothing else, {"summary":"…","edits":[…]}. summary starts with CHANGED on its own first line, then a short factual summary, or is DISPUTE and the reason with "edits":[]. Each edit is {"path":"allowed/file","find":"exact current text that occurs once","replace":"new text"} for an existing file, or {"path":"allowed/file","content":"whole file"} for a new or fully rewritten one. Edits to one file apply in order. Use only the paths in allowedFiles.';

const bad=why=>{throw Error(why)};
const keys=o=>Object.keys(o).sort().join();
/** {summary, edits} from Cursor's answer, or an error. One surrounding code fence is allowed. */
export function readEdits(answer){
 if(typeof answer!=='string'||answer.length>editLimits.bytes*2)bad('answer too large');
 const text=answer.trim().replace(/^```(?:json)?\r?\n([\s\S]*)\r?\n```$/,'$1');
 let data;
 try{data=JSON.parse(text)}catch{bad('answer is not the edit format')}
 if(!data||typeof data!=='object'||Array.isArray(data)||keys(data)!=='edits,summary'||typeof data.summary!=='string'||!Array.isArray(data.edits)||data.edits.length>editLimits.edits)bad('answer is not the edit format');
 const summary=data.summary.trim().slice(0,3500),disputed=/^DISPUTE\b/i.test(summary);
 if(!disputed&&!/^CHANGED(?:\r?\n|$)/.test(summary))bad('answer has no CHANGED or DISPUTE');
 if(disputed!==(data.edits.length===0))bad(disputed?'a dispute came with edits':'no edits');
 for(const e of data.edits){
  const shape=e&&typeof e==='object'?keys(e):'';
  if(!['find,path,replace','content,path'].includes(shape)||!Object.values(e).every(v=>typeof v==='string')||e.find==='')bad('an edit has the wrong shape');
 }
 return {summary,edits:data.edits};
}
// The real file behind an allowed path: never through a link, never outside the clone.
function target(root,path){
 const parts=path.split('/');
 let at=root;
 for(const [i,part] of parts.entries()){
  at=join(at,part);
  const st=lstatSync(at,{throwIfNoEntry:false});
  if(!st)return {file:join(root,path),exists:false};
  if(i<parts.length-1?!st.isDirectory():!st.isFile()||st.nlink!==1)bad('a path is a link or not a file');
 }
 return {file:at,exists:true};
}
/** Applies every edit in the clone, or none. */
export function applyEdits(dest,edits,allowed){
 // A list of exact files, or for a part job (parts.mjs) a rule.
 const may=typeof allowed==='function'?allowed:Array.isArray(allowed)&&allowed.length?f=>allowed.includes(f):bad('no allowed files');
 const root=realpathSync(dest),next=new Map();
 for(const e of edits){
  if(!may(e.path))bad('an edit is outside the allowed files');
  safePath(e.path);
  if(e.path.split('/').some(p=>!p||p.startsWith('.')))bad('an edit is outside the allowed files');
  if(!next.has(e.path)){
   const {file,exists}=target(root,e.path);
   next.set(e.path,{file,text:exists?readFileSync(file,'utf8'):null});
  }
  const f=next.get(e.path);
  if(e.content!==undefined){f.text=e.content;continue}
  if(f.text===null)bad('an edit looks for text in a file that does not exist');
  const at=f.text.indexOf(e.find);
  if(at<0||f.text.indexOf(e.find,at+1)>=0)bad('text to replace was not found exactly once');
  f.text=f.text.slice(0,at)+e.replace+f.text.slice(at+e.find.length);
 }
 if([...next.values()].reduce((n,f)=>n+Buffer.byteLength(f.text),0)>editLimits.bytes)bad('edits too large');
 for(const [path,f] of next){
  mkdirSync(join(root,...path.split('/').slice(0,-1)),{recursive:true});
  writeFileSync(f.file,f.text);
 }
}
