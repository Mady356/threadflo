/**
 * Which businesses can send picks (docs/integrations/picks-link.md). THREADFLO_PICKS is read on the server only:
 *   unset or blank   off for everyone (the default). No page opens and the database is not asked, so the code can be live before its tables are.
 *   business ids     on for those businesses, separated by commas. A business taken off the list has its open pages closed.
 */
export const picksOn = (business: string, setting = process.env.THREADFLO_PICKS) =>
  (setting || "").toLowerCase().split(",").map((id) => id.trim()).filter(Boolean).includes(business.trim().toLowerCase());
export const picksAnywhere = (setting = process.env.THREADFLO_PICKS) => Boolean((setting || "").replace(/[\s,]/g, ""));
