import type { NextRequest } from "next/server";

export const engineeringResponseHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

export function sameOriginEngineeringCommand(req: NextRequest, origin: string) {
  return req.headers.get("origin") === origin && Boolean(req.headers.get("content-type")?.startsWith("application/json"));
}

/** The body as text, given up on as soon as it is over the limit. */
export async function readBoundedText(req: Pick<NextRequest, "body">, maximumBytes: number) {
  const reader = req.body?.getReader();
  if (!reader) throw new Error("invalid_command");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maximumBytes) { await reader.cancel(); throw new Error("invalid_command"); }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  } catch { throw new Error("invalid_command"); }
  finally { reader.releaseLock(); }
}

export async function readEngineeringCommand(req: NextRequest, maximumBytes = 8192) {
  const text = await readBoundedText(req, maximumBytes);
  try { return JSON.parse(text); } catch { throw new Error("invalid_command"); }
}
