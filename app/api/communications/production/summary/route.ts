import { commsRoute } from "@/lib/communications/http";
import { productionSummary } from "@/lib/communications/service";
export const dynamic = "force-dynamic";
export const GET = commsRoute((actor) => productionSummary(actor));
