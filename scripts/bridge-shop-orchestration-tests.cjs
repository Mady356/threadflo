// Actual shop scheduler + actual PostgreSQL staging; simulated Tally only.
const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  Module = require("node:module");
const { PGlite } = require("@electric-sql/pglite"),
  { randomUUID } = require("node:crypto");
const root = path.join(__dirname, ".bridge-test-build"),
  resolve = Module._resolveFilename,
  load = Module._load;
let database;
Module._resolveFilename = function (request, parent, ...rest) {
  return resolve.call(
    this,
    request.startsWith("@/") ? path.join(root, request.slice(2)) : request,
    parent,
    ...rest,
  );
};
Module._load = function (request, parent, ...rest) {
  if (request === "@/lib/supabase/admin")
    return {
      hasSupabaseAdminClient: () => false,
      createSupabaseAdminClient: () => database,
    };
  return load.call(this, request, parent, ...rest);
};
const { MemoryBridgeStore, setBridgeStore } = require(
  path.join(root, "lib/bridge/store.js"),
);
const { startShopImport, advanceShopImport, stageShopReply, pumpShopImports } = require(
  path.join(root, "lib/bridge/shop-import.js"),
);
const { parseShopReply, shopDatasets, validateShopPage } = require(
  path.join(root, "lib/bridge/erp/tally-shop.js"),
);
const { connectionScope } = require(
  path.join(root, "lib/bridge/connection-scope.js"),
);
const sql = new PGlite(),
  store = new MemoryBridgeStore();
