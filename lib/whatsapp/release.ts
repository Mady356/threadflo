import { AuthError } from "@/lib/server/auth";
/**
 * Which businesses see the WhatsApp part. THREADFLO_WHATSAPP_PART is read on the server only:
 *   unset or blank   off for everyone (the default)
 *   business ids     on for those businesses, separated by commas
 * There is no "all": linking a number carries a risk each merchant has to be told about first.
 */
export const whatsappOn = (business: string, setting = process.env.THREADFLO_WHATSAPP_PART) =>
  (setting || "").toLowerCase().split(",").map((id) => id.trim()).filter(Boolean).includes(business.trim().toLowerCase());
export function assertWhatsapp(business: string) { if (!whatsappOn(business)) throw new AuthError("This is not available yet.", 404); }
