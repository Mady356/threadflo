import { AuthError } from "@/lib/server/auth";

/**
 * Opaque "after this row" cursors for keyset paging. A page boundary is a row,
 * so records added, archived or sold above it while someone scrolls cannot
 * shift later rows into a duplicate or out of sight.
 */
export function encodeCursor(value: Record<string, unknown> | null | undefined) {
  return value ? Buffer.from(JSON.stringify(value)).toString("base64url") : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads a cursor and checks every field: `id` must be a UUID, `at` a timestamp, `title` text. */
export function decodeCursor(raw: string | null, fields: ("id" | "at" | "title")[]) {
  if (!raw) return null;
  try {
    if (raw.length > 600) throw Error();
    const value = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Record<string, unknown>;
    for (const field of fields) {
      const v = value[field];
      if (field === "id" && !(typeof v === "string" && UUID.test(v))) throw Error();
      if (field === "at" && !(typeof v === "string" && (v === "-infinity" || Number.isFinite(Date.parse(v))))) throw Error();
      if (field === "title" && typeof v !== "string") throw Error();
    }
    return value as { id: string; at?: string; title?: string };
  } catch {
    throw new AuthError("This list changed. Reload it.", 400);
  }
}
