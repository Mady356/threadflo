/**
 * Offline CLI for the wholesale catalogue agent. Reads a LOCAL JSON file
 * ({ snapshot, request, buyers? }), prints the plan (and share plan) as JSON, and optionally writes the
 * rendered PDF to a local path. It never fetches, sends or writes merchant records.
 *
 *   node --import tsx scripts/agents/wholesale-catalogue-cli.ts fixtures/agents/wholesale-catalogue/snapshot.json [--pdf out.pdf]
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  planCatalogue,
  planCatalogueShare,
  type CatalogueBuyer,
  type CatalogueRequest,
  type CatalogueSnapshot,
} from "../../lib/intelligence/wholesale-catalogue";
import { renderCataloguePdf } from "../../lib/intelligence/wholesale-catalogue/render-pdf";

async function main() {
  const [path, ...rest] = process.argv.slice(2);
  if (!path) {
    console.error(
      "usage: wholesale-catalogue-cli.ts <input.json> [--pdf <out.pdf>]",
    );
    process.exit(2);
  }
  const input = JSON.parse(readFileSync(path, "utf8")) as {
    snapshot: CatalogueSnapshot;
    request: CatalogueRequest;
    buyers?: CatalogueBuyer[];
  };
  const plan = planCatalogue(input.snapshot, input.request);
  const share = input.buyers
    ? planCatalogueShare(input.snapshot, input.request, input.buyers)
    : null;
  const pdfAt = rest.indexOf("--pdf");
  if (pdfAt >= 0 && rest[pdfAt + 1] && plan.status === "planned") {
    const fontPath = "public/fonts/threadflo/Inter-VariableFont.ttf";
    const font = existsSync(fontPath)
      ? new Uint8Array(readFileSync(fontPath))
      : undefined;
    writeFileSync(rest[pdfAt + 1], await renderCataloguePdf(plan, { font }));
  }
  console.log(JSON.stringify({ plan, share }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
