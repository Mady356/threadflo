/** Closeout verification only; no hosted URL is accepted. Source and assertions are unchanged. */
import assert from "node:assert/strict";
import {execFileSync,spawn} from "node:child_process";
import {writeFile} from "node:fs/promises";
import {PLATFORM,migrationFiles,migrationText,startCluster} from "/private/tmp/threadflo-closeout-security-test/scripts/security-pg17-harness.ts";
const repo="/private/tmp/threadflo-closeout-security-test";
assert.equal(execFileSync("git",["rev-parse","HEAD"],{cwd:repo,encoding:"utf8"}).trim(),"c8078ee0f60afc73ada66d843009653688c5ab99");
const cluster=await startCluster("threadflo_closeout_main104_template");
if(typeof cluster==="string")throw new Error(cluster);
const results=[];
try{
 await cluster.client.query(PLATFORM);
 const files=await migrationFiles(true);
 assert.equal(files.length,105);
 for(const file of files)await cluster.client.query(await migrationText(file));
 await cluster.client.end();
 const root=await cluster.connect("postgres");
 for(const [database,script,key] of [["threadflo_production_isolated_closeout","test:production","THREADFLO_PRODUCTION_TEST_DATABASE_URL"],["threadflo_sales_20261001","test:sales:catalogue","THREADFLO_SALES_TEST_DATABASE_URL"]]){
  await root.query(`create database ${database} template threadflo_closeout_main104_template`);
  const env={...process.env,[key]:`postgresql://postgres@127.0.0.1:${cluster.port}/${database}`};
  console.log(`RUN npm run ${script} on PR37 main104 + exact security candidate, fresh disposable PG17`);
  const code=await new Promise(resolve=>spawn("npm",["run",script],{env,stdio:"inherit",cwd:repo}).on("exit",resolve));
  results.push({command:`npm run ${script}`,sourceHead:"c8078ee0f60afc73ada66d843009653688c5ab99",status:code===0?"PASS":"FAIL",code});
 }
}finally{await cluster.stop();}
await writeFile("/private/tmp/threadflo-security/docs/security/evidence/disposable-closeout/pr37-operational-child-results.json",JSON.stringify(results,null,2)+"\n");
if(results.some(r=>r.status!=="PASS"))process.exitCode=1;
