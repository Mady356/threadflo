import { AuthError } from "@/lib/server/auth";
/**
 * Which businesses see the WhatsApp part. THREADFLO_WHATSAPP_PART is read on the server only:
 *   unset or blank   off for everyone (the default)
 *   business ids     on for those businesses, separated by commas
 * There is no "all": connecting a number hands over every one-to-one chat on it, and each merchant has to be told first.
 */
const named = (setting = process.env.THREADFLO_WHATSAPP_PART) => (setting || "").toLowerCase().split(",").map((id) => id.trim()).filter((id) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id));
/** Every business the setting names. Empty while it is blank, and then nothing is asked of the database. */
export const whatsappShops = named;
export const whatsappOn = (business: string, setting = process.env.THREADFLO_WHATSAPP_PART) =>
  (setting || "").toLowerCase().split(",").map((id) => id.trim()).filter(Boolean).includes(business.trim().toLowerCase());
export function assertWhatsapp(business: string) { if (!whatsappOn(business)) throw new AuthError("This is not available yet.", 404); }
