import type { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type {
  CaptureAsset,
  ClothingProfile,
} from "@/lib/smart-capture/validation";
import { EVIDENCE_BUCKET } from "./vision-storage";

export type PassportPhotoLinks = {
  expiresAt: number;
  urls: Record<string, { original: string; thumbnail: string }>;
};
/** Caller must first authorize this exact product/profile. No process-wide cache. */
export async function signPassportPhotos(
  db: ReturnType<typeof createSupabaseAdminClient>,
  scope: {
    business: string;
    product: string;
    entity: string;
    profile: string;
    line: string;
  },
  profile: ClothingProfile,
): Promise<PassportPhotoLinks> {
  const empty: PassportPhotoLinks = { expiresAt: 0, urls: {} };
  const ids = profile.assets
    .filter((a) => a.kind === "image")
    .map((a) => a.asset_id);
  // Oversized histories retain the existing per-photo authorization fallback.
  if (!ids.length || ids.length > 100) return empty;
  const rows = await db
    .from("capture_assets")
    .select(
      "id,business_id,entity_id,mode,status,target_type,target_id,line_id,metadata,original_path",
    )
    .eq("business_id", scope.business)
    .eq("entity_id", scope.entity)
    .eq("line_id", scope.line)
    .eq("mode", "product")
    .eq("status", "stored")
    .in("id", ids);
  if (rows.error) return empty;
  const needsBinding = (rows.data || []).some((r) => r.target_type === "draft");
  const binding = needsBinding
    ? await db
        .from("product_profile_bindings")
        .select("draft_id,line_id")
        .eq("business_id", scope.business)
        .eq("entity_id", scope.entity)
        .eq("product_id", scope.product)
        .eq("profile_id", scope.profile)
        .maybeSingle()
    : null;
  const assets = new Map<string, { original: string; thumbnail: string }>();
  for (const row of rows.data || []) {
    // Defense in depth even if an adapter accidentally widens a query.
    if (
      !ids.includes(row.id) ||
      row.business_id !== scope.business ||
      row.entity_id !== scope.entity ||
      row.line_id !== scope.line ||
      row.mode !== "product" ||
      row.status !== "stored"
    )
      continue;
    const bound =
      (row.target_type === "product" && row.target_id === scope.product) ||
      (row.target_type === "draft" &&
        !binding?.error &&
        binding?.data?.draft_id === row.target_id &&
        binding?.data?.line_id === scope.line);
    const meta = row.metadata as CaptureAsset | null;
    if (!bound || !meta?.original.mime_type.startsWith("image/")) continue;
    const original = row.original_path,
      thumbnail =
        meta.derivatives.find((d) => d.purpose === "thumbnail")?.file
          .storage_key || original;
    const prefix = `business/${scope.business}/capture/${row.id}/`;
    if (
      typeof original !== "string" ||
      !original.startsWith(prefix) ||
      !thumbnail.startsWith(prefix)
    )
      continue;
    assets.set(row.id, { original, thumbnail });
  }
  const paths = Array.from(
    new Set(
      Array.from(assets.values()).flatMap((a) => [a.original, a.thumbnail]),
    ),
  );
  if (!paths.length) return empty;
  const started = Date.now();
  const signed = await db.storage
    .from(EVIDENCE_BUCKET)
    .createSignedUrls(paths, 60);
  if (signed.error) return empty;
  const byPath = new Map(
    (signed.data || [])
      .filter((r) => !r.error && r.path && r.signedUrl)
      .map((r) => [r.path, r.signedUrl]),
  );
  const urls: PassportPhotoLinks["urls"] = {};
  for (const [id, asset] of Array.from(assets.entries())) {
    const original = byPath.get(asset.original),
      thumbnail = byPath.get(asset.thumbnail);
    if (original && thumbnail) urls[id] = { original, thumbnail };
  }
  // Leave time for clock skew and a network request; expired links use the route.
  return { expiresAt: started + 45000, urls };
}
