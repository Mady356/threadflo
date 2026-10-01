import { NextResponse } from "next/server";
import { salesLocalDB } from "./sales-database";
import { salesActor } from "./sales-workspace";
import { mapOperationalQueryToLocalData } from "@/lib/operational/map-query";
/** Only called with an explicitly enabled loopback test database. Never a hosted fallback. */
export async function salesLocalSnapshot() {
  const db = salesLocalDB();
  if (!db) throw Error("Local database unavailable");
  const actor = await salesActor();
  const tables = {
    products: "products",
    inventoryUnits: "inventory_units",
    saleEntries: "sale_entries",
    locations: "inventory_locations",
    companyEntities: "company_entities",
    parties: "external_parties",
  };
  const entries = await Promise.all(
    Object.entries(tables).map(async ([key, table]) => [
      key,
      (
        await db.query(
          table === "inventory_units"
            ? "select u.* from inventory_units u join company_entities e on e.id=u.company_entity_id where e.business_group_id=$1"
            : `select * from ${table} where business_group_id=$1`,
          [actor.businessGroupId],
        )
      ).rows.map((row) => ({
        ...row,
        ...(row.quantity !== undefined
          ? { quantity: Number(row.quantity) }
          : {}),
        ...(row.price !== undefined ? { price: Number(row.price) } : {}),
        ...(row.selling_price !== undefined
          ? { selling_price: Number(row.selling_price) }
          : {}),
      })),
    ]),
  );
  const data = mapOperationalQueryToLocalData(Object.fromEntries(entries));
  return NextResponse.json(
    {
      ok: true,
      complete: true,
      limitsHit: [],
      businessId: actor.businessId,
      businessGroupId: actor.businessGroupId,
      isDemo: true,
      data: {
        ...data,
        businessGroup: {
          id: actor.businessGroupId,
          name: "Isolated Sales fixture",
          business_type: "hybrid",
          created_at: new Date().toISOString(),
          is_demo: true,
        },
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
