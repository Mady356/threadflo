import { NextResponse } from "next/server";
import { boundedBody, storeDocument, visionContext, visionError, VisionError } from "@/lib/server/vision-storage";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    const ctx = await visionContext(request);
    if (Number(request.headers.get("content-length") || 0) > 25 * 1024 * 1024) throw new VisionError("Upload is too large", 413);
    const form = await (await boundedBody(request, 25 * 1024 * 1024)).formData();
    const kind = form.get("kind");
    if (kind !== "purchase_invoice" && kind !== "product_photo" && kind !== "job_receive") throw new VisionError("Unsupported document type");
    const files = form.getAll("files").filter((value): value is File => value instanceof File);
    const doc = await storeDocument(ctx, files, kind);
    await ctx.db.from("vision_events").insert({ business_id: ctx.businessId, document_id: doc.id, event_name: kind === "purchase_invoice" ? "invoice_capture_completed" : kind === "product_photo" ? "product_image_uploaded" : "job_receive_photo_uploaded" });
    return NextResponse.json({ id: doc.id, kind: doc.kind, page_count: doc.page_count, files: doc.files.map((f, i) => ({ name: f.name, mime: f.mime, url: `/api/vision/documents/${doc.id}?page=${i}` })) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return visionError(error); }
}
