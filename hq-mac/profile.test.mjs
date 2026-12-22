import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFileSync,readFileSync,mkdirSync,rmSync,mkdtempSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {loginIssue,profile} from './profile.mjs';
const good={loggedIn:true,authMethod:'claude.ai',apiProvider:'firstParty',configDirectory:profile};
test('only direct login on the private profile passes',()=>{
 assert.equal(loginIssue(JSON.stringify(good)),'');
 for(const delta of [{loggedIn:false},{apiProvider:'bedrock'},{authMethod:'api_key'},{authMethod:'api_key_helper'},{authMethod:'oauth_token'},{configDirectory:'/other'},{configDirectory:undefined},{apiProvider:undefined}]){
  assert.ok(loginIssue(JSON.stringify({...good,...delta})));
 }
 assert.ok(loginIssue('not json'));
});
for(const mode of ['new','existing','wrong','cancel','api']){
 test('simulated Claude login · '+mode,t=>{
  if(existsSync(join(process.execPath,'..','claude')))return t.skip('Claude installed beside Node. Keep the fixture isolated.');
  const home=mkdtempSync(join(tmpdir(),'hq profile '));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  mkdirSync(join(home,'Threadflo-HQ-sessions'));
  mkdirSync(join(home,'.claude'));
  const old=join(home,'.claude/settings.json');
  writeFileSync(old,'unchanged');
  const fake=join(home,'claude');
  writeFileSync(fake,'#!'+process.execPath+'\n'+
   '('+function(mode){
    const fs=require('fs'),e=process.env,d=e.CLAUDE_CONFIG_DIR;
    if(d!==e.HOME+'/.claude-threadflo-hq'||e.ANTHROPIC_API_KEY||e.CLAUDE_CODE_USE_BEDROCK)process.exit(11);
    if(process.argv.slice(2).join(' ')==='auth login'){
     fs.writeFileSync(d+'/login','1');
     process.exit(mode==='cancel'?3:0);
    }
    if(process.argv.slice(2).join(' ')!=='auth status')process.exit(12);
    const loggedIn=mode==='existing'||fs.existsSync(d+'/login');
    console.log(JSON.stringify({loggedIn,configDirectory:mode==='wrong'?e.HOME+'/.claude':d,authMethod:mode==='api'?'api_key':'claude.ai',apiProvider:'firstParty',email:'NEVER_DISPLAY'}));
    process.exitCode=loggedIn?0:1;
   }.toString()+')('+JSON.stringify(mode)+')',{mode:0o700});
  const r=spawnSync(process.execPath,[fileURLToPath(new URL('./sign-in.mjs',import.meta.url))],{env:{HOME:home,PATH:home,ANTHROPIC_API_KEY:'test',CLAUDE_CODE_USE_BEDROCK:'1'},encoding:'utf8'});
  assert.equal(r.status===0,['new','existing'].includes(mode),r.stderr);
  assert.equal(existsSync(join(home,'.claude-threadflo-hq/login')),!['existing','wrong'].includes(mode));
  assert.equal(readFileSync(old,'utf8'),'unchanged');
  assert.doesNotMatch(r.stdout+r.stderr,/NEVER_DISPLAY/);
 });
}
