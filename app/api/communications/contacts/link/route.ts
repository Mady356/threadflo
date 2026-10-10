import { commsRoute } from "@/lib/communications/http";
import { linkContact } from "@/lib/communications/service";
export const dynamic = "force-dynamic";
export const POST = commsRoute((actor, _r, _p, body) => linkContact(actor, { contactId: String(body.contactId || ""), partyId: String(body.partyId || "") }));
