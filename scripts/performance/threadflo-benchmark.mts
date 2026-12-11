import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { arch, cpus, platform } from "node:os";
import { execFileSync } from "node:child_process";
import type pg from "pg";
import { startCluster, type Cluster } from "../security-pg17-harness";

const sizes = [5_000, 120_000];
const levels = [1, 4];
const samples = 40;
const batch = 25;
type Statement = { sql: string; values: number[] };
type Run = (client: pg.Client, sequence: number) => Promise<number>;
type Workload = { id: string; reference: string; statement: (sequence: number) => Statement; run: Run };
const business = 1;

function sqlWorkload(id: string, reference: string, sql: string, values: (n: number) => number[] = () => [business]): Workload {
  const statement = (n: number) => ({ sql, values: values(n) });
  const run: Run = async (db, n) => {
    const query = statement(n);
    return (await db.query(query.sql, query.values)).rowCount ?? 0;
  };
  return { id, reference, statement, run };
}

const PURCHASE = sqlWorkload("purchase_inventory", "supabase/migrations/019_operational_commit.sql", `
  select p.id, p.amount, stock.units from
    (select id, amount from purchases where business=$1 and branch=0 order by id desc limit 50) p
    left join lateral (select sum(units) units from inventory where business=$1 and branch=0 and purchase_id=p.id) stock on true`);

const PAYMENT = sqlWorkload("sales_payment_posting", "supabase/migrations/20261128195100_sales_payment_accounting_calendar.sql", `
  with receipt_added as (
    insert into receipt (business,command,invoice_id,amount)
      select business,$2,id,100 from invoice where business=$1 and id=$3
      on conflict (business,command) do nothing returning business,command,invoice_id,amount
  ), debt_updated as (
    update invoice i set paid = i.paid + a.amount from receipt_added a
      where i.business=a.business and i.id=a.invoice_id returning a.business,a.command,a.invoice_id
  )
  insert into journal select * from debt_updated returning command`, n => [business, n, 4 * (1 + n % 4)]);

const PRODUCTION = sqlWorkload("production_workspace", "lib/server/production-workspace.ts", `
  select work.id, work.state, balance.total from
    (select id, state from jobs where business=$1 and worker=0 order by id desc limit 50) work
    cross join (select sum(cents) total from advances where business=$1 and worker=0 and approved) balance`);

const ACCOUNTING = sqlWorkload("accounting_reconciliation", "lib/integrations/accounting/repository.ts", `
  select o.id,o.status,attempt_status.status from
    (select id,status from outbox where business=$1 and status in (1,2) order by id desc limit 50) o
    left join lateral (select status from attempt where outbox_id=o.id order by id desc limit 1) attempt_status on true`);

const REPORT = sqlWorkload("intelligence_report", "supabase/migrations/029_intelligence_workspace.sql", `
  select branch,count(*),sum(cents) from report_sales where business=$1 and day between 30 and 59 group by branch`);

const PROJECTION = sqlWorkload("canonical_projection", "lib/canonical/connect-delivery.ts", `
  insert into projected
  select business,external_id,revision from staging_event where business=$1 and id >= $2
    order by id limit $3
  on conflict (business,external_id) do update set revision=excluded.revision
    where projected.revision < excluded.revision returning external_id`, n => [business, 4 * batch * n, batch]);

const WORKER = sqlWorkload("background_worker_claim", "lib/server/invoice-worker.ts", `
  with picked as (select id from queue where state=0 order by id for update skip locked limit $2)
  update queue q set state=1,lease=$1 from picked p where q.id=p.id returning q.id`, n => [n, batch]);

const SYNC = sqlWorkload("integration_sync", "lib/research/connections.ts", `
  with checkpoint as (
    select business,connection,cursor_id from checkpoints where business=$1 and connection=0 for update
  ), page as (
    select i.business,i.connection,i.id from sync_inbox i join checkpoint c using(business,connection)
      where i.id > c.cursor_id order by i.id limit $2
  ), accepted as (
    insert into imported select * from page on conflict do nothing returning external_id
  )
  update checkpoints c set cursor_id=(select max(id) from page)
    where c.business=$1 and c.connection=0 and exists(select 1 from page)
    returning (select count(*) from accepted)::int imported`, () => [business, batch]);
const sync: Workload = { ...SYNC, async run(db, n) {
  const { sql, values } = SYNC.statement(n);
  const result = await db.query<{ imported: number }>(sql, values);
  return result.rows[0]?.imported ?? 0;
} };

