import { newVoucher } from "../lib/threadflo/data";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import {
  contactGstStatus,
  validateContactGst,
} from "../lib/threadflo/contact-gst";
import { connectionPresentation } from "../lib/threadflo/more-connections";
import {
  safeMoreReturn,
  movementQuantity,
  movementPlace,
} from "../lib/threadflo/more-stock";
const id = (n: number) =>
  `77000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const defaults = {
    companyEntities: [{ id: id(3), gstin: "", default_godown_id: id(7) }],
    locations: [
      { id: id(7), company_entity_id: id(3) },
      { id: id(8), company_entity_id: id(3) },
      { id: id(9), company_entity_id: id(4) },
    ],
    activeEntityId: id(3),
    activeUser: { id: id(5) },
  };
  const existing = newVoucher(defaults, "pe");
  defaults.companyEntities[0].default_godown_id = id(8);
  assert.equal(newVoucher(defaults, "pe").h.godown, id(8));
  assert.equal(
    existing.h.godown,
    id(7),
    "Changing a default cannot rewrite an already constructed document",
  );
  defaults.companyEntities[0].default_godown_id = id(9);
  assert.equal(
    newVoucher(defaults, "pe").h.godown,
    id(7),
    "A different branch location cannot become the prefill",
  );

  assert.equal(contactGstStatus(), "Not set");
  assert.equal(contactGstStatus({}), "Not set");
  assert.equal(contactGstStatus({ gstRegistration: null }), "Not set");
  assert.equal(
    contactGstStatus({ gstRegistration: "Unregistered" }),
    "Unregistered",
  );
  assert.match(validateContactGst("Registered", "", ""), /require a GSTIN/);
  assert.match(validateContactGst("Registered", "bad", ""), /GSTIN/);
  assert.equal(validateContactGst("Registered", "27ABCDE1234F1Z5", "27"), "");
  assert.match(
    validateContactGst("Registered", "27ABCDE1234F1Z5", "19"),
    /state/,
  );
  assert.equal(validateContactGst("Unregistered", "", ""), "");
  assert.equal(validateContactGst("Not set", "", ""), "");
  assert.equal(
    validateContactGst(
      "Not set",
      "legacy unreviewed text",
      "",
      "legacy unreviewed text",
    ),
    "",
  );
  assert.match(
    validateContactGst("Not set", "27ABCDE1234F1Z5", ""),
    /Registered/,
  );
  assert.equal(
    validateContactGst("Not set", "27ABCDE1234F1Z5", "", "27ABCDE1234F1Z5"),
    "",
  );
  assert.deepEqual([0, 1, 3, 4, 9].map(connectionPresentation), [
    "empty",
    "inline",
    "inline",
    "directory",
    "directory",
  ]);
  assert.equal(safeMoreReturn("https://evil.test/more", "/more"), "/more");
  assert.equal(safeMoreReturn("//evil.test/more", "/more"), "/more");
  assert.equal(
    safeMoreReturn("/more/production?tab=issues&q=CK18", "/more"),
    "/more/production?tab=issues&q=CK18",
  );
  const db = new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
 create table businesses(id uuid primary key,name text);create table business_groups(id uuid primary key,auth_business_id uuid,name text);
 create table company_entities(id uuid primary key,business_group_id uuid,name text,legal_name text,address text,gstin text,gst_registration_review jsonb,updated_at timestamptz);
 create table user_profiles(user_id uuid,business_id uuid,role text);create table entity_access(user_id uuid,company_entity_id uuid,permissions jsonb);
 create table inventory_locations(id uuid primary key,company_entity_id uuid,name text,location_type text);
 create table products(id uuid primary key,business_group_id uuid,current_entity_id uuid,current_location_id uuid,parent_product_id uuid,title text,internal_code text,barcode text,category text,status text,metadata jsonb);
 create table inventory_units(id uuid primary key,product_id uuid,company_entity_id uuid,location_id uuid,quantity numeric,status text,metadata jsonb);
 create table inventory_movements(id uuid primary key,business_group_id uuid,product_id uuid,from_entity_id uuid,to_entity_id uuid,from_location_id uuid,to_location_id uuid,movement_type text,quantity numeric,created_at timestamptz,related_entity_id uuid,related_entity_type text,created_by uuid);
 create table employee_records(id uuid primary key,business_group_id uuid,company_entity_id uuid);
 create table raw_data_events(id uuid primary key,business_group_id uuid,entity_type text,entity_id uuid,event_type text,created_at timestamptz,actor_user_id uuid,normalized_payload jsonb,raw_payload jsonb);
 create table external_parties(id uuid primary key,business_group_id uuid,name text,party_type text,phone text,gstin text,location text,notes text,metadata jsonb,supplier_code text,created_at timestamptz default now(),updated_at timestamptz default now());
 create table purchase_entries(id uuid primary key,business_group_id uuid,company_entity_id uuid,invoice_number text);
 create table sales_visits(id uuid primary key,business_id uuid,company_entity_id uuid,document jsonb);
 create table sale_entries(id uuid primary key,business_group_id uuid,company_entity_id uuid,invoice_number text,sales_visit_id uuid,customer_name text,total numeric,status text,sale_date date,created_at timestamptz);
 create table production_jobs(id uuid primary key,business_group_id uuid,company_entity_id uuid,workspace jsonb,status text);
 create table job_issue_slips(id uuid primary key,job_id uuid,slip_number text,created_at timestamptz,workspace_lines jsonb);
 create table job_receive_records(id uuid primary key,job_id uuid,created_at timestamptz,workspace_lines jsonb);
 create table godown_transfers(id uuid primary key,business_id uuid,business_group_id uuid,company_entity_id uuid,status text,created_at timestamptz,document jsonb);
 create table production_orders(id uuid primary key,business_id uuid,business_group_id uuid,company_entity_id uuid,created_at timestamptz,document jsonb);
 create table purchase_returns(id uuid,purchase_entry_id uuid);create table sales_returns(id uuid,sale_id uuid);
 insert into businesses values('${id(1)}','Fixture workspace');insert into business_groups values('${id(2)}','${id(1)}','Fixture workspace');
 insert into company_entities(id,business_group_id,name,legal_name,address,gstin) values('${id(3)}','${id(2)}','Main branch','Legal entity','Recorded address','27ABCDE1234F1Z5'),('${id(4)}','${id(2)}','North branch',null,null,null);
 insert into user_profiles values('${id(5)}','${id(1)}','owner'),('${id(6)}','${id(1)}','sales');
 insert into inventory_locations values('${id(7)}','${id(3)}','Main Godown','godown'),('${id(8)}','${id(3)}','Second Godown','godown'),('${id(9)}','${id(4)}','Restricted location','godown');
 insert into products values('${id(10)}','${id(2)}','${id(3)}','${id(7)}',null,'Cotton kurta','CK18-NV-M',null,'kurta','active','{"colour":"Navy","size":"M","unit":"pcs"}'),('${id(11)}','${id(2)}','${id(3)}','${id(7)}',null,'Embroidered kurta','EK18-NV-M',null,'kurta','active','{"unit":"pcs"}');
 insert into inventory_units values('${id(20)}','${id(10)}','${id(3)}','${id(7)}',4,'in_stock','{}'),('${id(21)}','${id(10)}','${id(3)}','${id(8)}',3,'in_stock','{}'),('${id(22)}','${id(10)}','${id(3)}','${id(7)}',2,'reserved','{}'),('${id(23)}','${id(10)}','${id(3)}','${id(7)}',1,'in_stock','{"condition":"hold"}'),('${id(24)}','${id(11)}','${id(3)}','${id(7)}',6,'in_stock','{}');`);
    for (const file of [
      "039_passport_stock_summary.sql",
      "20261124023934_more_approved_business_details.sql",
      "20261124024215_more_read_models.sql",
      "20261124030026_more_contact_audit.sql",
    ])
      await db.exec(await readFile(`supabase/migrations/${file}`, "utf8"));
    const read = async (actor = id(5), entity = id(3)) =>
      (
        await db.query<any>("select more_business_profile($1,$2,$3,$4) r", [
          id(1),
          id(2),
          entity,
          actor,
        ])
      ).rows[0].r;
    const original = await read();
    assert.equal(original.businessName, "Fixture workspace");
    assert.equal(original.legalName, "Legal entity");
    assert.equal(
      original.gstStatus,
      "Not set",
      "An existing GSTIN does not imply registered or verified",
    );
    assert.equal(original.defaultGodown, "");
    await assert.rejects(read(id(6)), /profile_scope_denied/);
    const beforeStock = JSON.stringify(
      (await db.query("select * from inventory_units order by id")).rows,
    );
    const profile = {
        ...original,
        businessName: "New workspace",
        legalName: "Separate legal identity",
        defaultGodown: id(8),
        gstStatus: "Not set",
      },
      operation = randomUUID();
    const save = async (
      p = profile,
      revision = 0,
      op = operation,
      actor = id(5),
    ) =>
      (
        await db.query<any>(
          "select save_more_business_profile($1,$2,$3,$4,$5,$6,$7) r",
          [id(1), id(2), id(3), actor, op, revision, p],
        )
      ).rows[0].r;
    const saved = await save();
    assert.equal(saved.revision, 1);
    assert.equal(saved.defaultGodown, id(8));
    assert.deepEqual(
      await save(),
      saved,
      "Lost acknowledgement retry returns the original committed result",
    );
    await assert.rejects(
      save({ ...profile, businessName: "Different" }, 0, operation),
      /profile_operation_changed/,
    );
    await assert.rejects(
      save(profile, 0, randomUUID()),
      /profile_revision_changed/,
    );
    await assert.rejects(
      save({ ...saved, defaultGodown: id(9) }, 1, randomUUID()),
      /profile_location_denied/,
    );
    await assert.rejects(
      save({ ...saved, gstStatus: "Registered", gstin: "" }, 1, randomUUID()),
      /profile_invalid/,
    );
    await assert.rejects(
      save({ ...saved }, 1, randomUUID(), id(6)),
      /profile_scope_denied/,
    );
    const unregistered = await save(
      { ...saved, gstStatus: "Unregistered", gstin: "" },
      1,
      randomUUID(),
    );
    assert.equal(unregistered.gstStatus, "Unregistered");
    assert.equal(
      (
        await db.query<any>(
          "select count(*) n from business_profile_operations",
        )
      ).rows[0].n,
      2,
    );
    const location = async (location = id(7), query = "") =>
      (
        await db.query<any>("select more_location_stock($1,$2,$3,$4,0) r", [
          id(2),
          id(3),
          location,
          query,
        ])
      ).rows[0].r;
    const main = await location();
    assert.equal(
      main.rows.find((r: any) => r.id === id(10)).available,
      4,
      "Availability excludes reserved and held units",
    );
    assert.equal((await location(id(8))).rows[0].available, 3);
    await assert.rejects(location(id(9)), /more_scope_denied/);
    assert.equal((await location(id(7), "no such item")).rows.length, 0);
    await db.query(
      "insert into external_parties(id,business_group_id,name) values($1,$2,$3)",
      [id(30), id(2), "Ramesh"],
    );
    const job = {
      reference: "JI-501",
      worker: id(30),
      status: "completed",
      inputs: [{ productId: id(10), used: 6 }],
      outputs: [{ productId: id(11), returned: 6, unit: "pcs" }],
    };
    await db.query("insert into production_jobs values($1,$2,$3,$4,$5)", [
      id(31),
      id(2),
      id(3),
      job,
      "completed",
    ]);
    await db.query("insert into purchase_entries values($1,$2,$3,$4)", [
      id(32),
      id(2),
      id(3),
      "PUR-1042",
    ]);
    await db.query(
      "insert into sale_entries(id,business_group_id,company_entity_id,invoice_number,sales_visit_id) values($1,$2,$3,$4,null)",
      [id(33), id(2), id(3), "SI-1042"],
    );
    const movements = [
      {
        n: 40,
        type: "adjustment",
        qty: 4,
        source: null,
        from: null,
        to: id(7),
        at: "2026-11-01",
      },
      {
        n: 41,
        type: "inward",
        qty: 8,
        source: id(32),
        from: null,
        to: id(7),
        at: "2026-11-02",
      },
      {
        n: 42,
        type: "job_issue",
        qty: 6,
        source: id(31),
        from: id(7),
        to: null,
        at: "2026-11-03",
      },
      {
        n: 43,
        type: "sale",
        qty: 2,
        source: id(33),
        from: id(7),
        to: null,
        at: "2026-11-14",
      },
    ];
    for (const row of movements)
      await db.query(
        "insert into inventory_movements values($1,$2,$3,$4,$4,$5,$6,$7,$8,$9,$10,null,$11)",
        [
          id(row.n),
          id(2),
          id(10),
          id(3),
          row.from,
          row.to,
          row.type,
          row.qty,
          row.at,
          row.source,
          id(5),
        ],
      );
    const history = async (location: string | null = null, query = "") =>
      (
        await db.query<any>(
          "select more_movement_history($1,$2,$3,null,$4,0) r",
          [id(2), id(3), location, query],
        )
      ).rows[0].r;
    const events = await history();
    assert.deepEqual(
      events.rows.map((r: any) => r.signed_quantity),
      [-2, -6, 8, 4],
    );
    assert.equal(events.rows[0].href, `/r/${id(33)}`);
    assert.equal(events.rows[1].href, `/production?job=${id(31)}`);
    assert.equal(movementPlace(events.rows[1]), "Main Godown → Ramesh");
    assert.equal(movementQuantity(events.rows[0]), "−2 pcs");
    assert.equal(
      events.rows[3].href,
      null,
      "Missing source provenance is not invented",
    );
    assert.equal((await history(null, "PUR-1042")).rows.length, 1);
    assert.equal((await history(id(8))).rows.length, 0);
    const journey = (
      await db.query<any>("select more_stock_journey($1,$2,$3) r", [
        id(2),
        id(3),
        id(10),
      ])
    ).rows[0].r;
    assert.equal(journey.branches.length, 1);
    assert.equal(journey.branches[0].consumed, 6);
    assert.equal(journey.branches[0].outputs[0].id, id(11));
    assert.equal(
      journey.stock.locations.find((r: any) => r.id === id(7)).available,
      4,
      "Transformed outputs do not add to original available stock",
    );
    await db.query("insert into production_orders values($1,$2,$3,$4,$5,$6)", [
      id(50),
      id(1),
      id(2),
      id(3),
      "2026-11-18",
      {
        reference: "PO-501",
        name: "Navy finishing",
        status: "closed",
        items: [{ description: "Cotton kurta", code: "CK18" }],
      },
    ]);
    const register = (
      await db.query<any>(
        "select more_production_register($1,$2,$3,'orders','CK18',0) r",
        [id(1), id(2), id(3)],
      )
    ).rows[0].r;
    assert.equal(register.rows[0].id, id(50));
    assert.equal(
      register.rows[0].href,
      `/more/production/source/order/${id(50)}`,
    );
    await db.query(
      "update sale_entries set status=$1,customer_name=$2,total=2000,sale_date=$3::date,created_at=$3::date::timestamptz where id=$4",
      ["confirmed", "Fixture customer", "2026-11-14", id(33)],
    );
    await db.query(
      "insert into sale_entries(id,business_group_id,company_entity_id,invoice_number,status,total,sale_date,created_at) values($1,$2,$3,$4,$5,500,$6::date,$6::date::timestamptz)",
      [id(34), id(2), id(3), "DRAFT-1", "draft", "2026-11-15"],
    );
    const issued = (
      await db.query<any>("select more_sales_invoices($1,$2,$3,'',0) r", [
        id(1),
        id(2),
        id(3),
      ])
    ).rows[0].r;
    assert.equal(issued.rows.length, 1);
    assert.equal(issued.rows[0].total, 2000);
    assert.equal(issued.rows[0].id, id(33));
    assert.equal(
      (
        await db.query<any>("select more_sales_invoices($1,$2,$3,'',0) r", [
          id(1),
          id(2),
          id(4),
        ])
      ).rows[0].r.rows.length,
      0,
      "Other branches cannot see issued invoices",
    );
    await db.query("insert into job_issue_slips values($1,$2,$3,$4,$5)", [
      id(53),
      id(31),
      "JI-501",
      "2026-11-03",
      [],
    ]);
    await db.query("insert into job_receive_records values($1,$2,$3,$4)", [
      id(54),
      id(31),
      "2026-11-10",
      [],
    ]);
    const workerRecords = (
      await db.query<any>("select more_worker_records($1,$2,$3,0) r", [
        id(2),
        id(3),
        id(30),
      ])
    ).rows[0].r;
    assert.deepEqual(
      workerRecords.rows.map((row: any) => row.href),
      [`/r/${id(54)}`, `/r/${id(53)}`],
    );
    const facts = (
      await db.query<any>("select more_variant_facts($1,$2,$3) r", [
        id(2),
        id(3),
        id(10),
      ])
    ).rows[0].r;
    assert.equal(facts.length, 1);
    assert.equal(facts[0].colour, "Navy");
    assert.equal(facts[0].available, 7);
    const contactOp = randomUUID(),
      contactId = id(61),
      contactPatch = {
        name: "Fixture supplier",
        phone: "+91 90000 00498",
        gstin: "",
        location: "",
        notes: "",
        metadata: { gstRegistration: "Not set" },
      };
    const contactSave = async (
      patch = contactPatch,
      expected = "",
      operation = contactOp,
      actor = id(5),
      reviewed: string[] = [],
    ) =>
      (
        await db.query<any>(
          "select save_more_contact($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) r",
          [
            id(1),
            id(2),
            id(3),
            actor,
            operation,
            contactId,
            expected,
            "supplier",
            patch,
            "SUP-061",
            JSON.stringify(reviewed),
          ],
        )
      ).rows[0].r;
    const contact = await contactSave();
    assert.equal(contact.metadata.gstRegistration, "Not set");
    assert.deepEqual(await contactSave(), contact);
    await assert.rejects(
      contactSave({ ...contactPatch, name: "Different" }),
      /contact_operation_changed/,
    );
    const edited = await contactSave(
      {
        ...contactPatch,
        name: "Renamed supplier",
        metadata: { gstRegistration: "Unregistered" },
      },
      contact.updated_at,
      randomUUID(),
    );
    assert.equal(
      edited.supplier_code,
      "SUP-061",
      "A rename retains the stable supplier code",
    );
    await assert.rejects(
      contactSave(contactPatch, contact.updated_at, randomUUID()),
      /contact_revision_changed/,
    );
    await assert.rejects(
      contactSave(contactPatch, edited.updated_at, randomUUID(), id(6)),
      /contact_scope_denied/,
    );
    const candidates = (
      await db.query<any>("select more_contact_candidates($1,$2,$3,$4) r", [
        id(2),
        "other name",
        "9000000498",
        "",
      ])
    ).rows[0].r;
    assert.equal(
      candidates[0].id,
      contactId,
      "Duplicate phones compare independently of punctuation",
    );
    const audit = (
      await db.query<any>(
        "select actor_id,before_value,result from more_contact_operations where party_id=$1 order by created_at",
        [contactId],
      )
    ).rows;
    assert.equal(audit.length, 2);
    assert.equal(audit[1].actor_id, id(5));
    assert.equal(audit[1].before_value.name, "Fixture supplier");
    assert.equal(audit[1].result.name, "Renamed supplier");
    const legacyId = id(64),
      legacyText = "legacy Unreviewed text";
    const legacy = (
      await db.query<any>(
        "insert into external_parties(id,business_group_id,party_type,name,gstin,metadata,updated_at) values($1,$2,'supplier','Legacy fixture',$3,'{}',clock_timestamp()) returning *",
        [legacyId, id(2), legacyText],
      )
    ).rows[0];
    const legacyPatch = {
        ...contactPatch,
        name: "Legacy note edit",
        gstin: legacyText,
        metadata: { gstRegistration: "Not set" },
      },
      legacyOp = randomUUID();
    const legacySave = async (
      patch = legacyPatch,
      expected = new Date(legacy.updated_at).toISOString(),
      operation = legacyOp,
    ) =>
      (
        await db.query<any>(
          "select save_more_contact($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) r",
          [
            id(1),
            id(2),
            id(3),
            id(5),
            operation,
            legacyId,
            expected,
            "supplier",
            patch,
            null,
            "[]",
          ],
        )
      ).rows[0].r;
    const legacySaved = await legacySave();
    assert.equal(legacySaved.gstin, legacyText);
    const reviewedLegacy = await legacySave(
      {
        ...legacyPatch,
        gstin: "",
        metadata: { gstRegistration: "Unregistered" },
      },
      legacySaved.updated_at,
      randomUUID(),
    );
    assert.deepEqual(
      await legacySave(),
      legacySaved,
      "An original unconfirmed legacy edit can be recovered after a later GST review",
    );
    assert.equal(
      (
        await db.query<any>("select gstin from external_parties where id=$1", [
          legacyId,
        ])
      ).rows[0].gstin,
      null,
      "Replay must not overwrite the later review",
    );
    await assert.rejects(
      legacySave(
        { ...legacyPatch, gstin: "different unreviewed text" },
        reviewedLegacy.updated_at,
        randomUUID(),
      ),
      /contact_invalid_gst/,
    );
    await db.query("insert into employee_records values($1,$2,$3)", [
      id(90),
      id(2),
      id(3),
    ]);
    await db.query(
      "insert into raw_data_events values($1,$2,$3,$4,$5,now(),$6,$7,$8)",
      [
        id(91),
        id(2),
        "purchase_entry",
        id(32),
        "purchase_recorded",
        id(5),
        { employeeId: id(90) },
        {},
      ],
    );
    await db.query(
      "insert into raw_data_events values($1,$2,$3,$4,$5,now(),$6,$7,$8)",
      [
        id(92),
        id(2),
        "purchase_entry",
        id(32),
        "purchase_recorded",
        id(90),
        {},
        {},
      ],
    );
    const employeeHistory = (
      await db.query<any>("select more_employee_history($1,$2,$3,0) r", [
        id(2),
        id(3),
        id(90),
      ])
    ).rows[0].r;
    assert.equal(
      employeeHistory.rows.length,
      1,
      "An actor UUID/name is not an operational employee link",
    );
    assert.equal(employeeHistory.rows[0].actor_user_id, id(5));
    assert.equal(employeeHistory.rows[0].href, `/r/${id(32)}`);
    assert.equal(
      JSON.stringify(
        (await db.query("select * from inventory_units order by id")).rows,
      ),
      beforeStock,
      "All More reads and metadata saves leave inventory untouched",
    );
    for (const signature of [
      "more_business_profile(uuid,uuid,uuid,uuid)",
      "save_more_business_profile(uuid,uuid,uuid,uuid,uuid,bigint,jsonb)",
      "more_location_stock(uuid,uuid,uuid,text,integer)",
      "more_movement_history(uuid,uuid,uuid,uuid,text,integer)",
    ])
      assert.equal(
        (
          await db.query<any>(
            "select has_function_privilege('authenticated',$1,'execute') ok",
            [signature],
          )
        ).rows[0].ok,
        false,
      );
    console.log(
      "PASS More: GST tri-state and legacy unknowns; connection thresholds; atomic business details/CAS/replay/actor/branch fences; exact available stock; immutable movement sources; separate production-output branch; register search; no inventory mutation.",
    );
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
