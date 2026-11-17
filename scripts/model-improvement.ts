import {readFileSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {createClient} from '@supabase/supabase-js';
import {collectVerified} from '../lib/intelligence/improvement/collect';
import {freezeTrainingDataset,freezeArtifact} from '../lib/intelligence/improvement/registry';
import {databaseKeyBindingProblems} from '../lib/server/environment';

async function main(){
 const version=process.argv[2];if(!version)throw Error('Usage: node --import tsx scripts/model-improvement.ts VERSION');
 const e=parseEnv(readFileSync('.env.worker-production.local','utf8'));
 const problems=databaseKeyBindingProblems({declaredEnv:'production',nodeEnv:'production',url:e.NEXT_PUBLIC_SUPABASE_URL,anonKey:e.NEXT_PUBLIC_SUPABASE_ANON_KEY,serviceKey:e.SUPABASE_SERVICE_ROLE_KEY,operationalBackend:'supabase',requireServiceKey:true});
 if(problems.length)throw Error('Production credential binding failed');
 const start=performance.now();const db=createClient(e.NEXT_PUBLIC_SUPABASE_URL!,e.SUPABASE_SERVICE_ROLE_KEY!,{auth:{persistSession:false}});
 const business=process.argv[3];if(business&&!/^[0-9a-f-]{36}$/i.test(business))throw Error('Invalid business ID');
 const {dataset,multiDataset,report}=await collectVerified(db,version,business);
 const root='.data/model-improvement';await freezeTrainingDataset(root,dataset);
 if(multiDataset.examples.length)await freezeTrainingDataset(root,multiDataset,'multilabel-datasets');
 const result={...report,businessId:business||null,datasetVersion:version,labels:dataset.counts.labels,excluded:dataset.excluded,status:report.gates.some(g=>g.ready)?'ready_for_explicit_training':'insufficient_verified_training_data',compute:{provider:'local',device:'CPU',durationSeconds:(performance.now()-start)/1000,cloudTrainingCost:0,gpuSeconds:0},trainedModels:[],metrics:null};
 await freezeArtifact(root,'experiments',version,result);console.log(JSON.stringify(result,null,2));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
