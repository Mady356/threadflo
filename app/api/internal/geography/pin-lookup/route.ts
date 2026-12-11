import { geographyPreviewAllowed } from "@/lib/geography/access";
import { loadDemoDirectory, loadDemoOrders } from "@/lib/geography/demo-directory";
import { handlePinLookup } from "@/lib/geography/pin-lookup-api";

export const dynamic = "force-dynamic";

const deps = { authorize: geographyPreviewAllowed, loadDirectory: loadDemoDirectory, loadDemoOrders };

export function GET(request: Request) {
  return handlePinLookup(request, deps);
}

export function POST(request: Request) {
  return handlePinLookup(request, deps);
}
