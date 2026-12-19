/**
 * Revalidated private image responses (owner decision, 18 Dec 2026: product
 * photos may sit in the phone's HTTP cache).
 *
 * `private, no-cache` lets only the viewer's own browser keep the bytes, and
 * every view still comes back here first, so authorisation runs each time.
 * Call this only after the caller has authorised the request. An unchanged
 * image then costs a 304 with no body instead of the whole image.
 *
 * The tag must change whenever the bytes can: callers build it from the
 * stored asset id and the immutable derivative it serves.
 */
export const PRIVATE_IMAGE_HEADERS = {
  "Cache-Control": "private, no-cache",
  Vary: "Cookie, Authorization",
  "X-Content-Type-Options": "nosniff",
} as const;

export function imageTag(...parts: (string | number | null | undefined)[]) {
  return `"${parts.map((p) => String(p ?? "")).join(":").replace(/[^A-Za-z0-9:._-]/g, "_")}"`;
}

function matches(header: string | null, tag: string) {
  if (!header) return false;
  return header.split(",").some((value) => {
    const candidate = value.trim().replace(/^W\//, "");
    return candidate === "*" || candidate === tag;
  });
}

export async function revalidatedImage(
  request: Request,
  tag: string,
  contentType: string,
  load: () => Promise<Uint8Array>,
) {
  const headers = { ...PRIVATE_IMAGE_HEADERS, ETag: tag };
  if (matches(request.headers.get("if-none-match"), tag))
    return new Response(null, { status: 304, headers });
  const bytes = await load();
  return new Response(new Uint8Array(bytes), {
    headers: { ...headers, "Content-Type": contentType },
  });
}
