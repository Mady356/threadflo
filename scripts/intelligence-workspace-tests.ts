import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import {
  previewDelivery,
  recordedSales,
  validateReport,
} from "../lib/intelligence/workspace";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";

async function main() {
  const db = new PGlite(),
    id = (n: number) =>
      `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
 create schema auth;create table auth.users(id uuid primary key);create table businesses(id uuid primary key);create table company_entities(id uuid primary key);
 create table user_profiles(user_id uuid,business_id uuid,role text);create table entity_access(user_id uuid,company_entity_id uuid,permissions jsonb);
 create table purchase_entries(id uuid primary key,subtotal numeric,tax_total numeric,total numeric,raw_ocr_payload jsonb);
 create table purchase_invoice_receipts(purchase_id uuid primary key,business_id uuid,stage text,document jsonb);
 create table inventory_movements(id int);create table accounting_transactions(id int);
 insert into auth.users values('${id(2)}'),('${id(3)}'),('${id(9)}');insert into businesses values('${id(1)}');insert into company_entities values('${id(4)}');
 insert into user_profiles values('${id(2)}','${id(1)}','owner'),('${id(3)}','${id(1)}','purchase'),('${id(9)}','${id(1)}','sales');
 insert into entity_access values('${id(3)}','${id(4)}','{"view":true,"purchase_entry":true}');
 insert into purchase_entries values('${id(5)}',30184,1509.2,31693,'{}');`);
    const sql = await readFile(
      "supabase/migrations/029_intelligence_workspace.sql",
      "utf8",
    );
    await db.exec(sql);
    await db.exec(sql);
    const doc: VoucherDocument = {
      id: id(5),
      form: "pe",
      h: {
        company_entity_id: id(4),
        purchase_stage: "received",
        freight: 0,
        vchr: "PE/26-27/0418",
        bill_no: "SBT/2641",
        date: "2026-09-29",
      },
      lines: [
        {
          id: "a",
          pid: id(8),
          name: "Fixture saree",
          code: "TEST",
          qty: 1,
          rate: 30184,
          gst: 5,
        },
      ],
      conf: {},
      history: [],
      sourceTotal: 32586,
    };
    const preview = previewDelivery(doc, 850);
    assert.deepEqual(preview.before, {
      delivery: 0,
      taxable: 30184,
      tax: 1509.2,
      round: -0.2,
      total: 31693,
    });
    assert.deepEqual(preview.after, {
      delivery: 850,
      taxable: 31034,
      tax: 1551.7,
      round: 0.3,
      total: 32586,
    });
    assert.equal(doc.h.freight, 0);
    assert.throws(
      () => previewDelivery({ ...doc, confirmed: true }, 850),
      /unposted/,
    );
    assert.throws(() => previewDelivery(doc, -1));
    assert.throws(() => previewDelivery(doc, 1.111));
    await db.query(
      "insert into purchase_invoice_receipts values($1,$2,$3,$4)",
      [id(5), id(1), "received", doc],
    );
    await db.query(
      "insert into intelligence_threads(id,business_id,user_id,entity_id,domain,title,record_id) values($1,$2,$3,$4,$5,$6,$7)",
      [id(6), id(1), id(3), id(4), "purchase", "Delivery review", id(5)],
    );
    let serial = 20;
    const prepare = async () => {
      const pid = id(serial++);
      await db.query(
        "insert into intelligence_proposals(id,business_id,entity_id,thread_id,requester,purchase_id,capability,before_document,after_document,before_totals,after_totals,rules) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
        [
          pid,
          id(1),
          id(4),
          id(6),
          id(3),
          id(5),
          "purchase.delivery",
          doc,
          preview.proposed,
          preview.before,
          preview.after,
          preview.rules,
        ],
      );
      return pid;
    };
    const command = async (
      pid: string,
      action: string,
      actor = id(2),
      expected: unknown = preview.proposed,
      business = id(1),
    ) => {
      return (
        await db.query<{ r: { status: string } }>(
          "select intelligence_proposal_command($1,$2,$3,$4,$5,$6) r",
          [business, actor, pid, action, preview.rules, expected],
        )
      ).rows[0].r;
    };
    const p = await prepare();
    assert.equal(
      Number(
        (
          await db.query<{ total: number }>(
            "select total from purchase_entries",
          )
        ).rows[0].total,
      ),
      31693,
    );
    await assert.rejects(command(p, "apply", id(3)), /approver_required/);
    await assert.rejects(command(p, "apply"), /private_proposal/);
    await command(p, "request", id(3));
    await assert.rejects(command(p, "apply", id(9)), /permission_revoked/);
    await assert.rejects(command(p, "apply", id(2), {}), /approval_tampered/);
    await assert.rejects(
      command(p, "apply", id(2), preview.proposed, id(100)),
      /not_found/,
    );
    assert.equal((await command(p, "apply")).status, "applied");
    assert.equal((await command(p, "apply")).status, "applied");
    assert.equal(
      (await db.query("select * from intelligence_audit")).rows.length,
      1,
    );
    const result = (
      await db.query<{ document: VoucherDocument; stage: string }>(
        "select * from purchase_invoice_receipts",
      )
    ).rows[0];
    assert.equal(result.stage, "received");
    assert.deepEqual(result.document.lines, doc.lines);
    assert.equal(result.document.sourceTotal, doc.sourceTotal);
    assert.equal(result.document.h.freight, 850);
    assert.equal(
      (await db.query("select * from inventory_movements")).rows.length,
      0,
    );
    assert.equal(
      (await db.query("select * from accounting_transactions")).rows.length,
      0,
    );
    const stale = await prepare();
    await command(stale, "request", id(3));
    assert.equal((await command(stale, "apply")).status, "stale");
    await db.query("update purchase_invoice_receipts set document=$1", [doc]);
    const expired = await prepare();
    await command(expired, "request", id(3));
    await db.query(
      "update intelligence_proposals set expires_at=now()-interval '1 second' where id=$1",
      [expired],
    );
    assert.equal((await command(expired, "apply")).status, "expired");
    const declined = await prepare();
    await command(declined, "request", id(3));
    await command(declined, "decline");
    await assert.rejects(
      command(declined, "apply"),
      /private_proposal|not_executable/,
    );
    const discarded = await prepare();
    await command(discarded, "discard", id(3));
    await assert.rejects(command(discarded, "apply", id(3)), /not_executable/);
    const revoked = await prepare();
    await command(revoked, "request", id(3));
    await db.exec(
      `insert into entity_access values('${id(2)}','${id(4)}','{"view":false}');`,
    );
    await assert.rejects(
      command(revoked, "apply"),
      /location_permission_revoked/,
    );
    await db.exec(`delete from entity_access where user_id='${id(2)}';`);
    const tampered = await prepare();
    await command(tampered, "request", id(3));
    const bad = structuredClone(preview.proposed);
    bad.lines[0].qty = 99;
    await db.query(
      "update intelligence_proposals set after_document=$1 where id=$2",
      [bad, tampered],
    );
    await assert.rejects(
      command(tampered, "apply", id(2), bad),
      /unsupported_change/,
    );
    await db.query("select intelligence_delete_thread($1,$2,$3)", [
      id(1),
      id(3),
      id(6),
    ]);
    assert.equal(
      (await db.query("select * from intelligence_audit")).rows.length,
      1,
    );
    await assert.rejects(
      command(revoked, "apply"),
      /private_proposal|not_executable/,
    );
    const spec = validateReport({
      kind: "sales",
      from: "2026-09-01",
      to: "2026-09-30",
      group: "day",
      view: "list",
    });
    const report = recordedSales(
      [9300, 7500, 4200].map((total, i) => ({
        id: id(i),
        invoice_number: "S-" + i,
        total,
        sale_date: "2026-09-29",
      })),
      spec,
    );
    assert.equal(report.total, 21000);
    assert.match(report.label, /including tax/);
    assert.throws(() =>
      recordedSales(
        [
          {
            id: id(1),
            invoice_number: "bad",
            total: null,
            sale_date: "2026-09-29",
          },
        ],
        spec,
      ),
    );
    assert.equal(recordedSales([], spec).total, 0);
    await db.exec("set role authenticated");
    await assert.rejects(
      db.query("select * from intelligence_threads"),
      /permission denied/,
    );
    await assert.rejects(command(p, "apply"), /permission denied/);
    console.log(
      "PASS Intelligence: fixture calculation, zero-effect preview, clerk/owner routing, tampering, expiry, stale record, revoke, discard/decline, idempotency, immutable stock/source, audit retention, report semantics, migration replay and database grants.",
    );
  } finally {
    await db.close();
  }
}
void main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
