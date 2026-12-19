// Offline validation of the existing V3 receipt. No provider or remote access.
import {readFileSync,rmSync,mkdtempSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {compareSales,salesPath} from './sales.mjs';
const digest='93f24fa6dbc78a90c4b1461923cacf984137bb998b5d8221cffdb9fda3b08e55';
const base='435ead7fbad1f55ff2fafc29edbdd045e5d278f9';
const folder=join(homedir(),'Threadflo-HQ-sessions/0ab9534f-815b-4fcc-ae1b-812189d6e20d/round-0');
const {repo}=JSON.parse(readFileSync(join(homedir(),'Library/Application Support/Threadflo HQ/config.json'),'utf8'));
const patch=readFileSync(join(folder,'draft.patch'));
if(createHash('sha256').update(patch).digest('hex')!==digest)throw Error('V3 patch checksum differs.');
const dir=mkdtempSync(join(tmpdir(),'hq-sales-'));
try{
 const git=(args,input)=>execFileSync('git',['-c','core.hooksPath=/dev/null','-C',repo,...args],{encoding:'utf8',input,env:{PATH:process.env.PATH,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1',GIT_NO_LAZY_FETCH:'1',GIT_ALLOW_PROTOCOL:'',GIT_INDEX_FILE:join(dir,'index')}});
 // Apply only in a temporary folder, leaving the original repo untouched.
 const before=git(['show',base+':'+salesPath]);
 const file=join(dir,salesPath);
 const {mkdirSync,writeFileSync}=await import('node:fs');
 mkdirSync(join(dir,'lib/server'),{recursive:true});
 writeFileSync(file,before);
 execFileSync('git',['-c','core.hooksPath=/dev/null','apply','--whitespace=error','-'],{cwd:dir,input:patch,env:{PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_CEILING_DIRECTORIES:dir}});
 const result=compareSales(before,readFileSync(file,'utf8'));
 console.log('V3 Sales patch '+digest.slice(0,12)+' · '+result.failed+' failed / '+result.count+' checks');
 console.log(result.detail);
 if(!result.ok)process.exitCode=1;
}finally{rmSync(dir,{recursive:true,force:true})}
