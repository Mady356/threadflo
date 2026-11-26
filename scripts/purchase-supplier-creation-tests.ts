import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { retailPurchaseFixture, id } from "./retail-test-fixture";

async function main() {
  const db = await retailPurchaseFixture();
  try {
    await db.exec("alter table external_parties add column notes text;");
    await db.exec(
      await readFile(
        "supabase/migrations/20261124072348_purchase_supplier_creation.sql",
        "utf8",
      ),
    );
    const create = async (
      request: string,
      name = "Literal_% Textiles",
      phone = "+91 90000 12345",
      address = "Surat\nGujarat",
      gstin = "27ABCDE1234F1Z5",
      actor = id(9),
      business = id(1),
      group = id(2),
    ) =>
      (
        await db.query<{ r: Record<string, string> }>(
          "select purchase_create_supplier($1,$2,$3,$4,$5,$6,$7,$8) r",
          [business, group, actor, request, name, phone, address, gstin],
        )
      ).rows[0].r;
    const request = randomUUID(),
      supplier = await create(request);
    assert.deepEqual(supplier, {
      id: request,
      name: "Literal_% Textiles",
      phone: "+91 90000 12345",
      location: "Surat\nGujarat",
      gstin: "27ABCDE1234F1Z5",
    });
    assert.deepEqual(
      await create(request),
      supplier,
      "Exact UUID replay returns actual saved fields",
    );
    for (const fields of [
      ["Changed name", "+91 90000 12345", "Surat\nGujarat", "27ABCDE1234F1Z5"],
      [
        "Literal_% Textiles",
        "different phone",
        "Surat\nGujarat",
        "27ABCDE1234F1Z5",
      ],
      [
        "Literal_% Textiles",
        "+91 90000 12345",
        "Changed address",
        "27ABCDE1234F1Z5",
      ],
      [
        "Literal_% Textiles",
        "+91 90000 12345",
        "Surat\nGujarat",
        "29ABCDE1234F1Z5",
      ],
    ])
      await assert.rejects(
        create(request, ...(fields as [string, string, string, string])),
        /supplier_request_conflict/,
      );
    await assert.rejects(
      create(randomUUID(), "literal_% textiles", "", "", ""),
      /supplier_duplicate/,
      "Name comparison is normalized and literal, never LIKE wildcards",
    );
    await assert.rejects(
      create(
        randomUUID(),
        "Different printed supplier",
        "",
        "",
        "27ABCDE1234F1Z5",
      ),
      /supplier_duplicate/,
      "GSTIN prevents a fresh UUID bypass",
    );
    const historical = randomUUID();
    await db.query(
      "insert into external_parties(id,business_group_id,name,party_type,gstin,metadata) values($1,$2,$3,$4,$5,$6)",
      [
        historical,
        id(2),
        "Literal_% Textiles",
        "manufacturer",
        "27ABCDE1234F1Z5",
        { historical: true },
      ],
    );
    assert.deepEqual(
      await create(request),
      supplier,
      "Existing UUID replay precedes historical duplicate checks",
    );
    await assert.rejects(
      create(randomUUID()),
      /supplier_duplicate/,
      "Historical ambiguity requires selecting a saved supplier, never automatic merge",
    );
    const preserved = (
      await db.query<{ metadata: unknown }>(
        "select metadata from external_parties where id=$1",
        [historical],
      )
    ).rows[0];
    assert.deepEqual(preserved.metadata, { historical: true });
    assert.equal(
      (
        await db.query(
          "select id from external_parties where gstin='27ABCDE1234F1Z5'",
        )
      ).rows.length,
      2,
      "No historical identity was merged or added by rejected requests",
    );
    const agent = randomUUID();
    await db.query(
      "insert into external_parties(id,business_group_id,name,party_type) values($1,$2,$3,$4)",
      [agent, id(2), "Agent existing", "other"],
    );
    await assert.rejects(
      create(agent, "Agent existing", "", "", ""),
      /supplier_request_conflict/,
      "A non-supplier UUID cannot be adopted as a supplier replay",
    );
    await db.exec(
      `insert into user_profiles values('${id(90)}','${id(1)}','viewer');insert into businesses values('${id(91)}');insert into business_groups values('${id(92)}','${id(91)}');insert into user_profiles values('${id(93)}','${id(91)}','owner');`,
    );
    await assert.rejects(
      create(randomUUID(), "Denied", "", "", "", id(90)),
      /not_authorised/,
    );
    await assert.rejects(
      create(randomUUID(), "Denied", "", "", "", id(9), id(1), id(92)),
      /not_authorised/,
      "Group must belong to the actor business",
    );
    const separate = await create(
      randomUUID(),
      "Literal_% Textiles",
      "",
      "",
      "27ABCDE1234F1Z5",
      id(93),
      id(91),
      id(92),
    );
    assert.notEqual(
      separate.id,
      supplier.id,
      "Different businesses retain distinct supplier identities",
    );
    await assert.rejects(
      create(separate.id, "Literal_% Textiles", "", "", "27ABCDE1234F1Z5"),
      /supplier_request_conflict/,
      "A foreign UUID never returns another business supplier",
    );
    await assert.rejects(create(randomUUID(), ""), /invalid_supplier/);
    const permissions = (
      await db.query<{
        invoker: boolean;
        anon: boolean;
        member: boolean;
        service: boolean;
      }>(
        "select not p.prosecdef invoker,has_function_privilege('anon',p.oid,'execute') anon,has_function_privilege('authenticated',p.oid,'execute') member,has_function_privilege('service_role',p.oid,'execute') service from pg_proc p where p.oid='public.purchase_create_supplier(uuid,uuid,uuid,uuid,text,text,text,text)'::regprocedure",
      )
    ).rows[0];
    assert.deepEqual(permissions, {
      invoker: true,
      anon: false,
      member: false,
      service: true,
    });
    console.log(
      "PASS Purchase supplier creation: actual fields, exact replay before historical duplicates, changed-request/role/business guards, literal normalized name/GST duplicate rejection, no auto-merge and service-only invoker ACL. Native concurrency is verified separately.",
    );
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
