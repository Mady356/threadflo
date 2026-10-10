import { commsRoute } from "@/lib/communications/http";
import { CommsError } from "@/lib/communications/core";
import { contactAction } from "@/lib/communications/service";
export const dynamic = "force-dynamic";
export const POST = commsRoute<{ id: string }>((actor, _r, p, body) => {
  const action = String(body.action || "");
  if (!["reject", "disconnect", "opt_in", "opt_out"].includes(action)) throw new CommsError("Unknown action.");
  return contactAction(actor, p.id, action as "reject", { consentSource: body.consentSource });
});
