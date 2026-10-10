import { commsRoute } from "@/lib/communications/http";
import { contactsDirectory } from "@/lib/communications/service";
export const dynamic = "force-dynamic";
export const GET = commsRoute((actor) => contactsDirectory(actor));
