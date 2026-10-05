import {readFileSync,statSync,mkdirSync,openSync,writeFileSync,closeSync,unlinkSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn,execFileSync} from 'node:child_process';
import {createClient} from '@supabase/supabase-js';
import {databaseKeyBindingProblems,PRODUCTION_SUPABASE_REF} from '../lib/server/environment';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const mode=process.argv[2]||'--check';
const settings=resolve(root,'.env.worker-production.local');
const lockPath=resolve(root,'.data/mac-photo-worker.lock');

async function main(){
 if(!['--check','--once','--run'].includes(mode))throw Error('Use --check, --once or --run.');
 if(process.platform!=='darwin')throw Error('This launcher is for macOS only.');
 // Never inherit staging DB overrides, provider keys or local test credentials.
 const env:NodeJS.ProcessEnv={NODE_ENV:'production',PATH:process.env.PATH,HOME:process.env.HOME,TMPDIR:process.env.TMPDIR};
 let values:Record<string,string|undefined>={};
 try{
   if((statSync(settings).mode&0o077)!==0)throw Error('Worker settings must be private: chmod 600 .env.worker-production.local');
   values=parseEnv(readFileSync(settings,'utf8'));
 }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 for(const key of ['NEXT_PUBLIC_SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY'])env[key]=values[key]||'';
 Object.assign(env,{
   NODE_ENV:'production',SATVASEEKR_APP_ENV:'production',NEXT_PUBLIC_SATVASEEKR_APP_ENV:'production',
   NEXT_PUBLIC_OPERATIONAL_BACKEND:'supabase',NEXT_PUBLIC_SUPABASE_URL:`https://${PRODUCTION_SUPABASE_REF}.supabase.co`,
   THREADFLO_EXPECTED_SUPABASE_REF:PRODUCTION_SUPABASE_REF,THREADFLO_WORKER_KIND:'garment',
   THREADFLO_VISION_DEVICE:'mps',THREADFLO_VISION_PYTHON:resolve(root,'.venv-vision/bin/python'),
   THREADFLO_GARMENT_LEASE_SECONDS:'60',THREADFLO_GARMENT_HEARTBEAT_MS:'10000',
   HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',PYTHONDONTWRITEBYTECODE:'1',OPENAI_API_KEY:'',
 });
 console.log('Checking local models and Apple GPU. No production job has been started.');
 const capability=JSON.parse(execFileSync(env.THREADFLO_VISION_PYTHON!,['scripts/garment-readiness.py'],{cwd:root,env,timeout:60000,encoding:'utf8'}));
 const models=capability.models;
 if(capability.device!=='mps'||!models?.sam?.checkpointVerified||!models?.dino?.checkpointVerified||!models?.dino?.sourceVerified||!models?.semantic?.manifestVerified||!models?.semantic?.filesPresent)
   throw Error('Local GPU/model readiness failed. No jobs started.');
 console.log('Apple GPU and SAM/DINO/semantic model files verified.');
 if(!env.NEXT_PUBLIC_SUPABASE_ANON_KEY||!env.SUPABASE_SERVICE_ROLE_KEY){
   console.log('BLOCKED: fill the two production keys in .env.worker-production.local. Do not paste them into chat.');
   process.exitCode=2;return;
 }
 const problems=databaseKeyBindingProblems({declaredEnv:'production',nodeEnv:'production',url:env.NEXT_PUBLIC_SUPABASE_URL,anonKey:env.NEXT_PUBLIC_SUPABASE_ANON_KEY,serviceKey:env.SUPABASE_SERVICE_ROLE_KEY,operationalBackend:'supabase',requireServiceKey:true});
 if(problems.length)throw Error(problems[0]);
 const db=createClient(env.NEXT_PUBLIC_SUPABASE_URL!,env.SUPABASE_SERVICE_ROLE_KEY!,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>fetch(input,{...init,signal:AbortSignal.timeout(15000)})}});
 const [schema,heartbeat]=await Promise.all([db.rpc('product_capture_readiness'),db.from('product_worker_heartbeats').select('last_seen').order('last_seen',{ascending:false}).limit(1)]);
 if(schema.error||heartbeat.error||!schema.data?.schema||!Object.values(schema.data.schema).every(value=>value===true))
   throw Error('Production credentials or worker schema check failed. No jobs started.');
 console.log('Production database and worker schema verified.');
 if(mode==='--check'){console.log('Ready. --once processes at most one job; --run stays open until Ctrl+C.');return;}
 if(heartbeat.data?.[0]&&Date.now()-Date.parse(heartbeat.data[0].last_seen)<90000)
   throw Error('A production worker has a recent heartbeat. Refusing to start a second worker.');
 mkdirSync(dirname(lockPath),{recursive:true,mode:0o700});
 let lock:number;
 try{lock=openSync(lockPath,'wx',0o600);}catch{throw Error('Local worker lock exists. Check the other worker terminal before removing a stale lock.');}
 writeFileSync(lock,String(process.pid));closeSync(lock);
 let child:ReturnType<typeof spawn>|undefined,sleeper:ReturnType<typeof spawn>|undefined;
 let stopping=false;
 const stop=()=>{if(stopping)return;stopping=true;console.log('Stopping after the active job finishes. Keep this terminal open.');child?.kill('SIGTERM');};
 process.on('SIGINT',stop);process.on('SIGTERM',stop);
 try{
   console.log(mode==='--once'?'Starting ONE production photo-analysis job.':'Worker running. Keep this terminal open and the Mac plugged in; Ctrl+C stops safely.');
   child=spawn(process.execPath,['--import','tsx','scripts/garment-worker.ts',...(mode==='--once'?['--once']:[])],{cwd:root,env,stdio:'inherit'});
   if(child.pid){sleeper=spawn('/usr/bin/caffeinate',['-i','-w',String(child.pid)],{stdio:'ignore'});sleeper.on('error',()=>console.warn('Sleep prevention unavailable. Keep the Mac awake manually.'));}
   await new Promise<void>((done,reject)=>{child!.once('error',reject);child!.once('exit',(code,signal)=>{process.exitCode=code??(signal?1:0);done();});});
 }finally{sleeper?.kill();process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);unlinkSync(lockPath);}
}
main().catch(error=>{console.error(error instanceof Error?error.message:'Worker startup failed.');process.exitCode=1;});
