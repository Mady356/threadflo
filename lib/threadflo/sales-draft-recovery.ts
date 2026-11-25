export type DraftOperation = {
  entity: string;
  id: string;
  revision: number;
  operation: string;
  action: "rename" | "discard" | "restore";
  name: string;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function validDraftOperation(
  value: unknown,
  entity: string,
): value is DraftOperation {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const request = value as Record<string, unknown>;
  return (
    request.entity === entity &&
    uuid.test(entity) &&
    typeof request.id === "string" &&
    uuid.test(request.id) &&
    typeof request.operation === "string" &&
    uuid.test(request.operation) &&
    typeof request.revision === "number" &&
    Number.isSafeInteger(request.revision) &&
    request.revision >= 0 &&
    ["rename", "discard", "restore"].includes(String(request.action)) &&
    typeof request.name === "string" &&
    request.name.length <= 120 &&
    (request.action !== "rename" || Boolean(request.name.trim()))
  );
}
/** Only a definite rejection of the original attempt releases its identity.
 * A later denial cannot prove whether an earlier lost response committed. */
export function clearDraftRejection(recovering: boolean, status: number) {
  return !recovering && [400, 401, 403, 409].includes(status);
}
