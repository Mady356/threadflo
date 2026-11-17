import { NextResponse } from "next/server";
import { readHostedInvoice } from "@/lib/server/invoice-upload";
import { visionContext, visionError, VisionError } from "@/lib/server/vision-storage";

import { requireOperationalActor } from "@/lib/server/operational/authz";
import { assertLegacyUploadAccess } from "@/lib/server/legacy-upload-access";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ businessId: string; id: string }> }) {
  try {
    const { businessId, id } = await params;
    const ctx = await visionContext(request);
    if (ctx.businessId !== businessId) throw new VisionError("Photograph not found", 404);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new VisionError("Photograph not found", 404);
    const sourceUrl = `/api/uploads/file/${businessId}/${id}`;
    await assertLegacyUploadAccess(ctx, await requireOperationalActor(), sourceUrl);
    const file = await readHostedInvoice(ctx, id);
    if (!file) throw new VisionError("Photograph not found", 404);
    return new NextResponse(new Uint8Array(file.body), {
      headers: {
        "Content-Type": file.mime,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return visionError(error);
  }
}
