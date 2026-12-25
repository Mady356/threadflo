// Real git repositories in temporary folders. No network, no agent.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {chmodSync,copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {appBehind,follow} from './follow.mjs';
function setup(t){
 const top=mkdtempSync(join(tmpdir(),'hq follow '));
 t.after(()=>rmSync(top,{recursive:true,force:true}));
 const env={...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'};
 const git=(dir,...args)=>execFileSync('git',['-C',dir,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid',...args],{env,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 const hq=join(top,'hq'),mac=join(top,'mac');
 mkdirSync(hq);git(hq,'init','-q','-b','main');
 const merge=(text,name='code.txt')=>{writeFileSync(join(hq,name),text);git(hq,'add','-A');git(hq,'commit','-qm',text);return git(hq,'rev-parse','HEAD')};
 mkdirSync(join(hq,'hq-mac'));writeFileSync(join(hq,'hq-mac/install.sh'),'fixture');
 const first=merge('one');
 execFileSync('git',['clone','-q',hq,mac],{env,stdio:'ignore'});
 // The founders' Macs use a branch of their own name, which may follow an old branch.
 git(mac,'checkout','-q','-b','hq-app');
 return {top,hq,mac,merge,first,git,head:()=>git(mac,'rev-parse','HEAD'),text:()=>readFileSync(join(mac,'code.txt'),'utf8'),go:commit=>follow({repo:mac,commit})};
}
test('the checkout moves forward to the version HQ names, and back for a job queued before a merge',async t=>{
 const s=setup(t),second=s.merge('two'),third=s.merge('three');
 assert.equal(await s.go(third),'');assert.equal(s.head(),third);assert.equal(s.text(),'three');
 assert.equal(await s.go(second),'');assert.equal(s.head(),second);assert.equal(s.text(),'two');
 assert.equal(await s.go(second),'');
 assert.equal(s.git(s.mac,'symbolic-ref','--short','HEAD'),'hq-app');
});
test('local work is never moved or lost: changes, commits and new files in the way',async t=>{
 const s=setup(t),second=s.merge('two');
 writeFileSync(join(s.mac,'code.txt'),'my change');
 assert.equal(await s.go(second),'checkout_changed');assert.equal(s.head(),s.first);assert.equal(s.text(),'my change');
 s.git(s.mac,'commit','-qam','only on this Mac');const mine=s.head();
 assert.equal(await s.go(second),'checkout_changed');assert.equal(s.head(),mine);
 // A file here that git does not know about, where the new version has its own.
 const o=setup(t),added=o.merge('theirs','new.txt');
 writeFileSync(join(o.mac,'new.txt'),'mine');
 assert.equal(await o.go(added),'checkout_changed');assert.equal(o.head(),o.first);assert.equal(readFileSync(join(o.mac,'new.txt'),'utf8'),'mine');
 // One that is not in the way does not matter.
 rmSync(join(o.mac,'new.txt'));writeFileSync(join(o.mac,'.DS_Store'),'x');
 assert.equal(await o.go(added),'');assert.ok(existsSync(join(o.mac,'.DS_Store')));
});
test('a development folder on a branch without the app is never moved, even when clean',async t=>{
 const s=setup(t);
 s.git(s.hq,'rm','-q','-r','hq-mac');const old=s.merge('before the app');
 mkdirSync(join(s.hq,'hq-mac'),{recursive:true});writeFileSync(join(s.hq,'hq-mac/install.sh'),'fixture');const next=s.merge('with the app');
 s.git(s.mac,'fetch','-q','origin');s.git(s.mac,'checkout','-q','-b','experiment',old);
 assert.equal(await s.go(next),'checkout_changed');assert.equal(s.head(),old);
});
test('the installer uses the checkout it sits in, not the one of an earlier installation',()=>{
 const text=readFileSync(new URL('./install.sh',import.meta.url),'utf8');
 assert.ok(text.indexOf('if [[ -n "$own" ]]; then cd "$own"; fi')<text.indexOf('repo="$(git rev-parse'));
 assert.ok(text.includes('if [[ -z "$own" && -d "$prior_repo" ]]'));
});
test('only a commit on main is followed',async t=>{
 const s=setup(t);
 s.git(s.hq,'checkout','-q','-b','side');const side=s.merge('not reviewed');s.git(s.hq,'checkout','-q','main');
 s.git(s.mac,'fetch','-q','origin','side');
 for(const commit of [side,'f'.repeat(40),'main','--hard','',undefined]){assert.equal(await s.go(commit),'baseline_not_on_main',String(commit));assert.equal(s.head(),s.first)}
});
test('a download that fails or is stopped leaves the checkout alone, and no hook runs',async t=>{
 const s=setup(t),second=s.merge('two'),hook=join(s.mac,'.git/hooks/reference-transaction');
 mkdirSync(join(s.mac,'.git/hooks'),{recursive:true});writeFileSync(hook,'#!/bin/sh\ntouch "'+join(s.top,'ran')+'"\n');chmodSync(hook,0o755);
 assert.equal(await follow({repo:s.mac,commit:second,signal:AbortSignal.abort()}),'update_failed');
 s.git(s.mac,'remote','set-url','origin',join(s.top,'gone'));
 rmSync(join(s.top,'ran'),{force:true});
 assert.equal(await s.go(second),'update_failed');assert.equal(s.head(),s.first);
 s.git(s.mac,'remote','set-url','origin',s.hq);
 rmSync(join(s.top,'ran'),{force:true});
 assert.equal(await s.go(second),'');assert.equal(existsSync(join(s.top,'ran')),false);
});
test('the app knows when it is older than the checkout',t=>{
 const s=setup(t),app=join(s.top,'app'),src=join(s.top,'src');mkdirSync(app);mkdirSync(src);
 for(const f of ['main.swift','worker.mjs']){writeFileSync(join(src,f),f);copyFileSync(join(src,f),join(app,f))}
 writeFileSync(join(src,'worker.test.mjs'),'not installed');
 assert.equal(appBehind(app,src),false);
 writeFileSync(join(src,'main.swift'),'newer');assert.equal(appBehind(app,src),true);
 rmSync(join(app,'main.swift'));assert.equal(appBehind(app,src),false);
 assert.equal(appBehind(join(s.top,'none'),src),false);
});
