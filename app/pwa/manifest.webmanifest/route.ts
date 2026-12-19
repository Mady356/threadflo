import manifest from "@/public/manifest.json";
import { appLabel } from "@/lib/pwa-release";

export function GET() {
  return Response.json({ ...manifest, name: appLabel, short_name: appLabel }, {
    headers: { "Content-Type": "application/manifest+json", "Cache-Control": "no-store" },
  });
}
