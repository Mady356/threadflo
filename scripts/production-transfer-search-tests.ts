import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { productionFixtureDB } from "./production-fixture-db";
const id = (n: number) =>
  `76000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = await productionFixtureDB();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
 create table inventory_locations(id uuid primary key,company_entity_id uuid,name text);
 create table inventory_units(id uuid primary key,company_entity_id uuid,barcode text);
 create table godown_transfers(id uuid primary key,business_id uuid,company_entity_id uuid,created_by uuid,status text,document jsonb,updated_at timestamptz);
 insert into inventory_locations values('${id(10)}','${id(2)}','Main Godown'),('${id(11)}','${id(2)}','Showroom'),('${id(12)}','${id(3)}','Foreign location');`);
    await db.exec(
      await readFile(
        "supabase/migrations/20261125024447_production_transfer_search.sql",
        "utf8",
      ),
    );
    const insert = async (
      index: number,
      status = "in_transit",
      business = id(1),
      entity = id(2),
      actor = id(4),
      to = id(11),
      name = "Cotton kurta",
    ) => {
      const document = {
        id: id(index),
        reference: `TR-${index}`,
        from: id(10),
        to,
        lines: [{ name, code: "CK18", quantity: 2, stockId:id(500), custodyId:id(501) }],
      };
      await db.query(
        "insert into godown_transfers values($1,$2,$3,$4,$5,$6,$7)",
        [
          id(index),
          business,
          entity,
          actor,
          status,
          document,
          `2026-11-18T12:${String(index % 60).padStart(2, "0")}:00Z`,
        ],
      );
    };
    for (let index = 100; index < 132; index++) await insert(index);
    await insert(140, "arrived");
    await insert(141, "draft");
    await insert(142, "draft", id(1), id(2), id(5));
    await insert(143, "arrived", id(9));
    await insert(144, "arrived", id(1), id(3), id(4), id(12));
    await insert(145, "arrived", id(1), id(2), id(4), id(12));
    await insert(
      146,
      "in_transit",
      id(1),
      id(2),
      id(4),
      id(11),
      "100% raw_material",
    );
    const search = async (query = "", state = "active", offset = 0) =>
      (
        await db.query<{ document: any }>(
          "select * from production_transfer_search($1,$2,$3,$4,$5,$6)",
          [id(1), id(2), id(4), query, state, offset],
        )
      ).rows.map((row) => row.document);
    assert.equal(
      (await search("TR-100")).length,
      1,
      "Search before page limit finds an older match",
    );
    assert.equal((await search()).length, 26);
    assert.equal((await search("", "active", 26)).length, 8);
    assert.deepEqual(
      (await search("", "completed")).map((row) => row.id),
      [id(140)],
      "Completed only, business/entity/destination scoped",
    );
    assert.equal((await search("TR-141")).length, 1);
    assert.equal(
      (await search("TR-142")).length,
      0,
      "Other actor draft is not readable",
    );
    assert.equal(
      (await search("%")).length,
      1,
      "Percent is literal, not a wildcard",
    );
    assert.equal((await search("_")).length, 1);
    assert.equal((await search("Showroom")).length, 26);
    assert.equal((await search("unavailable")).length, 0);
    await db.exec(`insert into inventory_units values('${id(500)}','${id(2)}','UF-ORIGINAL-TEST'),('${id(501)}','${id(3)}','UF-FOREIGN-TEST');`);
    assert.equal((await search("UF-ORIGINAL-TEST")).length,26,"Original permanent barcode is searchable after dispatch");
    assert.equal((await search("UF-FOREIGN-TEST")).length,0,"A linked foreign stock ID does not leak its barcode");
    assert.equal(
      (
        await db.query<{ ok: boolean }>(
          `select has_function_privilege('authenticated','production_transfer_search(uuid,uuid,uuid,text,text,integer)','execute') ok`,
        )
      ).rows[0].ok,
      false,
    );
    assert.equal(
      (
        await db.query<{ ok: boolean }>(
          `select has_function_privilege('anon','production_transfer_search(uuid,uuid,uuid,text,text,integer)','execute') ok`,
        )
      ).rows[0].ok,
      false,
    );
    assert.equal(
      (
        await db.query<{ prosecdef: boolean }>(
          `select prosecdef from pg_proc where oid='production_transfer_search(uuid,uuid,uuid,text,text,integer)'::regprocedure`,
        )
      ).rows[0].prosecdef,
      false,
      "Read function is invoker, not an RLS bypass",
    );
    console.log(
      "PASS actual SQL transfer search: literal filtering before paging; active/completed, business/entity/location/actor fences; private invoker privileges.",
    );
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
