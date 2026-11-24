/** Native PostgreSQL concurrency is mandatory here, never a PGlite fallback. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { startCluster } from "./vision-real-schema-harness";
async function main() {
 const cluster=await startCluster("threadflo_sales_parity_control");
 if(typeof cluster==="string") { console.error(`BLOCKED native Sales parity: ${cluster}`);process.exitCode=2;return; }
 try {
  const version=(await cluster.client.query("show server_version")).rows[0].server_version;
  assert.match(version,/^17\./,"Native PostgreSQL 17 required");
  for(const suite of ["units","phase-a-parity"]) {
   const database=`threadflo_production_fixture_sales_${suite.replaceAll("-","_")}_${Date.now()}`;
   const db=await cluster.connect(database);await db.end();
   const code=await new Promise<number|null>(resolve=>spawn(process.execPath,["--import","tsx",`scripts/sales-v2-${suite}-tests.ts`],{
    env:{...process.env,THREADFLO_PRODUCTION_FIXTURE_DATABASE_URL:`postgresql://postgres@127.0.0.1:${cluster.port}/${database}`},stdio:"inherit",
   }).once("exit",resolve));
   assert.equal(code,0,`Native Sales ${suite}`);
  }
  console.log(`PASS native Sales parity on PostgreSQL ${version}: separate scoped actors, different lots, simultaneous final invoice, one explicit rejection, one deduction, zero remaining demand.`);
 } finally {await cluster.stop();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
