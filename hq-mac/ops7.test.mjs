import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,mkdirSync,existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {assemble,migrationIssues} from './release.mjs';
import {discover,branches} from './discovery.mjs';
import {assign,buildRequest} from './operations.mjs';
import {generate,signature} from './generated.mjs';
function source(t){
 const root=mkdtempSync(join(tmpdir(),'hq-integration-')),repo=join(root,'repo');
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 mkdirSync(repo);mkdirSync(join(repo,'lib'));
 const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8'}).trim();
 git('init','-q','-b','main');
 const revision=()=>git('rev-parse','HEAD');
 const commit=(path,src)=>{writeFileSync(join(repo,path),src+'\n');git('add','.');git('-c','user.name=Test','-c','user.email=test@example.org','commit','-qm','edit');return revision()};
 const base=commit('lib/a.ts','export const a=1');
 const branch=(name,path,src)=>{git('switch','-qc',name,base);const sha=commit(path,src);git('switch','-q','main');return sha};
 const combine=(keys,id=randomUUID())=>assemble({id,repo,root,keys,base,kind:'branches',revision});
 return {root,repo,git,commit,base,branch,combine,revision};
}
test('combine two independent heads into a verified bundle without modifying the source',t=>{
 const {repo,root,git,base,branch,combine,revision}=source(t);
 const a=branch('left','lib/b.ts','export const b=2'),b=branch('right','lib/c.ts','export const c=3');
 const refs=git('show-ref');
 assert.equal(branches(repo,base).length,2);
 writeFileSync(join(repo,'lib/a.ts'),'local unsaved changes');
 const m=combine([a,b]);assert.equal(m.files,2);assert.equal(m.released,false);
 assert.equal(m.cases,0);assert.equal(m.sha256.length,64);
 assert.ok(existsSync(join(root,'candidate-'+m.id,'candidate.bundle')));
 assert.equal(git('show-ref'),refs);assert.equal(revision(),base);
 assert.equal(readFileSync(join(repo,'lib/a.ts'),'utf8'),'local unsaved changes');
});
test('conflict, syntax failure and stale base are held',t=>{
 const {branch,combine,root,commit}=source(t);
 const a=branch('one','lib/a.ts','export const a=2'),b=branch('two','lib/a.ts','export const a=3');
 const id=randomUUID();
 assert.throws(()=>combine([a,b],id),/conflict/);
 assert.equal(existsSync(join(root,'candidate-'+id,'candidate.bundle')),false);
 const invalid=branch('errors','lib/b.ts','export const a=;');assert.throws(()=>combine([invalid]),/syntax/);
 commit('lib/c.ts','export const c=4');assert.throws(()=>combine([a]),/stale/);
});
test('duplicate migration identifiers and edits to history block release candidates',t=>{
 const {repo,branch,combine}=source(t);mkdirSync(join(repo,'migrations'));
 const a=branch('a','migrations/20260101_a.sql','select 1');
 mkdirSync(join(repo,'migrations'),{recursive:true});
 const b=branch('b','migrations/20260101_b.sql','select 2');
 assert.throws(()=>combine([a,b]),/Duplicate migration/);
 assert.ok(migrationIssues([],['M\tmigrations/2025_a.sql']).length);
});
test('discovery finds dependent scopes and excludes private sources and working edits',t=>{
 const {repo,root,commit}=source(t);
 commit('lib/secrets.ts','// TODO');
 commit('lib/notes.ts','// TODO example@example.org');
 commit('lib/b.ts',"import {a} from './a'\n// TODO");
 const base=commit('lib/a.ts','export const a=1 // TODO');
 writeFileSync(join(repo,'lib/b.ts'),'ignored local edit');
 const d=discover({repo,base,root,prs:[]});
 assert.equal(d.scanned,2);assert.equal(d.edges,1);assert.equal(d.findings.length,2);
 assert.equal(d.findings.find(r=>r.path==='lib/b.ts').depends.length,1);
 assert.ok(d.findings.every(r=>r.blocked));
});
test('generated checks reject imports, mutations and no signal',()=>{
 assert.equal(signature("import {x} from './a'; export function f(a:number[]){return x(a)}"),null);
 assert.throws(()=>generate('export function f(a:number[]){a.push(1);return a.length}'));
 assert.throws(()=>generate('export function f(a:number[]){return 1}'));
});
test('approval scope rejects dependencies and routes only to available accounts',()=>{
 const stats=['codex','claude','cursor'].map(agent=>({agent,builds:0}));
 assert.throws(()=>assign(stats,['codex','cursor'],1,false));
 assert.deepEqual(assign(stats,['codex','cursor'],1,true),[{builder:'codex',reviewer:'cursor'}]);
 assert.throws(()=>buildRequest([{key:'a',depends:['b']},{key:'b',depends:[]}],'b'.repeat(40)),/dependent/);
});
