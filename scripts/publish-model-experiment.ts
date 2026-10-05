import {readFileSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {createClient} from '@supabase/supabase-js';
import {digest,type Dataset} from '../lib/intelligence/improvement/dataset';
async function main(){
 const [reportPath,datasetPath,business,actor]=process.argv.slice(2);
 if(!reportPath||!datasetPath||!business||!actor)throw Error('Usage: publish-model-experiment.ts REPORT DATASET BUSINESS ACTOR');
 const report=JSON.parse(readFileSync(reportPath,'utf8'));const d=JSON.parse(readFileSync(datasetPath,'utf8')) as Dataset;
 if(d.checksum!==digest(d.examples)||d.examples.some(r=>r.businessId!==business)||(!d.examples.length&&report.businessId!==business))throw Error('Cannot publish another business or global audit');
 if(report.results?.some((r:any)=>r.datasetChecksum!==d.checksum||r.heldout?.specialist?.n<=0))throw Error('Paired experiment checksum/results missing');
 const e=parseEnv(readFileSync('.env.worker-production.local','utf8'));const db=createClient(e.NEXT_PUBLIC_SUPABASE_URL!,e.SUPABASE_SERVICE_ROLE_KEY!,{auth:{persistSession:false}});
 const user=await db.from('user_profiles').select('role').eq('business_id',business).eq('user_id',actor).single();if(user.error||!['owner','admin'].includes(user.data.role))throw Error('Owner/admin required');
 const safe={labels:d.counts.labels,status:report.status||'candidate',results:report.results?.map((r:any)=>({attribute:r.attribute,version:r.version,heldout:r.heldout})),compute:report.compute||null};
 const result=await db.from('model_improvement_experiments').insert({business_id:business,version:d.version,dataset_checksum:d.checksum,report:safe});if(result.error)throw Error('Publication failed; check migration 052 and immutable version');
 console.log('Aggregate internal experiment published. No model deployed.');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