const eventsScope = "business=$1 and day between 0 and 89";
const eventsCount = `select count(*)::int total from ops_events where ${eventsScope}`;
const eventsPage = `select id,failure from ops_events where ${eventsScope} and id > $2 order by id limit 500`;
const OBSERVABILITY: Workload = {
  id: "observability_coverage", reference: "lib/living-map/metric-reads.ts",
  statement: () => ({ sql: eventsCount, values: [business] }),
  async run(db) {
    const first = await db.query<{ total: number; last: number | null; size: number }>(`
      select (select count(*)::int from ops_events where ${eventsScope}) total,
             max(id) last, count(*)::int size from (${eventsPage}) page`, [business, 0]);
    const { total, last, size } = first.rows[0];
    // Match the code's bounded work shape. A refused aggregate is an expected coverage result.
    if (total > 10_000) return 0;
    let after = last ?? 0;
    let seen = size;
    while (seen < total) {
      const page = await db.query<{ id: number }>(eventsPage, [business, after]);
      assert(page.rows.length > 0, "fixture coverage ended before the known count");
      seen += page.rows.length;
      after = page.rows.at(-1)!.id;
    }
    assert.equal(seen, total);
    if (seen > 500) assert.equal((await db.query(eventsCount, [business])).rows[0].total, total);
    return seen;
  },
};

const workloads = [PURCHASE, PAYMENT, PRODUCTION, ACCOUNTING, REPORT, PROJECTION, WORKER, sync, OBSERVABILITY];
const resets: Partial<Record<string, string>> = {
  sales_payment_posting: "truncate receipt,journal; update invoice set paid=0 where paid<>0",
  canonical_projection: "truncate projected",
  background_worker_claim: "update queue set state=0,lease=null where state<>0",
  integration_sync: "truncate imported; update checkpoints set cursor_id=0",
};

const tables = "purchases,inventory,invoice,receipt,journal,jobs,advances,outbox,attempt,report_sales,staging_event,projected,queue,sync_inbox,imported,checkpoints,ops_events";

async function seed(db: pg.Client, records: number) {
  await db.query(`truncate ${tables}`);
  // Business 1 is intentionally skewed toward one worker and one integration connection.
  const source = `generate_series(1,${records}) i`;
  await db.query(`
    insert into purchases select i,1+i%4,(i/4)%4,100+i%500 from ${source};
    insert into inventory select i,1+i%4,(i/4)%4,i,1+i%10 from ${source};
    insert into invoice(id,business) select i,1+i%4 from ${source};
    insert into jobs select i,1+i%4,(i/4)%8,i%3 from ${source};
    insert into advances select i,1+i%4,(i/4)%8,i%900,(i/4)%3<>0 from ${source};
    insert into outbox select i,1+i%4,(i/4)%5 from ${source};
    insert into attempt select i,i,1+i%3 from ${source};
    insert into report_sales select i,1+i%4,(i/4)%120,(i/4)%8,100+i%5000 from ${source};
    insert into staging_event select i,1+i%4,i,1 from ${source};
    insert into queue select i,0,null from ${source};
    insert into sync_inbox select i,1+i%4,0,100 from ${source};
    insert into checkpoints select b,0,0 from generate_series(1,4) b;
    insert into ops_events select i,1+i%4,(i/4)%90,(i/4)%3=0 from ${source};
    analyze;
  `);
}

type PlanNode = {
  "Node Type": string; "Plans"?: PlanNode[]; "Shared Hit Blocks"?: number; "Shared Read Blocks"?: number;
  "Temp Read Blocks"?: number; "Temp Written Blocks"?: number; "Peak Memory Usage"?: number; "Sort Space Used"?: number;
  "Actual Rows"?: number; "Rows Removed by Filter"?: number;
};

async function measurePlan(db: pg.Client, { sql, values }: Statement) {
  await db.query("begin");
  try {
    const res = await db.query(`explain (analyze, buffers, timing off, format json) ${sql}`, values);
    const info = res.rows[0]["QUERY PLAN"][0] as { Plan: PlanNode; "Execution Time": number; "Planning Time": number };
    const rollup = (node: PlanNode): { nodes: string[]; peakNodeKiB: number; maxOutputRows: number } => {
      const children = (node.Plans ?? []).map(rollup);
      return {
        nodes: [node["Node Type"], ...children.flatMap(x => x.nodes)],
        peakNodeKiB: Math.max(node["Peak Memory Usage"] ?? 0, node["Sort Space Used"] ?? 0, ...children.map(x => x.peakNodeKiB)),
        maxOutputRows: Math.max(node["Actual Rows"] ?? 0, ...children.map(x => x.maxOutputRows)),
      };
    };
    const plan = info.Plan;
    return { executionMs: info["Execution Time"], planningMs: info["Planning Time"], sharedHit: plan["Shared Hit Blocks"] ?? 0,
      sharedRead: plan["Shared Read Blocks"] ?? 0, tempRead: plan["Temp Read Blocks"] ?? 0,
      tempWritten: plan["Temp Written Blocks"] ?? 0, ...rollup(plan) };
  } finally { await db.query("rollback"); }
}

function rounded(n: number) { return +n.toFixed(3); }
function distribution(times: number[]) {
  const ordered = [...times].sort((a, b) => a - b);
  const quantile = (q: number) => ordered.length ? rounded(ordered[Math.ceil(q * ordered.length) - 1]) : null;
  return { p50: quantile(0.5), p95: quantile(0.95), p99: quantile(0.99), max: quantile(1) };
}

