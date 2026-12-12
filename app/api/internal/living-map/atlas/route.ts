import { livingMapJson, withOperator } from "@/lib/living-map/http";
import files from "@/lib/living-map/atlas-routes.json";
import { projectDesigns, projectRoutes } from "@/lib/living-map/atlas-index";
import registry from "@/docs/implementation/2026-11-27-v3/parity/state-registry.json";
import inventory from "@/docs/implementation/2026-11-27-v3/parity/figma-inventory.json";

export const dynamic = "force-dynamic";

// Same access as the read-only graph. Keep the raw registries server-side.
export function GET() {
  return withOperator(async () => livingMapJson({
    ...projectDesigns(registry.states, inventory),
    routes: projectRoutes(files, registry.states),
  }));
}
