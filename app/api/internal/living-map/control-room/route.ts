import { controlRoomRequest } from "@/lib/living-map/control-room";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return controlRoomRequest(request);
}
