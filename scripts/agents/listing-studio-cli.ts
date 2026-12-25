/**
 * Offline Listing Studio CLI. Reads a local JSON snapshot and prints the proposal JSON. Never fetches, never writes,
 * never publishes. `--measure` measures photos that name a local `file` (relative to the snapshot) with Sharp.
 *
 *   node --import tsx scripts/agents/listing-studio-cli.ts fixtures/agents/listing-studio/snapshot.json [--measure]
 */
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  runListingStudio,
  type ListingSnapshot,
} from "@/lib/intelligence/listing-studio";
import { measurePhoto } from "@/lib/intelligence/listing-studio/image-metrics";

async function main(argv: string[]) {
  const path = argv.find((a) => !a.startsWith("--"));
  if (!path) {
    console.error("usage: listing-studio-cli <snapshot.json> [--measure]");
    return 2;
  }
  const snapshot = JSON.parse(await readFile(path, "utf8")) as ListingSnapshot;
  if (argv.includes("--measure")) {
    const base = dirname(resolve(path));
    for (const product of snapshot.products)
      for (const photo of product.photos)
        if (photo.file && !photo.metrics) {
          const file = resolve(base, photo.file);
          if (!file.startsWith(base + "/"))
            throw new Error("photo_file_outside_snapshot_folder");
          photo.metrics = await measurePhoto(await readFile(file));
        }
  }
  process.stdout.write(
    JSON.stringify(runListingStudio(snapshot), null, 2) + "\n",
  );
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: Error) => {
    console.error(`listing-studio: ${error.message}`);
    process.exit(1);
  },
);
