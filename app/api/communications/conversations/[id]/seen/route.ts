import { commsRoute } from "@/lib/communications/http";
import { markSeen } from "@/lib/communications/service";
export const dynamic = "force-dynamic";
/** Shop-side acknowledgement only. */
export const POST = commsRoute<{ id: string }>((actor, _r, p) => markSeen(actor, p.id));
