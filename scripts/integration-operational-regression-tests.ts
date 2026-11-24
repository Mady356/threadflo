/** Rerun environment-dependent operational suites on complete disposable schema. */
import {spawn} from 'node:child_process';
import {readdir,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {PLATFORM,migrationFiles,migrationText,startCluster} from './vision-real-schema-harness';

async function main() {
 const c=await startCluster('threadflo_regression_template');
 if(typeof c==='string'){console.log(`BLOCKED ${c}`);process.exitCode=2;return;}
 const results:unknown[]=[];
 try {
  await c.client.query(PLATFORM);
  const baseline=process.env.THREADFLO_BASELINE_REPO;
  const files=baseline ? (await readdir(`${baseline}/supabase/migrations`)).filter(n=>/^\d+_.*\.sql$/.test(n)).sort().map(name=>({name,url:pathToFileURL(`${baseline}/supabase/migrations/${name}`)})) : await migrationFiles(true);
  for(const f of files) await c.client.query(await migrationText(f));
  await c.client.end();
  const root=await c.connect('postgres');
  for(const [name,script,variable] of [
   ['threadflo_production_isolated_phase7','test:production','THREADFLO_PRODUCTION_TEST_DATABASE_URL'],
   ['threadflo_sales_20261001','test:sales:connected','THREADFLO_SALES_TEST_DATABASE_URL']
  ].filter(row=>!baseline || row[1]==='test:sales:connected')) {
   await root.query(`create database ${name} template threadflo_regression_template`);
   const env={...process.env,[variable]:`postgresql://postgres@127.0.0.1:${c.port}/${name}`};
   console.log(`RUN npm run ${script} on full canonical migration chain (disposable PG17)`);
   const code=await new Promise(resolve=>spawn('npm',['run',script],{env,stdio:'inherit',cwd:baseline}).on('exit',resolve));
   if(code!==0)process.exitCode=1;
   results.push({command:`npm run ${script}`,code,status:code===0?'PASS':'FAIL',environment:baseline?'PR29 baseline, disposable PostgreSQL17':'full canonical chain, disposable PostgreSQL17'});
  }
  await writeFile(process.env.POST_PHASE7_OPERATIONAL_RESULTS_PATH || `/private/tmp/threadflo-phase7-operational${baseline?'-baseline':''}-results.json`,JSON.stringify(results,null,2));
 } finally {await c.stop();}
}
main().catch(e=>{console.error(e);process.exitCode=1});
