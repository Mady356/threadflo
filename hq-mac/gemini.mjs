// Gemini CLI as an HQ agent: its private settings, tool policy, environment and
// argv, in one place and with no side effects on import. Written against
// @google/gemini-cli 0.74.1 (its --help, bundled docs and source). Only fixed
// text from this file becomes a flag. Requests reach the CLI as a file in the
// throwaway clone, as for Cursor, so they never appear in the process list.
import {join} from 'node:path';
import {homedir} from 'node:os';
import {lstatSync,mkdirSync,writeFileSync,renameSync,readdirSync} from 'node:fs';
import {randomUUID} from 'node:crypto';

// GEMINI_CLI_HOME moves everything Gemini keeps under ~/.gemini (settings,
// policies, extensions, memory, history, trusted folders) to this folder, like
// ~/.claude-threadflo-hq for Claude Code. The app never reads or copies a
// Google credential. On macOS Gemini keeps its "Sign in with Google" token in
// the login keychain, which is the same for every GEMINI_CLI_HOME, so an
// existing sign-in keeps working. Where Gemini falls back to an encrypted file
// instead, that file is inside this folder and needs one sign-in here.
export const geminiHome=join(homedir(),'.gemini-threadflo-hq');
// Every flag the app passes. --help must list all of them, or the CLI is too old.
export const geminiFlags=['--prompt','--output-format','--approval-mode','--sandbox','--extensions','--admin-policy'];
// macOS Seatbelt profile. The whole CLI runs inside it, including its own calls
// to Google, so no built-in profile can block the network without blocking the
// model: the "-proxied" ones allow only a local proxy on port 8877. This is the
// only built-in profile that lets the CLI reach the keychain for the Google
// sign-in; it confines writes to the clone, temporary and cache folders and
// denies reading Gemini credential files. Network tools are removed below.
export const seatbelt='permissive-open';
// An administrator's own policies switch off supplemental admin policies.
export const systemPolicies='/Library/Application Support/GeminiCli/policies';
const readTools=['read_file','list_directory','glob','grep_search'];
const editTools=['replace','write_file'];
// build: read and edit inside the clone. read: review and planning. check: the
// synthetic sign-in check, no tools at all.
export const roles={
 build:{tools:[...readTools,...editTools],mode:'auto_edit'},
 read:{tools:readTools,mode:'default'},
 check:{tools:[],mode:'default'}
};
const role=name=>{if(!Object.hasOwn(roles,name))throw Error('Unknown Gemini role');return roles[name]};
export const settingsPath=name=>(role(name),join(geminiHome,'hq-'+name+'.json'));
export const policyPath=name=>(role(name),join(geminiHome,'hq-'+name+'.toml'));

