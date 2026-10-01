import { NextResponse } from "next/server";
import { intelligenceLocalDB } from "./intelligence-database";
import { intelligenceActor } from "./intelligence-workspace";
import { mapOperationalQueryToLocalData } from "@/lib/operational/map-query";
export async function intelligenceLocalSnapshot() {
  const db = intelligenceLocalDB();
  if (!db) throw Error("Local fixture disabled");
  const actor = await intelligenceActor();
  const entries = await Promise.all(
    Object.entries({
      companyEntities: "company_entities",
      locations: "inventory_locations",
      parties: "external_parties",
    }).map(async ([key, table]) => [
      key,
      (
        await db.query(`select * from ${table} where business_group_id=$1`, [
          actor.businessGroupId,
        ])
      ).rows,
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
          name: "Isolated Intelligence fixture",
          business_type: "hybrid",
          created_at: new Date().toISOString(),
          is_demo: true,
        },
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
