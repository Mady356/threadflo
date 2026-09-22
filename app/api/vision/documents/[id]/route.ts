import { NextResponse } from "next/server";
import { documentFor, EVIDENCE_BUCKET, visionContext, visionError, VisionError } from "@/lib/server/vision-storage";
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await visionContext(request);
    const doc = await documentFor(ctx, (await params).id);
    const index = Number(new URL(request.url).searchParams.get("page") || 0);
    const file = Number.isInteger(index) ? doc.files[index] : null;
    if (!file || !file.path.startsWith(`business/${ctx.businessId}/`)) throw new VisionError("Page not found", 404);
    const { data, error } = await ctx.db.storage.from(EVIDENCE_BUCKET).createSignedUrl(file.path, 60);
    if (error || !data) throw new Error("Document unavailable");
    return NextResponse.redirect(data.signedUrl, { headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
  } catch (error) { return visionError(error); }
}
