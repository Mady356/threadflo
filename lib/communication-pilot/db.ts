import { commsDB } from "@/lib/communications/db";
import { DbPilotStore } from "./store";

/** The pilot's storage: the same adapter Communications uses (local test Postgres or the Supabase service role). */
export const pilotStore = () => new DbPilotStore(commsDB());
