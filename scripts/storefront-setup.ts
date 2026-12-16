/** Isolated fixture setup. Native business/product/permission migrations are reused; no hosted connection. */
import { readFile } from "node:fs/promises";
import type { Pool } from "pg";
import { seedGeneralStorefront } from "./storefront-v2-setup";
import { createStorefrontFixtures } from "../lib/intelligence/storefront/fixtures";
import { seedOrders, owner, entity, otherEntity } from "./order-operations-fixture";
export { owner, entity, otherEntity, foreign, salesperson } from "./order-operations-fixture";
export async function seedStorefront(db: Pool) {
  await seedOrders(db);
  await db.query(await readFile(new URL("./storefront-fixtures.sql", import.meta.url), "utf8"));
  await db.query("update company_entities set name='Fictional cap shop · local Storefront demo' where id=$1", [entity]);
  for (const entityId of [entity, otherEntity]) {
    for (const scenario of createStorefrontFixtures({ businessId: owner.businessId, entityId })) {
      await db.query(`insert into storefront_fixture.catalogues(business_id,entity_id,page_id,scenario_id,label,description,suggested_objective,bundle)
        values($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing`,
      [owner.businessId, entityId, scenario.bundle.original.landingPageId, scenario.id, scenario.label, scenario.description, scenario.request.objective, JSON.stringify(scenario.bundle)]);
    }
  }
  await seedGeneralStorefront(db);
}
