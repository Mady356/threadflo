import assert from "node:assert/strict";
import { salesV2FinancialFixture, id } from "./sales-v2-financial-fixture";
import { salesPublicProduct } from "../lib/threadflo/sales-public-product";
async function main() {
  const db = await salesV2FinancialFixture();
  try {
    const tables = [
      "production_plan_allocations",
      "sales_amount_adjustments",
      "sales_collection_documents",
      "sales_adjustment_credit_grants",
      "sales_adjustment_credit_allocations",
      "sales_order_reservations",
      "sales_order_invoice_allocations",
      "sales_order_advances",
      "sales_order_advance_allocations",
      "sales_order_source_matches",
      "sales_customer_custody",
      "sales_customer_custody_events",
      "sales_customer_service_invoices",
      "sales_order_reference_assets",
      "sales_order_production_impacts",
    ];
    for (const table of tables) {
      assert.equal(
        (
          await db.query<any>(
            "select relrowsecurity enabled from pg_class where oid=$1::regclass",
            [`public.${table}`],
          )
        ).rows[0].enabled,
        true,
        `${table} RLS enabled`,
      );
      for (const role of ["anon", "authenticated"])
        assert.equal(
          (
            await db.query<any>(
              "select has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE') allowed",
              [role, `public.${table}`],
            )
          ).rows[0].allowed,
          false,
          `${role} cannot bypass ${table} through the Data API`,
        );
    }
    const signatures = [
      "sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)",
      "sales_v2_adjust_amount(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb)",
      "sales_v2_financial_state(uuid,uuid,uuid,uuid,uuid)",
      "sales_v2_customer_credits(uuid,uuid,uuid,uuid,uuid)",
      "sales_v2_fulfilment_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)",
      "sales_v2_order_fulfilment(uuid,uuid,uuid,uuid,uuid)",
      "sales_v2_custody_command(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)",
      "sales_v2_custody_read(uuid,uuid,uuid,uuid,uuid)",
      "sales_v2_order_overview(uuid,uuid,uuid,uuid,uuid)",
      "sales_v2_purchase_candidates_page(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text)",
      "sales_order_command(uuid,uuid,uuid,uuid,uuid,text,jsonb)",
    ];
    for (const signature of signatures) {
      for (const role of ["anon", "authenticated"])
        assert.equal(
          (
            await db.query<any>(
              "select has_function_privilege($1,$2,'EXECUTE') allowed",
              [role, `public.${signature}`],
            )
          ).rows[0].allowed,
          false,
          `${role} cannot bypass actor/entity authorization via ${signature}`,
        );
      assert.equal(
        (
          await db.query<any>(
            "select has_function_privilege('service_role',$1,'EXECUTE') allowed",
            [`public.${signature}`],
          )
        ).rows[0].allowed,
        true,
      );
    }
    for (const signature of [
      "sales_visit_before_v2_collections(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)",
      "sales_visit_before_v2_finance(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)",
      "sales_order_before_v2_references(uuid,uuid,uuid,uuid,uuid,text,jsonb)",
    ])
      assert.equal(
        (
          await db.query<any>(
            "select has_function_privilege('service_role',$1,'EXECUTE') allowed",
            [`public.${signature}`],
          )
        ).rows[0].allowed,
        false,
        "Privileged legacy bypass is not exposed even to the HTTP service client",
      );
    for (const table of [
      "sales_amount_adjustments",
      "sales_adjustment_credit_grants",
      "sales_adjustment_credit_allocations",
      "sales_customer_custody_events",
      "sales_order_production_impacts",
      "sales_order_reference_assets",
    ])
      assert.equal(
        (
          await db.query<any>(
            "select has_table_privilege('service_role',$1,'UPDATE,DELETE') allowed",
            [`public.${table}`],
          )
        ).rows[0].allowed,
        false,
        "Immutable evidence cannot be rewritten through the service Data API",
      );
    await assert.rejects(
      db.query("select sales_v2_order_overview($1,$2,$3,$4,$5)", [
        id(1),
        id(2),
        id(3),
        id(9999),
        id(9000),
      ]),
      /scope|permission|denied/,
    );
    const publicProduct = salesPublicProduct({
      id: id(6),
      title: "Fictional garment",
      price: 1050,
      metadata: {
        cost: 100,
        karigarRate: 500,
        privateNote: "PRIVATE-SENTINEL",
      },
      last_purchase_cost: 100,
      vendor_cost: 10,
      supplier: { rate: 200 },
    } as any);
    assert(!JSON.stringify(publicProduct).includes("PRIVATE-SENTINEL"));
    assert(!("cost" in publicProduct.metadata));
    assert(!("karigarRate" in publicProduct.metadata));
    assert(!("privateNote" in publicProduct.metadata));
    assert(!("last_purchase_cost" in publicProduct));
    assert(!("vendor_cost" in publicProduct));
    console.log(
      "PASS Sales V2 security: RLS/default-deny on every source table, no browser RPC bypass, private legacy calls revoked, source evidence immutable through service API, actor denied, explicit public product DTO excludes vendor costs/private worker metadata.",
    );
  } finally {
    await db.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
