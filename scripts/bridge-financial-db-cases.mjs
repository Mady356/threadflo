import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
export async function financialCases(db, id) {
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
  await db.exec(`alter table business_groups add column is_demo boolean default false;create table external_parties(id uuid primary key,business_group_id uuid,name text);insert into external_parties values('${id(301)}','${id(2)}','Fixture supplier');
 alter table purchase_entries add column supplier_id uuid,add column invoice_date date,add column total numeric;
 create table purchase_returns(id uuid primary key default gen_random_uuid(),purchase_entry_id uuid,supplier_id uuid,product_id uuid,quantity numeric,total_amount numeric,status text,reason text,created_at timestamptz default now());
 create table production_jobs(product_id uuid,workspace jsonb,status text);
 create table purchase_line_items(purchase_entry_id uuid,product_id uuid,quantity numeric,line_total numeric);
 insert into purchase_line_items values('${id(143)}','${id(6)}',2,210);
 update purchase_entries set supplier_id='${id(301)}',invoice_date='2026-10-01',total=210;
 update erp_connections set config=config||'{"companyGuid":"fixture-guid"}' where id='${id(40)}';
 update erp_connections set config=config||'{"companyGuid":"purchase-guid"}' where id='${id(140)}';`);
  await db.exec(
    await readFile(
      "supabase/migrations/046_purchase_return_safeguards.sql",
      "utf8",
    ),
  );
  await db.exec(
    await readFile(
      "supabase/migrations/074_bridge_settlements_returns.sql",
      "utf8",
    ),
  );
  const before = await one(
    "select (select count(*) from sales_receipts) receipts,(select count(*) from inventory_movements) stock,(select count(*) from sale_entries) sales",
  );
  const scope = (
    await one(
      "select connection_scope from bridge_automation where connection_id=$1",
      [id(40)],
    )
  ).connection_scope;
  const v = await one("select * from sales_visits where id=$1", [id(60)]);
  const bill = (
    await one("select invoice_number from sale_entries where id=$1", [
      v.sale_id,
    ])
  ).invoice_number;
  const receipt = {
    sourceId: "financial-import",
    voucherId: "financial-import",
    sourceVersion: "1",
    amount: 500,
    party: "Fixture customer",
    billReference: bill,
    paymentLedger: "Fixture cash",
    date: "2026-10-12",
    cancelled: false,
  };
  await db.query(
    "insert into erp_mappings(business_id,connection_id,kind,local_key,remote_value) values($1,$2,'payment_ledger','Cash','Fixture cash')",
    [id(1), id(40)],
  );
  const evidence = async (n, r) =>
    db.query(
      "insert into bridge_receipt_evidence(id,business_id,connection_id,connection_scope,company,source_id,voucher_id,source_version,evidence,evidence_hash) values($1,$2,$3,$4,'Fictional company',$5,$6,$7,$8,$9)",
      [
        id(n),
        id(1),
        id(40),
        scope,
        r.sourceId,
        r.voucherId,
        r.sourceVersion,
        r,
        `hash-${n}`,
      ],
    );
  await evidence(310, receipt);
  const apply = (n) =>
    one("select bridge_auto_apply_receipt($1,$2) result", [id(1), id(n)]);
  assert.equal(
    (await apply(310)).result.status,
    "applied",
    "exact approved bill/customer/payment ledger auto-matches",
  );
  assert.equal((await apply(310)).result.status, "already_applied");
  assert.equal(
    Number(
      (await one("select paid from sales_visits where id=$1", [id(60)])).paid,
    ),
    4500,
  );
  assert.equal(
    Number(
      (
        await one(
          "select count(*) n from bridge_financial_outbox where kind='receipt'",
        )
      ).n,
    ),
    0,
    "Tally imports never echo back",
  );
  await db.query("insert into erp_mappings(business_id,connection_id,kind,local_key,remote_value) values($1,$2,'payment_ledger','Bank transfer','Fixture bank')",[id(1),id(40)]);
  await evidence(317,{...receipt,sourceId:'bank-import',voucherId:'bank-import',amount:250,paymentLedger:'Fixture bank'});
  assert.equal((await apply(317)).result.status,'applied');
  assert.equal((await one("select mode from sales_receipts where event_id=(select event_id from bridge_receipt_evidence where id=$1)",[id(317)])).mode,'Bank transfer');
  await evidence(318,{...receipt,sourceId:'cancelled',voucherId:'cancelled',cancelled:true});
  assert.equal((await apply(318)).result.status,'conflict');
  const postPayment = async (event, amount, source) => {
    const v = await one("select revision from sales_visits where id=$1", [
      id(60),
    ]);
    return one(
      "select sales_visit_command($1,$2,$3,$4,$5,$6,'payment','{}',$7,'{}',false) result",
      [
        id(1),
        id(2),
        id(8),
        id(60),
        v.revision,
        id(event),
        { payments: [{ mode: "Cash", amount }], ...(source ? { source } : {}) },
      ],
    );
  };
  await postPayment(311, 1000);
  const canonical = await one(
    "select * from sales_receipts where event_id=$1",
    [id(311)],
  );
  const captured = await one(
    "select * from bridge_financial_outbox where record_id=$1",
    [canonical.id],
  );
  assert.equal(captured.kind, "receipt");
  await db.query(
    "insert into sync_jobs(id,business_id,connection_id,category,operation,direction,title,status,connection_scope) values($1,$2,$3,'erp','create_settlement','push','Fixture','completed',$4)",
    [id(312), id(1), id(40), scope],
  );
  await db.query(
    "insert into bridge_financial_outbox(business_id,connection_id,connection_scope,kind,record_id,snapshot,status,sync_job_id) values($1,$2,$3,'receipt',$4,'{}','queued',$5)",
    [id(1), id(40), scope, canonical.id, id(312)],
  );
  await evidence(313, {
    ...receipt,
    sourceId: "echo",
    voucherId: "echo",
    remoteId: `threadflo-${canonical.id}`,
    amount: 1000,
  });
  const countBefore = Number(
    (await one("select count(*) n from sales_receipts")).n,
  );
  assert.equal((await apply(313)).result.status, "already_recorded");
  assert.equal((await apply(313)).result.status, "already_recorded");
  assert.equal(
    Number((await one("select count(*) n from sales_receipts")).n),
    countBefore,
    "round-trip echo cannot duplicate money",
  );
  await evidence(314, {
    ...receipt,
    sourceId: "echo",
    voucherId: "echo",
    sourceVersion: "2",
    remoteId: `threadflo-${canonical.id}`,
    amount: 999,
  });
  assert.equal((await apply(314)).result.status, "conflict");
  await evidence(315, {
    ...receipt,
    sourceId: "wrong-bill",
    voucherId: "wrong-bill",
    billReference: "Wrong",
  });
  await assert.rejects(
    one("select bridge_apply_receipt($1,$2,$3,$4,$5,$6)", [
      id(1),
      id(315),
      id(60),
      2,
      id(8),
      "Cash",
    ]),
    /identity_mismatch/,
  );
  await evidence(316, {
    ...receipt,
    sourceId: "wrong-bank",
    voucherId: "wrong-bank",
    paymentLedger: "Other cash",
  });
  assert.equal(
    (await apply(316)).result.status,
    "review",
    "unmapped ledger requires review",
  );
  const supplierPay = (event, amount) =>
    one("select bridge_record_supplier_payment($1,$2,$3,$4,$5,$6,$7) result", [
      id(1),
      id(8),
      id(143),
      id(event),
      amount,
      "Cash",
      "2026-10-01",
    ]);
  assert.equal((await supplierPay(320, 100)).result.duplicate, false);
  assert.equal((await supplierPay(320, 100)).result.duplicate, true);
  await assert.rejects(supplierPay(320, 99), /replay_conflict/);
  await assert.rejects(supplierPay(321, 111), /exceeds_balance/);
  assert.equal(
    Number((await one("select count(*) n from purchase_payments")).n),
    1,
  );
  assert.equal(
    (
      await one("select kind from bridge_financial_outbox where record_id=$1", [
        id(320),
      ])
    ).kind,
    "supplier_payment",
  );
  await db.exec("begin");
  await supplierPay(322, 10);
  await db.exec("rollback");
  assert.equal(
    Number((await one("select count(*) n from purchase_payments")).n),
    1,
    "payment and capture roll back together",
  );
  await postPayment(330, 4250);
  const line = await one("select id from sales_visit_lines where visit_id=$1", [
    id(60),
  ]);
  const current = await one("select revision from sales_visits where id=$1", [
    id(60),
  ]);
  const args = [
    id(1),
    id(2),
    id(8),
    id(60),
    current.revision,
    id(331),
    {
      outcome: "Refund",
      lines: [{ id: line.id, quantity: 1, condition: "Sellable" }],
    },
  ];
  await one(
    "select sales_visit_command($1,$2,$3,$4,$5,$6,'return','{}',$7,'{}',false)",
    args,
  );
  await one(
    "select sales_visit_command($1,$2,$3,$4,$5,$6,'return','{}',$7,'{}',false)",
    args,
  );
  assert.equal(
    Number(
      (
        await one(
          "select count(*) n from bridge_financial_outbox where kind='sales_return'",
        )
      ).n,
    ),
    1,
    "return replay captures once",
  );
  assert.equal(
    Number(
      (
        await one(
          "select count(*) n from bridge_financial_outbox where kind='refund'",
        )
      ).n,
    ),
    1,
  );
  await db.query(
    "insert into purchase_returns(id,purchase_entry_id,supplier_id,product_id,quantity,total_amount,status) values($1,$2,$3,$4,1,105,'posted')",
    [id(340), id(143), id(301), id(6)],
  );
  assert.equal(
    Number(
      (
        await one(
          "select count(*) n from bridge_financial_outbox where kind='purchase_return'",
        )
      ).n,
    ),
    1,
  );
  await assert.rejects(supplierPay(341, 6), /exceeds_balance/);
  await db.query(
    "insert into accounting_transactions(business_group_id,company_entity_id,transaction_type,related_entity_type,related_entity_id,transaction_date,amount,export_status,gst_fields) values($1,$2,'purchase','purchase_entry',$3,'2026-10-01',210,'exported','{}')",
    [id(2), id(3), id(143)],
  );
  const returnArgs = [
    id(1),
    id(2),
    id(8),
    id(6),
    id(4),
    id(3),
    1,
    id(143),
    id(301),
    "Fixture return",
    105,
    false,
    "2026-10-01",
    id(351),
    "fixture-return-hash",
  ];
  const returnCall = (args) =>
    one(
      "select bridge_commit_purchase_return($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) result",
      args,
    );
  const committed = (await returnCall(returnArgs)).result;
  assert.equal(
    (await returnCall(returnArgs)).result.returnId,
    committed.returnId,
    "canonical return replay cannot move stock twice",
  );
  await assert.rejects(
    returnCall(returnArgs.map((x, i) => (i === 6 ? 2 : x))),
    /return_replay_conflict/,
  );
  assert.equal(
    Number((await one("select count(*) n from bridge_return_commands")).n),
    1,
  );
  assert.equal(
    (
      await one(
        "select accounting_date::text date from purchase_returns where id=$1",
        [committed.returnId],
      )
    ).date,
    "2026-10-01",
  );
  assert.equal(
    (
      await one(
        "select snapshot from bridge_financial_outbox where record_id=$1",
        [committed.returnId],
      )
    ).snapshot.date,
    "2026-10-01",
  );
  assert.equal(
    (
      await one(
        "select transaction_date::text date from accounting_transactions where related_entity_type='purchase_return' and related_entity_id=$1",
        [committed.returnId],
      )
    ).date,
    "2026-10-01",
  );
  const ps = (
    await one(
      "select connection_scope from bridge_automation where connection_id=$1",
      [id(140)],
    )
  ).connection_scope;
  await db.query(
    "insert into sync_jobs(id,business_id,connection_id,category,operation,direction,title,status,entity_type,connection_scope) values($1,$2,$3,'erp','create_return','push','Fixture','queued','automatic_financial',$4)",
    [id(350), id(1), id(140), ps],
  );
  await one("select bridge_set_automation($1,$2,$3,$4,false,$5)", [
    id(1),
    id(140),
    id(8),
    ps,
    id(3),
  ]);
  assert.equal(
    (await one("select status from sync_jobs where id=$1", [id(350)])).status,
    "paused",
  );
  await one("select bridge_set_automation($1,$2,$3,$4,true,$5)", [
    id(1),
    id(140),
    id(8),
    ps,
    id(3),
  ]);
  assert.equal(
    (await one("select status from sync_jobs where id=$1", [id(350)])).status,
    "queued",
  );
  await db.exec("set role authenticated");
  await assert.rejects(
    db.query("select * from purchase_payments"),
    /permission denied/,
  );
  await db.exec("reset role");
  // Exercise the new price-correction capture with the installed, real
  // owner/company/baseline-fenced Tally capture function (081 preserves it).
  const capture=(await one("select pg_get_functiondef('bridge_capture_financial(uuid,uuid,text,uuid,jsonb)'::regprocedure) definition")).definition;
  await db.exec(capture.replace('FUNCTION public.bridge_capture_financial(', 'FUNCTION public.bridge_capture_financial_tally('));
  await db.exec('revoke all on function bridge_capture_financial_tally(uuid,uuid,text,uuid,jsonb) from public,anon,authenticated;grant execute on function bridge_capture_financial_tally(uuid,uuid,text,uuid,jsonb) to service_role;');
  await db.exec(`create table purchase_amount_adjustments(id uuid primary key,business_id uuid,purchase_id uuid,accounting_date date,accounting_status text default 'needs_attention');create table if not exists entity_access(user_id uuid,company_entity_id uuid,permissions jsonb);`);
  await db.exec(await readFile('supabase/migrations/20261120230039_purchase_amount_accounting_export.sql','utf8'));
  await db.query('insert into purchase_amount_adjustments(id,business_id,purchase_id,accounting_date) values($1,$2,$3,$4)',[id(400),id(1),id(143),'2026-10-01']);
  const amountOut=await one('select * from bridge_financial_outbox where record_id=$1',[id(400)]);assert.equal(amountOut.kind,'purchase_adjustment');assert.equal((await one('select accounting_status from purchase_amount_adjustments where id=$1',[id(400)])).accounting_status,'queued');
  const states=async()=>(await one('select purchase_amount_accounting_states($1,$2,$3,$4) r',[id(1),id(2),id(8),id(143)])).r;
  assert.equal((await states())[id(400)],'queued','Pending outbox without an acknowledgment is never acknowledged');
  await db.query("insert into sync_jobs(id,business_id,connection_id,category,operation,direction,title,status,entity_type,connection_scope) values($1,$2,$3,'erp','create_return','push','Amount fixture','completed','automatic_financial',$4)",[id(401),id(1),id(140),ps]);await db.query('update bridge_financial_outbox set sync_job_id=$1 where id=$2',[id(401),amountOut.id]);assert.equal((await states())[id(400)],'acknowledged');
  const extra=(await db.query("insert into bridge_financial_outbox(business_id,connection_id,connection_scope,kind,record_id,snapshot) values($1,$2,$3,'purchase_adjustment',$4,'{}') returning id",[id(1),id(40),scope,id(400)])).rows[0];assert.equal((await states())[id(400)],'queued','One completed connection cannot certify another pending connection');await db.query("update bridge_financial_outbox set status='blocked' where id=$1",[extra.id]);assert.equal((await states())[id(400)],'needs_attention');
  await db.query('delete from bridge_financial_outbox where id=$1',[extra.id]);
  await one('select bridge_set_automation($1,$2,$3,$4,false,$5)',[id(1),id(140),id(8),ps,id(3)]);await db.query('insert into purchase_amount_adjustments(id,business_id,purchase_id,accounting_date) values($1,$2,$3,$4)',[id(402),id(1),id(143),'2026-10-01']);assert.equal(Number((await one('select count(*) n from bridge_financial_outbox where record_id=$1',[id(402)])).n),0);assert.equal((await states())[id(402)],'needs_attention');
  const after = await one(
    "select (select count(*) from inventory_movements) stock,(select count(*) from sale_entries) sales",
  );
  assert.equal(after.sales, before.sales);
  assert.equal(
    Number(after.stock) - Number(before.stock),
    2,
    "only the explicit canonical returns moved stock",
  );
  console.log(
    "PASS: exact automatic receipt import; no echo; changed export conflict; bill/ledger fences; supplier payment replay/balance/atomicity; sales/purchase return capture; opt-out; role isolation.",
  );
}
