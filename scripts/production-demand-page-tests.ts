import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { productionFixtureDB } from "./production-fixture-db";
async function main() {
  const db = await productionFixtureDB();
  try {
    await db.exec(
      `create role anon;create role authenticated;create role service_role;create table fixture_source(business uuid,entity uuid,source jsonb);create function production_unplanned_demand(uuid,uuid,uuid) returns jsonb language sql stable as $$select coalesce(jsonb_agg(source),'[]'::jsonb) from public.fixture_source where business=$1 and entity=$3$$;`,
    );
    await db.exec(
      await readFile(
        "supabase/migrations/20261125041621_production_bounded_demand_reads.sql",
        "utf8",
      ),
    );
    const business = "79000000-0000-4000-8000-000000000001",
      entity = "79000000-0000-4000-8000-000000000002";
    for (let index = 0; index < 31; index++)
      await db.query("insert into fixture_source values($1,$2,$3)", [
        business,
        entity,
        {
          id: `79000000-0000-4000-8000-${String(100 + index).padStart(12, "0")}`,
          reference: `SO-${index}`,
          revision: 3,
          customer: "Fictional customer",
          sourceKind: "order",
          lines: [
            {
              id: `line-${index}`,
              name: index === 0 ? "100% raw_material" : "Navy kurta",
              code: "CK10",
              quantity: 2,
              unit: "pcs",
              rate: 999,
              price: 999,
              internal_cost: 800,
              instructions: "Original instruction",
              attachmentIds: [],
            },
          ],
        },
      ]);
    const read = async (q = "", offset = 0, store = entity) =>
      (
        await db.query<{ source: any }>(
          "select * from production_demand_page($1,$2,$3,null,$4,$5)",
          [business, business, store, q, offset],
        )
      ).rows.map((row) => row.source);
    assert.equal((await read()).length, 26);
    assert.equal((await read("", 26)).length, 5);
    assert.equal((await read("%")).length, 1);
    assert.equal((await read("_")).length, 1);
    assert.equal((await read("", 0, business)).length, 0);
    assert.equal(JSON.stringify(await read()).includes("internal_cost"), false);
    assert.equal(JSON.stringify(await read()).includes("999"), false);
    assert.equal(
      (await read("%"))[0].lines[0].instructions,
      "Original instruction",
    );
    assert.equal(
      (
        await db.query<{ ok: boolean }>(
          "select has_function_privilege('authenticated','production_demand_page(uuid,uuid,uuid,uuid,text,integer)','execute') ok",
        )
      ).rows[0].ok,
      false,
    );
    console.log(
      "PASS bounded actual SQL source projection: literal search before paging; original IDs/quantities/instructions retained; customer prices and internal costs excluded; entity and private RPC fence.",
    );
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
