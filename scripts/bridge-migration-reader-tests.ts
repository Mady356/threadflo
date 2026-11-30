/** Actual durable source-reader + real isolated PostgreSQL; only provider HTTP is simulated. */
import { Pool } from "pg";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { startZohoHistory } from "../lib/bridge/migration/source-reader";
import { zohoHistoryResources } from "../lib/bridge/migration/zoho-history";
import type { AccountingConnection } from "../lib/integrations/accounting/types";
const url = process.env.THREADFLO_MIGRATION_TEST_DATABASE_URL;
if (
  !url ||
  process.env.NODE_ENV === "production" ||
  !["localhost", "127.0.0.1"].includes(new URL(url).hostname) ||
  !/^\/threadflo_(intelligence_redesign_test|migration_isolated_[a-z0-9_]+)$/.test(
    new URL(url).pathname,
  )
)
  throw Error("Disposable loopback database required");
const pool = new Pool({ connectionString: url });
const q = (sql: string, args: any[] = []) => pool.query(sql, args);
const ident = (name: string) => {
  assert.match(name, /^[a-z_]+$/);
  return '"' + name + '"';
};
const value = (v: any) => (v && typeof v === "object" ? JSON.stringify(v) : v);
class Query {
  table: string;
  w: string[] = [];
  args: any[] = [];
  columns = "*";
  orderBy = "";
  cap = 0;
  singleRow = false;
  mode = "select";
  rows: any[] = [];
  options: any;
  constructor(table: string) {
    this.table = table;
  }
  select(columns = "*") {
    this.columns = columns;
    return this;
  }
  eq(key: string, v: any) {
    this.args.push(value(v));
    this.w.push(ident(key) + "=$" + this.args.length);
    return this;
  }
  order(key: string, { ascending = true } = {}) {
    this.orderBy = ident(key) + (ascending ? " asc" : " desc");
    return this;
  }
  limit(n: number) {
    this.cap = n;
    return this;
  }
  single() {
    this.singleRow = true;
    return this;
  }
  maybeSingle() {
    return this.single();
  }
  upsert(rows: any, options: any) {
    this.mode = "upsert";
    this.rows = Array.isArray(rows) ? rows : [rows];
    this.options = options;
    return this;
  }
  update(row: any) {
    this.mode = "update";
    this.rows = [row];
    return this;
  }
  async execute() {
    try {
      let sql = "",
        args = [...this.args];
      const where = this.w.length ? " where " + this.w.join(" and ") : "";
      if (this.mode === "select")
        sql =
          "select " +
          (this.columns === "*"
            ? "*"
            : this.columns.split(",").map(ident).join(",")) +
          " from " +
          ident(this.table) +
          where +
          (this.orderBy ? " order by " + this.orderBy : "") +
          (this.cap ? " limit " + this.cap : "");
      else if (this.mode === "update") {
        const fields = Object.entries(this.rows[0]).map(([k, v]) => {
          args.push(value(v));
          return ident(k) + "=$" + args.length;
        });
        sql =
          "update " +
          ident(this.table) +
          " set " +
          fields.join(",") +
          where +
          " returning *";
      } else {
        const columns = Object.keys(this.rows[0]),
          slots = this.rows.map(
            (r) =>
              "(" +
              columns
                .map((k) => {
                  args.push(value(r[k]));
                  return "$" + args.length;
                })
                .join(",") +
              ")",
          );
        sql =
          "insert into " +
          ident(this.table) +
          "(" +
          columns.map(ident).join(",") +
          ") values " +
          slots.join(",") +
          " on conflict(" +
          this.options.onConflict.split(",").map(ident).join(",") +
          ") do nothing returning *";
      }
      const rows = (await q(sql, args)).rows;
      return { data: this.singleRow ? rows[0] || null : rows, error: null };
    } catch (error) {
      return { data: null, error };
    }
  }
  then(resolve: any, reject: any) {
    return this.execute().then(resolve, reject);
  }
}
const database = {
  from: (t: string) => new Query(t),
  rpc: async (name: string, args: Record<string, any>) => {
    try {
      ident(name);
      const slots = Object.keys(args)
          .map((k, i) => ident(k) + "=>$" + (i + 1))
          .join(","),
        call = name + "(" + slots + ")";
      const rows = (
        await q(
          name === "bridge_zoho_read_claim"
            ? "select to_jsonb(v) r from " + call + " v"
            : "select " + call + " r",
          Object.values(args).map(value),
        )
      ).rows;
      return {
        data:
          name === "bridge_zoho_read_claim" ? rows.map((r) => r.r) : rows[0]?.r,
        error: null,
      };
    } catch (error) {
      return { data: null, error };
    }
  },
};
async function main() {
  const fixture = (
    await q(
      "select m.business_id,p.user_id from bridge_migration_companies m join user_profiles p on p.business_id=m.business_id where m.provider='tally' and p.role='owner' limit 1",
    )
  ).rows[0];
  assert(fixture, "Run the synthetic migration DB suite first");
  const b = fixture.business_id,
    u = fixture.user_id;
  const c = (
    await q(
      "insert into accounting_connections(business_id,provider,status,provider_organization_id,api_domain,accounts_server) values($1,'zoho_books','connected','700','https://www.zohoapis.in','https://accounts.zoho.in') on conflict(business_id,provider) do update set provider_organization_id='700',status='connected' returning *",
      [b],
    )
  ).rows[0] as AccountingConnection;
  const ctx = {
    businessId: b,
    userId: u,
    userName: "Synthetic reader owner",
    businessName: "Synthetic",
    role: "owner",
    canManage: true,
    canOperate: true,
  };
  let posts = 0,
    reads = 0,
    drift = false,
    detail = 0;
  const api = {
    post: async () => {
      posts++;
      throw Error("No native write is authorized by a source read");
    },
    list: async () => {
      throw Error(
        "The durable reader must not drain the entire provider list in one call",
      );
    },
    get: async (path: string, query?: Record<string, any>) => {
      reads++;
      await new Promise((resolve) => setTimeout(resolve, 3));
      if (path === "/organizations")
        return {
          organizations: [
            {
              organization_id: "700",
              name: "Synthetic read-only organization",
            },
          ],
        };
      const descriptor = zohoHistoryResources.find((r) =>
        path.startsWith("/" + r[0]),
      );
      assert(descriptor, "Unexpected provider resource");
      const [resource, object, idKey] = descriptor!;
      if (path === "/" + resource) {
        return {
          [resource]:
            resource === "invoices"
              ? query?.page === 1
                ? [{ [idKey]: "701" }]
                : [{ [idKey]: "702" }]
              : [],
          page_context: {
            has_more_page: resource === "invoices" && query?.page === 1,
          },
        };
      }
      detail++;
      const id = path.split("/").at(-1)!;
      return {
        [object]: {
          [idKey]: id,
          invoice_number: "ORIGINAL-" + id,
          custom_native_field: "retained",
          last_modified_time: drift ? String(detail) : "v1",
        },
      };
    },
  };
  const capture = randomUUID();
  let result = await startZohoHistory(ctx, capture, database as any, {
    connection: c,
    api,
    budgetMs: 10,
  });
  assert.equal(
    result.status,
    "reading",
    "A short request retains a checkpoint rather than publishing a partial capture",
  );
  let resumes = 0;
  while (result.status === "reading" && resumes++ < 40)
    result = await startZohoHistory(ctx, capture, database as any, {
      connection: c,
      api,
      budgetMs: 15,
    });
  assert.equal(result.status, "published");
  assert(resumes > 1);
  assert.equal(posts, 0);
  assert.equal(
    (
      await q(
        "select count(*)::int n from bridge_history_documents where company_id=(select company_id from bridge_history_captures where id=$1)",
        [capture],
      )
    ).rows[0].n,
    3,
  );
  const before = reads;
  assert.equal(
    (
      await startZohoHistory(ctx, capture, database as any, {
        connection: c,
        api,
      })
    ).status,
    "published",
  );
  assert.equal(
    reads,
    before,
    "Published capture retries make no provider request",
  );
  drift = true;
  const changed = randomUUID();
  let failed = false;
  try {
    for (let n = 0; n < 40; n++) {
      const r = await startZohoHistory(ctx, changed, database as any, {
        connection: c,
        api,
        budgetMs: 15,
      });
      if (r.status === "conflict") break;
    }
  } catch {
    failed = true;
  }
  assert(failed, "Source drift must fail closed");
  assert.equal(
    (
      await q("select status from bridge_history_captures where id=$1", [
        changed,
      ])
    ).rows[0].status,
    "conflict",
  );
  assert.equal(posts, 0);
  assert.equal(
    (
      await q(
        "select head_capture from bridge_migration_companies where id=(select company_id from bridge_history_captures where id=$1)",
        [capture],
      )
    ).rows[0].head_capture,
    capture,
    "Drift never replaces the previously published snapshot",
  );
  console.log(
    `PASS actual resumable reader + PostgreSQL: ${resumes} request continuations, paged full details, stable replay, two-pass drift rejection, retained old head and zero POSTs. Provider HTTP simulated.`,
  );
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
