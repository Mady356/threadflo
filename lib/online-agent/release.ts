/**
 * Which businesses have the online agent. THREADFLO_ONLINE_AGENT is read on the server only:
 *   unset or blank   off for everyone (the default)
 *   business ids     on for those businesses, separated by commas
 * There is no "all" on purpose: it speaks to a shop's customers, so each shop is switched on by name. The owner then
 * decides, on their own screen, when shoppers can see it.
 */
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const agentShops = (setting = process.env.THREADFLO_ONLINE_AGENT) => (setting || "").toLowerCase().split(",").map((id) => id.trim()).filter((id) => ID.test(id));
export const agentOn = (business: string, setting = process.env.THREADFLO_ONLINE_AGENT) => agentShops(setting).includes(business.toLowerCase());
