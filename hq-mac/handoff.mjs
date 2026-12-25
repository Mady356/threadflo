import {parseBatch} from './plan.mjs';
import {parseV3} from './contract.mjs';
// V2: the first line of the founder request is the only routing input.
// CLI replies, saved reports and files never add stages.
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {join,resolve,dirname} from 'node:path';
import {existsSync,writeFileSync,readFileSync,renameSync,lstatSync,realpathSync,rmSync} from 'node:fs';
export const tag='HQ V2: ';
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const hash=/^[a-f0-9]{64}$/;
const allowed=['claude','codex','cursor','gemini'];
const secret=/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{24,}|AKIA[A-Z0-9]{16})|(?:password|api[_-]?key|secret|access[_-]?token)\s*[:=]\s*["'][^"'\n]{12,}["'])/i;
export class Stop extends Error{}
function requireThat(ok,msg){if(!ok)throw new Stop(msg)}
export function parse(brief){
 const request=brief.instructions.trim();
 requireThat(!/^HQ\s*V5\b/i.test(request),'Open Review V5 objective on your Mac. Never send an objective as a normal assignment.');
 if(!/^HQ\s*V(?:2|3|4)\b/i.test(request))return null;
 const [first,...rest]=request.split(/\r?\n/),task=rest.join('\n').trim();
 const auto=first.match(/^HQ V2: review with (codex|claude|cursor)$/);
 const prior=first.match(/^HQ V2: review draft ([0-9a-f-]+) ([0-9a-f]{64})$/);
 requireThat(uuid.test(brief.id)&&allowed.includes(brief.provider)&&typeof brief.component==='string'&&brief.component.length>0,'Invalid session or component.');
 if(/^HQ\s*V4/i.test(first)){
  requireThat(!secret.test(request)&&request.length<=2400,'Provide a scoped V4 request without credentials.');
  return parseBatch(brief,first,rest);
 }
 if(/^HQ\s*V3\b/i.test(first)){
  requireThat(!secret.test(request)&&request.length<=2400,'Provide a scoped V3 request without credentials.');
  return parseV3(brief,first,rest);
 }
 requireThat(task&&!secret.test(task),'Provide a clean, scoped request below the V2 header.');
 if(prior&&uuid.test(prior[1])&&prior[1]!==brief.id)
  return {source:prior[1],digest:prior[2],reviewer:brief.provider,task};
 requireThat(brief.provider!=='cursor','Cursor is review only. Select Codex or Claude Code to build.');
 if(first==='HQ V2: draft')return {builder:brief.provider,task};
 requireThat(auto&&auto[1]!==brief.provider,'Use a valid V2 header and two different agents.');
 return {builder:brief.provider,reviewer:auto[1],task};
}
export function gate(plan,enabled,receipts,consent){
 requireThat(consent,'Enable V2 handoffs in the Mac menu first.');
 for(const name of [plan.builder,plan.reviewer,plan.backup].filter(Boolean)){
  requireThat(enabled.includes(name),'Enable '+name+' on this Mac.');
  requireThat(receipts[name]?.status==='Passed','Verify '+name+' on this Mac first.');
 }
}
function digest(bytes){return createHash('sha256').update(bytes).digest('hex')}
export function fingerprint(m){return digest(JSON.stringify(m))}
function localFile(file,max){
 const st=lstatSync(file);
 requireThat(st.isFile()&&st.nlink===1&&st.size<=max,'Unsafe or oversized artifact.');
 return readFileSync(file);
}
export function write(file,data){
 const tmp=file+'.'+randomUUID();
 writeFileSync(tmp,JSON.stringify(data,null,2),{flag:'wx',mode:0o600});renameSync(tmp,file);
}
const maxBytes=2*1024*1024;
function git(dir,args,extra={}){
 return execFileSync('git',['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-c','core.autocrlf=false','-C',dir,...args],{
  env:{HOME:process.env.HOME,PATH:process.env.PATH,LANG:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0',...extra},
  maxBuffer:4*1024*1024,timeout:60000,stdio:['ignore','pipe','pipe'],encoding:'utf8'});
}
export function clone(repo,dest,base){
 requireThat(!existsSync(dest),'The target folder already exists.');
 git(repo,['clone','--quiet','--no-local','--depth=1','--',repo,dest]);
 git(dest,['remote','remove','origin']);
 cleanBase(dest,base);
}
function cleanBase(dest,base){
 requireThat(lstatSync(dest).isDirectory()&&lstatSync(join(dest,'.git')).isDirectory()&&
 git(dest,['rev-parse','HEAD']).trim()===base&&git(dest,['remote']).trim()==='','Checkout no longer matches the pinned commit.');
}
export const sensitive=value=>secret.test(value);
export function safePath(name){
 requireThat(name&&name.length<512&&!/[\x00-\x1f\\]/.test(name)&&!name.startsWith('/')&&
 !name.split('/').some(p=>/^(?:\.{1,2}|\.git|\.gitattributes|\.gitmodules|\.gitconfig|\.env(?:\..*)?|\.ssh|\.npmrc|\.netrc|\.cursor|\.claude|\.codex|\.gemini|\.grok|\.vscode|\.mcp\.json|agents\.md|claude\.md|gemini\.md|credentials.*|secrets?\..*|id_rsa|.*\.(?:pem|p12|pfx|key|dump|sqlite|db|csv))$/i.test(p)),
 'Sensitive file or agent configuration in changes. Inspect the draft locally.');
}
function names(text){
 const paths=text.split('\0').filter(Boolean);
 requireThat(paths.length&&paths.length<=100,'An empty patch or more than 100 changed paths cannot be handed off.');
 paths.forEach(safePath);return paths;
}
function tree(repo){return git(repo,['write-tree']).trim()}
function replay(dest,file,m){
 cleanBase(dest,m.base);
 const patch=localFile(file,maxBytes);
 requireThat(hash.test(m.sha256)&&digest(patch)===m.sha256,'Patch checksum mismatch.');
 git(dest,['apply','--check','--index','--whitespace=error',file]);
 git(dest,['apply','--index','--whitespace=error',file]);
 const files=names(git(dest,['diff','--cached','--no-renames','--name-only','-z',m.base]));
 requireThat(tree(dest)===m.tree&&JSON.stringify(files)===JSON.stringify(m.files),'Reconstructed files differ from the saved draft.');
 git(dest,['diff','--cached','--check',m.base]);
 assertUnchanged(dest,m);
}
export function assertUnchanged(dest,m){
 cleanBase(dest,m.base);
 requireThat(tree(dest)===m.tree,'Reviewer changed the staged snapshot.');
 requireThat(!git(dest,['diff','--name-only','-z'])&&!git(dest,['ls-files','--others','-z']),'Reviewer changed files. Inspect locally.');
}
export function capture({folder,repo,base,brief,plan,report,tests,version}){
 const work=join(folder,'work'),audit=join(folder,'audit'),patchFile=join(folder,'draft.patch');
 requireThat(lstatSync(work).isDirectory()&&lstatSync(work+'/.git').isDirectory(),'Invalid build checkout.');
 requireThat(!secret.test(report),'Sensitive text in the build report. Inspect locally.');
 // Read the builder's files using a separate trusted index and Git config.
 // Never run hooks or copy .git, untracked ignored artifacts, or remotes.
 clone(repo,audit,base);
 try{
  const env={GIT_WORK_TREE:work};
  const candidates=names(git(audit,['ls-files','--modified','--others','--exclude-standard','-z'],env));
  if(plan.v3)requireThat(candidates.every(n=>plan.files.includes(n)),'Builder exceeded the allowed files. Inspect locally.');
  let size=0;
  for(const name of candidates){
   const f=join(work,name);
   let st;
   try{st=lstatSync(f)}catch(e){if(e.code==='ENOENT')continue;throw e}
   size+=st.size;
   requireThat(st.isFile()&&st.nlink===1&&realpathSync(f)===join(realpathSync(work),name)&&size<=8*1024*1024,'Unsupported file, link or oversized draft.');
  }
  git(audit,['add','-A','--','.'],env);
  const files=names(git(audit,['diff','--cached','--no-renames','--name-only','-z',base]));
  requireThat(files.every(n=>candidates.includes(n)),'Unexpected path in staged changes.');
  const patch=git(audit,['diff','--cached','--full-index','--no-ext-diff','--no-textconv','--no-renames','--no-color',base]);
  requireThat(!/^(Binary files |GIT binary patch|(?:new file mode|deleted file mode|old mode|new mode) (?:120000|160000))/m.test(patch)&&
    !patch.includes('\ufffd')&&!secret.test(patch)&&Buffer.byteLength(patch)<=maxBytes,'Binary, sensitive or oversized patch. Inspect locally.');
  git(audit,['diff','--cached','--check',base]);
  const m={schema:2,id:brief.id,component:brief.component,base,tree:tree(audit),sha256:digest(patch),files,
    builder:plan.builder,version,requested:plan.task,summary:report.slice(0,3200),tests,created:new Date().toISOString()};
  writeFileSync(patchFile,patch,{flag:'wx',mode:0o400});
  // Reconstruct from the patch before accepting it as a usable dependency.
  git(audit,['reset','--mixed',base]);
  replay(audit,patchFile,m);
  write(join(folder,'draft.json'),m);
  return m;
 }finally{rmSync(audit,{recursive:true,force:true})}
}
export function loadDraft(root,id,sha,component,base){
 requireThat(uuid.test(id)&&hash.test(sha),'Invalid handoff reference.');
 const path=resolve(root,id);
 requireThat(lstatSync(path).isDirectory(),'Invalid draft location.');
 const m=JSON.parse(localFile(join(path,'draft.json'),65536));
 requireThat(m.schema===2&&m.id===id&&fingerprint(m)===sha&&m.component===component&&m.base===base&&
  ['codex','claude','gemini','cursor','local','cloud'].includes(m.builder)&&Array.isArray(m.files),'Wrong component, patch or starting commit.');
 requireThat(digest(localFile(join(path,'draft.patch'),maxBytes))===m.sha256,'Patch checksum mismatch.');
 return m;
}
export function placeDiff(root,dest,m,dir=join(root,m.id)){
 const name='HQ-review-'+randomUUID()+'.patch';
 const bytes=localFile(join(dir,'draft.patch'),maxBytes);
 requireThat(digest(bytes)===m.sha256,'Patch changed before review.');
 writeFileSync(join(dest,name),bytes,{flag:'wx',mode:0o400});
 return name;
}
export function prepareReview(root,dest,repo,m,dir=join(root,m.id)){
 clone(repo,dest,m.base);
 replay(dest,join(dir,'draft.patch'),m);
}
export function reference(m){return 'HQ V2: review draft '+m.id+' '+fingerprint(m)}
export function summary(m,review){
 const lines=['V2 · '+m.builder+' '+m.version+' · '+m.files.length+' changed file(s)', 'Base '+m.base,'Tree '+m.tree,
 'Patch SHA-256 '+m.sha256,'Replayed cleanly. '+m.tests,'Draft: '+m.summary.slice(0,1400)];
 if(review){
  requireThat(!secret.test(review.report),'Sensitive text in review. Inspect locally.');
  lines.push('Independent review · '+review.provider+' '+review.version,review.report.slice(0,1800));
 }
 lines.push('Founder review required. No merge or release.','~/Threadflo-HQ-sessions/'+m.id+'/draft.patch',reference(m));
 return lines.join('\n');
}

// The reviewed drafts together in a new clone that stays, for the repository tests of a loop (suites.mjs).
// The clone is thrown away after them: nothing is ever read back from it.
export function placeSet(repo,dest,base,items){
 clone(repo,dest,base);
 for(const {dir,m} of items){
  const patch=localFile(join(dir,'draft.patch'),maxBytes);
  requireThat(m.base===base&&digest(patch)===m.sha256,'Combined replay checksum mismatch.');
  const path=join(dirname(dest),'verified-'+randomUUID()+'.patch');
  try{
   writeFileSync(path,patch,{flag:'wx',mode:0o400});
   git(dest,['apply','--index','--whitespace=error',path]);
  }finally{rmSync(path,{force:true})}
 }
 return tree(dest);
}
// Reconstruct the exact reviewed bytes in a throwaway checkout. Never apply
// patches to the original repo, run project scripts or keep the temporary tree.
export function replaySet(repo,folder,base,items,inspect){
 const dest=join(folder,'replay-'+randomUUID());
 requireThat(items.length>0&&items.length<=4,'Invalid replay set.');
 try{
  clone(repo,dest,base);
  for(const {dir,m} of items){
   const patch=localFile(join(dir,'draft.patch'),maxBytes);
   requireThat(m.base===base&&digest(patch)===m.sha256,'Combined replay checksum mismatch.');
   const path=join(folder,'verified-'+randomUUID()+'.patch');
   try{
    writeFileSync(path,patch,{flag:'wx',mode:0o400});
    git(dest,['apply','--index','--whitespace=error',path]);
   }finally{rmSync(path,{force:true})}
  }
  const paths=names(git(dest,['diff','--cached','--no-renames','--name-only','-z',base])).sort();
  requireThat(JSON.stringify(paths)===JSON.stringify(items.flatMap(x=>x.m.files).sort()),'Combined file set differs from reviewed drafts.');
  git(dest,['diff','--cached','--check',base]);
  const m={base,tree:tree(dest)};
  assertUnchanged(dest,m);
  const result=inspect(dest,m.tree);
  assertUnchanged(dest,m);
  return result;
 }finally{rmSync(dest,{recursive:true,force:true})}
}
