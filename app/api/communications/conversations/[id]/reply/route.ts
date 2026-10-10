import { commsRoute } from "@/lib/communications/http";
import { sendReply } from "@/lib/communications/service";
export const dynamic = "force-dynamic";
export const POST = commsRoute<{ id: string }>((actor, _r, p, body) => sendReply(actor, p.id, String(body.text || "")));
