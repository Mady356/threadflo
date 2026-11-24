/** Disposable local API/browser acceptance. Does not load hosted credentials. */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {startCluster} from './vision-real-schema-harness';
import {salesV2FinancialFixture} from './sales-v2-financial-fixture';

async function main() {
 const c=await startCluster('threadflo_acceptance_control');
 if(typeof c==='string') {console.error(`BLOCKED ${c}`);process.exitCode=2;return;}
 let server:ReturnType<typeof spawn>|undefined;
 const shutdown=async()=>{server?.kill('SIGTERM');await c.stop();};
 process.once('SIGINT',()=>void shutdown().then(()=>process.exit(0)));
 process.once('SIGTERM',()=>void shutdown().then(()=>process.exit(0)));
 try {
  const stamp=Date.now(), fixture=`threadflo_production_fixture_api_${stamp}`, database=`threadflo_sales_v2_test_phase7_${stamp}`;
  const empty=await c.connect(fixture);await empty.end();
  process.env.THREADFLO_PRODUCTION_FIXTURE_DATABASE_URL=`postgresql://postgres@127.0.0.1:${c.port}/${fixture}`;
  const db=await salesV2FinancialFixture();await db.close();
  await c.client.query(`create database ${database} template ${fixture}`);
  const env={...process.env,
   THREADFLO_SALES_TEST_DATABASE_URL:`postgresql://postgres@127.0.0.1:${c.port}/${database}`,
   THREADFLO_SALES_TEST_PORT:String(c.port),
   THREADFLO_SALES_TEST_TOKEN:randomBytes(24).toString('hex'),
   SALES_API_TEST_BASE:'http://localhost:3207',
   NEXT_PUBLIC_SUPABASE_URL:'',NEXT_PUBLIC_SUPABASE_ANON_KEY:'',SUPABASE_SERVICE_ROLE_KEY:'',
   NEXT_PUBLIC_OPERATIONAL_BACKEND:'',SATVASEEKR_STRICT_ENV:'',SATVASEEKR_APP_ENV:'development',
   NEXT_PUBLIC_SATVASEEKR_APP_ENV:'development',NEXT_DIST_DIR:'.next-phase7-acceptance',NEXT_TELEMETRY_DISABLED:'1'};
  server=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','--hostname','localhost','--port','3207'],{env,stdio:'inherit'});
  let ready=false;
  for(let i=0;i<120;i++) {
   if(server.exitCode!==null)throw Error('Next test server exited');
   try {const r=await fetch(env.SALES_API_TEST_BASE+'/api/sales/visits');if(r.status===401){ready=true;break;}}catch{}
   await new Promise(r=>setTimeout(r,1000));
  }
  assert(ready,'Next API server ready within 120 seconds');
  await writeFile('/private/tmp/threadflo-phase7-api-env.json',JSON.stringify(env));
  console.log('READY local Sales API: http://localhost:3207 (development actor adapter; disposable PostgreSQL)');
  const code=await new Promise<number|null>(resolve=>spawn(process.execPath,['--import','tsx','scripts/sales-v2-api-tests.ts'],{env,stdio:'inherit'}).on('exit',resolve));
  console.log(`API_RESULT ${code===0?'PASS':'FAIL'} exit=${code}`);
  console.log('Server remains available for browser acceptance; terminate this runner to remove the disposable cluster.');
  await new Promise<void>(resolve=>server!.once('exit',()=>resolve()));
 } finally {await shutdown();}
}
main().catch(e=>{console.error(e);process.exitCode=1});