async function benchmark(workload: Workload, dbs: pg.Client[], after: number) {
  const times: number[] = [];
  let next = 0;
  let units = 0;
  let zeroUnitOperations = 0;
  const errors = new Map<string, number>();
  const start = performance.now();
  await Promise.all(dbs.map(async client => {
    while (next < samples) {
      const sequence = after + next++;
      const when = performance.now();
      try {
        const count = await workload.run(client, sequence);
        units += count;
        if (count === 0) zeroUnitOperations++;
        times.push(performance.now() - when);
      } catch (error) {
        const code = (error as { code?: string }).code ?? "fixture_assertion";
        errors.set(code, (errors.get(code) ?? 0) + 1);
      }
    }
  }));
  const seconds = (performance.now() - start) / 1000;
  return { concurrency: dbs.length, samples, completed: times.length, failed: samples - times.length,
    expectedZeroUnitOperations: zeroUnitOperations, errorCounts: Object.fromEntries(errors), latencyMs: distribution(times),
    operationsPerSecond: rounded(times.length / seconds), rowsOrEffectsPerSecond: rounded(units / seconds) };
}

async function main(cluster: Cluster) {
  const db = cluster.client;
  const dbs = await Promise.all(Array.from({ length: 4 }, () => cluster.connect()));
  const fixture = await readFile(new URL("./threadflo-fixture.sql", import.meta.url), "utf8");
  await db.query(fixture);
  const pgVersion = (await db.query("show server_version")).rows[0].server_version;
  const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const result = [];
  for (const records of sizes) {
    await seed(db, records);
    const firstQueries = [];
    for (const workload of workloads) {
      const reset = resets[workload.id];
      const connectStarted = performance.now();
      const firstClient = await cluster.connect();
      const firstConnectionMs = rounded(performance.now() - connectStarted);
      const start = performance.now();
      const firstUnits = await workload.run(firstClient, 0);
      const firstMs = rounded(performance.now() - start);
      await firstClient.end();
      // Use a fresh identical dataset for each concurrency level. Sequence begins at one so invoice replay is measurable.
      const warm = [];
      for (const level of levels) {
        // Reset the fixture's mutable rows. SQL and OS caches remain warm.
        if (level !== 1) {
          if (reset) await db.query(reset);
          await workload.run(db, 0);
        }
        warm.push(await benchmark(workload, dbs.slice(0, level), 1));
      }
      if (reset) await db.query(reset);
      const plan = await measurePlan(db, workload.statement(0));
      if (workload === PAYMENT) {
        assert.equal(await PAYMENT.run(db, 0), 1, "first payment posts");
        assert.equal(await PAYMENT.run(db, 0), 0, "replayed payment adds no receipt");
        assert.deepEqual((await db.query("select paid, (select count(*)::int from journal) events from invoice where business=1 and id=4")).rows,
          [{ paid: 100, events: 1 }]);
      }
      if (workload === PROJECTION) {
        assert.equal(await PROJECTION.run(db, 0), batch);
        assert.equal(await PROJECTION.run(db, 0), 0);
      }
      if (workload === WORKER) {
        await Promise.all(dbs.map((client, n) => WORKER.run(client, n + 1)));
        assert.equal((await db.query("select count(*)::int total from queue where lease is not null")).rows[0].total, levels[1] * batch);
      }
      if (workload === sync) {
        assert.equal(await sync.run(db, 0), batch);
        assert.equal(await sync.run(db, 0), batch);
        await Promise.all(dbs.map((client, n) => sync.run(client, n + 1)));
        assert.equal((await db.query("select count(*)::int total from imported")).rows[0].total, batch * (2 + levels[1]));
      }
      firstQueries.push({ id: workload.id, source: workload.reference, firstConnectionMs, firstMs, firstUnits, plan, warm });
    }
    const datasetBytes = (await db.query("select sum(pg_total_relation_size(oid))::float bytes from pg_class where relkind='r' and relnamespace='public'::regnamespace")).rows[0].bytes;
    result.push({ generatedRowsPerSourceTable: records, businesses: 4, datasetBytes, workloads: firstQueries });
  }
  console.log(JSON.stringify({ schemaVersion: 1, sourceRevision: revision, method: "disposable_postgres_query_shapes",
    postgres: pgVersion, node: process.version, platform: platform(), arch: arch(), logicalCpuCount: cpus().length,
    clientPeakRssMiB: rounded(process.resourceUsage().maxRSS / 1024),
    profiles: result }, null, 2));
  if (result.some(profile => profile.workloads.some(workload => workload.warm.some(run => run.failed > 0)))) process.exitCode = 1;
}

const cluster = await startCluster("threadflo_phase3_perf");
if (typeof cluster === "string") throw new Error(cluster);
try { await main(cluster); } finally { await cluster.stop(); }