// Loaded as the "system" settings file, which overrides the user and project
// files. tools.core is the allowlist of built-in tools; nothing else registers.
export function settings(name){
 const r=role(name);
 return {
  general:{enableAutoUpdate:false,enableAutoUpdateNotification:false,checkpointing:{enabled:false},plan:{enabled:false}},
  privacy:{usageStatisticsEnabled:false},
  telemetry:{enabled:false,logPrompts:false},
  ide:{enabled:false},
  security:{auth:{selectedType:'oauth-personal',enforcedType:'oauth-personal'},disableYoloMode:true,disableAlwaysAllow:true,
   enablePermanentToolApproval:false,blockGitExtensions:true,folderTrust:{enabled:true},environmentVariableRedaction:{enabled:true}},
  admin:{secureModeEnabled:true,extensions:{enabled:false},mcp:{enabled:false},skills:{enabled:false}},
  mcpServers:{},
  skills:{enabled:false},
  hooksConfig:{enabled:false},
  experimental:{enableAgents:false,autoMemory:false,extensionManagement:false},
  useWriteTodos:false,
  advanced:{ignoreLocalEnv:true},
  tools:{core:[...r.tools],sandbox:'sandbox-exec'},
  model:{maxSessionTurns:200}
 };
}
// Admin tier, passed with --admin-policy: every tool is denied, then the file
// tools of this role are allowed. Edits are allowed only in auto_edit mode, where
// Gemini's own allowed-path check still keeps them inside the workspace.
export function policy(name){
 const r=role(name),reads=r.tools.filter(t=>readTools.includes(t)),edits=r.tools.filter(t=>editTools.includes(t));
 const list=a=>'['+a.map(t=>JSON.stringify(t)).join(', ')+']';
 return ['# Threadflo HQ · '+name+'. Rewritten by the HQ app before every Gemini start.',
  '[[rule]]','toolName = "*"','decision = "deny"','priority = 100','denyMessage = "Threadflo HQ allows only file tools inside this checkout."',
  ...(reads.length?['','[[rule]]','toolName = '+list(reads),'decision = "allow"','priority = 200']:[]),
  ...(edits.length?['','[[rule]]','toolName = '+list(edits),'decision = "allow"','priority = 200','modes = ["autoEdit"]']:[]),''].join('\n');
}
function place(file,text){
 const tmp=file+'.'+randomUUID();
 writeFileSync(tmp,text,{flag:'wx',mode:0o600});renameSync(tmp,file);
}
export function geminiSafe(){
 try{
  const s=lstatSync(geminiHome);
  return s.isDirectory()&&s.uid===process.getuid()&&!(s.mode&0o077);
 }catch{return false}
}
// Creates the private folder if needed and rewrites both files for this role.
export function prepareGemini(name){
 role(name);
 try{mkdirSync(geminiHome,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
 if(!geminiSafe())throw Error('Unsafe Gemini HQ folder');
 place(settingsPath(name),JSON.stringify(settings(name),null,2));
 place(policyPath(name),policy(name));
 return {settings:settingsPath(name),policy:policyPath(name)};
}
export function systemPolicyPresent(dir=systemPolicies){
 try{return readdirSync(dir).some(f=>f.endsWith('.toml'))}catch{return false}
}
// Only the allowlisted variables reach the CLI (no GEMINI_API_KEY or Google
// Cloud variables, so an API key cannot replace the Google sign-in).
export function geminiEnv(clean,name){
 role(name);
 return {...clean,GEMINI_CLI_HOME:geminiHome,GEMINI_CLI_SYSTEM_SETTINGS_PATH:settingsPath(name),GEMINI_SANDBOX:'sandbox-exec',
  SEATBELT_PROFILE:seatbelt,GEMINI_CLI_TRUST_WORKSPACE:'true',GEMINI_TELEMETRY_ENABLED:'false',NO_BROWSER:'true',NO_COLOR:'1'};
}
export function geminiArgs(name,instruction){
 const r=role(name);
 if(typeof instruction!=='string'||!/^[\x20-\x7e]{1,300}$/.test(instruction))throw Error('Invalid Gemini instruction');
 return ['--prompt',instruction,'--output-format','json','--approval-mode',r.mode,'--sandbox','--extensions','none','--admin-policy',policyPath(name)];
}
// The fixed instruction for a request saved in the clone. name is generated here.
export function requestName(){return 'HQ-request-'+randomUUID().replaceAll('-','').slice(0,20)+'.txt'}
export const requestInstruction=name=>'Read '+name+' in this workspace and complete the scoped request in it. Use only the file tools. No commands, web access or external actions.';
export const checkInstruction='Answer the synthetic check above in one line.';
// --output-format json prints one object: {session_id, response, stats, error, warnings}.
export function geminiResult(raw){
 const text=String(raw).replace(/\x1b\[[0-9;]*m/g,'').trim();
 let data;
 try{data=JSON.parse(text)}catch{
  const start=text.search(/^\{/m);
  if(start<0)return {error:'Invalid response format'};
  try{data=JSON.parse(text.slice(start))}catch{return {error:'Invalid response format'}}
 }
 if(!data||typeof data!=='object'||data.error)return {error:'CLI failed',detail:String(data?.error?.message||'')};
 if(typeof data.response!=='string')return {error:'Invalid response format'};
 const usage={};
 const models=Object.values(data.stats?.models||{});
 const sum=k=>models.reduce((n,m)=>n+(Number.isSafeInteger(m?.tokens?.[k])?m.tokens[k]:NaN),0);
 if(models.length&&Number.isSafeInteger(sum('prompt'))&&Number.isSafeInteger(sum('candidates'))){usage.input=sum('prompt');usage.output=sum('candidates')}
 return {text:data.response,usage};
}
