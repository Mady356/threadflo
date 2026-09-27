import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { hostedUploadsEnabled, storeHostedFile } from "@/lib/server/invoice-upload";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { storePhotograph } from "@/lib/server/visual-store";
import { hostedVisualWrites, requireBusiness, withBusinessCookie } from "@/lib/server/visual-request";

export const runtime = "nodejs";

const allowed = new Set(["image/jpeg", "image/png", "image/webp"]);

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return NextResponse.json({ error: "Request not allowed" }, { status: 403 });
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const requested = typeof form?.get("businessId") === "string" ? String(form?.get("businessId")) : null;
  const access = await requireBusiness(requested);
  if (!access.businessId) return NextResponse.json({ error: "You do not have permission to save this photograph." }, { status: access.error || 401 });
  if (!(file instanceof File) || !allowed.has(file.type)) return NextResponse.json({ error: "Choose a JPEG, PNG or WebP image." }, { status: 400 });
  if (!file.size || file.size > 10 * 1024 * 1024) return NextResponse.json({ error: "Use an image up to 10 MB." }, { status: 413 });
  const productId = typeof form?.get("productId") === "string" ? String(form.get("productId")) : "";
  const draftLineId = typeof form?.get("draftLineId") === "string" ? String(form.get("draftLineId")) : "";
  const bytes = Buffer.from(await file.arrayBuffer());
  try {
    if (hostedUploadsEnabled() && hasSupabaseAdminClient()) {
      const saved = await storeHostedFile({ db: createSupabaseAdminClient(), businessId: access.businessId }, bytes, file.name, "product_photo");
      const response = NextResponse.json({
        imageId: saved.id,
        url: saved.url,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        durable: true,
        hosted: true,
        stored: "supabase",
      });
      return withBusinessCookie(response, access.businessId, access.stamp);
    }
    const saved = await storePhotograph(access.businessId, bytes, { name: file.name.slice(0, 160), type: file.type }, { productId: productId || null, draftLineId: draftLineId || null, userId: access.userId });
    if (hostedVisualWrites() && !saved.hosted) {
      return NextResponse.json({ error: "The photograph could not be saved to the hosted store.", durable: false, hosted: false }, { status: 503 });
    }
    const response = NextResponse.json({
      imageId: saved.id,
      url: `/api/visual-decomposition/photos/${access.businessId}/${saved.id}`,
      sha256: saved.sha256,
      durable: true,
      hosted: Boolean(saved.hosted),
      stored: saved.hosted ? "supabase" : "server",
    });
    return withBusinessCookie(response, access.businessId, access.stamp);
  } catch (error) {
    const status = typeof (error as { status?: number }).status === "number" ? (error as { status: number }).status : 503;
    const message = error instanceof Error && error.message ? error.message : "The photograph could not be saved.";
    return NextResponse.json({ error: message }, { status });
  }
}
