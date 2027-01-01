/**
 * Which businesses can find pieces from a photo (docs/integrations/photo-search.md). Read on the server only.
 * THREADFLO_PHOTO_SEARCH:
 *   unset or blank   off for everyone (the default). No screen shows it and the database is not asked, so the code can be
 *                    live before its tables are.
 *   business ids     on for those businesses, separated by commas. Name a business only once it has agreed that its item
 *                    photos, and the photos its customers show, are read by the fingerprint provider.
 * It also needs a fingerprint model (THREADFLO_PHOTO_FINGERPRINT, lib/server/photo-fingerprint.ts). Without one it stays off
 * whoever is named.
 */
type Env = Record<string, string | undefined>;
export const photoSearchNamed = (business: string, setting = process.env.THREADFLO_PHOTO_SEARCH) =>
  (setting || "").toLowerCase().split(",").map((id) => id.trim()).filter(Boolean).includes(business.trim().toLowerCase());
/** The fingerprint model that is set up, with its key, or null. "sample" is a stand-in for trying the screens and never answers in production. */
export function fingerprintSetting(env: Env = process.env): "gemini" | "voyage" | "sample" | null {
  const which = (env.THREADFLO_PHOTO_FINGERPRINT || "").trim().toLowerCase(), has = (name: string) => Boolean((env[name] || "").trim());
  return which === "gemini" && has("GEMINI_API_KEY") ? "gemini" : which === "voyage" && has("VOYAGE_API_KEY") ? "voyage" : which === "sample" && env.VERCEL_ENV !== "production" ? "sample" : null;
}
export const photoSearchOn = (business: string, env: Env = process.env) => photoSearchNamed(business, env.THREADFLO_PHOTO_SEARCH) && fingerprintSetting(env) !== null;
/** Who reads the photos, for the privacy page: null when no business has it, and "" for the stand-in, which sends nothing. */
export function photoSearchReader(env: Env = process.env): string | null {
  const which = fingerprintSetting(env); if (!which || !(env.THREADFLO_PHOTO_SEARCH || "").replace(/[\s,]/g, "")) return null;
  return which === "gemini" ? "Google" : which === "voyage" ? "Voyage AI" : "";
}
