import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { EVIDENCE_BUCKET } from "./vision-storage";
export function cleanupPaths(
  business: string,
  ids: string[],
  files: unknown,
): string[] {
  if (
    !Array.isArray(files) ||
    files.some(
      (path) =>
        typeof path !== "string" ||
        path.includes("..") ||
        !ids.some((id) =>
          path.startsWith(`business/${business}/capture/${id}/`),
        ),
    )
  )
    throw Error("Invalid cleanup scope");
  return Array.from(new Set(files as string[]));
}
/** Durable intent plus idempotent storage removal. A failed attempt is retryable. */
export async function cleanDiscardedDraftPhotos(business: string, id: string) {
  const db = createSupabaseAdminClient();
  const now = new Date().toISOString(),
    lease = new Date(Date.now() + 60000).toISOString();
  const { data: row, error } = await db
    .from("purchase_photo_cleanup")
    .update({ status: "processing", lease_until: lease, error: null })
    .eq("business_id", business)
    .eq("draft_id", id)
    .or(
      `status.in.(pending,failed),and(status.eq.processing,lease_until.lt.${now})`,
    )
    .select("files,asset_ids")
    .maybeSingle();
  if (error || !row) return;
  try {
    const files = cleanupPaths(business, row.asset_ids, row.files);
    for (let i = 0; i < files.length; i += 100) {
      const result = await db.storage
        .from(EVIDENCE_BUCKET)
        .remove(files.slice(i, i + 100));
      if (result.error) throw result.error;
    }
    await db
      .from("purchase_photo_cleanup")
      .update({
        status: "completed",
        completed_at: new Date().toISOString(),
        lease_until: null,
      })
      .eq("business_id", business)
      .eq("draft_id", id)
      .eq("lease_until", lease);
  } catch {
    await db
      .from("purchase_photo_cleanup")
      .update({
        status: "failed",
        error: "Storage cleanup needs retry.",
        lease_until: null,
      })
      .eq("business_id", business)
      .eq("draft_id", id)
      .eq("lease_until", lease);
  }
}
