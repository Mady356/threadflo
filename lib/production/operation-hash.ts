/** Matches server hashPayload: preserve original JSON property order when a
 * durable operation is retried. Do not reconstruct it from today's editor. */
export async function operationHash(request: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(request ?? {}));
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (value) => value.toString(16).padStart(2, "0"),
  ).join("");
}
