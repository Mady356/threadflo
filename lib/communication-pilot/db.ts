import { hostedDatabase } from "@/lib/living-map/hosted-ledger";
import { SqlPilotStore } from "./store";

/** WhatsApp outreach lives in HQ's own database (supabase/hq/009_whatsapp.sql), never in merchant data. */
export const pilotStore = () => new SqlPilotStore(hostedDatabase());
