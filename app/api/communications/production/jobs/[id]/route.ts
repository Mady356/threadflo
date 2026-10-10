import { commsRoute } from "@/lib/communications/http";
import { productionJobMessages } from "@/lib/communications/service";
export const dynamic = "force-dynamic";
export const GET = commsRoute<{ id: string }>((actor, _r, p) => productionJobMessages(actor, p.id));
