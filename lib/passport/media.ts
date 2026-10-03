import type { ClothingProfile } from "@/lib/smart-capture/generated/clothing-profile";
import { currentViews, mainPhoto } from "@/lib/smart-capture/views";
export type ProductMedia = {
  id: string;
  source: "capture" | "legacy";
  role: string;
  main: boolean;
  thumbnail: string;
  display: string;
  original: string;
};
export function legacyMediaReferences(
  productId: string,
  rows: { id: string }[],
): ProductMedia[] {
  return Array.from(new Map(rows.map((row) => [row.id, row])).values()).map((r, i) => {
    const path = `/api/products/${encodeURIComponent(productId)}/passport/legacy-photo/${encodeURIComponent(r.id)}`;
    return {
      id: `legacy:${r.id}`,
      source: "legacy",
      role: "overview",
      main: i === 0,
      thumbnail: path,
      display: path,
      original: path,
    };
  });
}
export function captureMedia(
  productId: string,
  profile: ClothingProfile,
): ProductMedia[] {
  const main = mainPhoto(profile)?.asset_id;
  return currentViews(profile)
    .filter((a) => a.kind === "image")
    .map((a) => {
      const path = `/api/products/${encodeURIComponent(productId)}/passport/photo/${encodeURIComponent(a.asset_id)}?profile=${encodeURIComponent(profile.profile_id)}`;
      return {
        id: a.asset_id,
        source: "capture",
        role: a.roles[0] || "overview",
        main: a.asset_id === main,
        thumbnail: path + "&view=thumbnail",
        display: path + "&view=display",
        original: path,
      };
    });
}
export function validateProductMedia(rows: unknown): ProductMedia[] {
  if (!Array.isArray(rows) || rows.length > 200)
    throw Error("Invalid media gallery");
  const ids = new Set<string>();
  for (const r of rows) {
    if (
      !r ||
      typeof r.id !== "string" ||
      ids.has(r.id) ||
      !["capture", "legacy"].includes(r.source) ||
      typeof r.role !== "string" ||
      typeof r.main !== "boolean" ||
      ![r.thumbnail, r.display, r.original].every(
        (u) => typeof u === "string" && u.startsWith("/api/products/"),
      )
    )
      throw Error("Invalid product media contract");
    ids.add(r.id);
  }
  if (rows.filter((r) => r.main).length > 1)
    throw Error("Ambiguous main photo");
  return rows;
}
