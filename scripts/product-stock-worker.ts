import { intelligenceLocalDB, closeIntelligenceDB } from "../lib/server/intelligence-database";
import { closeProductStockCanonicalDB } from "../lib/server/product-stock";
import { runStockBatch, scheduleStockReviews } from "../lib/server/product-stock-worker";

import { configuredPilot } from "../lib/server/merchant-agent-pilot";

async function main() {
  if (!configuredPilot().stock) throw new Error("product-stock pilot is disabled.");
  if (!intelligenceLocalDB()) throw new Error("The local Product & Stock worker requires the isolated loopback fixture database.");
  if (process.env.PRODUCT_STOCK_CANONICAL_DATABASE_URL && !["localhost", "127.0.0.1"].includes(new URL(process.env.PRODUCT_STOCK_CANONICAL_DATABASE_URL).hostname))
    throw new Error("The local worker requires a loopback canonical reader when one is configured.");
  const batches = Math.min(30, Math.max(1, Number(process.argv.find(arg => arg.startsWith("--batches="))?.split("=")[1]) || 6));
  const controller = new AbortController();
  process.once("SIGINT", () => controller.abort());
  process.once("SIGTERM", () => controller.abort());
  const deadline = setTimeout(() => controller.abort(), 120_000);
  try {
    if (process.argv.includes("--schedule")) console.log(JSON.stringify({ queued: await scheduleStockReviews() }));
    for (let i = 0; i < batches && !controller.signal.aborted; i++) {
      const result = await runStockBatch({ signal: controller.signal });
      if (!result) break;
      console.log(JSON.stringify(result));
    }
  } finally {
    clearTimeout(deadline);
    await closeProductStockCanonicalDB();
    await closeIntelligenceDB();
  }
}

void main().catch(error => {
  console.error(error instanceof Error ? error.message : "Product & Stock worker failed.");
  process.exitCode = 1;
});
