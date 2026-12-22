// An open model in the cloud as an HQ builder: a free tier, called from this Mac
// through the Codex CLI so it keeps Codex's sandbox (workspace-write or read-only,
// no network for the commands it runs, ephemeral, the user's config ignored).
// Same rules as the local model (local.mjs): it builds simple tasks only, never
// plans, never reviews, and a subscription agent reviews everything it writes.
// Pure helpers, no side effects on import.
//
// Written against @openai/codex 0.179.0 (`codex exec --help` and the binary's own
// strings, inspected 20 December 2026):
// - A provider is defined with `-c model_provider="<id>"` and
//   `-c model_providers.<id>.{name,base_url,env_key,wire_api}`. `-c` values are
//   "session flags", a config layer of their own: `--ignore-user-config` only skips
//   `$CODEX_HOME/config.toml`, so the overrides still apply.
// - `env_key` names the environment variable Codex reads the API key from. The key
//   is never in argv or a file ("Missing environment variable: `<name>`" otherwise).
// - `wire_api = "chat"` is no longer supported: Codex speaks only the OpenAI
//   Responses API (`<base_url>/responses`, streamed).
// - Codex refuses a definition that reuses a built-in provider id ("model_providers
//   contains reserved built-in provider IDs"), so the ids here are the app's own.
// - Codex's --sandbox applies to the commands the model asks for, not to Codex's own
//   request to the model. `shell_environment_policy.inherit="core"` keeps the key's
//   variable out of those commands' environment.
//
// Which services can work:
// - OpenRouter serves the Responses API at https://openrouter.ai/api/v1/responses
//   (its own Codex guide uses this base URL with wire_api "responses"; a plain
//   env_key works, and Codex then warns "Unknown model … fallback metadata").
// - Cloudflare Workers AI cannot be used through Codex today. Its OpenAI-compatible
//   Responses endpoint serves only @cf/openai/gpt-oss-120b and gpt-oss-20b and only
//   without streaming; every other model, including the Qwen coder models, is
//   chat-completions only, which Codex no longer speaks. It is listed here as not
//   usable, so choosing it is refused with that reason. Nothing is ever sent to it.
import {sensitive,maxSimpleFiles} from './difficulty.mjs';

const cloudflareAccount=/^[0-9a-f]{32}$/;
export const validAccount=value=>typeof value==='string'&&cloudflareAccount.test(value);
// The base URL host is fixed here per service. Never from HQ, a setting or free text.
export const backends={
 openrouter:{name:'OpenRouter',id:'hqopenrouter',host:'openrouter.ai',base:()=>'https://openrouter.ai/api/v1',envKey:'OPENROUTER_API_KEY',
  defaultModel:'qwen/qwen3-coder:free',model:/^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/,usable:true},
 cloudflare:{name:'Cloudflare',id:'hqcloudflare',host:'api.cloudflare.com',
  base:account=>{if(!validAccount(account))throw Error('Invalid Cloudflare account id');return 'https://api.cloudflare.com/client/v4/accounts/'+account+'/ai/v1'},
  envKey:'CLOUDFLARE_API_TOKEN',defaultModel:'@cf/qwen/qwen2.5-coder-32b-instruct',model:/^@cf\/[a-z0-9._-]+\/[a-z0-9._-]+$/,usable:false,
  why:'Cloudflare Workers AI cannot be used yet: the Codex CLI speaks only the Responses API, and Cloudflare serves these models over chat completions only.'}
};
export const backendNames=Object.keys(backends);
export const usableBackends=backendNames.filter(b=>backends[b].usable);
export const defaultCloudModel=backends.openrouter.defaultModel;
// A model id of that service, such as qwen/qwen3-coder:free. Never a flag, a path or a URL.
export const validCloudModel=(backend,value)=>Object.hasOwn(backends,backend)&&typeof value==='string'&&value.length<=96&&
 backends[backend].model.test(value)&&!value.includes('..')&&!value.includes('//');
// What Swift hands over for one start: printable, no spaces. Anything else counts as no key.
export const validKey=value=>typeof value==='string'&&/^[\x21-\x7e]{16,512}$/.test(value);
// The child's environment for one start: the key under the name `env_key` gives, nowhere else.
export function cloudEnv(clean,backend,key){
 if(!backends[backend]?.usable||!validKey(key))throw Error('No cloud model key');
 return {...clean,[backends[backend].envKey]:key};
}

// Every flag the app passes on the cloud path. `codex exec --help` must list all of them.
export const cloudFlags=['--config','--ignore-user-config','--ephemeral','--sandbox','--disable','--json','--skip-git-repo-check','-m'];
const quoted=text=>JSON.stringify(text);
function common(backend,model,account){
 const b=backends[backend];
 if(!b)throw Error('Unknown cloud service');
 if(!b.usable)throw Error(b.why);
 if(!validCloudModel(backend,model))throw Error('Invalid cloud model');
 const at='model_providers.'+b.id+'.';
 return ['--ignore-user-config','--disable','hooks','--ephemeral',
  '-c','model_provider='+quoted(b.id),'-c',at+'name='+quoted(b.name),'-c',at+'base_url='+quoted(b.base(account)),
  '-c',at+'env_key='+quoted(b.envKey),'-c',at+'wire_api="responses"',
  // The commands the model runs get HOME, PATH and the like, never the key's variable.
  '-c','shell_environment_policy.inherit="core"','-c','shell_environment_policy.ignore_default_excludes=false',
  '-m',model];
}
// build: edits the throwaway clone, its commands get no network. check: Verify,
// read only, in an empty temporary folder. No review or planning role exists.
export function cloudArgs(role,{backend,model,account,result}){
 if(typeof result!=='string'||!result.startsWith('/'))throw Error('Invalid result path');
 if(role==='build')return ['exec',...common(backend,model,account),'--sandbox','workspace-write','-c','sandbox_workspace_write.network_access=false','--json','-o',result,'-'];
 if(role==='check')return ['exec','--skip-git-repo-check',...common(backend,model,account),'--sandbox','read-only','-o',result,'-'];
 throw Error('The open model only builds');
}
// Defence in depth: difficulty() already forces these to hard, and a hard task
// never goes to an open model. Checked again wherever a task is given to the cloud.
export const cloudSafe=(level,files)=>level==='simple'&&Array.isArray(files)&&files.length>0&&files.length<=maxSimpleFiles&&!files.some(sensitive);
// Said in the Mac dialog and on the HQ job page, so a founder sees where code goes.
export const sentTo=open=>'Simple tasks are sent to '+(backends[open?.backend]?.name||'a cloud service')+' ('+(open?.model||'model not named')+'). Free tiers may log prompts.';
// "0.179.0 · OpenRouter · qwen/qwen3-coder:free": what a Verify Cloud record names.
export const cloudLabel=(backend,model)=>(backends[backend]?.name||backend)+' · '+model;
