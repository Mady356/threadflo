import { performance } from "node:perf_hooks";
import { PGlite } from "@electric-sql/pglite";

async function timed<T>(work: () => Promise<T>, runs = 4) {
  const samples: number[] = [];
  let value!: T;
  for (let index = 0; index < runs; index++) {
    const start = performance.now();
    value = await work();
    samples.push(performance.now() - start);
  }
  const measured = samples.slice(1).sort((a, b) => a - b);
  return { medianMs: Number(measured[Math.floor(measured.length / 2)].toFixed(2)), value };
}
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

async function main() {
  const db = new PGlite();
  try {
    await db.exec(`
      create table sales_visits(id integer primary key,business_id integer,company_entity_id integer,status text,updated_at timestamptz,total numeric,paid numeric,returned numeric,fulfilled boolean,home_search text,document jsonb);
      create index sales_scope on sales_visits(business_id,company_entity_id,status,updated_at desc);
      insert into sales_visits select n,1,1,'confirmed',now()-(n||' seconds')::interval,1000,n%3*100,0,n%4=0,'customer '||n,jsonb_build_object('customer','Customer '||n,'lines',jsonb_build_array(n)) from generate_series(1,20000)n;
      create table production_jobs(id integer primary key,business_group_id integer,company_entity_id integer,status text,due_date date,created_at timestamptz,workspace_search text,workspace jsonb);
      create index production_scope on production_jobs(business_group_id,company_entity_id,status,due_date,created_at desc);
      insert into production_jobs select n,1,1,case when n%5=0 then 'completed' else 'active' end,current_date+(n%30-10),now()-(n||' seconds')::interval,'job '||n,jsonb_build_object('id',n,'reference','JOB-'||n,'worker',n%100,'inputs',jsonb_build_array(jsonb_build_object('stockId',n))) from generate_series(1,20000)n;
      create table products(id integer primary key,title text);insert into products select n,'Product '||n from generate_series(1,20000)n;
      create table workers(id integer primary key,name text);insert into workers select n,'Worker '||n from generate_series(1,1000)n;
      create table stocks(id integer primary key,job_id integer,product_id integer,quantity numeric);insert into stocks select n,((n-1)%20000)+1,((n-1)%20000)+1,1 from generate_series(1,40000)n;
      create table events(id integer primary key,job_id integer,payload jsonb);insert into events select n,((n-1)%20000)+1,jsonb_build_object('event',n) from generate_series(1,60000)n;
      create index events_job on events(job_id,id);
      create index stocks_job on stocks(job_id,id);
    `);
    const salesBefore = await timed(async () => (await db.query("select * from sales_visits where business_id=1 and company_entity_id=1 and status='confirmed' order by updated_at desc")).rows);
    const salesAfter = await timed(async () => Promise.all([
      db.query("select id,status,updated_at,total,paid,returned,fulfilled,document from sales_visits where business_id=1 and company_entity_id=1 and status='confirmed' order by updated_at desc limit 20"),
      db.query("select count(*) all_count,count(*) filter(where not fulfilled) fulfil_count,count(*) filter(where total-returned-paid>0) due_count from sales_visits where business_id=1 and company_entity_id=1 and status='confirmed'"),
    ]));
    const productionBefore = await timed(async () => Promise.all([
      db.query("select * from production_jobs where business_group_id=1"), db.query("select * from products"), db.query("select * from workers"), db.query("select * from stocks"),
    ]));
    const productionHomeAfter = await timed(async () => Promise.all([
      db.query("select workspace from production_jobs where business_group_id=1 and company_entity_id=1 and status='active' order by created_at desc limit 20"),
      db.query("select count(*) filter(where status='active') active,count(*) filter(where status='active' and due_date<current_date) overdue,count(*) filter(where status='completed') completed from production_jobs where business_group_id=1 and company_entity_id=1"),
    ]));
    const productionDetailBefore = await timed(async () => Promise.all([
      db.query("select * from production_jobs where business_group_id=1"), db.query("select * from products"), db.query("select * from workers"), db.query("select * from stocks"), db.query("select * from events where job_id=1234"),
    ]));
    const productionDetailAfter = await timed(async () => Promise.all([
      db.query("select workspace from production_jobs where business_group_id=1 and company_entity_id=1 and id=1234"),
      db.query("select * from stocks where job_id=1234"), db.query("select * from events where job_id=1234 order by id desc limit 100"),
    ]));
    const unwrap = (value: any) => value.map ? value.map((row: any) => row.rows || row) : value;
    console.log(JSON.stringify({
      kind: "synthetic in-process PostgreSQL-compatible benchmark; excludes network/auth/render time",
      scale: { sales: 20000, jobs: 20000, stocks: 40000, events: 60000 },
      salesPage1: { beforeMs: salesBefore.medianMs, afterMs: salesAfter.medianMs, beforeBytes: bytes(salesBefore.value), afterBytes: bytes(unwrap(salesAfter.value)), rowsBefore: salesBefore.value.length, rowsAfter: 20 },
      productionHome: { beforeMs: productionBefore.medianMs, afterMs: productionHomeAfter.medianMs, beforeBytes: bytes(unwrap(productionBefore.value)), afterBytes: bytes(unwrap(productionHomeAfter.value)), jobsBefore: 20000, jobsAfter: 20 },
      productionDetail: { beforeMs: productionDetailBefore.medianMs, afterMs: productionDetailAfter.medianMs, beforeBytes: bytes(unwrap(productionDetailBefore.value)), afterBytes: bytes(unwrap(productionDetailAfter.value)), unrelatedJobsBefore: 19999, unrelatedJobsAfter: 0 },
    }, null, 2));
  } finally {
    await db.close();
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
