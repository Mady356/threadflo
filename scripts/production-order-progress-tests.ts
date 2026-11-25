import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { productionFixtureDB } from "./production-fixture-db";
const id = (n: number) =>
  `78000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = await productionFixtureDB();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
 create table production_orders(id uuid primary key,business_id uuid,business_group_id uuid,company_entity_id uuid,document jsonb,created_at timestamptz default now());
 create table production_jobs(id uuid primary key,business_group_id uuid,company_entity_id uuid,workspace jsonb);
 create table inventory_units(id uuid primary key,quantity numeric);insert into inventory_units values('${id(9)}',10);`);
    await db.exec(
      await readFile(
        "supabase/migrations/20261125032830_production_order_progress_reads.sql",
        "utf8",
      ),
    );
    const doc = {
      id: id(10),
      entity: id(3),
      reference: "PRD-10",
      name: "Navy batch",
      status: "planned",
      items: [
        { id: id(11), description: "Navy kurta", quantity: 4, unit: "pcs" },
      ],
    };
    await db.query(
      "insert into production_orders(id,business_id,business_group_id,company_entity_id,document) values($1,$2,$3,$4,$5)",
      [id(10), id(1), id(2), id(3), doc],
    );
    const page = async (state = "active", query = "", entity = id(3)) =>
      (
        await db.query<{ document: any; progress: any }>(
          "select * from production_order_progress_page($1,$2,$3,null,$4,$5,0)",
          [id(1), id(2), entity, query, state],
        )
      ).rows;
    assert.equal((await page())[0].progress.state, "planned");
    assert.equal((await page())[0].progress.items[0].remaining, 4);
    const job: {
      status: string;
      orderGroups: { id: string; orderId: string }[];
      outputs: {
        orderGroupId: string;
        orderItemId?: string;
        returned: number;
      }[];
    } = {
      status: "draft",
      orderGroups: [{ id: id(21), orderId: doc.id }],
      outputs: [],
    };
    await db.query("insert into production_jobs values($1,$2,$3,$4)", [
      id(20),
      id(2),
      id(3),
      job,
    ]);
    assert.equal(
      (await page())[0].progress.issues,
      0,
      "Draft issue is not work started",
    );
    job.status = "completed";
    await db.query("update production_jobs set workspace=$1 where id=$2", [
      job,
      id(20),
    ]);
    assert.equal((await page())[0].progress.state, "in_progress");
    assert.equal(
      (await page())[0].progress.items[0].remaining,
      4,
      "Unchanged material-only return / issue closure never fulfils the plan",
    );
    job.outputs = [{ orderGroupId: id(21), orderItemId: id(11), returned: 2 }];
    await db.query("update production_jobs set workspace=$1 where id=$2", [
      job,
      id(20),
    ]);
    assert.equal((await page())[0].progress.items[0].received, 2);
    assert.equal((await page())[0].progress.items[0].remaining, 2);
    await db.query("insert into production_jobs values($1,$2,$3,$4)", [
      id(30),
      id(2),
      id(3),
      {
        ...job,
        outputs: [{ orderGroupId: id(21), orderItemId: id(11), returned: 2 }],
      },
    ]);
    assert.equal((await page()).length, 0);
    assert.equal((await page("completed"))[0].progress.state, "completed");
    assert.equal(
      (await page("completed"))[0].progress.items[0].received,
      4,
      "Cumulative actual output across issues, not receipt count",
    );
    await db.query("update production_jobs set workspace=$1 where id=$2", [
      { ...job, outputs: [{ orderGroupId: id(21), returned: 1 }] },
      id(30),
    ]);
    assert.equal((await page())[0].progress.state, "needs_review");
    assert.equal(
      (await page())[0].progress.items[0].received,
      2,
      "Unattributed historical output is never guessed into an item",
    );
    assert.equal((await page("active", "Navy")).length, 1);
    await db.query("update production_jobs set workspace=$1 where id=$2",[{...job,outputs:[{orderGroupId:id(21),orderItemId:id(11),returned:3}]},id(30)]);
    assert.equal((await page())[0].progress.state,"needs_review","Historical overproduction is not silently accepted as fulfilled");
    assert.equal((await page("active", "%")).length, 0, "Literal search");
    assert.equal((await page("active", "", id(4))).length, 0);
    assert.equal(
      (
        await db.query<{ n: number }>(
          "select quantity::float n from inventory_units",
        )
      ).rows[0].n,
      10,
      "Projection never creates or changes stock",
    );
    assert.equal(
      (
        await db.query<{ ok: boolean }>(
          `select has_function_privilege('authenticated','production_order_progress_page(uuid,uuid,uuid,uuid,text,text,integer)','execute') ok`,
        )
      ).rows[0].ok,
      false,
    );
    assert.equal(
      (
        await db.query<{ prosecdef: boolean }>(
          `select prosecdef from pg_proc where oid='production_order_progress_page(uuid,uuid,uuid,uuid,text,text,integer)'::regprocedure`,
        )
      ).rows[0].prosecdef,
      false,
    );
    console.log(
      "PASS actual SQL plan progress: planning/issue closure not output; exact partial/cross-issue cumulative fulfilment; ambiguous history needs review; active/completed/store/literal filters; no stock effects; private invoker read.",
    );
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
