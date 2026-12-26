/**
 * Which branches see the in-app checks (approved in Figma, page 22, 25 Dec 2026).
 *
 * THREADFLO_APP_CHECKS is read on the server only:
 *   unset or blank   off for everyone (the default)
 *   branch ids       on for those company_entities ids, separated by commas
 *   all              on for every branch
 * Anything else is ignored, so a typing mistake leaves the checks off.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function checksReleased(entity: string, setting = process.env.THREADFLO_APP_CHECKS): boolean {
  const id = entity.trim().toLowerCase();
  if (!UUID.test(id)) return false;
  const allowed = (setting || "").toLowerCase().split(",").map((part) => part.trim());
  return allowed.includes("all") || allowed.includes(id);
}

export const releasedBranches = (entities: string[], setting = process.env.THREADFLO_APP_CHECKS) =>
  entities.filter((id) => checksReleased(id, setting));
