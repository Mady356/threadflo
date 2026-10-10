import { commsRoute } from "@/lib/communications/http";
import { connectWorker } from "@/lib/communications/service";
export const dynamic = "force-dynamic";
export const POST = commsRoute((actor, _r, _p, body) => connectWorker(actor, { partyId: String(body.partyId || ""), consent: Boolean(body.consent), consentSource: body.consentSource ? String(body.consentSource) : undefined }));
