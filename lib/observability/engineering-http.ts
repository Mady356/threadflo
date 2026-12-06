import type { NextRequest } from "next/server";

export const engineeringResponseHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

export function sameOriginEngineeringCommand(req: NextRequest, origin: string) {
  return req.headers.get("origin") === origin && Boolean(req.headers.get("content-type")?.startsWith("application/json"));
}

export async function readEngineeringCommand(req: NextRequest, maximumBytes = 8192) {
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
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch { throw new Error("invalid_command"); }
  finally { reader.releaseLock(); }
}
