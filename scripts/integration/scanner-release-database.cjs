const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");

const migration = "20261206040000_scanner_label_lookup.sql";

// This rehearsal runs exclusively inside the CLI-created, disposable Actions stack.
exports.upgrade = async function ({
  db,
  before,
  purchaseId,
  branch,
  location,
  output,
}) {
  const workdir = process.env.SCANNER_UPGRADE_WORKDIR;
  if (!workdir) return;
  const root = await fs.realpath(process.env.RUNNER_TEMP);
  assert.equal(await fs.realpath(workdir), path.join(root, "scanner-supabase"));
  assert.equal(db.connectionParameters.host, "127.0.0.1");
  assert.equal(Number(db.connectionParameters.port), 55722);
  const ledger = async () =>
    (
      await db.query(
        "select version from supabase_migrations.schema_migrations order by version",
      )
    ).rows.map((row) => row.version);
  const snapshot = async () =>
    (
      await db.query(
        "select id, barcode, product_id, status, quantity from inventory_units where company_entity_id=$1 order by id",
        [branch],
      )
    ).rows;
  const versions = await ledger();
  const baseline = (await fs.readdir("supabase/migrations"))
    .filter((x) => /^\d+_.*\.sql$/.test(x) && x !== migration)
    .map((x) => x.split("_")[0])
    .sort();
  assert.deepEqual(versions, baseline);
  const stock = await snapshot();
  assert(
    before.every((row) =>
      stock.some((s) => s.id === row.id && s.barcode === row.barcode),
    ),
  );
  assert(
    (
      await db.query(
        "select to_regprocedure('public.scanner_label_candidates(uuid,uuid,uuid,text,boolean,uuid)') is null absent",
      )
    ).rows[0].absent,
  );
  await fs.copyFile(
    path.join("supabase/migrations", migration),
    path.join(workdir, "supabase/migrations", migration),
  );
  execFileSync(
    "npx",
    [
      "--yes",
      "supabase@3.5.0",
      "migration",
      "up",
      "--local",
      "--workdir",
      workdir,
    ],
    { stdio: "inherit" },
  );
  assert.deepEqual(
    await ledger(),
    [...versions, migration.split("_")[0]].sort(),
  );
  assert.deepEqual(await snapshot(), stock);
  const grants = (
    await db.query(`
    select p.proname, p.prosecdef, has_function_privilege('anon',p.oid,'execute') anon,
      has_function_privilege('authenticated',p.oid,'execute') authenticated,
      has_function_privilege('service_role',p.oid,'execute') service_role
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('scanner_label_candidates','scanner_optional_masters','scanner_related_jobs') order by 1`)
  ).rows;
  assert.equal(grants.length, 3);
  assert(
    grants.every(
      (row) =>
        !row.prosecdef && !row.anon && !row.authenticated && row.service_role,
    ),
  );
  const indexes = (
    await db.query(
      "select tablename,indexname,indexdef from pg_indexes where schemaname='public' and tablename in ('products','inventory_units','job_issue_slips') order by tablename,indexname",
    )
  ).rows;
  const report = {
    baselineFiles: versions.length,
    integratedFiles: versions.length + 1,
    migration,
    purchaseId,
    preservedRows: stock.length,
    grants,
    indexes,
  };
  // Measure a populated branch on the same engine. Roll back all benchmark rows before browser checks.
  await db.query("begin");
  try {
    const count = 10000;
    const group = (
      await db.query(
        "select business_group_id from company_entities where id=$1",
        [branch],
      )
    ).rows[0].business_group_id;
    const productCount = 1000;
    await db.query(
      `with catalogue as (
        insert into products(title,sku,business_group_id,current_entity_id,status)
        select 'Synthetic benchmark item '||n,'BENCH-ITEM-'||n,$1,$2,'active'
        from generate_series(1,$4::integer) n returning id,sku
      )
      insert into inventory_units(product_id,company_entity_id,location_id,status,quantity,sku,barcode)
      select c.id,$2,$3,'in_stock',1,c.sku,'BENCH-'||((substr(c.sku,12)::integer-1)*10+n)
      from catalogue c cross join generate_series(1,10) n`,
      [group, branch, location.id, productCount],
    );
    await db.query("analyze inventory_units");
    await db.query("analyze products");
    const timings = [];
    const user = randomUUID();
    const functionBody = (
      await db.query(
        "select prosrc from pg_proc where oid='public.scanner_label_candidates(uuid,uuid,uuid,text,boolean,uuid)'::regprocedure",
      )
    ).rows[0].prosrc;
    const params = {
      p_group: "$1::uuid",
      p_entity: "$2::uuid",
      p_location: "$3::uuid",
      p_code: "$4::text",
      p_production: "$5::boolean",
      p_user: "$6::uuid",
    };
    const innerSql = functionBody.replace(
      /\b(p_group|p_entity|p_location|p_code|p_production|p_user)\b/g,
      (name) => params[name],
    );
    const explanation = await db.query(
      "explain (analyze, buffers, format json) " + innerSql,
      [group, branch, location.id, "bench-10000", false, user],
    );
    const plan = explanation.rows[0]["QUERY PLAN"][0];
    const scans = [];
    function recordScan(node) {
      if (node["Relation Name"] || node["Index Name"])
        scans.push({
          node: node["Node Type"],
          relation: node["Relation Name"],
          index: node["Index Name"],
          rows: node["Actual Rows"],
          loops: node["Actual Loops"],
        });
      for (const child of node.Plans || []) recordScan(child);
    }
    recordScan(plan.Plan);
    for (let i = 0; i < 8; i++) {
      const code = "BENCH-" + (count - i);
      const start = performance.now();
      const records = (
        await db.query(
          "select scanner_label_candidates($1,$2,$3,$4,false,$5) records",
          [group, branch, location.id, code.toLowerCase(), user],
        )
      ).rows[0].records;
      timings.push(Math.round((performance.now() - start) * 10) / 10);
      assert(records.some((r) => r.exact && r.code === code));
    }
    report.performance = {
      extraStockRows: count,
      extraProducts: productCount,
      exactLookupMilliseconds: timings,
      executionPlanMs: plan["Execution Time"],
      scans,
      postgresVersion: (await db.query("show server_version")).rows[0]
        .server_version,
    };
  } finally {
    await db.query("rollback");
  }
  assert.deepEqual(await snapshot(), stock);
  await fs.writeFile(
    path.join(output, "migration-rehearsal.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(
    "PASS populated operational upgrade, preserved stock, service-only invoker functions; lookup timings in migration-rehearsal.json",
  );
};
