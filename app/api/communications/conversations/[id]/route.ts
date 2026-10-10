import { commsRoute } from "@/lib/communications/http";
import { conversationDetail } from "@/lib/communications/service";
export const dynamic = "force-dynamic";
export const GET = commsRoute<{ id: string }>((actor, _r, p) => conversationDetail(actor, p.id));
