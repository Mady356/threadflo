import { NextResponse } from "next/server";
import { readHostedInvoice } from "@/lib/server/invoice-upload";
import { visionContext, visionError, VisionError } from "@/lib/server/vision-storage";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ businessId: string; id: string }> }) {
  try {
    const { businessId, id } = await params;
    const ctx = await visionContext(request);
    if (ctx.businessId !== businessId) throw new VisionError("Photograph not found", 404);
    const file = await readHostedInvoice(ctx, id);
    if (!file) throw new VisionError("Photograph not found", 404);
    return new NextResponse(new Uint8Array(file.body), {
      headers: {
        "Content-Type": file.mime,
        "Cache-Control": "private, max-age=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return visionError(error);
  }
}