setBridgeStore(store);
// A small PostgREST-shaped adapter runs the scheduler's actual SQL, not canned
// responses. identifiers are fixed application-owned column/table names.
const ident = (s) => {
  const json = s.match(/^([a-z_]+)->>([A-Za-z_]+)$/);
  if (json) return '"' + json[1] + "\"->>'" + json[2] + "'";
  assert(/^[a-z_]+$/.test(s));
  return '"' + s + '"';
};
const value = (v) => (v && typeof v === "object" ? JSON.stringify(v) : v);
class Query {
  constructor(table) {
    this.table = table;
    this.w = [];
    this.args = [];
    this.orders = [];
    this.columns = "*";
    this.mode = "select";
    this.rows = null;
    this.options = {};
    this.singleRow = false;
  }
  select(c = "*") {
    this.columns = c;
    return this;
  }
  eq(k, v) {
    this.args.push(value(v));
    this.w.push(ident(k) + "=$" + this.args.length);
    return this;
  }
  in(k, values) {
    const slots = values.map(v => { this.args.push(value(v)); return "$" + this.args.length; });
    this.w.push(slots.length ? ident(k) + " in (" + slots.join(",") + ")" : "false");
    return this;
  }
  is(k, v) {
    assert.equal(v, null);
    this.w.push(ident(k) + " is null");
    return this;
  }
  neq(k, v) {
    this.args.push(value(v));
    this.w.push(ident(k) + "<>$" + this.args.length);
    return this;
  }
  order(k, { ascending = true } = {}) {
    this.orders.push(ident(k) + (ascending ? " asc" : " desc"));
    return this;
  }
  limit(n) {
    this.cap = n;
    return this;
  }
  range(a, b) {
    this.offset = a;
    this.cap = b - a + 1;
    return this;
  }
  maybeSingle() {
    this.singleRow = true;
    return this;
  }
  single() {
    this.singleRow = true;
    return this;
  }
  insert(rows) {
    this.mode = "insert";
    this.rows = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  upsert(row, options) {
    this.mode = "upsert";
    this.rows = Array.isArray(row) ? row : [row];
    this.options = options;
    return this;
  }
  update(row) {
    this.mode = "update";
    this.rows = [row];
    return this;
  }
  async execute() {
    try {
      if (
        this.table === "bridge_shop_tasks" &&
        this.mode === "update" &&
        this.rows?.[0]?.job_id
      ) {
        const [job] = await store.select("sync_jobs", {
          business_id: b,
          id: this.rows[0].job_id,
        });
        if (job) await mirror(job);
      }
      let statement,
        args = [...this.args],
        where = this.w.length ? " where " + this.w.join(" and ") : "";
      if (this.mode === "select") {
        statement =
          "select " +
          (this.columns === "*"
            ? "*"
            : this.columns.split(",").map(ident).join(",")) +
          " from " +
          ident(this.table) +
          where +
          (this.orders.length ? " order by " + this.orders.join(",") : "") +
          (this.cap ? " limit " + this.cap : "") +
          (this.offset ? " offset " + this.offset : "");
      } else if (this.mode === "update") {
        const set = Object.entries(this.rows[0]).map(([k, v]) => {
          args.push(value(v));
          return ident(k) + "=$" + args.length;
        });
        statement =
          "update " +
          ident(this.table) +
          " set " +
          set.join(",") +
          where +
          " returning *";
      } else {
        const cols = Object.keys(this.rows[0]),
          vs = this.rows.map(
            (row) =>
              "(" +
              cols
                .map((k) => {
                  args.push(value(row[k]));
                  return "$" + args.length;
                })
                .join(",") +
              ")",
          );
        statement =
          "insert into " +
          ident(this.table) +
          " (" +
          cols.map(ident).join(",") +
          ") values " +
          vs.join(",");
        if (this.mode === "upsert")
          statement +=
            " on conflict (" +
            this.options.onConflict.split(",").map(ident).join(",") +
            ") do nothing";
        statement += " returning *";
      }
      const rows = (await sql.query(statement, args)).rows.map((row) => ({
        ...row,
        ...(row.from_date instanceof Date ? {from_date: row.from_date.toISOString().slice(0, 10)} : {}),
        ...(row.as_of instanceof Date
          ? { as_of: row.as_of.toISOString().slice(0, 10) }
          : {}),
      }));
      return { data: this.singleRow ? rows[0] || null : rows, error: null };
    } catch (error) {
      console.error("Fixture SQL:", error.message);
      return { data: null, error };
    }
  }
  then(a, b) {
    return this.execute().then(a, b);
  }
}
database = {
  from: (t) => new Query(t),
  rpc: async (name, p) => {
    try {
      if (name === "bridge_shop_voucher_preview") {
        const result = await sql.query("select bridge_shop_voucher_preview($1,$2) as counts", [p.p_business, p.p_run]);
        return { error: null, data: result.rows[0].counts };
      }
      assert.equal(name, "bridge_stage_shop_page");
      await sql.query("select bridge_stage_shop_page($1,$2,$3,$4,$5,$6)", [
        p.p_business,
        p.p_task,
        p.p_job,
        p.p_hash,
        JSON.stringify(p.p_records),
        p.p_summary ? JSON.stringify(p.p_summary) : null,
      ]);
      return { error: null, data: null };
    } catch (error) {
      return { error };
    }
  },
};
const b = randomUUID(),
  u = randomUUID(),
  d = randomUUID(),
  cid = randomUUID(),
  ctx = { businessId: b, userId: u, canManage: true },
  c = {
    id: cid,
    business_id: b,
    provider: "tally",
    display_name: "Fixture",
    device_id: d,
    connection_mode: "bridge_local_http",
    config: {
      company: "Fixture",
      companyGuid: "fixture-guid",
      expectedCompanyGuid: "fixture-guid",
    },
    disconnected_at: null,
  };
const row = (sourceId, name, masterId, data) => ({
  sourceId,
  version: "1",
  name,
  masterId,
  data: { GUID: sourceId, MASTERID: String(masterId), ALTERID: "1", ...data },
});
const sources = {
  groups: [
    row("reserved-group", "Sundry Debtors", -1, {
      NAME: "Sundry Debtors",
      PARENT: "Primary",
    }),
    row("nested-group", "Retail Debtors", 129, {
      NAME: "Retail Debtors",
      PARENT: "Sundry Debtors",
    }),
  ],
  company: [row("fixture-guid", "Fixture", 1, { NAME: "Fixture" })],
  items: [
    row("item", "Item", 1, {
      NAME: "Item",
      CLOSINGBALANCE: "1 pcs",
      BASEUNITS: "pcs",
    }),
  ],
  voucher_types: [
    row("custom-type", "Counter Sale", 1, { NAME: "Counter Sale", PARENT: "Retail Sale" }),
    row("sale-type", "Retail Sale", 2, { NAME: "Retail Sale", PARENT: "Sales" }),
  ],
  vouchers: [
    row("early-sale", "S0", 1, { DATE: "20260901", VOUCHERTYPENAME: "Sales" }),
    row("sale", "S1", 2, { DATE: "20260930", VOUCHERTYPENAME: "Counter Sale" }),
    row("buy", "P1", 3, { DATE: "20261001", VOUCHERTYPENAME: "Purchase" }),
    row("late-sale", "S2", 4, { DATE: "20261002", VOUCHERTYPENAME: "Sales" }),
  ],
  batches: [
    row("batch", "Primary Batch", 0, {
      NAME: "Primary Batch",
      GODOWNNAME: "Main Location",
      CLOSINGBALANCE: "1 pcs",
    }),
  ],
};
async function mirror(job) {
  await sql.query(
    `insert into sync_jobs(id,business_id,connection_id,device_id,operation,category,direction,title,status,is_idempotent,connection_scope,entity_type,entity_id) values($1,$2,$3,$4,'get_shop_data','erp','pull','Shop','running',true,$5,'shop_import',$6) on conflict(id) do update set status='running'`,
    [job.id, b, cid, d, connectionScope(c), job.entity_id],
  );
}
async function runImport(id, drift = false, fromDate) {
  await startShopImport(ctx, cid, id, "2026-10-01", fromDate);
  await startShopImport(ctx, cid, id, "2026-10-01", fromDate);
  for (let turn = 0; turn < 100; turn++) {
    const r = (
      await sql.query("select * from bridge_shop_runs where id=$1", [id])
    ).rows[0];
    if (r.from_date instanceof Date) r.from_date = r.from_date.toISOString().slice(0, 10);
    if (r.as_of instanceof Date) r.as_of = r.as_of.toISOString().slice(0, 10);
    if (r.status !== "reading") return r;
    await Promise.all([advanceShopImport(c, r), advanceShopImport(c, r)]);
    const tasks = (
      await sql.query(
        "select * from bridge_shop_tasks where run_id=$1 and status='queued'",
        [id],
      )
    ).rows;
    for (const task of tasks) {
      const [job] = await store.select("sync_jobs", {
        business_id: b,
        id: task.job_id,
      });
      if (job.status === "completed") continue;
      job.status = "running";
      await mirror(job);
      let reply;
      const q = task.query,
        lower = q.fromDate?.replaceAll("-", "") || "19000101",
        upper = q.asOf.replaceAll("-", ""),
        rows = (sources[q.dataset] || []).filter(v => q.dataset !== "vouchers" ||
          (v.data.DATE >= lower && v.data.DATE <= upper)).filter(
          (v) =>
            !q.to ||
            ((q.from === 0 || v.masterId > q.from) && v.masterId <= q.to),
        );
      if (fromDate && q.dataset === "vouchers") {
        assert.equal(q.fromDate, fromDate, "Both passes and every page retain the range");
        assert(job.request.body.includes('SVFROMDATE TYPE="Date">' + lower + '<'));
        assert(job.request.body.includes('SVTODATE TYPE="Date">' + upper + '<'));
        assert(job.request.body.includes("<FILTERS>BridgeShopPeriod</FILTERS>"));
        if (q.mode === "page") assert.throws(() => validateShopPage(q, {
          tag: "VOUCHER", records: [sources.vouchers[0]],
        }), /historical date range/);
      } else assert.equal(q.fromDate, undefined, "Closing balances and legacy scans retain full history");
      if (q.mode === "summary")
        reply = {
          tag: "BRIDGESHOPSUMMARY",
          records: [],
          summary: {
            count: rows.length,
            maxId: Math.max(0, ...rows.map((r) => r.masterId)),
            versionTotal: String(rows.reduce((total, row) => total + Number(row.version), 0)),
          },
        };
      else
        reply = {
          tag: rows.length ? shopDatasets[q.dataset].tag : "",
          records: rows,
        };
      if (drift && task.task_key === "verify:company:page:0")
        reply = {
          ...reply,
          records: rows.map((v) => ({
            ...v,
            data: { ...v.data, EMAIL: "changed@example.test" },
          })),
        };
      try {
        await stageShopReply(c, job, reply);
        await store.update(
          "sync_jobs",
          { business_id: b, id: job.id },
          { status: "completed" },
        );
      } catch (error) {
        if (!drift) throw error;
      }
    }
  }
  throw Error("Shop scheduler did not finish");
}
(async () => {
  try {
    await sql.exec(
      `create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql as $$select null::uuid$$;create role anon;create role authenticated;create role service_role;create table businesses(id uuid primary key,name text);create table user_profiles(id uuid,user_id uuid,business_id uuid,role text);create table inventory_locations(id uuid primary key,name text);insert into businesses values('${b}','Fixture');insert into auth.users values('${u}');insert into user_profiles(user_id,business_id,role) values('${u}','${b}','owner');`,
    );
    for (const n of [
      "053_threadflo_bridge.sql",
      "058_bridge_identity_baseline.sql",
      "075_bridge_shop_import.sql",
      "20261130021225_bridge_shop_historical_ranges.sql",
    ])
      await sql.exec(
        fs.readFileSync(
          path.join(__dirname, "../supabase/migrations", n),
          "utf8",
        ),
      );
    await sql.query(
      "insert into bridge_devices(id,business_id,name,secret_hash) values($1,$2,'Fixture','none')",
      [d, b],
    );
    await sql.query(
      "insert into erp_connections(id,business_id,provider,display_name,connection_mode,device_id,config) values($1,$2,'tally','Fixture','bridge_local_http',$3,$4)",
      [cid, b, d, JSON.stringify(c.config)],
    );
    await store.insert("erp_connections", c);
    const id = randomUUID(),
      result = await runImport(id);
    assert.equal(result.status, "ready");
    assert.equal(result.report.counts.items, 1);
    assert.equal(
      result.report.counts.groups,
      2,
      "Reserved and custom master IDs are both covered",
    );
    assert.equal(result.report.inventory[0].batches, 1);
    assert.equal(result.report.inventory[0].closing, 1);
    const taskCount = (
      await sql.query(
        "select count(*)::int n from bridge_shop_tasks where run_id=$1",
        [id],
      )
    ).rows[0].n;
    await startShopImport(ctx, cid, id, "2026-10-01");
    assert.equal(
      (
        await sql.query(
          "select count(*)::int n from bridge_shop_tasks where run_id=$1",
          [id],
        )
      ).rows[0].n,
      taskCount,
    );
    const second = await runImport(randomUUID(), true);
    assert.equal(second.status, "conflict");
    assert.match(second.issue, /changed/);
    assert.equal(
      (await sql.query("select count(*)::int n from bridge_shop_heads")).rows[0]
        .n,
      0,
    );
    assert.equal(
      (
        await store.select("sync_jobs", {
          business_id: b,
          is_idempotent: false,
        })
      ).length,
      0,
    );
    await assert.rejects(() => startShopImport(ctx, cid, randomUUID(), "2026-10-01", "2026-10-02"));
    await assert.rejects(() => startShopImport(ctx, cid, randomUUID(), "2026-10-01", "2026-09-31"));
    const ranged = await runImport(randomUUID(), false, "2026-09-30");
    assert.equal(ranged.status, "ready");
    assert.deepEqual(ranged.report.historical, {sales:1,purchases:1,other:0,duplicates:0});
    await assert.rejects(() => startShopImport(ctx, cid, ranged.id, "2026-10-01", "2026-09-29"), /different settings/);
    const approve = async (scan) => (await sql.query(
      "select bridge_approve_shop($1,$2,$3,$4) as approval", [b, scan.id, u, scan.report.hash],
    )).rows[0].approval;
    // A legacy approved snapshot seeds duplicate awareness without altering any old raw evidence.
    assert.equal((await approve(result)).replayed, false);
    await assert.rejects(() => approve(ranged), /shop_history_preview_changed/);
    const retry = await runImport(randomUUID(), false, "2026-09-30");
    assert.deepEqual(retry.report.historical, {sales:1,purchases:1,other:0,duplicates:2});
    assert.notEqual(ranged.report.hash, retry.report.hash);
    assert.equal((await approve(retry)).replayed, false);
    assert.equal((await approve(retry)).replayed, true);
    assert.deepEqual((await sql.query("select source_id from bridge_shop_voucher_versions order by source_id")).rows.map(r=>r.source_id), ["buy","early-sale","sale"]);
    assert.equal((await sql.query("select count(*)::int n from bridge_shop_records where run_id=$1 and dataset='vouchers'",[retry.id])).rows[0].n, 2);
    sources.vouchers[2].version = "2";
    sources.vouchers[2].data.ALTERID = "2";
    const amended = await runImport(randomUUID(), false, "2026-09-30");
    assert.deepEqual(amended.report.historical, {sales:1,purchases:1,other:0,duplicates:1});
    assert.equal((await approve(amended)).replayed, false);
    assert.equal((await sql.query("select count(*)::int n from bridge_shop_voucher_versions")).rows[0].n, 4);
    assert.equal((await store.select("sync_jobs",{business_id:b,is_idempotent:false})).length,0);
    // Earlier scans belonging to other/offline devices cannot consume this
    // device's bounded worker slots and starve a valid local scan.
    for (let n = 0; n < 2; n++) {
      const other = { ...c, id: randomUUID(), device_id: randomUUID() };
      await sql.query("insert into bridge_devices(id,business_id,name,secret_hash) values($1,$2,'Offline','none')", [other.device_id,b]);
      await sql.query("insert into erp_connections(id,business_id,provider,display_name,connection_mode,device_id,config) values($1,$2,'tally','Offline','bridge_local_http',$3,$4)", [other.id,b,other.device_id,JSON.stringify(other.config)]);
      await sql.query("insert into bridge_shop_runs(id,business_id,connection_id,connection_scope,as_of,requested_by,status) values($1,$2,$3,$4,'2026-10-01',$5,'reading')",[randomUUID(),b,other.id,connectionScope(other),u]);
    }
    const localRun = randomUUID();
    await sql.query("insert into bridge_shop_runs(id,business_id,connection_id,connection_scope,as_of,requested_by,status) values($1,$2,$3,$4,'2026-10-01',$5,'reading')",[localRun,b,cid,connectionScope(c),u]);
    store.kind = "supabase";
    try { await pumpShopImports({id:d,business_id:b}); } finally { store.kind = "memory"; }
    assert.equal((await sql.query("select count(*)::int n from bridge_shop_tasks where run_id=$1",[localRun])).rows[0].n,11,"Other devices must not starve this device's scan");
    console.log(
      "Shop orchestration passed: actual SQL staging, complete two-pass scan, parent stock, replay recovery, source drift rejection, device scheduling isolation and zero financial writes",
    );
  } finally {
    await sql.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
