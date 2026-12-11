/** Rerun environment-dependent operational suites on a complete disposable schema. */
import { spawn } from "node:child_process";
import { readdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { PLATFORM, migrationFiles, migrationText, startCluster, type Cluster } from "./vision-real-schema-harness";

export async function verifyOperationalFixtures(cluster: Cluster) {
  const results: unknown[] = [];
  await cluster.client.query(PLATFORM);
  const baseline = process.env.THREADFLO_BASELINE_REPO;
  const files = baseline
    ? (await readdir(`${baseline}/supabase/migrations`)).filter(name => /^\d+_.*\.sql$/.test(name)).sort()
      .map(name => ({ name, url: pathToFileURL(`${baseline}/supabase/migrations/${name}`) }))
    : await migrationFiles(true);
  for (const file of files) await cluster.client.query(await migrationText(file));
  await cluster.client.end();
  const root = await cluster.connect("postgres");
  const suites = [
    ["threadflo_production_isolated_phase7", "test:production", "THREADFLO_PRODUCTION_TEST_DATABASE_URL"],
    ["threadflo_sales_20261001", "test:sales:connected", "THREADFLO_SALES_TEST_DATABASE_URL"],
    ["threadflo_invoice_isolated", "test:invoice-worker", "THREADFLO_GARMENT_DATABASE_URL"],
  ].filter(([, script]) => !baseline || script === "test:sales:connected");
  for (const [name, script, variable] of suites) {
    await root.query(`create database ${name} template threadflo_regression_template`);
    const env = { ...process.env, [variable]: `postgresql://postgres@127.0.0.1:${cluster.port}/${name}` };
    console.log(`RUN npm run ${script} on full canonical migration chain (disposable PG17)`);
    const args = script === "test:invoice-worker" ? ["run", script, "--", "--full-schema"] : ["run", script];
    const child = spawn("npm", args, { env, stdio: "inherit", cwd: baseline });
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", resolve);
    });
    if (code !== 0) process.exitCode = 1;
    results.push({ command: `npm run ${script}`, code, status: code === 0 ? "PASS" : "FAIL",
      environment: baseline ? "PR29 baseline, disposable PostgreSQL17" : "full canonical chain, disposable PostgreSQL17" });
  }
  await writeFile(process.env.POST_PHASE7_OPERATIONAL_RESULTS_PATH
    || `/private/tmp/threadflo-phase7-operational${baseline ? "-baseline" : ""}-results.json`, JSON.stringify(results, null, 2));
}

async function main() {
  const cluster = await startCluster("threadflo_regression_template");
  if (typeof cluster === "string") {
    console.log(`BLOCKED ${cluster}`);
    process.exitCode = 2;
    return;
  }
  try { await verifyOperationalFixtures(cluster); }
  finally { await cluster.stop(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
