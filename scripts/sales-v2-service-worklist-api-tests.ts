/** Actual local HTTP -> scoped read RPC -> native persisted custody. Fictional
 * new records only; does not contact hosted Supabase or rewrite old history. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { saleTax, voucherTotalsFromTax } from "../lib/tax/sales";
import type { TaxProfile } from "../lib/tax/classification";
import type { VoucherDocument } from "../lib/threadflo/voucher-config";
const connection = process.env.THREADFLO_SALES_TEST_DATABASE_URL || "",
  url = new URL(connection),
  base = process.env.SALES_API_TEST_BASE || "http://localhost:3201",
  token = process.env.THREADFLO_SALES_TEST_TOKEN;
assert(
  ["127.0.0.1", "localhost"].includes(url.hostname) &&
    url.port === "55498" &&
    /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname),
);
assert(token && ["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function main() {
  const db = new Pool({ connectionString: connection });
  try {
    assert(
      (
        await db.query(
          "select to_regprocedure('public.sales_v2_service_worklist(uuid,uuid,uuid,uuid,text,jsonb,integer)') f",
        )
      ).rows[0].f,
      "Reviewed service read migration must exist locally",
    );
    const customer = randomUUID(),
      worker = randomUUID(),
      custody = randomUUID(),
      service = randomUUID();
    await db.query(
      "insert into customers(id,business_group_id,name,phone) values($1,$2,'Fictional service source API customer','0000006642')",
      [customer, id(3)],
    );
    await db.query(
      "insert into external_parties(id,business_group_id,name,party_type) values($1,$2,'Fictional service source tailor','tailor')",
      [worker, id(3)],
    );
    const headers = {
      "content-type": "application/json",
      "x-sales-test-token": token!,
      cookie: "satvaseekr_dev_auth=1",
    };
    async function http(path: string, body?: unknown) {
      const r = await fetch(base + path, {
        headers,
        signal: AbortSignal.timeout(120000),
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
      });
      return { status: r.status, body: await r.json() };
    }
    const command = async (request: unknown) => {
      const r = await http("/api/sales/custody", {
        entity: id(4),
        id: custody,
        operation: randomUUID(),
        request,
      });
      assert.equal(r.status, 200, JSON.stringify(r));
      return r.body;
    };
    const received = await command({
      action: "intake",
      revision: 0,
      customer,
      location: id(5),
      garment: "Fictional customer blouse",
      instructions: "Shorten sleeves",
      quote: 1200,
      received: true,
    });
    await command({
      action: "issue",
      revision: 1,
      karigar: worker,
      confirmed: true,
    });
    await command({
      action: "receive",
      revision: 2,
      location: id(5),
      confirmed: true,
    });
    const query = new URLSearchParams({
      entity: id(4),
      worklist: "1",
      services: "1",
      q: received.reference,
      filters: JSON.stringify({
        work: [],
        statuses: ["open"],
        customer: "",
        from: "",
        to: "",
        sort: "newest",
      }),
    });
    const read = () => http("/api/sales/orders?" + query);
    const initial = await read();
    assert.equal(initial.status, 200, JSON.stringify(initial));
    assert.equal(initial.body.items[0].id, custody);
    assert.equal(initial.body.items[0].stage, "ready");
    const profile: TaxProfile = {
      id: randomUUID(),
      effectiveFrom: "2025-09-22",
      status: "approved",
      hsn: "999799",
      description: "Fictional reviewed service",
      category: "service",
      form: "service",
      construction: "",
      fibre: "",
      rule: "fixed",
      treatment: "standard",
      rate: 18,
      source: "manual",
      reference: "Fictional reviewed SAC",
      evidence: "Isolated fixture only",
    };
    await db.query(
      "insert into products(id,business_group_id,title,sku,status,metadata) values($1,$2,'Fictional sleeve alteration','SERVICE-WORKLIST','active','{\"unit\":\"service\"}')",
      [service, id(3)],
    );
    await db.query("select append_item_tax_profile($1,$2,$3,null)", [
      id(3),
      service,
      profile,
    ]);
    const doc: VoucherDocument = {
      id: randomUUID(),
      form: "si",
      h: {
        date: "2026-11-23",
        company_entity_id: id(4),
        godown: id(5),
        party: customer,
        seller_gstin: "27AAACF1234A1Z3",
        tax_inclusive: true,
        supply_mode: "pickup",
      },
      lines: [
        {
          id: randomUUID(),
          pid: service,
          name: "Sleeve alteration",
          code: "SERVICE-WORKLIST",
          qty: 1,
          unit: "service",
          rate: 1200,
          tax_profile: JSON.stringify(profile),
          custom: true,
          handover: "Collect later",
          serviceOnly: true,
          sourceCustodyId: custody,
          sourceCustodyRevision: 3,
        },
      ],
      conf: {},
      history: [],
    };
    const tax = saleTax(doc);
    assert.deepEqual(tax.issues, []);
    doc.taxSnapshot = tax.snapshot!;
    const totals = voucherTotalsFromTax(doc, tax.snapshot!),
      event = randomUUID();
    await db.query(
      "select sales_visit_command($1,$2,$3,$4,0,$5,'confirm',$6,$7,$8,false)",
      [
        id(2),
        id(3),
        id(1),
        doc.id,
        event,
        { id: doc.id, revision: 0, status: "active", document: doc },
        {
          requestHash: event,
          payments: [{ id: event, amount: 1200, mode: "UPI" }],
        },
        {
          ...totals,
          lines: totals.lines.map((l) => ({
            ...l,
            settledAmount: l.amount + totals.round,
          })),
        },
      ],
    );
    assert.equal(
      Number(
        (
          await db.query(
            "select (document->'lines'->0->>'invoiced')::numeric n from sales_orders where id=$1",
            [custody],
          )
        ).rows[0].n,
      ),
      1,
    );
    const counts = async () =>
      (
        await db.query(
          "select (select count(*) from inventory_movements)::int stock,(select count(*) from sales_receipts)::int money,(select count(*) from sales_customer_custody_events)::int custody",
        )
      ).rows[0];
    const before = await counts(),
      invoiced = await read();
    assert.equal(invoiced.status, 200, JSON.stringify(invoiced));
    assert.equal(invoiced.body.items[0].id, custody);
    assert.equal(invoiced.body.items[0].stage, "ready");
    assert.deepEqual(
      await counts(),
      before,
      "Actual HTTP read does not create stock, payments or custody events",
    );
    await command({ action: "handover", revision: 3, confirmed: true });
    const finished = await read();
    assert.equal(finished.status, 200);
    assert.deepEqual(finished.body.items, []);
    const foreign = await http(
      "/api/sales/orders?" +
        new URLSearchParams({
          ...Object.fromEntries(query),
          entity: randomUUID(),
        }),
    );
    assert.equal(foreign.status, 403);
    console.log(
      "PASS native HTTP service worklist: actual ready garment remains after fully consumed service SI; only explicit physical handover removes, source scope/search and zero read side effects",
    );
  } finally {
    await db.end();
  }
}
void main();
