import { commsRoute } from "@/lib/communications/http";
import { outboxAction } from "@/lib/communications/service";
export const dynamic = "force-dynamic";
export const POST = commsRoute<{ id: string }>((actor, _r, p, body) => outboxAction(actor, p.id, body.action === "resend" ? "resend" : "dismiss"));
