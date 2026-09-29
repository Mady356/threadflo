import { NextResponse } from "next/server";
import sharp from "sharp";
import { documentFor, EVIDENCE_BUCKET, downloadFiles, visionContext, visionError, VisionError } from "@/lib/server/vision-storage";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

type PageTransform = {
  page_index: number;
  rotate_deg?: number;        // arbitrary degrees; will be snapped to nearest 0.1
  deskew_deg?: number;        // small +/- degrees; combined with rotate
  crop?: { x: number; y: number; width: number; height: number }; // pixels in oriented space
  quality_overrides?: Record<string, unknown>;
};

type CleanupBody = {
  document_id: string;
  transforms: PageTransform[];
};

function clampDeg(value: number | undefined, min = -10, max = 360) {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(min, Math.min(max, Math.round(value * 10) / 10));
}

function warnGlare(pixels: Buffer, width: number, height: number) {
  // Simple over-exposure heuristic: fraction of near-white pixels in the frame.
  let bright = 0;
  for (let i = 0; i < pixels.length; i += 3) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    if (r > 245 && g > 245 && b > 245) bright++;
  }
  const ratio = bright / (width * height);
  return ratio > 0.06 ? "glare" : null;
}

function warnFraming(pixels: Buffer, width: number, height: number) {
  // Heuristic: very wide blank margins near edges.
  const margin = Math.max(8, Math.floor(Math.min(width, height) * 0.03));
  let edgeBright = 0;
  let count = 0;
  function isBright(x: number, y: number) {
    const i = (y * width + x) * 3;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    return r > 245 && g > 245 && b > 245;
  }
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < margin; y++) { edgeBright += isBright(x, y) ? 1 : 0; count++; }
    for (let y = height - margin; y < height; y++) { edgeBright += isBright(x, y) ? 1 : 0; count++; }
  }
  for (let y = margin; y < height - margin; y++) {
    for (let x = 0; x < margin; x++) { edgeBright += isBright(x, y) ? 1 : 0; count++; }
    for (let x = width - margin; x < width; x++) { edgeBright += isBright(x, y) ? 1 : 0; count++; }
  }
  const ratio = edgeBright / Math.max(1, count);
  return ratio > 0.35 ? "framing" : null;
}

export async function POST(request: Request) {
  try {
    const ctx = await visionContext(request);
    const body = await request.json().catch(() => null) as CleanupBody | null;
    if (!body || typeof body.document_id !== "string" || !Array.isArray(body.transforms)) {
      throw new VisionError("Invalid cleanup payload.", 400);
    }
    const doc = await documentFor(ctx, body.document_id);
    if (doc.kind !== "purchase_invoice") throw new VisionError("Cleanup applies to purchase invoices only.", 400);
    const files = await downloadFiles(ctx, doc);
    const transformsByIndex = new Map<number, PageTransform>();
    for (const t of body.transforms) {
      const idx = Math.max(0, Math.min(files.length - 1, Math.floor(t.page_index)));
      transformsByIndex.set(idx, {
        page_index: idx,
        rotate_deg: clampDeg(t.rotate_deg, -180, 360),
        deskew_deg: clampDeg(t.deskew_deg, -10, 10),
        crop: t.crop && t.crop.width > 0 && t.crop.height > 0 ? t.crop : undefined,
        quality_overrides: t.quality_overrides || {},
      });
    }
    const db = createSupabaseAdminClient();
    const warnings: Array<{ page_index: number; warnings: string[] }> = [];
    for (let i = 0; i < files.length; i++) {
      const t = transformsByIndex.get(i);
      if (!t) continue;
      const source = files[i];
      if (source.mime === "application/pdf") continue;
      let image = sharp(source.bytes).rotate((t.rotate_deg || 0) + (t.deskew_deg || 0));
      if (t.crop) {
        image = image.extract({
          left: Math.max(0, Math.floor(t.crop.x)),
          top: Math.max(0, Math.floor(t.crop.y)),
          width: Math.max(1, Math.floor(t.crop.width)),
          height: Math.max(1, Math.floor(t.crop.height)),
        });
      }
      const processed = await image.jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true });
      // Quick RGB sampling for warnings (resize small for speed)
      const preview = await sharp(processed.data).resize({ width: 640, withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true });
      const glare = warnGlare(preview.data, preview.info.width, preview.info.height);
      const framing = warnFraming(preview.data, preview.info.width, preview.info.height);
      const pageWarnings = [glare, framing].filter(Boolean) as string[];
      if (pageWarnings.length) warnings.push({ page_index: i, warnings: pageWarnings });

      const objectPath = `business/${ctx.businessId}/documents/purchase_invoice/${doc.id}/processed/${i + 1}-${Date.now()}.jpg`;
      const uploaded = await db.storage.from(EVIDENCE_BUCKET).upload(objectPath, processed.data, { contentType: "image/jpeg", upsert: false });
      if (uploaded.error) throw new Error("Processed page could not be saved.");
      const asset = await db.from("vision_document_assets").upsert({
        business_id: ctx.businessId,
        document_id: doc.id,
        page_index: i,
        variant: "processed",
        object_path: objectPath,
        mime_type: "image/jpeg",
        width: processed.info.width || null,
        height: processed.info.height || null,
        transform_json: { rotate_deg: t.rotate_deg, deskew_deg: t.deskew_deg, crop: t.crop, quality_overrides: t.quality_overrides },
      }, { onConflict: "business_id,document_id,page_index,variant" });
      if (asset.error) {
        await db.storage.from(EVIDENCE_BUCKET).remove([objectPath]);
        throw new VisionError("Could not save cleaned page. Check that migration 022 has been applied.", 503);
      }
    }
    return NextResponse.json({ ok: true, warnings }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return visionError(error);
  }
}
