import {mkdirSync,existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {homedir,userInfo} from 'node:os';
import {join,dirname} from 'node:path';
import {profile,profileSafe,loginIssue,environment} from './profile.mjs';
function stop(msg){console.error(msg);process.exit(1)}
const home=homedir(),cwd=join(home,'Threadflo-HQ-sessions');
if(!existsSync(cwd))stop('Install HQ V2 on this Mac first.');
if(!existsSync(profile))mkdirSync(profile,{mode:0o700});
if(!profileSafe())stop('Expected a private, user-owned HQ profile directory. No sign-in attempted.');
const env=environment('claude',{HOME:home,USER:userInfo().username,PATH:[dirname(process.execPath),...process.env.PATH.split(':').filter(d=>d.startsWith('/'))].join(':'),LANG:'en_US.UTF-8',TMPDIR:process.env.TMPDIR||'/tmp'});
function status(){
 const r=spawnSync('claude',['auth','status'],{cwd,env,encoding:'utf8',timeout:15000,stdio:['ignore','pipe','pipe']});
 if(r.error||![0,1].includes(r.status))stop('Claude Code status failed. Check claude --version.');
 const error=loginIssue(r.stdout);
 if(error.startsWith('Cannot confirm')||error.includes('unreadable')) stop(error);
 if(!error&&r.status!==0)stop('Claude status could not be confirmed.');
 return error;
}
if(status()){
 console.log('Sign in through Claude Code using the subscription account you use in Claude Desktop. Skip Console or API billing.');
 const r=spawnSync('claude',['auth','login'],{cwd,env:{...env,TERM:process.env.TERM||'xterm-256color'},stdio:'inherit'});
 if(r.status!==0)stop('Sign-in stopped. HQ was not upgraded.');
 const issue=status();
 if(issue)stop(issue);
}
console.log('Confirmed claude.ai / firstParty in the separate HQ profile. No model task submitted.');
