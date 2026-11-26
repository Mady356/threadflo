/** Sales-only runner adapted from PR38 fc775370e4dd9b3c8cb5797f7a7237cb5d1a6305.
 * Applies this checkout's actual SQL to a disposable native PostgreSQL17;
 * no Vision follow-up, PR37 correction, hosted credentials or merchant data.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import {
  PLATFORM,
  migrationFiles,
  migrationText,
  startSalesCluster,
} from "./sales-canonical-schema-fixture";

async function main() {
  const cluster = await startSalesCluster(
    `threadflo_sales_canonical_${Date.now()}`,
  );
  if (typeof cluster === "string") {
    console.error(`BLOCKED ${cluster}`);
    process.exitCode = 2;
    return;
  }
  try {
    const version = (await cluster.client.query("show server_version")).rows[0]
      .server_version;
    assert.match(version, /^17\./);
    await cluster.client.query(PLATFORM);
    const files = await migrationFiles(true);
    for (const file of files) {
      console.log(`APPLY local ${file.name}`);
      await cluster.client.query(await migrationText(file));
    }
    const template = (
      await cluster.client.query("select current_database() name")
    ).rows[0].name;
    await cluster.client.end();
    const admin = await cluster.connect("postgres");
    assert.match(template, /^threadflo_sales_canonical_\d+$/);
    await admin.query(
      `create database threadflo_sales_20261001 template ${template}`,
    );
    const env = {
      ...process.env,
      THREADFLO_SALES_TEST_DATABASE_URL: `postgresql://postgres@127.0.0.1:${cluster.port}/threadflo_sales_20261001`,
    };
    console.log(
      `RUN test:sales:connected; PostgreSQL${version}; ${files.length} current-checkout migrations; no mocked operational tables`,
    );
    const code = await new Promise<number | null>((resolve) =>
      spawn(
        process.execPath,
        ["--import", "tsx", "scripts/sales-connected-tests.ts"],
        { env, stdio: "inherit" },
      ).once("exit", resolve),
    );
    const db = await cluster.connect("threadflo_sales_20261001");
    const actor = "20000000-0000-4000-8000-000000000001",
      business = "20000000-0000-4000-8000-000000000002",
      group = "20000000-0000-4000-8000-000000000003",
      entity = "20000000-0000-4000-8000-000000000004",
      customer = "20000000-0000-4000-8000-000000000006";
    const diagnosis = (
      await db.query(
        `select exists(select 1 from auth.users where id=$1) auth_user_exists,
   exists(select 1 from users where id=$1 and role='owner') legacy_owner_exists,
   (select role from user_profiles where user_id=$1 and business_id=$2) authoritative_profile_role,
   exists(select 1 from business_groups where id=$3 and auth_business_id=$2) business_group_matches,
   exists(select 1 from company_entities where id=$4 and business_group_id=$3) branch_matches,
   exists(select 1 from customers where id=$5 and business_group_id=$3) customer_matches,
   exists(select 1 from entity_access where user_id=$1 and company_entity_id=$4 and (permissions->>'view'='false' or permissions->>'sales_entry'='false')) explicit_branch_denial`,
        [actor, business, group, entity, customer],
      )
    ).rows[0];
    const result = {
      scope:
        "Native local SQL/service boundary, not actual Auth/JWT/PostgREST/device or hosted acceptance",
      command: "test:sales:connected",
      status: code === 0 ? "PASS" : "FAIL",
      exitCode: code,
      postgres: version,
      migrations: files.map((file) => file.name),
      checkout: process.cwd(),
      diagnosis,
    };
    console.log(JSON.stringify(result));
    if (process.env.THREADFLO_CONNECTED_EVIDENCE)
      await writeFile(
        process.env.THREADFLO_CONNECTED_EVIDENCE,
        JSON.stringify(result, null, 2) + "\n",
      );
    if (code !== 0) process.exitCode = 1;
  } finally {
    await cluster.stop();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
