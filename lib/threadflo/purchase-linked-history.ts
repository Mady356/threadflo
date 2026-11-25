/** Current requests are named objects; older return batches stored RPC arrays. */
export function purchaseReturnReason(request: unknown): string {
  const value = Array.isArray(request)
    ? request[2]
    : request && typeof request === "object"
      ? (request as { reason?: unknown }).reason
      : undefined;
  return typeof value === "string" ? value : "";
}
