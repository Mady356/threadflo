import { livingMapJson, withOperator } from "@/lib/living-map/http";
import files from "@/lib/living-map/atlas-routes.json";
import { designFolder, projectDesigns, projectRoutes } from "@/lib/living-map/atlas-index";
import registry from "@/docs/implementation/2026-11-27-v3/parity/state-registry.json";
import inventory from "@/docs/implementation/2026-11-27-v3/parity/figma-inventory.json";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { hasJourneyPreview, journeyFrames } from "@/lib/living-map/journey-links";
import { createGitHubReader } from "@/lib/living-map/github-read";
import { projectReviews, trackedNumbers } from "@/lib/living-map/github-changes";
import { JOURNEYS } from "@/lib/living-map/journeys";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";

export const dynamic = "force-dynamic";

// Use only the reviewed reference PNGs already in this checkout. Never expose
// fixture captures, accept a filesystem path, or fetch a user-provided URL.
const visible = new Set(Object.values(JOURNEYS).map(entry => entry.componentId).filter(Boolean));
const frames = new Set(Object.values(JOURNEYS).flatMap(entry => journeyFrames(entry, visible).map(f => f.id)));
const sources = new Map<string, string>();
for (const state of registry.states) {
  const id = state.node.replace(":", "-");
  if (frames.has(id) && hasJourneyPreview(id) && state.reference === "reference/" + id + ".png") {
    sources.set(id, state.referenceSha256);
  }
}

const readGitHub = createGitHubReader(trackedNumbers);
const previews = new Map<string, Promise<Buffer>>();
async function thumbnail(id: string, digest: string) {
  const bytes = await readFile(join(process.cwd(), designFolder, "reference", id + ".png"));
  if (createHash("sha256").update(bytes).digest("hex") !== digest) throw new Error("design_reference_drift");
  return sharp(bytes).resize({ width: 400, height: 720, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 86 }).toBuffer();
}

export function GET(request: Request) {
  return withOperator(async () => {
    const query = new URL(request.url).searchParams;
    const reviews = query.get("reviews");
    if (reviews !== null) {
      if (query.size !== 1 || (reviews !== "1" && reviews !== "refresh")) {
        return livingMapJson({ error: "Invalid review request" }, 400);
      }
      return livingMapJson(projectReviews(await readGitHub(reviews === "refresh")));
    }
    const frame = query.get("frame");
    if (frame !== null) {
      const digest = sources.get(frame);
      if (query.getAll("frame").length !== 1 || !digest) return livingMapJson({ error: "Not found" }, 404);
      // One promise per registered frame at most. Every request still checks access.
      const image = previews.get(frame) ?? thumbnail(frame, digest);
      previews.set(frame, image);
      try {
        return new Response(new Uint8Array(await image), { headers: {
          "Content-Type": "image/webp", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        } });
      } catch {
        previews.delete(frame);
        return livingMapJson({ error: "Preview unavailable" }, 404);
      }
    }
    return livingMapJson({
      ...projectDesigns(registry.states, inventory),
      routes: projectRoutes(files, registry.states),
    });
  });
}
