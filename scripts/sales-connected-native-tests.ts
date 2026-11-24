/** Connected Sales on the complete disposable native schema. No hosted access. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { PLATFORM, migrationFiles, migrationText, startCluster } from "./vision-real-schema-harness";
async function main() {
 const c = await startCluster("threadflo_connected_template");
 if(typeof c === "string") { console.error(`BLOCKED ${c}`);process.exitCode=2;return; }
 try {
  const version=(await c.client.query("show server_version")).rows[0].server_version;
  assert.match(version,/^17\./);
  await c.client.query(PLATFORM);
  const baseline=process.env.THREADFLO_CONNECTED_BASELINE_REPO;
  const files=baseline ? (await readdir(`${baseline}/supabase/migrations`)).filter(name=>/^\d+_.*\.sql$/.test(name)).sort().map(name=>({name,url:pathToFileURL(`${baseline}/supabase/migrations/${name}`)})) : await migrationFiles(true);
  for(const file of files) await c.client.query(await migrationText(file));
  await c.client.end();
  const root=await c.connect("postgres");
  await root.query("create database threadflo_sales_20261001 template threadflo_connected_template");
  const env={...process.env,THREADFLO_SALES_TEST_DATABASE_URL:`postgresql://postgres@127.0.0.1:${c.port}/threadflo_sales_20261001`};
  console.log(`RUN npm run test:sales:connected; PostgreSQL ${version}; ${files.length} canonical migrations; ${baseline ? "preserved baseline checkout" : "current isolated checkout"}`);
  const code=await new Promise<number|null>(resolve=>spawn("npm",["run","test:sales:connected"],{env,stdio:"inherit",cwd:baseline}).once("exit",resolve));
  const db=await c.connect("threadflo_sales_20261001");
  const actor="20000000-0000-4000-8000-000000000001",business="20000000-0000-4000-8000-000000000002",group="20000000-0000-4000-8000-000000000003",entity="20000000-0000-4000-8000-000000000004",customer="20000000-0000-4000-8000-000000000006";
  const diagnosis=(await db.query(`select exists(select 1 from auth.users where id=$1) auth_user_exists,
   exists(select 1 from users where id=$1 and role='owner') legacy_owner_exists,
   (select role from user_profiles where user_id=$1 and business_id=$2) authoritative_profile_role,
   exists(select 1 from business_groups where id=$3 and auth_business_id=$2) business_group_matches,
   exists(select 1 from company_entities where id=$4 and business_group_id=$3) branch_matches,
   exists(select 1 from customers where id=$5 and business_group_id=$3) customer_matches,
   exists(select 1 from entity_access where user_id=$1 and company_entity_id=$4 and (permissions->>'view'='false' or permissions->>'sales_entry'='false')) explicit_branch_denial`,[actor,business,group,entity,customer])).rows[0];
  const result={command:"npm run test:sales:connected",status:code===0?"PASS":"FAIL",exitCode:code,postgres:version,migrations:files.length,checkout:baseline||process.cwd(),fixtureIdentity:{actor,business,group,entity,customer},diagnosis};
  console.log(JSON.stringify(result));
  if(process.env.THREADFLO_CONNECTED_EVIDENCE) await writeFile(process.env.THREADFLO_CONNECTED_EVIDENCE,JSON.stringify(result,null,2)+"\n");
  if(code!==0)process.exitCode=1;
 } finally { await c.stop(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
