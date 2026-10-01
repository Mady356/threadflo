import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

async function main() {
  const [salesRoute, productionServer, productionClient, migration, salesHome, productionHome, productionDetail] = await Promise.all([
    readFile("app/api/sales/visits/route.ts", "utf8"),
    readFile("lib/server/production-workspace.ts", "utf8"),
    readFile("components/threadflo/production/useProduction.ts", "utf8"),
    readFile("supabase/migrations/036_screen_specific_performance.sql", "utf8"),
    readFile("app/api/sales/home/route.ts", "utf8"),
    readFile("app/api/production/home/route.ts", "utf8"),
    readFile("app/api/production/jobs/[id]/route.ts", "utf8"),
  ]);
  assert.doesNotMatch(salesRoute, /for\s*\(let offset\s*=\s*0\s*;\s*;\s*offset\s*\+=\s*1000/);
  assert.match(salesRoute, /\.range\(offset, offset \+ 49\)/);
  assert.match(salesHome, /limit:\s*20/);
  const command = productionServer.slice(productionServer.indexOf("export async function productionCommand"));
  assert.doesNotMatch(command, /productionData\(/);
  assert.match(command, /getProductionCommandContext/);
  assert.doesNotMatch(productionClient, /await load\(result\.job\?\.id\)/);
  assert.match(productionClient, /patchResult\(result\)/);
  assert.match(productionHome, /limit:\s*20/);
  assert.match(productionDetail, /productionJobDetail/);
  assert.match(migration, /production_workspace_custody_idx/);
  assert.match(migration, /sales_visits_home_search_idx/);
  assert.match(migration, /limit least\(greatest\(p_limit,1\),50\)/);
  assert.match(migration, /order by created_at desc limit 20/);
  console.log("Screen-specific performance checks passed: bounded Sales/Production home reads, exact Production detail, targeted command context, and POST-result cache patching.");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
