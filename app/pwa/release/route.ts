import { releaseId } from "@/lib/pwa-release";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ releaseId }, { headers: { "Cache-Control": "no-store" } });
}
