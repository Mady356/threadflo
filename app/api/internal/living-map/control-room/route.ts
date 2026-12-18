import { controlRoomRequest } from "@/lib/living-map/control-room";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return controlRoomRequest(request);
}
