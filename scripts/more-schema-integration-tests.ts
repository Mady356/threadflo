/** Opt-in real PostgreSQL checks against an isolated, fully migrated fixture. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
const url = process.env.THREADFLO_MORE_TEST_DATABASE_URL || "";
async function main() {
  const parsed = new URL(url);
  assert(
    process.env.NODE_ENV !== "production" &&
      ["localhost", "127.0.0.1"].includes(parsed.hostname) &&
      parsed.pathname === "/threadflo_intelligence_redesign_test",
    "Only the new private full-schema fixture is allowed",
  );
  const db = new Pool({ connectionString: url });
  const business = randomUUID(),
    group = randomUUID(),
    entity = randomUUID(),
    other = randomUUID(),
    actor = randomUUID(),
    location = randomUUID(),
    second = randomUUID(),
    product = randomUUID(),
    stock = randomUUID(),
    party = randomUUID();
  try {
    await db.query("insert into auth.users(id,email) values($1,$2)", [
      actor,
      `more-${actor}@example.invalid`,
    ]);
    await db.query("insert into businesses(id,name) values($1,$2)", [
      business,
      "Isolated non-demo fixture",
    ]);
    await db.query(
      "insert into business_groups(id,name,auth_business_id,is_demo) values($1,$2,$3,false)",
      [group, "Isolated non-demo fixture", business],
    );
    await db.query(
      "insert into user_profiles(user_id,business_id,full_name,role) values($1,$2,$3,$4)",
      [actor, business, "Fixture owner", "owner"],
    );
    for (const [id, name] of [
      [entity, "Main fixture branch"],
      [other, "Other fixture branch"],
    ])
      await db.query(
        "insert into company_entities(id,business_group_id,name,legal_name,address) values($1,$2,$3,$4,$5)",
        [id, group, name, "Recorded legal entity", "Recorded address"],
      );
    for (const [id, name] of [
      [location, "Main fixture godown"],
      [second, "Second fixture godown"],
    ])
      await db.query(
        "insert into inventory_locations(id,business_group_id,company_entity_id,name,location_type) values($1,$2,$3,$4,'godown')",
        [id, group, entity, name],
      );
    await db.query(
      "insert into products(id,sku,title,category,status,product_type,business_group_id,current_entity_id,origin_entity_id,metadata) values($1::uuid,$1::text,$2,'kurta','active','item',$3,$4,$4,$5)",
      [
        product,
        "Fixture cotton kurta",
        group,
        entity,
        {
          business_product_code: "QA-CK18",
          unit: "pcs",
          colour: "Navy",
          size: "M",
        },
      ],
    );
    await db.query(
      "insert into inventory_units(id,product_id,company_entity_id,location_id,sku,barcode,quantity,status,metadata) values($1,$2,$3,$4,'QA-CK18','QA-UF-001',4,'in_stock','{}')",
      [stock, product, entity, location],
    );
    const read = async () =>
      (
        await db.query<any>("select more_business_profile($1,$2,$3,$4) r", [
          business,
          group,
          entity,
          actor,
        ])
      ).rows[0].r;
    const profile = await read();
    assert.equal(profile.gstStatus, "Not set");
    assert.equal(
      (
        await db.query("select is_demo from business_groups where id=$1", [
          group,
        ])
      ).rows[0].is_demo,
      false,
    );
    const operation = randomUUID(),
      request = {
        ...profile,
        businessName: "Changed workspace only",
        defaultGodown: second,
      };
    const save = async (revision = 0, op = operation, p = request) =>
      (
        await db.query<any>(
          "select save_more_business_profile($1,$2,$3,$4,$5,$6,$7) r",
          [business, group, entity, actor, op, revision, p],
        )
      ).rows[0].r;
    const saved = await save();
    assert.equal(saved.legalName, "Recorded legal entity");
    assert.equal(saved.defaultGodown, second);
    assert.deepEqual(await save(), saved);
    await assert.rejects(save(0, randomUUID()), /profile_revision_changed/);
    const payload = {
      name: "Fixture supplier",
      phone: "+91 90000 00498",
      gstin: "",
      location: "",
      notes: "",
      metadata: { gstRegistration: "Not set" },
    };
    const contactOp = randomUUID(),
      create = async () =>
        (
          await db.query<any>(
            "select save_more_contact($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) r",
            [
              business,
              group,
              entity,
              actor,
              contactOp,
              party,
              "",
              "supplier",
              payload,
              "QA-SUP-01",
              "[]",
            ],
          )
        ).rows[0].r;
    const created = await create();
    assert.equal(created.metadata.gstRegistration, "Not set");
    assert.deepEqual(await create(), created);
    assert.equal(
      (
        await db.query<any>("select more_contact_candidates($1,$2,$3,$4) r", [
          group,
          "Another name",
          "9000000498",
          "",
        ])
      ).rows[0].r[0].id,
      party,
    );
    const history = (
      await db.query<any>(
        "select more_movement_history($1,$2,null,$3,$4,0) r",
        [group, entity, product, ""],
      )
    ).rows[0].r;
    assert.deepEqual(
      history.rows,
      [],
      "No movement is fabricated for fixture stock without a source event",
    );
    const stockRows = (
      await db.query<any>("select more_location_stock($1,$2,$3,$4,0) r", [
        group,
        entity,
        location,
        "QA-CK18",
      ])
    ).rows[0].r;
    assert.equal(stockRows.rows[0].available, 4);
    await assert.rejects(
      db.query("select more_location_stock($1,$2,$3,$4,0)", [
        group,
        other,
        location,
        "",
      ]),
      /more_scope_denied/,
    );
    const variants = (
      await db.query<any>("select more_variant_facts($1,$2,$3) r", [
        group,
        entity,
        product,
      ])
    ).rows[0].r;
    assert.equal(variants[0].available, 4);
    assert.equal(variants[0].size, "M");
    const journey = (
      await db.query<any>("select more_stock_journey($1,$2,$3) r", [
        group,
        entity,
        product,
      ])
    ).rows[0].r;
    assert.deepEqual(journey.branches, []);
    assert.equal(
      journey.stock.locations.find((row: any) => row.id === location).available,
      4,
    );
    const priceContext = (
      await db.query<any>("select item_master_context($1,$2,$3,$4) r", [
        business,
        group,
        entity,
        product,
      ])
    ).rows[0].r;
    assert.equal(
      priceContext.price.editable,
      false,
      "Legacy unpriced pieces cannot silently inherit a changed default",
    );
    assert.equal(priceContext.wholesale.editable, false);
    for (const action of ["price", "wholesale_price"])
      await assert.rejects(
        db.query("select item_master_command($1,$2,$3,$4,$5,$6)", [
          business,
          group,
          actor,
          entity,
          randomUUID(),
          { action, product, revision: 0, amount: 1200 },
        ]),
        /catalogue_price_scope/,
      );
    const future = randomUUID();
    await db.query(
      "insert into products(id,sku,title,category,status,product_type,business_group_id,current_entity_id,origin_entity_id,metadata) values($1::uuid,$1::text,'Future-only fixture','kurta','active','item',$2,$3,$3,'{}')",
      [future, group, entity],
    );
    await db.query("select item_master_command($1,$2,$3,$4,$5,$6)", [
      business,
      group,
      actor,
      entity,
      randomUUID(),
      { action: "price", product: future, revision: 0, amount: 1200 },
    ]);
    assert.equal(
      (
        await db.query<any>("select item_master_context($1,$2,$3,$4) r", [
          business,
          group,
          entity,
          future,
        ])
      ).rows[0].r.price.amount,
      1200,
    );
    assert.equal(
      (
        await db.query(
          "select selling_price from inventory_units where id=$1",
          [stock],
        )
      ).rows[0].selling_price,
      null,
      "No legacy piece price was written",
    );
    assert.equal(
      Number(
        (
          await db.query(
            "select quantity,location_id,barcode from inventory_units where id=$1",
            [stock],
          )
        ).rows[0].quantity,
      ),
      4,
    );
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from inventory_movements where product_id=$1",
          [product],
        )
      ).rows[0].n,
      0,
    );
    console.log(
      "PASS real PostgreSQL/full canonical schema: non-demo fictional business and branch, nullable GST unknown, atomic legal/display/default edits, revisions/replay, audited contact creation, normalised duplicate lookup, scoped stock/variants/journey, and no fabricated inventory events.",
    );
  } finally {
    await db.end();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
