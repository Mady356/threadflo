import { commsRoute } from "@/lib/communications/http";
import { commsStatus } from "@/lib/communications/service";
export const dynamic = "force-dynamic";
export const GET = commsRoute((actor) => commsStatus(actor));
