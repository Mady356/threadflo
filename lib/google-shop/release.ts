/**
 * Which businesses can show their shop on Google. THREADFLO_GOOGLE_SHOP is read on the server only:
 *   unset or blank   off for everyone (the default). Google's links then answer with an empty list, so nothing stays up.
 *   business ids     on for those businesses, separated by commas
 */
export const googleShopOn = (business: string, setting = process.env.THREADFLO_GOOGLE_SHOP) =>
  (setting || "").toLowerCase().split(",").map((id) => id.trim()).filter(Boolean).includes(business.trim().toLowerCase());
