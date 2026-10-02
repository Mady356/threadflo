import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import {
  calculate,
  type VoucherDocument,
} from "../lib/threadflo/voucher-config";
import {
  purchaseEntryErrors,
  purchaseShareText,
} from "../lib/threadflo/purchase-entry";

async function main() {
  const url = process.env.THREADFLO_PURCHASE_TEST_DATABASE_URL;
  if (
    !url ||
    new URL(url).hostname !== "127.0.0.1" ||
    new URL(url).pathname !== "/threadflo_intelligence_20261001"
  )
    throw Error("Use the explicitly isolated local fixture database only.");
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    const migration = await readFile(
      "supabase/migrations/037_purchase_share_post.sql",
      "utf8",
    );
    await db.query(migration.replace(/commit;\s*$/i, "")); // Entire suite rolls back, including schema.
    const business = randomUUID(),
      group = randomUUID(),
      actor = randomUUID(),
      clerk = randomUUID(),
      entity = randomUUID(),
      location = randomUUID();
    await db.query(
      "insert into businesses(id,name) values($1,'Purchase isolated fixture')",
      [business],
    );
    await db.query(
      "insert into auth.users(id,email) values($1,'purchase-owner@example.invalid'),($2,'purchase-clerk@example.invalid')",
      [actor, clerk],
    );
    await db.query(
      "insert into user_profiles(user_id,business_id,role,full_name) values($1,$2,'owner','Test owner'),($3,$2,'purchase','Test clerk')",
      [actor, business, clerk],
    );
    await db.query(
      "insert into business_groups(id,name,auth_business_id,is_demo) values($1,'Purchase fixture',$2,true)",
      [group, business],
    );
    await db.query(
      "insert into company_entities(id,business_group_id,name) values($1,$2,'Main Store')",
      [entity, group],
    );
    await db.query(
      "insert into inventory_locations(id,name,company_entity_id,business_group_id) values($1,'Main Store',$2,$3)",
      [location, entity, group],
    );
    const doc: VoucherDocument = {
      id: randomUUID(),
      form: "pe",
      h: {
        company_entity_id: entity,
        godown: location,
        party: "",
        purchase_supplier_state: "new",
        supplier_name: "Fictional supplier",
        supplier_gstin: "24AABCS1234F1Z5",
        buyer_gstin: "19ABCDE1234F1Z5",
        bill_no: "TEST-001",
        date: "2026-10-01",
        freight: 850,
        reverse: false,
      },
      lines: [
        {
          id: randomUUID(),
          pid: "",
          code: "FIXTURE-001",
          supplierCode: "A-1",
          name: "Fixture cloth",
          qty: 2,
          rate: 100,
          gst: 5,
          unit: "pcs",
          photo: "/api/capture/assets/" + randomUUID(),
          purchaseNewItem: true,
        },
      ],
      conf: {},
      history: [],
    };
    assert.deepEqual(purchaseEntryErrors(doc), []);
    const rounding = structuredClone(doc);
    rounding.h.round_off = -0.5;
    assert.equal(calculate(rounding, true).net, 1102);
    rounding.h.round_off = 0.5;
    assert.equal(calculate(rounding, true).net, 1103);
    rounding.h.round_off = 100;
    assert(purchaseEntryErrors(rounding).some((e) => /round/i.test(e)));
    assert(purchaseShareText(doc).text.includes("NEW SUPPLIER"));
    assert(purchaseShareText(doc).text.includes("NEW ITEM"));
    const missing = structuredClone(doc);
    missing.lines[0].photo = "";
    assert(purchaseEntryErrors(missing).some((x) => x.includes("saved photo")));
    missing.h.purchase_supplier_state = "uncertain";
    assert(
      purchaseEntryErrors(missing).some((x) => x.includes("Confirm whether")),
    );
    const call = async (d: VoucherDocument, user = actor) => {
      const t = calculate(d, true);
      return (
        await db.query(
          "select share_post_purchase($1,$2,$3,$4,$5,true) result",
          [business, group, user, d, { ...t, tax: t.igst + t.cgst + t.sgst }],
        )
      ).rows[0].result;
    };
    const result = await call(doc);
    assert.equal(result.stage, "posted");
    assert.equal(result.document.confirmed, true);
    assert.equal(calculate(result.document, true).net, 1103);
    const counts = async () =>
      (
        await db.query(
          "select (select count(*) from purchase_entries where business_group_id=$1)::int purchases,(select count(*) from products where business_group_id=$1)::int products,(select count(*) from external_parties where business_group_id=$1)::int suppliers,(select sum(quantity) from inventory_units where company_entity_id=$2)::numeric quantity",
          [group, entity],
        )
      ).rows[0];
    const initial = await counts();
    assert.equal(initial.purchases, 1);
    assert.equal(initial.products, 1);
    assert.equal(initial.suppliers, 1);
    assert.equal(Number(initial.quantity), 2);
    const replay = await call(doc);
    assert.equal(replay.purchaseId, result.purchaseId);
    assert.deepEqual(await counts(), initial);
    const again = structuredClone(doc);
    again.id = randomUUID();
    again.h.bill_no = "TEST-002";
    again.h.party = result.document.h.party;
    again.h.purchase_supplier_state = "matched";
    const second = await call(again);
    assert.equal(second.document.lines[0].pid, result.document.lines[0].pid);
    assert.equal((await counts()).products, 1);
    assert.equal(Number((await counts()).quantity), 4);
    const lookup = await db.query(
      "select * from purchase_code_matches($1,$2,$3,$4)",
      [business, group, result.document.h.party, ["A-1"]],
    );
    assert.equal(lookup.rows.length, 1);
    assert.equal(lookup.rows[0].product_id, result.document.lines[0].pid);
    await db.query("savepoint historical");
    await db.query("delete from purchase_item_code_map where business_id=$1", [
      business,
    ]);
    const legacyLookup = await db.query(
      "select * from purchase_code_matches($1,$2,$3,$4)",
      [business, group, result.document.h.party, ["A-1"]],
    );
    assert.equal(legacyLookup.rows[0].product_id, result.document.lines[0].pid);
    const legacy = await call({
      ...again,
      id: randomUUID(),
      h: { ...again.h, bill_no: "LEGACY" },
    });
    assert.equal(legacy.document.lines[0].pid, result.document.lines[0].pid);
    await db.query("rollback to savepoint historical");
    const rejected = async (
      d: VoucherDocument,
      pattern: RegExp,
      user = actor,
    ) => {
      await db.query("savepoint rejection");
      try {
        await assert.rejects(() => call(d, user), pattern);
      } finally {
        await db.query("rollback to savepoint rejection");
      }
    };
    const otherEntity = randomUUID();
    await db.query(
      "insert into company_entities(id,business_group_id,name) values($1,$2,'Other test branch')",
      [otherEntity, group],
    );
    await rejected(
      { ...doc, h: { ...doc.h, company_entity_id: otherEntity } },
      /branch_permission_denied/,
    );
    await rejected(
      {
        ...again,
        id: randomUUID(),
        h: { ...again.h, supplier_gstin: "19OTHER1234F1Z5" },
      },
      /supplier_identity_changed/,
    );
    await rejected(
      { ...doc, id: randomUUID(), h: { ...doc.h, bill_no: "DENIED" } },
      /posting_permission_denied/,
      clerk,
    );
    await rejected(
      {
        ...doc,
        id: randomUUID(),
        h: { ...doc.h, purchase_supplier_state: "uncertain" },
      },
      /resolve_supplier/,
    );
    await rejected(
      {
        ...again,
        id: randomUUID(),
        h: { ...again.h, bill_no: "CHANGED" },
        lines: [{ ...again.lines[0], code: "OTHER" }],
      },
      /mapping_changed/,
    );
    await rejected(
      {
        ...again,
        id: randomUUID(),
        h: { ...again.h, bill_no: "OTHER-CODE" },
        lines: [{ ...again.lines[0], supplierCode: "OTHER" }],
      },
      /business_code_in_use/,
    );
    const bad = structuredClone(doc);
    bad.id = randomUUID();
    bad.h.bill_no = "ROLLBACK";
    bad.h.supplier_name = "Must not remain";
    bad.h.supplier_gstin = "";
    bad.sourceTotal = 99999;
    bad.lines[0].code = "ROLLBACK-CODE";
    const before = await counts();
    await rejected(bad, /supplier_total_mismatch/);
    assert.deepEqual(await counts(), before);
    await db.query(
      "insert into entity_access(id,user_id,company_entity_id,permissions) values($1,$2,$3,'{\"view\":false}')",
      [randomUUID(), actor, entity],
    );
    await rejected(
      { ...again, id: randomUUID(), h: { ...again.h, bill_no: "REVOKED" } },
      /branch_permission_denied/,
    );
    console.log(
      "PASS: real PostgreSQL atomic post, same-ID replay, exact mapping reuse, single stock receipt, tax, role/branch guards, stale code, rollback of supplier/products/stock after failure.",
    );
    console.log(
      "Photo storage and WhatsApp handoff are separate browser/hosted checks, not covered by this SQL fixture.",
    );
  } finally {
    await db.query("rollback");
    await db.end();
  }
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
